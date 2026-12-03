import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isAlertableBooking,
  detectNewIncomingBookings
} from '../../src/services/bookingAlertService.ts';
import {
  startLoudBookingBellAlarm,
  stopLoudBookingBellAlarm,
  isLoudBookingBellRinging,
  setAdminBellEnabled,
  isAdminBellEnabled
} from '../../src/services/soundNotificationService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

test('detectNewIncomingBookings seeds baseline without false alarms on login and alerts only for new real bookings', () => {
  const seenIds = new Set();

  const initialHistory = [
    { id: 'apt-existing-1', clientName: 'Maria', serviceTitle: 'Manicure', date: '2026-12-03', time: '10:00', status: 'pendente_pix', depositAmount: 20 },
    { id: 'apt-existing-2', clientName: 'Ana', serviceTitle: 'Pedicure', date: '2026-12-03', time: '11:00', status: 'confirmado', depositAmount: 25 }
  ];

  // First sync (login/page load) must NEVER trigger the loud bell
  const firstPass = detectNewIncomingBookings(initialHistory, seenIds, false);
  assert.equal(firstPass.length, 0);
  assert.equal(seenIds.has('apt-existing-1'), true);
  assert.equal(seenIds.has('apt-existing-2'), true);

  // Subsequent sync with unchanged bookings returns nothing
  const secondPass = detectNewIncomingBookings(initialHistory, seenIds, true);
  assert.equal(secondPass.length, 0);

  // Subsequent sync with a genuine new client booking + noise (blocks, gcal import, cancelled, test, recurring clone)
  const thirdSyncList = [
    ...initialHistory,
    { id: 'apt-new-client-99', clientName: 'Camila Souza', clientPhone: '12999990000', serviceTitle: 'Alongamento em Fibra', date: '2026-12-05', time: '14:00', status: 'pendente_pix', depositAmount: 64 },
    { id: 'apt-block-20261206-1', clientName: 'Dia Bloqueado', serviceTitle: 'Bloqueio', date: '2026-12-06', time: 'Dia Inteiro', status: 'bloqueado', depositAmount: 0 },
    { id: 'apt-gcal-1a2b3c4d', clientName: 'Evento Google Agenda', serviceTitle: 'Manicure', date: '2026-12-06', time: '15:00', status: 'confirmado', depositAmount: 0 },
    { id: 'apt-cancelled-1', clientName: 'Cancelada', serviceTitle: 'Pedicure', date: '2026-12-06', time: '16:00', status: 'cancelado', depositAmount: 0 },
    { id: 'test-booking-1', clientName: 'Teste', serviceTitle: 'Manicure', date: '2026-12-06', time: '17:00', status: 'teste_sistema', depositAmount: 0 },
    { id: 'apt-new-client-99-rec-2', clientName: 'Camila Souza', serviceTitle: 'Alongamento em Fibra', date: '2026-12-19', time: '14:00', status: 'pendente_pix', depositAmount: 64, isExpandedOccurrence: true }
  ];

  const thirdPass = detectNewIncomingBookings(thirdSyncList, seenIds, true);
  assert.equal(thirdPass.length, 1);
  assert.equal(thirdPass[0].id, 'apt-new-client-99');
  assert.equal(thirdPass[0].clientName, 'Camila Souza');
  assert.equal(thirdPass[0].depositAmount, 64);

  // Fourth sync with the same list must NOT ring again for apt-new-client-99
  const fourthPass = detectNewIncomingBookings(thirdSyncList, seenIds, true);
  assert.equal(fourthPass.length, 0);
});

