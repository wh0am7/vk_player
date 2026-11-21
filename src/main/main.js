const { app, BrowserWindow, ipcMain, globalShortcut, session, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const logger = require('./logger');
const settings = require('./settings');
const DiscordManager = require('./discord');
const TrayManager = require('./tray');
const genius = require('./genius');

// Electron command line flags & stability configurations
// Keep hardware acceleration enabled for smooth 60+ FPS rendering, acrylic effects & animations.
// Disable GPU sandbox and Graphite to prevent Windows sandbox launch errors (error_code=18) and cache locks.
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,PostQuantumKyber,PostQuantumKyberDraft,TLS13EarlyData,EncryptedClientHello,Geolocation,Graphite,SkiaGraphite');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('allow-insecure-localhost', 'true');
app.commandLine.appendSwitch('deny-permission-prompts');

// Clean up stale or locked GPU cache directories from previous crashes
try {
  const userData = app.getPath('userData');
  ['GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUCache', 'ShaderCache'].forEach(folder => {
    const p = path.join(userData, folder);
    if (fs.existsSync(p)) {
      try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {}
    }
  });
} catch (e) {}

// Single instance lock
app.setName('Zalupify');
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  logger.warn('Another instance is already running. Quitting.');
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let miniPlayerWindow = null;
let authWindow = null;
let trayManager = null;
let discordManager = null;
let currentTrack = null;
let currentPlaylist = [];
let isMiniPlayerActive = false;

const iconPath = path.join(__dirname, '../../assets/icon.png');

function sendToActivePlayer(command, args) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send('player:command', command, args);
  }
}

const playerController = {
  playPause: () => sendToActivePlayer('command:play-pause'),
  next: () => sendToActivePlayer('command:next'),
  prev: () => sendToActivePlayer('command:prev'),
  seek: (time) => sendToActivePlayer('command:seek', time),
  toggleMiniPlayer: () => toggleMiniPlayer()
};

// Certificate Error Handling (bypassing Russian Root CA / AIA cert errors for VK)
app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  logger.warn(`[CertError] Certificate warning "${error}" on URL: ${url}`);
  const vkDomains = ['vk.ru', 'vk.com', 'userapi.com', 'vk-portal.net', 'vkcache.com', 'mail.ru', 'vk.me', 'mycdn.me'];
  const matches = vkDomains.some(d => url.includes(d));

  if (matches) {
    logger.info(`[CertError] Permitted certificate for VK domain: ${url}`);
    event.preventDefault();
    callback(true);
  } else {
    callback(false);
  }
});

