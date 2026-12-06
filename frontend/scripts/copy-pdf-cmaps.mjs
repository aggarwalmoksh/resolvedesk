import { cp } from 'node:fs/promises';

await cp(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url),
  new URL('../public/pdf-cmaps/', import.meta.url), { recursive: true });