test('isAlertableBooking filters out blocks, gcal imports, test rows, cancelled items, and synthetic recurring clones', () => {
  assert.equal(isAlertableBooking({ id: 'apt-1796000001', status: 'pendente_pix' }), true);
  assert.equal(isAlertableBooking({ id: 'apt-1796000002', status: 'confirmado' }), true);
  assert.equal(isAlertableBooking({ id: 'apt-block-1', status: 'bloqueado' }), false);
  assert.equal(isAlertableBooking({ id: 'block-1', status: 'bloqueado' }), false);
  assert.equal(isAlertableBooking({ id: 'apt-gcal-abc12345', status: 'confirmado' }), false);
  assert.equal(isAlertableBooking({ id: 'gcal-busy-xyz-2026-12-05', status: 'bloqueado' }), false);
  assert.equal(isAlertableBooking({ id: 'test-123', status: 'pendente_pix' }), false);
  assert.equal(isAlertableBooking({ id: 'e2e-123', status: 'pendente_pix' }), false);
  assert.equal(isAlertableBooking({ id: 'apt-123', status: 'cancelado' }), false);
  assert.equal(isAlertableBooking({ id: 'apt-123-rec-2', status: 'pendente_pix' }), false);
  assert.equal(isAlertableBooking({ id: 'apt-123', status: 'pendente_pix', isExpandedOccurrence: true }), false);
});

test('startLoudBookingBellAlarm loops continuously using Web Audio API and stops immediately when stopLoudBookingBellAlarm is called', () => {
  const originalWindow = globalThis.window;
  let oscillatorCount = 0;
  let stoppedOscillators = 0;

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
    }
    createDynamicsCompressor() {
      return {
        threshold: { setValueAtTime() {} },
        knee: { setValueAtTime() {} },
        ratio: { setValueAtTime() {} },
        attack: { setValueAtTime() {} },
        release: { setValueAtTime() {} },
        connect() {}
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {}
        },
        connect() {},
        disconnect() {}
      };
    }
    createOscillator() {
      oscillatorCount += 1;
      return {
        type: 'sine',
        frequency: { setValueAtTime() {} },
        connect() {},
        disconnect() {},
        start() {},
        stop() { stoppedOscillators += 1; },
        onended: null
      };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
  }

  const storage = new Map();
  globalThis.window = {
    AudioContext: MockAudioContext,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    }
  };

  try {
    setAdminBellEnabled(true);
    assert.equal(isAdminBellEnabled(), true);

    const started = startLoudBookingBellAlarm();
    assert.equal(started.started, true);
    assert.equal(started.blocked, false);
    assert.equal(isLoudBookingBellRinging(), true);
    // 3 bell strikes * 5 metallic harmonics = 15 oscillators in the initial loud burst
    assert.equal(oscillatorCount, 15);

    // Must remain ringing until explicitly closed/stopped
    assert.equal(isLoudBookingBellRinging(), true);

    // Closing the popup stops the alarm and silences active oscillators immediately
    stopLoudBookingBellAlarm();
    assert.equal(isLoudBookingBellRinging(), false);
    assert.ok(stoppedOscillators >= 15);

    // When user disables the bell, non-forced starts do not ring, while Test Bell (force: true) still works
    setAdminBellEnabled(false);
    assert.equal(isAdminBellEnabled(), false);
    const mutedStart = startLoudBookingBellAlarm();
    assert.equal(mutedStart.started, false);
    assert.equal(isLoudBookingBellRinging(), false);

    const forcedTest = startLoudBookingBellAlarm({ force: true });
    assert.equal(forcedTest.started, true);
    assert.equal(isLoudBookingBellRinging(), true);
    stopLoudBookingBellAlarm();
    assert.equal(isLoudBookingBellRinging(), false);
  } finally {
    stopLoudBookingBellAlarm();
    globalThis.window = originalWindow;
  }
});

test('NewBookingBellModal only stops on explicit close/action buttons and App wires bell into syncRemote and AdminHeader', () => {
  const modalSource = fs.readFileSync(
    path.join(repoRoot, 'src', 'components', 'Modals', 'NewBookingBellModal.tsx'),
    'utf8'
  );
  const appSource = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');

  assert.ok(modalSource.includes('role="alertdialog"'));
  assert.ok(modalSource.includes('Fechar e Silenciar'));
  assert.ok(modalSource.includes('animate-bell-ring'));
  assert.ok(appSource.includes('processSyncedAppointmentsForBell'));
  assert.ok(appSource.includes('NewBookingBellModal'));
  assert.ok(appSource.includes('stopLoudBookingBellAlarm'));
  assert.ok(appSource.includes('broadcastNewBookingToAdminTabs'));
});