function createMainWindow() {
  const bounds = settings.get('windowBounds');
  logger.info('[Main] Creating Main Window with bounds:', bounds);

  mainWindow = new BrowserWindow({
    title: 'Zalupify',
    x: bounds.x,
    y: bounds.y,
    width: bounds.width || 1260,
    height: bounds.height || 840,
    minWidth: 840,
    minHeight: 520,
    frame: false,
    titleBarStyle: 'hidden',
    transparent: true,
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../renderer/preload-titlebar.js'),
      webviewTag: true,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    logger.info(`[Renderer Console] [${path.basename(sourceId || '')}:${line}] ${message}`);
  });

  mainWindow.once('ready-to-show', () => {
    logger.info('[Main] Main window ready-to-show');
    if (!settings.get('startMinimized')) {
      mainWindow.show();
    }
    updateThumbarButtons(false);
  });

  // Track window resizing and state
  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('renderer:window-maximized', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('renderer:window-maximized', false);
  });

  mainWindow.on('resize', () => {
    if (!mainWindow.isMaximized() && !mainWindow.isMinimized()) {
      settings.set('windowBounds', mainWindow.getBounds());
    }
  });

  mainWindow.on('move', () => {
    if (!mainWindow.isMaximized() && !mainWindow.isMinimized()) {
      settings.set('windowBounds', mainWindow.getBounds());
    }
  });

  // Close to tray logic
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      if (settings.get('closeToTray')) {
        e.preventDefault();
        logger.info('[Main] Minimizing to tray instead of quitting');
        mainWindow.hide();
        return;
      }
    }
    logger.info('[Main] Main window closing completely');
  });

  // Handle popup windows requested by webview or auth
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    logger.info('[WindowOpenHandler] Popup requested for URL:', url);
    if (url.includes('id.vk.com') || url.includes('login') || url.includes('oauth.vk.com') || url.includes('vk.com') || url.includes('vk.ru')) {
      openAuthWindow(url);
      return { action: 'deny' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Dedicated Auth Window for VK ID / Login
function openAuthWindow(targetUrl) {
  if (authWindow && !authWindow.isDestroyed()) {
    if (targetUrl) authWindow.loadURL(targetUrl);
    authWindow.focus();
    return;
  }

  const currentDomain = settings.get('domain') || 'vk.com';
  const loginUrl = targetUrl || `https://${currentDomain}/login`;
  logger.info('[Auth] Opening Dedicated VK Auth Window with URL:', loginUrl);

  authWindow = new BrowserWindow({
    width: 540,
    height: 700,
    parent: mainWindow,
    modal: false,
    title: 'Авторизация ВКонтакте',
    backgroundColor: '#12131A',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      partition: 'persist:vk_music', // shares session with webview
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  authWindow.loadURL(loginUrl);

  authWindow.webContents.on('did-finish-load', () => {
    const currentUrl = authWindow.webContents.getURL();
    logger.info('[Auth] Auth page finished loading:', currentUrl);
  });

  // Detect when login is completed
  authWindow.webContents.on('did-navigate', (event, navUrl) => {
    logger.info('[Auth] Auth window navigated to:', navUrl);
    const lower = (navUrl || '').toLowerCase();
    const isAuth =
      lower.includes('id.vk.com') ||
      lower.includes('id.vk.ru') ||
      lower.includes('oauth.vk.com') ||
      lower.includes('oauth.vk.ru') ||
      lower.includes('vkid.ru') ||
      lower.includes('/login') ||
      lower.includes('/auth') ||
      lower.includes('action=') ||
      lower.includes('qr_auth') ||
      lower.includes('vkid');

    if (isAuth) {
      return;
    }

    const isProfile = /\/(?:id\d+)(?:[/?#]|$)/i.test(navUrl);
    // If user is redirected to feed, profile, messenger, or audios -> they are logged in!
    if (lower.includes('/feed') || lower.includes('/audios') || lower.includes('/al_audio') || lower.includes('/im') || isProfile) {
      logger.info('[Auth] Successful login detected! Closing auth window in 1s...');
      setTimeout(() => {
        if (authWindow && !authWindow.isDestroyed()) {
          authWindow.close();
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('player:command', 'command:navigate-audios');
        }
      }, 1000);
    }
  });

  authWindow.on('closed', () => {
    authWindow = null;
    logger.info('[Auth] Auth window closed');
  });
}

function createMiniPlayerWindow() {
  const bounds = settings.get('miniPlayerBounds');

  miniPlayerWindow = new BrowserWindow({
    title: 'Zalupify Mini',
    x: bounds.x,
    y: bounds.y,
    width: 380,
    height: 146,
    resizable: false,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    hasShadow: false,
    show: false,
    skipTaskbar: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../renderer/preload-titlebar.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  });

  miniPlayerWindow.loadFile(path.join(__dirname, '../renderer/miniplayer.html'));

  miniPlayerWindow.on('move', () => {
    settings.set('miniPlayerBounds', miniPlayerWindow.getBounds());
  });

  miniPlayerWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      toggleMiniPlayer();
    }
  });
}

function toggleMiniPlayer() {
  if (isMiniPlayerActive) {
    // Switch back to Main Window
    isMiniPlayerActive = false;
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) {
      miniPlayerWindow.hide();
      const currentBounds = miniPlayerWindow.getBounds();
      miniPlayerWindow.setBounds({
        x: currentBounds.x,
        y: currentBounds.y,
        width: 380,
        height: 146
      });
      if (miniPlayerWindow.webContents) {
        miniPlayerWindow.webContents.send('miniplayer:reset-drawer');
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  } else {
    // Switch to Mini-Player
    isMiniPlayerActive = true;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) {
      miniPlayerWindow.show();
      miniPlayerWindow.focus();
      if (currentTrack && miniPlayerWindow.webContents) {
        miniPlayerWindow.webContents.send('renderer:track-update', currentTrack);
      }
      const savedVol = settings.get('lastVolume');
      if (typeof savedVol === 'number' && !isNaN(savedVol) && miniPlayerWindow.webContents) {
        miniPlayerWindow.webContents.send('player:command', 'command:volume', savedVol);
      }
      if (currentPlaylist && currentPlaylist.length > 0 && miniPlayerWindow.webContents) {
        miniPlayerWindow.webContents.send('renderer:playlist-update', currentPlaylist);
      }
      sendToActivePlayer('command:get-playlist');
    }
  }
}

// Windows Taskbar Thumbar Buttons
function updateThumbarButtons(isPlaying) {
  if (process.platform !== 'win32' || !mainWindow) return;

  try {
    const prevIcon = nativeImage.createFromBuffer(Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#FFFFFF">
        <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/>
      </svg>
    `));

    const playPauseIcon = isPlaying
      ? nativeImage.createFromBuffer(Buffer.from(`
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#FFFFFF">
            <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
          </svg>
        `))
      : nativeImage.createFromBuffer(Buffer.from(`
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#FFFFFF">
            <path d="M8 5v14l11-7z"/>
          </svg>
        `));

    const nextIcon = nativeImage.createFromBuffer(Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#FFFFFF">
        <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/>
      </svg>
    `));

    mainWindow.setThumbarButtons([
      {
        tooltip: 'Предыдущий трек',
        icon: prevIcon,
        click: () => playerController.prev()
      },
      {
        tooltip: isPlaying ? 'Пауза' : 'Воспроизвести',
        icon: playPauseIcon,
        click: () => playerController.playPause()
      },
      {
        tooltip: 'Следующий трек',
        icon: nextIcon,
        click: () => playerController.next()
      }
    ]);
  } catch (e) {
    // Ignore thumbar errors on non-supported platforms
  }
}

// Global Media Keys
function registerMediaShortcuts() {
  globalShortcut.unregisterAll();

  if (!settings.get('hardwareMediaKeys')) return;

  try {
    globalShortcut.register('MediaPlayPause', () => {
      logger.info('[MediaKey] MediaPlayPause pressed');
      playerController.playPause();
    });
    globalShortcut.register('MediaNextTrack', () => {
      logger.info('[MediaKey] MediaNextTrack pressed');
      playerController.next();
    });
    globalShortcut.register('MediaPreviousTrack', () => {
      logger.info('[MediaKey] MediaPreviousTrack pressed');
      playerController.prev();
    });
    globalShortcut.register('MediaStop', () => {
      logger.info('[MediaKey] MediaStop pressed');
      playerController.playPause();
    });
  } catch (e) {
    logger.warn('Failed to register global media shortcuts:', e);
  }
}

// App Ready
app.whenReady().then(() => {
  logger.info('[App] Electron app.whenReady fired');

  // Disable Geolocation globally (prevents Windows Location Service from running)
  try {
    const denyLocation = (webContents, permission, callback) => {
      if (permission === 'geolocation') {
        return callback(false);
      }
      callback(true);
    };

    session.defaultSession.setPermissionRequestHandler(denyLocation);
    if (session.defaultSession.setPermissionCheckHandler) {
      session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
        return permission !== 'geolocation';
      });
    }

    const vkSession = session.fromPartition('persist:vk_music');
    if (vkSession) {
      vkSession.setPermissionRequestHandler(denyLocation);
      if (vkSession.setPermissionCheckHandler) {
        vkSession.setPermissionCheckHandler((webContents, permission) => {
          return permission !== 'geolocation';
        });
      }
    }
  } catch (err) {
    logger.warn('Failed to configure permission handler:', err);
  }

  // Audio Ad Blocker & Banner Suppressor
  try {
    const adBlockFilter = {
      urls: [
        '*://*.mail.ru/ad*',
        '*://*.my.com/ad*',
        '*://*.mradx.net/*',
        '*://*.adriver.ru/*',
        '*://*.target.my.com/*',
        '*://an.yandex.ru/*',
        '*://*.yandex.ru/ads/*',
        '*://*.adroll.com/*',
        '*://vk.com/al_audio.php?act=audio_ad*',
        '*://vk.ru/al_audio.php?act=audio_ad*',
        '*://vk.com/al_audio.php*act=audio_ad*',
        '*://vk.ru/al_audio.php*act=audio_ad*',
        '*://vk.com/ads_*',
        '*://vk.ru/ads_*',
        '*://*.userapi.com/ad/*',
        '*://*.vk-portal.net/ad*'
      ]
    };

    const vkSession = session.fromPartition('persist:vk_music');
    vkSession.webRequest.onBeforeRequest(adBlockFilter, (details, callback) => {
      logger.info(`[AdBlock] Suppressed ad network request: ${details.url.slice(0, 90)}`);
      callback({ cancel: true });
    });

    vkSession.webRequest.onHeadersReceived((details, callback) => {
      const url = details.url || '';

      // Strictly DO NOT modify headers for any VK API, login, auth, ID, or OAuth endpoints.
      // VK's servers already send valid, origin-specific CORS headers with credentials.
      if (
        url.includes('login.vk.') ||
        url.includes('id.vk.') ||
        url.includes('api.vk.') ||
        url.includes('oauth.vk.') ||
        url.includes('/method/auth.') ||
        url.includes('act=get_') ||
        url.includes('act=a_')
      ) {
        return callback({ responseHeaders: details.responseHeaders });
      }

      // Only handle media / audio / image / font CDN requests if CORS is missing
      const resourceType = details.resourceType || '';
      const isMediaOrAsset = resourceType === 'media' || resourceType === 'image' || resourceType === 'font' ||
        url.includes('.userapi.com') || url.includes('.mycdn.me') ||
        url.includes('.vk-portal.net') || url.includes('.vkuser.net');

      if (isMediaOrAsset) {
        const responseHeaders = Object.assign({}, details.responseHeaders);
        const hasAcao = responseHeaders['Access-Control-Allow-Origin'] || responseHeaders['access-control-allow-origin'];
        if (!hasAcao) {
          responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        }
        if (!responseHeaders['Access-Control-Allow-Methods'] && !responseHeaders['access-control-allow-methods']) {
          responseHeaders['Access-Control-Allow-Methods'] = ['GET, HEAD, OPTIONS'];
        }
        return callback({ responseHeaders });
      }

      callback({ responseHeaders: details.responseHeaders });
    });
  } catch (err) {
    logger.warn('Failed to register ad blocker filter:', err);
  }

  discordManager = new DiscordManager(settings);
  createMainWindow();
  createMiniPlayerWindow();
  trayManager = new TrayManager(mainWindow, miniPlayerWindow, playerController, discordManager, settings);
  registerMediaShortcuts();

  discordManager.onStatusChange = (status) => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
      mainWindow.webContents.send('renderer:discord-status', status);
    }
  };

  // Send initial discord status
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('renderer:discord-status', {
        connected: discordManager.connected,
        error: discordManager.lastError
      });
    }
  }, 2000);
});

