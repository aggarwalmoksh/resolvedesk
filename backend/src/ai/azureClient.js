export async function requestAzureJson({ messages, schemaName, schema }) {
  const {
    AZURE_OPENAI_BASE_URL: baseURL,
    AZURE_OPENAI_DEPLOYMENT: deployment = 'gpt-4.1-mini',
    AZURE_OPENAI_API_KEY: apiKey,
  } = process.env;

  if (!baseURL || !deployment || !apiKey) {
    throw new Error('Set the three Azure OpenAI variables in the backend environment.');
  }
  const endpoint = new URL(baseURL);
  if (endpoint.protocol !== 'https:' ||
      !/^[a-z0-9-]+\.(services\.ai|openai)\.azure\.com$/.test(endpoint.hostname) ||
      !/^\/openai\/v1\/?$/.test(endpoint.pathname)) {
    throw new Error('Use the Azure resource base URL ending in /openai/v1/.');
  }
  endpoint.pathname = '/openai/v1/chat/completions';

  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
    body: JSON.stringify({
      model: deployment,
      messages,
      response_format: {
        type: 'json_schema',
        json_schema: { name: schemaName, strict: true, schema },
      },
    }),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Azure returned HTTP ${response.status}.`), {
      status: response.status,
    });
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('Azure returned an invalid response.');
    }
    throw error;
  }
  const content = body?.choices?.[0]?.message?.content;
  if (!content) throw new Error('Azure returned no structured result.');
  try {
    return JSON.parse(content);
  } catch {
    throw new Error('Azure returned malformed structured JSON.');
  }
}
