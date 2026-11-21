// Titlebar Controller
document.addEventListener('DOMContentLoaded', async () => {
  const api = window.electronAPI;

  // Window Controls
  const btnMinimize = document.getElementById('btnMinimize');
  const btnMaximize = document.getElementById('btnMaximize');
  const btnClose = document.getElementById('btnClose');
  const maxIcon = document.getElementById('maxIcon');
  const restoreIcon = document.getElementById('restoreIcon');

  btnMinimize.addEventListener('click', () => api.minimize());
  btnMaximize.addEventListener('click', () => api.maximize());
  btnClose.addEventListener('click', () => api.close());

  api.onWindowStateChange((isMaximized) => {
    if (isMaximized) {
      maxIcon.classList.add('hidden');
      restoreIcon.classList.remove('hidden');
      btnMaximize.title = 'Восстановить';
    } else {
      maxIcon.classList.remove('hidden');
      restoreIcon.classList.add('hidden');
      btnMaximize.title = 'Развернуть';
    }
  });

  // Navigation
  document.getElementById('btnBack').addEventListener('click', () => api.goBack());
  document.getElementById('btnForward').addEventListener('click', () => api.goForward());
  document.getElementById('btnReload').addEventListener('click', () => api.reload());
  document.getElementById('btnAudios').addEventListener('click', () => api.goToAudios());
  document.getElementById('brandBtn').addEventListener('click', () => api.goToAudios());

  // Player Controls
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const playIcon = document.getElementById('playIcon');
  const pauseIcon = document.getElementById('pauseIcon');
  const hudTitle = document.getElementById('hudTitle');
  const hudArtist = document.getElementById('hudArtist');
  const hudCover = document.getElementById('hudCover');
  const hudProgressBar = document.getElementById('hudProgressBar');
  const hudProgressContainer = document.getElementById('hudProgressContainer');
  const hudEqAnim = document.getElementById('hudEqAnim');
  const playingGlow = document.getElementById('playingGlow');

  let currentDuration = 0;
  let currentSeek = 0;

  btnPlayPause.addEventListener('click', () => api.playPause());
  btnPrev.addEventListener('click', () => api.prev());
  btnNext.addEventListener('click', () => api.next());

  function formatTime(sec) {
    if (!sec || isNaN(sec) || !Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  const titlebarProgressTooltip = document.getElementById('titlebarProgressTooltip');

  if (hudProgressContainer) {
    hudProgressContainer.addEventListener('mousemove', (e) => {
      if (currentDuration > 0 && Number.isFinite(currentDuration)) {
        const rect = hudProgressContainer.getBoundingClientRect();
        if (rect.width > 0) {
          const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const hoverTime = clickPos * currentDuration;
          if (titlebarProgressTooltip) {
            titlebarProgressTooltip.textContent = formatTime(hoverTime);
            titlebarProgressTooltip.style.left = (clickPos * 100) + '%';
          }
        }
      }
    });

    hudProgressContainer.addEventListener('click', (e) => {
      if (currentDuration > 0) {
        const rect = hudProgressContainer.getBoundingClientRect();
        const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const targetTime = clickPos * currentDuration;
        if (titlebarProgressTooltip) {
          titlebarProgressTooltip.textContent = formatTime(targetTime);
          titlebarProgressTooltip.style.left = (clickPos * 100) + '%';
        }
        api.seek(targetTime);
      }
    });
  }

  // Mini-player toggle
  document.getElementById('btnMiniPlayer').addEventListener('click', () => {
    api.toggleMiniPlayer();
  });

  function decodeHtml(html) {
    if (!html || typeof html !== 'string') return '';
    if (!html.includes('&')) return html;

    let text = html
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&#039;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&#x2F;/g, '/')
      .replace(/&#96;/g, '`')
      .replace(/&laquo;/g, '«')
      .replace(/&raquo;/g, '»')
      .replace(/&ndash;/g, '–')
      .replace(/&mdash;/g, '—');

    if (text.includes('&#') || text.includes('&')) {
      try {
        const txt = document.createElement('textarea');
        txt.innerHTML = text;
        text = txt.value;
      } catch(e) {}
    }
    return text;
  }

  let lastTitlebarTrackUid = '';

  // Track updates from main process
  api.onTrackUpdate((track) => {
    if (!track) return;
    const trackUid = ((track.title || '') + '---' + (track.artist || '')).toLowerCase();
    const isNewTrack = lastTitlebarTrackUid && trackUid && (trackUid !== lastTitlebarTrackUid);
    if (trackUid) lastTitlebarTrackUid = trackUid;

    if (isNewTrack && hudProgressBar) {
      hudProgressBar.style.width = '0%';
    }

    if (hudTitle) {
      const newTitle = decodeHtml(track.title) || 'Zalupify';
      if (hudTitle.textContent !== newTitle) {
        hudTitle.textContent = newTitle;
        hudTitle.title = newTitle;
      }
    }

    if (hudArtist) {
      const newArtist = decodeHtml(track.artist) || 'Готов к воспроизведению';
      if (hudArtist.textContent !== newArtist) {
        hudArtist.textContent = newArtist;
        hudArtist.title = newArtist;
      }
    }

    if (hudCover) {
      const targetSrc = (track.coverUrl && track.coverUrl.startsWith('http')) ? track.coverUrl : '../../assets/icon.png';
      if (hudCover.getAttribute('data-src') !== targetSrc) {
        hudCover.setAttribute('data-src', targetSrc);
        hudCover.src = targetSrc;
      }
    }

    // Play/Pause State
    if (track.isPlaying) {
      playIcon.classList.add('hidden');
      pauseIcon.classList.remove('hidden');
      hudEqAnim.classList.add('active');
      playingGlow.classList.add('active');
    } else {
      playIcon.classList.remove('hidden');
      pauseIcon.classList.add('hidden');
      hudEqAnim.classList.remove('active');
      playingGlow.classList.remove('active');
    }

    // Progress bar
    if (typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0) {
      currentDuration = track.duration;
    }
    const curSeek = isNewTrack ? 0 : ((typeof track.currentTime === 'number' && Number.isFinite(track.currentTime) && track.currentTime >= 0) ? track.currentTime : 0);

    if (currentDuration > 0) {
      const percent = Math.min(100, Math.max(0, (curSeek / currentDuration) * 100));
      hudProgressBar.style.width = percent + '%';
    } else {
      hudProgressBar.style.width = '0%';
    }
  });

  // Discord Status
  const discordDot = document.getElementById('discordDot');
  api.onDiscordStatus((connected) => {
    if (connected) {
      discordDot.classList.add('active');
      document.getElementById('discordBadge').title = 'Discord Rich Presence подключен';
    } else {
      discordDot.classList.remove('active');
      document.getElementById('discordBadge').title = 'Discord не подключен';
    }
  });

  // Settings Modal
  const settingsModal = document.getElementById('settingsModal');
  const btnSettings = document.getElementById('btnSettings');
  const btnCloseSettings = document.getElementById('btnCloseSettings');
  const btnSaveSettings = document.getElementById('btnSaveSettings');

  const chkCloseToTray = document.getElementById('chkCloseToTray');
  const chkDiscordRpc = document.getElementById('chkDiscordRpc');
  const chkMediaKeys = document.getElementById('chkMediaKeys');
  const chkCompactUi = document.getElementById('chkCompactUi');

  async function loadSettings() {
    const s = await api.getSettings();
    if (s) {
      chkCloseToTray.checked = !!s.closeToTray;
      chkDiscordRpc.checked = !!s.discordRpc;
      chkMediaKeys.checked = !!s.hardwareMediaKeys;
      chkCompactUi.checked = !!s.compactUi;
    }
  }

  btnSettings.addEventListener('click', async () => {
    await loadSettings();
    settingsModal.classList.remove('hidden');
  });

  btnCloseSettings.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  btnSaveSettings.addEventListener('click', async () => {
    await api.saveSettings({
      closeToTray: chkCloseToTray.checked,
      discordRpc: chkDiscordRpc.checked,
      hardwareMediaKeys: chkMediaKeys.checked,
      compactUi: chkCompactUi.checked
    });
    settingsModal.classList.add('hidden');
  });

  // Close modal when clicking backdrop outside card
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      settingsModal.classList.add('hidden');
    }
  });

  // Initial load
  loadSettings();
});