// App Focus on second instance
app.on('second-instance', () => {
  logger.info('[App] Second instance attempted. Focusing existing window.');
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// Window IPC Handlers
ipcMain.on('window:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window:maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('window:close', () => {
  if (isMiniPlayerActive) {
    toggleMiniPlayer();
    return;
  }
  if (mainWindow) {
    if (settings.get('closeToTray')) {
      mainWindow.hide();
    } else {
      app.isQuitting = true;
      app.quit();
    }
  }
});

ipcMain.on('window:toggle-miniplayer', () => {
  toggleMiniPlayer();
});

ipcMain.on('window:resize-miniplayer', (event, expanded) => {
  if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) {
    const currentBounds = miniPlayerWindow.getBounds();
    const targetHeight = expanded ? 390 : 146;
    miniPlayerWindow.setBounds({
      x: currentBounds.x,
      y: currentBounds.y,
      width: 380,
      height: targetHeight
    });
    if (expanded) {
      if (currentPlaylist && currentPlaylist.length > 0 && miniPlayerWindow.webContents) {
        miniPlayerWindow.webContents.send('renderer:playlist-update', currentPlaylist);
      }
      sendToActivePlayer('command:get-playlist');
    }
  }
});

ipcMain.on('player:command', (event, command, args) => {
  if (command === 'command:get-playlist' && currentPlaylist && currentPlaylist.length > 0) {
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed() && miniPlayerWindow.webContents) {
      miniPlayerWindow.webContents.send('renderer:playlist-update', currentPlaylist);
    }
  }
  if (command === 'command:volume') {
    const vol = Math.max(0, Math.min(1, Number(args)));
    if (!isNaN(vol)) {
      settings.setDebounced('lastVolume', vol);
    }
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed() && miniPlayerWindow.webContents && event.sender !== miniPlayerWindow.webContents) {
      miniPlayerWindow.webContents.send('player:command', command, vol);
    }
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('player:command', command, vol);
    }
  }
  sendToActivePlayer(command, args);
});

