const fs = require('fs');
const logs = fs.readFileSync('logs.txt', 'utf8');
const lines = logs.split('\n');
console.log('Searching for playlist in logs...');
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (l.includes('playlist') || l.includes('Playlist') || l.includes('audio_pl')) {
    if (l.length < 300) console.log(l);
  }
}
