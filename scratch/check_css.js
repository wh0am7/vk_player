const fs = require('fs');
const css = fs.readFileSync('src/injected/vk-style.css', 'utf8');
const lines = css.split('\n');
lines.forEach((l, idx) => {
  if (l.includes('border-radius: 50%') || l.includes('vkuiInternalTappable') || l.includes('role=') || l.includes('play') || l.includes('state-button')) {
    console.log((idx+1) + ': ' + l.trim());
  }
});
