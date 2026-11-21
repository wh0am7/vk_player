const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: {
      partition: 'persist:vk_music',
      preload: path.join(__dirname, '../src/injected/preload-vk.js')
    }
  });

  const css = fs.readFileSync(path.join(__dirname, '../src/injected/vk-style.css'), 'utf8');

  win.webContents.on('did-finish-load', async () => {
    try {
      await win.webContents.insertCSS(css);
    } catch (e) {}

    await new Promise(r => setTimeout(r, 2000));

    const check = await win.webContents.executeJavaScript(`
      (function() {
        const pageWrap = document.getElementById('page_wrap');
        const pageBody = document.getElementById('page_body');
        const spa = document.getElementById('spa_layout_content');
        const audioPageContent = document.querySelector('.AudioPage__content, .audio_page_layout, .audio_content, .Catalog');

        function getInfo(el) {
          if (!el) return null;
          const style = window.getComputedStyle(el);
          return {
            id: el.id,
            className: el.className,
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
            width: style.width,
            height: style.height,
            rect: el.getBoundingClientRect()
          };
        }

        // Find elements with display: none
        const allNone = Array.from(document.querySelectorAll('*')).filter(el => {
          return window.getComputedStyle(el).display === 'none';
        }).map(el => ({
          tag: el.tagName,
          id: el.id,
          class: el.className,
          testid: el.getAttribute('data-testid')
        }));

        return {
          url: window.location.href,
          pageWrap: getInfo(pageWrap),
          pageBody: getInfo(pageBody),
          spa: getInfo(spa),
          audioPageContent: getInfo(audioPageContent),
          totalDisplayNone: allNone.length,
          noneSamples: allNone.slice(0, 20)
        };
      })()
    `);

    console.log('CHECK RESULT:', JSON.stringify(check, null, 2));
    app.quit();
  });

  win.loadURL('https://vk.com/audios');
});
