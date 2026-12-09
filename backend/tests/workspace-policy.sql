-- Run against a disposable database; every fixture is rolled back.
begin;
create role anon;
create role authenticated;
create role service_role;
create table organizations(id uuid primary key);
\ir ../src/db/migrations/add_workspace_policies.sql
\ir ../src/db/migrations/add_policy_publication_readback.sql
\ir ../src/db/migrations/add_policy_vectors.sql
\ir ../src/db/migrations/add_policy_children.sql
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); result text;
begin
insert into organizations values(a),(b);
insert into workspace_policy_versions values
(a,p,1,'Refund cap','Refund limit is INR 500','customer','published'),
(b,p,1,'Refund cap','Refund limit is INR 2000','customer','published'),
(a,p,2,'Refund cap','Draft limit','customer','draft');
if not exists(select from workspace_policy_heads where org_id=a and policy_id=p and version=2 and published_version=1 and published_audience='customer') then raise exception 'Draft hid active publication'; end if;
select excerpt into strict result from search_workspace_policies(a,'customer','refund cap');
if result <> 'Refund limit is INR 500' then raise exception 'Tenant or draft leak'; end if;
select excerpt into strict result from search_workspace_policies(b,'staff','refund cap');
if result <> 'Refund limit is INR 2000' then raise exception 'Wrong workspace'; end if;
insert into workspace_policy_versions values(a,p,3,'Refund cap','Internal rule','staff','published');
if not exists(select from workspace_policy_heads where org_id=a and policy_id=p and published_version=3 and published_audience='staff') then raise exception 'Audience readback stale'; end if;
if exists(select from search_workspace_policies(a,'customer','refund cap')) then raise exception 'Private or superseded policy leak'; end if;
if exists(select from search_workspace_policies(gen_random_uuid(),'staff','refund cap')) then raise exception 'Empty workspace leak'; end if;
if exists(select from search_policy_chunks(a,'customer','refund',null,'test')) then raise exception 'Hybrid audience leak'; end if;
if (select count(*) from search_policy_chunks(a,'staff','refund',null,'test'))<>1 then raise exception 'Hybrid lexical retrieval'; end if;
update policy_chunks set embedding=array_fill(1::real,array[512])::extensions.vector,embedding_model='test';
if not exists(select from search_policy_chunks(b,'customer','unrelated',array_fill(1::real,array[512])::extensions.vector,'test') where excerpt='Refund limit is INR 2000') then raise exception 'Missing semantic hit'; end if;
if exists(select from search_policy_chunks(b,'customer','unrelated',array_fill(1::real,array[512])::extensions.vector,'another')) then raise exception 'Mixed embedding models'; end if;
if exists(select from search_policy_chunks(a,'customer','refund',array_fill(1::real,array[512])::extensions.vector,'test')) then raise exception 'Hybrid tenant or historical leak'; end if;
if (select string_agg(case when ordinal=1 then excerpt else substring(excerpt from 161) end,'' order by ordinal) from split_policy(repeat('ab',1400))) <> repeat('ab',1400) then raise exception 'Chunk coverage'; end if;
if exists(select from search_policy_children(a,'customer','refund',null,null)) then raise exception 'Child publication leak'; end if;
if not exists(select from search_policy_children(b,'customer','refund',null,null) where excerpt='Refund limit is INR 2000') then raise exception 'BM25 parent missing'; end if;
update policy_children set embedding=array_fill(1::real,array[384])::extensions.vector,embedding_model='bge';
if not exists(select from search_policy_children(b,'customer','unrelated',array_fill(1::real,array[384])::extensions.vector,'bge')) then raise exception 'Child cosine missing'; end if;
if exists(select from search_policy_children(a,'customer','unrelated',array_fill(1::real,array[384])::extensions.vector,'bge')) then raise exception 'Child tenant leak'; end if;
if (select string_agg(case when child_no=1 then excerpt else substring(excerpt from 81) end,'' order by child_no) from split_policy_child(repeat('ab',600))) <> repeat('ab',600) then raise exception 'Child coverage'; end if;
end $$;
rollback;
