// Loaded only for installations that select local policy inference.
export const embeddingModelId = 'Xenova/bge-small-en-v1.5';
const rerankerId = 'Xenova/bge-reranker-base';
let extractorPromise;
let classifierPromise;

async function loadPipeline(task, model) {
  const { pipeline } = await import('../../local-inference/pipeline.js');
  return pipeline(task, model, { dtype: 'q8', cache_dir: process.env.HF_MODEL_CACHE || '/tmp/resolvedesk-models' });
}

export async function embedLocal(texts, isQuery = false) {
  extractorPromise ??= loadPipeline('feature-extraction', embeddingModelId)
    .catch(error => { extractorPromise = undefined; throw error; });
  const extractor = await extractorPromise;
  const vectors = [];
  for (const text of texts) {
    const input = isQuery ? 'Represent this sentence for searching relevant passages: ' + text : text;
    const output = await extractor(input, { pooling: 'cls', normalize: true });
    const vector = Array.from(output.data);
    if (vector.length !== 384 || !vector.every(Number.isFinite) || !vector.some(Boolean)) throw new Error('Invalid local embedding.');
    vectors.push(vector);
  }
  return vectors;
}

export async function rankChildren(query, candidates) {
  classifierPromise ??= loadPipeline('text-classification', rerankerId)
    .catch(error => { classifierPromise = undefined; throw error; });
  const classifier = await classifierPromise;
  const scored = [];
  for (const candidate of candidates) {
    const inputs = classifier.tokenizer(query, { text_pair: candidate.child, truncation: true, max_length: 512 });
    const { logits } = await classifier.model(inputs);
    const score = logits.data[0];
    if (!Number.isFinite(score)) throw new Error('Invalid cross-encoder score.');
    scored.push({ candidate, score });
  }
  return scored.sort((a, b) => b.score - a.score).map(item => item.candidate);
}

export function topParents(candidates, limit = 4) {
  const parents = new Map();
  for (const {child, ...parent} of candidates) {
    const key = JSON.stringify([parent.policyId, parent.version, parent.section]);
    if (!parents.has(key)) parents.set(key, parent);
    if (parents.size === limit) break;
  }
  return [...parents.values()];
}
