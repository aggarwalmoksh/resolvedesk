import React, { useState, useEffect, useRef } from 'react';
import { ActionButton } from '../ui/ActionButton';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  Bot,
  ArrowUpRight,
  Zap,
} from 'lucide-react';
import { BillingPeriod, PlanCards, PlanComparison, PlanReassurance } from '../components/subscription/PlanCards';
import { ComplaintInsights } from '../components/dashboard/DashboardView';
import { WorkspaceFrame } from '../layouts/WorkspaceFrame';
import { cn } from '../lib/cn';

function createDemoComplaints() {
  const today = new Date();
  const assignees = ['Alex', 'Sam', 'Morgan'];
  const subjects = [
    ['delivery', 'Order still in transit'],
    ['billing', 'Refund status request'],
    ['product', 'Item arrived damaged'],
    ['service', 'Help updating an account'],
  ];
  return Array.from({ length: 30 }, (_, day) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - day, 12);
    return Array.from({ length: 2 + (day * 7 + day * day) % 9 }, (_, index) => {
      const assignee = (day + index) % 4;
      const [category, title] = subjects[(day + index * 3) % subjects.length];
      return {
        id: `demo-${day}-${index}`,
        created_at: date.toISOString(),
        category,
        title,
        ticket_number: `RD-${540 - day * 10 - index}`,
        status: ['pending', 'resolved', 'resolved', 'in_progress'][(day + index) % 4],
        priority: ['medium', 'low', 'high', 'urgent', 'medium'][(day + index) % 5],
        assigned_to: assignees[assignee],
        assignee: assignees[assignee] ? { name: assignees[assignee] } : null,
      };
    });
  }).flat();
}

const FEATURES = [
  {
    id: 'bots',
    title: 'Telegram Bot Hub',
    description: 'Connect multiple customer-facing Telegram bots into one synchronized queue with zero webhook hassle.',
    badge: 'Multi-Bot Sync',
    stat: 'Instant Inbound Capture',
    visual: {
      items: [
        { name: 'Support Bot', handle: '@support_desk_bot', status: 'Live', count: '142 tickets' },
        { name: 'Sales Inquiries', handle: '@orders_telli_bot', status: 'Live', count: '89 tickets' },
        { name: 'VIP Concierge', handle: '@vip_concierge_bot', status: 'Live', count: '31 tickets' },
      ],
    },
  },
  {
    id: 'routing',
    title: 'Intelligent Ticket Routing',
    description: 'Classify issues by topic and automatically route them to available agents before SLA breaches occur.',
    badge: 'Automated Dispatch',
    stat: 'SLA-Protected Queues',
    visual: {
      lanes: [
        { label: 'High Priority', tag: 'Billing', urgency: 'Urgent', color: 'danger' },
        { label: 'Technical Issue', tag: 'Product', urgency: 'Normal', color: 'brand' },
        { label: 'Delivery Delay', tag: 'Logistics', urgency: 'Normal', color: 'warning' },
      ],
    },
  },
  {
    id: 'collaboration',
    title: 'Collaborative Workspace',
    description: 'Assign conversations, leave private internal notes, and hand off threads without losing conversation history.',
    badge: 'Team Alignment',
    stat: 'Zero Collisions',
    visual: {
      members: [
        { name: 'Sarah Chen', role: 'Support Lead', tickets: 18 },
        { name: 'Marcus Bell', role: 'Operations', tickets: 12 },
        { name: 'Priya Patel', role: 'Billing Specialist', tickets: 9 },
      ],
    },
  },
  {
    id: 'analytics',
    title: 'Operational Telemetry',
    description: 'Track resolution velocity, message spikes, and customer satisfaction metrics with real-time reporting.',
    badge: 'Live Metrics',
    stat: 'Real-time Telemetry',
  },
];

