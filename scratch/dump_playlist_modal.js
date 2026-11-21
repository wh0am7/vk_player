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

  const modalHtml = await win.webContents.executeJavaScript(`
    (async function() {
      // Find a playlist item to click
      const plItem = document.querySelector('[class*="AudioPlaylistSnippet"], [class*="PlaylistCard"], [data-testid*="playlist"], a[href*="audio_playlist"]');
      if (plItem) {
        plItem.click();
        await new Promise(r => setTimeout(r, 2000));
      }
      
      const modal = document.querySelector('.vkuiModalCardBase, [class*="ModalCardBase"], .vkuiModalPage, [class*="ModalPage"], div[role="dialog"]');
      if (!modal) return 'No modal found. plItem=' + (plItem ? plItem.outerHTML.slice(0, 200) : 'none');
      
      return {
        modalClass: modal.className,
        modalTag: modal.tagName,
        modalTestId: modal.getAttribute('data-testid'),
        outerHTML: modal.outerHTML.slice(0, 3000)
      };
    })()
  `);

  console.log('RESULT:', JSON.stringify(modalHtml, null, 2));
  app.quit();
});
