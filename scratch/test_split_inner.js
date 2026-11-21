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
      const inner = document.querySelector('.vkuiSplitLayout__inner');
      if (!inner) return { inner: null };
      const children = Array.from(inner.children).map(c => ({
        tag: c.tagName,
        className: c.className,
        style: window.getComputedStyle(c).display,
        rect: c.getBoundingClientRect(),
        text: c.innerText ? c.innerText.slice(0, 200) : ''
      }));
      return { children };
    })()
  `);

  console.log('SPLIT LAYOUT INNER CHILDREN:', result);
  app.quit();
});
