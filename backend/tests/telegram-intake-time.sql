-- A retry is processed today even though the webhook arrived yesterday.
begin;
create table organizations(id uuid primary key, max_bots int);
create table bots(id uuid primary key, org_id uuid, status text, created_at timestamptz default now());
create table customers(id uuid default gen_random_uuid(), org_id uuid, telegram_user_id bigint,
  username text, first_name text, last_name text, phone text, updated_at timestamptz, unique(org_id,telegram_user_id));
create table complaints(id uuid default gen_random_uuid(), org_id uuid, bot_id uuid, customer_id uuid,
  telegram_chat_id bigint, ticket_number text, title text, description text, category text,
  status text default 'pending', created_at timestamptz default now(), updated_at timestamptz);
create table complaint_messages(org_id uuid, complaint_id uuid, sender_type text, sender_id text,
  sender_name text, message_text text, telegram_message_id bigint, created_at timestamptz default now());
create table telegram_update_inbox(bot_id uuid, org_id uuid, update_id bigint, payload jsonb,
  received_at timestamptz, available_at timestamptz default now(), attempts int default 0,
  completed_at timestamptz, failed_at timestamptz, last_error_code text);
insert into complaint_messages(message_text) values ('legacy');
\ir ../src/db/migrations/telegram_message_intake_time.sql
do $$
declare org uuid:=gen_random_uuid(); bot uuid:=gen_random_uuid(); cutoff timestamptz:=now()-interval '1 hour';
begin
  insert into organizations values(org,1);
  insert into bots(id,org_id,status) values(bot,org,'active');
  insert into telegram_update_inbox(bot_id,org_id,update_id,received_at,attempts,payload) values
    (bot,org,1,now()-interval '1 day',1,'{"chat_id":5,"user_id":5,"message_id":19,"text":"Old turn"}'),
    (bot,org,2,cutoff,0,'{"chat_id":5,"user_id":5,"message_id":20,"text":"New turn"}');
  perform public.process_telegram_update();
  perform public.process_telegram_update();
  if not exists(select from complaint_messages where telegram_message_id=19 and telegram_received_at=now()-interval '1 day'
      and created_at>cutoff) then raise exception 'Delayed turn lost its intake time'; end if;
  if not exists(select from complaint_messages where telegram_message_id=20 and telegram_received_at=cutoff)
      then raise exception 'Follow-up lost its intake time'; end if;
  if exists(select from complaint_messages where message_text='legacy' and telegram_received_at is not null)
      then raise exception 'Unknown intake time was fabricated'; end if;
end $$;
rollback;
