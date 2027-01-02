// Keep the icon catalog searchable without shipping every drawing as JavaScript.
// Each static sheet holds a few dozen icons. Only sheets in use are downloaded.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as icons from 'react-icons/si';

const directory = new URL('../public/merchant-icons/', import.meta.url);
mkdirSync(directory, { recursive: true });
const names = Object.keys(icons).filter(name => /^Si[A-Za-z0-9]+$/.test(name)).sort();
const sheets = [], size = 32;
if (!names.length) throw Error('Missing merchant icons');
for (let i = 0; i < names.length; i += size) {
  const symbols = names.slice(i, i + size).map(name => {
    const svg = renderToStaticMarkup(createElement(icons[name]));
    const match = /^<svg [^>]*viewBox="([^"]+)"[^>]*>(.*)<\/svg>$/.exec(svg);
    if (!match) throw Error('Unexpected merchant icon format for ' + name);
    return `<symbol id="${name}" viewBox="${match[1]}">${match[2]}</symbol>`;
  });
  const sheet = '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join('') + '</svg>';
  const file = createHash('sha256').update(sheet).digest('hex').slice(0, 16) + '.svg';
  writeFileSync(new URL(file, directory), sheet);
  sheets.push(file);
}
writeFileSync(new URL('index.json', directory), JSON.stringify({ names, sheets, size }) + '\n');
console.log(`Packed ${names.length} merchant icons into ${sheets.length} SVG files`);
