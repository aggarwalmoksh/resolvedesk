import React from 'react';
import { ActionButton } from '../ui/ActionButton';
import { Helmet } from 'react-helmet-async';
import { StatusPage } from './PublicFrame';

export default function MaintenancePage() {
  return <StatusPage title="Scheduled maintenance" description="Try your workspace again in a few minutes.">
    <Helmet><title>Maintenance · ResolveDesk</title></Helmet>
    <ActionButton to="/app" label="Try workspace" hover="Check workspace" pressed="Opening workspace…" />
    <Link className="rd-secondary" to="/contact">Contact support</Link>
  </StatusPage>;
}
