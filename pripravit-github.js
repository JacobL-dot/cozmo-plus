// Připraví soubory pro GitHub: cozmo-plus.user.js (doplněk) a cozmo-plus.meta.js (jen hlavička pro kontrolu verze).
// Spuštění: node pripravit-github.js   (pak git add / commit / push)
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const src = fs.readFileSync(path.join(dir, 'cozmo-plus.user.json'), 'utf8');
const end = src.indexOf('// ==/UserScript==');
if (!src.startsWith('// ==UserScript==') || end < 0) throw new Error('Soubor nemá hlavičku userscriptu.');
const head = src.slice(0, end + '// ==/UserScript=='.length) + '\n';
const ver = (/^\/\/ @version\s+(\d+\.\d+\.\d+)\s*$/m.exec(head) || [])[1];
if (!ver) throw new Error('Hlavička nemá @version X.Y.Z.');

// Verze musí sedět i v CHANGELOG (první nadpis) a v README (odznak).
const log = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
const logVer = (/^## (\d+\.\d+\.\d+)/m.exec(log) || [])[1];
if (logVer !== ver) throw new Error('CHANGELOG začíná verzí ' + logVer + ', doplněk má ' + ver + '.');
if (!fs.readFileSync(path.join(dir, 'README.md'), 'utf8').includes('CG+ ' + ver)) throw new Error('README nemá odznak CG+ ' + ver + '.');

fs.writeFileSync(path.join(dir, 'cozmo-plus.user.js'), src);
fs.writeFileSync(path.join(dir, 'cozmo-plus.meta.js'), head);
console.log('Připraveno: verze ' + ver + ' (cozmo-plus.user.js, cozmo-plus.meta.js)');