// Playlist update from Webview renderer
ipcMain.on('player:playlist-update', (event, playlist) => {
  currentPlaylist = playlist;
  if (miniPlayerWindow && !miniPlayerWindow.isDestroyed() && miniPlayerWindow.webContents) {
    miniPlayerWindow.webContents.send('renderer:playlist-update', playlist);
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send('renderer:playlist-update', playlist);
  }
});

// Track update from Webview renderer
ipcMain.on('player:track-update', (event, track) => {
  currentTrack = track;

  // Broadcast to Main Window
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send('renderer:track-update', track);
  }

  // Broadcast to Mini-Player
  if (miniPlayerWindow && !miniPlayerWindow.isDestroyed() && miniPlayerWindow.webContents) {
    miniPlayerWindow.webContents.send('renderer:track-update', track);
  }

  // Update Tray
  if (trayManager) {
    trayManager.updateTrack(track);
  }

  // Update Discord RPC
  if (discordManager) {
    discordManager.updateActivity(track);
  }

  // Update Windows Taskbar Thumbar
  updateThumbarButtons(track.isPlaying);
});

// Settings IPC Handlers
ipcMain.handle('settings:get', () => {
  return settings.getAll();
});

ipcMain.handle('settings:save', (event, newSettings) => {
  logger.info('[Settings] Saving new settings:', newSettings);
  const updated = settings.update(newSettings);
  if (newSettings.hardwareMediaKeys !== undefined) {
    registerMediaShortcuts();
  }

  if (newSettings.discordRpc !== undefined && discordManager) {
    discordManager.toggle(newSettings.discordRpc);
  }
  if (trayManager) {
    trayManager.updateContextMenu();
  }
  return updated;
});

