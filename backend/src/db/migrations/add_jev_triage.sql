alter table public.complaints add column ai_triage_scores jsonb;

create function public.finish_jev_triage(p_org_id uuid, p_complaint_id uuid, p_lease uuid,
 p_scores jsonb, p_category text, p_priority text, p_retry boolean) returns void
language plpgsql set search_path='' as $$
begin
  perform 1 from public.complaints where org_id=p_org_id and id=p_complaint_id for update;
  if not found then return; end if;
  perform 1 from public.ticket_triage_jobs where org_id=p_org_id and complaint_id=p_complaint_id and lease=p_lease for update;
  if not found then return; end if;
  perform public.finish_ticket_triage_with_title(p_org_id,p_complaint_id,p_lease,null,p_category,p_priority,p_retry);
  if not p_retry and p_category is not null and p_priority is not null then
    update public.complaints set ai_triage_scores=p_scores
      where org_id=p_org_id and id=p_complaint_id and not isolation_review_required and status in ('pending','in_progress');
  end if;
end $$;
revoke all on function public.finish_jev_triage(uuid,uuid,uuid,jsonb,text,text,boolean) from public,anon,authenticated;
grant execute on function public.finish_jev_triage(uuid,uuid,uuid,jsonb,text,text,boolean) to service_role;
