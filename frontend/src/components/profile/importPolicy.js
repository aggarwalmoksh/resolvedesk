const maxCharacters = 16000;

function checkedText(text) {
  if (text.length > maxCharacters) {
    throw new Error('This policy exceeds 16,000 characters. Import a shorter section or paste individual policies.');
  }
  return text;
}

async function pdfText(buffer) {
  const pdf = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: buffer, isEvalSupported: false,
    cMapUrl: new URL(import.meta.env.BASE_URL + 'pdf-cmaps/', window.location.origin).href,
    cMapPacked: true });
  try {
    const document = await task.promise;
    let text = '';
    for (let page = 1; page <= document.numPages; page++) {
      const content = await (await document.getPage(page)).getTextContent();
      const pageText = content.items.filter(item => 'str' in item)
        .map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
      text = checkedText([text, pageText].filter(Boolean).join('\n\n'));
    }
    return text;
  } finally {
    await task.destroy();
  }
}

export async function importPolicy(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error('Choose a document under 2 MB.');
  const extension = file.name.split('.').pop().toLowerCase();
  let text;
  if (extension === 'txt') {
    text = await file.text();
  } else if (extension === 'docx') {
    const { default: mammoth } = await import('mammoth/mammoth.browser');
    text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  } else if (extension === 'pdf') {
    text = await pdfText(await file.arrayBuffer());
  } else {
    throw new Error('Choose a TXT, DOCX, or text-based PDF.');
  }
  const body = checkedText(text.replace(/\r\n?/g, '\n').trim());
  if (!body || body.includes('\0')) throw new Error('No readable policy text found. For scans, paste the transcribed text.');
  return { title: file.name.replace(/\.[^.]+$/, '').slice(0, 160), body };
}
