import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  MIN_PUBLIC_BOOKING_LEAD_MINUTES,
  MIN_PUBLIC_BOOKING_LEAD_ERROR,
  isSlotMeetingMinimumLeadTime
} from '../../src/services/agendaAvailabilityService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const line = [];
          const src = rows[row - 1 + r] || [];
          for (let c = 0; c < numCols; c++) {
            line.push(src[col - 1 + c] ?? '');
          }
          out.push(line);
        }
        return out;
      },
      getValue: () => (rows[row - 1] || [])[col - 1] ?? '',
      setValue: (val) => {
        while (rows.length < row) rows.push([]);
        while (rows[row - 1].length < col) rows[row - 1].push('');
        rows[row - 1][col - 1] = val;
      },
      setValues: (matrix) => {
        for (let r = 0; r < matrix.length; r++) {
          while (rows.length < row + r) rows.push([]);
          for (let c = 0; c < matrix[r].length; c++) {
            while (rows[row - 1 + r].length < col + c) rows[row - 1 + r].push('');
            rows[row - 1 + r][col - 1 + c] = matrix[r][c];
          }
        }
      },
      setFontWeight: () => {},
      setBackground: () => {},
      setFontColor: () => {}
    }),
    appendRow: (rowData) => { rows.push([...rowData]); },
    setFrozenRows: () => {},
    _rows: rows
  };
}

function createLeadTimeCodeGsHarness(pinnedNow) {
  const codeGsSource = fs.readFileSync(path.join(rootDir, 'apps-script/Code.gs'), 'utf8');

  const weeklySchedule = {
    slots: [],
    monday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    tuesday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    wednesday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    thursday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    friday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    saturday: { open: true, openTime: '07:00', closeTime: '19:30', intervals: [{ openTime: '07:00', closeTime: '19:30' }] },
    sunday: { open: false, openTime: '07:00', closeTime: '19:30', intervals: [] },
    dateOverrides: []
  };

  const scheduleSheet = createMockSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['WEEKLY_SCHEDULE', 'default', JSON.stringify(weeklySchedule), '2026-12-10T00:00:00Z'],
    [
      'APP_SETTING',
      'PAYMENT_CONFIG',
      JSON.stringify({ pixKey: 'pix-test@example.com', pixBeneficiary: 'Espaco Angelica', depositAmount: 40 }),
      '2026-12-10T00:00:00Z'
    ]
  ]);

  const servicesSheet = createMockSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'],
    ['manicure-tradicional', 'Manicure Tradicional', 'manicure', 45, 'R$ 45,00', '45 min', '', 'Cuidados completos', '', '', '[]', true, '2026-12-10T00:00:00Z'],
    ['alongamento-fibra', 'Alongamento na Fibra de Vidro', 'alongamento', 180, 'R$ 180,00', '2h', '', 'Fibra de vidro', '', '', '[]', true, '2026-12-10T00:00:00Z']
  ]);

  const appointmentsSheet = createMockSheet('Agendamentos', [
    [
      'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário',
      'Sinal', 'Status', 'ID Agendamento', 'Observações', 'Local', 'Endereço',
      'Serviços Adicionais', 'Pedido Personalizado', 'ID Serviço', 'Data de Nascimento',
      'Forma de Pagamento', 'Recorrência'
    ]
  ]);

  const sheets = {
    Agendamentos: appointmentsSheet,
    Servicos: servicesSheet,
    'Bloqueios e Disponibilidade': scheduleSheet
  };

  const spreadsheet = {
    getSheets: () => Object.values(sheets),
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    }
  };

  const scriptProps = {
    ADMIN_PASSWORD: 'senha-admin-teste',
    ADMIN_PASSWORD_HASH: '',
    STUDIO_OWNER_EMAIL: 'angelica@teste.com'
  };
  const cacheMap = new Map();

  const context = {
    console,
    Logger: { log: () => {} },
    Date,
    Math,
    JSON,
    Intl,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    Set,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    SpreadsheetApp: {
      openById: () => spreadsheet,
      getActiveSpreadsheet: () => spreadsheet,
      flush: () => {}
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null),
        setProperty: (k, v) => { scriptProps[k] = String(v); },
        deleteProperty: (k) => { delete scriptProps[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheMap.get(k) ?? null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        _content: str,
        setMimeType() { return this; },
        getContent() { return this._content; }
      })
    },
    MailApp: { sendEmail: () => {} },
    CalendarApp: {
      getDefaultCalendar: () => ({ getEvents: () => [] }),
      getCalendarById: () => ({ getEvents: () => [] })
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, value) => Array.from(crypto.createHash('sha256').update(String(value), 'utf8').digest()),
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, _tz, fmt) => {
        if (fmt === 'yyyy-MM-dd') return pinnedNow.dateKey;
        if (fmt === 'HH:mm') {
          const hh = String(Math.floor(pinnedNow.minutesOfDay / 60)).padStart(2, '0');
          const mm = String(pinnedNow.minutesOfDay % 60).padStart(2, '0');
          return `${hh}:${mm}`;
        }
        return pinnedNow.dateKey;
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  const post = (body) => {
    const out = context.doPost({ postData: { contents: JSON.stringify(body) }, parameter: {} });
    return JSON.parse(out.getContent());
  };

  const loginRes = post({ action: 'createAdminSession', password: 'senha-admin-teste' });
  assert.equal(loginRes.status, 'success');

  return { context, post, adminToken: loginRes.token, appointmentsSheet };
}

