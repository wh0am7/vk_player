const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: {
      partition: 'persist:vk_music',
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  win.webContents.on('did-navigate', (e, url) => console.log('DID-NAVIGATE:', url));
  win.webContents.on('did-redirect-navigation', (e, url) => console.log('DID-REDIRECT:', url));

  await win.loadURL('https://vk.com/audios');
  await new Promise(r => setTimeout(r, 4000));

  const info = await win.webContents.executeJavaScript(`
    ({
      title: document.title,
      url: window.location.href,
      bodyTextSnippet: document.body ? document.body.innerText.slice(0, 300) : ''
    })
  `);
  console.log('PAGE INFO:', info);
  app.quit();
});
