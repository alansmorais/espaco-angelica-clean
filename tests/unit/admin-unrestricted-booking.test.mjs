import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  findRealClientOverlaps,
  isRealScheduledClientAppointment,
  mergeAvailabilityWithAdminAppointments,
  validateOccurrenceSlot,
  validateRecurringOccurrences
} from '../../src/services/recurrenceService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

function createSheet(name, initialRows) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => (rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      getDisplayValue: () => String(rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const line = rows[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(line[col - 1 + c] ?? '');
          }
          out.push(slice);
        }
        return out;
      },
      setValues: (vals) => {
        for (let r = 0; r < numRows; r++) {
          const targetRow = row - 1 + r;
          while (rows.length <= targetRow) rows.push([]);
          for (let c = 0; c < numCols; c++) {
            while (rows[targetRow].length <= col - 1 + c) rows[targetRow].push('');
            rows[targetRow][col - 1 + c] = vals[r][c];
          }
        }
      },
      setValue: (val) => {
        const targetRow = row - 1;
        while (rows.length <= targetRow) rows.push([]);
        while (rows[targetRow].length <= col - 1) rows[targetRow].push('');
        rows[targetRow][col - 1] = val;
      }
    }),
    appendRow: (newRow) => rows.push([...newRow]),
    deleteRow: (rowNumber) => rows.splice(rowNumber - 1, 1),
    _rows: rows
  };
}

