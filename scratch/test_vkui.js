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
      const vkuiRoot = document.querySelector('.vkui__root');
      return {
        vkuiRootExists: !!vkuiRoot,
        innerHtml: vkuiRoot ? vkuiRoot.innerHTML.slice(0, 800) : 'none'
      };
    })()
  `);

  console.log('VKUI ROOT:', result);
  app.quit();
});
