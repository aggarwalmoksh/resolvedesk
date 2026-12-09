-- A Telegram customer insert and review finalization serialize on the same ticket.
alter table public.complaints add column assist_revision bigint not null default 0;
-- NULL denotes a legacy review whose evidence is unknown. Refresh open, undecided handoffs once.
alter table public.refund_reviews add column evidence_revision bigint;

create function public.bump_assist_revision() returns trigger language plpgsql set search_path='' as $$
begin
  update public.complaints set assist_revision=assist_revision+1
    where org_id=new.org_id and id=new.complaint_id;
  return new;
end $$;
revoke all on function public.bump_assist_revision() from public,anon,authenticated;
create trigger bump_assist_revision after insert on public.complaint_messages
  for each row when (new.sender_type='customer' and new.telegram_message_id is not null)
  execute function public.bump_assist_revision();

drop function public.pending_ticket_assist(uuid[]);
create or replace function public.pending_ticket_assist(p_orgs uuid[])
returns table(org_id uuid, complaint_id uuid, message_id uuid, customer_message text, refund boolean, evidence_revision bigint, refresh_handoff boolean)
language sql stable set search_path='' as $$
  select m.org_id, m.complaint_id, m.message_id, m.message_text, exists (
    select from public.complaint_messages f
    where f.org_id=m.org_id and f.complaint_id=m.complaint_id and f.sender_type='customer'
      and f.telegram_message_id > coalesce((
        select max(d.telegram_message_id) from public.refund_reviews r
        join public.complaint_messages d on d.id=r.message_id
        where r.org_id=m.org_id and r.complaint_id=m.complaint_id and r.decision is not null
      ), -1)
      and (f.message_text ~* '(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)'
        or exists(select from public.refund_reviews h where h.org_id=f.org_id and h.complaint_id=f.complaint_id
          and h.message_id=f.id and h.refund and h.ready and h.decision is null))
  ), c.assist_revision, r.handoff_id is not null
  from public.assist_latest_message m
  join public.complaints c on c.id=m.complaint_id and c.org_id=m.org_id
  left join public.refund_reviews r on r.org_id=m.org_id and r.complaint_id=m.complaint_id and r.message_id=m.message_id
  where m.org_id=any(p_orgs) and not c.isolation_review_required and c.status in ('pending','in_progress')
    and r.decision is null and (r.handoff_id is null or r.evidence_revision is distinct from c.assist_revision)
  order by m.telegram_message_id, m.message_id limit 10
$$;

drop function public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb);
drop function public.finish_refund_review(uuid,uuid,uuid,text,boolean);
create function public.finish_refund_review(p_org uuid,p_ticket uuid,p_message uuid,p_note text,p_refund boolean,p_revision bigint)
returns void language plpgsql set search_path='' as $$
declare ticket public.complaints%rowtype; reviewer uuid; note_id uuid;
begin
  select * into ticket from public.complaints where org_id=p_org and id=p_ticket for update;
  if not found or ticket.assist_revision is distinct from p_revision or ticket.isolation_review_required or ticket.status not in ('pending','in_progress') then return; end if;
  if not exists(select from public.assist_latest_message m where m.org_id=p_org and m.complaint_id=p_ticket and m.message_id=p_message)
    or exists(select from public.refund_reviews where org_id=p_org and complaint_id=p_ticket and message_id=p_message
      and ((handoff_id is not null and evidence_revision=p_revision) or decision is not null)) then return; end if;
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
  insert into public.refund_reviews(org_id,complaint_id,message_id,refund,ready,handoff_id,evidence_revision)
    values(p_org,p_ticket,p_message,p_refund,true,note_id,p_revision)
    on conflict(org_id,complaint_id,message_id) do update set refund=excluded.refund,ready=true,handoff_id=excluded.handoff_id,evidence_revision=excluded.evidence_revision;
end $$;

create function public.reserve_auto_turn(p_org uuid,p_ticket uuid,p_message uuid,p_action text,p_note text,p_refs jsonb,p_revision bigint)
returns text language plpgsql set search_path='' as $$
declare t public.complaints%rowtype; reviewer uuid;
begin
  select * into t from public.complaints where org_id=p_org and id=p_ticket for update;
  if not found or t.assist_revision is distinct from p_revision or t.isolation_review_required or t.status not in ('pending','in_progress')
    or not exists(select from public.assist_latest_message where org_id=p_org and complaint_id=p_ticket and message_id=p_message)
    or exists(select from public.refund_reviews where org_id=p_org and complaint_id=p_ticket and message_id=p_message and handoff_id is not null)
    then return 'skip'; end if;
  if t.assigned_to is not null or exists(select from public.complaint_messages where org_id=p_org and complaint_id=p_ticket
    and sender_type='agent' and sender_id is distinct from 'assistant') then return 'staff'; end if;
  if p_action='reply' then
    if jsonb_array_length(p_refs)=0 or exists(select from jsonb_array_elements(p_refs) r where not exists(
      select from (select version,audience from public.workspace_policy_versions where org_id=p_org and policy_id=(r->>'policyId')::uuid
        and status='published' order by version desc limit 1) v where v.version=(r->>'version')::int and v.audience='customer'))
      then return 'skip'; end if;
  elsif p_action='resolved' then
    if not exists(select from public.complaint_messages where org_id=p_org and complaint_id=p_ticket and sender_type='agent' and sender_id='assistant')
      then return 'staff'; end if;
  elsif p_action not in ('human_handoff','refund_handoff') then return 'staff'; end if;
  perform public.finish_refund_review(p_org,p_ticket,p_message,p_note,p_action='refund_handoff',p_revision);
  if p_action='resolved' then
    update public.complaints set status='resolved',closed_at=now(),updated_at=now() where id=p_ticket and org_id=p_org;
    return 'done';
  end if;
  if p_action='human_handoff' then
    select id into reviewer from public.users where org_id=p_org and is_active and role in ('owner','admin')
      order by (role='owner') desc,id limit 1;
    if reviewer is null then raise exception 'No active reviewer'; end if;
    update public.complaints set assigned_to=reviewer,status='in_progress',updated_at=now() where id=p_ticket and org_id=p_org;
  end if;
  update public.refund_reviews set delivery_state='sending' where org_id=p_org and complaint_id=p_ticket and message_id=p_message;
  return 'send';
end $$;

create or replace view public.current_refund_review with (security_invoker=true) as
select r.org_id,r.complaint_id,r.message_id,r.decision,m.message_text as customer_message,n.message_text as handoff
from public.refund_reviews r
join public.assist_latest_message m using(org_id,complaint_id,message_id)
join public.complaint_messages n on n.id=r.handoff_id and n.org_id=r.org_id and n.complaint_id=r.complaint_id
join public.complaints c on c.id=r.complaint_id and c.org_id=r.org_id
where r.refund and r.ready and (r.decision is not null or r.evidence_revision=c.assist_revision);

revoke all on function public.pending_ticket_assist(uuid[]),public.finish_refund_review(uuid,uuid,uuid,text,boolean,bigint),public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.pending_ticket_assist(uuid[]),public.finish_refund_review(uuid,uuid,uuid,text,boolean,bigint),public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb,bigint) to service_role;