function createBookingHarness({ calendarBusy = false } = {}) {
  const propertiesStore = new Map([
    ['ADMIN_PASSWORD', 'segredo-admin-123']
  ]);
  const cacheStore = new Map();

  const weeklySchedule = {
    slots: [],
    monday: { open: true, openTime: '09:30', closeTime: '20:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '20:00' }] },
    tuesday: { open: true, openTime: '07:00', closeTime: '17:00', intervals: [{ openTime: '07:00', closeTime: '10:50' }, { openTime: '13:30', closeTime: '17:00' }] },
    wednesday: { open: true, openTime: '09:30', closeTime: '20:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '20:00' }] },
    thursday: { open: true, openTime: '07:00', closeTime: '17:00', intervals: [{ openTime: '07:00', closeTime: '10:50' }, { openTime: '13:30', closeTime: '17:00' }] },
    friday: { open: true, openTime: '09:30', closeTime: '20:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '20:00' }] },
    saturday: { open: true, openTime: '11:30', closeTime: '18:00', intervals: [{ openTime: '11:30', closeTime: '18:00' }] },
    sunday: { open: false, openTime: '07:00', closeTime: '20:00', intervals: [] },
    dateOverrides: []
  };

  const scheduleSheet = createSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['WEEKLY_SCHEDULE', 'default', JSON.stringify(weeklySchedule), '2026-12-04T00:00:00Z'],
    [
      'APP_SETTING',
      'PAYMENT_CONFIG',
      JSON.stringify({ pixKey: 'pix-test@example.com', pixBeneficiary: 'Espaco Angelica', depositAmount: 40 }),
      '2026-12-04T00:00:00Z'
    ],
    [
      'SCHEDULE_BLOCK',
      'block-2026-12-11',
      JSON.stringify({ id: 'block-2026-12-11', date: '2026-12-11', allDay: true, reason: 'Folga', active: true }),
      '2026-12-04T00:00:00Z'
    ]
  ]);

  const servicesSheet = createSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'],
    ['manicure-tradicional', 'Manicure Tradicional', 'manicure', 45, 'R$ 45,00', '60 min', '', 'Cuidados completos', '', '', '[]', true, '2026-12-04T00:00:00Z'],
    ['alongamento-fibra', 'Alongamento em Fibra', 'alongamento', 220, 'R$ 220,00', '90 min', '', 'Fibra de vidro', '', '', '[]', true, '2026-12-04T00:00:00Z']
  ]);

  const appointmentsSheet = createSheet('Agendamentos', [
    [
      'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário',
      'Sinal', 'Status', 'ID Agendamento', 'Observações', 'Local', 'Endereço',
      'Serviços Adicionais', 'Pedido Personalizado', 'ID Serviço', 'Data de Nascimento',
      'Forma de Pagamento', 'Recorrência'
    ],
    [
      new Date('2026-12-04T08:00:00Z'), 'Maria Silva', '(12) 99999-1111', '',
      'Alongamento em Fibra', '2026-12-04', '13:30', 88, 'confirmado', 'apt-existing-maria',
      '', 'salon', '', '[]', '', 'alongamento-fibra', '1995-05-10', 'pix', ''
    ],
    [
      new Date('2026-12-04T08:00:00Z'), 'Dia Bloqueado', '', '',
      'Bloqueio de Agenda — Folga', '2026-12-11', 'Dia Inteiro', 0, 'bloqueado', 'apt-block-20261211',
      'Folga', 'salon', '', '[]', '', '', '', '', ''
    ]
  ]);

  const sheetsByName = {
    'Bloqueios e Disponibilidade': scheduleSheet,
    'Servicos': servicesSheet,
    'Agendamentos': appointmentsSheet
  };

  const spreadsheet = {
    getSheets: () => Object.values(sheetsByName),
    getSheetByName: (name) => sheetsByName[name] || null
  };

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      openById: () => spreadsheet,
      flush: () => {}
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propertiesStore.has(k) ? propertiesStore.get(k) : null),
        setProperty: (k, v) => { propertiesStore.set(k, String(v)); },
        deleteProperty: (k) => { propertiesStore.delete(k); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ setMimeType() { return this; }, getContent: () => text })
    },
    MailApp: { sendEmail: () => {} },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"status":1}' }) },
    CalendarApp: {
      getDefaultCalendar: () => ({
        getEvents: (dayStart) => {
          if (!calendarBusy) return [];
          const start = new Date(dayStart.getTime() + 11 * 60 * 60000);
          const end = new Date(dayStart.getTime() + 12 * 60 * 60000);
          return [{
            isAllDayEvent: () => false,
            getStartTime: () => start,
            getEndTime: () => end,
            getTitle: () => 'Treino Academia'
          }];
        }
      })
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, value) => Array.from(crypto.createHash('sha256').update(String(value), 'utf8').digest()),
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, _tz, fmt) => {
        const y = date.getUTCFullYear();
        const m = String(date.getUTCMonth() + 1).padStart(2, '0');
        const d = String(date.getUTCDate()).padStart(2, '0');
        if (fmt === 'yyyy-MM-dd') return `${y}-${m}-${d}`;
        return `${y}-${m}-${d}`;
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  // Use a future/today date stable across test runs by pinning isBookingDateInFutureOrToday
  context.isBookingDateInFutureOrToday = () => true;

  const post = (body) => {
    const out = context.doPost({ postData: { contents: JSON.stringify(body) }, parameter: {} });
    return JSON.parse(out.getContent());
  };

  const loginRes = post({ action: 'createAdminSession', password: 'segredo-admin-123' });
  assert.equal(loginRes.status, 'success');
  const adminToken = loginRes.token;

  return { context, post, adminToken, appointmentsSheet };
}

function makeBaseBookingPayload(overrides = {}) {
  return {
    action: 'createBooking',
    appointmentId: `apt-test-${crypto.randomUUID()}`,
    clientName: 'Ana Paula',
    clientPhone: '(12) 98888-7777',
    clientBirthDate: '1993-04-12',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional',
    date: '2026-12-04',
    time: '11:00',
    status: 'confirmado',
    depositAmount: 18,
    depositStatus: 'liquidado',
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true,
    ...overrides
  };
}

