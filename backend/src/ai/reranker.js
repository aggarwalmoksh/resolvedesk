import { createRequire } from 'node:module';

// Cross-encoder model for reranking
// Note: ms-marco-MiniLM-L6-v2 requires HF auth; use bge-reranker-base as alternative
export const RERANKER_MODEL = 'Xenova/bge-reranker-base';
export const RERANKER_BATCH_SIZE = 8;

let rerankerPromise = null;
let rerankerAvailable = true;

function isLocalRerankerInstalled() {
  const candidateBases = [
    new URL('../../local-inference/package.json', import.meta.url),
    import.meta.url,
  ];
  for (const base of candidateBases) {
    try {
      createRequire(base).resolve('@huggingface/transformers');
      return true;
    } catch {
      // Try next resolution root.
    }
  }
  return false;
}

/**
 * Get or initialize the cross-encoder reranker pipeline.
 * Uses singleton pattern to load model once.
 */
async function getReranker() {
  if (!rerankerAvailable) return null;
  if (!isLocalRerankerInstalled()) {
    rerankerAvailable = false;
    return null;
  }
  if (!rerankerPromise) {
    rerankerPromise = (async () => {
      try {
        let pipeline;
        try {
          ({ pipeline } = await import('../../local-inference/pipeline.js'));
        } catch {
          ({ pipeline } = await import('@huggingface/transformers'));
        }
        return await pipeline('text-classification', RERANKER_MODEL, {
          dtype: 'q8',
          cache_dir: process.env.HF_MODEL_CACHE || '/tmp/resolvedesk-models',
        });
      } catch (error) {
        console.warn(`Reranker model ${RERANKER_MODEL} unavailable:`, error.message);
        rerankerAvailable = false;
        return null;
      }
    })();
  }
  try {
    return await rerankerPromise;
  } catch {
    rerankerPromise = null;
    rerankerAvailable = false;
    return null;
  }
}

function candidateText(candidate) {
  const body = candidate.child_excerpt || candidate.content || candidate.parent_content || candidate.excerpt || '';
  return [candidate.title, candidate.section, body].filter(Boolean).join(' — ').slice(0, 1500);
}

/**
 * Rerank candidate chunks against a query using cross-encoder.
 * Gracefully falls back to original order if model unavailable.
 * @param {string} query - The search query
 * @param {Array} candidates - Array of candidate chunks to rerank
 * @param {number} topK - Number of top results to return
 * @returns {Array} - Top-K candidates with rerankScore, sorted by score descending
 */
export async function rerankCandidates(query, candidates, topK = 5) {
  if (!candidates || !candidates.length) return [];
  if (candidates.length <= topK) return candidates;

  const reranker = await getReranker();

  // If reranker unavailable, return original order (already scored by hybrid search)
  if (!reranker) {
    console.debug('Reranker unavailable, using hybrid search scores');
    return candidates.slice(0, topK);
  }

  const scored = [];
  try {
    for (const candidate of candidates) {
      const text = candidateText(candidate);
      let score;
      if (reranker.tokenizer && reranker.model) {
        const inputs = reranker.tokenizer(query, { text_pair: text, truncation: true, max_length: 512 });
        const { logits } = await reranker.model(inputs);
        score = logits.data[0];
      } else {
        const [out] = await reranker(`${query} [SEP] ${text}`);
        score = out?.score ?? candidate.similarity ?? 0;
      }
      if (!Number.isFinite(score)) throw new Error('Invalid cross-encoder score.');
      scored.push({ ...candidate, rerankScore: score });
    }
  } catch (error) {
    console.warn('Reranking failed, using hybrid scores:', error.message);
    return candidates.slice(0, topK);
  }

  scored.sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0));
  return scored.slice(0, topK);
}

/**
 * Rerank and return only the top-K scores (for logging/debugging).
 */
export async function rerankAndScore(query, candidates, topK = 5) {
  const reranked = await rerankCandidates(query, candidates, topK);
  return reranked.map(c => ({
    content: candidateText(c).slice(0, 100) + '...',
    rerankScore: c.rerankScore,
    originalIndex: c.chunkIndex,
  }));
}