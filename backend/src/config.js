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

// Read PORT from environment with proper fallback
// Render sets PORT env var; dotenv loads backend/.env; default to 3000
const rawPort = process.env.PORT || process.env.APP_PORT;
const parsedPort = rawPort ? Number(rawPort) : NaN;
export const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

// Debug: log the resolved port in non-production
if (process.env.NODE_ENV !== 'production') {
  console.log(`[config] PORT resolved to: ${PORT} (raw: ${rawPort})`);
}

const rawBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
export const BOT_TOKEN = rawBotToken && !/^your_/i.test(rawBotToken) ? rawBotToken : undefined;

const rawSecretToken = process.env.SECRET_TOKEN?.replace(/^["']|["']$/g, '').trim();
export const SECRET_TOKEN = rawSecretToken && !/^your_/i.test(rawSecretToken) ? rawSecretToken : undefined;

const rawPublicBaseUrl = process.env.PUBLIC_BASE_URL?.trim();
export const PUBLIC_BASE_URL = rawPublicBaseUrl &&
  /^https?:\/\//i.test(rawPublicBaseUrl) &&
  !/\.example\.com\b|your-public-backend|your-tunnel/i.test(rawPublicBaseUrl)
  ? rawPublicBaseUrl
  : undefined;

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

export const IS_SUPABASE_CONFIGURED = Boolean(
  SUPABASE_URL && /^https?:\/\//i.test(SUPABASE_URL) && SUPABASE_SERVICE_ROLE_KEY
);

export const LOCAL_DEMO = process.env.RESOLVEDESK_LOCAL_DEMO === 'true' &&
  !process.env.RENDER &&
  (!IS_SUPABASE_CONFIGURED || !CLERK_SECRET_KEY || !CLERK_PUBLISHABLE_KEY || !/^pk_(test|live)_/.test(CLERK_PUBLISHABLE_KEY) || !/^sk_(test|live)_[A-Za-z0-9]{10,}/.test(CLERK_SECRET_KEY));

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