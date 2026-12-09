import React from 'react';
import { ActionButton } from '../ui/ActionButton';
import { Link, NavLink } from 'react-router-dom';
import { ArrowUpRight, Bot, Building2, ChevronDown, ChevronRight, CreditCard, Flag, FolderOpen, Inbox, LayoutDashboard, LogOut, MessageSquare, PanelRight, Plus, ShieldCheck, UsersRound } from 'lucide-react';
import { CATEGORY_LABEL, PRIORITY_LABEL, initials } from '../lib/format';
import { Dropdown } from '../workspace/Dropdown';

export const destinations = [
  ['/app', 'Dashboard', LayoutDashboard],
  ['/app/inbox', 'Inbox', Inbox],
  ['/app/team', 'Team', UsersRound],
  ['/app/bots', 'Bots', Bot],
  ['/app/permissions', 'Permissions', ShieldCheck, true],
  ['/app/billing', 'Billing', CreditCard],
];

const inboxGroups = [
  ['category', 'Categories', FolderOpen, Object.entries(CATEGORY_LABEL)],
  ['priority', 'Priorities', Flag, ['urgent', 'high', 'medium', 'low', 'unset'].map(key => [key, PRIORITY_LABEL[key] || 'Unset'])],
];

function InboxShortcuts({ pathname, search }) {
  const params = new URLSearchParams(search);
  const assigned = pathname === '/app/inbox' && params.get('scope') === 'mine';

  return <div className="rd-shortcuts">{inboxGroups.map(([filter, label, Icon, options]) => (
    <details key={filter} open={assigned && params.has(filter) ? true : undefined}>
      <summary><Icon aria-hidden />{label}<ChevronDown className="rd-shortcut-chevron" aria-hidden /></summary>
      <ul>{options.map(([value, name]) => {
        const active = assigned && params.get(filter) === value;
        return <li key={value}><Link to={`/app/inbox?scope=mine&${filter}=${value}`}
          aria-current={active ? 'page' : false} className={active ? 'rd-shortcut-active' : undefined}>{name}</Link></li>;
      })}</ul>
    </details>
  ))}</div>;
}

export function WorkspaceFrame({ children, overlays, pathname, search, section, pageLabel, user, org, showNewBot, canManageOrganization, signOut, setPanel, chatOpen, onOpenChat, preview = false }) {
  const Content = preview ? 'div' : 'main';
  return <div className={preview ? 'rd-workspace rd-workspace-preview' : 'rd-workspace'}>
        <aside className="rd-sidebar">
          <div className="rd-workspace-menu">
            {preview ? (
              <span className="rd-secondary rd-profile-home"><span className="rd-brand">ResolveDesk</span><ChevronDown aria-hidden /></span>
            ) : section === 'profile' ? (
              <Link className="rd-secondary rd-profile-home" to="/app">
                <span className="rd-brand">ResolveDesk</span>
              </Link>
            ) : (
              <Dropdown title="ResolveDesk account" strategy="fixed" disabled={!user} label={<span className="rd-brand">ResolveDesk</span>}>
                {close => user && <>
                <Link className="rd-dropdown-option rd-profile-menu-link" to="/app/profile" onClick={close}>
                  <span className="rd-initial" aria-hidden>{initials(user.name || user.email || '')}</span>
                  <span className="rd-profile-menu-copy">
                    <strong>My profile</strong>
                    <small>{user.name || user.email}</small>
                  </span>
                  <ArrowUpRight aria-hidden />
                </Link>
                {canManageOrganization && <Link className="rd-dropdown-option rd-account-menu-action"
                  to="/app/organization" onClick={close}><Building2 aria-hidden /> Manage organization</Link>}
                <div className="rd-account-menu-divider" />
                <button type="button" className="rd-dropdown-option rd-account-menu-action" onClick={() => { close(); void signOut(); }}>
                  <LogOut aria-hidden /> Sign out
                </button>
              </>}
              </Dropdown>
            )}
          </div>
          <nav aria-label="Workspace">
            {destinations.filter(([, , , restricted]) => !restricted || user?.role === 'owner').map(([path, label, Icon]) => (
              preview ? <span className={path === '/app' ? 'rd-nav-current' : ''} key={path}>
                <Icon aria-hidden /><span>{label}</span>
              </span> : <NavLink end to={path} key={path} className={({ isActive }) => (isActive || (path === '/app' && section === 'insights') ? 'rd-nav-current' : '')}>
                <Icon aria-hidden /><span>{label}</span>
              </NavLink>
            ))}
          </nav>
          {preview ? <div className="rd-shortcuts">{inboxGroups.map(([key, label, Icon]) => (
            <span className="rd-preview-shortcut" key={key}><Icon aria-hidden />{label}<ChevronDown aria-hidden /></span>
          ))}</div> : user && <InboxShortcuts pathname={pathname} search={search} />}
        </aside>
        <div className="rd-workspace-content">
          <header className="rd-topbar">
            <nav className="rd-breadcrumb" aria-label="Breadcrumb">
              {preview ? <span>{org?.name}</span> : <Link to="/app">{org?.name || 'Workspace'}</Link>}
              <ChevronRight aria-hidden />
              <span aria-current="page">{pageLabel}</span>
            </nav>
            <div className="rd-top-actions">
              {preview ? <span className="rd-icon-button" aria-hidden><PanelRight /></span> : user && <button type="button" className="rd-icon-button" aria-label="Open needs attention" title="Needs attention"
                aria-haspopup="dialog" onClick={() => setPanel('attention')}><PanelRight aria-hidden /></button>}
              {user && <button type="button" className="rd-icon-button" aria-label={chatOpen ? 'Close workspace chat' : 'Ask workspace'} title={chatOpen ? 'Close workspace chat' : 'Ask workspace'}
                onClick={onOpenChat}><MessageSquare aria-hidden /></button>}
              {preview ? <span className="rd-primary"><Plus aria-hidden /> New bot</span> : showNewBot && section !== 'bots' && <ActionButton label="New bot" hover="Connect Telegram bot" pressed="Opening setup…" icon={Plus} aria-haspopup="dialog" onClick={() => setPanel('bot')} />}
            </div>
          </header>
          <Content className="rd-main">{children}</Content>
        </div>
        {overlays}
      </div>;
}
