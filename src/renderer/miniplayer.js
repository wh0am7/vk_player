document.addEventListener('DOMContentLoaded', () => {
  const api = window.electronAPI;

  const btnRestoreFull = document.getElementById('btnRestoreFull');
  const btnCloseMini = document.getElementById('btnCloseMini');
  const btnToggleTracklist = document.getElementById('btnToggleTracklist');
  const btnCloseTracklist = document.getElementById('btnCloseTracklist');
  const miniTracklistDrawer = document.getElementById('miniTracklistDrawer');
  const miniTracklistItems = document.getElementById('miniTracklistItems');
  const miniTrackCount = document.getElementById('miniTrackCount');

  const btnMiniPlayPause = document.getElementById('btnMiniPlayPause');
  const btnMiniPrev = document.getElementById('btnMiniPrev');
  const btnMiniNext = document.getElementById('btnMiniNext');
  const miniPlayIcon = document.getElementById('miniPlayIcon');
  const miniPauseIcon = document.getElementById('miniPauseIcon');
  const miniTitle = document.getElementById('miniTitle');
  const miniArtist = document.getElementById('miniArtist');
  const miniCover = document.getElementById('miniCover');
  const miniProgressBar = document.getElementById('miniProgressBar');
  const miniProgressContainer = document.getElementById('miniProgressContainer');

  let currentDuration = 0;
  let currentTrackTitle = '';
  let currentTrackArtist = '';
  let isDrawerExpanded = false;
  let cachedPlaylist = [];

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

  function cleanArtist(artist) {
    if (!artist || typeof artist !== 'string') return '';
    const decoded = decodeHtml(artist);
    const parts = decoded.split(',').map(s => s.trim()).filter(Boolean);
    const seen = new Set();
    const deduped = [];
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        deduped.push(part);
      }
    }
    return deduped.join(', ');
  }

  function formatDuration(sec) {
    if (!sec || isNaN(sec) || !Number.isFinite(Number(sec)) || sec <= 0) return '';
    if (typeof sec === 'string' && sec.includes(':')) return sec;
    const num = Math.round(Number(sec));
    if (!Number.isFinite(num) || num <= 0) return '';
    const m = Math.floor(num / 60);
    const s = Math.floor(num % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  btnRestoreFull.addEventListener('click', () => api.toggleMiniPlayer());
  btnCloseMini.addEventListener('click', () => api.close());

  btnMiniPlayPause.addEventListener('click', () => api.playPause());
  btnMiniPrev.addEventListener('click', () => api.prev());
  btnMiniNext.addEventListener('click', () => api.next());

  // Tracklist toggle
  function setDrawerExpanded(expand) {
    isDrawerExpanded = !!expand;
    if (isDrawerExpanded) {
      if (btnToggleTracklist) btnToggleTracklist.classList.add('active');
      if (miniTracklistDrawer) miniTracklistDrawer.classList.remove('hidden');
      if (cachedPlaylist && cachedPlaylist.length > 0) {
        renderPlaylist(cachedPlaylist);
      } else if (miniTracklistItems) {
        miniTracklistItems.innerHTML = '<div class="mini-tracklist-empty">Загрузка очереди треков...</div>';
      }
      if (api.resizeMiniPlayer) api.resizeMiniPlayer(true);
      if (api.requestPlaylist) api.requestPlaylist();
    } else {
      if (btnToggleTracklist) btnToggleTracklist.classList.remove('active');
      if (miniTracklistDrawer) miniTracklistDrawer.classList.add('hidden');
      if (api.resizeMiniPlayer) api.resizeMiniPlayer(false);
    }
  }

  if (btnToggleTracklist) {
    btnToggleTracklist.addEventListener('click', () => {
      setDrawerExpanded(!isDrawerExpanded);
    });
  }

  if (btnCloseTracklist) {
    btnCloseTracklist.addEventListener('click', () => {
      setDrawerExpanded(false);
    });
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || !Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  const miniProgressTooltip = document.getElementById('miniProgressTooltip');

  let isDraggingMiniTimeline = false;
  let lastMiniSeekReleaseTime = 0;

  function updateMiniTimelinePreview(clientX, isCommit = false) {
    if (currentDuration > 0 && Number.isFinite(currentDuration) && miniProgressContainer) {
      const rect = miniProgressContainer.getBoundingClientRect();
      if (rect.width > 0) {
        const clickPos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const targetTime = clickPos * currentDuration;

        if (miniProgressBar) miniProgressBar.style.width = (clickPos * 100) + '%';
        if (miniProgressTooltip) {
          miniProgressTooltip.textContent = formatTime(targetTime);
          miniProgressTooltip.style.left = (clickPos * 100) + '%';
        }

        if (isCommit) {
          lastMiniSeekReleaseTime = Date.now();
          api.seek({ time: targetTime, progress: clickPos });
        }
      }
    }
  }

  if (miniProgressContainer) {
    miniProgressContainer.addEventListener('mousemove', (e) => {
      if (!isDraggingMiniTimeline && currentDuration > 0 && Number.isFinite(currentDuration)) {
        const rect = miniProgressContainer.getBoundingClientRect();
        if (rect.width > 0) {
          const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const hoverTime = clickPos * currentDuration;
          if (miniProgressTooltip) {
            miniProgressTooltip.textContent = formatTime(hoverTime);
            miniProgressTooltip.style.left = (clickPos * 100) + '%';
          }
        }
      }
    });

    miniProgressContainer.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (currentDuration > 0 && Number.isFinite(currentDuration)) {
        isDraggingMiniTimeline = true;
        miniProgressContainer.classList.add('dragging');
        updateMiniTimelinePreview(e.clientX, false);
        e.preventDefault();
      }
    });
  }

  window.addEventListener('mousemove', (e) => {
    if (isDraggingMiniTimeline) {
      updateMiniTimelinePreview(e.clientX, false);
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (isDraggingMiniTimeline) {
      isDraggingMiniTimeline = false;
      if (miniProgressContainer) {
        miniProgressContainer.classList.remove('dragging');
      }
      updateMiniTimelinePreview(e.clientX, true);
    }
  });

  // Mini-Player Volume Controller
  const btnMiniVol = document.getElementById('btnMiniVol');
  const miniVolHigh = document.getElementById('miniVolHigh');
  const miniVolMuted = document.getElementById('miniVolMuted');
  const miniVolTrack = document.getElementById('miniVolTrack');
  const miniVolFill = document.getElementById('miniVolFill');
  const miniVolWrap = document.getElementById('miniVolWrap');
  const miniVolTooltip = document.getElementById('miniVolTooltip');

  let currentVol = 0.8;
  let savedVolBeforeMute = 0.8;
  let isDraggingVol = false;

  function setMiniVolume(val, dispatch = true) {
    currentVol = Math.max(0, Math.min(1, val));
    if (currentVol > 0) {
      savedVolBeforeMute = currentVol;
    }
    const volPct = Math.round(currentVol * 100);
    if (miniVolFill) miniVolFill.style.width = volPct + '%';
    if (miniVolTooltip) miniVolTooltip.textContent = volPct + '%';
    if (miniVolTrack) miniVolTrack.title = `Громкость: ${volPct}%`;
    if (btnMiniVol) btnMiniVol.title = currentVol === 0 ? 'Включить звук' : `Громкость: ${volPct}%`;

    if (currentVol === 0) {
      if (miniVolHigh) miniVolHigh.classList.add('hidden');
      if (miniVolMuted) miniVolMuted.classList.remove('hidden');
    } else {
      if (miniVolHigh) miniVolHigh.classList.remove('hidden');
      if (miniVolMuted) miniVolMuted.classList.add('hidden');
    }
    if (dispatch && typeof api.volume === 'function') {
      api.volume(currentVol);
    }
  }

  function handleVolTrackEvent(e) {
    if (!miniVolTrack) return;
    const rect = miniVolTrack.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const roundedPos = Math.round(pos * 100) / 100;
    setMiniVolume(roundedPos, true);
  }

  let miniVolTooltipTimeout = null;
  function showMiniVolTooltipBriefly() {
    if (miniVolWrap) miniVolWrap.classList.add('show-tooltip');
    clearTimeout(miniVolTooltipTimeout);
    miniVolTooltipTimeout = setTimeout(() => {
      if (miniVolWrap && !miniVolWrap.matches(':hover') && !isDraggingVol) {
        miniVolWrap.classList.remove('show-tooltip');
      }
    }, 900);
  }

  function handleMiniVolWheel(e) {
    e.preventDefault();
    const delta = e.deltaY !== 0 ? e.deltaY : -e.deltaX;
    if (delta === 0) return;
    // 1% step increment: delta < 0 is scroll up (+1%), delta > 0 is scroll down (-1%)
    const step = delta < 0 ? 0.01 : -0.01;
    const newVol = Math.max(0, Math.min(1, Math.round((currentVol + step) * 100) / 100));
    setMiniVolume(newVol, true);
    showMiniVolTooltipBriefly();
  }

  if (miniVolTrack) {
    miniVolTrack.addEventListener('wheel', handleMiniVolWheel, { passive: false });
    miniVolTrack.addEventListener('mousedown', (e) => {
      isDraggingVol = true;
      if (miniVolWrap) miniVolWrap.classList.add('show-tooltip');
      handleVolTrackEvent(e);
    });
  }

  if (miniVolWrap) {
    miniVolWrap.addEventListener('wheel', handleMiniVolWheel, { passive: false });
  }

  window.addEventListener('mousemove', (e) => {
    if (isDraggingVol) {
      handleVolTrackEvent(e);
      showMiniVolTooltipBriefly();
    }
  });

  window.addEventListener('mouseup', () => {
    if (isDraggingVol) {
      isDraggingVol = false;
      if (miniVolWrap && !miniVolWrap.matches(':hover')) {
        miniVolWrap.classList.remove('show-tooltip');
      }
    }
  });

  if (btnMiniVol) {
    btnMiniVol.addEventListener('click', () => {
      if (currentVol > 0) {
        savedVolBeforeMute = currentVol;
        setMiniVolume(0, true);
      } else {
        const restore = (savedVolBeforeMute && savedVolBeforeMute > 0) ? savedVolBeforeMute : 0.8;
        setMiniVolume(restore, true);
      }
      showMiniVolTooltipBriefly();
    });
  }

  // Render Playlist Items
  function renderPlaylist(playlist) {
    if (!miniTracklistItems) return;
    if (!Array.isArray(playlist) || playlist.length === 0) {
      miniTracklistItems.innerHTML = '<div class="mini-tracklist-empty">Очередь треков пуста</div>';
      if (miniTrackCount) miniTrackCount.textContent = '0';
      return;
    }

    // Filter out dummy/stub placeholder tracks if any slip through
    const validTracks = playlist.filter(track => {
      if (!track) return false;
      const t = (track.title || '').trim();
      const a = (track.artist || '').trim();
      if (!t) return false;
      if (t === 'Трек' && (!a || a === 'Исполнитель')) return false;
      return true;
    });

    if (validTracks.length === 0) {
      miniTracklistItems.innerHTML = '<div class="mini-tracklist-empty">Очередь треков пуста</div>';
      if (miniTrackCount) miniTrackCount.textContent = '0';
      return;
    }

    cachedPlaylist = validTracks;
    if (miniTrackCount) miniTrackCount.textContent = String(validTracks.length);

    if (isDrawerExpanded && miniTracklistDrawer) {
      miniTracklistDrawer.classList.remove('hidden');
    }

    miniTracklistItems.innerHTML = '';
    validTracks.forEach((track, index) => {
      const itemEl = document.createElement('div');
      itemEl.className = 'mini-track-item';
      itemEl.dataset.id = track.id || String(index);
      itemEl.dataset.index = String(index);

      const titleText = decodeHtml(track.title) || 'Трек';
      const artistText = cleanArtist(track.artist) || 'Исполнитель';
      const isCurrent = track.isCurrent || (
        currentTrackTitle &&
        titleText &&
        currentTrackTitle.toLowerCase().trim() === titleText.toLowerCase().trim()
      );

      if (isCurrent) {
        itemEl.classList.add('active');
      }

      const coverSrc = (track.coverUrl && track.coverUrl.startsWith('http'))
        ? track.coverUrl
        : '../../assets/icon.png';

      const durText = formatDuration(track.duration);
      const safeTitle = titleText.replace(/"/g, '&quot;');
      const safeArtist = artistText.replace(/"/g, '&quot;');

      itemEl.innerHTML = `
        <span class="mini-track-idx">${index + 1}</span>
        <img class="mini-track-cover" src="${coverSrc}" alt="cover" loading="lazy">
        <div class="mini-track-info">
          <span class="mini-track-name" title="${safeTitle}">${titleText}</span>
          <span class="mini-track-author" title="${safeArtist}">${artistText}</span>
        </div>
        ${durText ? `<span class="mini-track-dur">${durText}</span>` : ''}
      `;

      itemEl.addEventListener('click', () => {
        if (api.playTrack) {
          api.playTrack({
            id: track.id,
            index: track.index !== undefined ? track.index : index,
            title: titleText,
            artist: artistText
          });
        }
      });

      miniTracklistItems.appendChild(itemEl);
    });

    // Auto-scroll to active track
    const activeItem = miniTracklistItems.querySelector('.mini-track-item.active');
    if (activeItem) {
      activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  // Highlight active track in list
  function updateActiveTrackHighlight(title, artist) {
    if (!miniTracklistItems) return;
    const items = miniTracklistItems.querySelectorAll('.mini-track-item');
    items.forEach((item) => {
      const nameEl = item.querySelector('.mini-track-name');
      const itemTitle = nameEl ? nameEl.textContent.trim().toLowerCase() : '';
      if (title && itemTitle === title.trim().toLowerCase()) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    if (isDrawerExpanded) {
      const activeItem = miniTracklistItems.querySelector('.mini-track-item.active');
      if (activeItem) {
        activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  // Playlist updates from Main process
  if (typeof api.onPlaylistUpdate === 'function') {
    api.onPlaylistUpdate((playlist) => {
      if (Array.isArray(playlist)) {
        cachedPlaylist = playlist;
        if (miniTrackCount) miniTrackCount.textContent = String(playlist.length);
        if (isDrawerExpanded) {
          renderPlaylist(playlist);
        }
      }
    });
  }

  let lastMiniTrackUid = '';

  api.onTrackUpdate((track) => {
    if (!track) return;
    const trackUid = ((track.title || '') + '---' + (track.artist || '')).toLowerCase();
    const isNewTrack = lastMiniTrackUid && trackUid && (trackUid !== lastMiniTrackUid);
    if (trackUid) lastMiniTrackUid = trackUid;

    if (isNewTrack && miniProgressBar) {
      miniProgressBar.style.width = '0%';
    }

    if (track.title) {
      currentTrackTitle = decodeHtml(track.title);
      miniTitle.textContent = currentTrackTitle;
      miniTitle.title = currentTrackTitle;
    } else {
      miniTitle.textContent = 'Zalupify';
    }

    if (track.artist) {
      currentTrackArtist = cleanArtist(track.artist);
      miniArtist.textContent = currentTrackArtist;
      miniArtist.title = currentTrackArtist;
    } else {
      miniArtist.textContent = 'Ожидание трека...';
    }

    if (track.coverUrl && track.coverUrl.startsWith('http')) {
      miniCover.src = track.coverUrl;
    } else {
      miniCover.src = '../../assets/icon.png';
    }

    if (track.isPlaying) {
      miniPlayIcon.classList.add('hidden');
      miniPauseIcon.classList.remove('hidden');
    } else {
      miniPlayIcon.classList.remove('hidden');
      miniPauseIcon.classList.add('hidden');
    }

    if (typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0) {
      currentDuration = track.duration;
    }
    const curTime = isNewTrack ? 0 : ((typeof track.currentTime === 'number' && Number.isFinite(track.currentTime) && track.currentTime >= 0) ? track.currentTime : 0);

    if (isNewTrack) {
      isDraggingMiniTimeline = false;
      if (miniProgressContainer) miniProgressContainer.classList.remove('dragging');
    }

    if (!isDraggingMiniTimeline && (Date.now() - lastMiniSeekReleaseTime > 500)) {
      if (currentDuration > 0) {
        const percent = Math.min(100, Math.max(0, (curTime / currentDuration) * 100));
        miniProgressBar.style.width = percent + '%';
      } else {
        miniProgressBar.style.width = '0%';
      }
    }

    // Volume is strictly controlled by the desktop app; do not overwrite with stale polling

    updateActiveTrackHighlight(currentTrackTitle, currentTrackArtist);
  });

  if (typeof api.onResetDrawer === 'function') {
    api.onResetDrawer(() => {
      setDrawerExpanded(false);
    });
  }

  if (typeof api.onPlayerCommand === 'function') {
    api.onPlayerCommand((command, args) => {
      if (command === 'command:volume') {
        setMiniVolume(args, false);
      }
    });
  }

  // Restore saved volume on startup
  if (api && typeof api.getSettings === 'function') {
    api.getSettings().then((s) => {
      if (s && typeof s.lastVolume === 'number' && !isNaN(s.lastVolume)) {
        setMiniVolume(s.lastVolume, false);
      }
    }).catch(() => {});
  }

  // Request initial playlist sync
  if (api && typeof api.requestPlaylist === 'function') {
    api.requestPlaylist();
  }
});
