import { LOCAL_DEMO } from '../config.js';

// Production has no local fallback when Supabase is unavailable.
const active = LOCAL_DEMO ? await import('./mockStore.js') : await import('./supabaseStore.js');

export const { store, PLANS, DEFAULT_PERMISSIONS } = active;
