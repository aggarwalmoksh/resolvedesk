const MARKDOWN_HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const NUMBERED_HEADING_RE = /^(\d+(?:\.\d+)*\.?)\s+([A-Z][^\n]{1,90})$/;
const COLON_HEADING_RE = /^([A-Z][A-Za-z0-9 &'/-]{2,60}):\s*$/;

function detectHeading(line) {
  const markdown = line.match(MARKDOWN_HEADING_RE);
  if (markdown) return { level: markdown[1].length, text: markdown[2].trim() };
  const numbered = line.match(NUMBERED_HEADING_RE);
  if (numbered && !/[.!?]$/.test(numbered[2])) {
    const depth = numbered[1].replace(/\.$/, '').split('.').length;
    return { level: Math.min(4, depth + 1), text: `${numbered[1]} ${numbered[2].trim()}` };
  }
  const colon = line.match(COLON_HEADING_RE);
  return colon ? { level: 2, text: colon[1].trim() } : null;
}

export function splitPolicySections(body) {
  const normalized = String(body || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const stack = [];
  const sections = [];
  let buffer = [];
  const flush = () => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (content) sections.push({
      sectionIndex: sections.length,
      headingPath: stack.length ? stack.map(item => item.text).join(' > ') : null,
      content,
    });
  };
  for (const line of normalized.split('\n')) {
    const heading = detectHeading(line.trim());
    if (heading) {
      flush();
      while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
      stack.push(heading);
    } else buffer.push(line);
  }
  flush();
  return sections;
}
