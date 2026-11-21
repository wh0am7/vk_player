const fs = require('fs');
const log = fs.readFileSync('logs.txt', 'utf8');
const key = 'data-testid="audio_lyrics_player"';
const idx = log.lastIndexOf(key);
if (idx !== -1) {
  console.log(log.substring(idx - 100, idx + 2500));
} else {
  console.log('Not found');
}
