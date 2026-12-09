-- Database-driven AI feature flags per organization
-- Replaces hardcoded AI_ENABLED_WORKSPACE_IDS env var

create table if not exists public.ai_feature_flags (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  chatbot_enabled boolean not null default false,
  ticket_assist_enabled boolean not null default false,
  auto_reply_enabled boolean not null default false,
  auto_reply_from timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Index for listing orgs with features enabled
create index if not exists idx_ai_feature_flags_enabled
  on public.ai_feature_flags (chatbot_enabled, ticket_assist_enabled)
  where chatbot_enabled or ticket_assist_enabled;

-- Updated_at trigger
create or replace function public.update_ai_feature_flags_timestamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists trg_ai_feature_flags_updated on public.ai_feature_flags;
create trigger trg_ai_feature_flags_updated
  before update on public.ai_feature_flags
  for each row execute function public.update_ai_feature_flags_timestamp();

alter table public.ai_feature_flags enable row level security;
revoke all on public.ai_feature_flags from public, anon, authenticated;
grant select, insert, update on public.ai_feature_flags to service_role;

-- RLS policies
create policy "org members can view their feature flags" on public.ai_feature_flags
  for select using (
    exists (
      select 1 from public.users u
      where u.id = auth.uid() and u.org_id = ai_feature_flags.org_id and u.is_active
    )
  );

create policy "org admins can update feature flags" on public.ai_feature_flags
  for update using (
    exists (
      select 1 from public.users u
      where u.id = auth.uid() and u.org_id = ai_feature_flags.org_id and u.is_active
      and u.role in ('owner', 'admin')
    )
  );