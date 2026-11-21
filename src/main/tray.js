const { app, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

class TrayManager {
  constructor(mainWindow, miniPlayerWindow, playerController, discordManager, settingsManager) {
    this.mainWindow = mainWindow;
    this.miniPlayerWindow = miniPlayerWindow;
    this.player = playerController;
    this.discord = discordManager;
    this.settings = settingsManager;
    this.tray = null;
    this.currentTrack = null;

    this.normalIconPath = path.join(__dirname, '..', '..', 'assets', 'tray.png');
    this.playingIconPath = path.join(__dirname, '..', '..', 'assets', 'tray-playing.png');
    this.fallbackIconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');

    this.init();
  }

  getTrayIcon(isPlaying = false) {
    const target = isPlaying ? this.playingIconPath : this.normalIconPath;
    if (fs.existsSync(target)) {
      const img = nativeImage.createFromPath(target);
      if (!img.isEmpty()) return img;
    }
    if (fs.existsSync(this.fallbackIconPath)) {
      const fallback = nativeImage.createFromPath(this.fallbackIconPath);
      if (!fallback.isEmpty()) return fallback.resize({ width: 32, height: 32 });
    }
    return nativeImage.createEmpty();
  }

  init() {
    try {
      const icon = this.getTrayIcon(false);
      this.tray = new Tray(icon);
      this.tray.setToolTip('Zalupify');

      this.updateContextMenu();

      // Click event on tray icon
      this.tray.on('click', () => {
        this.toggleWindow();
      });

      this.tray.on('double-click', () => {
        this.showWindow();
      });
    } catch (e) {
      console.error('Failed to initialize tray:', e);
    }
  }

  toggleWindow() {
    if (!this.mainWindow) return;

    if (this.mainWindow.isVisible()) {
      if (this.mainWindow.isFocused()) {
        this.mainWindow.hide();
      } else {
        this.mainWindow.focus();
      }
    } else {
      this.showWindow();
    }
  }

  showWindow() {
    if (!this.mainWindow) return;
    this.mainWindow.show();
    this.mainWindow.focus();
    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
  }

  updateTrack(track) {
    this.currentTrack = track;
    if (!this.tray) return;

    // Update Tray Tooltip
    if (track && track.title) {
      const label = `${track.artist || 'VK'} — ${track.title}`;
      this.tray.setToolTip(label.length > 120 ? label.slice(0, 117) + '...' : label);
    } else {
      this.tray.setToolTip('Zalupify');
    }

    // Update Tray Icon (playing dot indicator)
    const icon = this.getTrayIcon(track ? track.isPlaying : false);
    this.tray.setImage(icon);

    this.updateContextMenu();
  }

  updateContextMenu() {
    if (!this.tray) return;

    const track = this.currentTrack;
    const isPlaying = track ? track.isPlaying : false;
    const hasTrack = track && track.title;

    const trackLabel = hasTrack
      ? `🎵 ${track.artist ? track.artist + ' - ' : ''}${track.title}`
      : '🎵 Zalupify';

    const menu = Menu.buildFromTemplate([
      {
        label: trackLabel.length > 40 ? trackLabel.slice(0, 37) + '...' : trackLabel,
        enabled: hasTrack,
        click: () => this.showWindow()
      },
      { type: 'separator' },
      {
        label: isPlaying ? '⏸ Пауза' : '▶ Воспроизведение',
        click: () => this.player.playPause()
      },
      {
        label: '⏭ Следующий трек',
        click: () => this.player.next()
      },
      {
        label: '⏮ Предыдущий трек',
        click: () => this.player.prev()
      },
      { type: 'separator' },
      {
        label: this.mainWindow && this.mainWindow.isVisible() ? 'Скрыть окно' : 'Показать Zalupify',
        click: () => this.toggleWindow()
      },
      {
        label: '📱 Мини-плеер',
        click: () => this.player.toggleMiniPlayer()
      },
      {
        label: 'Discord Rich Presence',
        type: 'checkbox',
        checked: !!this.settings.get('discordRpc'),
        click: (item) => {
          this.discord.toggle(item.checked);
        }
      },
      { type: 'separator' },
      {
        label: '🚪 Выйти из приложения',
        click: () => {
          app.isQuitting = true;
          app.quit();
        }
      }
    ]);

    this.tray.setContextMenu(menu);
  }

  destroy() {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

module.exports = TrayManager;