test('Apps Script: site público continua bloqueado às 11:00 (pausa entre turnos) e não aceita adminOverride sem token válido', () => {
  const { post, appointmentsSheet } = createBookingHarness({ calendarBusy: true });
  const initialRows = appointmentsSheet._rows.length;

  // 1. Cliente pública tentando 11:00 na pausa de sexta (10:50–13:30)
  const publicRes = post(makeBaseBookingPayload({ date: '2026-12-04', time: '11:00' }));
  assert.equal(publicRes.status, 'error');
  assert.equal(publicRes.persisted, false);
  assert.equal(publicRes.code, 'SLOT_UNAVAILABLE');
  assert.match(publicRes.message, /fora do expediente/i);
  assert.equal(appointmentsSheet._rows.length, initialRows);

  // 2. Tentativa forjada de adminOverride sem token
  const forgedNoToken = post(makeBaseBookingPayload({
    date: '2026-12-04',
    time: '11:00',
    adminOverride: true,
    allowClientOverlap: true
  }));
  assert.equal(forgedNoToken.status, 'error');
  assert.equal(forgedNoToken.persisted, false);
  assert.equal(forgedNoToken.code, 'ADMIN_AUTH_REQUIRED');
  assert.equal(appointmentsSheet._rows.length, initialRows);

  // 3. Tentativa forjada com token falso
  const forgedBadToken = post(makeBaseBookingPayload({
    date: '2026-12-04',
    time: '11:00',
    adminOverride: true,
    token: 'token-falso-123'
  }));
  assert.equal(forgedBadToken.status, 'error');
  assert.equal(forgedBadToken.persisted, false);
  assert.equal(forgedBadToken.code, 'ADMIN_AUTH_REQUIRED');
  assert.equal(appointmentsSheet._rows.length, initialRows);
});

test('Apps Script: administradora autenticada agenda livremente na pausa (11:00), domingo fechado, dia bloqueado e sobre evento do Google Agenda', () => {
  const { post, adminToken, appointmentsSheet } = createBookingHarness({ calendarBusy: true });

  // 1. Pausa entre turnos às 11:00 + evento "Treino Academia" ocupado no Google Agenda
  const breakRes = post(makeBaseBookingPayload({
    date: '2026-12-04',
    time: '11:00',
    adminOverride: true,
    token: adminToken
  }));
  assert.equal(breakRes.status, 'success', breakRes.message);
  assert.equal(breakRes.persisted, true);

  // 2. Domingo fechado (2026-12-06)
  const sundayRes = post(makeBaseBookingPayload({
    date: '2026-12-06',
    time: '10:00',
    adminOverride: true,
    token: adminToken
  }));
  assert.equal(sundayRes.status, 'success', sundayRes.message);
  assert.equal(sundayRes.persisted, true);

  // 3. Dia bloqueado (Dia Inteiro na planilha e em Bloqueios e Disponibilidade)
  const blockedDayRes = post(makeBaseBookingPayload({
    date: '2026-12-11',
    time: '15:00',
    adminOverride: true,
    token: adminToken
  }));
  assert.equal(blockedDayRes.status, 'success', blockedDayRes.message);
  assert.equal(blockedDayRes.persisted, true);

  // Confirmar que as 3 linhas foram gravadas
  assert.equal(appointmentsSheet._rows.length, 3 + 3);
});

