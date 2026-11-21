const fs = require('fs');
const logs = fs.readFileSync('logs.txt', 'utf8');

const set = new Set();
for (const m of logs.matchAll(/class="([^"]*(?:more_horizontal|share_outline|PlaylistHeader|AudioPlaylist|vkuiIcon--more)[^"]*)"/gi)) {
  set.add(m[1]);
}
console.log('Matches:', Array.from(set));
