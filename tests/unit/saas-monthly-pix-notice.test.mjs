import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const appSource = fs.readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
const serviceSource = fs.readFileSync(path.join(root, 'src', 'services', 'saasBillingService.ts'), 'utf8');
const noticeSource = fs.readFileSync(path.join(root, 'src', 'components', 'Admin', 'SaasMonthlyPixNotice.tsx'), 'utf8');
const qrSource = fs.readFileSync(path.join(root, 'src', 'utils', 'directPixQr.ts'), 'utf8');

test('1. SaasMonthlyPixNotice is strictly gated to Angélica (owner) and hidden for Angelina/professionals', () => {
  assert.match(
    appSource,
    /!isProfessionalRestricted\s*&&\s*!isPreviewPinSession\s*&&\s*saasBillingStatus\?\.cycle\?\.showNotice/,
    'Notice must only render when !isProfessionalRestricted (owner only)'
  );
  assert.match(
    appSource,
    /!isProfessionalRestricted\s*&&\s*!isPreviewPinSession\s*&&\s*saasBillingStatus\?\.cycle\?\.locked/,
    'Lock gate must only apply to owner panel, never affecting Angelina or professionals'
  );
  assert.match(
    appSource,
    /adminSessionMeta\.role === 'professional'[\s\S]{0,120}setSaasBillingStatus\(null\)/,
    'Professional login must never fetch or display SaaS billing status'
  );
});

test('2. saasBillingService connects to production SaaS Worker endpoints and fails open on network error', () => {
  assert.match(serviceSource, /https:\/\/alansm-booking-api-production\.alanpkmorais\.workers\.dev/);
  assert.match(serviceSource, /\/api\/espaco-angelica\/billing-status/);
  assert.match(serviceSource, /\/api\/espaco-angelica\/billing-charge/);
  assert.match(serviceSource, /Authorization:\s*`Bearer \$\{token\}`/);
  assert.match(serviceSource, /return \{ ok: false, error: 'Falha de rede/);
});

test('3. SaasMonthlyPixNotice uses direct Pix (no Asaas) with QR Code, Pix key copy, manual review report, and 2-day grace lock info', () => {
  assert.match(qrSource, /34776327880/);
  assert.match(noticeSource, /if \(!cycle\.showNotice\) return null/);
  assert.doesNotMatch(noticeSource, /Asaas/i, 'Direct Pix notice must not mention Asaas');
  assert.match(noticeSource, /Pix Direto · Conferência Manual/);
  assert.match(noticeSource, /Copiar chave Pix/);
  assert.match(noticeSource, /Copiar Pix Copia e Cola/);
  assert.match(noticeSource, /Já fiz o Pix · Avisar/);
  assert.match(noticeSource, /Verificar liberação/);
  assert.match(noticeSource, /Último dia antes do bloqueio/);
  assert.match(noticeSource, /Prazo extra: restam/);
  assert.match(noticeSource, /Acesso bloqueado · Pix pendente/);
});
