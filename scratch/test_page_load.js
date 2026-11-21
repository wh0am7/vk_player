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

  await win.loadURL('https://vk.ru/audios');
  await new Promise(r => setTimeout(r, 5000));

  const pageData = await win.webContents.executeJavaScript(`
    ({
      url: window.location.href,
      title: document.title,
      bodyClasses: document.body.className,
      htmlSnippet: document.body.innerHTML.slice(0, 1000)
    })
  `);

  console.log('PAGE DATA:', pageData);
  app.quit();
});
