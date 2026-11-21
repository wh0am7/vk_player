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
      const pageWrap = document.getElementById('page_wrap');
      return {
        pageWrapInnerHtml: pageWrap ? pageWrap.innerHTML.slice(0, 800) : 'none'
      };
    })()
  `);

  console.log('PAGE WRAP CONTENT:', result);
  app.quit();
});
