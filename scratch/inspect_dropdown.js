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

  const result = await win.webContents.executeJavaScript(`
    (async function() {
      // Find a playlist
      const pl = document.querySelector('a[href*="audio_playlist"], [class*="AudioPlaylistSnippet"], [class*="PlaylistCard"]');
      if (!pl) return { error: 'No playlist found on page', url: window.location.href };
      
      pl.click();
      await new Promise(r => setTimeout(r, 1500));

      const modal = document.querySelector('.vkuiModalCardBase, [class*="ModalCardBase"], .vkuiModalPage, [class*="ModalPage"], div[role="dialog"]');
      if (!modal) return { error: 'No modal found after clicking playlist' };

      // Look for more button (•••)
      const moreBtns = Array.from(modal.querySelectorAll('button, [role="button"], [class*="IconButton"], [class*="PanelHeaderButton"]')).filter(b => {
        return b.querySelector('svg[class*="more" i], svg.vkuiIcon--more_horizontal_24, svg.vkuiIcon--more_horizontal_28') ||
               (b.getAttribute('aria-label') || '').includes('Ещё');
      });

      // Also look for share button
      const shareBtns = Array.from(modal.querySelectorAll('button, [role="button"], [class*="IconButton"], [class*="PanelHeaderButton"]')).filter(b => {
        return b.querySelector('svg[class*="share" i], svg.vkuiIcon--share_outline_24') ||
               (b.getAttribute('aria-label') || '').includes('оделиться');
      });

      const headerInfo = {
        modalClass: modal.className,
        moreBtnsCount: moreBtns.length,
        moreBtnHTML: moreBtns.map(b => ({
          tag: b.tagName,
          cls: b.className,
          style: b.getAttribute('style'),
          rect: b.getBoundingClientRect(),
          parentTag: b.parentElement.tagName,
          parentCls: b.parentElement.className
        })),
        shareBtnsCount: shareBtns.length,
        shareBtnHTML: shareBtns.map(b => ({
          tag: b.tagName,
          cls: b.className,
          style: b.getAttribute('style'),
          rect: b.getBoundingClientRect()
        }))
      };

      // Now click the more button!
      if (moreBtns.length > 0) {
        moreBtns[0].click();
        await new Promise(r => setTimeout(r, 1000));
      }

      // Check all elements in document that appeared or contain menu text
      const menuCandidates = Array.from(document.querySelectorAll('*')).filter(el => {
        const t = el.textContent || '';
        return (t.includes('Микс по плейлисту') || t.includes('Редактировать') || t.includes('Сделать приватным')) &&
               el.children.length > 0 && el.children.length < 20;
      }).map(el => ({
        tag: el.tagName,
        cls: el.className,
        id: el.id,
        role: el.getAttribute('role'),
        style: el.getAttribute('style'),
        rect: el.getBoundingClientRect(),
        parentTag: el.parentElement ? el.parentElement.tagName : null,
        parentCls: el.parentElement ? el.parentElement.className : null,
        parentStyle: el.parentElement ? el.parentElement.getAttribute('style') : null,
        childrenCount: el.children.length,
        children: Array.from(el.children).map(c => ({
          tag: c.tagName,
          cls: c.className,
          text: c.textContent.trim(),
          role: c.getAttribute('role'),
          style: c.getAttribute('style'),
          svgs: Array.from(c.querySelectorAll('svg')).map(s => ({
            cls: s.className ? (s.className.baseVal || s.className) : '',
            style: s.getAttribute('style')
          }))
        }))
      }));

      return {
        headerInfo,
        menuCandidates
      };
    })()
  `);

  console.log('RESULT:\n' + JSON.stringify(result, null, 2));
  app.quit();
});