test('Apps Script: administradora recebe CLIENT_OVERLAP ao sobrepor outra cliente real e grava ao confirmar allowClientOverlap=true (preservando anti-duplicidade)', () => {
  const { post, adminToken, appointmentsSheet } = createBookingHarness();
  const initialRows = appointmentsSheet._rows.length;
  const aptId = 'apt-admin-overlap-test-1';

  // Maria Silva está marcada em 2026-12-04 às 13:30 (90 min -> até 15:00).
  // 1ª tentativa às 14:00 sem allowClientOverlap -> devolve CLIENT_OVERLAP com dados da cliente
  const firstAttempt = post(makeBaseBookingPayload({
    appointmentId: aptId,
    date: '2026-12-04',
    time: '14:00',
    adminOverride: true,
    allowClientOverlap: false,
    token: adminToken
  }));
  assert.equal(firstAttempt.status, 'error');
  assert.equal(firstAttempt.persisted, false);
  assert.equal(firstAttempt.clientOverlap, true);
  assert.equal(firstAttempt.code, 'CLIENT_OVERLAP');
  assert.equal(firstAttempt.conflictingClientName, 'Maria Silva');
  assert.equal(firstAttempt.conflictingTime, '13:30');
  assert.equal(appointmentsSheet._rows.length, initialRows);

  // 2ª tentativa confirmada com allowClientOverlap=true -> grava normalmente
  const confirmedAttempt = post(makeBaseBookingPayload({
    appointmentId: aptId,
    date: '2026-12-04',
    time: '14:00',
    adminOverride: true,
    allowClientOverlap: true,
    token: adminToken
  }));
  assert.equal(confirmedAttempt.status, 'success', confirmedAttempt.message);
  assert.equal(confirmedAttempt.persisted, true);
  assert.equal(appointmentsSheet._rows.length, initialRows + 1);

  // Reenvio acidental do mesmo ID (duplo clique) continua idempotente e não duplica
  const retrySameId = post(makeBaseBookingPayload({
    appointmentId: aptId,
    date: '2026-12-04',
    time: '14:00',
    adminOverride: true,
    allowClientOverlap: true,
    token: adminToken
  }));
  assert.equal(retrySameId.status, 'success');
  assert.equal(retrySameId.duplicate, true);
  assert.equal(appointmentsSheet._rows.length, initialRows + 1);
});

