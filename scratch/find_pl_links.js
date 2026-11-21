const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: 'persist:vk_music',
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  await win.loadURL('https://vk.com/audios');
  await new Promise(r => setTimeout(r, 4000));

  const info = await win.webContents.executeJavaScript(`
    (function() {
      // Find all clickable links or elements that mention playlist
      const allLinks = Array.from(document.querySelectorAll('a, div[role="button"], div[role="link"]'))
        .filter(el => {
          const h = el.getAttribute('href') || '';
          const t = el.textContent || '';
          return h.includes('audio_playlist') || h.includes('playlist') || t.includes('Плейлист') || t.includes('плейлист');
        })
        .map(el => ({
          tag: el.tagName,
          href: el.getAttribute('href'),
          text: el.textContent.trim().slice(0, 40),
          cls: el.className
        }));
      return allLinks.slice(0, 20);
    })()
  `);

  console.log('PLAYLIST ELEMENTS ON AUDIOS:', JSON.stringify(info, null, 2));
  app.quit();
});
