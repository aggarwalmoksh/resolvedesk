# ResolveDesk AI feature interfaces

All three feature branches can use these interfaces with fixtures before connecting to each other. The existing Telegram intake, Azure triage, and manual ticket workflow continue to run independently.

## Shared backend foundation

- Use `isAiFeatureEnabled('ticketAssist', orgId)` for the ticket workflow and `isAiFeatureEnabled('chatbot', req.org.id)` for workspace chat. The backend derives the organization from a persisted ticket job or authenticated membership. Feature flags supplement the existing permissions.
- Set `AI_TICKET_ASSIST_ENABLED` or `AI_CHATBOT_ENABLED` to `true` and list the demo organization ID in `AI_ENABLED_WORKSPACE_IDS`. An empty list enables neither feature. `AI_TRIAGE_ENABLED` continues to control existing triage independently.
- Use `requestAzureJson({ messages, schemaName, schema })` for a structured model response. Validate the returned object against the feature's rules before acting on it. An Azure error leaves the ticket available for staff review. SQL-based chat queries can still run when Azure is unavailable.

## Policy search · Rishu

Implement a server-side `searchPublishedPolicies({ orgId, audience, query })`. The caller passes an authorized `orgId` and selects `audience` as `customer` or `staff` on the server. Apply organization, publication, and visibility filters in the database before ranking excerpts. Return an empty list if nothing matches. Each result has the same citation fields:

```js
{
  policyId: 'refund-policy-id',
  title: 'Refund policy',
  version: 2,
  section: 'Duplicate charges',
  excerpt: 'A verified duplicate charge is eligible for review.'
}
```

## Ticket draft and handoff · Harshita

For the first release, the model proposes `reply`, `ask_for_details`, or `human_review`. A proposal holds the draft, and a review also holds a summary, verified facts, missing facts, cited policy sections, and a recommendation of `approve`, `decline`, or `need_more_evidence`. Keep the recommendation and staff-only policies out of customer replies. The backend routes refund requests to human review, verifies reviewer permissions and ticket organization, and records one decision. The actual payout is manual.

## Workspace chatbot · Palak

For policy questions, use staff-visible published excerpts and return `{ kind: 'policy', answer, citations }`. If a policy is missing or contradictory, say so. For counts, run a predefined SQL query with server-authorized organization and ticket visibility and return `{ kind: 'count', count, category, from, to }`. Compute the time bounds on the server and use an exclusive end. The model can interpret the question, while SQL computes the count.

Before exposing Policies, apply the migrations and check GET /ready/policies on the target backend. HTTP 200 confirms the application's Supabase connection can read policy publication metadata and call search. A 503 leaves the feature unavailable for rollout. Use /ready for the existing service health check.

## Ticket policy RAG

Ticket replies and the workspace assistant use the versioned parent/child policy index. The ticket path rewrites the full ticket context, embeds the rewritten query when a provider is available, retrieves audience-scoped children with BM25 and cosine similarity, fuses ranks with RRF, reranks candidates, and passes parent passages to the decision prompt. A validated citation is required for policy answers and clarification questions. Search still falls back to scoped lexical retrieval when a model or vector provider is unavailable.

1. Verify pgvector is available in the `extensions` schema, then run `npm run db:deploy` from the backend directory. This applies the parent/child index and the ticket RAG search RPC, including section-level audience filtering.
2. Add the workspace to `AI_ENABLED_WORKSPACE_IDS` and enable ticket assist for that workspace. Hybrid retrieval is active for these allowlisted workspaces; `AI_POLICY_HYBRID_ENABLED` is not required.
3. For cosine retrieval, use the same 384-dimensional embedding model for indexing and queries. The default local BGE provider requires the `local-inference` image target and its model dependencies. Azure requires `EMBEDDING_PROVIDER=azure`, an `AZURE_OPENAI_EMBEDDING_DEPLOYMENT`, and the Azure resource credentials.
4. After changing embedding providers or models, run `node scripts/reindex-policies.mjs <workspace-id>` from the backend directory. Reindexing rebuilds only the latest published revision of each policy. BM25 retrieval remains available when embeddings are unavailable.

### Local retrieval models

Build the local inference image from the repository root with
`docker build --target local-inference -f backend/Dockerfile -t resolvedesk-backend:local-inference .`.
This image selects the local provider. For development outside Docker, run
`npm ci --prefix backend/local-inference` and set `AI_POLICY_MODEL_PROVIDER=local`.
Use a backend sized for local CPU inference and apply
`npm run db:deploy -- --policy-vectors`. The default provider remains Azure. Hybrid retrieval and
background indexing retain the existing workspace allowlists. The local provider downloads
quantized Hugging Face models on first use. Set `HF_MODEL_CACHE` to a writable cache directory
to reuse the weights across restarts. Size the deployment for both models under concurrent load.

Published policy paragraphs have overlapping parent passages (up to 1,200 characters).
Children are 512 characters with 80 characters of overlap. BGE-small-en-v1.5 embeds the children
into a separate 384-dimensional pgvector column. The search RPC ranks active, audience-visible
children by cosine and BM25, combines positions with reciprocal rank fusion, and returns up to
eight children. The BGE cross-encoder scores query–child pairs before selecting up to four
distinct parent passages for context and citations. On model failure, retrieval can continue
with lexical matches or the fused order. Azure still handles the English query rewrite and answer
generation. Existing 512-dimensional Azure vectors remain in their original table.
