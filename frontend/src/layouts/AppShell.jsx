import React, { Suspense, useState, useCallback } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { ComplaintDetailSheet } from '../components/complaints/ComplaintDetailModal';
import { AuthScreen } from '../components/auth/AuthScreen';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { AttentionQueue } from '../components/dashboard/AttentionQueue';
import { ConnectBotDialog } from '../components/bots/ConnectBotDialog';
import { WorkspaceChat } from '../components/dashboard/WorkspaceChat';
import { ease, WorkspaceDialog, WorkspaceSkeleton } from '../workspace/controls';
import { WorkspaceFrame, destinations } from './WorkspaceFrame';
import '../workspace/workspace.css';

export function AppShell() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user, org, loading: authLoading, isSignedIn, signingOut, authError, refresh, can, signOut } = useAuth();
  const { selectedComplaint, setSelectedComplaintId, loading, complaints, complaintError } = useData();
  const reduce = useReducedMotion();
  const [panel, setPanel] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const segment = pathname.split('/')[2];
  const section = segment === 'dashboard' ? 'insights' : segment || 'insights';
  const pageLabel = section === 'insights' ? 'Dashboard' : section === 'organization' ? 'Manage organization' : destinations.find(([path]) => path === pathname)?.[1] || 'Account';
  const showNewBot = user && can('can_manage_bots');
  const canManageOrganization = ['owner', 'admin'].includes(user?.role);
  const onNavigateTab = (tab) => navigate(`/app/${({ dashboard: 'insights', complaints: 'inbox', subscription: 'billing' })[tab] || tab}`);

  const openChat = useCallback(() => setChatOpen(true), []);
  const closeChat = useCallback(() => setChatOpen(false), []);

  if (signingOut) return <div className="rd-auth-transition" />;
  if (authLoading && !isSignedIn) return <AuthScreen />;
  if (authLoading) return (
    <main className="rd-auth-transition" role="status">
      <span className="rd-brand">ResolveDesk</span>
      <h1>Checking your workspace<span aria-hidden="true">...</span></h1>
      <span className="rd-auth-transition-progress" aria-hidden="true" />
    </main>
  );
  if (!user && !authError) return <AuthScreen />;
  if (user && /^\/app\/sign-(?:in|up)(?:\/|$)/.test(pathname)) {
    const period = new URLSearchParams(search).get('period');
    return <Navigate to={period === 'monthly' || period === 'annual' ? `/app/billing?period=${period}` : '/app'} replace />;
  }

  return (
    <MotionConfig reducedMotion="user">
        <WorkspaceFrame {...{ pathname, search, section, pageLabel, user, org, showNewBot, canManageOrganization, signOut, setPanel, chatOpen, onOpenChat: openChat }} overlays={<>
        {user && panel === 'attention' && <WorkspaceDialog title="Needs attention" drawer onClose={() => setPanel(null)}>
          {loading ? <WorkspaceSkeleton page="inbox" /> : complaintError ? <p className="rd-attention-error" role="alert">Couldn't load the latest complaints.</p>
            : <AttentionQueue complaints={complaints} user={user} onSelect={id => {
              setPanel(null);
              setSelectedComplaintId(id);
            }} />}
        </WorkspaceDialog>}
        {panel === 'bot' && showNewBot && <ConnectBotDialog onClose={() => setPanel(null)} />}
        {chatOpen && user && <WorkspaceDialog title="Ask your workspace" drawer onClose={closeChat}>
          <WorkspaceChat key={org?.id} onClose={closeChat} />
        </WorkspaceDialog>}
        {panel === 'bot' && showNewBot && <ConnectBotDialog onClose={() => setPanel(null)} />}
        <ComplaintDetailSheet complaint={selectedComplaint} open={Boolean(selectedComplaint)} onClose={() => setSelectedComplaintId(null)} />
        </>}>
            <Suspense fallback={<WorkspaceSkeleton page={section} />}>
              {authError && <div className="rd-notice" role="alert">
                {authError} <button type="button" onClick={refresh}>Retry</button>
              </div>}
              {user && loading ? <WorkspaceSkeleton page={section} /> : user && (
                <motion.div key={pathname} className="rd-page"
                  initial={reduce ? false : { opacity: 0, y: 8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.25, ease }}>
                  <Outlet context={{ onNavigateTab, onSelectComplaint: setSelectedComplaintId }} />
                </motion.div>
              )}
            </Suspense>
        </WorkspaceFrame>
    </MotionConfig>
  );
}