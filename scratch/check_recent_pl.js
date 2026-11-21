const fs = require('fs');
const logs = fs.readFileSync('logs.txt', 'utf8');
const lines = logs.split('\n');
console.log('Searching for more_horizontal / share / pl in logs...');
for (let i = lines.length - 1; i >= Math.max(0, lines.length - 300); i--) {
  const l = lines[i];
  if (l.includes('share') || l.includes('more') || l.includes('Chill') || l.includes('playlist') || l.includes('Playlist') || l.includes('vkuiModalCardBase')) {
    console.log(l.slice(0, 200));
  }
}
