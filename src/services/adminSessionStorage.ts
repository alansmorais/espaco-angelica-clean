import type { AdminSessionMeta } from '../types.ts';

const ADMIN_SESSION_STORAGE_KEY = 'angelica_admin_session';
const ADMIN_SESSION_META_STORAGE_KEY = 'angelica_admin_session_meta';

const DEFAULT_OWNER_SESSION_META: AdminSessionMeta = {
  role: 'owner',
  professionalId: 'angelica',
  professionalName: 'Angélica do Carmo',
  canViewOwnSummary: true
};

export function getStoredAdminSessionMeta(): AdminSessionMeta {
  if (typeof window === 'undefined') return DEFAULT_OWNER_SESSION_META;
  try {
    const raw =
      window.localStorage.getItem(ADMIN_SESSION_META_STORAGE_KEY) ||
      window.sessionStorage.getItem(ADMIN_SESSION_META_STORAGE_KEY);
    if (!raw) return DEFAULT_OWNER_SESSION_META;
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.role === 'owner' || parsed.role === 'professional')) {
      return {
        role: parsed.role,
        professionalId: String(parsed.professionalId || 'angelica').trim() || 'angelica',
        professionalName: typeof parsed.professionalName === 'string' ? parsed.professionalName : undefined,
        canViewOwnSummary: parsed.canViewOwnSummary === true
      };
    }
  } catch {}
  return DEFAULT_OWNER_SESSION_META;
}

export function saveStoredAdminSessionMeta(meta: AdminSessionMeta): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(meta);
    window.localStorage.setItem(ADMIN_SESSION_META_STORAGE_KEY, serialized);
    window.sessionStorage.setItem(ADMIN_SESSION_META_STORAGE_KEY, serialized);
  } catch {}
}

export function clearStoredAdminSessionMeta(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ADMIN_SESSION_META_STORAGE_KEY);
  } catch {}
  try {
    window.sessionStorage.removeItem(ADMIN_SESSION_META_STORAGE_KEY);
  } catch {}
}

/**
 * Reads the persisted admin session token (prefers localStorage so the admin stays
 * signed in across browser restarts; migrates any legacy sessionStorage token).
 */
export function getStoredAdminSessionToken(explicitToken?: string): string {
  if (explicitToken && explicitToken.trim()) return explicitToken.trim();
  if (typeof window === 'undefined') return '';

  try {
    const persisted = (window.localStorage.getItem(ADMIN_SESSION_STORAGE_KEY) || '').trim();
    if (persisted) return persisted;
  } catch {}

  try {
    const legacySession = (window.sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY) || '').trim();
    if (legacySession) {
      try {
        window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, legacySession);
      } catch {}
      return legacySession;
    }
  } catch {}

  return '';
}

/**
 * Saves the server-issued admin session token persistently so reopening the page
 * keeps the administrator signed in until explicit logout or server revocation.
 */
export function saveStoredAdminSessionToken(token: string): void {
  if (typeof window === 'undefined') return;
  const clean = String(token || '').trim();
  if (!clean) {
    clearStoredAdminSessionToken();
    return;
  }
  try {
    window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, clean);
  } catch {}
  try {
    window.sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, clean);
  } catch {}
}

/**
 * Clears the stored admin session token from both localStorage and sessionStorage.
 */
export function clearStoredAdminSessionToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {}
  try {
    window.sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {}
  clearStoredAdminSessionMeta();
}
