import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';

const DEFAULT_MAX_CHARS = 900;
const DEFAULT_MIN_CHARS = 160;
const DEFAULT_OVERLAP_CHARS = 120;

// Parent-child chunking defaults
const DEFAULT_PARENT_MAX_TOKENS = 512;   // ~2000 chars
const DEFAULT_CHILD_MAX_TOKENS = 128;    // ~500 chars
const DEFAULT_CHILD_OVERLAP_TOKENS = 20;
const CHARS_PER_TOKEN = 4;

const MARKDOWN_HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const NUMBERED_HEADING_RE = /^(\d+(?:\.\d+)*\.?)\s+([A-Z][^\n]{1,90})$/;
const COLON_HEADING_RE = /^([A-Z][A-Za-z0-9 &/'-]{2,60}):\s*$/;

function detectHeading(line) {
  const md = line.match(MARKDOWN_HEADING_RE);
  if (md) {
    return { level: md[1].length, text: md[2].trim() };
  }
  const numbered = line.match(NUMBERED_HEADING_RE);
  if (numbered && !/[.!?]$/.test(numbered[2])) {
    const depth = numbered[1].replace(/\.$/, '').split('.').length;
    return { level: Math.min(4, depth + 1), text: `${numbered[1]} ${numbered[2].trim()}` };
  }
  const colon = line.match(COLON_HEADING_RE);
  if (colon) {
    return { level: 2, text: colon[1].trim() };
  }
  return null;
}

function splitSections(body) {
  const normalized = body.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const stack = [];
  const sections = [];
  let buffer = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (!content) return;
    const headingPath = stack.length ? stack.map(item => item.text).join(' > ') : null;
    sections.push({ headingPath, content });
  };

  for (const line of lines) {
    const heading = detectHeading(line.trim());
    if (heading) {
      flush();
      while (stack.length && stack[stack.length - 1].level >= heading.level) {
        stack.pop();
      }
      stack.push(heading);
    } else {
      buffer.push(line);
    }
  }
  flush();

  return sections;
}

function splitLongText(text, maxChars, overlapChars) {
  if (text.length <= maxChars) return [text];

  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const units = [];

  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      units.push(para);
      continue;
    }
    const sentences = para.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
    for (const sentence of sentences) {
      if (sentence.length <= maxChars) {
        units.push(sentence);
      } else {
        let start = 0;
        while (start < sentence.length) {
          let end = Math.min(sentence.length, start + maxChars);
          if (end < sentence.length) {
            const lastSpace = sentence.lastIndexOf(' ', end);
            if (lastSpace > start + Math.floor(maxChars * 0.5)) {
              end = lastSpace;
            }
          }
          const slice = sentence.slice(start, end).trim();
          if (slice) units.push(slice);
          if (end >= sentence.length) break;
          start = Math.max(start + 1, end - overlapChars);
        }
      }
    }
  }

  const chunks = [];
  let current = '';

  for (const unit of units) {
    const candidate = current ? `${current}\n\n${unit}` : unit;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      if (overlapChars > 0 && current) {
        const tail = current.slice(-overlapChars).trim();
        const spaceIdx = tail.indexOf(' ');
        const overlap = spaceIdx > 0 && spaceIdx < tail.length - 1 ? tail.slice(spaceIdx + 1) : tail;
        const withOverlap = overlap ? `${overlap}\n${unit}` : unit;
        current = withOverlap.length <= maxChars ? withOverlap : unit;
      } else {
        current = unit;
      }
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

/**
 * Create parent chunks from sections, then split each parent into child chunks.
 * Returns array of { isParent, parentChunkId, headingPath, content, embeddingText, ... }
 */
function createParentChildChunks({
  title,
  sections,
  parentMaxChars,
  childMaxChars,
  childOverlapChars,
  minChars,
}) {
  const cleanTitle = String(title || '').trim();
  const parentChunks = [];
  const childChunks = [];

  // First pass: create parent chunks (one per section, or split large sections)
  for (const section of sections) {
    const sectionContent = section.content;
    const headingPath = section.headingPath;

    // Split section into parent-sized pieces
    const parentPieces = splitLongText(sectionContent, parentMaxChars, 0);

    for (const piece of parentPieces) {
      const parentId = randomUUID();
      const parentChunk = {
        id: parentId,
        isParent: true,
        parentChunkId: null,
        headingPath,
        content: piece.trim(),
        section: headingPath || 'General',
      };
      parentChunks.push(parentChunk);

      // Split parent into child chunks
      const childPieces = splitLongText(piece, childMaxChars, childOverlapChars);
      for (const childPiece of childPieces) {
        childChunks.push({
          id: randomUUID(),
          isParent: false,
          parentChunkId: parentId,
          headingPath,
          content: childPiece.trim(),
          section: headingPath || 'General',
        });
      }
    }
  }

  // Merge tiny adjacent chunks with same heading path (both parent and child)
  const mergeTiny = (chunks, type) => {
    const merged = [];
    for (const item of chunks) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.headingPath === item.headingPath &&
        prev.isParent === item.isParent &&
        (prev.content.length < minChars || item.content.length < minChars) &&
        prev.content.length + item.content.length + 2 <= (type === 'parent' ? parentMaxChars : childMaxChars)
      ) {
        prev.content = `${prev.content}\n\n${item.content}`;
      } else {
        merged.push({ ...item });
      }
    }
    return merged;
  };

  const mergedParents = mergeTiny(parentChunks, 'parent');
  const mergedChildren = mergeTiny(childChunks, 'child');

  // Build final output with embeddingText and metadata
  const allChunks = [...mergedParents, ...mergedChildren];

  return allChunks.map((chunk, chunkIndex) => {
    const section = chunk.headingPath || `Section ${chunkIndex + 1}`;
    const embeddingText = [
      cleanTitle ? `Policy: ${cleanTitle}` : null,
      chunk.headingPath ? `Section: ${chunk.headingPath}` : null,
      '',
      chunk.content,
    ]
      .filter(line => line !== null)
      .join('\n')
      .trim();

    const contentHash = createHash('sha256')
      .update(`${cleanTitle}\n${chunk.headingPath || ''}\n${chunk.content}`)
      .digest('hex');

    return {
      chunkIndex,
      isParent: chunk.isParent,
      parentChunkId: chunk.parentChunkId,
      section,
      headingPath: chunk.headingPath,
      content: chunk.content,
      embeddingText,
      contentHash,
      tokenEstimate: Math.max(1, Math.ceil(chunk.content.length / CHARS_PER_TOKEN)),
    };
  });
}

