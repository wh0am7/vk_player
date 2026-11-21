(() => {
  'use strict';
  const VERSION = '1.8.3';
  if (globalThis.__vklgController?.version === VERSION) return;
  globalThis.__vklgController?.destroy();

  const DIALOG = '.box_layout, .audio_layer, #audio_layer, [role="dialog"], [aria-modal="true"], .popup_box_container, [class*="LyricsModal" i], [class*="LyricsPopup" i], [class*="AudioLayer__root"], [class*="AudioLayer_root"]';
  const HINT = '[class*="lyrics" i], [id*="lyrics" i], [data-testid*="lyrics" i]';
  const BODY = '.audio_lyrics_text, .audio_lyrics__text, .audio_layer__lyrics_text, .audio_layer_lyrics_text, .audio_layer_text, .audio_layer__text, .audio_layer__lyrics, .audio_layer_lyrics, .audio_lyrics_content, .audio_lyrics__content, .audio_lyrics_wrap, .audio_lyrics, [data-testid="audio-lyrics-text"], [data-testid="audio-lyrics"], [class*="lyrics" i][class*="text" i], [class*="lyrics" i][class*="content" i], [class*="lyrics" i][class*="body" i]';
  const ROW = '.audio_row, [data-audio], [data-testid="audio-row"], [data-testid*="AudioRow" i], [class*="AudioRow__root"], [class*="AudioRow_root"]';
  const CONTROL = 'button, input, audio, video, [role="slider"], [role="button"], [class*="playback" i], [class*="controls" i], [class*="player" i], [class*="footer" i], [class*="progress" i], [class*="seek" i]';
  const BAD_IDENTITY = /header|title|artist|performer|author|cover|footer|player|playback|control|button|icon|menu|slider|progress|seek|time|duration|(?:__|_|-)line(?:__|_|-|\b)|syllable|word/i;
  const states = new Map();
  const lifetime = new AbortController();
  let scheduled = false, lyricsClickAt = 0, contextTrack = null, contextAt = 0, pageTrack = null;
  let playback = null, playbackAt = 0, playbackTimer = null;
  let currentFontSize = 14;
  let syncEnabled = true;
  let auraEl = null;

  // Реактивный аудио-пульс
  let rawBass = 0, rawEnergy = 0;
  document.addEventListener('vklg:audio-beat', event => {
    try {
      const data = JSON.parse(event.detail);
      rawBass = data.bass || 0;
      rawEnergy = data.energy || 0;
    } catch {}
  }, { signal: lifetime.signal });

  if (chrome.storage?.local) {
    chrome.storage.local.get({ vklg_font_size: 14, vklg_sync_enabled: true }, res => {
      if (res?.vklg_font_size) {
        currentFontSize = res.vklg_font_size;
        for (const s of states.values()) {
          s.host.style.setProperty('--vklg-font-size', `${currentFontSize}px`);
          if (s.body) s.body.style.fontSize = `${currentFontSize}px`;
          const valEl = s.host.shadowRoot?.querySelector('.font-val');
          if (valEl) valEl.textContent = `${currentFontSize}px`;
        }
      }
      if (typeof res?.vklg_sync_enabled === 'boolean') {
        syncEnabled = res.vklg_sync_enabled;
        for (const s of states.values()) s.applySyncToggleUI();
      }
    });
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function visible(node) { return !!node?.isConnected && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden'; }
  function identity(node) { return [node.id, node.getAttribute('class'), node.getAttribute('data-testid')].join(' '); }
  function text(node) {
    if (!node) return '';
    function walk(child) {
      if (child.nodeType === 3) return child.nodeValue;
      if (child.nodeType !== 1 || child.matches('script, style, svg, button, [aria-hidden="true"], [data-vklg-host]')) return '';
      return [...child.childNodes].map(walk).join(' ');
    }
    return walk(node).replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  function metadataText(root, selectors, body) {
    if (!root) return '';
    for (const selector of selectors) {
      for (const node of root.querySelectorAll(selector)) {
        if (node.querySelector(selector)) continue;
        if (node.closest('[data-vklg-host]') || body?.contains(node) || node.closest('button, [role="menuitem"]')) continue;
        const value = text(node);
        if (value && value.length <= 240 && !/^(?:текст песни|lyrics|показать текст)$/i.test(value)) return value;
      }
    }
    return '';
  }
  function readTrack(root, body) {
    const title = metadataText(root, ['.audio_row__title_inner', '.audio_row__title', '.audio_layer__title', '.audio_layer_title', '.audio_page_player__title', '.top_audio_player_title', '[data-testid="audio-title"]', '[class*="title" i]', 'h1, h2, h3', 'strong, b'], body);
    const artist = metadataText(root, ['.audio_row__performers', '.audio_row__performer', '.audio_layer__performer', '.audio_layer_performer', '.audio_page_player__performer', '.top_audio_player_performer', '[data-testid="audio-artist"]', '[class*="artist" i], [class*="performer" i], [class*="author" i], [class*="subtitle" i]'], body);
    return { title, artist };
  }
  function compactHeaderTrack(owner, body) {
    const values = [];
    const walker = document.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && values.length < 6) {
      const parent = walker.currentNode.parentElement;
      if (!parent || body?.contains(parent) || parent.closest('[data-vklg-host], button, svg, script, style, [role="menuitem"], [aria-hidden="true"]')) continue;
      if (BAD_IDENTITY.test(identity(parent)) && /player|control|footer|time|duration/i.test(identity(parent))) continue;
      const value = walker.currentNode.nodeValue.trim();
      if (value.length < 2 || value.length > 240 || /^(?:[\d\s:/.]+|текст песни|lyrics|закрыть|оригинал|genius)$/i.test(value)) continue;
      if (body && !(parent.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      values.push(value);
    }
    return { title: values[0] || '', artist: values[1] || '' };
  }
  function currentTrack(owner, body) {
    const local = readTrack(owner, body);
    const header = owner ? compactHeaderTrack(owner, body) : {};
    if (!local.title && header.title) local.title = header.title;
    if (!local.artist && header.title === local.title) local.artist = header.artist || '';
    const remembered = Date.now() - contextAt < 20000 ? contextTrack : null;
    const player = readTrack(document.querySelector('.audio_page_player, #top_audio_player, [data-testid="audio-player"]'));
    for (const fallback of [remembered, player, pageTrack]) {
      if (!fallback?.title) continue;
      if (!local.title) return { title:fallback.title, artist:fallback.artist || '' };
      if (!local.artist && VKLG.normalize(local.title) === VKLG.normalize(fallback.title)) local.artist = fallback.artist || '';
    }
    return local;
  }
  function remember(event) {
    const row = event.target.closest?.(ROW);
    if (!row) return;
    const track = readTrack(row);
    if (track.title) { contextTrack = track; contextAt = Date.now(); }
  }
  function requestPageTrack() { document.dispatchEvent(new Event('vklg:request-track')); }
  document.addEventListener('vklg:track', event => {
    try {
      const track = JSON.parse(event.detail);
      if (typeof track.title === 'string') pageTrack = { title:track.title.slice(0, 240), artist:String(track.artist || '').slice(0, 240), cover:track.cover || '' };
    } catch {}
  }, { signal:lifetime.signal });

  document.addEventListener('vklg:playback', event => {
    try {
      const sample = JSON.parse(event.detail);
      if (typeof sample.title !== 'string' || sample.position !== null && (!Number.isFinite(sample.position) || sample.position < 0 || sample.position > 86400)) return;
      playback = { title:sample.title.slice(0, 240), artist:String(sample.artist || '').slice(0, 240), position:sample.position,
        duration:Number.isFinite(sample.duration) && sample.duration > 0 ? sample.duration : null, playing:sample.playing === true, ended:sample.ended === true, cover:sample.cover || '' };
      playbackAt = performance.now();
      for (const s of states.values()) s.tick();
    } catch {}
  }, { signal:lifetime.signal });

  function requestPlayback() { document.dispatchEvent(new Event('vklg:request-playback')); }
  function pollPlayback() { requestPlayback(); for (const s of states.values()) s.tick(); }
  function updatePlaybackPolling() {
    const needed = syncEnabled && [...states.values()].some(s => s.needsPlayback());
    if (needed && !playbackTimer) { playbackTimer = setInterval(pollPlayback, 180); pollPlayback(); }
    if (!needed && playbackTimer) { clearInterval(playbackTimer); playbackTimer = null; }
  }

  function findCoverUrl(owner) {
    const dialogImg = owner?.querySelector('img[src*="userapi"], img[src*="vk"], img');
    if (dialogImg?.src && !dialogImg.src.startsWith('data:image/svg')) return dialogImg.src;
    if (playback?.cover) return playback.cover;
    if (pageTrack?.cover) return pageTrack.cover;
    const playerImg = document.querySelector('.audio_page_player img, #top_audio_player img, [data-testid="audio-player"] img');
    return playerImg?.src || '';
  }

  function ensureAura() {
    if (!auraEl || !auraEl.isConnected) {
      auraEl = document.querySelector('.vklg-modal-aura');
      if (!auraEl) {
        auraEl = document.createElement('div');
        auraEl.className = 'vklg-modal-aura';
        document.body.appendChild(auraEl);
      }
    }
    return auraEl;
  }

  function safeBody(node) {
    if (!node || node.closest('[data-vklg-host]') || BAD_IDENTITY.test(identity(node)) || node.matches('a, button, input, svg, [role="button"], [role="menuitem"]')) return false;
    return ![...node.querySelectorAll(CONTROL)].some(control => !/lyrics.*(?:line|verse)|(?:line|verse).*lyrics/i.test(identity(control)));
  }
  function findBody(owner) {
    const candidates = [...owner.querySelectorAll(BODY)].filter(safeBody);
    const outer = candidates.filter(node => !candidates.some(other => other !== node && other.contains(node)));
    if (outer.length) return outer.sort((a, b) => text(b).length - text(a).length)[0];
    const hints = [...owner.querySelectorAll(HINT)].filter(node => safeBody(node) && !/modal|popup|root/i.test(identity(node)));
    if (hints.length) return hints.find(node => !hints.some(other => other !== node && other.contains(node))) || null;
    if (Date.now() - lyricsClickAt < 12000 || /lyrics|текст песни/i.test(owner.getAttribute('aria-label') || '')) {
      const generic = [...owner.querySelectorAll('.box_body, .audio_layer__body, [class*="ModalBody" i], [class*="content" i], [class*="scroll" i]')].filter(safeBody);
      return generic.find(node => !generic.some(other => other !== node && other.contains(node))) || null;
    }
    return null;
  }
  function ownerFor(seed) {
    const known = seed.closest(DIALOG);
    if (known) return known;
    let fallback = null;
    for (let node = seed; node && node !== document.body; node = node.parentElement) {
      const rect = node.getBoundingClientRect();
      if (rect.width < 250 || rect.width > 900 || rect.height > innerHeight + 20) continue;
      const style = getComputedStyle(node);
      if (['fixed', 'absolute'].includes(style.position) && rect.height >= 150) return node;
      const parentRect = node.parentElement?.getBoundingClientRect();
      if (rect.height >= 150 && parentRect && (parentRect.width > rect.width + 120 || parentRect.height > rect.height + 150)) fallback = node;
    }
    return fallback;
  }
  function owners() {
    const result = new Set();
    for (const seed of document.querySelectorAll(HINT)) {
      if (seed.closest('[data-vklg-host]') || !visible(seed) || BAD_IDENTITY.test(identity(seed)) || seed.matches('button, a, [role="menuitem"]')) continue;
      const owner = ownerFor(seed);
      if (owner && visible(owner)) result.add(owner);
    }
    for (const owner of document.querySelectorAll(DIALOG)) {
      if (!visible(owner) || owner.closest('[data-vklg-host]')) continue;
      if (owner.querySelector(BODY) || /lyrics|текст песни/i.test(owner.getAttribute('aria-label') || '') || Date.now() - lyricsClickAt < 12000) result.add(owner);
    }
    return [...result].filter(owner => ![...result].some(other => other !== owner && other.contains(owner)));
  }

  async function message(payload) {
    try {
      const response = await chrome.runtime.sendMessage(payload);
      if (!response?.ok) throw new Error(response?.error || 'Расширение не ответило.');
      return response;
    } catch (error) {
      if (/context invalidated|receiving end/i.test(error.message)) throw new Error('Обновите страницу VK после обновления расширения.');
      throw error;
    }
  }

  const UI_CSS = `
    :host {
      display: block;
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      clear: both;
      flex: 0 0 auto;
      padding: 12px 20px 16px;
      color: var(--vkui--color_text_primary, #e7e8ea);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      text-align: left;
      --vklg-font-size: 14px;
      --vklg-accent: #ffff64;
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    .top-bar {
      position: relative;
      z-index: 2;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 0 0 14px;
      padding: 0;
      width: 100%;
    }

    .tabs {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .tab {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 32px;
      padding: 0 14px;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 20px;
      background: transparent;
      color: inherit;
      font: 600 13px/1 inherit;
      white-space: nowrap;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .tab:hover {
      background: rgba(255, 255, 255, 0.08);
    }
    .tab[aria-selected="true"] {
      background: #e7e8ea;
      color: #1e1e20;
      border-color: transparent;
    }

    .split-btn {
      display: inline-flex;
      align-items: center;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 20px;
      overflow: hidden;
      background: transparent;
    }
    .split-btn .tab-genius {
      border: none;
      border-radius: 0;
      padding: 0 12px 0 14px;
    }
    .split-btn .tab-sync {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 32px;
      padding: 0 11px;
      border: none;
      border-left: 1px solid rgba(255, 255, 255, 0.15);
      background: transparent;
      color: rgba(255, 255, 255, 0.5);
      font-size: 13px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .split-btn .tab-sync:hover {
      color: #fff;
      background: rgba(255, 255, 255, 0.08);
    }
    .split-btn .tab-sync[data-active="true"] {
      color: var(--vklg-accent);
      background: rgba(255, 255, 100, 0.12);
      font-weight: 700;
    }
    .split-btn .tab-sync[data-active="false"] {
      color: rgba(255, 255, 255, 0.3);
      text-decoration: line-through;
    }

    .font-controls {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      background: rgba(255, 255, 255, 0.06);
      padding: 2px 6px;
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .font-btn {
      background: none;
      border: none;
      color: inherit;
      cursor: pointer;
      font-weight: 700;
      font-size: 11px;
      padding: 4px 6px;
      border-radius: 6px;
      opacity: 0.75;
    }
    .font-btn:hover {
      opacity: 1;
      background: rgba(255, 255, 255, 0.1);
    }
    .font-val {
      font-size: 11px;
      opacity: 0.6;
      min-width: 26px;
      text-align: center;
    }

    .panel {
      position: relative;
      margin-top: 10px;
      overflow-wrap: anywhere;
    }

    .ambient-canvas {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 0;
      border-radius: 10px;
      opacity: 0.38;
    }

    .lyrics {
      position: relative;
      z-index: 1;
      white-space: normal;
      line-height: 1.8;
      margin: 0;
      font-size: var(--vklg-font-size, 14px);
    }

    .lyric-line {
      display: block;
      white-space: pre-wrap;
      min-height: 1.8em;
      padding: 1px 6px;
      border-radius: 4px;
      transition: color 0.18s ease, background 0.18s ease;
    }

    .lyrics.following .lyric-line {
      color: rgba(255, 255, 255, 0.4);
    }
    .lyrics.following .lyric-line.active {
      color: var(--vklg-accent);
      background: rgba(255, 255, 100, 0.16);
      font-weight: 600;
      text-shadow: 0 0 10px rgba(255, 255, 100, 0.35);
      border-radius: 6px;
    }

    .annotation-group {
      background: rgba(255, 255, 100, 0.1);
      border-left: 2.5px solid var(--vklg-accent);
      border-radius: 0 4px 4px 0;
      margin: 4px 0;
      padding: 2px 4px;
      cursor: pointer;
    }
    .annotation-group:hover {
      background: rgba(255, 255, 100, 0.18);
    }

    .annotated-inline {
      background: rgba(255, 255, 100, 0.18);
      border-bottom: 1.5px solid var(--vklg-accent);
      border-radius: 2px;
      cursor: pointer;
      padding: 0 2px;
    }
    .annotated-inline:hover {
      background: rgba(255, 255, 100, 0.3);
    }

    .annotation-box {
      position: relative;
      z-index: 2;
      display: block;
      margin: 10px 0 14px;
      padding: 14px;
      background: #252528;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-left: 3px solid var(--vklg-accent);
      border-radius: 6px;
      font-size: 13px;
      line-height: 1.55;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
    }
    .annotation-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
      font-size: 11px;
      font-weight: 600;
      color: var(--vklg-accent);
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    .annotation-close {
      cursor: pointer;
      border: none;
      background: none;
      color: inherit;
      font-size: 14px;
      padding: 0 4px;
      opacity: 0.7;
    }
    .annotation-close:hover { opacity: 1; }
    .annotation-content {
      color: #eee;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .source {
      position: relative;
      z-index: 1;
      font-size: 11px;
      opacity: 0.55;
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
    }
    .sync-state {
      display: block;
      margin-top: 3px;
    }

    .status {
      position: relative;
      z-index: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      min-height: 220px;
      padding: 28px 8px;
      text-align: center;
    }
    .status p { margin: 0; font-size: 13px; }
    .detail { font-size: 12px !important; opacity: 0.65; max-width: 320px; }
    .spinner {
      width: 22px;
      height: 22px;
      border: 2px solid rgba(255, 255, 255, 0.2);
      border-top-color: var(--vklg-accent);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    .search-link {
      display: inline-block;
      border-radius: 20px;
      padding: 6px 14px;
      background: rgba(255, 255, 100, 0.14);
      color: inherit;
      text-decoration: none;
      font-size: 12px;
      font-weight: 600;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  `;

  function mount(owner, body) {
    if (states.has(owner) || owner.querySelector('[data-vklg-host]')) return;
    const host = element('div');
    host.setAttribute('data-vklg-host', VERSION);
    owner.setAttribute('data-vklg-owner', VERSION);
    const shadow = host.attachShadow({ mode:'open' });
    const style = element('style', '', UI_CSS);

    const topBar = element('div', 'top-bar');
    const tabs = element('div', 'tabs'); tabs.setAttribute('role', 'tablist');
    const original = element('button', 'tab', 'Оригинал');

    const splitBtn = element('div', 'split-btn');
    const genius = element('button', 'tab tab-genius', 'Genius');
    const syncToggle = element('button', 'tab-sync', '♪');
    syncToggle.type = 'button';
    syncToggle.title = 'Переключить синхронизацию караоке';
    splitBtn.append(genius, syncToggle);

    for (const t of [original, genius]) { t.type = 'button'; t.setAttribute('role', 'tab'); }
    tabs.append(original, splitBtn);

    const fontControls = element('div', 'font-controls');
    const btnMinus = element('button', 'font-btn', 'A−');
    const fontVal = element('span', 'font-val', `${currentFontSize}px`);
    const btnPlus = element('button', 'font-btn', 'A+');
    fontControls.append(btnMinus, fontVal, btnPlus);
    topBar.append(tabs, fontControls);

    const panel = element('div', 'panel'); panel.id = 'genius-panel';
    const canvas = element('canvas', 'ambient-canvas');
    shadow.append(style, topBar, panel);
    body.before(host);

    let selected = false, token = 0, loading = false, done = false, signature = '';
    let syncPending = false, alignment = null, lineNodes = [], lyricsNode = null, syncNote = null;
    let activeKey = '', manualScrollUntil = 0, timingDuration = null, lookupDuration = null, durationRetried = false, loadedLyricsData = null;
    const interactions = new AbortController();
    let layoutRequest = null, fallbackScroll = false;
    const layoutObserver = new ResizeObserver(scheduleLayout);
    let frame = body.closest(DIALOG) || owner;
    for (const node of new Set([frame, host, host.parentElement])) if (node) layoutObserver.observe(node);
    window.addEventListener('resize', scheduleLayout, { signal:interactions.signal });

    // === ДВИЖОК АУДИО-ПУЛЬСАЦИИ И ВОЛН ===
    const ctx = canvas.getContext('2d');
    let animId = null, phase = 0;
    let smoothBass = 0, smoothEnergy = 0;

    function resizeCanvas() {
      const rect = panel.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
    }

    function renderLoop() {
      if (!selected || !host.isConnected) return;
      const isPlaying = playback?.playing === true;

      // Быстрая атака на удар бочки, плавный естественный спад (без стробоскопа)
      const targetBass = isPlaying ? Math.pow(rawBass, 1.6) : 0;
      const targetEnergy = isPlaying ? rawEnergy : 0;

      if (targetBass > smoothBass) {
        smoothBass += (targetBass - smoothBass) * 0.4;
      } else {
        smoothBass += (targetBass - smoothBass) * 0.07;
      }
      smoothEnergy += (targetEnergy - smoothEnergy) * 0.1;

      // 1. Динамическое дыхание внешней ауры в такт басу
      if (auraEl && auraEl.style.display !== 'none') {
        const scaleVal = 1 + smoothBass * 0.08;
        const opacityVal = 0.42 + smoothBass * 0.38;
        const brightnessVal = 0.85 + smoothBass * 0.45;
        auraEl.style.transform = `scale(${scaleVal.toFixed(3)})`;
        auraEl.style.opacity = isPlaying ? opacityVal.toFixed(3) : '0.18';
        auraEl.style.filter = `blur(60px) saturate(240%) brightness(${brightnessVal.toFixed(2)})`;
      }

      // 2. Отрисовка мягких волн за текстом
      resizeCanvas();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (isPlaying && (smoothEnergy > 0.01 || smoothBass > 0.01)) {
        phase += 0.02 + smoothBass * 0.05;

        const waves = [
          { freq: 0.003, amp: 14 + smoothBass * 42, speed: 1.0, color: 'rgba(255, 255, 100, 0.16)' },
          { freq: 0.005, amp: 8 + smoothEnergy * 30, speed: -1.3, color: 'rgba(255, 215, 60, 0.11)' },
          { freq: 0.0018, amp: 18 + smoothBass * 55, speed: 0.7, color: 'rgba(255, 255, 160, 0.07)' }
        ];

        for (const wave of waves) {
          ctx.beginPath();
          const baseHeight = h * 0.7;
          ctx.moveTo(0, h);

          for (let x = 0; x <= w; x += 8) {
            const y = baseHeight + Math.sin(x * wave.freq + phase * wave.speed) * wave.amp
                                 + Math.cos(x * wave.freq * 0.5 + phase) * (wave.amp * 0.4);
            if (x === 0) ctx.lineTo(x, y);
            else ctx.lineTo(x, y);
          }

          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = wave.color;
          ctx.fill();
        }
      }

      animId = requestAnimationFrame(renderLoop);
    }

    function updateAura() {
      if (!selected || !owner.isConnected || !visible(owner)) {
        if (auraEl) auraEl.style.display = 'none';
        return;
      }
      const coverUrl = findCoverUrl(owner);
      if (!coverUrl) {
        if (auraEl) auraEl.style.display = 'none';
        return;
      }

      const aura = ensureAura();
      const rect = owner.getBoundingClientRect();
      const computed = getComputedStyle(owner);
      const z = parseInt(computed.zIndex, 10);
      const auraZ = !isNaN(z) ? Math.max(1, z - 1) : 99;

      aura.style.display = 'block';
      aura.style.top = `${Math.floor(rect.top - 24)}px`;
      aura.style.left = `${Math.floor(rect.left - 24)}px`;
      aura.style.width = `${Math.ceil(rect.width + 48)}px`;
      aura.style.height = `${Math.ceil(rect.height + 48)}px`;
      aura.style.zIndex = String(auraZ);

      if (aura.dataset.cover !== coverUrl) {
        aura.dataset.cover = coverUrl;
        aura.style.backgroundImage = `url("${coverUrl}")`;
      }

      const isPaused = playback && playback.playing === false;
      aura.setAttribute('data-paused', String(isPaused));
    }

    function startVisualizer() {
      if (!animId) animId = requestAnimationFrame(renderLoop);
    }
    function stopVisualizer() {
      if (animId) { cancelAnimationFrame(animId); animId = null; }
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      smoothBass = 0;
      smoothEnergy = 0;
      if (auraEl) auraEl.style.display = 'none';
    }

    function applySyncToggleUI() {
      syncToggle.setAttribute('data-active', String(syncEnabled));
      if (!syncEnabled && lyricsNode) {
        lyricsNode.classList.remove('following');
        for (const node of lineNodes) node?.classList.remove('active');
        activeKey = '';
      } else if (syncEnabled && alignment) {
        activeKey = '\u0000';
        tick();
      }
      updatePlaybackPolling();
    }
    applySyncToggleUI();

    syncToggle.addEventListener('click', e => {
      e.stopPropagation();
      syncEnabled = !syncEnabled;
      if (chrome.storage?.local) chrome.storage.local.set({ vklg_sync_enabled: syncEnabled });
      applySyncToggleUI();
    });

    const state = { owner, body, host, select, applySyncToggleUI, track:currentTrack(owner, body),
      needsPlayback() { return selected && visible(host); },
      tick() { 
        tick(); 
        updateAura();
      },
      update() {
        const freshBody = findBody(owner);
        if (freshBody && freshBody !== state.body) {
          state.body.removeAttribute('data-vklg-hidden');
          state.body = freshBody;
          freshBody.style.fontSize = `${currentFontSize}px`;
          freshBody.before(host);
          if (selected) freshBody.setAttribute('data-vklg-hidden', 'true');
        } else if (!host.isConnected && state.body.isConnected) state.body.before(host);

        const currentFrame = state.body.closest(DIALOG) || owner;
        if (currentFrame !== frame) { 
          layoutObserver.unobserve(frame); 
          frame = currentFrame; 
          layoutObserver.observe(frame); 
        }
        scheduleLayout();
        updateAura();

        const fresh = currentTrack(owner, state.body);
        if (fresh.title && (fresh.title !== state.track.title || fresh.artist !== state.track.artist)) {
          state.track = fresh;
          if (loading && !signature) return;
          token++; done = false; loading = false; resetSync();
          if (selected) load();
        }
      },
      dispose() {
        token++; interactions.abort(); layoutObserver.disconnect(); cancelAnimationFrame(layoutRequest);
        stopVisualizer(); resetSync(); state.body.removeAttribute('data-vklg-hidden'); host.remove(); owner.removeAttribute('data-vklg-owner');
      }
    };
    states.set(owner, state);

    function applyFontSize(size) {
      currentFontSize = Math.min(24, Math.max(12, size));
      host.style.setProperty('--vklg-font-size', `${currentFontSize}px`);
      if (state.body) state.body.style.fontSize = `${currentFontSize}px`;
      fontVal.textContent = `${currentFontSize}px`;
      if (chrome.storage?.local) chrome.storage.local.set({ vklg_font_size: currentFontSize });
    }
    applyFontSize(currentFontSize);
    btnMinus.addEventListener('click', () => applyFontSize(currentFontSize - 1));
    btnPlus.addEventListener('click', () => applyFontSize(currentFontSize + 1));

    function resetSync() {
      syncPending = false; alignment = null; lineNodes = []; lyricsNode = null; syncNote = null;
      activeKey = ''; timingDuration = null; lookupDuration = null; durationRetried = false; loadedLyricsData = null;
      updatePlaybackPolling();
    }

    function footerElement() {
      const top = host.getBoundingClientRect().top;
      return [...frame.querySelectorAll('footer, [class*="footer" i], [class*="player" i], [class*="playback" i], [class*="controls" i]')]
        .filter(node => {
          if (node.closest('[data-vklg-host]') || !visible(node)) return false;
          const rect = node.getBoundingClientRect();
          return rect.height >= 20 && rect.height <= 160 && rect.top > top && rect.width > frame.clientWidth * 0.35;
        }).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] || null;
    }

    function nativeScrollArea(footer = footerElement()) {
      const bounds = frame.getBoundingClientRect(), footerTop = footer?.getBoundingClientRect().top ?? Infinity;
      for (let node = host.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
        if (node === frame || footer && node.contains(footer)) continue;
        const s = getComputedStyle(node), rect = node.getBoundingClientRect();
        const scrollable = /auto|scroll|overlay/.test(s.overflowY) || s.overflowY === 'hidden' && /scroll/i.test(identity(node));
        if (scrollable && node.clientHeight > 0 && rect.bottom <= Math.min(bounds.bottom, footerTop) + 2) return node;
      }
      return null;
    }

    function scheduleLayout() {
      if (interactions.signal.aborted || layoutRequest !== null) return;
      layoutRequest = requestAnimationFrame(() => { 
        layoutRequest = null; 
        refreshLayout(); 
        updateAura();
      });
    }

    function refreshLayout() {
      if (!host.isConnected || !selected || !visible(host)) return;
      const footer = footerElement();
      const native = nativeScrollArea(footer);
      if (fallbackScroll !== !native) activeKey = '\u0000';
      fallbackScroll = !native;
      function setStyle(name, value) { if (panel.style.getPropertyValue(name) !== value) panel.style.setProperty(name, value); }
      if (native) {
        for (const name of ['max-height', 'overflow-y', 'overflow-x', 'overscroll-behavior', 'scrollbar-width']) panel.style.removeProperty(name);
        panel.removeAttribute('data-scroll');
        return;
      }
      const bounds = frame.getBoundingClientRect(), panelTop = panel.getBoundingClientRect().top;
      let bottom = Math.min(innerHeight - 16, bounds.bottom);
      if (bounds.height > innerHeight - 24 || bounds.top < 0) bottom = innerHeight - 16;
      if (footer) {
        const rect = footer.getBoundingClientRect(), pos = getComputedStyle(footer).position;
        bottom = Math.min(bottom, ['absolute', 'fixed', 'sticky'].includes(pos) ? rect.top - 8 : bounds.bottom - rect.height - 12);
      }
      const height = Math.floor(Math.max(40, Math.min(480, innerHeight * 0.6, bottom - panelTop - 12)));
      setStyle('max-height', height + 'px'); setStyle('overflow-y', 'auto'); setStyle('overflow-x', 'hidden');
      setStyle('overscroll-behavior', 'contain'); setStyle('scrollbar-width', 'thin'); panel.setAttribute('data-scroll', 'fallback');
    }

    function scrollArea() {
      refreshLayout();
      return fallbackScroll ? panel : nativeScrollArea();
    }

    function followLine(index) {
      if (performance.now() < manualScrollUntil || !selected || !visible(host) || !syncEnabled) return;
      const area = scrollArea(), line = lineNodes[index];
      if (!area || !line) return;
      const view = area.getBoundingClientRect(), rect = line.getBoundingClientRect();
      if (rect.top >= view.top + area.clientHeight * 0.25 && rect.bottom <= view.top + area.clientHeight * 0.7) return;
      const top = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, area.scrollTop + rect.top - view.top - area.clientHeight * 0.42));
      area.scrollTo({ top, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }

    async function showAnnotation(refId, targetNode) {
      const existing = panel.querySelector('.annotation-box');
      if (existing) {
        const isSame = existing.previousElementSibling === targetNode || existing.parentElement === targetNode;
        existing.remove();
        if (isSame) return;
      }

      const box = element('div', 'annotation-box');
      const head = element('div', 'annotation-header');
      head.append(element('span', '', 'Аннотация Genius'), element('button', 'annotation-close', '✕'));
      const content = element('div', 'annotation-content', 'Загрузка пояснения…');
      box.append(head, content);
      head.querySelector('.annotation-close').onclick = e => { e.stopPropagation(); box.remove(); };

      const anchor = targetNode.closest('.annotation-group') || targetNode.closest('.lyric-line') || targetNode;
      anchor.after(box);

      try {
        const res = await message({ type: 'vklg-annotation', id: refId });
        content.textContent = res.annotation;
      } catch (err) {
        content.textContent = err.message || 'Не удалось загрузить пояснение.';
      }
    }

    function renderLineTokens(tokens, allowInlineSpan = true) {
      const frag = document.createDocumentFragment();
      let currentSpan = null, currentRef = null;

      for (const tok of tokens) {
        if (tok.refId && allowInlineSpan) {
          if (!currentSpan || currentRef !== tok.refId) {
            currentRef = tok.refId;
            const span = element('span', 'annotated-inline');
            span.dataset.refId = tok.refId;
            const id = tok.refId;
            span.addEventListener('click', e => { e.stopPropagation(); showAnnotation(id, span); });
            currentSpan = span;
            frag.appendChild(span);
          }
          currentSpan.textContent += tok.text;
        } else {
          currentSpan = null;
          frag.appendChild(document.createTextNode(tok.text));
        }
      }
      return frag;
    }

    function renderUnifiedLyrics(parsed) {
      const frag = document.createDocumentFragment();
      lineNodes = new Array(parsed.lines.length);
      const lines = parsed.lines;

      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        const isEntireAnnotated = line.tokens?.length && line.tokens.every(t => t.refId && t.refId === line.tokens[0].refId);

        if (isEntireAnnotated) {
          const refId = line.tokens[0].refId;
          let j = i;
          while (j < lines.length && lines[j].tokens?.length && lines[j].tokens.every(t => t.refId === refId)) {
            j++;
          }

          const group = element('div', 'annotation-group');
          group.dataset.refId = refId;
          group.addEventListener('click', e => {
            e.stopPropagation();
            showAnnotation(refId, group);
          });

          for (let k = i; k < j; k++) {
            const lineEl = element('div', 'lyric-line');
            lineEl.appendChild(renderLineTokens(lines[k].tokens, false));
            group.appendChild(lineEl);
            lineNodes[k] = lineEl;
          }

          frag.appendChild(group);
          i = j;
        } else {
          const lineEl = element('div', 'lyric-line');
          if (line.tokens && line.tokens.length) {
            lineEl.appendChild(renderLineTokens(line.tokens, true));
          } else {
            lineEl.textContent = '\u00a0';
          }
          frag.appendChild(lineEl);
          lineNodes[i] = lineEl;
          i++;
        }
      }
      return frag;
    }

    function tick() {
      if (!alignment || !syncNote || !selected || !visible(host) || !syncEnabled) return;
      const fresh = playback && performance.now() - playbackAt < 1200;
      const same = fresh && VKLS.sameTrack(playback, state.track);
      if (same && playback.duration && !syncPending && !durationRetried && (!lookupDuration || Math.abs(lookupDuration - playback.duration) > 2.5)) {
        durationRetried = true;
        if (loadedLyricsData) void synchronize(loadedLyricsData, state.track, token);
      }
      const differentVersion = same && timingDuration && playback.duration && Math.abs(timingDuration - playback.duration) > 2.5;
      const valid = same && playback.position !== null && !differentVersion;
      const active = valid && !playback.ended ? VKLS.activeLines(alignment.events, playback.position) : [];
      const key = active.join(',');
      lyricsNode.classList.toggle('following', !!valid);
      if (key !== activeKey) {
        for (const node of lineNodes) { node?.classList.remove('active'); node?.removeAttribute('aria-current'); }
        for (const idx of active) { lineNodes[idx]?.classList.add('active'); lineNodes[idx]?.setAttribute('aria-current', 'true'); }
        activeKey = key;
        if (active.length) followLine(active[0]);
      }
      const label = valid ? 'Синхронизация строк · LRCLIB' : differentVersion ? 'Для этой версии песни синхронизация недоступна' : !fresh || same ? 'Не удалось получить позицию плеера VK' : 'Синхронизация доступна · включите эту песню';
      if (syncNote.textContent !== label) syncNote.textContent = label;
    }

    async function synchronize(lyricsData, track, requestToken) {
      syncPending = true; syncNote.textContent = 'Ищем синхронизацию…'; updatePlaybackPolling();
      try {
        requestPlayback();
        const duration = playback && VKLS.sameTrack(playback, track) ? playback.duration : null;
        lookupDuration = duration;
        const response = await message({ type:'vklg-sync', title:track.title, artist:track.artist, duration });
        if (requestToken !== token || !owner.isConnected) return;
        let best = null, timing = null;
        for (const candidate of response.candidates || []) {
          const mapped = VKLS.alignLyrics(lyricsData.fullText, candidate.lrc);
          if (mapped && candidate.duration > 0 && mapped.events.some(e => e.time > candidate.duration + 2.5)) continue;
          if (mapped && (!best || mapped.coverage > best.coverage)) { best = mapped; timing = candidate; }
        }
        if (!best) {
          alignment = null; activeKey = ''; lyricsNode.classList.remove('following');
          syncNote.textContent = 'Для этой песни синхронизация недоступна'; return;
        }
        alignment = best; timingDuration = timing.duration > 0 ? timing.duration : null; activeKey = '';
        syncNote.textContent = 'Синхронизация строк · LRCLIB';
        refreshLayout();
        if (syncEnabled) tick();
      } catch {
        if (requestToken === token && syncNote) syncNote.textContent = 'Синхронизация сейчас недоступна';
      } finally {
        if (requestToken === token) { syncPending = false; updatePlaybackPolling(); }
      }
    }

    const pauseFollow = () => { manualScrollUntil = performance.now() + 5000; };
    owner.addEventListener('wheel', pauseFollow, { capture:true, passive:true, signal:interactions.signal });
    owner.addEventListener('touchstart', pauseFollow, { capture:true, passive:true, signal:interactions.signal });
    owner.addEventListener('keydown', event => { if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) pauseFollow(); }, { capture:true, signal:interactions.signal });

    function fallback(headline, detail = '') {
      const box = element('div', 'status'); box.append(element('p', '', headline));
      if (detail) box.append(element('p', 'detail', detail));
      const query = [state.track.artist, state.track.title].filter(Boolean).join(' ');
      if (query) {
        const link = element('a', 'search-link', 'Искать эту песню на Genius ↗');
        link.href = VKLG.searchUrl(query); link.target = '_blank'; link.rel = 'noopener noreferrer'; box.append(link);
      }
      panel.replaceChildren(canvas, box);
      refreshLayout();
    }
    function busy(label) {
      const box = element('div', 'status'); box.append(element('span', 'spinner'), element('p', '', label)); 
      panel.replaceChildren(canvas, box); 
      refreshLayout();
    }
    async function resolveTrack(requestToken) {
      requestPageTrack();
      const deadline = Date.now() + 1600;
      do {
        if (requestToken !== token || !owner.isConnected) return null;
        const track = currentTrack(owner, state.body);
        if (track.title) { state.track = track; return track; }
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      return null;
    }

    async function load() {
      if (loading) return;
      loading = true; signature = '';
      const requestToken = ++token;
      resetSync();
      busy('Загружаем текст с Genius…');
      try {
        const track = await resolveTrack(requestToken);
        if (requestToken !== token || !owner.isConnected) return;
        if (!track?.title) { fallback('Не удалось определить песню.', 'VK ещё не передал название и исполнителя.'); return; }
        signature = track.artist + '\n' + track.title;
        const query = [track.artist, track.title].filter(Boolean).join(' ');
        const response = await message({ type:'vklg-search', query, title:track.title, artist:track.artist });
        if (requestToken !== token || !owner.isConnected) return;
        const matches = VKLG.matchingSongs(response.songs || [], track);
        if (!matches.length) { fallback('Текст песни не найден на Genius.'); return; }
        for (const song of matches.slice(0, 2)) {
          const result = await message({ type:'vklg-lyrics', url:song.url });
          if (requestToken !== token || !owner.isConnected) return;
          const parsed = VKLG.extractLyrics(result.html);
          if (!parsed || !parsed.lines.length) continue;
          loadedLyricsData = parsed;

          lyricsNode = element('div', 'lyrics');
          lyricsNode.appendChild(renderUnifiedLyrics(parsed));

          const source = element('div', 'source', 'Текст с Genius.com');
          syncNote = element('span', 'sync-state'); source.append(syncNote);
          panel.replaceChildren(canvas, lyricsNode, source);
          refreshLayout();
          updateAura();

          void synchronize(parsed, track, requestToken);
          return;
        }
        fallback('Текст песни не найден на Genius.');
      } catch (error) {
        if (requestToken === token && owner.isConnected) fallback('Не удалось загрузить текст с Genius.', error.message);
      } finally {
        if (requestToken === token) { loading = false; done = true; }
      }
    }

    function select(value) {
      selected = value; panel.hidden = !value;
      if (value) state.body.setAttribute('data-vklg-hidden', 'true'); else state.body.removeAttribute('data-vklg-hidden');
      original.setAttribute('aria-selected', String(!value)); genius.setAttribute('aria-selected', String(value));
      original.tabIndex = value ? -1 : 0; genius.tabIndex = value ? 0 : -1;
      refreshLayout();
      if (!value) {
        activeKey = '';
        stopVisualizer();
      } else {
        updateAura();
        startVisualizer();
        if (alignment && syncEnabled) { activeKey = '\u0000'; tick(); }
      }
      if (value && !done) load();
      updatePlaybackPolling();
    }

    original.addEventListener('click', () => select(false)); genius.addEventListener('click', () => select(true));
    tabs.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); select(event.key === 'Home' ? false : event.key === 'End' ? true : !selected); (selected ? genius : original).focus();
    });
    select(false);
  }

  function scan() {
    if (lifetime.signal.aborted) return;
    scheduled = false;
    for (const [owner, state] of states) {
      if (!owner.isConnected) { state.dispose(); states.delete(owner); }
      else state.update();
    }
    for (const owner of owners()) {
      if (states.has(owner) || owner.querySelector('[data-vklg-host]')) continue;
      const body = findBody(owner);
      if (body) mount(owner, body);
    }
    updatePlaybackPolling();
  }
  function schedule() { if (!lifetime.signal.aborted && !scheduled) { scheduled = true; setTimeout(scan, 80); } }
  const observer = new MutationObserver(records => {
    if (records.some(record => !record.target.closest?.('[data-vklg-host]'))) schedule();
  });
  observer.observe(document.body, { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:['class', 'style', 'hidden', 'aria-hidden'] });
  document.addEventListener('pointerdown', remember, { capture:true, signal:lifetime.signal });
  document.addEventListener('contextmenu', remember, { capture:true, signal:lifetime.signal });
  document.addEventListener('click', event => {
    if (event.composedPath().some(node => node?.hasAttribute?.('data-vklg-host'))) return;
    let node = event.target;
    for (let depth = 0; node && node !== document.body && depth < 6; depth++, node = node.parentElement) {
      const label = [text(node), node.getAttribute?.('aria-label'), node.getAttribute?.('title')].filter(Boolean).join(' ');
      if (label.length < 180 && /показать текст|текст песни|show lyrics|view lyrics/i.test(label)) {
        remember(event); requestPageTrack(); lyricsClickAt = Date.now(); schedule(); setTimeout(schedule, 400); setTimeout(schedule, 1200); return;
      }
    }
  }, { capture:true, signal:lifetime.signal });
  globalThis.__vklgController = { version:VERSION, destroy() { lifetime.abort(); observer.disconnect(); for (const state of states.values()) state.dispose(); states.clear(); clearInterval(playbackTimer); playbackTimer = null; if (auraEl) { auraEl.remove(); auraEl = null; } } };
  requestPageTrack(); scan();
})();