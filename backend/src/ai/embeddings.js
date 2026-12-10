import { createRequire } from 'node:module';

export const EMBEDDING_DIMENSION = 384;
export const DEFAULT_LOCAL_EMBEDDING_MODEL = 'Xenova/bge-small-en-v1.5';

// BGE model prefixes for asymmetric retrieval
export const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
export const BGE_DOC_PREFIX = 'Represent this passage for retrieval: ';

let localPipelinePromise = null;
let cachedLocalAvailability = null;

export function isLocalEmbeddingAvailable() {
  if (cachedLocalAvailability !== null) return cachedLocalAvailability;
  const candidateBases = [
    new URL('../../local-inference/package.json', import.meta.url),
    import.meta.url,
  ];
  for (const base of candidateBases) {
    try {
      const req = createRequire(base);
      req.resolve('@huggingface/transformers');
      cachedLocalAvailability = true;
      return true;
    } catch {
      // Try next resolution root.
    }
  }
  cachedLocalAvailability = false;
  return false;
}

function normalizeVector(values) {
  const vector = Array.from(values, Number);
  if (vector.length !== EMBEDDING_DIMENSION || vector.some(v => !Number.isFinite(v))) {
    throw new Error(`Expected ${EMBEDDING_DIMENSION}-dimensional finite embedding vector.`);
  }
  let normSq = 0;
  for (const v of vector) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (norm <= 0) {
    throw new Error('Embedding vector has zero magnitude.');
  }
  return vector.map(v => v / norm);
}

/**
 * Resolve active embedding provider and model identifier.
 */
export function getEmbeddingConfig(env = process.env) {
  const configuredProvider = env.EMBEDDING_PROVIDER?.trim().toLowerCase();
  const azureDeployment = env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT?.trim();

  if (configuredProvider === 'azure' || (!configuredProvider && azureDeployment)) {
    return {
      provider: 'azure',
      model: `azure:${azureDeployment || 'text-embedding-3-small'}`,
      deployment: azureDeployment || 'text-embedding-3-small',
      dimensions: EMBEDDING_DIMENSION,
    };
  }

  const localModel = env.LOCAL_EMBEDDING_MODEL?.trim() || DEFAULT_LOCAL_EMBEDDING_MODEL;
  return {
    provider: 'local',
    model: `local:${localModel}`,
    localModel,
    dimensions: EMBEDDING_DIMENSION,
  };
}

async function getLocalEmbedder(modelId) {
  if (!isLocalEmbeddingAvailable()) return null;
  if (!localPipelinePromise) {
    localPipelinePromise = (async () => {
      let pipeline;
      try {
        ({ pipeline } = await import('../../local-inference/pipeline.js'));
      } catch {
        ({ pipeline } = await import('@huggingface/transformers'));
      }
      return pipeline('feature-extraction', modelId, {
        dtype: 'q8',
        cache_dir: process.env.HF_MODEL_CACHE || '/tmp/resolvedesk-models',
      });
    })();
  }
  try {
    return await localPipelinePromise;
  } catch (error) {
    localPipelinePromise = null;
    throw error;
  }
}

async function embedWithAzure(texts, deployment) {
  const {
    AZURE_OPENAI_BASE_URL: baseURL,
    AZURE_OPENAI_API_KEY: apiKey,
  } = process.env;

  if (!baseURL || !apiKey) {
    throw new Error('Set AZURE_OPENAI_BASE_URL and AZURE_OPENAI_API_KEY for Azure embeddings.');
  }
  const endpoint = new URL(baseURL);
  if (endpoint.protocol !== 'https:' ||
      !/^[a-z0-9-]+\.(services\.ai|openai)\.azure\.com$/.test(endpoint.hostname) ||
      !/^\/openai\/v1\/?$/.test(endpoint.pathname)) {
    throw new Error('Use the Azure resource base URL ending in /openai/v1/.');
  }
  endpoint.pathname = '/openai/v1/embeddings';

  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
    body: JSON.stringify({
      model: deployment,
      input: texts,
      dimensions: EMBEDDING_DIMENSION,
    }),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Azure embeddings returned HTTP ${response.status}.`), {
      status: response.status,
    });
  }

  const body = await response.json();
  const rows = body?.data;
  if (!Array.isArray(rows) || rows.length !== texts.length) {
    throw new Error('Azure embeddings returned an invalid payload.');
  }
  return rows
    .slice()
    .sort((a, b) => a.index - b.index)
    .map(item => normalizeVector(item.embedding));
}

async function embedWithLocal(texts, modelId) {
  const extractor = await getLocalEmbedder(modelId);
  if (!extractor) return null;
  const vectors = [];
  for (const text of texts) {
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    vectors.push(normalizeVector(output.data));
  }
  return vectors;
}

/**
 * Apply BGE prefixes to texts based on type.
 * @param {string[]} texts - Input texts
 * @param {'query'|'document'} type - Whether texts are queries or documents
 * @returns {string[]} - Texts with appropriate prefixes
 */
export function applyBgePrefix(texts, type) {
  const prefix = type === 'query' ? BGE_QUERY_PREFIX : BGE_DOC_PREFIX;
  return texts.map(t => prefix + t);
}

/**
 * Generate normalized 384-dimensional embeddings for a batch of text inputs.
 * @param {string[]} texts - Texts to embed
 * @param {{type?: 'query'|'document', prefix?: boolean}} options - Embedding options
 *   - type: 'query' or 'document' - applies BGE prefixes if local BGE model
 *   - prefix: boolean - shorthand for type='query' when true, type='document' when false
 */
export async function embedBatch(texts, options = {}) {
  if (!Array.isArray(texts) || !texts.length) return [];
  const cleaned = texts.map(t => String(t ?? '').trim().slice(0, 8000));
  const config = getEmbeddingConfig();

  // Apply BGE prefixes for local BGE models
  let toEmbed = cleaned;
  const isLocalBge = config.provider === 'local' && config.localModel.includes('bge-');
  if (isLocalBge) {
    const type = options.type || (options.prefix === true ? 'query' : options.prefix === false ? 'document' : 'document');
    toEmbed = applyBgePrefix(cleaned, type);
  }

  if (config.provider === 'azure') {
    return embedWithAzure(toEmbed, config.deployment);
  }
  return embedWithLocal(toEmbed, config.localModel);
}

/**
 * Generate a single normalized 384-dimensional embedding vector for a query.
 * Automatically applies BGE query prefix for local BGE models.
 */
export async function embedQuery(text) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    throw new Error('Text is required for embedding.');
  }
  const vectors = await embedBatch([clean], { type: 'query' });
  return vectors?.[0] ?? null;
}

/**
 * Generate a single normalized 384-dimensional embedding vector for a document.
 * Automatically applies BGE document prefix for local BGE models.
 */
export async function embedDocument(text) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    throw new Error('Text is required for embedding.');
  }
  const vectors = await embedBatch([clean], { type: 'document' });
  return vectors?.[0] ?? null;
}

/**
 * Format a numeric vector as a pgvector literal string '[x,y,...]'.
 */
export function formatPgVector(vector) {
  const normalized = normalizeVector(vector);
  return `[${normalized.map(v => Number(v.toFixed(6))).join(',')}]`;
}