-- Telegram intake owns only the conversation. Enabled workers discover work from it.
drop trigger queue_refund_review on public.complaint_messages;
drop function public.queue_refund_review();

alter table public.refund_reviews drop constraint refund_reviews_pkey,
  add primary key (org_id, complaint_id, message_id),
  add column handoff_id uuid references public.complaint_messages(id) on delete set null;

create index if not exists assist_customer_messages on public.complaint_messages
  (org_id, complaint_id, telegram_message_id desc)
  where sender_type = 'customer' and telegram_message_id is not null;

create view public.assist_latest_message with (security_invoker=true) as
select distinct on (org_id, complaint_id) org_id, complaint_id, id as message_id, telegram_message_id, message_text
from public.complaint_messages
where sender_type='customer' and telegram_message_id is not null
order by org_id, complaint_id, telegram_message_id desc, id desc;

-- Carry refund intent across follow-ups until a reviewer has made a decision.
create function public.pending_ticket_assist(p_orgs uuid[])
returns table(org_id uuid, complaint_id uuid, message_id uuid, customer_message text, refund boolean)
language sql stable set search_path='' as $$
  select m.org_id, m.complaint_id, m.message_id, m.message_text, exists (
    select from public.complaint_messages f
    where f.org_id=m.org_id and f.complaint_id=m.complaint_id and f.sender_type='customer'
      and f.telegram_message_id > coalesce((
        select max(d.telegram_message_id) from public.refund_reviews r
        join public.complaint_messages d on d.id=r.message_id
        where r.org_id=m.org_id and r.complaint_id=m.complaint_id and r.decision is not null
      ), -1)
      and f.message_text ~* '(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)'
  )
  from public.assist_latest_message m
  join public.complaints c on c.id=m.complaint_id and c.org_id=m.org_id
  where m.org_id=any(p_orgs) and not c.isolation_review_required and c.status in ('pending','in_progress')
    and not exists(select from public.refund_reviews r where r.org_id=m.org_id and r.complaint_id=m.complaint_id
      and r.message_id=m.message_id and (r.handoff_id is not null or r.decision is not null))
  order by m.telegram_message_id, m.message_id limit 10
$$;

drop function public.finish_refund_review(uuid,uuid,uuid,text);
create function public.finish_refund_review(p_org uuid,p_ticket uuid,p_message uuid,p_note text,p_refund boolean)
returns void language plpgsql set search_path='' as $$
declare ticket public.complaints%rowtype; reviewer uuid; note_id uuid;
begin
  select * into ticket from public.complaints where org_id=p_org and id=p_ticket for update;
  if not found or ticket.isolation_review_required or ticket.status not in ('pending','in_progress') then return; end if;
  if not exists(select from public.assist_latest_message m where m.org_id=p_org and m.complaint_id=p_ticket and m.message_id=p_message)
    or exists(select from public.refund_reviews where org_id=p_org and complaint_id=p_ticket and message_id=p_message
      and (handoff_id is not null or decision is not null)) then return; end if;
  if p_refund then
    select u.id into reviewer from public.users u where u.org_id=p_org and u.is_active
      and (u.id=ticket.assigned_to or u.role in ('owner','admin'))
      order by (u.id is not distinct from ticket.assigned_to) desc,(u.role='owner') desc,u.id limit 1;
    if reviewer is null then raise exception 'No active reviewer'; end if;
    update public.complaints set assigned_to=reviewer,status='in_progress',updated_at=now()
      where id=p_ticket and org_id=p_org;
  end if;
  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text)
    values(p_org,p_ticket,'internal_note','assistant','ResolveDesk assistant',p_note) returning id into note_id;
  insert into public.refund_reviews(org_id,complaint_id,message_id,refund,ready,handoff_id)
    values(p_org,p_ticket,p_message,p_refund,true,note_id)
    on conflict(org_id,complaint_id,message_id) do update set refund=excluded.refund,ready=true,handoff_id=excluded.handoff_id;
end $$;

create view public.current_refund_review with (security_invoker=true) as
select r.org_id,r.complaint_id,r.message_id,r.decision,m.message_text as customer_message,n.message_text as handoff
from public.refund_reviews r
join public.assist_latest_message m using(org_id,complaint_id,message_id)
join public.complaint_messages n on n.id=r.handoff_id and n.org_id=r.org_id and n.complaint_id=r.complaint_id
where r.refund and r.ready;

create or replace function public.decide_refund_review(p_org uuid,p_ticket uuid,p_user uuid,p_message uuid,p_decision text)
returns boolean language plpgsql set search_path='' as $$
begin
  if p_decision is null or p_decision not in ('approve','decline') then return false; end if;
  perform 1 from public.complaints where id=p_ticket and org_id=p_org for update;
  if not found or not exists(select from public.users where id=p_user and org_id=p_org and is_active) then return false; end if;
  -- The actor may confirm their own recorded action after closure or reassignment.
  if exists(select from public.refund_reviews where org_id=p_org and complaint_id=p_ticket
    and message_id=p_message and decided_by=p_user and decision=p_decision) then return true; end if;
  perform 1 from public.complaints c join public.users u on u.org_id=c.org_id
    where c.org_id=p_org and c.id=p_ticket and not c.isolation_review_required and c.status in ('pending','in_progress')
      and u.id=p_user and u.is_active and (u.id=c.assigned_to or u.role='owner');
  if not found then return false; end if;
  update public.refund_reviews set decision=p_decision,decided_by=p_user,decided_at=now()
    where org_id=p_org and complaint_id=p_ticket and message_id=p_message and decision is null
      and exists(select from public.current_refund_review v where v.org_id=p_org and v.complaint_id=p_ticket and v.message_id=p_message);
  if not found then return false; end if;
  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text)
    select p_org,p_ticket,'internal_note',p_user::text,u.name,'Refund decision: ' || p_decision
    from public.users u where u.org_id=p_org and u.id=p_user;
  return true;
end $$;
revoke all on public.assist_latest_message,public.current_refund_review from public,anon,authenticated;
grant select on public.assist_latest_message,public.current_refund_review to service_role;
revoke all on function public.pending_ticket_assist(uuid[]),public.finish_refund_review(uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.pending_ticket_assist(uuid[]),public.finish_refund_review(uuid,uuid,uuid,text,boolean) to service_role;
