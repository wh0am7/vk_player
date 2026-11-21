const fs = require('fs');
const log = fs.readFileSync('logs.txt', 'utf8');
const lines = log.split('\n');
console.log('Searching in logs...');
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (l.includes('DEBUG_VK') || l.includes('AudioRow') || l.includes('audio_row') || l.includes('playlist-update') || l.includes('get-playlist')) {
    console.log((i + 1) + ': ' + l.slice(0, 150));
  }
}
