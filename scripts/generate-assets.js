const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const assetsDir = path.join(__dirname, '..', 'assets');
  if (!fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  const win = new BrowserWindow({
    width: 256,
    height: 256,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      offscreen: true
    }
  });

  const tempHtml = path.join(assetsDir, '_temp_render.html');

  async function renderSvgToPng(svgContent, width, height, outputPath) {
    const html = `<!DOCTYPE html><html><head><style>*{margin:0;padding:0;}body{background:transparent;overflow:hidden;width:256px;height:256px;}svg{width:100%;height:100%;display:block;}</style></head><body>${svgContent}</body></html>`;
    fs.writeFileSync(tempHtml, html, 'utf8');

    await win.loadFile(tempHtml);
    await new Promise(resolve => setTimeout(resolve, 300));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256 });
    const resized = image.resize({ width: width, height: height, quality: 'best' });
    const buffer = resized.toPNG();
    fs.writeFileSync(outputPath, buffer);
    console.log(`Saved ${path.basename(outputPath)} (${width}x${height}, ${buffer.length} bytes)`);
  }

  const appIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="vkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#2D83EC" />
        <stop offset="50%" stop-color="#0077FF" />
        <stop offset="100%" stop-color="#0052CC" />
      </linearGradient>
      <linearGradient id="eqGrad" x1="0%" y1="100%" x2="0%" y2="0%">
        <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.9" />
        <stop offset="100%" stop-color="#FFFFFF" />
      </linearGradient>
    </defs>
    <rect x="16" y="16" width="224" height="224" rx="56" fill="url(#vkGrad)"/>
    <rect x="18" y="18" width="220" height="220" rx="54" fill="none" stroke="#FFFFFF" stroke-opacity="0.2" stroke-width="2"/>
    <rect x="58" y="112" width="14" height="42" rx="7" fill="url(#eqGrad)" />
    <rect x="78" y="90" width="14" height="86" rx="7" fill="url(#eqGrad)" />
    <path d="M 112 148 C 112 168, 126 178, 144 178 C 160 178, 172 168, 172 150 C 172 134, 160 124, 144 124 C 134 124, 126 130, 122 138 L 122 84 C 122 78, 126 74, 132 74 L 178 64 C 184 62, 190 67, 190 73 L 190 120 C 190 124, 186 128, 182 128 C 178 128, 174 124, 174 120 L 174 80 L 136 88 L 136 146" fill="#FFFFFF" />
    <rect x="194" y="98" width="14" height="70" rx="7" fill="url(#eqGrad)" />
  </svg>`;

  const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="trayGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0088FF" />
        <stop offset="100%" stop-color="#0055EE" />
      </linearGradient>
    </defs>
    <rect x="16" y="16" width="224" height="224" rx="56" fill="url(#trayGrad)" />
    <path d="M 112 148 C 112 168, 126 178, 144 178 C 160 178, 172 168, 172 150 C 172 134, 160 124, 144 124 C 134 124, 126 130, 122 138 L 122 84 C 122 78, 126 74, 132 74 L 178 64 C 184 62, 190 67, 190 73 L 190 120 C 190 124, 186 128, 182 128 C 178 128, 174 124, 174 120 L 174 80 L 136 88 L 136 146" fill="#FFFFFF" />
    <rect x="58" y="112" width="14" height="42" rx="7" fill="#FFFFFF" />
    <rect x="78" y="90" width="14" height="86" rx="7" fill="#FFFFFF" />
    <rect x="194" y="98" width="14" height="70" rx="7" fill="#FFFFFF" />
  </svg>`;

  const trayPlayingSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="trayPlayGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0088FF" />
        <stop offset="100%" stop-color="#0055EE" />
      </linearGradient>
    </defs>
    <rect x="16" y="16" width="224" height="224" rx="56" fill="url(#trayPlayGrad)" />
    <circle cx="210" cy="46" r="30" fill="#00E676" stroke="#0077FF" stroke-width="8" />
    <path d="M 112 148 C 112 168, 126 178, 144 178 C 160 178, 172 168, 172 150 C 172 134, 160 124, 144 124 C 134 124, 126 130, 122 138 L 122 84 C 122 78, 126 74, 132 74 L 178 64 C 184 62, 190 67, 190 73 L 190 120 C 190 124, 186 128, 182 128 C 178 128, 174 124, 174 120 L 174 80 L 136 88 L 136 146" fill="#FFFFFF" />
    <rect x="58" y="112" width="14" height="42" rx="7" fill="#FFFFFF" />
    <rect x="78" y="90" width="14" height="86" rx="7" fill="#FFFFFF" />
  </svg>`;

  fs.writeFileSync(path.join(assetsDir, 'icon.svg'), appIconSvg);
  fs.writeFileSync(path.join(assetsDir, 'tray.svg'), traySvg);

  await renderSvgToPng(appIconSvg, 256, 256, path.join(assetsDir, 'icon.png'));
  await renderSvgToPng(traySvg, 32, 32, path.join(assetsDir, 'tray.png'));
  await renderSvgToPng(trayPlayingSvg, 32, 32, path.join(assetsDir, 'tray-playing.png'));

  try { fs.unlinkSync(tempHtml); } catch (e) {}
  win.destroy();

  console.log('All PNG & SVG assets successfully rendered!');
  app.exit(0);
});
