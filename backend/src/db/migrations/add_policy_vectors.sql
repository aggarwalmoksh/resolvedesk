create schema if not exists extensions;
create extension if not exists vector with schema extensions;

do $$
declare installed_schema text;
begin
  select n.nspname into installed_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid=e.extnamespace where e.extname='vector';
  if installed_schema is distinct from 'extensions' then
    raise exception 'pgvector must be installed in schema extensions (current schema: %)', installed_schema;
  end if;
end $$;

grant usage on schema extensions to service_role;

create table public.policy_chunks (
  org_id uuid not null, policy_id uuid not null, version int not null,
  ordinal int not null, excerpt text not null, embedding extensions.vector(512), embedding_model text,
  primary key (org_id,policy_id,version,ordinal),
  foreign key (org_id,policy_id,version) references public.workspace_policy_versions on delete cascade
);
alter table public.policy_chunks enable row level security;
revoke all on public.policy_chunks from public,anon,authenticated;
grant select,update on public.policy_chunks to service_role;

create function public.split_policy(body text) returns table(ordinal int, excerpt text)
language sql immutable set search_path='' as $$
  select row_number() over(order by paragraph,offset_char)::int, substring(content from offset_char for 1200)
  from regexp_split_to_table(body,E'\n[[:blank:]]*\n') with ordinality p(content,paragraph)
  cross join lateral generate_series(1,greatest(1,length(content)-160),1040) offset_char
  where btrim(content)<>''
$$;
create function public.index_new_policy() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.policy_chunks(org_id,policy_id,version,ordinal,excerpt)
  select new.org_id,new.policy_id,new.version,s.* from public.split_policy(new.body) s;
  return new;
end $$;
revoke all on function public.index_new_policy() from public,anon,authenticated;
create trigger index_published_policy after insert on public.workspace_policy_versions
for each row when (new.status='published') execute function public.index_new_policy();

insert into public.policy_chunks(org_id,policy_id,version,ordinal,excerpt)
select v.org_id,v.policy_id,v.version,s.* from public.workspace_policy_versions v
join public.workspace_policy_heads h on (h.org_id,h.policy_id,h.published_version)=(v.org_id,v.policy_id,v.version)
cross join lateral public.split_policy(v.body) s;

create view public.active_policy_chunks with (security_invoker=true) as
select c.*,v.title,v.audience from public.policy_chunks c
join public.workspace_policy_heads h on (h.org_id,h.policy_id,h.published_version)=(c.org_id,c.policy_id,c.version)
join public.workspace_policy_versions v on (v.org_id,v.policy_id,v.version)=(c.org_id,c.policy_id,c.version);
revoke all on public.active_policy_chunks from public,anon,authenticated;
grant select on public.active_policy_chunks to service_role;

create function public.search_policy_chunks(p_org uuid,p_audience text,p_query text,p_embedding extensions.vector,p_model text)
returns table("policyId" uuid,title text,version int,section text,excerpt text)
language sql stable set search_path=pg_catalog,extensions as $$
  with eligible as (
    select c.*,to_tsvector('simple',c.title || ' ' || c.excerpt) as document
    from public.active_policy_chunks c where c.org_id=p_org and
    (p_audience='staff' or (p_audience='customer' and c.audience='customer'))
  ), terms as (
    select to_tsquery('simple',string_agg(quote_literal(t),' | ')) q
    from unnest(tsvector_to_array(to_tsvector('simple',left(p_query,1600)))) t
  ), scores as (
    select e.*,ts_rank(document,q) lexical,
      case when embedding_model=p_model then 1-(embedding <=> p_embedding) end semantic
    from eligible e cross join terms
  ), ranked as (
    select s.*,rank() over(order by lexical desc nulls last) lr,
      rank() over(order by semantic desc nulls last) sr from scores s
  )
  select policy_id,title,version,'Chunk '||ordinal,excerpt from ranked
  where lexical>0 or semantic>=0.30
  order by (case when lexical>0 then 1.0/(60+lr) else 0 end +
            case when semantic>=0.30 then 1.0/(60+sr) else 0 end) desc,
            semantic desc nulls last, policy_id,ordinal limit 8
$$;
revoke all on function public.search_policy_chunks(uuid,text,text,extensions.vector,text) from public,anon,authenticated;
grant execute on function public.search_policy_chunks(uuid,text,text,extensions.vector,text) to service_role;
