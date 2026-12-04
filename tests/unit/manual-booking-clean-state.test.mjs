import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCleanManualBookingState,
  resolveInitialManualBookingDate
} from '../../src/services/manualBookingFormService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

test('resolveInitialManualBookingDate honors clicked today/future date and never allows past dates', () => {
  const today = '2026-12-04';

  // Clicked future date (dia 20 / dia 22) -> preserved exactly
  assert.equal(resolveInitialManualBookingDate('2026-12-20', today), '2026-12-20');
  assert.equal(resolveInitialManualBookingDate('2026-12-22', today), '2026-12-22');

  // Clicked today -> preserved
  assert.equal(resolveInitialManualBookingDate('2026-12-04', today), '2026-12-04');

  // Past date (dia 3) -> clamped forward to today, never allows booking in the past
  assert.equal(resolveInitialManualBookingDate('2026-12-03', today), '2026-12-04');
  assert.equal(resolveInitialManualBookingDate('2025-01-10', today), '2026-12-04');

  // Missing or invalid dates -> default to today
  assert.equal(resolveInitialManualBookingDate(undefined, today), '2026-12-04');
  assert.equal(resolveInitialManualBookingDate('', today), '2026-12-04');
  assert.equal(resolveInitialManualBookingDate('2026-02-31', today), '2026-12-04');
  assert.equal(resolveInitialManualBookingDate('20/12/2026', today), '2026-12-04');
});

test('buildCleanManualBookingState starts with all client, procedure, and time fields blank and uses the clicked calendar date', () => {
  const clean = buildCleanManualBookingState({
    initialDate: '2026-12-20',
    todayIso: '2026-12-04'
  });

  assert.equal(clean.date, '2026-12-20');
  assert.equal(clean.clientName, '');
  assert.equal(clean.clientPhone, '');
  assert.equal(clean.clientEmail, '');
  assert.equal(clean.clientBirthDate, '');
  assert.equal(clean.selectedServiceId, '', 'Procedimento deve iniciar vazio, sem pré-selecionar Alongamento');
  assert.equal(clean.time, '', 'Horário deve iniciar vazio, sem pré-preencher 14:30');
  assert.deepEqual(clean.additionalServiceIds, []);
  assert.equal(clean.customRequest, '');
  assert.equal(clean.appointmentLocation, 'salon');
  assert.equal(clean.homeAddress, '');
  assert.equal(clean.isRecurring, false);
  assert.equal(clean.notes, '');
});

test('ManualBookingModal, CalendarTab, and App guarantee clean remount, no preselected service/time, autocomplete off, and calendar date sync', () => {
  const modalSource = fs.readFileSync(
    path.join(repoRoot, 'src', 'components', 'Modals', 'ManualBookingModal.tsx'),
    'utf8'
  );
  const calendarSource = fs.readFileSync(
    path.join(repoRoot, 'src', 'components', 'Admin', 'CalendarTab.tsx'),
    'utf8'
  );
  const appSource = fs.readFileSync(
    path.join(repoRoot, 'src', 'App.tsx'),
    'utf8'
  );

  // ManualBookingModal must never pre-select services[0] or hardcode 14:30
  assert.equal(modalSource.includes('services[0]?.id'), false, 'Não deve pré-selecionar o primeiro procedimento');
  assert.equal(modalSource.includes('|| services[0]'), false, 'Não deve fazer fallback automático para services[0]');
  assert.equal(modalSource.includes("useState('14:30')"), false, 'Não deve pré-preencher horário 14:30');
  assert.ok(modalSource.includes('Selecione um procedimento...'), 'Select de procedimento deve começar em branco');
  assert.ok(modalSource.includes('autoComplete="off"'), 'Formulário deve desativar autocomplete do navegador/iPad');
  assert.ok(modalSource.includes('resetFormState(initialDate)'), 'Deve resetar todos os campos ao abrir/fechar/salvar');

  // CalendarTab exposes direct booking action on the clicked date and syncs selected date upwards
  assert.ok(calendarSource.includes('Agendar nesta data'), 'Calendário deve ter botão direto para agendar na data clicada');
  assert.ok(calendarSource.includes('onSelectedDateChange'), 'CalendarTab deve sincronizar data selecionada com o App');

  // App remounts ManualBookingModal fresh on every open and passes clicked calendar date from AdminHeader too
  assert.ok(appSource.includes('key={manualBookingOpenCount}'), 'App deve remontar ManualBookingModal limpo a cada abertura');
  assert.ok(appSource.includes("adminTab === 'agenda-bloqueios' ? { date: selectedCalendarDate } : undefined"));
});
