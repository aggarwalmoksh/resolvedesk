import React from 'react';
import { ActionButton } from '../ui/ActionButton';
import { Helmet } from 'react-helmet-async';
import { StatusPage } from './PublicFrame';

export default function ErrorPage() {
  return <StatusPage title="Something went wrong" description="Try reopening your workspace.">
    <Helmet><title>Something went wrong · ResolveDesk</title></Helmet>
    <ActionButton to="/app" label="Open workspace" hover="Go to dashboard" pressed="Opening workspace…" />
    <Link className="rd-secondary" to="/contact">Contact support</Link>
  </StatusPage>;
}
