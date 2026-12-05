-- Read an edit and its effective publication in the same database snapshot.
create view public.workspace_policy_heads with (security_invoker = true) as
select latest.*, published.version as published_version, published.audience as published_audience
from (
  select distinct on (org_id, policy_id) *
  from public.workspace_policy_versions
  order by org_id, policy_id, version desc
) latest
left join lateral (
  select version, audience from public.workspace_policy_versions p
  where p.org_id = latest.org_id and p.policy_id = latest.policy_id and p.status = 'published'
  order by version desc limit 1
) published on true;
revoke all on public.workspace_policy_heads from public, anon, authenticated;
grant select on public.workspace_policy_heads to service_role;
