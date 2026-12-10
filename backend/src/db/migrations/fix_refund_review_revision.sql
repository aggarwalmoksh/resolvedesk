-- Fix: Bind refund decisions to evidence revision to prevent stale handoff approvals
-- A stale inbox panel can approve/decline a replacement handoff it never displayed.
-- The current_refund_review view filters by evidence_revision, but decide_refund_review
-- only checks message_id against the view, allowing a stale panel to record a
-- decision against a replacement handoff written under the same message_id.
-- Require the evidence revision on decision submission and validate it.
-- Also: expose evidence_revision through current_refund_review so the client submits it.
-- And: read handoff and its revision in one database statement in finish_refund_review
-- to avoid a race where a delayed Telegram message refreshes the same message_id.

-- Expose evidence_revision through current_refund_review
drop view if exists public.current_refund_review;
create or replace view public.current_refund_review with (security_invoker=true) as
select r.org_id, r.complaint_id, r.message_id, r.decision, r.evidence_revision,
       m.message_text as customer_message, n.message_text as handoff
from public.refund_reviews r
join public.assist_latest_message m using (org_id, complaint_id, message_id)
join public.complaint_messages n on n.id = r.handoff_id
                                  and n.org_id = r.org_id
                                  and n.complaint_id = r.complaint_id
join public.complaints c on c.id = r.complaint_id and c.org_id = r.org_id
where r.refund and r.ready and (r.decision is not null or r.evidence_revision = c.assist_revision);

revoke all on public.current_refund_review from public, anon, authenticated;
grant select on public.current_refund_review to service_role;

-- Fix finish_refund_review to read handoff and revision atomically
-- The old version did two separate queries which could race with a delayed
-- Telegram message that bumps assist_revision and replaces the handoff.
create or replace function public.finish_refund_review(
  p_org uuid, p_ticket uuid, p_message uuid, p_note text,
  p_refund boolean, p_revision bigint
)
returns void language plpgsql set search_path = '' as $$
declare
  ticket public.complaints%rowtype;
  reviewer uuid;
  note_id uuid;
  v_handoff_id uuid;
  v_evidence_revision bigint;
  v_decision text;
begin
  select * into ticket from public.complaints
  where org_id = p_org and id = p_ticket for update;
  if not found or ticket.assist_revision is distinct from p_revision
     or ticket.isolation_review_required or ticket.status not in ('pending','in_progress')
  then return; end if;

  if not exists(
    select 1 from public.assist_latest_message m
    where m.org_id = p_org and m.complaint_id = p_ticket and m.message_id = p_message
  ) then
    return;
  end if;

  -- Lock any existing review row for this message in one statement to serialize refreshes.
  select handoff_id, evidence_revision, decision
  into v_handoff_id, v_evidence_revision, v_decision
  from public.refund_reviews
  where org_id = p_org and complaint_id = p_ticket and message_id = p_message
  for update;
  if found and (
    v_decision is not null
    or (v_handoff_id is not null and v_evidence_revision is not distinct from p_revision)
  ) then
    return;
  end if;

  if p_refund then
    select u.id into reviewer from public.users u
    where u.org_id = p_org and u.is_active
      and (u.id = ticket.assigned_to or u.role in ('owner','admin'))
    order by (u.id is not distinct from ticket.assigned_to) desc, (u.role = 'owner') desc, u.id
    limit 1;
    if reviewer is null then raise exception 'No active reviewer'; end if;
    update public.complaints set assigned_to = reviewer, status = 'in_progress', updated_at = now()
    where id = p_ticket and org_id = p_org;
  end if;

  insert into public.complaint_messages(org_id, complaint_id, sender_type, sender_id, sender_name, message_text)
    values (p_org, p_ticket, 'internal_note', 'assistant', 'ResolveDesk assistant', p_note)
    returning id into note_id;

  insert into public.refund_reviews(org_id, complaint_id, message_id, refund, ready, handoff_id, evidence_revision)
    values (p_org, p_ticket, p_message, p_refund, true, note_id, p_revision)
    on conflict (org_id, complaint_id, message_id) do update set
      refund = excluded.refund, ready = true, handoff_id = excluded.handoff_id, evidence_revision = excluded.evidence_revision;
end $$;

revoke all on function public.finish_refund_review(uuid,uuid,uuid,text,boolean,bigint) from public,anon,authenticated;
grant execute on function public.finish_refund_review(uuid,uuid,uuid,text,boolean,bigint) to service_role;

-- Update decide_refund_review to require and validate evidence_revision
create or replace function public.decide_refund_review(
  p_org uuid, p_ticket uuid, p_user uuid, p_message uuid,
  p_decision text, p_revision bigint
)
returns boolean language plpgsql set search_path = '' as $$
begin
  if p_decision is null or p_decision not in ('approve','decline') then return false; end if;
  perform 1 from public.complaints where id = p_ticket and org_id = p_org for update;
  if not found or not exists(select from public.users where id = p_user and org_id = p_org and is_active) then return false; end if;

  -- The actor may confirm their own recorded action after closure or reassignment.
  if exists(select from public.refund_reviews where org_id = p_org and complaint_id = p_ticket
    and message_id = p_message and decided_by = p_user and decision = p_decision) then return true; end if;

  perform 1 from public.complaints c join public.users u on u.org_id = c.org_id
    where c.org_id = p_org and c.id = p_ticket and not c.isolation_review_required and c.status in ('pending','in_progress')
      and u.id = p_user and u.is_active and (u.id = c.assigned_to or u.role = 'owner');
  if not found then return false; end if;

  -- Verify the revision matches what the reviewer saw
  update public.refund_reviews set decision = p_decision, decided_by = p_user, decided_at = now()
    where org_id = p_org and complaint_id = p_ticket and message_id = p_message and decision is null
      and evidence_revision = p_revision
      and exists(select from public.current_refund_review v where v.org_id = p_org and v.complaint_id = p_ticket and v.message_id = p_message);
  if not found then return false; end if;

  insert into public.complaint_messages(org_id, complaint_id, sender_type, sender_id, sender_name, message_text)
    select p_org, p_ticket, 'internal_note', p_user::text, u.name, 'Refund decision: ' || p_decision
    from public.users u where u.org_id = p_org and u.id = p_user;
  return true;
end $$;

revoke all on function public.decide_refund_review(uuid,uuid,uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.decide_refund_review(uuid,uuid,uuid,uuid,text,bigint) to service_role;

-- Drop old function signatures
drop function if exists public.decide_refund_review(uuid,uuid,uuid,uuid,text);
drop function if exists public.finish_refund_review(uuid,uuid,uuid,text,boolean);