export default function LandingPage() {
  const [demoComplaints] = useState(createDemoComplaints);
  const [annualBilling, setAnnualBilling] = useState(false);
  const [activeFeatureIdx, setActiveFeatureIdx] = useState(0);
  const featureSectionRef = useRef(null);

  const featureStageRef = useRef(null);

  function getFeatureScroll() {
    const section = featureSectionRef.current;
    const stage = featureStageRef.current;
    if (!section || !stage) return null;
    const stickyTop = parseFloat(getComputedStyle(stage).top) || 0;
    return {
      distance: stickyTop - section.getBoundingClientRect().top,
      travel: Math.max(1, section.offsetHeight - stage.offsetHeight),
    };
  }

  useEffect(() => {
    function syncFeature() {
      const scroll = getFeatureScroll();
      if (!scroll) return;
      const index = Math.floor(scroll.distance / scroll.travel * FEATURES.length);
      setActiveFeatureIdx(Math.max(0, Math.min(index, FEATURES.length - 1)));
    }

    syncFeature();
    window.addEventListener('scroll', syncFeature, { passive: true });
    window.addEventListener('resize', syncFeature);
    return () => {
      window.removeEventListener('scroll', syncFeature);
      window.removeEventListener('resize', syncFeature);
    };
  }, []);

  function jumpToFeature(index) {
    const scroll = getFeatureScroll();
    if (!scroll) return;
    window.scrollTo({
      top: window.scrollY - scroll.distance + (index + .5) * scroll.travel / FEATURES.length,
      behavior: 'instant',
    });
  }

  function highlightDots(event) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    const surface = event.target.closest('.rd-dot-field');
    if (!surface) return;
    const bounds = surface.getBoundingClientRect();
    surface.style.setProperty('--rd-dot-x', `${event.clientX - bounds.left}px`);
    surface.style.setProperty('--rd-dot-y', `${event.clientY - bounds.top}px`);
  }

  return (
    <div className="rd-landing min-h-screen bg-surface-0 text-text-primary selection:bg-accent-500/15 selection:text-text-primary" onPointerMove={highlightDots}>
      <Helmet>
        <title>ResolveDesk — Telegram Support, Streamlined</title>
        <meta
          name="description"
          content="Consolidate Telegram bots, customer issues, and your support operations into one synchronized workspace."
        />
      </Helmet>

      {/* Navigation Header — Crisp, NO theme toggle */}
      <header className="sticky top-0 z-40 border-b border-border-default glass-nav">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link to="/" className="rd-brand">ResolveDesk</Link>

          <nav className="hidden items-center gap-7 text-sm text-text-secondary md:flex font-medium">
            <a href="#features" className="transition hover:text-text-primary">Features</a>
            <a href="#how-it-works" className="transition hover:text-text-primary">Workflow</a>
            <a href="#pricing" className="transition hover:text-text-primary">Pricing</a>
            <Link to="/contact" className="transition hover:text-text-primary">Enterprise</Link>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              to="/app/sign-in"
              className="text-sm font-medium text-text-secondary hover:text-text-primary transition px-3 py-2 min-h-[44px] flex items-center"
            >
              Sign in
            </Link>
            {/* 10% Coral Accent CTA Button */}
            <ActionButton to="/app/sign-up" className="btn btn-primary btn-sm min-h-[40px] px-4 shadow-sm"
              label="Start Free" hover="Sign up" pressed="Opening…" />
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="rd-dot-field relative overflow-hidden pt-20 pb-20 md:pt-28 md:pb-28 border-b border-border-default">
        <div className="relative mx-auto max-w-6xl px-5 sm:px-8 text-center">
          {/* Specific Headline — NO sloppy badges, NO italics */}
          <h1 className="text-4xl sm:text-6xl font-semibold tracking-tight text-text-primary text-balance leading-[1.12] max-w-4xl mx-auto">
            Turn Telegram chats into clear resolutions.
          </h1>

          {/* Subtitle */}
          <p className="mt-5 text-base sm:text-lg text-text-secondary leading-relaxed text-balance max-w-3xl mx-auto">
            Route Telegram complaints into one shared inbox—assign teammates and resolve every ticket.
          </p>

          {/* Hero CTAs: Primary (Coral 10%) + Secondary (Teal/Stone) */}
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
            <ActionButton to="/app/sign-up" className="btn btn-primary min-h-[46px] px-6 text-sm font-medium shadow-sm"
              label="Get Started Free" hover="Create free workspace" pressed="Opening sign-up…" />
            <a
              href="#features"
              className="btn btn-secondary min-h-[46px] px-5 text-sm font-medium"
            >
              Explore Features
            </a>
          </div>

          <section className="rd-panel rd-demo mt-16 mx-auto max-w-5xl text-left" aria-label="Interactive ResolveDesk demo">
            <header><Activity aria-hidden /> ResolveDesk demo</header>
            <WorkspaceFrame preview section="insights" pageLabel="Dashboard" org={{ name: 'Sample workspace' }} user={{ role: 'owner' }}>
              <div className="rd-page"><ComplaintInsights complaints={demoComplaints} all demo /></div>
            </WorkspaceFrame>
          </section>
        </div>
      </section>

      <section id="features" ref={featureSectionRef}
        className="relative rd-feature-showcase" style={{ '--rd-feature-count': FEATURES.length }}>
        <div ref={featureStageRef} className="rd-feature-stage rd-dot-field sticky w-full flex flex-col justify-center border-b border-border-default bg-surface-0">
          <div className="mx-auto max-w-6xl px-5 sm:px-8 w-full py-10">
            {/* Top Indicator */}
            <div className="flex items-center justify-between border-b border-border-default pb-4 mb-8">
              <div>
                <span className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                  Engineered Capabilities
                </span>
                <h2 className="text-xl sm:text-2xl font-semibold text-text-primary mt-1">
                  Features that give your team clarity
                </h2>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-xs text-text-secondary">
                <span className="tabular font-medium text-brand-600">
                  {activeFeatureIdx + 1}
                </span>
                <span>/</span>
                <span className="tabular">{FEATURES.length}</span>
              </div>
            </div>

            {/* Split: Feature Text (Left) + Interactive Visual (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              {/* Left Column: Feature Description */}
              <div className="lg:col-span-5 space-y-6">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeFeatureIdx}
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="space-y-4"
                  >
                    <span className="badge badge-brand text-xs">
                      {FEATURES[activeFeatureIdx].badge}
                    </span>

                    <h3 className="text-2xl sm:text-3xl font-semibold text-text-primary tracking-tight">
                      {FEATURES[activeFeatureIdx].title}
                    </h3>

                    <p className="text-sm sm:text-base text-text-secondary leading-relaxed">
                      {FEATURES[activeFeatureIdx].description}
                    </p>

                    <div className="pt-2 flex items-center gap-2 text-xs font-semibold text-brand-600">
                      <Activity className="h-4 w-4" strokeWidth={1.5} />
                      <span>{FEATURES[activeFeatureIdx].stat}</span>
                    </div>
                  </motion.div>
                </AnimatePresence>

                {/* Stepper Dots */}
                <div className="flex gap-2 pt-4">
                  {FEATURES.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => jumpToFeature(idx)}
                      aria-current={idx === activeFeatureIdx ? 'step' : undefined}
                      className={cn(
                        'h-1.5 rounded-full transition-all duration-200',
                        idx === activeFeatureIdx
                          ? 'w-8 bg-brand-500'
                          : 'w-2 bg-border-strong hover:bg-text-tertiary'
                      )}
                      aria-label={`Jump to feature ${idx + 1}`}
                    />
                  ))}
                </div>
              </div>

              {/* Right Column: Visual Stage */}
              <div className="lg:col-span-7">
                <div className="card p-6 sm:p-8 bg-surface-1 border border-border-default min-h-[340px] flex items-center justify-center shadow-md">
                  <AnimatePresence mode="wait">
                    {/* Visual 1: Bots */}
                    {activeFeatureIdx === 0 && (
                      <motion.div
                        key="bot-visual"
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full space-y-3"
                      >
                        {FEATURES[0].visual.items.map((bot, i) => (
                          <div
                            key={i}
                            className="p-3.5 rounded-[var(--radius-md)] border border-border-default bg-surface-0 flex items-center justify-between"
                          >
                            <div className="flex items-center gap-3">
                              <Bot className="h-5 w-5 text-brand-500" strokeWidth={1.5} />
                              <div>
                                <p className="text-sm font-medium text-text-primary">{bot.name}</p>
                                <p className="text-xs font-mono text-text-tertiary">{bot.handle}</p>
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="badge badge-success text-[10px]">{bot.status}</span>
                              <p className="text-xs font-mono text-text-secondary mt-1">{bot.count}</p>
                            </div>
                          </div>
                        ))}
                      </motion.div>
                    )}

                    {/* Visual 2: Routing */}
                    {activeFeatureIdx === 1 && (
                      <motion.div
                        key="routing-visual"
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full space-y-3"
                      >
                        {FEATURES[1].visual.lanes.map((lane, i) => (
                          <div
                            key={i}
                            className="p-3.5 rounded-[var(--radius-md)] border border-border-default bg-surface-0 flex items-center justify-between"
                          >
                            <div className="flex items-center gap-3">
                              <Zap className="h-5 w-5 text-brand-500" strokeWidth={1.5} />
                              <div>
                                <p className="text-sm font-medium text-text-primary">{lane.label}</p>
                                <p className="text-xs text-text-tertiary">Category: {lane.tag}</p>
                              </div>
                            </div>
                            <span className={cn('badge', lane.color === 'danger' ? 'badge-danger' : lane.color === 'warning' ? 'badge-warning' : 'badge-brand')}>
                              {lane.urgency}
                            </span>
                          </div>
                        ))}
                      </motion.div>
                    )}

                    {/* Visual 3: Collaboration */}
                    {activeFeatureIdx === 2 && (
                      <motion.div
                        key="collab-visual"
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full space-y-3"
                      >
                        {FEATURES[2].visual.members.map((m, i) => (
                          <div
                            key={i}
                            className="p-3.5 rounded-[var(--radius-md)] border border-border-default bg-surface-0 flex items-center justify-between"
                          >
                            <div className="flex items-center gap-3">
                              <div className="h-8 w-8 rounded-full bg-brand-100 text-brand-600 flex items-center justify-center text-xs font-medium">
                                {m.name[0]}
                              </div>
                              <div>
                                <p className="text-sm font-medium text-text-primary">{m.name}</p>
                                <p className="text-xs text-text-tertiary">{m.role}</p>
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="text-xs font-mono text-text-secondary">{m.tickets} active</span>
                            </div>
                          </div>
                        ))}
                      </motion.div>
                    )}

                    {/* Visual 4: Analytics — Real, Rich Telemetry Graph */}
                    {activeFeatureIdx === 3 && (
                      <motion.div
                        key="analytics-visual"
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full space-y-4"
                      >
                        <div className="flex items-center justify-between border-b border-border-default pb-3">
                          <div>
                            <p className="text-xs font-semibold text-text-primary">Resolution Speed</p>
                            <p className="text-[11px] text-text-tertiary">Real-time Telegram SLA telemetry</p>
                          </div>
                          <span className="badge badge-success text-[10px]">98.6% On-Time</span>
                        </div>

                        {/* Rich SVG Telemetry Chart */}
                        <div className="relative h-32 w-full pt-1">
                          <svg className="w-full h-full overflow-visible" viewBox="0 0 300 100" preserveAspectRatio="none">
                            <defs>
                              <linearGradient id="telemetryGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="var(--brand-500)" stopOpacity="0.25" />
                                <stop offset="100%" stopColor="var(--brand-500)" stopOpacity="0.0" />
                              </linearGradient>
                            </defs>
                            {/* Subtle grid lines */}
                            <line x1="0" y1="25" x2="300" y2="25" stroke="var(--border-subtle)" strokeDasharray="3 3" />
                            <line x1="0" y1="50" x2="300" y2="50" stroke="var(--border-subtle)" strokeDasharray="3 3" />
                            <line x1="0" y1="75" x2="300" y2="75" stroke="var(--border-subtle)" strokeDasharray="3 3" />

                            {/* Filled Area */}
                            <path
                              d="M 0 75 Q 50 65, 100 45 T 200 30 T 300 15 L 300 100 L 0 100 Z"
                              fill="url(#telemetryGrad)"
                            />
                            {/* Line */}
                            <path
                              d="M 0 75 Q 50 65, 100 45 T 200 30 T 300 15"
                              fill="none"
                              stroke="var(--brand-500)"
                              strokeWidth="2.5"
                              strokeLinecap="round"
                            />
                            {/* Data points */}
                            <circle cx="100" cy="45" r="3.5" fill="var(--surface-1)" stroke="var(--brand-500)" strokeWidth="2" />
                            <circle cx="200" cy="30" r="3.5" fill="var(--surface-1)" stroke="var(--brand-500)" strokeWidth="2" />
                            <circle cx="300" cy="15" r="3.5" fill="var(--brand-500)" stroke="var(--surface-1)" strokeWidth="2" />
                          </svg>
                        </div>

                        {/* Metric stats row */}
                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border-default text-xs">
                          <div className="p-2 rounded-[var(--radius-sm)] bg-surface-0 border border-border-default">
                            <p className="text-[10px] text-text-tertiary">Avg Response</p>
                            <p className="font-semibold text-text-primary mt-0.5">3m 42s</p>
                          </div>
                          <div className="p-2 rounded-[var(--radius-sm)] bg-surface-0 border border-border-default">
                            <p className="text-[10px] text-text-tertiary">Peak Inbound</p>
                            <p className="font-semibold text-text-primary mt-0.5">240 / hr</p>
                          </div>
                          <div className="p-2 rounded-[var(--radius-sm)] bg-surface-0 border border-border-default">
                            <p className="text-[10px] text-text-tertiary">CSAT Score</p>
                            <p className="font-semibold text-brand-600 mt-0.5">4.9 / 5.0</p>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Policy RAG Evaluation Proof */}
      <section aria-labelledby="rag-eval-heading" className="rd-dot-field relative py-20 border-b border-border-default">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8">
            <div>
              <span className="text-xs font-medium text-text-tertiary uppercase tracking-wider">
                Policy Assistant Benchmarks
              </span>
              <h2 id="rag-eval-heading" className="text-2xl sm:text-3xl font-semibold tracking-tight text-text-primary mt-1">
                Grounded policy retrieval, measured
              </h2>
            </div>
            <p className="text-sm text-text-secondary max-w-md">
              Measured across 27 English &amp; Hinglish support queries spanning the active workspace and 18-section SOP corpus in local fallback mode.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 rounded-[var(--radius-lg)] border border-border-default bg-surface-1 divide-y lg:divide-y-0 lg:divide-x divide-border-default overflow-hidden">
            <div className="p-6">
              <div className="text-xs font-medium text-text-secondary">Recall@3</div>
              <div className="mt-2 text-3xl font-medium tracking-tight text-text-primary tabular">
                96.3%
              </div>
              <p className="mt-2 text-xs text-text-tertiary leading-relaxed">
                Target section in top 3 across 27 queries · 93.3% on 18-section corpus
              </p>
            </div>

            <div className="p-6">
              <div className="text-xs font-medium text-text-secondary">MRR</div>
              <div className="mt-2 text-3xl font-medium tracking-tight text-text-primary tabular">
                0.87
              </div>
              <p className="mt-2 text-xs text-text-tertiary leading-relaxed">
                Mean reciprocal rank across 27 queries · 0.83 on 18-section corpus
              </p>
            </div>

            <div className="p-6">
              <div className="text-xs font-medium text-text-secondary">Faithfulness</div>
              <div className="mt-2 text-3xl font-medium tracking-tight text-brand-500 tabular">
                88.9%
              </div>
              <p className="mt-2 text-xs text-text-tertiary leading-relaxed">
                Grounded citation alignment across all 27 evaluated queries
              </p>
            </div>

            <div className="p-6">
              <div className="text-xs font-medium text-text-secondary">F1 Score</div>
              <div className="mt-2 text-3xl font-medium tracking-tight text-text-primary tabular">
                0.58
              </div>
              <p className="mt-2 text-xs text-text-tertiary leading-relaxed">
                Token-level answer F1 across 27 queries in deterministic fallback
              </p>
            </div>

            <div className="p-6">
              <div className="text-xs font-medium text-text-secondary">p95 Latency</div>
              <div className="mt-2 text-3xl font-medium tracking-tight text-text-primary tabular">
                4.9 ms
              </div>
              <p className="mt-2 text-xs text-text-tertiary leading-relaxed">
                95th-percentile in-process retrieval &amp; fallback synthesis time
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How it Works / Workflow Steps */}
      <section id="how-it-works" className="rd-dot-field relative py-24 border-b border-border-default">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <p className="text-xs font-medium text-brand-500">
                Workflow
              </p>
              <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-text-primary text-balance mt-2">
                Ready in three simple steps
              </h2>
              <p className="text-sm sm:text-base text-text-secondary leading-relaxed mt-4 max-w-md">
                No custom coding required. Link your bot token and start triaging customer messages immediately.
              </p>
              <div className="mt-7">
                <ActionButton
                  to="/app/sign-up"
                  className="btn btn-secondary min-h-[44px] px-5 text-sm font-medium"
                  label="Connect your first bot"
                  hover="Start setup"
                  pressed="Opening…"
                />
              </div>
            </div>

            <ol className="lg:col-span-7 border-y border-border-default divide-y divide-border-default">
              {[
                {
                  step: '01',
                  title: 'Paste your bot token',
                  detail: '@BotFather webhook',
                  desc: 'Generate a token with @BotFather and paste it into ResolveDesk to verify and subscribe to live updates automatically.',
                },
                {
                  step: '02',
                  title: 'Invite your support team',
                  detail: 'Role-based access',
                  desc: 'Assign admin or agent permissions so incoming tickets get claimed cleanly without duplicate replies or collisions.',
                },
                {
                  step: '03',
                  title: 'Reply directly from the inbox',
                  detail: 'Two-way Telegram sync',
                  desc: 'Respond to customer Telegram threads, leave private internal notes, and close resolved tickets from one console.',
                },
              ].map((s) => (
                <li
                  key={s.step}
                  className="py-7 sm:py-8 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-6 items-baseline"
                >
                  <span className="sm:col-span-2 font-mono text-sm font-medium tabular text-brand-500">
                    {s.step}
                  </span>
                  <div className="sm:col-span-10 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <h3 className="text-lg font-semibold tracking-tight text-text-primary">
                        {s.title}
                      </h3>
                      <span className="font-mono text-xs text-text-tertiary">
                        {s.detail}
                      </span>
                    </div>
                    <p className="text-sm text-text-secondary leading-relaxed">
                      {s.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* =====================================================================
          PRICING TIERS
          Shared plan cards
      */}
      <section id="pricing" className="rd-dot-field relative py-24 border-b border-border-default bg-surface-0">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="rd-pricing-heading">
            <div><h2>Plans for your support desk</h2><p>Choose the right capacity for your Telegram channels and team.</p></div>
            <BillingPeriod annual={annualBilling} onChange={setAnnualBilling} />
          </div>
          <PlanCards annual={annualBilling} renderAction={plan => {
            const contact = plan.custom;
            if (plan.id === 'growth') return <ActionButton to={`/app/sign-up?period=${annualBilling ? 'annual' : 'monthly'}`}
              label={annualBilling ? 'Choose annual Growth' : 'Choose monthly Growth'} hover="Set up Growth" pressed="Opening sign-up…" />;
            return <Link className="rd-secondary" to={contact ? '/contact' : '/app/sign-up'}>
              {contact ? 'Contact sales for a quote' : 'Get started free'}
            </Link>;
          }} />
          <div className="rd-landing-plan-details">
            <PlanReassurance />
            <PlanComparison />
          </div>
        </div>
      </section>

      {/* Final Action Call */}
      <section className="rd-dot-field relative py-20 bg-surface-1 text-center">
        <div className="mx-auto max-w-3xl px-5">
          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-text-primary">
            Ready to organize your Telegram support?
          </h2>
          <p className="mt-3 text-sm text-text-secondary max-w-md mx-auto">
            Set up your workspace in under two minutes. No migrations, no disruption to active bots.
          </p>
          <div className="mt-8 flex justify-center">
            <ActionButton to="/app/sign-up" className="btn btn-primary px-7 min-h-[46px] text-sm font-medium shadow-sm"
              label="Create Your Workspace" hover="Start workspace setup" pressed="Opening sign-up…" />
          </div>
        </div>
      </section>

      <footer className="rd-landing-footer">
        <div className="rd-footer-inner">
          <div className="rd-footer-content">
            <div className="rd-footer-identity">
              <Link className="rd-brand" to="/">ResolveDesk</Link>
              <p>One inbox for Telegram support. Bring your bots, tickets, and team together.</p>
              <Link className="rd-footer-contact" to="/contact">Get support <ArrowUpRight aria-hidden /></Link>
            </div>
            <nav className="rd-footer-nav" aria-label="Footer">
              <div>
                <h2>Product</h2>
                <ul>
                  <li><a href="#features">Features</a></li>
                  <li><a href="#how-it-works">How it works</a></li>
                  <li><a href="#pricing">Pricing</a></li>
                </ul>
              </div>
              <div>
                <h2>Workspace</h2>
                <ul>
                  <li><Link to="/app/sign-in">Sign in</Link></li>
                  <li><Link to="/app/sign-up">Create workspace</Link></li>
                </ul>
              </div>
              <div>
                <h2>Legal</h2>
                <ul>
                  <li><Link to="/privacy">Privacy policy</Link></li>
                  <li><Link to="/terms">Terms of service</Link></li>
                  <li><Link to="/refund">Refund policy</Link></li>
                </ul>
              </div>
            </nav>
          </div>
          <div className="rd-footer-bottom"><small>© {new Date().getFullYear()} ResolveDesk</small></div>
        </div>
      </footer>
    </div>
  );
}
