-- Parent identity is the existing chunk's complete versioned workspace key.
create table public.policy_children (
  org_id uuid not null, policy_id uuid not null, version integer not null, ordinal integer not null,
  child_no integer not null, excerpt text not null, embedding extensions.vector(384), embedding_model text,
  primary key(org_id,policy_id,version,ordinal,child_no),
  foreign key(org_id,policy_id,version,ordinal) references public.policy_chunks on delete cascade
);
alter table public.policy_children enable row level security;
revoke all on public.policy_children from public,anon,authenticated;
grant select,update on public.policy_children to service_role;

create function public.split_policy_child(body text) returns table(child_no integer, excerpt text)
language sql immutable set search_path='' as $$
  select pos, substring(body from pos for 512)
  from generate_series(1,greatest(1,length(body)-80),432) pos where length(body)>0
$$;

create function public.index_policy_children() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.policy_children(org_id,policy_id,version,ordinal,child_no,excerpt)
  select new.org_id,new.policy_id,new.version,new.ordinal,s.* from public.split_policy_child(new.excerpt) s;
  return new;
end $$;
revoke all on function public.index_policy_children() from public,anon,authenticated;
create trigger policy_children_after_insert after insert on public.policy_chunks
for each row execute function public.index_policy_children();
insert into public.policy_children(org_id,policy_id,version,ordinal,child_no,excerpt)
select p.org_id,p.policy_id,p.version,p.ordinal,s.* from public.active_policy_chunks p
cross join lateral public.split_policy_child(p.excerpt) s;

create view public.active_policy_children with (security_invoker=true) as
select c.*,p.title,p.audience,p.excerpt as parent_excerpt
from public.active_policy_chunks p join public.policy_children c using(org_id,policy_id,version,ordinal);
revoke all on public.active_policy_children from public,anon,authenticated;
grant select on public.active_policy_children to service_role;

create function public.search_policy_children(p_org uuid,p_audience text,p_query text,p_embedding extensions.vector,p_model text)
returns table("policyId" uuid,title text,version int,section text,excerpt text,child text)
language sql stable set search_path=pg_catalog,extensions as $$
  with eligible as materialized (
    select c.*, array_remove(regexp_split_to_array(lower(c.title || ' ' || c.excerpt),'[^[:alnum:]]+'),'') tokens
    from public.active_policy_children c where c.org_id=p_org and
      (p_audience='staff' or (p_audience='customer' and c.audience='customer'))
  ), terms as (
    select distinct term from regexp_split_to_table(lower(left(p_query,1600)),'[^[:alnum:]]+') term
    where term <> ''
  ), corpus as (
    select count(*) n,avg(cardinality(tokens)) avgdl from eligible
  ), hits as (
    select e.policy_id,e.version,e.ordinal,e.child_no,cardinality(e.tokens) dl,t.term,count(*) tf
    from eligible e cross join lateral unnest(e.tokens) token join terms t on t.term=token
    group by e.policy_id,e.version,e.ordinal,e.child_no,dl,t.term
  ), frequencies as (
    select h.*,count(*) over(partition by term) df from hits h
  ), lexical as (
    select policy_id,version,ordinal,child_no,
      sum(ln(1+(n-df+0.5)/(df+0.5))*tf*2.2/(tf+1.2*(0.25+0.75*dl/nullif(avgdl,0)))) score
    from frequencies cross join corpus group by policy_id,version,ordinal,child_no
  ), scores as (
    select e.*,l.score,case when e.embedding_model=p_model then 1-(e.embedding <=> p_embedding) end cosine
    from eligible e left join lexical l using(policy_id,version,ordinal,child_no)
  ), ranked as (
    select s.*,rank() over(order by score desc nulls last) lr,rank() over(order by cosine desc nulls last) sr
    from scores s
  )
  select policy_id,title,version,'Chunk '||ordinal,parent_excerpt,excerpt from ranked
  where score>0 or cosine>=0.30
  order by (case when score>0 then 1.0/(60+lr) else 0 end +
            case when cosine>=0.30 then 1.0/(60+sr) else 0 end) desc,
           cosine desc nulls last,policy_id,ordinal,child_no limit 8
$$;
revoke all on function public.search_policy_children(uuid,text,text,extensions.vector,text) from public,anon,authenticated;
grant execute on function public.search_policy_children(uuid,text,text,extensions.vector,text) to service_role;
