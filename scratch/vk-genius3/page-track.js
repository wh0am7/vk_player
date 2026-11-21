/* Read-only VK player bridge: display metadata, playback position and real-time audio analysis. */
(() => {
  'use strict';
  const VERSION = '1.8.3';
  if (globalThis.__vklgPageTrack?.version === VERSION) return;
  globalThis.__vklgPageTrack?.destroy?.();
  const lifetime = new AbortController();

  let audioCtx = null;
  let analyser = null;
  let dataArray = null;
  let currentMedia = null;

  function call(object, method) { try { return typeof object?.[method] === 'function' ? object[method]() : null; } catch { return null; } }
  function display(value) { return typeof value === 'string' ? value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').slice(0, 240) : ''; }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null; }

  function resumeAudio() {
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }
  window.addEventListener('pointerdown', resumeAudio, { capture: true, passive: true });
  window.addEventListener('keydown', resumeAudio, { capture: true, passive: true });

  function setupAudioStream(media) {
    if (!media || currentMedia === media) return;
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      resumeAudio();

      const stream = media.captureStream ? media.captureStream() : (media.mozCaptureStream ? media.mozCaptureStream() : null);
      if (stream) {
        const source = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.6;
        source.connect(analyser);
        dataArray = new Uint8Array(analyser.frequencyBinCount);
        currentMedia = media;
      }
    } catch {}
  }

  function sample() {
    let player = null;
    try { if (typeof window.getAudioPlayer === 'function') player = window.getAudioPlayer(); } catch {}
    const audio = call(player, 'getCurrentAudio');
    const metadata = navigator.mediaSession?.metadata;
    let title = display(Array.isArray(audio) ? audio[3] : audio?.title) || display(metadata?.title);
    let artist = display(Array.isArray(audio) ? audio[4] : audio?.artist || audio?.performer) || display(metadata?.artist);

    if (!title) {
      const root = document.querySelector('#top_audio_player, .audio_page_player, [data-testid="audio-player"]');
      title = display(root?.querySelector('.top_audio_player_title, .audio_page_player__title, [data-testid="audio-title"]')?.textContent?.trim());
      artist = display(root?.querySelector('.top_audio_player_performer, .audio_page_player__performer, [data-testid="audio-artist"]')?.textContent?.trim());
    }

    const bound = [player?._impl?._currentAudioEl, player?._currentAudioEl, document.querySelector('#ap_audio')].find(node => node instanceof HTMLMediaElement);
    const playingElements = [...document.querySelectorAll('audio')].filter(node => !node.paused && !node.ended);
    const media = bound || (playingElements.length === 1 ? playingElements[0] : null);

    if (media) setupAudioStream(media);

    let duration = finite(media?.duration) || finite(call(player, 'getDuration')) || finite(Array.isArray(audio) ? audio[5] : audio?.duration);
    let position = finite(media?.currentTime), playing = media ? !media.paused && !media.ended : call(player, 'isPlaying');

    if (position === null) position = finite(call(player, 'getCurrentTime'));
    if (position === null && duration > 0) {
      const progress = call(player, 'getCurrentProgress');
      if (typeof progress === 'number' && progress >= 0 && progress <= 1) position = progress * duration;
    }
    if (duration > 86400) duration = null;
    if (position !== null && (position > 86400 || duration > 0 && position > duration + 2)) position = null;

    let cover = display(metadata?.artwork?.[0]?.src) 
             || display(audio?.coverUrl || audio?.coverUrl_p || audio?.coverUrl_s || (Array.isArray(audio) ? audio[14] || audio[2] : ''));

    return { title, artist, duration, position, playing: typeof playing === 'boolean' ? playing : null, ended: !!media?.ended, cover };
  }

  // Передача низких частот (баса) для ауры и волн
  setInterval(() => {
    if (!analyser || !dataArray || !currentMedia || currentMedia.paused) {
      document.dispatchEvent(new CustomEvent('vklg:audio-beat', { detail: JSON.stringify({ bass: 0, energy: 0 }) }));
      return;
    }
    analyser.getByteFrequencyData(dataArray);

    // Первые 3 бина (до ~120 Hz) — это бочка и саб-бас
    let bassRaw = (dataArray[0] + dataArray[1] + dataArray[2]) / (3 * 255);
    let totalRaw = 0;
    for (let i = 0; i < 16; i++) totalRaw += dataArray[i];
    let energyRaw = totalRaw / (16 * 255);

    document.dispatchEvent(new CustomEvent('vklg:audio-beat', { detail: JSON.stringify({ bass: bassRaw, energy: energyRaw }) }));
  }, 30);

  document.addEventListener('vklg:request-track', () => {
    try { document.dispatchEvent(new CustomEvent('vklg:track', { detail: JSON.stringify(sample()) })); } catch {}
  }, { signal: lifetime.signal });

  document.addEventListener('vklg:request-playback', () => {
    try { document.dispatchEvent(new CustomEvent('vklg:playback', { detail: JSON.stringify(sample()) })); } catch {}
  }, { signal: lifetime.signal });

  globalThis.__vklgPageTrack = { version: VERSION, destroy() { lifetime.abort(); } };
})();