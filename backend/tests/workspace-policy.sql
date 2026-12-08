-- Run against a disposable database; every fixture is rolled back.
begin;
create role anon;
create role authenticated;
create role service_role;
create table organizations(id uuid primary key);
\ir ../src/db/migrations/add_workspace_policies.sql
\ir ../src/db/migrations/add_policy_publication_readback.sql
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
end $$;
rollback;
