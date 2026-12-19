const { mkdirSync, copyFileSync } = require('node:fs');
const { join } = require('node:path');
const project = join(__dirname, '..');
const destination = join(project, 'native-dist');
mkdirSync(destination, { recursive: true });

const copies = [
  ['desktop/index.html', 'index.html'],
  ['desktop/style.css', 'style.css'],
  ['desktop/renderer.js', 'renderer.js'],
  ['desktop/bridge.js', 'bridge.js'],
  ['desktop/native-pdf.js', 'native-pdf.js'],
  ['node_modules/pdf-lib/dist/pdf-lib.min.js', 'pdf-lib.min.js'],
  ['node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js', 'fontkit.umd.min.js'],
  ['node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff', 'report-regular.woff'],
  ['node_modules/@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff', 'report-bold.woff'],
  ['node_modules/pdf-lib/LICENSE.md', 'pdf-lib-license.txt'],
  ['desktop/fontkit-license.txt', 'fontkit-license.txt'],
  ['node_modules/@fontsource/noto-sans/LICENSE', 'noto-sans-license.txt'],
  ['LICENSE', 'project-license.txt'],
];
for (const [source, name] of copies) copyFileSync(join(project, source), join(destination, name));
