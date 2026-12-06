import React, { useState } from 'react';
import { ActionButton } from '../../ui/ActionButton';
import { Building2, ChevronRight, CreditCard, Radio, ShieldCheck, UsersRound } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/format';
import { PageHeading } from '../../workspace/controls';

const sections = [
  ['/app/organization/policies', 'Policies', 'Customer and internal guidance', ShieldCheck],
  ['/app/team', 'Team', 'Members and invitations', UsersRound],
  ['/app/bots', 'Bots', 'Telegram connections', Radio],
  ['/app/permissions', 'Permissions', 'Workspace access rules', ShieldCheck],
  ['/app/billing', 'Billing', 'Plan and usage', CreditCard],
];

function OrganizationName({ org, renameOrganization }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const name = draft ?? org.name;
  const changed = name.trim() !== org.name;

  async function save(event) {
    event.preventDefault();
    if (!changed || saving || !name.trim()) return;

    setSaving(true);
    setNotice(null);
    try {
      await renameOrganization(name.trim());
      setDraft(null);
      setNotice({ text: 'Organization name saved.' });
    } catch (error) {
      setNotice({ text: error.message || 'Could not save the organization name.', error: true });
    } finally {
      setSaving(false);
    }
  }

  return <section className="rd-panel rd-org-details">
    <div className="rd-panel-heading"><h2>Organization details</h2></div>
    <form className="rd-form" onSubmit={save}>
      <label>Organization name
        <input value={name} onChange={event => { setDraft(event.target.value); setNotice(null); }}
          required maxLength={255} disabled={saving} aria-describedby="organization-name-help" />
      </label>
      <p id="organization-name-help">Your team sees this name across the workspace and on invitations.</p>
      {notice && <p className={notice.error ? 'rd-form-error' : 'rd-org-success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <div className="rd-org-form-actions">
        {changed && <button type="button" className="rd-secondary" disabled={saving}
          onClick={() => { setDraft(null); setNotice(null); }}>Discard changes</button>}
        <ActionButton type="submit" label="Save changes" hover="Save workspace name" pressed="Saving name…" pending="Saving…" success="Name saved" state={saving ? 'pending' : notice && !notice.error ? 'success' : undefined} disabled={!changed || !name.trim()} icon={Building2} />
      </div>
    </form>
  </section>;
}

export function OrganizationView() {
  const { user, org, renameOrganization } = useAuth();
  if (!['owner', 'admin'].includes(user?.role) || !org) return <Navigate to="/app" replace />;

  return <>
    <PageHeading title="Manage organization" description="Update your workspace identity and manage its settings." />
    <div className="rd-org-settings">
      <OrganizationName key={org.id} org={org} renameOrganization={renameOrganization} />
      <section className="rd-panel rd-account-card rd-org-overview">
        <h2><Building2 aria-hidden /> Workspace overview</h2>
        <dl>
          <div><dt>Plan</dt><dd className="capitalize">{org.subscription_tier || 'Starter'}</dd></div>
          <div><dt>Your role</dt><dd className="capitalize">{user.role}</dd></div>
          {org.created_at && <div><dt>Created</dt><dd>{formatDate(org.created_at)}</dd></div>}
        </dl>
      </section>
      <section className="rd-panel rd-org-directory">
        <div className="rd-panel-heading"><h2>Workspace settings</h2></div>
        <ul>{sections.filter(([path]) => !['/app/permissions','/app/organization/policies'].includes(path) || user.role === 'owner').map(([path, label, description, Icon]) => (
          <li key={path}><Link to={path}>
            <Icon aria-hidden /><span><strong>{label}</strong><small>{description}</small></span><ChevronRight aria-hidden />
          </Link></li>
        ))}</ul>
      </section>
    </div>
  </>;
}
