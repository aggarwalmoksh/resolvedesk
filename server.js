const hasSupabase = Boolean(
  process.env.SUPABASE_URL &&
  /^https?:\/\//i.test(process.env.SUPABASE_URL.trim()) &&
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
);

const hasClerk = Boolean(
  /^pk_(test|live)_/.test((process.env.CLERK_PUBLISHABLE_KEY || '').trim()) &&
  /^sk_(test|live)_[A-Za-z0-9]{10,}/.test((process.env.CLERK_SECRET_KEY || '').trim())
);

if (!hasSupabase || !hasClerk) {
  process.env.RESOLVEDESK_LOCAL_DEMO = 'true';
}

await import('./backend/src/index.js');