test('Frontend recurrenceService: findRealClientOverlaps e ignoreScheduleAndBlocks ignoram pausas/bloqueios/Google Agenda e alertam apenas sobre clientes reais', () => {
  const appointments = [
    { id: 'apt-real-1', clientName: 'Maria Silva', serviceTitle: 'Alongamento em Fibra', serviceDuration: '90 min', date: '2026-12-04', time: '13:30', status: 'confirmado' },
    { id: 'apt-cancelled', clientName: 'Joana Cancelada', serviceTitle: 'Manicure', serviceDuration: '60 min', date: '2026-12-04', time: '11:00', status: 'cancelado' },
    { id: 'apt-block-1', clientName: 'Horário Bloqueado', serviceTitle: 'Bloqueio: Folga', serviceDuration: '10:50 às 13:30', date: '2026-12-04', time: '10:50 às 13:30', status: 'bloqueado' },
    { id: 'gcal-busy-treino-2026-12-04', clientName: 'Treino', serviceTitle: 'Google Agenda', serviceDuration: '60 min', date: '2026-12-04', time: '11:00 às 12:00', status: 'bloqueado' }
  ];

  assert.equal(isRealScheduledClientAppointment(appointments[0]), true);
  assert.equal(isRealScheduledClientAppointment(appointments[1]), false);
  assert.equal(isRealScheduledClientAppointment(appointments[2]), false);
  assert.equal(isRealScheduledClientAppointment(appointments[3]), false);

  // 11:00 com 90 min (11:00 às 12:30): livre de clientes reais apesar de bloqueio/Google Agenda/cancelado
  const noOverlap = findRealClientOverlaps({
    dates: ['2026-12-04'],
    time: '11:00',
    durationMinutes: 90,
    appointments
  });
  assert.equal(noOverlap.length, 0);

  // 12:30 com 90 min (12:30 às 14:00): encavala em Maria Silva (13:30–15:00)
  const withOverlap = findRealClientOverlaps({
    dates: ['2026-12-04'],
    time: '12:30',
    durationMinutes: 90,
    appointments
  });
  assert.equal(withOverlap.length, 1);
  assert.equal(withOverlap[0].clientName, 'Maria Silva');
  assert.equal(withOverlap[0].time, '13:30');
  assert.equal(withOverlap[0].endTime, '15:00');

  // mergeAvailabilityWithAdminAppointments preserva nome da cliente do painel mesmo usando disponibilidade pública atualizada
  const freshPublicSlots = [
    { id: 'apt-real-1', date: '2026-12-04', time: '13:30', status: 'confirmado', serviceDuration: '90 min' },
    { id: 'apt-new-remote', date: '2026-12-04', time: '16:00', status: 'pendente_pix', serviceDuration: '60 min' }
  ];
  const merged = mergeAvailabilityWithAdminAppointments(appointments, freshPublicSlots);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].clientName, 'Maria Silva');
  assert.equal(merged[0].serviceTitle, 'Alongamento em Fibra');
  assert.equal(merged[1].id, 'apt-new-remote');

  // validateOccurrenceSlot / validateRecurringOccurrences com ignoreScheduleAndBlocks=true
  const splitFriday = [
    { dayKey: 'sex', dayLabel: 'Sexta-feira', isOpen: true, openTime: '09:30', closeTime: '20:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '20:00' }] }
  ];
  const strictCheck = validateOccurrenceSlot({
    date: '2026-12-04',
    time: '11:00',
    durationMinutes: 60,
    daySchedules: splitFriday,
    blockedDates: ['2026-12-04'],
    appointments
  });
  assert.equal(strictCheck.valid, false, 'Validação padrão continua bloqueando 11:00 fora do expediente');

  const adminCheck = validateOccurrenceSlot({
    date: '2026-12-04',
    time: '11:00',
    durationMinutes: 60,
    daySchedules: splitFriday,
    blockedDates: ['2026-12-04'],
    appointments,
    ignoreScheduleAndBlocks: true
  });
  assert.equal(adminCheck.valid, true, 'Modo admin ignora expediente e bloqueios quando não há cliente real');

  const adminRecurrence = validateRecurringOccurrences({
    baseDate: '2026-12-04',
    time: '11:00',
    durationMinutes: 60,
    frequencyOrType: 'weekly',
    totalSessions: 3,
    daySchedules: splitFriday,
    blockedDates: ['2026-12-04', '2026-12-11'],
    appointments,
    ignoreScheduleAndBlocks: true
  });
  assert.equal(adminRecurrence.valid, true);
});

test('Wiring: ManualBookingModal oferece confirmação em 1 clique, site público não envia adminOverride e Encaixe Extraordinário usa modal persistente', () => {
  const emailSvcSource = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'emailNotificationService.ts'), 'utf8');
  const modalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'ManualBookingModal.tsx'), 'utf8');
  const appSource = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
  const wizardSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BookingWizard.tsx'), 'utf8');

  // BookingWizard público nunca envia adminOverride
  assert.equal(/adminOverride/.test(wizardSource), false, 'BookingWizard público nunca deve enviar adminOverride');

  // emailNotificationService envia adminOverride + token apenas quando options.adminOverride === true
  assert.ok(emailSvcSource.includes('requestBody.adminOverride = true'));
  assert.ok(emailSvcSource.includes('requestBody.allowClientOverlap = Boolean(options?.allowClientOverlap)'));

  // ManualBookingModal exibe confirmação em 1 clique apenas para sobreposição com cliente real
  assert.ok(modalSource.includes('Confirmar Encaixe Mesmo Assim'));
  assert.ok(modalSource.includes('findRealClientOverlaps'));
  assert.ok(modalSource.includes('allowClientOverlap'));

  // App.tsx conecta Encaixe Extraordinário ao ManualBookingModal real (não ao protótipo local ExtraEncaixeModal)
  assert.equal(appSource.includes('<ExtraEncaixeModal'), false, 'App.tsx não deve mais renderizar o modal antigo que não gravava na planilha');
  assert.ok(appSource.includes('onOpenExtraEncaixeModal={(date) => openManualBookingModal({ date, encaixe: true })}'));
});
