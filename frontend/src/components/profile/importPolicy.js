const maxCharacters = 16000;

function checkedText(text) {
  if (text.length > maxCharacters) {
    throw new Error('This policy exceeds 16,000 characters. Import a shorter section or paste individual policies.');
  }
  return text;
}

function htmlToPolicyText(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  const render = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent.trim();
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    const content = [...node.childNodes].map(render).filter(Boolean).join(tag === 'li' ? ' ' : '');
    if (/^h[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${content}\n\n`;
    if (tag === 'p' || tag === 'div') return `${content}\n\n`;
    if (tag === 'li') return `- ${content}\n`;
    if (tag === 'tr') return `| ${[...node.children].map(cell => cell.textContent.trim()).join(' | ')} |\n`;
    if (tag === 'table') return `${content}\n`;
    return content;
  };
  return [...container.childNodes].map(render).join('').replace(/\n{3,}/g, '\n\n').trim();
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
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    text = htmlToPolicyText(result.value);
  } else if (extension === 'pdf') {
    text = await pdfText(await file.arrayBuffer());
  } else {
    throw new Error('Choose a TXT, DOCX, or text-based PDF.');
  }
  const body = checkedText(text.replace(/\r\n?/g, '\n').trim());
  if (!body || body.includes('\0')) throw new Error('No readable policy text found. For scans, paste the transcribed text.');
  return { title: file.name.replace(/\.[^.]+$/, '').slice(0, 160), body };
}