/**
 * Structure-aware recursive hierarchical chunker with contextual retrieval headers.
 * Supports parent-child chunking for improved retrieval.
 */
export function chunkPolicyDocument({
  title,
  body,
  maxChars = DEFAULT_MAX_CHARS,
  minChars = DEFAULT_MIN_CHARS,
  overlapChars = DEFAULT_OVERLAP_CHARS,
  parentChild = false,
  parentMaxTokens = DEFAULT_PARENT_MAX_TOKENS,
  childMaxTokens = DEFAULT_CHILD_MAX_TOKENS,
  childOverlapTokens = DEFAULT_CHILD_OVERLAP_TOKENS,
}) {
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  if (!cleanBody) return [];

  const sections = splitSections(cleanBody);

  if (!parentChild) {
    // Legacy flat chunking (backward compatible)
    const rawChunks = [];

    for (const section of sections) {
      const pieces = splitLongText(section.content, maxChars, overlapChars);
      for (const piece of pieces) {
        rawChunks.push({
          headingPath: section.headingPath,
          content: piece.trim(),
        });
      }
    }

    // Merge tiny trailing/adjacent chunks that share the same heading path
    const merged = [];
    for (const item of rawChunks) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.headingPath === item.headingPath &&
        (prev.content.length < minChars || item.content.length < minChars) &&
        prev.content.length + item.content.length + 2 <= maxChars
      ) {
        prev.content = `${prev.content}\n\n${item.content}`;
      } else {
        merged.push({ ...item });
      }
    }

    return merged.map((chunk, chunkIndex) => {
      const section = chunk.headingPath || `Section ${chunkIndex + 1}`;
      const embeddingText = [
        cleanTitle ? `Policy: ${cleanTitle}` : null,
        chunk.headingPath ? `Section: ${chunk.headingPath}` : null,
        '',
        chunk.content,
      ]
        .filter(line => line !== null)
        .join('\n')
        .trim();

      const contentHash = createHash('sha256')
        .update(`${cleanTitle}\n${chunk.headingPath || ''}\n${chunk.content}`)
        .digest('hex');

      return {
        chunkIndex,
        isParent: false,
        parentChunkId: null,
        section,
        headingPath: chunk.headingPath,
        content: chunk.content,
        embeddingText,
        contentHash,
        tokenEstimate: Math.max(1, Math.ceil(chunk.content.length / CHARS_PER_TOKEN)),
      };
    });
  }

  // Parent-child chunking
  const parentMaxChars = parentMaxTokens * CHARS_PER_TOKEN;
  const childMaxChars = childMaxTokens * CHARS_PER_TOKEN;
  const childOverlapChars = childOverlapTokens * CHARS_PER_TOKEN;

  return createParentChildChunks({
    title,
    sections,
    parentMaxChars,
    childMaxChars,
    childOverlapChars,
    minChars,
  });
}