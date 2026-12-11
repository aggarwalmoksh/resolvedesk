-- Ticket assist and the workspace assistant share the versioned parent/child RAG index.
-- Audience filtering happens before ranking so mixed staff/customer documents stay scoped.
create or replace function public.search_workspace_policies_hybrid_v2(
  p_org uuid,
  p_audience text,
  p_query text,
  p_query_embedding extensions.vector(384) default null,
  p_embedding_model text default null,
  p_limit integer default 12
)
returns table (
  policy_id uuid,
  title text,
  version integer,
  section text,
  section_index integer,
  parent_content text,
  child_excerpt text,
  similarity double precision,
  match_type text
)
language sql stable set search_path = '' as $$
  with latest_published as (
    select distinct on (v.policy_id) v.policy_id, v.version, v.title
    from public.workspace_policy_versions v
    where v.org_id = p_org and v.status = 'published'
      and p_audience in ('staff', 'customer')
    order by v.policy_id, v.version desc
  ), eligible_children as materialized (
    select c.*
    from public.workspace_policy_chunks c
    join latest_published lp on lp.policy_id = c.policy_id and lp.version = c.version
    where c.org_id = p_org and c.is_parent = false
      and (p_audience = 'staff' or (p_audience = 'customer' and c.audience = 'customer'))
  ), terms as (
    select pg_catalog.to_tsquery(
      'english', pg_catalog.string_agg(pg_catalog.quote_literal(word), ' | ')
    ) as q
    from pg_catalog.unnest(
      pg_catalog.tsvector_to_array(
        pg_catalog.to_tsvector('english', pg_catalog.left(coalesce(p_query, ''), 1800))
      )
    ) as word
  ), vector_ranked as (
    select c.id,
      (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding))::double precision as vector_score,
      row_number() over (
        order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
      ) as vector_rank
    from eligible_children c
    where p_query_embedding is not null and p_embedding_model is not null
      and c.embedding is not null and c.embedding_model = p_embedding_model
      and (1.0 - (c.embedding operator(extensions.<=>) p_query_embedding)) >= 0.20
    order by c.embedding operator(extensions.<=>) p_query_embedding asc, c.chunk_index asc
    limit 30
  ), lexical_ranked as (
    select c.id, pg_catalog.ts_rank_cd(c.fts, t.q)::double precision as lexical_score,
      row_number() over (
        order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
      ) as lexical_rank
    from eligible_children c cross join terms t
    where t.q is not null and c.fts @@ t.q
    order by pg_catalog.ts_rank_cd(c.fts, t.q) desc, c.chunk_index asc
    limit 30
  ), candidate_ids as (
    select id from vector_ranked union select id from lexical_ranked
  ), fused as (
    select c.id, c.policy_id, c.version, c.section, c.section_index,
      c.content as child_excerpt, c.parent_chunk_id,
      coalesce(0.65 / (60.0 + v.vector_rank), 0.0) +
        coalesce(0.35 / (60.0 + l.lexical_rank), 0.0) as rrf_score,
      v.vector_score,
      case when v.id is not null and l.id is not null then 'hybrid'
        when v.id is not null then 'vector' else 'keyword' end as match_type
    from candidate_ids ids
    join eligible_children c on c.id = ids.id
    left join vector_ranked v on v.id = c.id
    left join lexical_ranked l on l.id = c.id
  ), parent_dedup as (
    select distinct on (coalesce(f.parent_chunk_id, f.id))
      lp.policy_id, lp.title, lp.version, f.section, f.section_index,
      coalesce(p.content, f.child_excerpt) as parent_content,
      f.child_excerpt, f.rrf_score as similarity, f.match_type
    from fused f
    join latest_published lp on lp.policy_id = f.policy_id and lp.version = f.version
    left join public.workspace_policy_chunks p on p.id = f.parent_chunk_id and p.org_id = p_org
      and p.policy_id = f.policy_id and p.version = f.version
      and (p_audience = 'staff' or p.audience = 'customer')
    order by coalesce(f.parent_chunk_id, f.id), f.rrf_score desc
  )
  select policy_id, title, version, section, section_index, parent_content, child_excerpt, similarity, match_type
  from parent_dedup
  order by similarity desc, policy_id, section_index
  limit greatest(1, least(coalesce(p_limit, 12), 30));
$$;

revoke all on function public.search_workspace_policies_hybrid_v2(
  uuid, text, text, extensions.vector, text, integer
) from public, anon, authenticated;
grant execute on function public.search_workspace_policies_hybrid_v2(
  uuid, text, text, extensions.vector, text, integer
) to service_role;
