import { cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const localCmaps = new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url);
const hoistedCmaps = new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url);
const source = existsSync(localCmaps) ? localCmaps : hoistedCmaps;

if (existsSync(source)) {
  await cp(source, new URL('../public/pdf-cmaps/', import.meta.url), { recursive: true });
}

