create extension if not exists vector with schema extensions;

-- Vector chunk storage for enterprise hybrid RAG (dense pgvector + lexical FTS)
create table if not exists public.workspace_policy_chunks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  policy_id uuid not null,
  version integer not null check (version > 0),
  chunk_index integer not null check (chunk_index >= 0),
  audience text not null check (audience in ('customer', 'staff')),
  status text not null check (status in ('draft', 'published')),
  title text not null check (length(title) between 1 and 160),
  section text not null,
  heading_path text,
  content text not null check (length(content) >= 1),
  embedding_text text not null,
  content_hash text not null,
  token_estimate integer not null default 0,
  embedding_model text not null,
  embedding extensions.vector(384),
  fts tsvector generated always as (
    pg_catalog.to_tsvector('english', coalesce(title, '') || ' ' || coalesce(heading_path, '') || ' ' || content)
  ) stored,
  created_at timestamptz not null default now(),
  unique (org_id, policy_id, version, chunk_index),
  foreign key (org_id, policy_id, version)
    references public.workspace_policy_versions (org_id, policy_id, version) on delete cascade
);

create index if not exists idx_policy_chunks_org_policy
  on public.workspace_policy_chunks (org_id, policy_id, version desc, chunk_index);
create index if not exists idx_policy_chunks_fts
  on public.workspace_policy_chunks using gin (fts);
create index if not exists idx_policy_chunks_embedding
  on public.workspace_policy_chunks using hnsw (embedding extensions.vector_cosine_ops);

alter table public.workspace_policy_chunks enable row level security;
revoke all on public.workspace_policy_chunks from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_policy_chunks to service_role;

create or replace function public.hybrid_search_workspace_policies(
  p_org uuid,
  p_audience text,
  p_query text,
  p_query_embedding extensions.vector(384) default null,
  p_embedding_model text default null,
  p_limit integer default 5
)
returns table (
  "policyId" uuid,
  title text,
  version integer,
  section text,
  excerpt text,
  score double precision,
  "vectorScore" double precision,
  "keywordScore" double precision,
  "matchType" text
)
language sql stable set search_path = '' as $$
  with latest_published as (
    select distinct on (v.policy_id) v.policy_id, v.version
    from public.workspace_policy_versions v
    where v.org_id = p_org
      and v.status = 'published'
      and p_audience in ('staff', 'customer')
      and (p_audience = 'staff' or v.audience = 'customer')
    order by v.policy_id, v.version desc
  ),
  eligible_chunks as (
    select c.*
    from public.workspace_policy_chunks c
    join latest_published lp
      on c.org_id = p_org
     and c.policy_id = lp.policy_id
     and c.version = lp.version
  ),
  terms as (
    select pg_catalog.to_tsquery(
      'english',
      pg_catalog.string_agg(pg_catalog.quote_literal(word), ' | ')
    ) as q
    from pg_catalog.unnest(
      pg_catalog.tsvector_to_array(
        pg_catalog.to_tsvector('english', pg_catalog.left(coalesce(p_query, ''), 1000))
      )
    ) as word
  ),
  vec_ranked as (
    select
      c.id,
      (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding))::double precision as vec_score,
      row_number() over (
        order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
      ) as vec_rank
    from eligible_chunks c
    where p_query_embedding is not null
      and p_embedding_model is not null
      and c.embedding is not null
      and c.embedding_model = p_embedding_model
      and (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding)) >= 0.20
    order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
    limit 20
  ),
  fts_ranked as (
    select
      c.id,
      pg_catalog.ts_rank_cd(c.fts, t.q)::double precision as fts_score,
      row_number() over (
        order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
      ) as fts_rank
    from eligible_chunks c
    cross join terms t
    where t.q is not null
      and c.fts @@ t.q
    order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
    limit 20
  )
  select
    c.policy_id as "policyId",
    c.title,
    c.version,
    c.section,
    c.content as excerpt,
    (
      coalesce(0.65 / (60.0 + v.vec_rank), 0.0) +
      coalesce(0.35 / (60.0 + f.fts_rank), 0.0)
    )::double precision as score,
    coalesce(v.vec_score, 0.0)::double precision as "vectorScore",
    coalesce(f.fts_score, 0.0)::double precision as "keywordScore",
    case
      when v.id is not null and f.id is not null then 'hybrid'
      when v.id is not null then 'semantic'
      else 'keyword'
    end as "matchType"
  from eligible_chunks c
  left join vec_ranked v on v.id = c.id
  left join fts_ranked f on f.id = c.id
  where v.id is not null or f.id is not null
  order by score desc, coalesce(v.vec_score, 0.0) desc, c.policy_id, c.chunk_index
  limit greatest(1, least(coalesce(p_limit, 5), 12));
$$;

revoke all on function public.hybrid_search_workspace_policies(
  uuid, text, text, extensions.vector, text, integer
) from public, anon, authenticated;
grant execute on function public.hybrid_search_workspace_policies(
  uuid, text, text, extensions.vector, text, integer
) to service_role;
