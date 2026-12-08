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