ipcMain.handle('app:get-custom-css', () => {
  const cssPath = path.join(__dirname, '../injected/vk-style.css');
  try {
    if (fs.existsSync(cssPath)) {
      return fs.readFileSync(cssPath, 'utf8');
    }
  } catch (e) { }
  return '';
});

ipcMain.handle('app:clear-session', async () => {
  logger.info('[Session] Clearing persist:vk_music session');
  const vkSession = session.fromPartition('persist:vk_music');
  await vkSession.clearStorageData();
  await vkSession.clearCache();
  return true;
});

// Dedicated Auth & Logs Handlers
genius.registerIpcHandlers(ipcMain);

ipcMain.on('app:open-auth', (event, targetUrl) => {
  openAuthWindow(targetUrl);
});

ipcMain.on('app:open-logs', () => {
  logger.info('[Logger] User requested opening logs.txt');
  logger.openLogs();
});

ipcMain.handle('app:get-log-path', () => {
  return logger.getLogPath();
});

ipcMain.on('app:log', (event, level, msg) => {
  logger.write(level, `[Renderer] ${msg}`);
});

app.on('before-quit', () => {
  logger.info('[App] before-quit fired');
  app.isQuitting = true;
  settings.flush();
});

app.on('will-quit', () => {
  logger.info('[App] will-quit fired. Cleaning up.');
  settings.flush();
  globalShortcut.unregisterAll();
  if (discordManager) {
    discordManager.disconnect();
  }
  if (trayManager) {
    trayManager.destroy();
  }
});
