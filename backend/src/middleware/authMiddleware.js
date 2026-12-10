import { getAuth, verifyToken } from '@clerk/express';
import { store } from '../db/store.js';
import { CLERK_SECRET_KEY, IS_CLERK_CONFIGURED } from '../config.js';

export function sanitizeUser(user) {
  if (!user) return null;
  const { clerk_user_id, ...safeUser } = user;
  return safeUser;
}

// Clerk proves identity; Supabase (or in-memory mock store) proves app access.
export async function authMiddleware(req, res, next) {
  try {
    let userId = null;

    if (!IS_CLERK_CONFIGURED) {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const rawToken = authHeader.slice(7).trim();
        if (rawToken.startsWith('demo:')) {
          userId = rawToken.slice(5).trim();
        }
      }
      if (!userId) userId = 'demo_owner_1';
    } else {
      try {
        const auth = getAuth(req);
        if (auth?.userId) userId = auth.userId;
      } catch {}

      if (!userId) {
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
          const rawToken = authHeader.slice(7).trim();
          if (rawToken && rawToken !== 'null' && rawToken !== 'undefined') {
            try {
              const verified = await verifyToken(rawToken, { secretKey: CLERK_SECRET_KEY });
              if (verified?.sub) userId = verified.sub;
            } catch {
              return res.status(401).json({ error: 'Authentication required.' });
            }
          }
        }
      }
    }

    if (!userId) return res.status(401).json({ error: 'Authentication required.' });
    const user = await store.getUserByClerkId(userId);
    if (!user) return res.status(403).json({ error: 'Set up your ResolveDesk workspace.', code: 'WORKSPACE_REQUIRED' });
    if (!user.is_active) return res.status(403).json({ error: 'Your ResolveDesk access was removed or is inactive.' });
    const org = await store.getOrgById(user.org_id);
    if (!org) return res.status(403).json({ error: 'Your organization no longer exists.' });
    req.clerkUserId = userId;
    req.rawUser = user;
    req.user = sanitizeUser(user);
    req.org = org;
    next();
  } catch (error) {
    next(error);
  }
}
