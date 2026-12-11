import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAN_CATALOG } from '../../../shared/plans.js';
import { splitPolicySections } from '../../../shared/policySections.js';
import { fingerprintToken, protectBotToken } from '../services/botSecrets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_JSON_PATH = path.resolve(__dirname, '../../.data/db.json');

const [starter, growth] = PLAN_CATALOG;
export const PLANS = {
  starter,
  growth,
  scale: { id: 'scale', name: 'Business', currency: '₹', price_monthly: 999, max_bots: 10, max_members: 25 },
  enterprise: { id: 'enterprise', name: 'Business', currency: '₹', price_monthly: 999, max_bots: 10, max_members: 25 },
};

export const DEFAULT_PERMISSIONS = {
  owner: { can_reply: true, can_stop_ai: true, can_update_status: true, can_assign: true, can_manage_team: true, can_manage_bots: true, can_view_analytics: true },
  admin: { can_reply: true, can_stop_ai: true, can_update_status: true, can_assign: true, can_manage_team: true, can_manage_bots: true, can_view_analytics: true },
  agent: { can_reply: true, can_stop_ai: false, can_update_status: true, can_assign: false, can_manage_team: false, can_manage_bots: false, can_view_analytics: true },
};

function loadSeedData() {
  try {
    const raw = fs.readFileSync(DB_JSON_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {
      organizations: [],
      users: [],
      bots: [],
      customers: [],
      complaints: [],
      complaint_messages: [],
      invitations: [],
    };
  }
}

function dedupeById(items) {
  const seen = new Map();
  for (const item of items || []) {
    if (item?.id) seen.set(item.id, item);
  }
  return [...seen.values()];
}

class MockStore {
  constructor() {
    const seed = loadSeedData();
    this.organizations = dedupeById(seed.organizations).map(org =>
      org.id === 'a8a8ab80-473b-448f-b813-43fedf55794c' && org.name === '+918837657794 Workspace'
        ? { ...org, name: 'ResolveDesk Demo Workspace' }
        : { ...org }
    );

    this.users = dedupeById(seed.users).map(user => {
      const { password_hash, ...rest } = user;
      const permissions = {
        ...(DEFAULT_PERMISSIONS[user.role] || DEFAULT_PERMISSIONS.agent),
        ...(user.permissions || {}),
      };
      if (user.id === '2e07b78a-f770-4832-9a15-7c71594bc733') {
        return {
          ...rest,
          clerk_user_id: user.clerk_user_id || 'demo_owner_1',
          email: user.email || 'owner@resolvedesk.demo',
          permissions,
        };
      }
      return {
        ...rest,
        clerk_user_id: user.clerk_user_id || `demo_${user.id.slice(0, 8)}`,
        permissions,
      };
    });

    this.bots = dedupeById(seed.bots).map(bot => {
      const rawToken = bot.bot_token || '';
      if (rawToken && !rawToken.startsWith('v1.')) {
        return {
          ...bot,
          ...protectBotToken(rawToken, { org_id: bot.org_id, id: bot.id }),
        };
      }
      return { ...bot };
    });

    this.customers = dedupeById(seed.customers);
    this.complaints = dedupeById(seed.complaints).map(c => ({
      ...c,
      assigned_to: c.assigned_to || null,
      collaborator_ids: Array.isArray(c.collaborator_ids) ? c.collaborator_ids : [],
      isolation_review_required: Boolean(c.isolation_review_required),
    }));
    this.complaint_messages = dedupeById(seed.complaint_messages).map(m => ({
      ...m,
      org_id: m.org_id || this.complaints.find(c => c.id === m.complaint_id)?.org_id || null,
    }));
    this.invitations = dedupeById(seed.invitations);
    this.revisions = new Map();
    this.telegramInbox = [];

    const demoOrgId = 'a8a8ab80-473b-448f-b813-43fedf55794c';
    this.policies = [
      {
        org_id: demoOrgId,
        policy_id: '11111111-1111-4111-8111-111111111111',
        version: 1,
        title: 'Refund & Cancellation Policy',
        body: [
          '## 1. Eligibility & Damaged Items',
          'Customers are eligible for a full refund or free replacement within 7 days of delivery if the order arrived damaged, incomplete, or delayed beyond 48 hours of the promised window.',
          '',
          '## 2. Duplicate Charges',
          'Duplicate charges are refunded automatically within 24 hours of verifying the transaction ID, or within 3–5 business days if manual bank reconciliation is required.',
          '',
          '## 3. Refund Settlement Timelines',
          '- Store Credit / Wallet: Credited immediately upon approval.',
          '- UPI & Digital Wallets: 24 to 48 business hours after approval.',
          '- Debit / Credit Cards & Net Banking: 5 to 7 business days depending on the issuing bank settlement cycle.',
        ].join('\n'),
        audience: 'customer',
        status: 'published',
        published_version: 1,
        published_audience: 'customer',
        updated_at: new Date().toISOString(),
      },
      {
        org_id: demoOrgId,
        policy_id: '22222222-2222-4222-8222-222222222222',
        version: 1,
        title: 'Escalation & SLA Guidelines',
        body: [
          '## 1. First-Response & Resolution SLAs',
          'Urgent billing and damaged product tickets must be acknowledged within 15 minutes (resolution or escalation within 2 hours). High-priority tickets require first response within 1 hour, and standard medium-priority tickets within 4 business hours.',
          '',
          '## 2. Refund Approval Limits',
          'Agents may approve verified refunds up to ₹2,000 (after verifying order ID and settled payment); amounts above ₹2,000 require admin approval, and refunds above ₹10,000 require workspace owner approval.',
        ].join('\n'),
        audience: 'staff',
        status: 'published',
        published_version: 1,
        published_audience: 'staff',
        updated_at: new Date().toISOString(),
      },
    ];

    this.featureFlags = new Map([
      [demoOrgId, {
        chatbot_enabled: true,
        ticket_assist_enabled: true,
        auto_reply_enabled: true,
        auto_reply_from: null,
      }],
    ]);

    this.refundReviews = [
      {
        org_id: demoOrgId,
        complaint_id: 'ad14f6f3-563f-497d-9065-bdb3647d9055',
        message_id: '6a87c21e-dcf8-461e-a114-f65fc4c5d16c',
        customer_message: 'Refund request',
        handoff: 'SUMMARY — Customer requested a refund.\nEVIDENCE — Customer stated "Refund request"; no transaction or order ID has been provided yet.\nMISSING — Order number and payment confirmation.\nRECOMMENDATION — need_more_evidence\nPolicy references: Refund & Cancellation Policy v1',
        decision: null,
        decided_by: null,
        evidence_revision: 1,
      },
    ];
  }

  bumpRevision(orgId) {
    if (!orgId) return;
    const prev = this.revisions.get(orgId) || 1;
    this.revisions.set(orgId, prev + 1);
  }

  async createOrg({ name, phone = null, subscription_tier = 'starter' }) {
    const plan = PLANS[subscription_tier] || PLANS.starter;
    const now = new Date().toISOString();
    const org = {
      id: crypto.randomUUID(),
      name,
      phone,
      subscription_tier: plan.id,
      billing_period: 'monthly',
      max_bots: plan.max_bots,
      max_members: plan.max_members,
      ticket_seq: 1000,
      created_at: now,
      updated_at: now,
    };
    this.organizations.push(org);
    this.bumpRevision(org.id);
    return org;
  }

  async getOrgById(id) {
    return this.organizations.find(o => o.id === id) || null;
  }

  async updateOrg(id, updates) {
    const idx = this.organizations.findIndex(o => o.id === id);
    if (idx === -1) return null;
    this.organizations[idx] = {
      ...this.organizations[idx],
      ...updates,
      updated_at: new Date().toISOString(),
    };
    this.bumpRevision(id);
    return this.organizations[idx];
  }

  async createUser({ clerk_user_id, org_id, name, email = null, phone = null, role = 'agent', permissions }) {
    const now = new Date().toISOString();
    const user = {
      id: crypto.randomUUID(),
      clerk_user_id,
      org_id,
      name,
      email: email?.toLowerCase() || null,
      phone,
      role,
      permissions: permissions || DEFAULT_PERMISSIONS[role] || DEFAULT_PERMISSIONS.agent,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    this.users.push(user);
    this.bumpRevision(org_id);
    return user;
  }

  async getUserById(id, orgId) {
    return this.users.find(u => u.id === id && u.org_id === orgId) || null;
  }

  async getUserByClerkId(clerkId) {
    if (!clerkId) return null;
    return this.users.find(u => u.clerk_user_id === clerkId) || null;
  }

  async getUserByEmail(email, orgId = null) {
    if (!email) return null;
    const lower = email.toLowerCase();
    return this.users.find(u => u.email?.toLowerCase() === lower && (!orgId || u.org_id === orgId)) || null;
  }

  async getUsersByOrg(orgId) {
    return this.users
      .filter(u => u.org_id === orgId && u.is_active)
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }

  async updateUser(id, orgId, updates) {
    const idx = this.users.findIndex(u => u.id === id && u.org_id === orgId);
    if (idx === -1) return null;
    this.users[idx] = { ...this.users[idx], ...updates, updated_at: new Date().toISOString() };
    this.bumpRevision(orgId);
    return this.users[idx];
  }

  async deleteUser(id, orgId) {
    const user = await this.getUserById(id, orgId);
    if (user?.org_id && user?.email) {
      this.invitations = this.invitations.filter(
        inv => !(inv.org_id === orgId && inv.email?.toLowerCase() === user.email.toLowerCase())
      );
    }
    this.complaints = this.complaints.map(c =>
      c.org_id === orgId && c.assigned_to === id ? { ...c, assigned_to: null } : c
    );
    this.users = this.users.filter(u => !(u.id === id && u.org_id === orgId));
    this.bumpRevision(orgId);
    return true;
  }

  async getBotsByOrg(orgId, { includeCredentials = false } = {}) {
    return this.bots
      .filter(b => b.org_id === orgId)
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .map(bot => {
        if (includeCredentials) return { ...bot };
        const { bot_token, secret_token, bot_token_fingerprint, ...safe } = bot;
        return safe;
      });
  }

  async getBotById(id, orgId) {
    return this.bots.find(b => b.id === id && b.org_id === orgId) || null;
  }

  async getWebhookBot(id) {
    const bot = this.bots.find(b => b.id === id);
    if (!bot) return null;
    return { id: bot.id, org_id: bot.org_id, secret_token: bot.secret_token, status: bot.status };
  }

  async getBotByToken(token) {
    const fp = fingerprintToken(token);
    return this.bots.find(b => b.bot_token_fingerprint === fp) || null;
  }

  async createBot({ bot_token, ...values }) {
    const now = new Date().toISOString();
    const bot = {
      ...values,
      ...protectBotToken(bot_token, values),
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    this.bots.push(bot);
    this.bumpRevision(values.org_id);
    return bot;
  }

  async updateBot(id, orgId, updates) {
    const idx = this.bots.findIndex(b => b.id === id && b.org_id === orgId);
    if (idx === -1) return null;
    this.bots[idx] = { ...this.bots[idx], ...updates, updated_at: new Date().toISOString() };
    this.bumpRevision(orgId);
    return this.bots[idx];
  }

  async deleteBot(id, orgId) {
    this.bots = this.bots.filter(b => !(b.id === id && b.org_id === orgId));
    this.bumpRevision(orgId);
    return true;
  }

  async getCustomerById(id, orgId) {
    return this.customers.find(c => c.id === id && (!orgId || c.org_id === orgId)) || null;
  }

  async queryVisibleComplaintAnalytics(orgId, participant, filters = {}) {
    const stats = { total: 0, byCategory: {}, byPriority: {}, byStatus: {}, byAssignee: {} };
    const rows = this.complaints.filter(c => {
      if (c.org_id !== orgId || c.isolation_review_required) return false;
      if (participant && c.assigned_to !== participant && !(c.collaborator_ids || []).includes(participant)) return false;
      for (const key of ['category', 'priority', 'status']) {
        if (filters[key] && filters[key] !== 'all' && c[key] !== filters[key]) return false;
      }
      if (filters.from && c.created_at < filters.from) return false;
      if (filters.to && c.created_at > filters.to) return false;
      return true;
    });
    for (const row of rows) {
      stats.total++;
      for (const [field, counts] of [['category', stats.byCategory], ['priority', stats.byPriority], ['status', stats.byStatus]]) {
        const label = row[field] || 'unknown';
        counts[label] = (counts[label] || 0) + 1;
      }
      const assignee = this.users.find(user => user.id === row.assigned_to && user.org_id === orgId);
      const assigneeLabel = row.assigned_to ? assignee?.name || 'Assigned' : 'Unassigned';
      stats.byAssignee[assigneeLabel] = (stats.byAssignee[assigneeLabel] || 0) + 1;
    }
    return stats;
  }

  async queryVisibleComplaintList(orgId, participant, filters = {}, limit = 10) {
    return this.complaints
      .filter(c => {
        if (c.org_id !== orgId || c.isolation_review_required) return false;
        if (participant && c.assigned_to !== participant && !(c.collaborator_ids || []).includes(participant)) return false;
        for (const key of ['category', 'priority', 'status']) {
          if (filters[key] && filters[key] !== 'all' && c[key] !== filters[key]) return false;
        }
        if (filters.from && c.created_at < filters.from) return false;
        if (filters.to && c.created_at > filters.to) return false;
        return true;
      })
      .sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')))
      .slice(0, Math.min(25, Math.max(1, limit)))
      .map(({ id, ticket_number, title, description, category, priority, status, created_at, updated_at }) => ({
        id, ticket_number, title, description, category, priority, status, created_at, updated_at,
      }));
  }

  async getComplaints(orgId, filters = {}) {
    return this.complaints
      .filter(c => {
        if (c.org_id !== orgId || c.isolation_review_required) return false;
        if (filters.participant_id && c.assigned_to !== filters.participant_id && !(c.collaborator_ids || []).includes(filters.participant_id)) {
          return false;
        }
        for (const key of ['status', 'category', 'assigned_to', 'bot_id']) {
          if (filters[key] && c[key] !== filters[key]) return false;
        }
        if (filters.search) {
          const term = String(filters.search).toLowerCase();
          const haystack = `${c.ticket_number || ''} ${c.title || ''} ${c.description || ''}`.toLowerCase();
          if (!haystack.includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .map(c => ({
        ...c,
        customers: this.customers.find(cu => cu.id === c.customer_id) || null,
        bots: this.bots.find(b => b.id === c.bot_id) || null,
        assignee: c.assigned_to ? this.users.find(u => u.id === c.assigned_to) || null : null,
      }));
  }

  async getComplaintById(id, orgId, assignedTo) {
    const c = this.complaints.find(item => item.id === id && item.org_id === orgId && !item.isolation_review_required);
    if (!c) return null;
    if (assignedTo && c.assigned_to !== assignedTo && !(c.collaborator_ids || []).includes(assignedTo)) {
      return null;
    }
    return {
      ...c,
      customers: this.customers.find(cu => cu.id === c.customer_id) || null,
      bots: this.bots.find(b => b.id === c.bot_id) || null,
      assignee: c.assigned_to ? this.users.find(u => u.id === c.assigned_to) || null : null,
    };
  }

  async updateComplaint(id, updates, orgId, assignedTo, previous) {
    const idx = this.complaints.findIndex(c => c.id === id && c.org_id === orgId && !c.isolation_review_required);
    if (idx === -1) return null;
    const current = this.complaints[idx];
    if (assignedTo && current.assigned_to !== assignedTo && !(current.collaborator_ids || []).includes(assignedTo)) {
      return null;
    }
    if (previous) {
      if ((previous.assigned_to || null) !== (current.assigned_to || null)) return null;
      const prevCollabs = JSON.stringify([...(previous.collaborator_ids || [])].sort());
      const currCollabs = JSON.stringify([...(current.collaborator_ids || [])].sort());
      if (prevCollabs !== currCollabs) return null;
    }
    const closedUpdate = updates.status && ['closed', 'resolved'].includes(updates.status)
      ? { closed_at: new Date().toISOString() }
      : {};
    this.complaints[idx] = {
      ...current,
      ...updates,
      ...closedUpdate,
      updated_at: new Date().toISOString(),
    };
    this.bumpRevision(orgId);
    return this.complaints[idx];
  }

  async addMessage(values) {
    const msg = {
      id: crypto.randomUUID(),
      telegram_message_id: null,
      created_at: new Date().toISOString(),
      ...values,
      sender_id: String(values.sender_id),
    };
    this.complaint_messages.push(msg);
    this.bumpRevision(values.org_id);
    return msg;
  }

  async getMessagesByComplaint(id, orgId) {
    return this.complaint_messages
      .filter(m => m.complaint_id === id && (!m.org_id || m.org_id === orgId))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }

  async enqueueTelegramUpdate(bot, updateId, payload) {
    const exists = this.telegramInbox.some(item => item.bot_id === bot.id && item.update_id === updateId);
    if (!exists) {
      this.telegramInbox.push({ bot_id: bot.id, org_id: bot.org_id, update_id: updateId, payload, processed: false });
    }
  }

  async processTelegramUpdate() {
    const item = this.telegramInbox.find(entry => !entry.processed);
    if (!item) return null;
    item.processed = true;
    const { payload, bot_id, org_id } = item;
    let customer = this.customers.find(c => c.org_id === org_id && c.telegram_user_id === payload.user_id);
    const now = new Date().toISOString();
    if (!customer) {
      customer = {
        id: crypto.randomUUID(),
        org_id,
        telegram_user_id: payload.user_id,
        username: payload.username,
        first_name: payload.first_name,
        last_name: payload.last_name,
        phone: payload.phone,
        created_at: now,
        updated_at: now,
      };
      this.customers.push(customer);
    }
    const openComplaint = this.complaints
      .filter(c =>
        c.org_id === org_id &&
        c.bot_id === bot_id &&
        c.customer_id === customer.id &&
        (c.telegram_chat_id === payload.chat_id || (c.telegram_chat_id == null && payload.chat_id === customer.telegram_user_id)) &&
        ['pending', 'in_progress'].includes(c.status)
      )
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];

    const isNew = !openComplaint;
    let complaint = openComplaint;
    let ticketNumber = complaint?.ticket_number;

    if (isNew) {
      const org = await this.getOrgById(org_id);
      const seq = (org?.ticket_seq || 1000) + 1;
      if (org) org.ticket_seq = seq;
      ticketNumber = `#TICK-${seq}`;
      complaint = {
        id: crypto.randomUUID(),
        org_id,
        bot_id,
        customer_id: customer.id,
        ticket_number: ticketNumber,
        title: payload.text.slice(0, 60),
        description: payload.text,
        category: payload.category || 'other',
        priority: 'medium',
        status: 'pending',
        assigned_to: null,
        collaborator_ids: [],
        isolation_review_required: false,
        telegram_chat_id: payload.chat_id,
        closed_at: null,
        created_at: now,
        updated_at: now,
        ai_triage_pending: true,
        assist_revision: 0,
      };
      this.complaints.push(complaint);
    } else {
      complaint.description = `${complaint.description}\n---\n[Update]: ${payload.text}`;
      complaint.telegram_chat_id = payload.chat_id;
      complaint.updated_at = now;
    }

    const msg = await this.addMessage({
      org_id,
      complaint_id: complaint.id,
      sender_type: 'customer',
      sender_id: customer.id,
      sender_name: [customer.first_name, customer.last_name].filter(Boolean).join(' ') || customer.username || 'Customer',
      message_text: payload.text,
      telegram_message_id: payload.message_id,
      telegram_received_at: now,
    });

    complaint.ai_assist_pending = true;
    complaint.assist_revision = (complaint.assist_revision || 0) + 1;
    complaint.latest_customer_message_id = msg.id;
    complaint.latest_customer_message = payload.text;

    this.bumpRevision(org_id);
    return {
      bot_id,
      org_id,
      chat_id: payload.chat_id,
      message_id: payload.message_id,
      complaint_id: complaint.id,
      ...(isNew ? { ticket_number: ticketNumber } : {}),
    };
  }

  async getWorkspaceRevision(orgId) {
    return String(this.revisions.get(orgId) ?? 1);
  }

  async createInvitation({ org_id, email, role = 'agent', permissions, clerk_invitation_id = null }) {
    const now = new Date();
    const inv = {
      id: crypto.randomUUID(),
      org_id,
      email: email?.toLowerCase(),
      role,
      permissions: permissions || DEFAULT_PERMISSIONS[role] || DEFAULT_PERMISSIONS.agent,
      invite_code: `INV-${crypto.randomBytes(12).toString('hex').toUpperCase()}`,
      clerk_invitation_id,
      status: 'pending',
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 7 * 86400000).toISOString(),
    };
    this.invitations.push(inv);
    this.bumpRevision(org_id);
    return inv;
  }

  async getInvitationByCode(code) {
    const now = new Date().toISOString();
    return this.invitations.find(i => i.invite_code === code && i.status === 'pending' && i.expires_at > now) || null;
  }

  async getPendingInvitationsForEmail(email) {
    const now = new Date().toISOString();
    const lower = email?.toLowerCase();
    return this.invitations
      .filter(i => i.email?.toLowerCase() === lower && i.status === 'pending' && i.expires_at > now)
      .map(i => ({
        invite_code: i.invite_code,
        org_id: i.org_id,
        role: i.role,
        organizations: { name: this.organizations.find(o => o.id === i.org_id)?.name || 'ResolveDesk workspace' },
      }));
  }

  async getInvitationsByOrg(orgId) {
    const now = new Date().toISOString();
    return this.invitations.filter(i => i.org_id === orgId && i.status === 'pending' && i.expires_at > now);
  }

  async transitionInvitation(id, orgId, expectedStatus, updates) {
    const now = new Date().toISOString();
    const idx = this.invitations.findIndex(i =>
      i.id === id && i.org_id === orgId && i.status === expectedStatus &&
      (updates.status !== 'accepting' || i.expires_at > now)
    );
    if (idx === -1) return null;
    this.invitations[idx] = { ...this.invitations[idx], ...updates };
    this.bumpRevision(orgId);
    return this.invitations[idx];
  }

  async updateInvitation(id, orgId, updates) {
    const idx = this.invitations.findIndex(i => i.id === id && i.org_id === orgId);
    if (idx === -1) return null;
    this.invitations[idx] = { ...this.invitations[idx], ...updates };
    this.bumpRevision(orgId);
    return this.invitations[idx];
  }

  // ---- Policies, Feature Flags, and Refund Reviews (in-memory) ----
  async listPolicies(orgId) {
    const latest = new Map();
    const rows = this.policies
      .filter(p => p.org_id === orgId)
      .sort((a, b) => b.version - a.version);
    for (const row of rows) {
      if (!latest.has(row.policy_id)) latest.set(row.policy_id, row);
    }
    return [...latest.values()];
  }

  async getLatestPolicy(orgId, policyId) {
    return this.policies
      .filter(p => p.org_id === orgId && p.policy_id === policyId)
      .sort((a, b) => b.version - a.version)[0] || null;
  }

  async savePolicy({ org_id, policy_id, version, title, body, audience, section_access = [], status }) {
    const prev = await this.getLatestPolicy(org_id, policy_id);
    const nextVersion = version + 1;
    const row = {
      org_id,
      policy_id,
      version: nextVersion,
      title: title.trim(),
      body: body.trim(),
      audience,
      section_access,
      status,
      published_version: status === 'published' ? nextVersion : prev?.published_version ?? null,
      published_audience: status === 'published' ? audience : prev?.published_audience ?? null,
      published_section_access: status === 'published' ? section_access : prev?.published_section_access ?? null,
      updated_at: new Date().toISOString(),
    };
    this.policies.push(row);
    this.bumpRevision(org_id);
    return row;
  }

  async searchPolicies({ orgId, audience, query }) {
    const terms = [...new Set(
      String(query || '')
        .toLowerCase()
        .replace(/['’]s\b/g, '')
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 2)
    )];
    const published = new Map();
    for (const policy of this.policies.filter(p => p.org_id === orgId && p.status === 'published').sort((a, b) => b.version - a.version)) {
      if (!published.has(policy.policy_id)) published.set(policy.policy_id, policy);
    }

    const sections = [];
    for (const p of published.values()) {
      const hasInternalSection = p.section_access?.some(scope => scope.audience === 'staff') || p.audience === 'staff';
      const parts = splitPolicySections(p.body);
      for (const part of parts) {
        const sectionScope = p.section_access?.find(scope => scope.section_index === part.sectionIndex)?.audience || p.published_audience || p.audience;
        if (audience === 'customer' && sectionScope !== 'customer') continue;
        const sectionTitle = part.headingPath || p.title;
        const safeTitle = audience === 'customer' && hasInternalSection ? part.headingPath || 'Customer policy section' : p.title;
        const cleanBody = part.content;
        if (!cleanBody) continue;
        const searchable = `${p.title} ${sectionTitle} ${cleanBody}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (searchable.includes(term)) score += term.length >= 4 ? 2 : 1;
        }
        sections.push({
          policyId: p.policy_id,
          title: safeTitle,
          version: p.published_version,
          section: sectionTitle,
          sectionIndex: part.sectionIndex,
          audience: sectionScope,
          excerpt: cleanBody,
          score,
        });
      }
    }

    const matched = sections.filter(s => s.score > 0).sort((a, b) => b.score - a.score);
    return (matched.length ? matched : sections).slice(0, 5);
  }

  async getAiFeatureFlags(orgId) {
    return this.featureFlags.get(orgId) || {
      chatbot_enabled: true,
      ticket_assist_enabled: true,
      auto_reply_enabled: true,
      auto_reply_from: null,
    };
  }

  async setAiFeatureFlags(orgId, flags) {
    const current = await this.getAiFeatureFlags(orgId);
    const next = { ...current };
    if (typeof flags.chatbot === 'boolean') next.chatbot_enabled = flags.chatbot;
    if (typeof flags.ticketAssist === 'boolean') next.ticket_assist_enabled = flags.ticketAssist;
    if (typeof flags.autoReply === 'boolean') next.auto_reply_enabled = flags.autoReply;
    if (Object.hasOwn(flags, 'autoReplyFrom')) next.auto_reply_from = flags.autoReplyFrom;
    this.featureFlags.set(orgId, next);
    return next;
  }

  async getCurrentRefundReview(orgId, complaintId) {
    return this.refundReviews.find(
      r => r.org_id === orgId && r.complaint_id === complaintId && r.refund !== false
    ) || null;
  }

  async getRefundReceipt(orgId, complaintId, messageId, userId) {
    const review = this.refundReviews.find(
      r => r.org_id === orgId && r.complaint_id === complaintId && r.message_id === messageId && r.decided_by === userId
    );
    return review ? { decision: review.decision } : null;
  }

  async decideRefundReview(orgId, complaintId, userId, messageId, decision, revision) {
    const review = this.refundReviews.find(
      r => r.org_id === orgId && r.complaint_id === complaintId && r.message_id === messageId &&
        !r.decision && r.evidence_revision === revision
    );
    if (!review) return false;
    review.decision = decision;
    review.decided_by = userId;
    this.bumpRevision(orgId);
    return true;
  }

  async claimLocalTriage() {
    const ticket = this.complaints.find(
      c => c.ai_triage_pending && !c.isolation_review_required && ['pending', 'in_progress'].includes(c.status)
    );
    if (!ticket) return null;
    ticket.ai_triage_pending = false;
    const customerMsgs = this.complaint_messages
      .filter(m => m.complaint_id === ticket.id && m.sender_type === 'customer')
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return {
      org_id: ticket.org_id,
      complaint_id: ticket.id,
      opening_text: customerMsgs[0]?.message_text || ticket.description,
      latest_text: customerMsgs[customerMsgs.length - 1]?.message_text || ticket.description,
    };
  }

  async finishLocalTriage({ orgId, complaintId, title, category, priority }) {
    const ticket = this.complaints.find(c => c.id === complaintId && c.org_id === orgId);
    if (!ticket) return;
    if (title) ticket.title = title;
    if (category && !ticket.category_manually_set) ticket.category = category;
    if (priority && !ticket.priority_manually_set) ticket.priority = priority;
    ticket.ai_triage_pending = false;
    ticket.updated_at = new Date().toISOString();
    this.bumpRevision(orgId);
  }

  async listPendingLocalAssist(orgIds) {
    const allowed = new Set(orgIds);
    const refundRe = /(refund|reimburse|money back|charged twice|duplicate charge|paise wapas)/i;
    return this.complaints
      .filter(c =>
        allowed.has(c.org_id) &&
        c.ai_assist_pending &&
        c.latest_customer_message_id &&
        !c.isolation_review_required &&
        ['pending', 'in_progress'].includes(c.status)
      )
      .slice(0, 10)
      .map(c => {
        const hasPriorRefund = this.refundReviews.some(
          r => r.org_id === c.org_id && r.complaint_id === c.id && r.refund && !r.decision
        );
        const msgs = this.complaint_messages.filter(
          m => m.org_id === c.org_id && m.complaint_id === c.id && m.sender_type === 'customer'
        );
        const refund = hasPriorRefund || msgs.some(m => refundRe.test(m.message_text || ''));
        return {
          org_id: c.org_id,
          complaint_id: c.id,
          message_id: c.latest_customer_message_id,
          customer_message: c.latest_customer_message || c.description,
          refund,
          evidence_revision: c.assist_revision || 1,
        };
      });
  }

  async finishLocalAssist({ orgId, complaintId, messageId, customerMessage, note, refund, revision }) {
    const ticket = this.complaints.find(c => c.id === complaintId && c.org_id === orgId);
    if (!ticket) return;
    ticket.ai_assist_pending = false;
    const idx = this.refundReviews.findIndex(r => r.org_id === orgId && r.complaint_id === complaintId);
    const record = {
      org_id: orgId,
      complaint_id: complaintId,
      message_id: messageId,
      customer_message: customerMessage,
      handoff: note,
      refund: Boolean(refund),
      decision: null,
      decided_by: null,
      evidence_revision: revision || ticket.assist_revision || 1,
    };
    if (idx === -1) this.refundReviews.push(record);
    else this.refundReviews[idx] = record;

    if (refund && note) {
      await this.addMessage({
        org_id: orgId,
        complaint_id: complaintId,
        sender_type: 'internal_note',
        sender_id: 'assistant',
        sender_name: 'ResolveDesk assistant',
        message_text: note,
      });
    }
    this.bumpRevision(orgId);
  }

  async runLocalAutoTurnRpc(name, args) {
    if (name === 'reserve_auto_turn') {
      const { p_org, p_ticket, p_message, p_revision, p_action, p_note } = args;
      const ticket = this.complaints.find(c => c.id === p_ticket && c.org_id === p_org);
      if (!ticket || ticket.isolation_review_required || !['pending', 'in_progress'].includes(ticket.status)) {
        return { data: 'skip', error: null };
      }
      if (ticket.latest_customer_message_id !== p_message || (p_revision && p_revision !== ticket.assist_revision)) {
        return { data: 'skip', error: null };
      }
      const staffReplied = this.complaint_messages.some(
        m => m.org_id === p_org && m.complaint_id === p_ticket && m.sender_type === 'agent' && m.sender_id !== 'assistant'
      );
      if (ticket.assigned_to || staffReplied) {
        return { data: 'staff', error: null };
      }

      ticket.ai_assist_pending = false;
      const refund = p_action === 'refund_handoff';
      const idx = this.refundReviews.findIndex(r => r.org_id === p_org && r.complaint_id === p_ticket);
      const record = {
        org_id: p_org,
        complaint_id: p_ticket,
        message_id: p_message,
        customer_message: ticket.latest_customer_message || ticket.description,
        handoff: p_note,
        refund,
        decision: null,
        decided_by: null,
        evidence_revision: ticket.assist_revision || 1,
        delivery_state: 'sending',
      };
      if (idx === -1) this.refundReviews.push(record);
      else this.refundReviews[idx] = record;

      if (p_action === 'resolved') {
        const now = new Date().toISOString();
        ticket.status = 'resolved';
        ticket.closed_at = now;
        ticket.updated_at = now;
        await this.addMessage({
          org_id: p_org,
          complaint_id: p_ticket,
          sender_type: 'system',
          sender_id: 'assistant',
          sender_name: 'System',
          message_text: 'Marked resolved by ResolveDesk assistant after customer confirmation.',
        });
        this.bumpRevision(p_org);
        return { data: 'done', error: null };
      }

      if (p_action === 'human_handoff') {
        const reviewer = this.users
          .filter(u => u.org_id === p_org && u.is_active && ['owner', 'admin'].includes(u.role))
          .sort((a, b) => (a.role === 'owner' ? -1 : 1) - (b.role === 'owner' ? -1 : 1))[0];
        if (reviewer) {
          ticket.assigned_to = reviewer.id;
          ticket.status = 'in_progress';
          ticket.updated_at = new Date().toISOString();
        }
      }

      if (p_action === 'human_handoff' || p_action === 'refund_handoff') {
        await this.addMessage({
          org_id: p_org,
          complaint_id: p_ticket,
          sender_type: 'internal_note',
          sender_id: 'assistant',
          sender_name: 'ResolveDesk assistant',
          message_text: p_note,
        });
      }

      this.bumpRevision(p_org);
      return { data: 'send', error: null };
    }

    if (name === 'settle_auto_turn') {
      const { p_org, p_ticket, p_message, p_receipt, p_reply } = args;
      const review = this.refundReviews.find(
        r => r.org_id === p_org && r.complaint_id === p_ticket && r.message_id === p_message && r.delivery_state === 'sending'
      );
      if (!review) return { error: null };
      review.delivery_state = p_receipt ? 'delivered' : 'uncertain';
      await this.addMessage({
        org_id: p_org,
        complaint_id: p_ticket,
        sender_type: p_receipt ? 'agent' : 'internal_note',
        sender_id: 'assistant',
        sender_name: 'ResolveDesk assistant',
        message_text: p_receipt ? p_reply : 'Telegram delivery unconfirmed. Check the chat before replying manually.',
        telegram_message_id: p_receipt ?? null,
      });
      this.bumpRevision(p_org);
      return { error: null };
    }

    return { error: new Error(`Unknown local RPC: ${name}`) };
  }
}

export const store = new MockStore();
