const { app, BrowserWindow } = require('electron');
const fs = require('fs');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  const script = `
    let res = [];
    try {
      document.querySelector('.vkitInternalModalBox:has([class*="MusicLyricsLayout"]), .vkitInternalModalBox:has([class*="MusicLyricsPlayer"]), .vkitInternalModalBox:has([class*="MusicLyrics"]), .vkitInternalModalBox:has([class*="lyrics" i])');
      res.push('Selector 1 OK');
    } catch(e) {
      res.push('Selector 1 ERR: ' + e.message);
    }
    res.join('\\n');
  `;
  const result = await win.webContents.executeJavaScript(script);
  fs.writeFileSync('scratch/selector_result.txt', result);
  app.quit();
});
