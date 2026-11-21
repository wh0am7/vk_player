const DiscordRPC = require('discord-rpc');
const logger = require('./logger');

function parseDurationToSeconds(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.round(val);
  }
  if (typeof val === 'string' && val.includes(':')) {
    const parts = val.trim().split(':').map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return parts[0] * 60 + parts[1];
    }
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
  }
  const n = Number(val);
  return (Number.isFinite(n) && n > 0) ? Math.round(n) : 0;
}

function parseCurrentTimeToSeconds(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Math.round(val);
  }
  if (typeof val === 'string' && val.includes(':')) {
    const parts = val.trim().split(':').map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return parts[0] * 60 + parts[1];
    }
  }
  const n = Number(val);
  return (Number.isFinite(n) && n >= 0) ? Math.round(n) : 0;
}

class DiscordManager {
  constructor(settingsManager) {
    this.settings = settingsManager;
    this.rpc = null;
    this.connected = false;
    this.lastError = null;
    this.currentTrack = null;
    this.reconnectTimer = null;

    this.lastSentTrackId = '';
    this.lastSentIsPlaying = null;
    this.lastSentCurSec = 0;
    this.lastSentDurSec = 0;
    this.lastSentTime = 0;

    // Standard public Client ID (works out-of-the-box, no user Discord app creation needed)
    this.clientId = '811605226461069322';

    if (this.settings.get('discordRpc')) {
      this.init();
    }
  }

  probePipe() {
    return new Promise((resolve) => {
      const net = require('net');
      let hasEperm = false;
      let pending = 10;
      for (let i = 0; i < 10; i++) {
        const sock = net.createConnection(`\\\\?\\pipe\\discord-ipc-${i}`);
        sock.once('connect', () => {
          sock.end();
          resolve('connected');
        });
        sock.once('error', (e) => {
          if (e.code === 'EPERM' || (e.message && e.message.includes('EPERM'))) {
            hasEperm = true;
          }
          pending--;
          if (pending === 0) {
            resolve(hasEperm ? 'eperm' : 'not_running');
          }
        });
      }
    });
  }

