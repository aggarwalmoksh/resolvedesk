-- Run against a disposable database; every fixture is rolled back.
begin;
create role anon;
create role authenticated;
create role service_role;
create table organizations(id uuid primary key);
create table users(id uuid primary key,org_id uuid,name text,is_active boolean,role text);
create table complaints(id uuid primary key,org_id uuid,assigned_to uuid,status text,isolation_review_required boolean,updated_at timestamptz,unique(org_id,id));
create table complaint_messages(id uuid primary key default gen_random_uuid(),org_id uuid, complaint_id uuid,sender_type text,sender_id text not null,sender_name text,message_text text,telegram_message_id bigint);
\ir ../src/db/migrations/add_ticket_assist.sql
\ir ../src/db/migrations/revise_ticket_assist.sql
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
ticket uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); followup uuid:=gen_random_uuid(); second uuid:=gen_random_uuid();
begin
insert into organizations values(a),(b);
insert into users values(owner_id,a,'Reviewer',true,'owner');
insert into complaints values(ticket,a,null,'pending',false,now());
insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
values(msg,a,ticket,'customer','customer','Refund requested',1);
if exists(select from refund_reviews) or exists(select from pending_ticket_assist(array[b])) then raise exception 'Intake crossed feature boundary'; end if;
if not exists(select from pending_ticket_assist(array[a]) where refund and message_id=msg) then raise exception 'Missing refund'; end if;
update complaints set status='resolved' where id=ticket;
perform finish_refund_review(a,ticket,msg,'Skipped',true);
if exists(select from current_refund_review) then raise exception 'Closed ticket exposed'; end if;
update complaints set status='pending' where id=ticket;
if not exists(select from pending_ticket_assist(array[a]) where message_id=msg) then raise exception 'Lost reopened review'; end if;
perform finish_refund_review(a,ticket,msg,'Private handoff',true);
perform finish_refund_review(a,ticket,msg,'duplicate',true);
if not exists(select from current_refund_review where message_id=msg and customer_message='Refund requested' and handoff='Private handoff')
or (select assigned_to from complaints where id=ticket) is distinct from owner_id
or (select count(*) from complaint_messages where sender_type='internal_note')<>1 then raise exception 'Handoff failure'; end if;
insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
values(followup,a,ticket,'customer','customer','Here is my receipt',2);
if exists(select from current_refund_review) or decide_refund_review(a,ticket,owner_id,msg,'approve') then raise exception 'Stale decision allowed'; end if;
if not exists(select from pending_ticket_assist(array[a]) where message_id=followup and refund) then raise exception 'Lost refund context'; end if;
perform finish_refund_review(a,ticket,followup,'Updated evidence',true);
if decide_refund_review(b,ticket,owner_id,followup,'approve') or decide_refund_review(a,ticket,gen_random_uuid(),followup,'approve')
or not decide_refund_review(a,ticket,owner_id,followup,'approve') then raise exception 'Decision authorization'; end if;
update complaints set status='resolved',assigned_to=null where id=ticket;
if not decide_refund_review(a,ticket,owner_id,followup,'approve') or decide_refund_review(a,ticket,owner_id,followup,'decline')
then raise exception 'Lost acknowledgement after closure'; end if;
update complaints set status='in_progress' where id=ticket;
insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
values(second,a,ticket,'customer','customer','Refund on another order',3);
if not exists(select from pending_ticket_assist(array[a]) where message_id=second and refund) then raise exception 'Second request suppressed'; end if;
perform finish_refund_review(a,ticket,second,'Second handoff',true);
if not exists(select from current_refund_review where message_id=second and decision is null)
or not exists(select from refund_reviews where message_id=followup and decided_by=owner_id and decision='approve')
or (select count(*) from complaint_messages where message_text='Refund decision: approve')<>1 then raise exception 'Decision history incorrect'; end if;
end $$;

alter table complaints add column closed_at timestamptz;
\ir ../src/db/migrations/add_workspace_policies.sql
\ir ../src/db/migrations/auto_turns.sql
do $$
declare org uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid();
policy uuid:=gen_random_uuid(); refs jsonb; next_msg uuid:=gen_random_uuid();
begin
  insert into organizations values(org);
  insert into complaints(id,org_id,status,isolation_review_required) values(ticket,org,'pending',false);
  insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(msg,org,ticket,'customer','customer','Where is my order?',10);
  refs:=jsonb_build_array(jsonb_build_object('policyId',policy,'version',1));
  if reserve_auto_turn(org,ticket,msg,'reply','note',refs)<>'skip' then raise exception 'Missing policy accepted'; end if;
  insert into workspace_policy_versions values(org,policy,1,'Delivery','Track the shipment.','customer','published');
  if reserve_auto_turn(org,ticket,msg,'reply','note',refs)<>'send'
    or reserve_auto_turn(org,ticket,msg,'reply','note',refs)<>'skip' then raise exception 'Reservation failure'; end if;
  perform settle_auto_turn(org,ticket,msg,11,'Track the shipment.');
  perform settle_auto_turn(org,ticket,msg,11,'Duplicate');
  if (select count(*) from complaint_messages where complaint_id=ticket and sender_type='agent')<>1 then raise exception 'Transcript duplicated'; end if;
  insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(next_msg,org,ticket,'customer','customer','That solved it.',12);
  if reserve_auto_turn(org,ticket,next_msg,'resolved','Confirmed','[]')<>'done'
    then raise exception 'Confirmation failure'; end if;
  if (select status from complaints where id=ticket)<>'resolved' then raise exception 'Ticket still open'; end if;
