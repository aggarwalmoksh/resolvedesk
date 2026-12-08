begin;
create role anon;
create role authenticated;
create role service_role;
create table complaints(id uuid,org_id uuid,status text,title text,ticket_number text,category text,priority text,
 category_manually_set boolean default false,priority_manually_set boolean default false,
 isolation_review_required boolean default false,updated_at timestamptz,primary key(org_id,id));
create table ticket_triage_jobs(org_id uuid,complaint_id uuid,lease uuid,available_at timestamptz,attempts int);
create table complaint_messages(org_id uuid,complaint_id uuid,sender_type text,message_text text,id uuid,created_at timestamptz);
\ir ../src/db/migrations/add_triage_ticket_titles.sql
\ir ../src/db/migrations/add_jev_triage.sql
do $$
declare org uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); lease uuid:=gen_random_uuid(); scores jsonb:='{"provider":"jev"}';
begin
insert into complaints(org_id,id,status,title,priority,priority_manually_set) values(org,ticket,'pending','Missing parcel','low',true);
insert into ticket_triage_jobs values(org,ticket,lease,now(),1);
perform finish_jev_triage(org,ticket,gen_random_uuid(),scores,'delivery','high',false);
if exists(select from complaints where ai_triage_scores is not null) then raise exception 'Stale lease wrote scores'; end if;
perform finish_jev_triage(org,ticket,lease,scores,'delivery','high',false);
if not exists(select from complaints where ai_triage_scores=scores and category='delivery' and priority='low' and title='Missing parcel') then raise exception 'Incorrect triage or manual override'; end if;
end $$;
rollback;
