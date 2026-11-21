/* Shared pure helpers; no network or page access. */
(() => {
  'use strict';
  function normalize(value) {
    return String(value || '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  function similarity(a, b) {
    a = normalize(a); b = normalize(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const left = new Set(a.split(' ')), right = new Set(b.split(' '));
    const common = [...left].filter(word => right.has(word)).length;
    return 2 * common / (left.size + right.size);
  }
  function songScore(song, track) {
    return similarity(song.title, track.title) * 0.65 + similarity(song.artist, track.artist) * 0.35;
  }
  function matchingSongs(songs, track) {
    return songs.map(song => ({ ...song, titleMatch:similarity(song.title, track.title), artistMatch:similarity(song.artist, track.artist) }))
      .filter(song => geniusUrl(song.url) && song.titleMatch >= (track.artist ? 0.72 : 0.9) && (!track.artist || song.artistMatch >= 0.2))
      .sort((a, b) => songScore(b, track) - songScore(a, track));
  }
  function geniusUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'genius.com' || url.username || url.password || url.port) return null;
      if (!/^\/[\w%.-]+-lyrics\/?$/i.test(url.pathname)) return null;
      return url.origin + url.pathname;
    } catch { return null; }
  }
  function searchUrl(query) { return 'https://genius.com/search?q=' + encodeURIComponent(query); }

  function extractLyrics(html, Parser = globalThis.DOMParser) {
    const doc = new Parser().parseFromString(html, 'text/html');
    let containers = [...doc.querySelectorAll('[data-lyrics-container="true"]')];
    if (!containers.length) containers = [...doc.querySelectorAll('.lyrics')];
    if (!containers.length) return null;

    const rawLines = [];
    let currentTokens = [];

    function flush() {
      const text = currentTokens.map(t => t.text).join('').replace(/\r/g, '');
      rawLines.push({ text, tokens: currentTokens });
      currentTokens = [];
    }

    function walk(node, currentRefId = null) {
      if (node.nodeType === 3) {
        const val = node.nodeValue;
        if (!val) return;
        const parts = val.split('\n');
        for (let i = 0; i < parts.length; i++) {
          if (parts[i]) currentTokens.push({ text: parts[i], refId: currentRefId });
          if (i < parts.length - 1) flush();
        }
        return;
      }
      if (node.nodeType !== 1) return;
      if (['SCRIPT', 'STYLE', 'BUTTON', 'SVG'].includes(node.tagName)) return;
      if (node.tagName === 'BR') {
        flush();
        return;
      }
      if (node.matches('[data-exclude-from-selection="true"], [aria-hidden="true"]')) return;

      let refId = currentRefId;
      if (node.tagName === 'A') {
        const href = node.getAttribute('href') || '';
        const match = href.match(/\b(?:referents|annotations)?\/?(\d+)\b/);
        if (match) refId = match[1];
      }

      for (const child of node.childNodes) walk(child, refId);

      if (['P', 'DIV'].includes(node.tagName)) flush();
    }

    for (const c of containers) {
      walk(c);
      flush();
    }

    const lines = [];
    let prevEmpty = true;
    for (const line of rawLines) {
      const empty = !line.text.trim();
      if (empty && prevEmpty) continue;
      lines.push(line);
      prevEmpty = empty;
    }
    while (lines.length && !lines[lines.length - 1].text.trim()) lines.pop();

    return {
      lines,
      fullText: lines.map(l => l.text).join('\n')
    };
  }

  globalThis.VKLG = Object.freeze({ normalize, similarity, songScore, matchingSongs, geniusUrl, searchUrl, extractLyrics });
})();