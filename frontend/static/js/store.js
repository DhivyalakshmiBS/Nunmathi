// Tiny shared client state + session metadata loader.
import { api } from './api.js';

export const state = {
  user: null,
  ai: null,          // { provider, model, configured }
  limits: null,      // { max_source_chars, rate_limit_per_10min }
};

export function homeFor(user) {
  if (!user) return '/login';
  return user.role === 'staff' ? '/staff/dashboard' : '/student/dashboard';
}

export function isStaff() {
  return !!state.user && state.user.role === 'staff';
}

/** Load AI status + guardrail limits for the signed-in user. Never throws. */
export async function loadMeta() {
  try {
    const s = await api('/ai/status');
    state.ai = s.ai;
    state.limits = {
      max_source_chars: s.max_source_chars,
      rate_limit_per_10min: s.rate_limit_per_10min,
    };
  } catch (e) {
    state.ai = state.ai || null;
  }
}

export function aiReady() {
  return !!(state.ai && state.ai.configured);
}
