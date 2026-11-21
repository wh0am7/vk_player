'use strict';

let logger;
try {
  logger = require('./logger');
} catch (e) {
  logger = console;
}

let settings;
try {
  settings = require('./settings');
} catch (e) {
  settings = null;
}

let net;
try {
  const electron = require('electron');
  net = electron.net;
} catch (e) {
  net = null;
}

const DEFAULT_GENIUS_TOKEN = 'JQaXfWQoYTbFSon5uQicGrsKsUZBeBuY9EW1VUQH0rrDAFgUqNOwPVFctuUN6oGV';

function getGeniusToken() {
  return (settings && settings.get('geniusAccessToken')) || DEFAULT_GENIUS_TOKEN;
}

// Pure string & similarity helpers
function normalize(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function similarity(a, b) {
  a = normalize(a);
  b = normalize(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = new Set(a.split(' '));
  const right = new Set(b.split(' '));
  const common = [...left].filter(word => right.has(word)).length;
  return (2 * common) / (left.size + right.size);
}

function songScore(song, track) {
  return similarity(song.title, track.title) * 0.65 + similarity(song.artist, track.artist) * 0.35;
}

function geniusUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'genius.com' || url.username || url.password || url.port) return null;
    if (!/^\/[\w%.-]+-lyrics\/?$/i.test(url.pathname)) return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

function matchingSongs(songs, track) {
  return songs
    .map(song => ({
      ...song,
      titleMatch: similarity(song.title, track.title),
      artistMatch: similarity(song.artist, track.artist)
    }))
    .filter(
      song =>
        geniusUrl(song.url) &&
        song.titleMatch >= (track.artist ? 0.72 : 0.9) &&
        (!track.artist || song.artistMatch >= 0.2)
    )
    .sort((a, b) => songScore(b, track) - songScore(a, track));
}

function versionTags(title) {
  return [
    ...String(title || '')
      .toLowerCase()
      .matchAll(/\b(live|remix|slowed|sped\s*up|nightcore|acoustic|karaoke|instrumental|cover)\b|(?:ремикс|лайв|замедлен|ускорен|акустик)/g)
  ]
    .map(match => match[0].replace(/\s/g, ''))
    .sort()
    .join(',');
}

function artistMatches(actual, expected) {
  if (!actual || !expected) return false;
  const artist = ' ' + normalize(actual) + ' ';
  const collaborators = String(expected)
    .split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)
    .map(normalize)
    .filter(Boolean);
  return collaborators.some(name => artist.includes(' ' + name + ' ')) || similarity(actual, expected) >= 0.8;
}

