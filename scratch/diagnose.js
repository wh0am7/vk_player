const { app, BrowserWindow } = require('electron');
const path = require('path');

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
  // wait 5 seconds for page load
  await new Promise(r => setTimeout(r, 5000));

  const result = await win.webContents.executeJavaScript(`
    (function() {
      const pageWrap = document.getElementById('page_wrap');
      const pageBody = document.getElementById('page_body');
      const spaContent = document.getElementById('spa_layout_content');
      
      const pWrapStyle = pageWrap ? window.getComputedStyle(pageWrap).display : 'null';
      const pBodyStyle = pageBody ? window.getComputedStyle(pageBody).display : 'null';
      const spaStyle = spaContent ? window.getComputedStyle(spaContent).display : 'null';

      const allElements = Array.from(document.querySelectorAll('*')).filter(el => {
        const text = el.getAttribute('data-testid') || el.className || '';
        return typeof text === 'string' && (text.includes('Player') || text.includes('player') || text.includes('AudioPage'));
      }).map(el => ({
        tag: el.tagName,
        id: el.id,
        className: String(el.className).slice(0, 50),
        testid: el.getAttribute('data-testid'),
        display: window.getComputedStyle(el).display,
        visibility: window.getComputedStyle(el).visibility,
        parentTag: el.parentElement ? el.parentElement.tagName : 'null',
        parentId: el.parentElement ? el.parentElement.id : 'null',
        parentClass: el.parentElement ? String(el.parentElement.className).slice(0, 50) : 'null'
      }));

      const audios = Array.from(document.querySelectorAll('.audio_row, [class*="AudioRow"], [data-testid*="audio_row"], [data-testid*="MusicAudio"]')).length;

      return {
        url: window.location.href,
        pWrapDisplay: pWrapStyle,
        pBodyDisplay: pBodyStyle,
        spaDisplay: spaStyle,
        audiosCount: audios,
        matchedCount: allElements.length,
        elements: allElements.slice(0, 30)
      };
    })()
  `);

  console.log('DIAGNOSTIC RESULT:', JSON.stringify(result, null, 2));
  app.quit();
});
