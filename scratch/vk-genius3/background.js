'use strict';
importScripts('shared.js', 'sync.js');
const cache = new Map();
const annotationCache = new Map();
const inflight = new Map();
const timingCache = new Map();
const timingInflight = new Map();
let timingQueue = Promise.resolve(), timingNextAt = 0, timingBlockedUntil = 0;

function timingRequest(params) {
  const queued = timingQueue.then(async () => {
    if (Date.now() < timingBlockedUntil) throw new Error('Сервис синхронизации временно ограничил запросы.');
    const wait = Math.max(0, timingNextAt - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    const response = await fetch('https://lrclib.net/api/search?' + params, { credentials:'omit', redirect:'error', headers:{ Accept:'application/json' }, signal:AbortSignal.timeout(10000) });
    timingNextAt = Date.now() + 300;
    if (response.status === 429) {
      const retry = response.headers.get('Retry-After');
      const seconds = Number(retry);
      timingBlockedUntil = Math.max(Date.now() + 60000, Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1000 : Date.parse(retry) || 0);
      throw new Error('Сервис синхронизации временно ограничил запросы.');
    }
    if (!response.ok) throw new Error('Сервис синхронизации недоступен.');
    const raw = await response.text();
    if (raw.length > 2000000) throw new Error('Ответ сервиса синхронизации слишком большой.');
    const records = JSON.parse(raw);
    return Array.isArray(records) ? records.slice(0, 30) : [];
  });
  timingQueue = queued.catch(() => {});
  return queued;
}

async function findTimings(track) {
  const artist = track.artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
  const params = new URLSearchParams({ track_name:track.title });
  if (artist) params.set('artist_name', artist);
  const key = params.toString();
  const saved = timingCache.get(key);
  let records;
  if (saved && Date.now() - saved.time < 30 * 60 * 1000) records = saved.records;
  else {
    if (!timingInflight.has(key)) timingInflight.set(key, (async () => {
      let rows = await timingRequest(params);
      if (!rows.some(row => row.syncedLyrics) && artist) rows = await timingRequest(new URLSearchParams({ track_name:track.title }));
      if (timingCache.size >= 20) timingCache.delete(timingCache.keys().next().value);
      timingCache.set(key, { records:rows, time:Date.now() });
      return rows;
    })().finally(() => timingInflight.delete(key)));
    records = await timingInflight.get(key);
  }
  return VKLS.timingCandidates(records, track);
}

async function request(url, json = false) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', headers: { Accept: json ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(14000) });
  if (!response.ok) {
    if ([401, 403, 429].includes(response.status)) throw new Error('Genius временно ограничил автоматическую загрузку.');
    throw new Error(`Genius ответил с ошибкой ${response.status}. Попробуйте позже.`);
  }
  if (json) {
    try { return await response.json(); }
    catch { throw new Error('Genius вернул проверку браузера вместо результатов поиска.'); }
  }
  const html = await response.text();
  if (html.length > 4_000_000) throw new Error('Ответ Genius слишком большой.');
  return html;
}

async function search(query, track) {
  const data = await request('https://genius.com/api/search/multi?q=' + encodeURIComponent(query), true);
  const sections = data.response?.sections || [];
  const hits = sections.flatMap(section => section.hits || []).concat(data.response?.hits || []);
  const seen = new Set();
  return hits.filter(hit => hit.type === 'song' || hit.result?.lyrics_state).map(hit => {
    const song = hit.result || {};
    return { title: song.title || song.full_title || '', artist: song.artist_names || song.primary_artist?.name || '', url: VKLG.geniusUrl(song.url) };
  }).filter(song => song.url && !seen.has(song.url) && seen.add(song.url))
    .map(song => ({ ...song, score: VKLG.songScore(song, track) }))
    .sort((a, b) => b.score - a.score).slice(0, 6);
}

async function handle(message) {
  if (message.type === 'vklg-sync') {
    const track = { title:String(message.title || '').trim().slice(0, 240), artist:String(message.artist || '').trim().slice(0, 240), duration:Number(message.duration) };
    if (!track.title) return { candidates:[] };
    return { candidates:await findTimings(track) };
  }

  if (message.type === 'vklg-annotation') {
    const id = String(message.id).replace(/\D/g, '');
    if (!id) throw new Error('Некорректный идентификатор аннотации.');
    if (annotationCache.has(id)) return { annotation: annotationCache.get(id) };

    let textBody = '';
    try {
      const data = await request(`https://genius.com/api/referents/${id}?text_format=plain`, true);
      const annotations = data.response?.referent?.annotations || [];
      textBody = annotations[0]?.body?.plain || '';
    } catch {}

    if (!textBody) {
      try {
        const data = await request(`https://genius.com/api/annotations/${id}?text_format=plain`, true);
        textBody = data.response?.annotation?.body?.plain || '';
      } catch {}
    }

    if (!textBody) textBody = 'Аннотация не содержит текстового пояснения или недоступна.';
    if (annotationCache.size >= 50) annotationCache.delete(annotationCache.keys().next().value);
    annotationCache.set(id, textBody);
    return { annotation: textBody };
  }

  if (message.type === 'vklg-search') {
    const query = String(message.query || '').trim().slice(0, 240);
    if (!query) throw new Error('Введите исполнителя и название песни.');
    const track = { title:String(message.title || '').slice(0, 240), artist:String(message.artist || '').slice(0, 240) };
    let songs = await search(query, track);
    if (track.title && !VKLG.matchingSongs(songs, track).length) {
      const leadArtist = track.artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0];
      let alternate = [leadArtist, track.title].filter(Boolean).join(' ');
      if (VKLG.normalize(alternate) === VKLG.normalize(query)) alternate = track.title;
      if (VKLG.normalize(alternate) !== VKLG.normalize(query)) {
        const extra = await search(alternate, track);
        const combined = new Map([...songs, ...extra].map(song => [song.url, song]));
        songs = [...combined.values()].sort((a, b) => b.score - a.score).slice(0, 6);
      }
    }
    return { songs };
  }

  const url = VKLG.geniusUrl(message.url);
  if (!url) throw new Error('Нужна ссылка на текст песни вида https://genius.com/…-lyrics');
  const saved = cache.get(url);
  if (saved && Date.now() - saved.time < 30 * 60 * 1000) return { html: saved.html, url };
  if (!inflight.has(url)) {
    inflight.set(url, request(url).then(html => {
      if (cache.size >= 12) cache.delete(cache.keys().next().value);
      cache.set(url, { html, time: Date.now() });
      return { html, url };
    }).finally(() => inflight.delete(url)));
  }
  return inflight.get(url);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['vklg-search', 'vklg-lyrics', 'vklg-sync', 'vklg-annotation'].includes(message?.type)) return;
  try {
    const origin = new URL(sender.url).origin;
    if (!/^https:\/\/([\w-]+\.)?vk\.(ru|com)$/.test(origin === 'null' ? sender.origin || '' : origin) || sender.id !== chrome.runtime.id) return;
  } catch { return; }
  handle(message).then(result => sendResponse({ ok: true, ...result }), error => {
    const timedOut = ['TimeoutError', 'AbortError'].includes(error.name);
    sendResponse({ ok: false, error: timedOut ? 'Genius не ответил за 14 секунд.' : error.message === 'Failed to fetch' ? 'Не удалось связаться с сервером.' : error.message });
  });
  return true;
});