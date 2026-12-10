import { cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const localCmaps = new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url);
const hoistedCmaps = new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url);
const source = existsSync(localCmaps) ? localCmaps : hoistedCmaps;
const dest = new URL('../public/pdf-cmaps/', import.meta.url);

if (existsSync(source) && !existsSync(dest)) {
  try {
    await cp(source, dest, { recursive: true });
  } catch (err) {
    if (err?.code !== 'EACCES' && err?.code !== 'EPERM') throw err;
  }
}