end $$;

\ir ../src/db/migrations/ticket_assist_evidence.sql
do $$
declare org uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); latest uuid:=gen_random_uuid();
owner_id uuid:=gen_random_uuid(); job record; initial_revision bigint;
begin
  insert into organizations values(org);
  insert into users values(owner_id,org,'Owner',true,'owner');
  insert into complaints(id,org_id,status,isolation_review_required) values(ticket,org,'pending',false);
  insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(latest,org,ticket,'customer','customer','Here is my order number',20);
  select * into strict job from pending_ticket_assist(array[org]);
  initial_revision:=job.evidence_revision;
  perform finish_refund_review(org,ticket,latest,'Routine handoff',false,initial_revision);
  if exists(select from pending_ticket_assist(array[org])) then raise exception 'Routine review repeated'; end if;

  insert into complaint_messages(org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(org,ticket,'customer','customer','Refund requested',19);
  select * into strict job from pending_ticket_assist(array[org]);
  if job.message_id<>latest or not job.refund or not job.refresh_handoff or job.evidence_revision<=initial_revision
    then raise exception 'Delayed refund was lost'; end if;
  perform finish_refund_review(org,ticket,latest,'Stale note',true,initial_revision);
  if exists(select from complaints where id=ticket and assigned_to is not null) then raise exception 'Stale worker assigned ticket'; end if;
  perform finish_refund_review(org,ticket,latest,'Revised refund handoff',true,job.evidence_revision);
  perform finish_refund_review(org,ticket,latest,'Duplicate',true,job.evidence_revision);
  if not exists(select from current_refund_review where message_id=latest and handoff='Revised refund handoff')
    or not exists(select from complaints where id=ticket and assigned_to=owner_id)
    or (select count(*) from complaint_messages where complaint_id=ticket and sender_type='internal_note')<>2
    or exists(select from pending_ticket_assist(array[org])) then raise exception 'Revision finalization failed'; end if;

  -- A late arrival during inference also invalidates a first outbound reservation.
  ticket:=gen_random_uuid(); latest:=gen_random_uuid();
  insert into complaints(id,org_id,status,isolation_review_required) values(ticket,org,'pending',false);
  insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(latest,org,ticket,'customer','customer','Hello',20);
  select * into strict job from pending_ticket_assist(array[org]);
  insert into complaint_messages(org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(org,ticket,'customer','customer','Refund requested',19);
  if reserve_auto_turn(org,ticket,latest,'human_handoff','Stale','[]',job.evidence_revision)<>'skip'
    then raise exception 'Stale outbound reservation'; end if;
  select * into strict job from pending_ticket_assist(array[org]);
  if reserve_auto_turn(org,ticket,latest,'refund_handoff','Refund','[]',job.evidence_revision)<>'send' then raise exception 'Fresh turn lost'; end if;
  if exists(select from pending_ticket_assist(array[org])) then raise exception 'Outbound receipt pending caused replay'; end if;
end $$;

\ir ../src/db/migrations/fix_refund_review_revision.sql
do $$
declare org uuid:=gen_random_uuid(); ticket uuid:=gen_random_uuid(); latest uuid:=gen_random_uuid();
owner_id uuid:=gen_random_uuid(); job record;
begin
  insert into organizations values(org);
  insert into users values(owner_id,org,'Owner',true,'owner');
  insert into complaints(id,org_id,status,isolation_review_required) values(ticket,org,'pending',false);
  insert into complaint_messages(id,org_id,complaint_id,sender_type,sender_id,message_text,telegram_message_id)
    values(latest,org,ticket,'customer','customer','Please refund me',30);
  select * into strict job from pending_ticket_assist(array[org]);
  perform finish_refund_review(org,ticket,latest,'Fresh refund handoff',true,job.evidence_revision);
  if not exists(select from current_refund_review where complaint_id=ticket and message_id=latest and handoff='Fresh refund handoff' and evidence_revision=job.evidence_revision)
    then raise exception 'Fresh finish_refund_review failed after revision migration'; end if;
end $$;
rollback;
