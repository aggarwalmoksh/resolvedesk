alter table public.refund_reviews add column delivery_state text
  check (delivery_state in ('sending','delivered','uncertain'));

create function public.reserve_auto_turn(p_org uuid,p_ticket uuid,p_message uuid,p_action text,p_note text,p_refs jsonb)
returns text language plpgsql set search_path='' as $$
declare t public.complaints%rowtype; reviewer uuid;
begin
  select * into t from public.complaints where org_id=p_org and id=p_ticket for update;
  if not found or t.isolation_review_required or t.status not in ('pending','in_progress')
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
  perform public.finish_refund_review(p_org,p_ticket,p_message,p_note,p_action='refund_handoff');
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

create function public.settle_auto_turn(p_org uuid,p_ticket uuid,p_message uuid,p_receipt bigint,p_reply text)
returns void language plpgsql set search_path='' as $$
begin
  update public.refund_reviews set delivery_state=case when p_receipt is null then 'uncertain' else 'delivered' end
    where org_id=p_org and complaint_id=p_ticket and message_id=p_message and delivery_state='sending';
  if not found then return; end if;
  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text,telegram_message_id)
    values(p_org,p_ticket,case when p_receipt is null then 'internal_note' else 'agent' end,'assistant','ResolveDesk assistant',
      case when p_receipt is null then 'Telegram delivery unconfirmed. Check the chat before replying manually.' else p_reply end,p_receipt);
end $$;
revoke all on function public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb),public.settle_auto_turn(uuid,uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb),public.settle_auto_turn(uuid,uuid,uuid,bigint,text) to service_role;

-- Carry a multilingual refund decision across later evidence-only messages.
create or replace function public.pending_ticket_assist(p_orgs uuid[])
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
      and (f.message_text ~* '(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)'
        or exists(select from public.refund_reviews h where h.org_id=f.org_id and h.complaint_id=f.complaint_id
          and h.message_id=f.id and h.refund and h.ready and h.decision is null))
  )
  from public.assist_latest_message m
  join public.complaints c on c.id=m.complaint_id and c.org_id=m.org_id
  where m.org_id=any(p_orgs) and not c.isolation_review_required and c.status in ('pending','in_progress')
    and not exists(select from public.refund_reviews r where r.org_id=m.org_id and r.complaint_id=m.complaint_id
      and r.message_id=m.message_id and (r.handoff_id is not null or r.decision is not null))
  order by m.telegram_message_id, m.message_id limit 10
$$;
