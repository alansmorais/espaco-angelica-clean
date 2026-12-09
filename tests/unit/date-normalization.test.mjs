import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDateKey, areDatesEqual } from '../../src/services/notificationTemplates.ts';
import { normalizeToISODate } from '../../src/services/recurrenceService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

test('normalizeDateKey converts ISO dates YYYY-MM-DD to MM-DD', () => {
  assert.strictEqual(normalizeDateKey('2026-11-13'), '11-13');
  assert.strictEqual(normalizeDateKey('2026-05-04'), '05-04');
  assert.strictEqual(normalizeDateKey('2026-1-2'), '01-02');
});

test('normalizeDateKey converts DD/MM/YYYY to MM-DD', () => {
  assert.strictEqual(normalizeDateKey('13/11/2026'), '11-13');
  assert.strictEqual(normalizeDateKey('04/05/2026'), '05-04');
});

test('normalizeDateKey converts Brazilian textual dates', () => {
  assert.strictEqual(normalizeDateKey('Quarta, 13 Nov'), '11-13');
  assert.strictEqual(normalizeDateKey('13 de Novembro'), '11-13');
  assert.strictEqual(normalizeDateKey('Sex, 24 Out'), '10-24');
});

test('areDatesEqual compares dates across formats correctly', () => {
  assert.strictEqual(areDatesEqual('2026-11-13', '13/11/2026'), true);
  assert.strictEqual(areDatesEqual('Quarta, 13 Nov', '2026-11-13'), true);
  assert.strictEqual(areDatesEqual('13 de Novembro', 'Quarta, 13 Nov'), true);
});

test('areDatesEqual avoids false positives between adjacent days and different years', () => {
  assert.strictEqual(areDatesEqual('2026-11-13', '2026-11-14'), false);
  assert.strictEqual(areDatesEqual('Quarta, 13 Nov', 'Quinta, 14 Nov'), false);
  assert.strictEqual(areDatesEqual('2026-12-09', '2027-12-09'), false);
  assert.strictEqual(areDatesEqual('09/12/2026', '2027-12-09'), false);
});

test('normalizeToISODate formats Date objects in America/Sao_Paulo instead of UTC', () => {
  // 2026-12-10T01:30:00Z is 2026-12-09 22:30 in São Paulo (UTC-3) — must NOT shift to tomorrow
  const lateEveningSaoPaulo = new Date('2026-12-10T01:30:00Z');
  assert.strictEqual(normalizeToISODate(lateEveningSaoPaulo), '2026-12-09');
});

test('Code.gs declares STUDIO_TIMEZONE and upserts client phone into Perfis de Clientes on booking', () => {
  const codeGs = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
  assert.ok(codeGs.includes('var STUDIO_TIMEZONE = "America/Sao_Paulo";'), 'STUDIO_TIMEZONE must be declared');
  assert.ok(codeGs.includes('function upsertClientProfileFromBooking_('), 'upsertClientProfileFromBooking_ must exist');
  assert.ok(codeGs.includes('upsertClientProfileFromBooking_({'), 'createBooking must invoke upsertClientProfileFromBooking_');
});
