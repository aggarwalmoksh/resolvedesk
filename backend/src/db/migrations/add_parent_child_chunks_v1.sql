-- Parent-child chunking, BM25 index, and cosine similarity search for workspace policies

-- Add parent-child columns to workspace_policy_chunks
alter table public.workspace_policy_chunks
  add column if not exists parent_chunk_id uuid,
  add column if not exists is_parent boolean not null default false;

-- Index for parent lookups
create index if not exists idx_policy_chunks_parent
  on public.workspace_policy_chunks (parent_chunk_id)
  where parent_chunk_id is not null;

-- Index for child chunks (non-parent)
create index if not exists idx_policy_chunks_child
  on public.workspace_policy_chunks (org_id, policy_id, version, chunk_index)
  where is_parent = false;

-- BM25 (FTS) index for keyword search
create index if not exists idx_policy_chunks_fts_child
  on public.workspace_policy_chunks using gin (fts)
  where is_parent = false;

-- Cosine similarity search: child chunks only, returns parent content
create or replace function public.search_workspace_policies_cosine(
  p_org uuid,
  p_audience text,
  p_query_embedding extensions.vector(384),
  p_embedding_model text,
  p_limit integer default 5
)
returns table (
  policy_id uuid,
  title text,
  version integer,
  section text,
  parent_content text,
  child_excerpt text,
  similarity double precision
)
language sql stable set search_path = '' as $$
  with latest_published as (
    select distinct on (v.policy_id) v.policy_id, v.version, v.title
    from public.workspace_policy_versions v
    where v.org_id = p_org
      and v.status = 'published'
      and p_audience in ('staff', 'customer')
      and (p_audience = 'staff' or v.audience = 'customer')
    order by v.policy_id, v.version desc
  ),
  child_matches as (
    select
      c.id,
      c.policy_id,
      c.version,
      c.section,
      c.content as child_excerpt,
      c.parent_chunk_id,
      (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding))::double precision as similarity
    from public.workspace_policy_chunks c
    join latest_published lp
      on c.policy_id = lp.policy_id
     and c.version = lp.version
    where c.org_id = p_org
      and c.embedding_model = p_embedding_model
      and c.is_parent = false
      and c.embedding is not null
    order by c.embedding operator(extensions.<=>) p_query_embedding
    limit 50
  ),
  parent_dedup as (
    select distinct on (coalesce(cm.parent_chunk_id, cm.id))
      lp.policy_id,
      lp.title,
      lp.version,
      cm.section,
      coalesce(p.content, cm.child_excerpt) as parent_content,
      cm.child_excerpt,
      cm.similarity
    from child_matches cm
    left join public.workspace_policy_chunks p on p.id = cm.parent_chunk_id
    join latest_published lp on lp.policy_id = cm.policy_id and lp.version = cm.version
    order by coalesce(cm.parent_chunk_id, cm.id), cm.similarity desc
  )
  select policy_id, title, version, section, parent_content, child_excerpt, similarity
  from parent_dedup
  order by similarity desc
  limit greatest(1, least(coalesce(p_limit, 5), 12));
$$;

revoke all on function public.search_workspace_policies_cosine(
  uuid, text, extensions.vector(384), text, integer
) from public, anon, authenticated;
grant execute on function public.search_workspace_policies_cosine(
  uuid, text, extensions.vector(384), text, integer
) to service_role;

-- Hybrid search: cosine + BM25 with RRF fusion
create or replace function public.search_workspace_policies_hybrid(
  p_org uuid,
  p_audience text,
  p_query text,
  p_query_embedding extensions.vector(384) default null,
  p_embedding_model text default null,
  p_limit integer default 5
)
returns table (
  policy_id uuid,
  title text,
  version integer,
  section text,
  parent_content text,
  child_excerpt text,
  similarity double precision,
  match_type text
)
language sql stable set search_path = '' as $$
  with latest_published as (
    select distinct on (v.policy_id) v.policy_id, v.version, v.title
    from public.workspace_policy_versions v
    where v.org_id = p_org
      and v.status = 'published'
      and p_audience in ('staff', 'customer')
      and (p_audience = 'staff' or v.audience = 'customer')
    order by v.policy_id, v.version desc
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
      c.policy_id,
      c.version,
      c.section,
      c.content as child_excerpt,
      c.parent_chunk_id,
      (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding))::double precision as vec_score,
      row_number() over (
        order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
      ) as vec_rank
    from public.workspace_policy_chunks c
    join latest_published lp
      on c.policy_id = lp.policy_id
     and c.version = lp.version
    where p_query_embedding is not null
      and p_embedding_model is not null
      and c.org_id = p_org
      and c.embedding_model = p_embedding_model
      and c.is_parent = false
      and c.embedding is not null
      and (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding)) >= 0.20
    order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
    limit 20
  ),
  fts_ranked as (
    select
      c.id,
      c.policy_id,
      c.version,
      c.section,
      c.content as child_excerpt,
      c.parent_chunk_id,
      pg_catalog.ts_rank_cd(c.fts, t.q)::double precision as fts_score,
      row_number() over (
        order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
      ) as fts_rank
    from public.workspace_policy_chunks c
    join latest_published lp
      on c.policy_id = lp.policy_id
     and c.version = lp.version
    cross join terms t
    where t.q is not null
      and c.org_id = p_org
      and c.is_parent = false
      and c.fts @@ t.q
    order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
    limit 20
  ),
  fused as (
    select
      c.id,
      c.policy_id,
      c.version,
      c.section,
      c.child_excerpt,
      c.parent_chunk_id,
      coalesce(0.65 / (60.0 + v.vec_rank), 0.0) + coalesce(0.35 / (60.0 + f.fts_rank), 0.0) as rrf_score,
      v.vec_score,
      f.fts_score,
      case
        when v.id is not null and f.id is not null then 'hybrid'
        when v.id is not null then 'vector'
        else 'keyword'
      end as match_type
    from (
      select * from vec_ranked
      union
      select * from fts_ranked
    ) c
    left join vec_ranked v on v.id = c.id
    left join fts_ranked f on f.id = c.id
  ),
  parent_dedup as (
    select distinct on (coalesce(f.parent_chunk_id, f.id))
      lp.policy_id,
      lp.title,
      lp.version,
      f.section,
      coalesce(p.content, f.child_excerpt) as parent_content,
      f.child_excerpt,
      f.rrf_score as similarity,
      f.match_type
    from fused f
    left join public.workspace_policy_chunks p on p.id = f.parent_chunk_id
    join latest_published lp on lp.policy_id = f.policy_id and lp.version = f.version
    order by coalesce(f.parent_chunk_id, f.id), f.rrf_score desc
  )
  select policy_id, title, version, section, parent_content, child_excerpt, similarity, match_type
  from parent_dedup
  order by similarity desc
  limit greatest(1, least(coalesce(p_limit, 5), 12));
$$;

revoke all on function public.search_workspace_policies_hybrid(
  uuid, text, text, extensions.vector(384), text, integer
) from public, anon, authenticated;
grant execute on function public.search_workspace_policies_hybrid(
  uuid, text, text, extensions.vector(384), text, integer
) to service_role;