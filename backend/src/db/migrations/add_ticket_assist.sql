create table public.refund_reviews (
  org_id uuid not null, complaint_id uuid not null, message_id uuid not null references public.complaint_messages(id) on delete cascade,
  primary key(org_id,complaint_id),
  foreign key(org_id,complaint_id) references public.complaints(org_id,id) on delete cascade,
  refund boolean not null, ready boolean not null default false, decision text check(decision in ('approve','decline')),
  decided_by uuid, decided_at timestamptz
);
alter table public.refund_reviews enable row level security;
revoke all on public.refund_reviews from public,anon,authenticated;
grant select,insert,update,delete on public.refund_reviews to service_role;

create function public.queue_refund_review() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.refund_reviews (org_id,complaint_id,message_id,refund)
  values(new.org_id,new.complaint_id,new.id,new.message_text ~* '(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)')
  on conflict(org_id,complaint_id) do update set message_id=excluded.message_id, ready=false, refund=refund_reviews.refund or excluded.refund
    where refund_reviews.decision is null;
  return new;
end $$;
create trigger queue_refund_review after insert on public.complaint_messages
for each row when (new.sender_type='customer' and new.telegram_message_id is not null)
execute function public.queue_refund_review();

create function public.finish_refund_review(p_org uuid,p_ticket uuid,p_message uuid,p_note text)
returns void language plpgsql set search_path='' as $$
declare ticket public.complaints%rowtype; reviewer uuid; is_refund boolean;
begin
  select * into ticket from public.complaints where org_id=p_org and id=p_ticket for update;
  update public.refund_reviews set ready=true where org_id=p_org and complaint_id=p_ticket and message_id=p_message and not ready returning refund into is_refund;
  if not found then return; end if;

  if ticket.isolation_review_required or ticket.status not in ('pending','in_progress') then return; end if;
  if is_refund then
  select u.id into reviewer from public.users u where u.org_id=p_org and u.is_active
    and (u.id=ticket.assigned_to or u.role in ('owner','admin'))
    order by (u.id is not distinct from ticket.assigned_to) desc,(u.role='owner') desc,u.id limit 1;
  if reviewer is null then raise exception 'No active reviewer'; end if;
  update public.complaints set assigned_to=reviewer,status='in_progress',updated_at=now() where org_id=p_org and id=p_ticket;
  end if;
  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text)
    values(p_org,p_ticket,'internal_note','assistant','ResolveDesk assistant',p_note);
end $$;
revoke all on function public.finish_refund_review(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.finish_refund_review(uuid,uuid,uuid,text) to service_role;

create function public.decide_refund_review(p_org uuid,p_ticket uuid,p_user uuid,p_message uuid,p_decision text)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.complaints c join public.users u on u.org_id=c.org_id
    where c.org_id=p_org and c.id=p_ticket and not c.isolation_review_required and c.status in ('pending','in_progress')
      and u.id=p_user and u.is_active and (u.id=c.assigned_to or u.role='owner') for update of c;
  if not found then return false; end if;
  update public.refund_reviews set decision=p_decision,decided_by=p_user,decided_at=now()
    where org_id=p_org and complaint_id=p_ticket and message_id=p_message and ready and refund and decision is null;
  if not found then return exists(select from public.refund_reviews where org_id=p_org and complaint_id=p_ticket and message_id=p_message and decision=p_decision and decided_by=p_user); end if;
  insert into public.complaint_messages(org_id,complaint_id,sender_type,sender_id,sender_name,message_text)
    select p_org,p_ticket,'internal_note',p_user::text,u.name,'Refund decision: ' || p_decision
    from public.users u where u.org_id=p_org and u.id=p_user;
  return true;
end $$;
revoke all on function public.decide_refund_review(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.decide_refund_review(uuid,uuid,uuid,uuid,text) to service_role;