test('Frontend: antecedência mínima de 1 hora bloqueia 09:00 às 08:45 e libera a partir de 09:45', () => {
  assert.equal(MIN_PUBLIC_BOOKING_LEAD_MINUTES, 60);
  assert.match(MIN_PUBLIC_BOOKING_LEAD_ERROR, /1 hora de antecedência/i);

  const now0845 = { dateIso: '2026-12-10', minutesOfDay: 8 * 60 + 45 };

  // Mesmo dia: passado e < 60 min devem bloquear
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:00', now0845), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:45', now0845), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:00', now0845), false, '08:45 -> 09:00 (+15 min) deve bloquear');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:30', now0845), false, '08:45 -> 09:30 (+45 min) deve bloquear');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:44', now0845), false, '08:45 -> 09:44 (+59 min) deve bloquear');

  // Mesmo dia: >= 60 min deve liberar
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:45', now0845), true, '08:45 -> 09:45 (+60 min exatos) deve liberar');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '10:00', now0845), true, '08:45 -> 10:00 (+75 min) deve liberar');

  // Data passada bloqueia, data futura libera
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-09', '15:00', now0845), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '07:00', now0845), true);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-15', '07:00', now0845), true);

  // Virada de meia-noite: 23:30 hoje -> 00:15 amanhã (+45 min) bloqueia, 00:30 (+60 min) libera
  const now2330 = { dateIso: '2026-12-10', minutesOfDay: 23 * 60 + 30 };
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '00:15', now2330), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '00:30', now2330), true);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '07:00', now2330), true);
});

test('BookingWizard: usa validação de 1 hora mínima, rótulo Mín. 1h e revalidação no envio', () => {
  const wizardSource = fs.readFileSync(path.join(rootDir, 'src/components/BookingWizard.tsx'), 'utf8');
  assert.ok(wizardSource.includes('isSlotMeetingMinimumLeadTime'));
  assert.ok(wizardSource.includes('MIN_PUBLIC_BOOKING_LEAD_MINUTES'));
  assert.ok(wizardSource.includes('MIN_PUBLIC_BOOKING_LEAD_ERROR'));
  assert.ok(wizardSource.includes('Antecedência mínima de 1 hora'));
  assert.ok(wizardSource.includes("'Mín. 1h'"));
  assert.ok(wizardSource.includes("dispatchResult.code === 'MIN_LEAD_TIME_NOT_MET'"));
});

test('Apps Script: bloqueia agendamento público com menos de 1 hora (08:45 -> 09:00), libera >= 1 hora e permite encaixe administrativo', () => {
  const { post, adminToken, appointmentsSheet } = createLeadTimeCodeGsHarness({
    dateKey: '2026-12-10',
    minutesOfDay: 8 * 60 + 45 // 08:45 em São Paulo
  });
  const baseRows = appointmentsSheet._rows.length;

  const makePayload = (overrides = {}) => ({
    action: 'createBooking',
    appointmentId: `apt-lead-${crypto.randomUUID()}`,
    clientName: 'Luiza Fernandes',
    clientPhone: '(12) 99123-4567',
    clientBirthDate: '1995-05-10',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional',
    servicePrice: 'R$ 45,00',
    date: '2026-12-10',
    time: '09:00',
    depositAmount: 18,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true,
    ...overrides
  });

  // 1. Cliente pública tentando 09:00 às 08:45 (+15 min) -> BLOQUEADO
  const tooSoon15 = post(makePayload({ time: '09:00' }));
  assert.equal(tooSoon15.status, 'error');
  assert.equal(tooSoon15.persisted, false);
  assert.equal(tooSoon15.conflict, true);
  assert.equal(tooSoon15.code, 'MIN_LEAD_TIME_NOT_MET');
  assert.match(tooSoon15.message, /1 hora de antecedência/i);
  assert.equal(appointmentsSheet._rows.length, baseRows);

  // 2. Cliente pública tentando 09:30 às 08:45 (+45 min) -> BLOQUEADO
  const tooSoon45 = post(makePayload({ time: '09:30' }));
  assert.equal(tooSoon45.status, 'error');
  assert.equal(tooSoon45.code, 'MIN_LEAD_TIME_NOT_MET');
  assert.equal(appointmentsSheet._rows.length, baseRows);

  // 3. Cliente pública tentando 09:45 às 08:45 (+60 min exatos) -> PERMITIDO
  const allowed60 = post(makePayload({ time: '09:45' }));
  assert.equal(allowed60.status, 'success', allowed60.message);
  assert.equal(allowed60.persisted, true);
  assert.equal(appointmentsSheet._rows.length, baseRows + 1);

  // 4. Encaixe manual administrativo (Angélica autenticada) às 09:00 (+15 min) -> PERMITIDO
  const adminWalkIn = post(makePayload({
    time: '09:00',
    status: 'confirmado',
    adminOverride: true,
    token: adminToken
  }));
  assert.equal(adminWalkIn.status, 'success', adminWalkIn.message);
  assert.equal(adminWalkIn.persisted, true);
  assert.equal(appointmentsSheet._rows.length, baseRows + 2);
});

test('Apps Script: respeita virada de meia-noite na antecedência mínima de 1 hora', () => {
  const { context } = createLeadTimeCodeGsHarness({
    dateKey: '2026-12-10',
    minutesOfDay: 23 * 60 + 30 // 23:30
  });

  const block0015 = context.validatePublicMinimumLeadTime_('2026-12-11', '00:15', 60);
  assert.equal(block0015.allowed, false);

  const allow0030 = context.validatePublicMinimumLeadTime_('2026-12-11', '00:30', 60);
  assert.equal(allow0030.allowed, true);
});
