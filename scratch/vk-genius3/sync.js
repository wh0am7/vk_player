/* Timing and alignment helpers. No synthetic timing or network access. */
(() => {
  'use strict';
  const lineKey = text => String(text || '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const section = text => /^\s*\[[^\]]+\]\s*$/.test(text);

  function parseLrc(value) {
    if (typeof value !== 'string' || value.length > 250000) return [];
    if ([...value.matchAll(/\[offset:([^\]]*)\]/gi)].some(match => !/^[+-]?0+$/.test(match[1].trim()))) return [];
    const result = [];
    for (const raw of value.split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
      if (!tags.length) continue;
      const text = raw.replace(/\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:[0-5]\d(?:\.\d{1,3})?>/g, '').trim();
      for (const tag of tags) result.push({ time:Number(tag[1]) * 60 + Number(tag[2]) + Number('0.' + (tag[3] || '0')), text });
    }
    return result.sort((a, b) => a.time - b.time).slice(0, 1500);
  }

  function versionTags(title) {
    return [...String(title || '').toLowerCase().matchAll(/\b(live|remix|slowed|sped\s*up|nightcore|acoustic|karaoke|instrumental|cover)\b|(?:ремикс|лайв|замедлен|ускорен|акустик)/g)].map(match => match[0].replace(/\s/g, '')).sort().join(',');
  }

  function artistMatches(actual, expected) {
    if (!actual || !expected) return false;
    const artist = ' ' + VKLG.normalize(actual) + ' ';
    const collaborators = String(expected).split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i).map(VKLG.normalize).filter(Boolean);
    return collaborators.some(name => artist.includes(' ' + name + ' ')) || VKLG.similarity(actual, expected) >= 0.8;
  }

  function timingCandidates(records, track) {
    const duration = Number(track.duration);
    return records.filter(record => typeof record.syncedLyrics === 'string' && record.syncedLyrics.length &&
      VKLG.similarity(record.trackName, track.title) >= 0.85 &&
      (!track.artist || artistMatches(record.artistName, track.artist)) &&
      versionTags(record.trackName) === versionTags(track.title) &&
      (!(duration > 0) || Number.isFinite(Number(record.duration)) && Math.abs(Number(record.duration) - duration) <= 2.5))
      .map(record => ({ id:record.id, title:record.trackName, artist:record.artistName, duration:Number(record.duration), lrc:record.syncedLyrics,
        score:VKLG.songScore({ title:record.trackName, artist:record.artistName }, track) - (duration > 0 ? Math.abs(Number(record.duration) - duration) * 0.03 : 0) }))
      .sort((a, b) => b.score - a.score).slice(0, 5);
  }

  function lineSimilarity(a, b) {
    if (a === b) return 1;
    if (!a || !b) return 0;
    const left = new Set(a.split(' ')), right = new Set(b.split(' '));
    let common = 0;
    for (const word of left) if (right.has(word)) common++;
    return 2 * common / (left.size + right.size);
  }

  function alignLyrics(lyrics, lrc) {
    const lines = String(lyrics || '').split('\n');
    const sung = lines.map((text, index) => ({ index, key:section(text) ? '' : lineKey(text) })).filter(line => line.key);
    const timeline = parseLrc(lrc);
    const timed = timeline.map((line, index) => ({ index, key:section(line.text) ? '' : lineKey(line.text) })).filter(line => line.key);
    const n = sung.length, m = timed.length;
    if (n < 2 || m < 2 || n > 800 || m > 800) return null;
    const width = m + 1, dp = new Float32Array((n + 1) * width), scores = new Float32Array(n * m);
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
      const score = lineSimilarity(sung[i - 1].key, timed[j - 1].key);
      scores[(i - 1) * m + j - 1] = score;
      dp[i * width + j] = Math.max(dp[(i - 1) * width + j], dp[i * width + j - 1], score >= 0.78 ? dp[(i - 1) * width + j - 1] + score : 0);
    }
    const events = timeline.map(line => ({ time:line.time, line:-1 }));
    let i = n, j = m, matched = 0;
    while (i > 0 && j > 0) {
      const score = scores[(i - 1) * m + j - 1];
      if (score >= 0.78 && Math.abs(dp[i * width + j] - dp[(i - 1) * width + j - 1] - score) < 0.001) {
        events[timed[j - 1].index].line = sung[i - 1].index; matched++; i--; j--;
      } else if (dp[(i - 1) * width + j] >= dp[i * width + j - 1]) i--; else j--;
    }
    if (matched < 2 || matched / n < 0.72 || matched / m < 0.65) return null;
    return { lines, events, coverage:matched / n };
  }

  function activeLines(events, position) {
    if (!Number.isFinite(position) || position < 0) return [];
    let left = 0, right = events.length;
    while (left < right) { const mid = (left + right) >>> 1; if (events[mid].time <= position) left = mid + 1; else right = mid; }
    if (!left) return [];
    const time = events[left - 1].time, result = [];
    for (let index = left - 1; index >= 0 && events[index].time === time; index--) if (events[index].line >= 0) result.push(events[index].line);
    return [...new Set(result)].sort((a, b) => a - b);
  }

  function sameTrack(playing, track) {
    return !!playing?.title && VKLG.similarity(playing.title, track.title) >= 0.9 &&
      (!playing.artist || !track.artist || artistMatches(playing.artist, track.artist)) &&
      versionTags(playing.title) === versionTags(track.title);
  }

  globalThis.VKLS = Object.freeze({ lineKey, parseLrc, timingCandidates, alignLyrics, activeLines, sameTrack, artistMatches });
})();