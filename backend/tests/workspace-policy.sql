-- Run against a disposable database; every fixture is rolled back.
begin;
create role anon;
create role authenticated;
create role service_role;
create table organizations(id uuid primary key);
create table users(id uuid primary key,org_id uuid,name text,is_active boolean,role text);
create table complaints(id uuid primary key,org_id uuid,assigned_to uuid,status text,isolation_review_required boolean,updated_at timestamptz,unique(org_id,id));
create table complaint_messages(id uuid primary key default gen_random_uuid(),org_id uuid, complaint_id uuid,sender_type text,sender_id text not null,sender_name text,message_text text,telegram_message_id bigint);
\ir ../src/db/migrations/add_workspace_policies.sql
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
ticket uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); result text;
begin
insert into organizations values(a),(b);
insert into workspace_policy_versions values
(a,p,1,'Refund cap','Refund limit is INR 500','customer','published'),
(b,p,1,'Refund cap','Refund limit is INR 2000','customer','published'),
(a,p,2,'Refund cap','Draft limit','customer','draft');
select excerpt into strict result from search_workspace_policies(a,'customer','refund cap');
if result <> 'Refund limit is INR 500' then raise exception 'Tenant or draft leak'; end if;
select excerpt into strict result from search_workspace_policies(b,'staff','refund cap');
if result <> 'Refund limit is INR 2000' then raise exception 'Wrong workspace'; end if;
insert into workspace_policy_versions values(a,p,3,'Refund cap','Internal rule','staff','published');
if exists(select from search_workspace_policies(a,'customer','refund cap')) then raise exception 'Private or superseded policy leak'; end if;
if exists(select from search_workspace_policies(gen_random_uuid(),'staff','refund cap')) then raise exception 'Empty workspace leak'; end if;
insert into users values(owner_id,a,'Reviewer',true,'owner');
insert into complaints values(ticket,a,null,'pending',false,now());
insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
values(msg,a,ticket,'customer','customer','Refund requested',1);
perform finish_refund_review(a,ticket,msg,'Private handoff');
perform finish_refund_review(a,ticket,msg,'duplicate');
if (select assigned_to from complaints where id=ticket) is distinct from owner_id or
(select count(*) from complaint_messages where sender_type='internal_note')<>1 then raise exception 'Handoff failure'; end if;
if decide_refund_review(b,ticket,owner_id,'approve',0) or decide_refund_review(a,ticket,gen_random_uuid(),'approve',0)
or not decide_refund_review(a,ticket,owner_id,'approve',0) or decide_refund_review(a,ticket,owner_id,'decline',0)
then raise exception 'Decision authorization or replay failure'; end if;
end $$;
rollback;
