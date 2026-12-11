-- Store the reviewed access scope of each source section. The existing policy
-- audience remains a conservative document-level compatibility boundary.
alter table public.workspace_policy_versions
  add column if not exists section_access jsonb not null default '[]'::jsonb;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.workspace_policy_versions'::regclass
      and conname = 'workspace_policy_versions_section_access_array'
  ) then
    alter table public.workspace_policy_versions
      add constraint workspace_policy_versions_section_access_array
      check (pg_catalog.jsonb_typeof(section_access) = 'array');
  end if;
end $$;

alter table public.workspace_policy_chunks
  add column if not exists section_index integer not null default 0;

create index if not exists idx_workspace_policy_chunks_section_scope
  on public.workspace_policy_chunks (org_id, policy_id, version, section_index, audience);

-- A public Telegram reply may cite a customer-safe section in a mixed policy,
-- but only when the citation names that exact section. Legacy whole-policy
-- customer citations remain valid for customer-only published revisions.
create or replace function public.reserve_auto_turn(
  p_org uuid, p_ticket uuid, p_message uuid, p_action text,
  p_note text, p_refs jsonb, p_revision bigint
)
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
    if coalesce(jsonb_array_length(p_refs),0)=0 or exists(
      select from jsonb_array_elements(p_refs) r where not exists(
        select from (
          select version,audience,section_access from public.workspace_policy_versions
          where org_id=p_org and policy_id=(r->>'policyId')::uuid and status='published'
          order by version desc limit 1
        ) v
        where v.version=(r->>'version')::int and (
          v.audience='customer' or (
            jsonb_typeof(v.section_access)='array' and exists(
              select from jsonb_array_elements(v.section_access) s
              where (s->>'section_index')::int=(r->>'sectionIndex')::int and s->>'audience'='customer'
            )
          )
        )
      )
    ) then return 'skip'; end if;
  elsif p_action='ask_for_details' then
    if coalesce(jsonb_array_length(p_refs),0)<>0 then return 'skip'; end if;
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

revoke all on function public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.reserve_auto_turn(uuid,uuid,uuid,text,text,jsonb,bigint) to service_role;

notify pgrst, 'reload schema';
