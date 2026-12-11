import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  MIN_PUBLIC_BOOKING_LEAD_MINUTES,
  ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES,
  MIN_PUBLIC_BOOKING_LEAD_ERROR,
  getPublicBookingLeadMinutesForProfessional,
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

test('Frontend: antecedência mínima de 30 minutos para Angélica e agendamento direto (0 min) para Angelina', () => {
  assert.equal(MIN_PUBLIC_BOOKING_LEAD_MINUTES, 30);
  assert.equal(ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES, 0);
  assert.equal(getPublicBookingLeadMinutesForProfessional('angelica'), 30);
  assert.equal(getPublicBookingLeadMinutesForProfessional(''), 30);
  assert.equal(getPublicBookingLeadMinutesForProfessional('angelina'), 0);
  assert.match(MIN_PUBLIC_BOOKING_LEAD_ERROR, /30 minutos de antecedência/i);

  const now0845 = { dateIso: '2026-12-10', minutesOfDay: 8 * 60 + 45 };

  // Angélica (30 min): passado e < 30 min devem bloquear; >= 30 min libera
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:00', now0845, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:45', now0845, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:00', now0845, 30), false, 'Angélica 08:45 -> 09:00 (+15 min) deve bloquear');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:14', now0845, 30), false, 'Angélica 08:45 -> 09:14 (+29 min) deve bloquear');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:15', now0845, 30), true, 'Angélica 08:45 -> 09:15 (+30 min exatos) deve liberar');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:30', now0845, 30), true, 'Angélica 08:45 -> 09:30 (+45 min) deve liberar');

  // Angelina (direto / 0 min): passado bloqueia, mas 08:50 e 09:00 liberam direto
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:30', now0845, 0), false, 'Angelina horário passado bloqueia');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:45', now0845, 0), false, 'Angelina horário atual exato bloqueia');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '08:50', now0845, 0), true, 'Angelina 08:45 -> 08:50 (+5 min) libera direto');
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:00', now0845, 0), true, 'Angelina 08:45 -> 09:00 (+15 min) libera direto');

  // Data passada bloqueia, data futura libera
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-09', '15:00', now0845, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-09', '15:00', now0845, 0), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '07:00', now0845, 30), true);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-15', '07:00', now0845, 30), true);

  // Virada de meia-noite: 23:45 hoje -> 00:00 amanhã (+15 min) bloqueia para Angélica (30m) e libera para Angelina (direto)
  const now2345 = { dateIso: '2026-12-10', minutesOfDay: 23 * 60 + 45 };
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '00:00', now2345, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '00:15', now2345, 30), true);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-11', '00:00', now2345, 0), true);
});

test('BookingWizard: usa validação por profissional (30 min Angélica, direto Angelina) e revalidação no envio', () => {
  const wizardSource = fs.readFileSync(path.join(rootDir, 'src/components/BookingWizard.tsx'), 'utf8');
  assert.ok(wizardSource.includes('getPublicBookingLeadMinutesForProfessional'));
  assert.ok(wizardSource.includes('isSlotMeetingMinimumLeadTime'));
  assert.ok(wizardSource.includes('MIN_PUBLIC_BOOKING_LEAD_ERROR'));
  assert.ok(wizardSource.includes('Antecedência mínima de'));
  assert.ok(wizardSource.includes('Agendamento direto liberado'));
  assert.ok(wizardSource.includes('Mín. ${requiredLeadMinutes}m'));
  assert.ok(wizardSource.includes("dispatchResult.code === 'MIN_LEAD_TIME_NOT_MET'"));
});

test('Apps Script: bloqueia Angélica < 30 min (09:45 -> 10:00), libera >= 30 min (10:15), libera Angelina direto (10:00) e permite encaixe administrativo', () => {
  const { post, adminToken, appointmentsSheet } = createLeadTimeCodeGsHarness({
    dateKey: '2026-12-10',
    minutesOfDay: 9 * 60 + 45 // 09:45 em São Paulo (dentro do expediente de ambas)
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
    time: '10:00',
    depositAmount: 18,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    professionalId: 'angelica',
    isE2ETest: true,
    ...overrides
  });

  // 1. Cliente pública com Angélica tentando 10:00 às 09:45 (+15 min) -> BLOQUEADO (< 30 min)
  const tooSoon15 = post(makePayload({ time: '10:00', professionalId: 'angelica' }));
  assert.equal(tooSoon15.status, 'error');
  assert.equal(tooSoon15.persisted, false);
  assert.equal(tooSoon15.conflict, true);
  assert.equal(tooSoon15.code, 'MIN_LEAD_TIME_NOT_MET');
  assert.match(tooSoon15.message, /30 minutos de antecedência/i);
  assert.equal(appointmentsSheet._rows.length, baseRows);

  // 2. Cliente pública com Angélica tentando 10:15 às 09:45 (+30 min exatos) -> PERMITIDO
  const allowed30 = post(makePayload({ time: '10:15', professionalId: 'angelica' }));
  assert.equal(allowed30.status, 'success', allowed30.message);
  assert.equal(allowed30.persisted, true);
  assert.equal(appointmentsSheet._rows.length, baseRows + 1);

  // 3. Cliente pública com Angelina tentando 10:00 às 09:45 (+15 min) -> PERMITIDO DIRETO!
  const angelinaDirect = post(makePayload({ time: '10:00', professionalId: 'angelina' }));
  assert.equal(angelinaDirect.status, 'success', angelinaDirect.message);
  assert.equal(angelinaDirect.persisted, true);
  assert.equal(appointmentsSheet._rows.length, baseRows + 2);

  // 4. Cliente pública com Angelina tentando horário JÁ PASSADO (09:30 às 09:45) -> BLOQUEADO
  const angelinaPast = post(makePayload({ time: '09:30', professionalId: 'angelina' }));
  assert.equal(angelinaPast.status, 'error');
  assert.equal(angelinaPast.code, 'MIN_LEAD_TIME_NOT_MET');
  assert.equal(appointmentsSheet._rows.length, baseRows + 2);

  // 5. Encaixe manual administrativo (Angélica autenticada) às 10:00 (+15 min) -> PERMITIDO
  const adminWalkIn = post(makePayload({
    time: '10:00',
    professionalId: 'angelica',
    status: 'confirmado',
    adminOverride: true,
    allowClientOverlap: true,
    token: adminToken
  }));
  assert.equal(adminWalkIn.status, 'success', adminWalkIn.message);
  assert.equal(adminWalkIn.persisted, true);
  assert.equal(appointmentsSheet._rows.length, baseRows + 3);
});

test('Apps Script: respeita virada de meia-noite na antecedência de 30 minutos (Angélica) e direto (Angelina)', () => {
  const { context } = createLeadTimeCodeGsHarness({
    dateKey: '2026-12-10',
    minutesOfDay: 23 * 60 + 45 // 23:45
  });

  const block0000 = context.validatePublicMinimumLeadTime_('2026-12-11', '00:00', 30);
  assert.equal(block0000.allowed, false);

  const allow0015 = context.validatePublicMinimumLeadTime_('2026-12-11', '00:15', 30);
  assert.equal(allow0015.allowed, true);

  const allowAngelina0000 = context.validatePublicMinimumLeadTime_('2026-12-11', '00:00', 0);
  assert.equal(allowAngelina0000.allowed, true);
});
