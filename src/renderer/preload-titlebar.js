const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Window controls
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  
  // Custom styling
  getCustomCss: () => ipcRenderer.invoke('app:get-custom-css'),

  // Player communication
  playPause: () => ipcRenderer.send('player:command', 'command:play-pause'),
  next: () => ipcRenderer.send('player:command', 'command:next'),
  prev: () => ipcRenderer.send('player:command', 'command:prev'),
  seek: (time) => ipcRenderer.send('player:command', 'command:seek', time),
  volume: (val) => ipcRenderer.send('player:command', 'command:volume', val),
  notifyTrackUpdate: (track) => ipcRenderer.send('player:track-update', track),
  notifyPlaylistUpdate: (playlist) => ipcRenderer.send('player:playlist-update', playlist),
  onPlayerCommand: (callback) => {
    ipcRenderer.on('player:command', (event, command, args) => callback(command, args));
  },
  
  // Mini player
  toggleMiniPlayer: () => ipcRenderer.send('window:toggle-miniplayer'),
  resizeMiniPlayer: (expanded) => ipcRenderer.send('window:resize-miniplayer', expanded),
  requestPlaylist: () => ipcRenderer.send('player:command', 'command:get-playlist'),
  playTrack: (trackData) => ipcRenderer.send('player:command', 'command:play-track', trackData),
  onResetDrawer: (callback) => {
    ipcRenderer.on('miniplayer:reset-drawer', () => callback());
  },
  
  // Settings & Session
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  clearSession: () => ipcRenderer.invoke('app:clear-session'),
  
  // Auth & Logs
  openAuth: (url) => ipcRenderer.send('app:open-auth', url),
  openLogs: () => ipcRenderer.send('app:open-logs'),
  getLogPath: () => ipcRenderer.invoke('app:get-log-path'),
  log: (level, msg) => ipcRenderer.send('app:log', level, msg),
  
  // Events from Main Process
  onWindowStateChange: (callback) => {
    ipcRenderer.on('renderer:window-maximized', (event, isMaximized) => callback(isMaximized));
  },
  onDiscordStatus: (callback) => {
    ipcRenderer.on('renderer:discord-status', (event, status) => callback(status));
  },
  onTrackUpdate: (callback) => {
    ipcRenderer.on('renderer:track-update', (event, track) => callback(track));
  },
  onPlaylistUpdate: (callback) => {
    ipcRenderer.on('renderer:playlist-update', (event, playlist) => callback(playlist));
  }
});
