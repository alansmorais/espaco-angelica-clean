import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  getStoredAdminSessionToken,
  saveStoredAdminSessionToken,
  clearStoredAdminSessionToken
} from '../../src/services/adminSessionStorage.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

function createStorageMock() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    _store: store
  };
}

function createAuthHarness({ adminPassword = 'secret-admin-password', appScriptToken = 'static-api-token' } = {}) {
  const scriptProps = new Map([
    ['ADMIN_PASSWORD', adminPassword],
    ['APPS_SCRIPT_TOKEN', appScriptToken]
  ]);
  const cacheMap = new Map();
  let uuidCounter = 0;

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v))
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: (k) => cacheMap.delete(k)
      })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_alg, text) => Array.from(crypto.createHash('sha256').update(String(text)).digest()),
      getUuid: () => {
        uuidCounter += 1;
        return `11111111-2222-4333-8444-${String(uuidCounter).padStart(12, '0')}`;
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  return { context, scriptProps, cacheMap };
}

test('adminSessionStorage persists token in localStorage across browser restarts and clears cleanly on logout', () => {
  const originalWindow = globalThis.window;
  const localStorage = createStorageMock();
  const sessionStorage = createStorageMock();
  globalThis.window = { localStorage, sessionStorage };

  try {
    saveStoredAdminSessionToken('tok-abc-123');
    assert.equal(getStoredAdminSessionToken(), 'tok-abc-123');

    // Simulate closing and reopening the browser (sessionStorage is wiped, localStorage remains)
    sessionStorage.clear();
    assert.equal(getStoredAdminSessionToken(), 'tok-abc-123');

    // Explicit logout clears both storages
    clearStoredAdminSessionToken();
    assert.equal(getStoredAdminSessionToken(), '');
    assert.equal(localStorage.getItem('angelica_admin_session'), null);
    assert.equal(sessionStorage.getItem('angelica_admin_session'), null);

    // Legacy sessionStorage token is automatically migrated to localStorage
    sessionStorage.setItem('angelica_admin_session', 'legacy-tok-999');
    assert.equal(getStoredAdminSessionToken(), 'legacy-tok-999');
    assert.equal(localStorage.getItem('angelica_admin_session'), 'legacy-tok-999');
  } finally {
    globalThis.window = originalWindow;
  }
});

test('Apps Script persistent admin sessions survive CacheService expiry, hash tokens at rest, revoke on logout, and invalidate on password change', () => {
  const { context, scriptProps, cacheMap } = createAuthHarness();

  // 1. Login creates a persistent session and never stores plaintext token in ScriptProperties
  const login = context.createAdminSession('secret-admin-password');
  assert.equal(login.status, 'success');
  assert.equal(login.persistent, true);
  assert.ok(login.token && login.token.length >= 32);

  const rawStored = scriptProps.get('ADMIN_PERSISTENT_SESSIONS') || '';
  assert.ok(rawStored.length > 0, 'Session must be persisted in ScriptProperties');
  assert.equal(rawStored.includes(login.token), false, 'Plaintext token must never be stored in ScriptProperties');

  // 2. Simulate >6h passing (CacheService completely cleared) -> session STILL validates and re-warms cache
  cacheMap.clear();
  const authAfterCacheExpiry = context.validateAuthorization(login.token);
  assert.equal(authAfterCacheExpiry.valid, true);
  assert.equal(authAfterCacheExpiry.persistent, true);
  assert.ok(cacheMap.has('ADMIN_SESSION_' + login.token), 'Validation should re-warm CacheService');

  // 3. Explicit logout revokes session from both cache and persistent storage
  context.revokeAdminSession(login.token);
  assert.equal(cacheMap.has('ADMIN_SESSION_' + login.token), false);
  assert.equal(context.validateAuthorization(login.token).valid, false);

  // 4. Changing ADMIN_PASSWORD automatically invalidates previously persisted sessions
  const secondLogin = context.createAdminSession('secret-admin-password');
  assert.equal(secondLogin.success, true);
  cacheMap.clear();
  scriptProps.set('ADMIN_PASSWORD', 'brand-new-password');
  assert.equal(context.validateAuthorization(secondLogin.token).valid, false);
});
