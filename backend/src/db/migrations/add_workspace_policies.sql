create table public.workspace_policy_versions (
  org_id uuid not null references public.organizations(id) on delete cascade,
  policy_id uuid not null,
  version integer not null check (version > 0),
  title text not null check (length(title) between 1 and 160),
  body text not null check (length(body) between 1 and 16000),
  audience text not null check (audience in ('customer','staff')),
  status text not null check (status in ('draft','published')),
  primary key (org_id,policy_id,version)
);
alter table public.workspace_policy_versions enable row level security;
revoke all on public.workspace_policy_versions from public, anon, authenticated;
grant select,insert on public.workspace_policy_versions to service_role;

create function public.search_workspace_policies(p_org uuid, p_audience text, p_query text)
returns table ("policyId" uuid, title text, version integer, section text, excerpt text)
language sql stable set search_path = '' as $$
  with published as (
    select distinct on (v.policy_id) v.* from public.workspace_policy_versions v
    where v.org_id=p_org and v.status='published'
    order by v.policy_id,v.version desc
  ), terms as (
    select to_tsquery('english', string_agg(quote_literal(word),' | ')) q
    from unnest(tsvector_to_array(to_tsvector('english',left(p_query,1000)))) word
  ), sections as (
    select p.*, s.content, s.n, to_tsvector('english',p.title || ' ' || s.content) document
    from published p cross join lateral regexp_split_to_table(p.body,E'\n[[:blank:]]*\n') with ordinality s(content,n)
    where p_audience in ('staff','customer') and (p_audience='staff' or p.audience='customer')
  )
  select s.policy_id,s.title,s.version,'Section ' || s.n,s.content
  from sections s cross join terms where s.document @@ terms.q
  order by ts_rank(s.document,terms.q) desc,s.policy_id,s.n limit 4
$$;
revoke all on function public.search_workspace_policies(uuid,text,text) from public,anon,authenticated;
grant execute on function public.search_workspace_policies(uuid,text,text) to service_role;