function timingCandidates(records, track) {
  const duration = Number(track.duration);
  return records
    .filter(record => {
      if (typeof record.syncedLyrics !== 'string' || !record.syncedLyrics.length) return false;
      if (similarity(record.trackName, track.title) < 0.82) return false;
      const isArtistMatch = !track.artist || artistMatches(record.artistName, track.artist);
      if (!isArtistMatch && track.artist) return false;
      if (versionTags(record.trackName) !== versionTags(track.title)) return false;
      if (duration > 0 && Number.isFinite(Number(record.duration))) {
        const diff = Math.abs(Number(record.duration) - duration);
        // If artist matches, allow duration discrepancy up to 45s (VK single/album edits vs streaming releases)
        const maxDiff = isArtistMatch ? 45 : 4;
        if (diff > maxDiff) return false;
      }
      return true;
    })
    .map(record => ({
      id: record.id,
      title: record.trackName,
      artist: record.artistName,
      duration: Number(record.duration),
      lrc: record.syncedLyrics,
      score:
        songScore({ title: record.trackName, artist: record.artistName }, track) -
        (duration > 0 ? Math.abs(Number(record.duration) - duration) * 0.02 : 0)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

// Network layer with headers, timeout, and memory caches
const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
};

const cache = new Map();
const annotationCache = new Map();
const inflight = new Map();
const timingCache = new Map();
const timingInflight = new Map();
let timingQueue = Promise.resolve();
let timingNextAt = 0;
let timingBlockedUntil = 0;

function timingRequest(params) {
  const queued = timingQueue.then(async () => {
    if (Date.now() < timingBlockedUntil) {
      throw new Error('Сервис синхронизации временно ограничил запросы.');
    }
    const wait = Math.max(0, timingNextAt - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));

    const response = await fetch('https://lrclib.net/api/search?' + params, {
      credentials: 'omit',
      redirect: 'error',
      headers: { ...DEFAULT_HEADERS, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });

    timingNextAt = Date.now() + 300;

    if (response.status === 429) {
      const retry = response.headers.get('Retry-After');
      const seconds = Number(retry);
      timingBlockedUntil = Math.max(
        Date.now() + 60000,
        Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1000 : Date.parse(retry) || 0
      );
      throw new Error('Сервис синхронизации временно ограничил запросы.');
    }

    if (!response.ok) throw new Error('Сервис синхронизации недоступен.');
    const raw = await response.text();
    if (raw.length > 2000000) throw new Error('Ответ сервиса синхронизации слишком большой.');
    const records = JSON.parse(raw);
    return Array.isArray(records) ? records.slice(0, 30) : [];
  });

  timingQueue = queued.catch(() => { });
  return queued;
}

async function findTimings(track) {
  const artist = (track.artist || '').split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
  const params = new URLSearchParams({ track_name: track.title });
  if (artist) params.set('artist_name', artist);
  const key = params.toString();
  const saved = timingCache.get(key);

  let records;
  if (saved && Date.now() - saved.time < 30 * 60 * 1000) {
    records = saved.records;
  } else {
    if (!timingInflight.has(key)) {
      timingInflight.set(
        key,
        (async () => {
          let rows = await timingRequest(params);
          if (!rows.some(row => row.syncedLyrics) && artist) {
            rows = await timingRequest(new URLSearchParams({ track_name: track.title }));
          }
          
          // Only cache if we found actual synced lyrics, otherwise clear it to retry next time
          if (rows.some(row => row.syncedLyrics)) {
            if (timingCache.size >= 25) timingCache.delete(timingCache.keys().next().value);
            timingCache.set(key, { records: rows, time: Date.now() });
          }
          
          return rows;
        })().finally(() => timingInflight.delete(key))
      );
    }
    records = await timingInflight.get(key);
  }
  return timingCandidates(records, track);
}

async function requestGeniusApi(endpoint, queryParams = {}) {
  const token = getGeniusToken();
  const base = endpoint.startsWith('http') ? endpoint : `https://api.genius.com${endpoint}`;
  const url = new URL(base);
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const headers = {
    'Authorization': `Bearer ${token}`,
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Zalupify/1.0.0',
    'Accept': 'application/json'
  };

  const fetchImpl = (net && typeof net.fetch === 'function') ? net.fetch : globalThis.fetch;
  const response = await fetchImpl(url.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    if ([401, 403].includes(response.status)) {
      throw new Error(`Genius API: ошибка авторизации (${response.status}). Проверьте токен.`);
    }
    if (response.status === 429) {
      throw new Error('Genius API: временно ограничил запросы (429).');
    }
    throw new Error(`Genius API ответил с ошибкой ${response.status}`);
  }

  return await response.json();
}

async function request(url, json = false) {
  const fetchImpl = (net && typeof net.fetch === 'function') ? net.fetch : globalThis.fetch;
  const response = await fetchImpl(url, {
    credentials: 'omit',
    redirect: 'follow',
    headers: { ...DEFAULT_HEADERS, Accept: json ? 'application/json' : 'text/html' },
    signal: AbortSignal.timeout(14000)
  });

  if (!response.ok) {
    if ([401, 403, 429].includes(response.status)) {
      throw new Error('Genius временно ограничил автоматическую загрузку.');
    }
    throw new Error(`Genius ответил с ошибкой ${response.status}. Попробуйте позже.`);
  }

  if (json) {
    try {
      return await response.json();
    } catch {
      throw new Error('Genius вернул неожиданный ответ вместо результатов поиска.');
    }
  }

  const html = await response.text();
  if (html.length > 5000000) throw new Error('Ответ Genius слишком большой.');
  return html;
}

function extractArtistAndTitleFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const slug = u.pathname.replace(/^\/|\/?$/g, '').replace(/-lyrics$/i, '');
    const parts = slug.split('-');
    if (parts.length > 1) {
      const artist = parts[0].replace(/_/g, ' ');
      const title = parts.slice(1).join(' ').replace(/_/g, ' ');
      return { artist, title };
    }
    return { artist: '', title: slug.replace(/_/g, ' ') };
  } catch {
    return { artist: '', title: '' };
  }
}

function formatPlainLyricsAsHtml(plainText) {
  const escaped = String(plainText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n|\r|\n/g, '<br/>\n');
  return `<div data-lyrics-container="true">\n${escaped}\n</div>`;
}

async function fetchLrclibPlainLyrics(track) {
  try {
    const artist = (track.artist || '').split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
    const params = new URLSearchParams({ track_name: track.title });
    if (artist) params.set('artist_name', artist);

    let rows = await timingRequest(params);
    if (!rows.length && artist) {
      rows = await timingRequest(new URLSearchParams({ track_name: track.title }));
    }

    for (const row of rows) {
      if (row.plainLyrics && row.plainLyrics.trim().length > 20) {
        return row.plainLyrics.trim();
      }
      if (row.syncedLyrics && row.syncedLyrics.trim().length > 20) {
        return row.syncedLyrics.replace(/\[\d+:\d+\.\d+\]\s*/g, '').trim();
      }
    }
  } catch (err) {
    logger.debug(`[Genius Fallback] LRCLIB lyrics lookup failed: ${err.message}`);
  }
  return null;
}

async function fetchGeniusHtml(safeUrl) {
  const fetchImpl = (net && typeof net.fetch === 'function') ? net.fetch : globalThis.fetch;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1'
  };

  const response = await fetchImpl(safeUrl, {
    method: 'GET',
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(`Genius HTTP ${response.status}`);
  }

  const html = await response.text();
  if (html.length > 5000000) throw new Error('Ответ Genius слишком большой.');
  return html;
}

async function searchGenius(query, track) {
  try {
    const data = await requestGeniusApi('/search', { q: query });
    const hits = data.response?.hits || [];
    const seen = new Set();

    return hits
      .filter(hit => hit.type === 'song' || hit.result?.lyrics_state)
      .map(hit => {
        const song = hit.result || {};
        return {
          id: song.id,
          title: song.title || song.full_title || '',
          artist: song.artist_names || song.primary_artist?.name || '',
          url: geniusUrl(song.url)
        };
      })
      .filter(song => song.url && !seen.has(song.url) && seen.add(song.url))
      .map(song => ({ ...song, score: songScore(song, track) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  } catch (err) {
    logger.warn(`[Genius API] Search error for "${query}": ${err.message}`);
    // If api.genius.com fails (e.g. rate limit), try public multi endpoint as fallback
    try {
      const data = await request('https://genius.com/api/search/multi?q=' + encodeURIComponent(query), true);
      const sections = data.response?.sections || [];
      const hits = sections.flatMap(section => section.hits || []).concat(data.response?.hits || []);
      const seen = new Set();
      return hits
        .filter(hit => hit.type === 'song' || hit.result?.lyrics_state)
        .map(hit => {
          const song = hit.result || {};
          return {
            id: song.id,
            title: song.title || song.full_title || '',
            artist: song.artist_names || song.primary_artist?.name || '',
            url: geniusUrl(song.url)
          };
        })
        .filter(song => song.url && !seen.has(song.url) && seen.add(song.url))
        .map(song => ({ ...song, score: songScore(song, track) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
    } catch {
      throw err;
    }
  }
}

function registerIpcHandlers(ipcMain) {
  // 1. Search Genius songs
  ipcMain.handle('genius:search', async (event, { query, title, artist }) => {
    try {
      const q = String(query || '').trim().slice(0, 240);
      if (!q) throw new Error('Введите название песни.');
      const track = { title: String(title || '').slice(0, 240), artist: String(artist || '').slice(0, 240) };

      let songs = await searchGenius(q, track);
      if (track.title && !matchingSongs(songs, track).length) {
        const leadArtist = track.artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
        let alternate = [leadArtist, track.title].filter(Boolean).join(' ');
        if (normalize(alternate) === normalize(q)) alternate = track.title;
        if (normalize(alternate) !== normalize(q)) {
          const extra = await searchGenius(alternate, track);
          const combined = new Map([...songs, ...extra].map(song => [song.url, song]));
          songs = [...combined.values()].sort((a, b) => b.score - a.score).slice(0, 6);
        }
      }
      return { ok: true, songs };
    } catch (err) {
      logger.warn(`[Genius] search failed: ${err.message}`);
      return { ok: false, error: err.message, songs: [] };
    }
  });

  // 2. Fetch Genius lyrics HTML page with fallback
  ipcMain.handle('genius:lyrics', async (event, { url, title, artist }) => {
    try {
      const safeUrl = geniusUrl(url);
      if (!safeUrl) throw new Error('Некорректная ссылка на Genius lyrics.');

      const saved = cache.get(safeUrl);
      if (saved && Date.now() - saved.time < 30 * 60 * 1000) {
        return { ok: true, html: saved.html, url: safeUrl };
      }

      if (!inflight.has(safeUrl)) {
        inflight.set(
          safeUrl,
          (async () => {
            let html = null;
            // 1. Попытка загрузить оригинальную страницу Genius
            try {
              html = await fetchGeniusHtml(safeUrl);
            } catch (err) {
              logger.warn(`[Genius] Direct page fetch failed (${safeUrl}): ${err.message}`);
            }

            // 2. Если страница получена и содержит текст песни
            if (html && (html.includes('data-lyrics-container') || html.includes('class="lyrics"'))) {
              if (cache.size >= 16) cache.delete(cache.keys().next().value);
              cache.set(safeUrl, { html, time: Date.now() });
              return { ok: true, html, url: safeUrl };
            }

            // 3. Если Genius заблокирован Cloudflare или не содержит разметки текста,
            // подключаем фоллбэк на LRCLIB (получаем полный текст)
            const parsedMeta = extractArtistAndTitleFromUrl(safeUrl);
            const trackInfo = {
              title: title || parsedMeta.title,
              artist: artist || parsedMeta.artist
            };

            logger.info(`[Genius] Trying LRCLIB fallback for "${trackInfo.artist} - ${trackInfo.title}"`);
            const plainLyrics = await fetchLrclibPlainLyrics(trackInfo);
            if (plainLyrics) {
              const syntheticHtml = formatPlainLyricsAsHtml(plainLyrics);
              if (cache.size >= 16) cache.delete(cache.keys().next().value);
              cache.set(safeUrl, { html: syntheticHtml, time: Date.now() });
              logger.info(`[Genius] Successfully retrieved lyrics from LRCLIB fallback`);
              return { ok: true, html: syntheticHtml, url: safeUrl, source: 'lrclib' };
            }

            if (html) {
              return { ok: true, html, url: safeUrl };
            }

            throw new Error('Genius временно ограничил автоматическую загрузку.');
          })().finally(() => inflight.delete(safeUrl))
        );
      }
      return await inflight.get(safeUrl);
    } catch (err) {
      logger.warn(`[Genius] lyrics failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // 3. Fetch annotation explanation
  ipcMain.handle('genius:annotation', async (event, { id }) => {
    try {
      const safeId = String(id).replace(/\D/g, '');
      if (!safeId) throw new Error('Некорректный ID аннотации.');

      if (annotationCache.has(safeId)) {
        return { ok: true, annotation: annotationCache.get(safeId) };
      }

      function stripHtml(html) {
        if (!html) return '';
        return String(html)
          .replace(/<br\s*[\/]?>/gi, '\n')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .trim();
      }

      function parseBody(annotationObj) {
        if (!annotationObj || !annotationObj.body) return '';
        if (annotationObj.body.plain && annotationObj.body.plain.trim()) {
          return annotationObj.body.plain.trim();
        }
        if (annotationObj.body.html && annotationObj.body.html.trim()) {
          return stripHtml(annotationObj.body.html);
        }
        return '';
      }

      let textBody = '';

      // 1. Попытка запросить referents через официальный API Genius
      try {
        const data = await requestGeniusApi(`/referents/${safeId}`, { text_format: 'plain,html' });
        const annotations = data.response?.referent?.annotations || [];
        for (const ann of annotations) {
          textBody = parseBody(ann);
          if (textBody) break;
        }
      } catch (e) {
        logger.debug(`[Genius] referents fetch fallback: ${e.message}`);
      }

      // 2. Попытка запросить annotations напрямую
      if (!textBody) {
        try {
          const data = await requestGeniusApi(`/annotations/${safeId}`, { text_format: 'plain,html' });
          textBody = parseBody(data.response?.annotation);
        } catch (e) {
          logger.debug(`[Genius] annotations fetch fallback: ${e.message}`);
        }
      }

      if (!textBody) {
        textBody = 'Аннотация не содержит пояснения.';
      }

      if (annotationCache.size >= 50) annotationCache.delete(annotationCache.keys().next().value);
      annotationCache.set(safeId, textBody);
      return { ok: true, annotation: textBody };
    } catch (err) {
      logger.warn(`[Genius] annotation failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // 4. Fetch LRCLIB synchronized lyrics
  ipcMain.handle('genius:sync', async (event, { title, artist, duration }) => {
    try {
      const track = {
        title: String(title || '').trim().slice(0, 240),
        artist: String(artist || '').trim().slice(0, 240),
        duration: Number(duration)
      };
      if (!track.title) return { ok: true, candidates: [] };

      const candidates = await findTimings(track);
      return { ok: true, candidates };
    } catch (err) {
      logger.warn(`[Genius] sync failed: ${err.message}`);
      return { ok: false, error: err.message, candidates: [] };
    }
  });
}

module.exports = {
  registerIpcHandlers
};
