import { pipeline } from '@huggingface/transformers';

// Cross-encoder model for reranking
// Note: ms-marco-MiniLM-L6-v2 requires HF auth; use bge-reranker-base as alternative
export const RERANKER_MODEL = 'Xenova/bge-reranker-base';
export const RERANKER_BATCH_SIZE = 8;

let rerankerPromise = null;
let rerankerAvailable = true;

/**
 * Get or initialize the cross-encoder reranker pipeline.
 * Uses singleton pattern to load model once.
 */
async function getReranker() {
  if (!rerankerAvailable) return null;
  if (!rerankerPromise) {
    rerankerPromise = (async () => {
      try {
        const { pipeline } = await import('@huggingface/transformers');
        return await pipeline('text-classification', RERANKER_MODEL, { dtype: 'q8' });
      } catch (error) {
        console.warn(`Reranker model ${RERANKER_MODEL} unavailable:`, error.message);
        rerankerAvailable = false;
        return null;
      }
    })();
  }
  try {
    return await rerankerPromise;
  } catch (error) {
    rerankerPromise = null;
    rerankerAvailable = false;
    return null;
  }
}

/**
 * Rerank candidate chunks against a query using cross-encoder.
 * Gracefully falls back to original order if model unavailable.
 * @param {string} query - The search query
 * @param {Array} candidates - Array of { content, similarity?, ... } objects to rerank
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

  // Prepare query-document pairs for cross-encoder
  // Format: "query [SEP] document"
  const pairs = candidates.map(c => `${query} [SEP] ${c.content}`);

  // Process in batches to avoid OOM
  const scores = [];
  try {
    for (let i = 0; i < pairs.length; i += RERANKER_BATCH_SIZE) {
      const batch = pairs.slice(i, i + RERANKER_BATCH_SIZE);
      const batchScores = await reranker(batch);
      scores.push(...batchScores);
    }
  } catch (error) {
    console.warn('Reranking failed, using hybrid scores:', error.message);
    return candidates.slice(0, topK);
  }

  // Attach scores and sort
  const scored = candidates.map((c, idx) => ({
    ...c,
    rerankScore: scores[idx]?.score ?? c.similarity ?? 0,
  }));

  scored.sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0));

  return scored.slice(0, topK);
}

/**
 * Rerank and return only the top-K scores (for logging/debugging).
 */
export async function rerankAndScore(query, candidates, topK = 5) {
  const reranked = await rerankCandidates(query, candidates, topK);
  return reranked.map(c => ({
    content: c.content.slice(0, 100) + '...',
    rerankScore: c.rerankScore,
    originalIndex: c.chunkIndex,
  }));
}