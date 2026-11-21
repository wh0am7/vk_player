const fs = require('fs');
const text = fs.readFileSync('logs.txt', 'utf8');
const target = '[2026-10-21T10:39:15.581Z]';
const idx = text.indexOf(target);
const chunk = text.slice(idx, idx + 8000);

const tags = chunk.match(/<(\/?[a-z0-9_-]+)([^>]*)>/gi) || [];
let depth = 0;
for (const t of tags) {
  if (t.startsWith('</')) {
    depth--;
  } else {
    const isSelfClosing = t.endsWith('/>') || t.startsWith('<img') || t.startsWith('<input') || t.startsWith('<path') || t.startsWith('<animate');
    const tagMatch = t.match(/<([a-z0-9_-]+)([^>]*)>/i);
    const tagName = tagMatch[1];
    const attrs = tagMatch[2];
    const testidMatch = attrs.match(/data-testid="([^"]+)"/);
    const idMatch = attrs.match(/id="([^"]+)"/);
    const classMatch = attrs.match(/class="([^"]+)"/);
    const styleMatch = attrs.match(/style="([^"]+)"/);
    
    const testid = testidMatch ? testidMatch[1] : '';
    const id = idMatch ? idMatch[1] : '';
    const cls = classMatch ? classMatch[1] : '';
    const style = styleMatch ? styleMatch[1] : '';
    
    if (depth <= 4 || testid || id) {
      console.log('  '.repeat(Math.max(0, depth)) + tagName + (id ? '#' + id : '') + (testid ? '[testid=' + testid + ']' : '') + ' class=' + cls.slice(0, 30) + ' style=' + style);
    }
    if (!isSelfClosing) depth++;
  }
}
