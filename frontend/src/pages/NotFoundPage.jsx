import React from 'react';
import { ActionButton } from '../ui/ActionButton';
import { Helmet } from 'react-helmet-async';
import { StatusPage } from './PublicFrame';

export default function NotFoundPage() {
  return <StatusPage title="Page not found" description="This link may have changed or the page may have moved.">
    <Helmet><title>Page not found · ResolveDesk</title></Helmet>
    <ActionButton to="/app" label="Open workspace" hover="Go to dashboard" pressed="Opening workspace…" />
    <Link className="rd-secondary" to="/">Back to home</Link>
  </StatusPage>;
}
