import { supabase } from './db/supabase.js';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import policyRoutes from './routes/policyRoutes.js';
import ticketAssist from './routes/ticketAssist.js';
import { startPolicyIndexer } from './ai/policyRetrieval.js';
import { startRefundReviews } from './ai/refundReview.js';
import express from 'express';
import { startTriageWorker } from './ai/triageWorker.js';
import { clerkMiddleware } from '@clerk/express';
import {
  PORT,
  PUBLIC_BASE_URL,
  SUPABASE_URL,
  CORS_ORIGINS,
  CLERK_SECRET_KEY,
  CLERK_PUBLISHABLE_KEY,
  LOCAL_DEMO,
  IS_CLERK_CONFIGURED,
  IS_SUPABASE_CONFIGURED,
} from './config.js';

// Route imports
import organizationRoutes from './routes/organizationRoutes.js';
import authRoutes from './routes/authRoutes.js';
import botRoutes from './routes/botRoutes.js';
import complaintRoutes from './routes/complaintRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import subscriptionRoutes from './routes/subscriptionRoutes.js';
import { telegramWorkerReady, wakeTelegramWorker } from './services/telegramWorker.js';
import { startTelegramPoller } from './services/telegramPoller.js';
import workspaceEvents from './routes/workspaceEvents.js';
import webhookRoutes from './routes/webhookRoutes.js';
import featureFlagsRoutes from './routes/featureFlags.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '../../frontend');
const FRONTEND_DIST = path.join(FRONTEND_DIR, 'dist');

if (!LOCAL_DEMO && (!IS_CLERK_CONFIGURED || !supabase)) {
  throw new Error('Configure Clerk and Supabase before starting ResolveDesk.');
}

const app = express();

// Body Parser
app.use(express.json());

// Native CORS middleware (enables smooth frontend integration)
app.use((req, res, next) => {
  const origin = req.get('origin')?.replace(/\/$/, '');
  const isDev = process.env.NODE_ENV !== 'production';
  if (origin && (CORS_ORIGINS.includes(origin) || (isDev && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)))) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, Idempotency-Key, X-Telegram-Bot-Api-Secret-Token');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.get('/ready', (req, res) => {
  const ready = !supabase || telegramWorkerReady();
  res.set('Cache-Control', 'no-store');
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' });
});

// Policy rollouts have their own readiness check so existing workers can keep serving.
app.get('/ready/policies', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!supabase) return res.json({ status: 'ready', mode: 'memory' });
  try {
    const [heads, search] = await Promise.all([
      supabase.from('workspace_policy_heads').select('published_version,published_audience').limit(0),
      supabase.rpc('search_workspace_policies', { p_org: null, p_audience: 'staff', p_query: 'readiness' }),
    ]);
    if (!heads.error && !search.error) return res.json({ status: 'ready' });
  } catch {
    // A missing client or unavailable database affects only this readiness signal.
  }
  res.status(503).json({ status: 'not_ready' });
});

if (IS_CLERK_CONFIGURED) {
  app.use(clerkMiddleware({
    secretKey: CLERK_SECRET_KEY,
    publishableKey: CLERK_PUBLISHABLE_KEY
  }));
}

// Health check & API Discovery endpoint
app.get(['/api', '/api/health'], (req, res) => {
  res.json({
    status: 'ok',
    service: 'ResolveDesk SaaS Backend API',
    version: '2.0.0',
    endpoints: {
      auth: '/api/auth (onboard-business, complete-invitation, me)',
      bots: '/api/bots (list, link, unlink, sync)',
      complaints: '/api/complaints (list, detail, status, assign, category, reply)',
      dashboard: '/api/dashboard (stats, categories, trends)',
      team: '/api/team (members, invite, accept-invite, permissions)',
      subscription: '/api/subscription (plans, upgrade)',
      telegramWebhook: '/telegram/webhook'
    },
    state: {
      persistence: supabase ? 'Supabase' : 'In-memory (seeded from db.json)',
      authentication: IS_CLERK_CONFIGURED && !LOCAL_DEMO ? 'Clerk' : 'Demo session'
    }
  });
});

