-- Add revision tracking to refund_reviews to prevent stale handoff decisions
-- A stale inbox panel can approve/decline a replacement handoff it never displayed.
-- Delayed lower-numbered intake can advance the evidence revision without changing
-- the selected message_id. The current-review view hides the old handoff until
-- refresh, but once the worker writes the replacement under that same message_id,
-- the old panel's submission passes: the request carries no handoff or revision
-- identifier. Bind new decisions to the exact evidence version the reviewer saw,
-- while preserving confirmation of already-recorded decisions.

-- Add revision column to track evidence revisions
alter table public.refund_reviews
  add column if not exists revision integer not null default 0;

-- Update queue_refund_review to increment revision when message_id changes
create or replace function public.queue_refund_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.refund_reviews (org_id, complaint_id, message_id, refund, revision)
  values (
    new.org_id,
    new.complaint_id,
    new.id,
    new.message_text ~* '(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)',
    0
  )
  on conflict (org_id, complaint_id) do update
    set message_id = excluded.message_id,
        ready = false,
        refund = public.refund_reviews.refund or excluded.refund,
        revision = public.refund_reviews.revision + 1
    where public.refund_reviews.decision is null;
  return new;
end $$;

drop trigger if exists queue_refund_review on public.complaint_messages;
create trigger queue_refund_review after insert on public.complaint_messages
for each row when (new.sender_type = 'customer' and new.telegram_message_id is not null)
execute function public.queue_refund_review();

-- Update decide_refund_review to require and validate revision
create or replace function public.decide_refund_review(
  p_org uuid,
  p_ticket uuid,
  p_user uuid,
  p_decision text,
  p_revision integer
)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_existing_decision text;
begin
  -- Lock the complaint row to prevent concurrent modifications
  perform 1 from public.complaints c join public.users u on u.org_id = c.org_id
    where c.org_id = p_org and c.id = p_ticket and not c.isolation_review_required
      and c.status in ('pending', 'in_progress')
      and u.id = p_user and u.is_active and (u.id = c.assigned_to or u.role = 'owner')
    for update of c;
  if not found then return false; end if;

  -- Check current revision and existing decision atomically
  select decision into v_existing_decision
  from public.refund_reviews
  where org_id = p_org and complaint_id = p_ticket and ready and refund;

  if v_existing_decision is not null then
    -- Decision already recorded; acknowledge if it matches the submitted decision
    return v_existing_decision = p_decision;
  end if;

  -- Verify revision matches what the reviewer saw
  update public.refund_reviews
    set decision = p_decision, decided_by = p_user, decided_at = now()
    where org_id = p_org and complaint_id = p_ticket and ready and refund and decision is null
      and revision = p_revision;
  if not found then return false; end if;

  insert into public.complaint_messages (org_id, complaint_id, sender_type, sender_id, sender_name, message_text)
    select p_org, p_ticket, 'internal_note', p_user::text, u.name, 'Refund decision: ' || p_decision
    from public.users u where u.org_id = p_org and u.id = p_user;
  return true;
end $$;

revoke all on function public.decide_refund_review(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.decide_refund_review(uuid, uuid, uuid, text, integer) to service_role;

-- Drop old function signature
drop function if exists public.decide_refund_review(uuid, uuid, uuid, text);