// Main App Renderer Controller
window.addEventListener('error', (e) => {
  if (window.electronAPI && window.electronAPI.log) {
    window.electronAPI.log('ERROR', `Renderer Uncaught: ${e.message} at ${e.filename}:${e.lineno}`);
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  const api = window.electronAPI;
  const webview = document.getElementById('vkWebview');
  const loadingOverlay = document.getElementById('loadingOverlay');
  const loadingText = document.getElementById('loadingText');
  const errorOverlay = document.getElementById('errorOverlay');
  const errorDescription = document.getElementById('errorDescription');

  let currentDomain = 'vk.com';

  // Helper to hide loader
  function hideLoader() {
    if (loadingOverlay) {
      loadingOverlay.classList.add('fade-out');
    }
  }

  // Safety timer: auto dismiss loader after 3.5 seconds
  setTimeout(() => {
    hideLoader();
  }, 3500);

  // 1. Window Controls
  try {
    const btnMinimize = document.getElementById('btnMinimize');
    const btnMaximize = document.getElementById('btnMaximize');
    const btnClose = document.getElementById('btnClose');
    const maxIcon = document.getElementById('maxIcon');
    const restoreIcon = document.getElementById('restoreIcon');

    if (btnMinimize) btnMinimize.addEventListener('click', () => api.minimize());
    if (btnMaximize) btnMaximize.addEventListener('click', () => api.maximize());
    if (btnClose) btnClose.addEventListener('click', () => api.close());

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
  } catch (err) {
    console.error('Error binding window controls:', err);
  }

  // 2. Navigation
  const btnBack = document.getElementById('btnBack');
  const btnForward = document.getElementById('btnForward');
  const btnReload = document.getElementById('btnReload');
  const brandBtn = document.getElementById('brandBtn');

  if (btnBack) {
    btnBack.addEventListener('click', () => {
      if (webview && webview.canGoBack()) webview.goBack();
    });
  }

  if (btnForward) {
    btnForward.addEventListener('click', () => {
      if (webview && webview.canGoForward()) webview.goForward();
    });
  }

  if (btnReload) {
    btnReload.addEventListener('click', () => {
      if (errorOverlay) errorOverlay.classList.add('hidden');
      if (loadingOverlay) loadingOverlay.classList.remove('fade-out');
      if (webview) webview.reload();
      setTimeout(hideLoader, 3000);
    });
  }

  function goToAudios() {
    if (errorOverlay) errorOverlay.classList.add('hidden');
    const audiosUrl = `https://${currentDomain}/audios`;
    if (!webview) return;
    try {
      webview.executeJavaScript(`
        (function() {
          const myMusicTab = document.querySelector('a[href*="/audios"][href*="section=all"], a[href^="/audios"], .audio_page_player_audios, [data-id="my_music"]');
          if (myMusicTab) {
            myMusicTab.click();
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return true;
          }
          window.location.href = '/audios';
          return true;
        })();
      `).catch(() => {
        webview.loadURL(audiosUrl);
      });
    } catch (e) {
      webview.loadURL(audiosUrl);
    }
  }

  if (brandBtn) brandBtn.addEventListener('click', goToAudios);

  // 3. Webview Lifecycle & Error Handling
  // 3. Webview Lifecycle & Error Handling
  if (webview) {
    function isAuthenticationUrl(url) {
      if (!url || typeof url !== 'string') return false;
      const lower = url.toLowerCase();
      if (lower.includes('id.vk.com') || lower.includes('id.vk.ru')) return true;
      if (lower.includes('oauth.vk.com') || lower.includes('oauth.vk.ru')) return true;
      if (lower.includes('vkid.ru') || lower.includes('connect.vk.com')) return true;
      if (lower.includes('/login') || lower.includes('/auth') || lower.includes('/restore') || lower.includes('/join')) return true;
      if (lower.includes('action=') || lower.includes('qr_auth') || lower.includes('vkid') || lower.includes('silent_token')) return true;
      return false;
    }

    let lastInjectTime = 0;
    function injectStyle() {
      const now = Date.now();
      if (now - lastInjectTime < 400) return;
      lastInjectTime = now;

      const currentUrl = (webview && webview.getURL()) || '';
      // Do not inject music layout styles into authentication / VK ID screens
      if (isAuthenticationUrl(currentUrl)) {
        return;
      }

      api.getCustomCss().then((css) => {
        if (css && webview) {
          try {
            webview.insertCSS(css);
          } catch (e) {}
        }
      });
    }

    function checkPostLoginRedirect() {
      if (!webview) return;
      const currentUrl = webview.getURL() || '';
      if (!currentUrl) return;

      // Never interrupt ongoing authentication / QR / VK ID verification flows
      if (isAuthenticationUrl(currentUrl)) {
        api.log('INFO', `Webview is on authentication flow, awaiting user completion: ${currentUrl}`);
        return;
      }

      // If already on audios, no action needed
      if (currentUrl.includes('/audios') || currentUrl.includes('/al_audio')) {
        return;
      }

      // User profile URL format: vk.com/id12345 or vk.ru/id12345 (strictly digits)
      const isProfileUrl = /\/(?:id\d+)(?:[/?#]|$)/i.test(currentUrl);
      const isPostLogin =
        currentUrl.includes('/feed') ||
        currentUrl.includes('/im') ||
        isProfileUrl;

      const isRoot = /https?:\/\/(?:www\.)?vk\.(?:com|ru)\/?(?:\?.*)?$/i.test(currentUrl);

      if (isPostLogin) {
        const detectedDomain = currentUrl.includes('vk.ru') ? 'vk.ru' : 'vk.com';
        currentDomain = detectedDomain;
        try { api.saveSettings({ domain: detectedDomain }); } catch (e) {}
        api.log('INFO', `Successful login detected (${currentUrl}), auto-forwarding to https://${detectedDomain}/audios`);
        webview.loadURL(`https://${detectedDomain}/audios`);
      } else if (isRoot) {
        // When on root page (vk.com/ or vk.ru/), check if user has an active authenticated session
        webview.executeJavaScript(`
          (function() {
            try {
              if (window.vk && window.vk.id && Number(window.vk.id) > 0) return true;
              if (document.querySelector('#top_profile_link, .TopNavBtn__profile, #side_bar, a[href*="/audios"]')) return true;
            } catch (e) {}
            return false;
          })()
        `).then((isLoggedIn) => {
          if (isLoggedIn) {
            const detectedDomain = currentUrl.includes('vk.ru') ? 'vk.ru' : 'vk.com';
            currentDomain = detectedDomain;
            try { api.saveSettings({ domain: detectedDomain }); } catch (e) {}
            api.log('INFO', `Authenticated session detected on root page, forwarding to https://${detectedDomain}/audios`);
            webview.loadURL(`https://${detectedDomain}/audios`);
          }
        }).catch(() => {});
      }
    }

    webview.addEventListener('did-finish-load', () => {
      hideLoader();
      injectStyle();
      if (errorOverlay) errorOverlay.classList.add('hidden');

      const currentUrl = webview.getURL() || '';
      api.log('INFO', `Webview did-finish-load: ${currentUrl}`);

      checkPostLoginRedirect();
    });

    webview.addEventListener('console-message', (e) => {
      api.log('INFO', `[Guest Console] ${e.message}`);
    });

    webview.addEventListener('dom-ready', () => {
      hideLoader();
      injectStyle();
      try {
        webview.setZoomFactor(1.0);
      } catch (e) {}
      applyWebviewVolume(currentVol);
    });

    webview.addEventListener('did-navigate', () => {
      injectStyle();
      applyWebviewVolume(currentVol);
    });

    webview.addEventListener('did-navigate-in-page', () => {
      injectStyle();
      applyWebviewVolume(currentVol);
      checkPostLoginRedirect();
    });



    // Reload shortcuts (F5, Ctrl+R)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) {
        e.preventDefault();
        if (webview) webview.reload();
        return;
      }
      if (e.ctrlKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          try {
            const z = webview.getZoomFactor();
            webview.setZoomFactor(Math.min(z + 0.1, 1.8));
          } catch (err) {}
        } else if (e.key === '-') {
          e.preventDefault();
          try {
            const z = webview.getZoomFactor();
            webview.setZoomFactor(Math.max(z - 0.1, 0.7));
          } catch (err) {}
        } else if (e.key === '0') {
          e.preventDefault();
          try {
            webview.setZoomFactor(1.0);
          } catch (err) {}
        }
      }
    });

    webview.addEventListener('did-fail-load', (e) => {
      if (e.errorCode === -3) return;

      const errMsg = `Ошибка загрузки [код ${e.errorCode}: ${e.errorDescription}] при переходе на ${e.validatedURL}`;
      api.log('ERROR', errMsg);

      hideLoader();
      if (errorOverlay) errorOverlay.classList.remove('hidden');

      let friendly = `Код ошибки: ${e.errorDescription} (${e.errorCode})\n`;
      if (e.errorCode === -101) {
        friendly += 'Сбой SSL-рукопожатия (ERR_CONNECTION_RESET). Рекомендуется использовать vk.com.';
      } else if (e.errorCode === -105 || e.errorCode === -106) {
        friendly += 'Нет доступа к интернету или DNS. Проверьте сетевое подключение.';
      } else {
        friendly += 'Не удалось подключиться к серверу VK.';
      }
      if (errorDescription) errorDescription.textContent = friendly;
    });

    webview.addEventListener('new-window', (e) => {
      api.log('INFO', `Webview new-window requested: ${e.url}`);
      e.preventDefault();
      api.openAuth(e.url);
    });
  }

  // 4. Error Card Buttons
  const btnSwitchToCom = document.getElementById('btnSwitchToCom');
  const btnSwitchToRu = document.getElementById('btnSwitchToRu');
  const btnRetryLoad = document.getElementById('btnRetryLoad');
  const btnErrorOpenAuth = document.getElementById('btnErrorOpenAuth');
  const btnErrorOpenLogs = document.getElementById('btnErrorOpenLogs');

  if (btnSwitchToCom) {
    btnSwitchToCom.addEventListener('click', async () => {
      currentDomain = 'vk.com';
      await api.saveSettings({ domain: 'vk.com' });
      if (errorOverlay) errorOverlay.classList.add('hidden');
      if (loadingOverlay) loadingOverlay.classList.remove('fade-out');
      if (loadingText) loadingText.textContent = 'Подключение к vk.com...';
      if (webview) webview.loadURL('https://vk.com/audios');
      setTimeout(hideLoader, 3000);
    });
  }

  if (btnSwitchToRu) {
    btnSwitchToRu.addEventListener('click', async () => {
      currentDomain = 'vk.ru';
      await api.saveSettings({ domain: 'vk.ru' });
      if (errorOverlay) errorOverlay.classList.add('hidden');
      if (loadingOverlay) loadingOverlay.classList.remove('fade-out');
      if (loadingText) loadingText.textContent = 'Подключение к vk.ru...';
      if (webview) webview.loadURL('https://vk.ru/audios');
      setTimeout(hideLoader, 3000);
    });
  }

  if (btnRetryLoad) {
    btnRetryLoad.addEventListener('click', () => {
      if (errorOverlay) errorOverlay.classList.add('hidden');
      if (loadingOverlay) loadingOverlay.classList.remove('fade-out');
      if (webview) webview.reload();
      setTimeout(hideLoader, 3000);
    });
  }

  if (btnErrorOpenAuth) {
    btnErrorOpenAuth.addEventListener('click', () => {
      api.openAuth(`https://${currentDomain}/login`);
    });
  }

  if (btnErrorOpenLogs) {
    btnErrorOpenLogs.addEventListener('click', () => {
      api.openLogs();
    });
  }

  // 5. iOS 18 "Liquid Glass" Full Player Bar Controller
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const btnShuffle = document.getElementById('btnShuffle');
  const btnRepeat = document.getElementById('btnRepeat');
  const repeatIconAll = document.getElementById('repeatIconAll');
  const repeatIconOne = document.getElementById('repeatIconOne');
  const repeatOneBadge = document.getElementById('repeatOneBadge');
  const btnHeart = document.getElementById('btnHeart');
  const btnMix = document.getElementById('btnMix');
  const heartIconEmpty = document.getElementById('heartIconEmpty');
  const heartIconFilled = document.getElementById('heartIconFilled');
  const btnMore = document.getElementById('btnMore');
  const moreDropdown = document.getElementById('moreDropdown');
  const menuSnippet = document.getElementById('menuSnippet');
  const menuSimilar = document.getElementById('menuSimilar');
  const menuAlbum = document.getElementById('menuAlbum');
  const menuCopyLink = document.getElementById('menuCopyLink');
  const btnBroadcast = document.getElementById('btnBroadcast');
  const btnLyrics = document.getElementById('btnLyrics');
  const btnQueue = document.getElementById('btnQueue');
  const btnShare = document.getElementById('btnShare');
  const btnVolumeIcon = document.getElementById('btnVolumeIcon');
  const volIconHigh = document.getElementById('volIconHigh');
  const volIconMuted = document.getElementById('volIconMuted');
  const volSliderWrap = document.getElementById('volSliderWrap');
  const volSliderFill = document.getElementById('volSliderFill');
  const volumeTooltip = document.getElementById('volumeTooltip');

  const playIcon = document.getElementById('playIcon');
  const pauseIcon = document.getElementById('pauseIcon');
  const hudTitle = document.getElementById('hudTitle');
  const hudArtist = document.getElementById('hudArtist');
  const hudCover = document.getElementById('hudCover');
  const hudCoverWrap = document.getElementById('hudCoverWrap');
  const hudTimeCurrent = document.getElementById('hudTimeCurrent');
  const hudTimeDuration = document.getElementById('hudTimeDuration');
  const hudProgressBar = document.getElementById('hudProgressBar');
  const hudProgressContainer = document.getElementById('hudProgressContainer');
  const hudEqAnim = document.getElementById('hudEqAnim');
  const playingGlow = document.getElementById('playingGlow');

  let currentDuration = 0;
  let currentVol = 0.8;
  let savedVolBeforeMute = 0.8;
  let isDraggingVolume = false;

  function decodeHtml(html) {
    if (!html || typeof html !== 'string') return '';
    if (!html.includes('&')) return html;

    let text = html;
    for (let pass = 0; pass < 2; pass++) {
      if (!text.includes('&')) break;
      const prev = text;
      text = text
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
      if (text === prev) break;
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

  function formatTime(sec) {
    if (!sec || isNaN(sec) || !Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function sendWebviewCommand(cmd, args) {
    try {
      if (webview) webview.send(cmd, args);
    } catch (e) {
      console.warn('Could not send command to webview:', e);
    }
  }

  if (btnPlayPause) {
    btnPlayPause.addEventListener('click', () => {
      sendWebviewCommand('command:play-pause');
    });
  }

  if (btnPrev) {
    btnPrev.addEventListener('click', () => {
      sendWebviewCommand('command:prev');
    });
  }

  if (btnNext) {
    btnNext.addEventListener('click', () => {
      sendWebviewCommand('command:next');
    });
  }

  let localShuffle = false;
  let currentRepeatMode = 'none'; // 'none' | 'all' | 'one'
  let lastToggleTime = { shuffle: 0, repeat: 0, heart: 0 };

  function updateRepeatUI(mode) {
    currentRepeatMode = mode || 'none';
    if (!btnRepeat) return;

    if (currentRepeatMode === 'one') {
      btnRepeat.classList.add('active', 'repeat-one');
      btnRepeat.title = 'Повтор: один трек';
      if (repeatIconAll) repeatIconAll.classList.add('hidden');
      if (repeatIconOne) repeatIconOne.classList.remove('hidden');
    } else if (currentRepeatMode === 'all') {
      btnRepeat.classList.add('active');
      btnRepeat.classList.remove('repeat-one');
      btnRepeat.title = 'Повтор: весь плейлист';
      if (repeatIconAll) repeatIconAll.classList.remove('hidden');
      if (repeatIconOne) repeatIconOne.classList.add('hidden');
    } else {
      btnRepeat.classList.remove('active', 'repeat-one');
      btnRepeat.title = 'Повтор: выключен';
      if (repeatIconAll) repeatIconAll.classList.remove('hidden');
      if (repeatIconOne) repeatIconOne.classList.add('hidden');
    }
  }

  if (btnShuffle) {
    btnShuffle.addEventListener('click', () => {
      localShuffle = !btnShuffle.classList.contains('active');
      btnShuffle.classList.toggle('active', localShuffle);
      lastToggleTime.shuffle = Date.now();
      sendWebviewCommand('command:toggle-shuffle', localShuffle);
    });
  }

  if (btnRepeat) {
    btnRepeat.addEventListener('click', () => {
      // 3 states cycle: none -> all -> one -> none
      let nextMode = 'none';
      if (currentRepeatMode === 'none') {
        nextMode = 'all';
      } else if (currentRepeatMode === 'all') {
        nextMode = 'one';
      } else {
        nextMode = 'none';
      }
      updateRepeatUI(nextMode);
      lastToggleTime.repeat = Date.now();
      sendWebviewCommand('command:toggle-repeat', nextMode);
    });
  }

  if (btnHeart) {
    btnHeart.addEventListener('click', () => {
      sendWebviewCommand('command:toggle-add');
      const isCurrentlyAdded = btnHeart.classList.contains('added');
      lastToggleTime.heart = Date.now();
      setHeartState(!isCurrentlyAdded);
    });
  }

  function setHeartState(added) {
    if (!heartIconEmpty || !heartIconFilled || !btnHeart) return;
    if (added) {
      heartIconEmpty.classList.add('hidden');
      heartIconFilled.classList.remove('hidden');
      btnHeart.classList.add('added');
      btnHeart.title = 'Удалить из моей музыки';
    } else {
      heartIconEmpty.classList.remove('hidden');
      heartIconFilled.classList.add('hidden');
      btnHeart.classList.remove('added');
      btnHeart.title = 'Добавить в мою музыку';
    }
  }

  // Toast Pill Notification Controller
  let toastTimer = null;
  function showToast(text, duration = 2400) {
    const toast = document.getElementById('playerToast');
    const toastText = document.getElementById('playerToastText');
    if (!toast || !toastText) return;
    toastText.textContent = text;
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, duration);
  }

  // More Menu Dropdown Controller
  function closeMoreMenu() {
    if (moreDropdown) moreDropdown.classList.add('hidden');
    if (btnMore) btnMore.classList.remove('active');
  }

  function toggleMoreMenu(e) {
    if (e) e.stopPropagation();
    if (!moreDropdown) return;
    const isClosed = moreDropdown.classList.contains('hidden');
    if (isClosed) {
      moreDropdown.classList.remove('hidden');
      if (btnMore) btnMore.classList.add('active');
    } else {
      closeMoreMenu();
    }
  }

  if (btnMore) {
    btnMore.addEventListener('click', (e) => {
      toggleMoreMenu(e);
    });
  }

  if (menuSnippet) {
    menuSnippet.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMoreMenu();
      sendWebviewCommand('command:snippet');
    });
  }

  if (menuSimilar) {
    menuSimilar.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMoreMenu();
      sendWebviewCommand('command:similar');
    });
  }

  if (menuAlbum) {
    menuAlbum.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMoreMenu();
      sendWebviewCommand('command:album');
    });
  }

  if (menuCopyLink) {
    menuCopyLink.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMoreMenu();
      if (currentTrackData && currentTrackData.fullId) {
        const link = `https://vk.com/audio${currentTrackData.fullId}`;
        navigator.clipboard.writeText(link).then(() => {
          showToast('Ссылка на трек скопирована');
        }).catch(() => {
          sendWebviewCommand('command:copy-link');
        });
      } else {
        sendWebviewCommand('command:copy-link');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.more-menu-container')) {
      closeMoreMenu();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMoreMenu();
    }
  });

  if (btnLyrics) {
    btnLyrics.addEventListener('click', () => {
      sendWebviewCommand('command:lyrics');
    });
  }

  if (btnQueue) {
    btnQueue.addEventListener('click', () => {
      sendWebviewCommand('command:queue');
    });
  }

  if (btnMix) {
    btnMix.addEventListener('click', () => {
      sendWebviewCommand('command:mix');
    });
  }

  const btnDislike = document.getElementById('btnDislike');
  if (btnDislike) {
    btnDislike.addEventListener('click', () => {
      sendWebviewCommand('command:dislike');
    });
  }

  if (btnBroadcast) {
    btnBroadcast.addEventListener('click', () => {
      sendWebviewCommand('command:broadcast');
    });
  }

  if (btnShare) {
    btnShare.addEventListener('click', () => {
      sendWebviewCommand('command:share');
    });
  }

  if (hudTitle) {
    hudTitle.addEventListener('click', () => {
      sendWebviewCommand('command:open-track');
    });
  }

  if (hudArtist) {
    hudArtist.addEventListener('click', () => {
      sendWebviewCommand('command:open-artist');
    });
  }

  if (hudCoverWrap) {
    hudCoverWrap.addEventListener('click', () => {
      sendWebviewCommand('command:open-track');
    });
  }

  // Direct in-page volume controller via executeJavaScript
  function applyWebviewVolume(val) {
    if (!webview) return;
    const v = Math.max(0, Math.min(1, val));
    try {
      webview.setAudioMuted(v === 0);
    } catch(e) {}

    const code = `
      (function() {
        const v = ${v};
        window.__currentVolume = v;
        window.__vkTargetVolume = v;

        // 1. Direct Audio elements in DOM & memory
        try {
          const audios = Array.from(document.querySelectorAll('audio'));
          if (window.__allAudios && Array.isArray(window.__allAudios)) {
            window.__allAudios.forEach(function(a) { if (!audios.includes(a)) audios.push(a); });
          }
          audios.forEach(function(a) {
            try {
              a.__settingVol = true;
              a.volume = v;
              a.muted = (v === 0);
              a.__settingVol = false;
            } catch(e) {
              a.__settingVol = false;
            }
          });
        } catch(e) {}

        // 2. VK AudioPlayer global instance
        try {
          const ap = (typeof window.getAudioPlayer === 'function' ? window.getAudioPlayer() : null) || window.ap || window.audioPlayer || (window.vk && window.vk.ap);
          if (ap) {
            if (typeof ap.setVolume === 'function') ap.setVolume(v);
            if (typeof ap.volume === 'function') ap.volume(v);
            if (ap._impl) {
              if (typeof ap._impl.setVolume === 'function') ap._impl.setVolume(v);
              if (ap._impl._currentAudioEl) {
                ap._impl._currentAudioEl.volume = v;
                ap._impl._currentAudioEl.muted = (v === 0);
              }
              if (ap._impl._audio) {
                ap._impl._audio.volume = v;
                ap._impl._audio.muted = (v === 0);
              }
            }
            if (ap._currentAudioEl) {
              ap._currentAudioEl.volume = v;
              ap._currentAudioEl.muted = (v === 0);
            }
          }
        } catch(e) {}

        // 3. Web Audio API Master Gain
        try {
          if (window.__vkAudioContexts && Array.isArray(window.__vkAudioContexts)) {
            window.__vkAudioContexts.forEach(function(ctx) {
              try {
                if (ctx.__masterGain) {
                  ctx.__masterGain.gain.setValueAtTime(v, ctx.currentTime || 0);
                }
              } catch(e) {}
            });
          }
        } catch(e) {}

        // 4. Update VK DOM volume slider UI
        try {
          const sliders = document.querySelectorAll('[data-testid*="VolumeSlider"], [data-testid*="volume"], [class*="VolumeSlider"], [class*="volume_slider"], .audio_page_player_volume_slider, .top_audio_player_volume_slider');
          sliders.forEach(function(slider) {
            const amount = slider.querySelector('.ui_slider_amount, [class*="slider_amount"], [class*="Slider__amount"]');
            if (amount) amount.style.width = (v * 100) + '%';
          });
        } catch(e) {}

        // 5. Save to VK localStorage
        try {
          localStorage.setItem('audio_vol', String(Math.round(v * 100)));
          localStorage.setItem('ap_vol', String(v));
        } catch(e) {}
      })();
    `;
    try {
      webview.executeJavaScript(code).catch(() => {});
    } catch(e) {}
  }

  // Real-time volume synchronization & drag controls
  function updateVolume(val, dispatch = true) {
    currentVol = Math.max(0, Math.min(1, val));
    if (currentVol > 0) {
      savedVolBeforeMute = currentVol;
    }
    const volPct = Math.round(currentVol * 100);
    if (volSliderFill) volSliderFill.style.width = volPct + '%';
    if (volumeTooltip) volumeTooltip.textContent = volPct + '%';
    if (volSliderWrap) volSliderWrap.title = `Громкость: ${volPct}%`;
    if (btnVolumeIcon) btnVolumeIcon.title = currentVol === 0 ? 'Включить звук' : `Громкость: ${volPct}%`;

    if (currentVol === 0) {
      if (volIconHigh) volIconHigh.classList.add('hidden');
      if (volIconMuted) volIconMuted.classList.remove('hidden');
    } else {
      if (volIconHigh) volIconHigh.classList.remove('hidden');
      if (volIconMuted) volIconMuted.classList.add('hidden');
    }
    applyWebviewVolume(currentVol);
    if (dispatch) {
      sendWebviewCommand('command:volume', currentVol);
      if (api && typeof api.volume === 'function') {
        api.volume(currentVol);
      }
    }
  }

  function handleVolumeEvent(e) {
    if (!volSliderWrap) return;
    const rect = volSliderWrap.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const roundedPos = Math.round(pos * 100) / 100;
    updateVolume(roundedPos, true);
  }

  let volumeTooltipTimeout = null;
  function showVolumeTooltipBriefly() {
    if (volSliderWrap) volSliderWrap.classList.add('show-tooltip');
    clearTimeout(volumeTooltipTimeout);
    volumeTooltipTimeout = setTimeout(() => {
      if (volSliderWrap && !volSliderWrap.matches(':hover') && !isDraggingVolume) {
        volSliderWrap.classList.remove('show-tooltip');
      }
    }, 900);
  }

  function handleVolumeWheel(e) {
    e.preventDefault();
    const delta = e.deltaY !== 0 ? e.deltaY : -e.deltaX;
    if (delta === 0) return;
    // 1% step increment: delta < 0 is scroll up (+1%), delta > 0 is scroll down (-1%)
    const step = delta < 0 ? 0.01 : -0.01;
    const newVol = Math.max(0, Math.min(1, Math.round((currentVol + step) * 100) / 100));
    updateVolume(newVol, true);
    showVolumeTooltipBriefly();
  }

  if (volSliderWrap) {
    volSliderWrap.addEventListener('wheel', handleVolumeWheel, { passive: false });
    volSliderWrap.addEventListener('mousedown', (e) => {
      isDraggingVolume = true;
      volSliderWrap.classList.add('show-tooltip');
      handleVolumeEvent(e);
    });
  }

  const volControlWrap = document.querySelector('.volume-control-wrap');
  if (volControlWrap) {
    volControlWrap.addEventListener('wheel', handleVolumeWheel, { passive: false });
  }

  window.addEventListener('mousemove', (e) => {
    if (isDraggingVolume) {
      handleVolumeEvent(e);
      showVolumeTooltipBriefly();
    }
  });

  window.addEventListener('mouseup', () => {
    if (isDraggingVolume) {
      isDraggingVolume = false;
      showVolumeTooltipBriefly();
    }
  });

  if (btnVolumeIcon) {
    btnVolumeIcon.addEventListener('click', () => {
      if (currentVol > 0) {
        savedVolBeforeMute = currentVol;
        updateVolume(0, true);
      } else {
        const restoreVol = (savedVolBeforeMute && savedVolBeforeMute > 0) ? savedVolBeforeMute : 0.8;
        updateVolume(restoreVol, true);
      }
      showVolumeTooltipBriefly();
    });
  }

  // Timeline dragging, seeking & hover preview: pass { time: targetTime, progress: clickPos }
  const timelineTooltip = document.getElementById('timelineTooltip');
  let isDraggingTimeline = false;
  let lastSeekReleaseTime = 0;

  function updateTimelinePreview(clientX, isCommit = false) {
    if (currentDuration > 0 && Number.isFinite(currentDuration) && hudProgressContainer) {
      const rect = hudProgressContainer.getBoundingClientRect();
      if (rect.width > 0) {
        const clickPos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const targetTime = clickPos * currentDuration;

        if (hudProgressBar) hudProgressBar.style.width = (clickPos * 100) + '%';
        if (hudTimeCurrent) hudTimeCurrent.textContent = formatTime(targetTime);
        if (timelineTooltip) {
          timelineTooltip.textContent = formatTime(targetTime);
          timelineTooltip.style.left = (clickPos * 100) + '%';
        }

        if (isCommit) {
          lastSeekReleaseTime = Date.now();
          sendWebviewCommand('command:seek', { time: targetTime, progress: clickPos });
        }
      }
    }
  }

  if (hudProgressContainer) {
    hudProgressContainer.addEventListener('mousemove', (e) => {
      if (!isDraggingTimeline && currentDuration > 0 && Number.isFinite(currentDuration)) {
        const rect = hudProgressContainer.getBoundingClientRect();
        if (rect.width > 0) {
          const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const hoverTime = clickPos * currentDuration;
          if (timelineTooltip) {
            timelineTooltip.textContent = formatTime(hoverTime);
            timelineTooltip.style.left = (clickPos * 100) + '%';
          }
        }
      }
    });

    hudProgressContainer.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (currentDuration > 0 && Number.isFinite(currentDuration)) {
        isDraggingTimeline = true;
        hudProgressContainer.classList.add('dragging');
        updateTimelinePreview(e.clientX, false);
        e.preventDefault();
      }
    });
  }

  window.addEventListener('mousemove', (e) => {
    if (isDraggingTimeline) {
      updateTimelinePreview(e.clientX, false);
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (isDraggingTimeline) {
      isDraggingTimeline = false;
      if (hudProgressContainer) {
        hudProgressContainer.classList.remove('dragging');
      }
      updateTimelinePreview(e.clientX, true);
    }
  });

  let currentTrackData = null;
  let lastTrackUid = '';

  function updateHud(track) {
    if (!track) return;
    const trackUid = ((track.title || '') + '---' + (track.artist || '')).toLowerCase();
    const isNewTrack = lastTrackUid && trackUid && (trackUid !== lastTrackUid);
    if (trackUid) lastTrackUid = trackUid;

    currentTrackData = track;

    if (isNewTrack) {
      if (hudTimeCurrent) hudTimeCurrent.textContent = '0:00';
      if (hudProgressBar) hudProgressBar.style.width = '0%';
    }

    if (hudTitle) {
      const newTitle = decodeHtml(track.title) || 'Zalupify';
      if (hudTitle.textContent !== newTitle) {
        hudTitle.textContent = newTitle;
        hudTitle.title = newTitle;
      }
    }

    if (hudArtist) {
      const cleanArt = cleanArtist(track.artist) || 'Готов к воспроизведению';
      if (hudArtist.textContent !== cleanArt) {
        hudArtist.textContent = cleanArt;
        hudArtist.title = cleanArt;
      }
    }

    if (hudCover) {
      const targetSrc = (track.coverUrl && track.coverUrl.startsWith('http')) ? track.coverUrl : '../../assets/icon.png';
      if (hudCover.getAttribute('data-src') !== targetSrc) {
        hudCover.setAttribute('data-src', targetSrc);
        hudCover.src = targetSrc;
      }
    }

    if (track.isPlaying) {
      if (playIcon) playIcon.classList.add('hidden');
      if (pauseIcon) pauseIcon.classList.remove('hidden');
      if (hudEqAnim) hudEqAnim.classList.add('active');
      if (playingGlow) playingGlow.classList.add('active');
    } else {
      if (playIcon) playIcon.classList.remove('hidden');
      if (pauseIcon) pauseIcon.classList.add('hidden');
      if (hudEqAnim) hudEqAnim.classList.remove('active');
      if (playingGlow) playingGlow.classList.remove('active');
    }

    // Heart State (isAdded)
    if (typeof track.isAdded === 'boolean' && track.isAdded !== null) {
      if (Date.now() - lastToggleTime.heart > 2500) {
        setHeartState(track.isAdded);
      }
    }

    // Shuffle & Repeat states
    if (btnShuffle && typeof track.isShuffle === 'boolean' && track.isShuffle !== null) {
      if (Date.now() - lastToggleTime.shuffle > 2500) {
        btnShuffle.classList.toggle('active', track.isShuffle);
        localShuffle = track.isShuffle;
      }
    }
    if (btnRepeat && track.repeatMode && ['none', 'all', 'one'].includes(track.repeatMode)) {
      if (Date.now() - lastToggleTime.repeat > 2000) {
        updateRepeatUI(track.repeatMode);
      }
    }
    if (btnBroadcast && typeof track.isBroadcast === 'boolean') {
      btnBroadcast.classList.toggle('active', track.isBroadcast);
    }

    // Volume is strictly controlled by the desktop app; do not overwrite with stale polling
    // (Preserves exact granular volume chosen by the user)

    // Time & Scrubber
    if (typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0) {
      currentDuration = track.duration;
    }
    const curTime = isNewTrack ? 0 : ((typeof track.currentTime === 'number' && Number.isFinite(track.currentTime) && track.currentTime >= 0) ? track.currentTime : 0);

    if (isNewTrack) {
      isDraggingTimeline = false;
      if (hudProgressContainer) hudProgressContainer.classList.remove('dragging');
    }

    if (!isDraggingTimeline && (Date.now() - lastSeekReleaseTime > 500)) {
      if (hudTimeCurrent) hudTimeCurrent.textContent = formatTime(curTime);
      if (currentDuration > 0 && hudProgressBar) {
        const percent = Math.min(100, Math.max(0, (curTime / currentDuration) * 100));
        hudProgressBar.style.width = percent + '%';
      } else if (hudProgressBar) {
        hudProgressBar.style.width = '0%';
      }
    }
    if (hudTimeDuration && currentDuration > 0) {
      hudTimeDuration.textContent = formatTime(currentDuration);
    }
  }

  // Listen to messages from injected preload script inside webview
  if (webview) {
    webview.addEventListener('ipc-message', (event) => {
      if (event.channel === 'player:track-update') {
        const track = event.args[0];
        if (!track) return;
        updateHud(track);
        api.notifyTrackUpdate(track);
      } else if (event.channel === 'player:playlist-update') {
        const playlist = event.args[0];
        if (playlist && typeof api.notifyPlaylistUpdate === 'function') {
          api.notifyPlaylistUpdate(playlist);
        }
      } else if (event.channel === 'player:toast') {
        const msg = event.args[0];
        if (msg) showToast(msg);
      }
    });
  }

  // Also listen to broadcast from Main Process
  api.onTrackUpdate((track) => {
    updateHud(track);
  });

  // Commands received from Main process
  api.onPlayerCommand((command, args) => {
    if (command === 'command:navigate-audios') {
      api.log('INFO', 'Received command:navigate-audios -> loading audios page');
      if (webview) webview.loadURL(`https://${currentDomain}/audios`);
      setTimeout(hideLoader, 3000);
      return;
    }
    if (command === 'command:get-playlist') {
      sendWebviewCommand('command:get-playlist');
      if (webview) {
        try {
          webview.executeJavaScript(`
            (function() {
              if (typeof sendPlaylist === 'function') sendPlaylist();
            })();
          `).catch(() => {});
        } catch (e) {}
      }
      return;
    }
    if (command === 'command:volume') {
      updateVolume(args, false);
      if (webview) {
        try {
          webview.setAudioMuted(args === 0);
        } catch (e) {}
      }
    }
    sendWebviewCommand(command, args);
  });

  // 6. Discord Status Indicator
  const discordDot = document.getElementById('discordDot');
  const discordBadge = document.getElementById('discordBadge');
  api.onDiscordStatus((status) => {
    const isConnected = typeof status === 'object' ? status.connected : !!status;
    const error = typeof status === 'object' ? status.error : null;

    if (discordDot) {
      if (isConnected) {
        discordDot.classList.add('active');
        discordDot.classList.remove('warning');
        if (discordBadge) discordBadge.title = 'Discord Rich Presence: Подключен';
      } else if (error === 'eperm') {
        discordDot.classList.remove('active');
        discordDot.classList.add('warning');
        if (discordBadge) {
          discordBadge.title = 'Discord запущен от имени Администратора. Запустите плеер от имени Администратора для работы RPC.';
        }
      } else {
        discordDot.classList.remove('active');
        discordDot.classList.remove('warning');
        if (discordBadge) discordBadge.title = 'Discord не подключен (запустите Discord)';
      }
    }
  });

  // 7. Mini-player button
  const btnMiniPlayer = document.getElementById('btnMiniPlayer');
  if (btnMiniPlayer) {
    btnMiniPlayer.addEventListener('click', () => {
      api.toggleMiniPlayer();
    });
  }

  // 8. Settings Modal
  const settingsModal = document.getElementById('settingsModal');
  const btnSettings = document.getElementById('btnSettings');
  const btnCloseSettings = document.getElementById('btnCloseSettings');
  const btnSaveSettings = document.getElementById('btnSaveSettings');
  const btnClearSession = document.getElementById('btnClearSession');
  const btnSettingsOpenLogs = document.getElementById('btnSettingsOpenLogs');

  const selDomain = document.getElementById('selDomain');
  const chkCloseToTray = document.getElementById('chkCloseToTray');
  const chkDiscordRpc = document.getElementById('chkDiscordRpc');
  const chkMediaKeys = document.getElementById('chkMediaKeys');

  async function loadSettings() {
    try {
      const s = await api.getSettings();
      if (s) {
        currentDomain = s.domain || 'vk.com';
        if (selDomain) selDomain.value = currentDomain;
        if (chkCloseToTray) chkCloseToTray.checked = !!s.closeToTray;
        if (chkDiscordRpc) chkDiscordRpc.checked = !!s.discordRpc;
        if (chkMediaKeys) chkMediaKeys.checked = !!s.hardwareMediaKeys;

        if (typeof s.lastVolume === 'number' && !isNaN(s.lastVolume)) {
          const savedVol = Math.max(0, Math.min(1, s.lastVolume));
          updateVolume(savedVol, true);
        }
      }
    } catch (e) {
      console.warn('Failed to load settings in renderer:', e);
    }
  }

  if (btnSettings) {
    btnSettings.addEventListener('click', async () => {
      await loadSettings();
      if (settingsModal) settingsModal.classList.remove('hidden');
    });
  }

  if (btnCloseSettings) {
    btnCloseSettings.addEventListener('click', () => {
      if (settingsModal) settingsModal.classList.add('hidden');
    });
  }

  if (btnSaveSettings) {
    btnSaveSettings.addEventListener('click', async () => {
      const oldDomain = currentDomain;
      currentDomain = selDomain ? selDomain.value : 'vk.com';

      await api.saveSettings({
        domain: currentDomain,
        closeToTray: chkCloseToTray ? chkCloseToTray.checked : true,
        discordRpc: chkDiscordRpc ? chkDiscordRpc.checked : true,
        hardwareMediaKeys: chkMediaKeys ? chkMediaKeys.checked : true
      });

      if (settingsModal) settingsModal.classList.add('hidden');

      if (oldDomain !== currentDomain) {
        if (loadingOverlay) loadingOverlay.classList.remove('fade-out');
        if (webview) webview.loadURL(`https://${currentDomain}/audios`);
        setTimeout(hideLoader, 3000);
      }
    });
  }

  if (btnSettingsOpenLogs) {
    btnSettingsOpenLogs.addEventListener('click', () => {
      api.openLogs();
    });
  }

  if (btnClearSession) {
    btnClearSession.addEventListener('click', async () => {
      if (confirm('Вы уверены, что хотите выйти из аккаунта и очистить данные сессии?')) {
        await api.clearSession();
        api.log('INFO', 'Session cleared by user. Reloading login page.');
        if (webview) webview.loadURL(`https://${currentDomain}/login`);
        if (settingsModal) settingsModal.classList.add('hidden');
      }
    });
  }

  if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
      if (e.target === settingsModal) {
        settingsModal.classList.add('hidden');
      }
    });
  }

  // Load initial settings
  await loadSettings();
});
