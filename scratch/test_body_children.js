const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: 'persist:vk_music'
    }
  });

  await win.loadURL('https://vk.ru/');
  await new Promise(r => setTimeout(r, 4000));

  const result = await win.webContents.executeJavaScript(`
    (function() {
      const children = Array.from(document.body.children).map(c => ({
        tag: c.tagName,
        id: c.id,
        className: c.className
      }));
      return {
        url: window.location.href,
        title: document.title,
        children: children
      };
    })()
  `);

  console.log('VK.RU BODY CHILDREN:', result);
  app.quit();
});
