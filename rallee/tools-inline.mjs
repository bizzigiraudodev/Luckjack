// Genera un único HTML autocontenido (dist/rallee-single.html) a partir de dist/.
import fs from 'node:fs';
import path from 'node:path';
const dist = path.resolve('dist');
let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/, (_, f) => {
  const js = fs.readFileSync(path.join(dist, f), 'utf8').replace(/<\/script/gi, '<\\/script');
  return '';
}).replace(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+\.css)">/, (_, f) => `<style>${fs.readFileSync(path.join(dist, f), 'utf8')}</style>`);
const jsFile = fs.readdirSync(path.join(dist, 'assets')).find((f) => f.endsWith('.js'));
const js = fs.readFileSync(path.join(dist, 'assets', jsFile), 'utf8').replace(/<\/script/gi, '<\\/script');
html = html.replace("</body>", () => `<script type="module">${js}</script>\n</body>`);
html = html.replace('<meta name="theme-color"', '<meta name="claude:viewport-fit-sides" content="cover" />\n  <meta name="theme-color"');
fs.writeFileSync(path.join(dist, 'rallee-single.html'), html);
console.log('ok', (html.length / 1024).toFixed(0) + ' KB');