  init() {
    if (this.connected || this.rpc) return;

    try {
      this.rpc = new DiscordRPC.Client({ transport: 'ipc' });

      this.rpc.on('ready', () => {
        this.connected = true;
        this.lastError = null;
        logger.info(`[Discord RPC] Connected successfully as ${this.rpc.user.username}`);
        if (this.onStatusChange) this.onStatusChange({ connected: true });
        if (this.currentTrack) {
          this.updateActivity(this.currentTrack);
        }
      });

      this.rpc.on('disconnected', () => {
        logger.warn('[Discord RPC] Disconnected from Discord client');
        this.connected = false;
        this.rpc = null;
        this.lastError = null;
        if (this.onStatusChange) this.onStatusChange({ connected: false });
        this.scheduleReconnect();
      });

      this.rpc.login({ clientId: this.clientId }).catch(async (err) => {
        let isEperm = err.message && err.message.includes('EPERM');
        if (!isEperm && process.platform === 'win32') {
          const probe = await this.probePipe();
          if (probe === 'eperm') isEperm = true;
        }

        if (isEperm) {
          this.lastError = 'eperm';
          logger.warn('[Discord RPC] Ошибка доступа (EPERM). Discord запущен от имени Администратора. Для работы Rich Presence запустите плеер от имени Администратора, либо снимите запуск от имени Администратора с Discord.');
          if (this.onStatusChange) this.onStatusChange({ connected: false, error: 'eperm' });
        } else {
          this.lastError = 'connection';
          logger.warn(`[Discord RPC] Login failed (${err.message}). Discord might not be running.`);
          if (this.onStatusChange) this.onStatusChange({ connected: false, error: 'connection' });
        }
        this.connected = false;
        this.rpc = null;
        this.scheduleReconnect();
      });
    } catch (e) {
      this.connected = false;
      this.rpc = null;
      if (this.onStatusChange) this.onStatusChange({ connected: false, error: 'exception' });
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    if (!this.settings.get('discordRpc')) return;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.connected && this.settings.get('discordRpc')) {
        this.init();
      }
    }, 12000);
  }

  updateActivity(track) {
    this.currentTrack = track;
    if (!this.connected || !this.rpc || !this.settings.get('discordRpc')) {
      return;
    }

    if (!track || !track.title) {
      this.clearActivity();
      return;
    }

    try {
      const durSec = parseDurationToSeconds(track.duration);
      const curSec = parseCurrentTimeToSeconds(track.currentTime);
      const isPlaying = !!track.isPlaying;
      const trackId = (track.fullId || track.title + '---' + track.artist).toLowerCase();

      const trackChanged = trackId !== this.lastSentTrackId;
      const stateChanged = isPlaying !== this.lastSentIsPlaying;
      const durationBecameAvailable = (this.lastSentDurSec === 0 && durSec > 0);
      const now = Date.now();

      // Check if user sought / jumped in track (> 3s diff from expected elapsed time)
      let userSeeked = false;
      if (this.lastSentTime && isPlaying && !stateChanged && !trackChanged) {
        const expectedElapsed = Math.floor((now - this.lastSentTime) / 1000);
        const actualDiff = Math.abs((curSec - this.lastSentCurSec) - expectedElapsed);
        if (actualDiff > 3) {
          userSeeked = true;
        }
      }

      // Do not spam Discord RPC on every 1s tick unless track, state, duration or seek changed
      if (!trackChanged && !stateChanged && !durationBecameAvailable && !userSeeked) {
        return;
      }

      this.lastSentTrackId = trackId;
      this.lastSentIsPlaying = isPlaying;
      this.lastSentCurSec = curSec;
      this.lastSentDurSec = durSec;
      this.lastSentTime = now;

      const detailsText = track.title.length > 128 ? track.title.slice(0, 125) + '...' : track.title;
      const stateText = track.artist ? (track.artist.length > 128 ? track.artist.slice(0, 125) + '...' : track.artist) : 'Zalupify';

      const activity = {
        name: 'Zalupify',
        type: 2, // 2 = LISTENING ("Слушает")
        details: detailsText,
        state: isPlaying ? stateText : `${stateText} (Пауза)`,
        instance: false
      };

      logger.info(`[Discord RPC] Debugging Activity -> Title: ${detailsText}, Artist: ${stateText}, RawCover: ${track.coverUrl}`);

      // Use the full URL, but Discord limits keys. If Discord fails to load, the image URL might be considered invalid by their internal validator.
      // We'll add a cache buster to ensure Discord fetches the new image.
      const newLargeImageKey = (track.coverUrl && track.coverUrl.startsWith('http') && track.coverUrl.length <= 200) 
        ? track.coverUrl + (track.coverUrl.includes('?') ? '&' : '?') + 't=' + Date.now() 
        : 'vk';

      if (this.lastSentCover === newLargeImageKey && !trackChanged && !stateChanged) {
        // Obscurely continue, but don't re-send if image is same
      } else {
        this.lastSentCover = newLargeImageKey;
        if (newLargeImageKey !== 'vk') {
          activity.largeImageKey = newLargeImageKey;
          if (track.album && typeof track.album === 'string' && track.album.trim() && track.album.toLowerCase().trim() !== detailsText.toLowerCase().trim()) {
            activity.largeImageText = track.album.trim().slice(0, 128);
          } else {
            activity.largeImageText = 'Zalupify';
          }
        } else {
          activity.largeImageKey = 'vk';
          activity.largeImageText = 'Zalupify';
        }
      }

      activity.smallImageKey = isPlaying ? 'play' : 'pause';
      activity.smallImageText = isPlaying ? 'Слушает в Zalupify' : 'Zalupify (Пауза)';

      // Add timestamps for live running progress bar and duration in Discord
      // Only send timestamps if we have a valid duration (durSec > 0)
      if (isPlaying && durSec > 0) {
        const startMs = now - (curSec * 1000);
        const endMs = startMs + (durSec * 1000);
        activity.startTimestamp = startMs;
        activity.endTimestamp = endMs;
      } else if (isPlaying && durSec === 0) {
        // If duration is unknown/0 yet, don't send timestamps to avoid "00:03 - 00:03"
        // The activity will just show the text, and update once duration is received
      }

      logger.info(`[Discord RPC] Setting activity (type 2: Listening): ${stateText} - ${detailsText} [${curSec}s / ${durSec}s]`);

      this.sendActivity(activity).catch((err) => {
        logger.warn(`[Discord RPC] setActivity error: ${err.message}`);
        // If Discord RPC encountered an error, try to force a reconnect or reset state
        if (err.message && err.message.includes('Unknown Error')) {
           this.lastSentTrackId = ''; // Force update on next tick
           logger.info('[Discord RPC] Attempting recovery from Unknown Error');
        }
      });
    } catch (e) {
      logger.warn(`[Discord RPC] Unexpected error: ${e.message}`);
    }
  }

  setClientId(newClientId) {
    if (newClientId && newClientId !== this.clientId) {
      this.clientId = newClientId;
      this.settings.set('discordClientId', newClientId);
      this.disconnect();
      if (this.settings.get('discordRpc')) {
        this.init();
      }
    }
  }

  sendActivity(activity) {
    if (!this.rpc) return Promise.resolve();

    let timestamps;
    if (activity.startTimestamp || activity.endTimestamp) {
      timestamps = {
        start: activity.startTimestamp,
        end: activity.endTimestamp
      };
    }

    let assets;
    if (activity.largeImageKey || activity.largeImageText || activity.smallImageKey || activity.smallImageText) {
      assets = {};
      if (activity.largeImageKey) assets.large_image = activity.largeImageKey;
      if (activity.largeImageText) assets.large_text = activity.largeImageText;
      if (activity.smallImageKey) assets.small_image = activity.smallImageKey;
      if (activity.smallImageText) assets.small_text = activity.smallImageText;
    }

    const payload = {
      pid: process.pid,
      activity: {
        name: 'Zalupify',
        type: 2, // 2 = LISTENING ("Слушает")
        state: activity.state,
        details: activity.details,
        timestamps,
        assets,
        buttons: [
          { label: 'Слушать в Zalupify', url: 'https://vk.com/audios' }
        ],
        instance: !activity.instance
      }
    };

    return this.rpc.request('SET_ACTIVITY', payload);
  }

  clearActivity() {
    this.currentTrack = null;
    this.lastSentTrackId = '';
    this.lastSentIsPlaying = null;
    this.lastSentCurSec = 0;
    this.lastSentDurSec = 0;
    this.lastSentTime = 0;
    if (this.connected && this.rpc) {
      try {
        this.rpc.clearActivity().catch(() => {});
      } catch (e) {}
    }
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.rpc) {
      try {
        this.rpc.destroy().catch(() => {});
      } catch (e) {}
      this.rpc = null;
    }
    this.connected = false;
  }

  toggle(enabled) {
    this.settings.set('discordRpc', enabled);
    if (enabled) {
      this.init();
    } else {
      this.disconnect();
    }
  }
}

module.exports = DiscordManager;
