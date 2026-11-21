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

  await win.loadURL('https://vk.ru/audios');
  await new Promise(r => setTimeout(r, 4000));

  const result = await win.webContents.executeJavaScript(`
    (function() {
      const pageWrap = document.getElementById('page_wrap');
      const pageBody = document.getElementById('page_body');
      
      const tracks = document.querySelectorAll('.audio_row, [class*="AudioRow"], [data-testid*="MusicAudio"]');
      const playerBlock = document.querySelector('[data-testid="AudioPage_PlayerBlock"]');

      return {
        url: window.location.href,
        pageWrapExists: !!pageWrap,
        pageWrapDisplay: pageWrap ? window.getComputedStyle(pageWrap).display : null,
        tracksCount: tracks.length,
        playerBlockExists: !!playerBlock,
        playerBlockDisplay: playerBlock ? window.getComputedStyle(playerBlock).display : null,
        playerBlockParentClass: playerBlock && playerBlock.parentElement ? playerBlock.parentElement.className : null
      };
    })()
  `);

  console.log('CLEAN TEST RESULT:', JSON.stringify(result, null, 2));
  app.quit();
});