// API Routes
app.use('/api/workspace-events', workspaceEvents);
app.use('/api/auth', authRoutes);
app.use('/api/ai', ticketAssist);
app.use('/api/policies', policyRoutes);
app.use('/api/organization', organizationRoutes);
app.use('/api/bots', botRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/features', featureFlagsRoutes);

// Telegram Webhook Routes (Dynamic per bot and legacy default)
app.use('/telegram', webhookRoutes);

// 404 handler for unmatched API / Telegram routes
app.use(['/api', '/telegram'], (req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Mount Frontend (Vite middleware in development, static dist in production)
async function mountFrontend() {
  if (process.env.NODE_ENV !== 'production') {
    const frontendRequire = createRequire(path.join(FRONTEND_DIR, 'package.json'));
    const vitePkgPath = frontendRequire.resolve('vite/package.json');
    const vitePkg = JSON.parse(fs.readFileSync(vitePkgPath, 'utf8'));
    const importRel = vitePkg.exports?.['.']?.import?.default || vitePkg.exports?.['.']?.import || vitePkg.main || 'dist/node/index.js';
    const viteEntry = pathToFileURL(path.resolve(path.dirname(vitePkgPath), importRel)).href;
    const { createServer: createViteServer } = await import(viteEntry);
    const { default: rawViteConfig } = await import(pathToFileURL(path.join(FRONTEND_DIR, 'vite.config.js')).href);
    const viteConfig = typeof rawViteConfig === 'function'
      ? await rawViteConfig({ mode: 'development', command: 'serve' })
      : rawViteConfig;
    const vite = await createViteServer({
      ...viteConfig,
      root: FRONTEND_DIR,
      configFile: false,
      cacheDir: path.join(os.tmpdir(), `.vite-resolvedesk-${typeof process.getuid === 'function' ? process.getuid() : 'dev'}`),
      server: {
        ...(viteConfig?.server || {}),
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(FRONTEND_DIST)) {
    app.use(express.static(FRONTEND_DIST));
    app.get('*', (req, res) => {
      res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
    });
  }
}

await mountFrontend();

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  const isProduction = process.env.NODE_ENV === 'production';
  res.status(err.statusCode || 500).json({
    error: isProduction ? 'Internal server error' : (err.message || 'Internal server error'),
    ...(isProduction ? {} : { details: err.errors?.map(item => item.message || item.code) })
  });
});

const server = app.listen(PORT, '0.0.0.0', async () => {
  console.log(`\n=============================================================`);
  console.log(`🚀 ResolveDesk running on http://0.0.0.0:${PORT}`);
  console.log(`🤖 Telegram Webhook Endpoint: http://localhost:${PORT}/telegram/webhook`);
  if (PUBLIC_BASE_URL) {
    console.log(`🌐 Public Webhook URL     : ${PUBLIC_BASE_URL.replace(/\/+$/, '')}/telegram/webhook`);
  }
  console.log(`⚡ Persistence             : ${supabase ? `Supabase (${SUPABASE_URL})` : 'In-memory mock store (db.json)'}`);
  console.log(`🔐 Authentication          : ${IS_CLERK_CONFIGURED && !LOCAL_DEMO ? 'Clerk' : 'Local demo session'}`);
  console.log(`=============================================================`);
});

const workerInterval = setInterval(wakeTelegramWorker, 2000);
workerInterval.unref();
let stopIndexer;
server.on('listening', () => { stopIndexer = startPolicyIndexer(); });
let stopRefundReviews;
server.on('listening', () => { stopRefundReviews = startRefundReviews(); });
server.on('listening', wakeTelegramWorker);
let stopTriageWorker = () => {};
server.on('listening', () => { stopTriageWorker = startTriageWorker(); });
let stopTelegramPoller = () => {};
server.on('listening', () => { stopTelegramPoller = startTelegramPoller(); });
server.on('close', () => {
  clearInterval(workerInterval);
  stopIndexer?.();
  stopRefundReviews?.();
  stopTriageWorker();
  stopTelegramPoller();
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ [Server] Port ${PORT} is already occupied by another process.`);
    process.exit(1);
  } else {
    throw err;
  }
});

export default app;
