-- Fix: Bind refund decisions to evidence revision to prevent stale handoff approvals
-- A stale inbox panel can approve/decline a replacement handoff it never displayed.
-- The current_review view filters by evidence_revision, but decide_refund_review
-- only checks message_id against the view, allowing a stale panel to record a
-- decision against a replacement handoff written under the same message_id.
-- Require the evidence revision on decision submission and validate it.

-- Update decide_refund_review to require and validate evidence_revision
create or replace function public.decide_refund_review(
  p_org uuid,
  p_ticket uuid,
  p_user uuid,
  p_message uuid,
  p_decision text,
  p_revision bigint
)
returns boolean language plpgsql set search_path = '' as $$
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

  -- Verify the revision matches what the reviewer saw
  update public.refund_reviews set decision=p_decision,decided_by=p_user,decided_at=now()
    where org_id=p_org and complaint_id=p_ticket and message_id=p_message and decision is null
      and evidence_revision = p_revision
      and exists(select from public.current_refund_review v where v.org_id=p_org and v.complaint_id=p_ticket and v.message_id=p_message);
  if not found then return false; end if;

  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text)
    select p_org,p_ticket,'internal_note',p_user::text,u.name,'Refund decision: ' || p_decision
    from public.users u where u.org_id=p_org and u.id=p_user;
  return true;
end $$;

revoke all on function public.decide_refund_review(uuid,uuid,uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.decide_refund_review(uuid,uuid,uuid,uuid,text,bigint) to service_role;

-- Drop old function signature
drop function if exists public.decide_refund_review(uuid,uuid,uuid,uuid,text);