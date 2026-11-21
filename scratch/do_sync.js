const fs = require('fs');

const css = fs.readFileSync('src/injected/vk-style.css', 'utf8');
const js = fs.readFileSync('src/injected/preload-vk.js', 'utf8');

const startMarker = 'const pureMusicCss = `';
const endMarker = '`;\n\nfunction ensureInjectedStyle()';

const sIdx = js.indexOf(startMarker);
const eIdx = js.indexOf(endMarker);

if (sIdx === -1 || eIdx === -1) {
  console.error('Markers not found! sIdx:', sIdx, 'eIdx:', eIdx);
  process.exit(1);
}

const newJs = js.substring(0, sIdx + startMarker.length) + css + js.substring(eIdx);
fs.writeFileSync('src/injected/preload-vk.js', newJs, 'utf8');
console.log('SUCCESSFULLY SYNCED CSS INTO PRELOAD-VK.JS');
