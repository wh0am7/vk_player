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
  await new Promise(r => setTimeout(r, 3000));

  const result = await win.webContents.executeJavaScript(`
    (function() {
      const qr = document.querySelector('[class*="Qr"], [class*="qr"], canvas, img[src*="qr"], .VkIdForm');
      const loginBox = document.querySelector('#index_login, .IndexEntry, .VkIdForm, .login_mobile_promo');
      return {
        url: window.location.href,
        title: document.title,
        qrFound: !!qr,
        loginBoxFound: !!loginBox,
        bodyHtmlSnippet: document.body ? document.body.innerHTML.slice(0, 500) : ''
      };
    })()
  `);

  console.log('LOGIN PAGE RESULT:', result);
  app.quit();
});
