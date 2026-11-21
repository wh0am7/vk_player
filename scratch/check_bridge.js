const fs = require('fs');
const content = fs.readFileSync('src/injected/preload-vk.js', 'utf8');
const lines = content.split('\n');
console.log('Total lines:', lines.length);

for (let i = 2812; i < 3840; i++) {
  if (lines[i] && lines[i].includes('${')) {
    console.log((i + 1) + ': ' + lines[i]);
  }
}
