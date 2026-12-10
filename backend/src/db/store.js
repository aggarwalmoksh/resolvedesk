import { IS_SUPABASE_CONFIGURED } from '../config.js';
import * as supabaseStore from './supabaseStore.js';
import * as mockStore from './mockStore.js';

const active = IS_SUPABASE_CONFIGURED ? supabaseStore : mockStore;

export const store = active.store;
export const PLANS = active.PLANS;
export const DEFAULT_PERMISSIONS = active.DEFAULT_PERMISSIONS;
