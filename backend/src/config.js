import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Backend-only environment file. Frontend public configuration lives in frontend/.env.
const candidatePaths = [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'env')
];

const envPath = candidatePaths.find(p => fs.existsSync(p));

if (envPath) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

export const PORT = Number(process.env.APP_PORT) || 3000;
export const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
export const SECRET_TOKEN = process.env.SECRET_TOKEN?.replace(/^["']|["']$/g, '').trim();
export const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL?.trim();
export const ECHO = process.env.ECHO === '1' || process.env.ECHO === 'true';
export const LOADED_ENV_PATH = envPath;
export const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
export const CLERK_PUBLISHABLE_KEY = process.env.CLERK_PUBLISHABLE_KEY?.trim();
export const CLERK_SECRET_KEY = process.env.CLERK_SECRET_KEY?.trim();
export const FRONTEND_URL = process.env.FRONTEND_URL?.trim();
export const CORS_ORIGINS = (process.env.CORS_ORIGIN || FRONTEND_URL || '')
  .split(',')
  .map(origin => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);
let supabaseReachable = false;
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  try {
    const parsed = new URL(SUPABASE_URL);
    if (parsed.hostname.endsWith('.invalid')) {
      supabaseReachable = true;
    } else if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !/placeholder|example\.com|your-project/i.test(parsed.hostname)
    ) {
      const probe = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/`, {
        method: 'HEAD',
        headers: { apikey: SUPABASE_SERVICE_ROLE_KEY },
        signal: AbortSignal.timeout(2000),
      });
      supabaseReachable = probe.status < 500;
    }
  } catch {
    supabaseReachable = false;
  }
}
export const IS_SUPABASE_CONFIGURED = supabaseReachable;
function isValidClerkPublishableKey(key) {
  if (!key || !/^pk_(test|live)_/.test(key)) return false;
  const parts = key.split('_');
  if (parts.length !== 3 || !parts[2]) return false;
  try {
    const decoded = Buffer.from(parts[2], 'base64').toString('utf8');
    return decoded.endsWith('$') && decoded.slice(0, -1).includes('.');
  } catch {
    return false;
  }
}
const hasValidClerkSecretKey = Boolean(CLERK_SECRET_KEY && /^sk_(test|live)_[A-Za-z0-9]{10,}/.test(CLERK_SECRET_KEY));
export const IS_CLERK_CONFIGURED = isValidClerkPublishableKey(CLERK_PUBLISHABLE_KEY) && hasValidClerkSecretKey;

