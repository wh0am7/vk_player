const { app } = require('electron');
const path = require('path');
const fs = require('fs');

class SettingsManager {
  constructor() {
    this.userDataPath = app.getPath('userData');
    this.settingsFile = path.join(this.userDataPath, 'settings.json');
    this.defaults = {
      closeToTray: true,
      minimizeToTray: true,
      discordRpc: true,
      discordClientId: '811605226461069322',
      hardwareMediaKeys: true,
      compactUi: true,
      startMinimized: false,
      domain: 'vk.com',
      windowBounds: { width: 1260, height: 840 },
      miniPlayerBounds: { width: 380, height: 160 },
      lastVolume: 1.0,
      zoomLevel: 0,
      geniusAccessToken: 'JQaXfWQoYTbFSon5uQicGrsKsUZBeBuY9EW1VUQH0rrDAFgUqNOwPVFctuUN6oGV',
      geniusClientId: 'GHegknYL3jhwe1hnjsUrtTm7orcXft1--n5qGG1w5uHLCdD_MX_ie3FXCNGOHtbx',
      geniusClientSecret: '1CJpT8hIB03NPak538t_6CFAyHZKaZKX1qslnUgwP70PJs9y0jalmBuzaCrb0epM0lLslisiRfzGyPlx50ov6Q'
    };
    this.settings = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.settingsFile)) {
        const raw = fs.readFileSync(this.settingsFile, 'utf8');
        const loaded = Object.assign({}, this.defaults, JSON.parse(raw));
        if (!loaded.discordClientId || loaded.discordClientId === '1078734892461015090') {
          loaded.discordClientId = this.defaults.discordClientId;
        }
        if (!loaded.geniusAccessToken || loaded.geniusAccessToken === '_3pCTekIlT0jxZXaaLdPsGlXljqn84ZjOz2IX4oD2-mNvMKrH0WH9eEDGe_UsQIW') {
          loaded.geniusAccessToken = this.defaults.geniusAccessToken;
        }
        if (!loaded.geniusClientId) loaded.geniusClientId = this.defaults.geniusClientId;
        if (!loaded.geniusClientSecret) loaded.geniusClientSecret = this.defaults.geniusClientSecret;
        return loaded;
      }
    } catch (e) {
      console.warn('Failed to load settings, using defaults:', e);
    }
    return Object.assign({}, this.defaults);
  }

  save() {
    try {
      fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2), 'utf8');
    } catch (e) {
      console.error('Failed to save settings:', e);
    }
  }

  get(key) {
    return this.settings[key] !== undefined ? this.settings[key] : this.defaults[key];
  }

  set(key, value) {
    this.settings[key] = value;
    this.save();
  }

  setDebounced(key, value, delay = 400) {
    this.settings[key] = value;
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.save();
    }, delay);
  }

  flush() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      this.save();
    }
  }

  getAll() {
    return { ...this.settings };
  }

  update(newSettings) {
    this.settings = { ...this.settings, ...newSettings };
    this.save();
    return this.settings;
  }
}

module.exports = new SettingsManager();
