import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

import {
  normalizeCanonicalAppointmentDate,
  normalizeCanonicalAppointmentTime
} from '../../src/services/notificationTemplates.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

async function loadEmailNotificationService() {
  const built = await esbuild.build({
    entryPoints: [path.join(repoRoot, 'src', 'services', 'emailNotificationService.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    define: { 'import.meta.env': '{}' }
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

function createTrackedSheet(name, initialRows, eventLog) {
  const rows = initialRows.map(row => [...row]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, row) => Math.max(max, row.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map(row => [...row])
    }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => (rows[row - 1] && rows[row - 1][col - 1] !== undefined ? rows[row - 1][col - 1] : ''),
      getValues: () => rows.slice(row - 1, row - 1 + numRows).map(r => r.slice(col - 1, col - 1 + numCols)),
      setValue: (val) => {
        eventLog.push({ type: 'sheet:setValue', sheet: name, row, col, val });
        while (rows.length < row) rows.push([]);
        while (rows[row - 1].length < col) rows[row - 1].push('');
        rows[row - 1][col - 1] = val;
      },
      setValues: (vals) => {
        eventLog.push({ type: 'sheet:setValues', sheet: name, row, col, vals });
        for (let r = 0; r < numRows; r++) {
          const targetRow = row - 1 + r;
          while (rows.length <= targetRow) rows.push([]);
          for (let c = 0; c < numCols; c++) {
            while (rows[targetRow].length <= col - 1 + c) rows[targetRow].push('');
            rows[targetRow][col - 1 + c] = vals[r][c];
          }
        }
      },
      setFontWeight: () => {}
    }),
    appendRow: (newRow) => {
      eventLog.push({ type: 'sheet:appendRow', sheet: name });
      rows.push([...newRow]);
    },
    _rows: rows
  };
}

function createAppsScriptEditHarness({
  calendarPatchError = null,
  calendarEventMissing = false,
  existingRow
} = {}) {
  const eventLog = [];
  const calendarCalls = {
    get: [],
    patch: [],
    insert: [],
    createEvent: [],
    parseDate: []
  };

  const defaultRow = existingRow || [
    '2026-11-28T10:00:00Z',
    'Giulia Freitas',
    '(12) 99999-1111',
    'giulia@example.com',
    'Alongamento em Fibra Slim + Esmaltação em Gel',
    '2026-11-03',
    '11:00',
    64,
    'confirmado',
    'apt-1793311222189',
    'Preferência por formato amendoado',
    'salon',
    '',
    '["adicional-esmaltacao-em-gel"]',
    '',
    'alongamento-fibra-slim',
    '1998-05-12',
    'pix',
    '',
    'evt-giulia-calendar-123'
  ];

  const agendamentosSheet = createTrackedSheet('Agendamentos', [
    [
      'Data Registro', 'Nome', 'WhatsApp', 'E-mail', 'Procedimento',
      'Data Agendada', 'Horário Agendado', 'Sinal Pix', 'Status Agendamento', 'ID',
      'Observações', 'Local', 'Endereço Domicílio', 'Serviços Adicionais (IDs)', 'Pedido Personalizado',
      'ID Serviço Principal', 'Data Nascimento', 'Forma de Pagamento', 'Recorrência', 'Google Calendar Event ID'
    ],
    defaultRow
  ], eventLog);

  const servicosSheet = createTrackedSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Subtítulo', 'Specs', 'Imagem', 'Ativo', 'Atualizado em'],
    ['alongamento-fibra-slim', 'Alongamento em Fibra Slim', 'alongamento', 160, 'R$ 160,00', '3h 00min', '', '', '', true, '2026-11-01'],
    ['manicure-tradicional', 'Manicure Tradicional', 'manicure', 50, 'R$ 50,00', '45 min', '', '', '', true, '2026-11-01']
  ], eventLog);

  const scheduleSheet = createTrackedSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em']
  ], eventLog);

  const sheetsByName = {
    Agendamentos: agendamentosSheet,
    Servicos: servicosSheet,
    'Bloqueios e Disponibilidade': scheduleSheet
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
      flush: () => eventLog.push({ type: 'sheet:flush' })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => {
          if (key === 'APPS_SCRIPT_TOKEN') return 'test-admin-token';
          if (key === 'GOOGLE_CALENDAR_ID') return 'angelikm19@gmail.com';
          return '';
        }
      })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        setMimeType() { return this; },
        getContent: () => text
      })
    },
    Session: {
      getScriptTimeZone: () => 'America/Sao_Paulo'
    },
    CalendarApp: {
      getCalendarById: () => ({
        createEvent: (...args) => {
          calendarCalls.createEvent.push(args);
          throw new Error('CalendarApp.createEvent must never be called during updateAppointment');
        }
      })
    },
    Calendar: {
      Events: {
        get: (calendarId, eventId) => {
          calendarCalls.get.push({ calendarId, eventId });
          eventLog.push({ type: 'calendar:get', calendarId, eventId });
          if (calendarEventMissing) return null;
          return {
            id: eventId,
            status: 'confirmed',
            summary: 'Alongamento em Fibra Slim - Giulia Freitas',
            start: { dateTime: '2026-11-03T14:00:00.000Z' },
            end: { dateTime: '2026-11-03T17:00:00.000Z' }
          };
        },
        patch: (resource, calendarId, eventId) => {
          calendarCalls.patch.push({ resource, calendarId, eventId });
          eventLog.push({ type: 'calendar:patch', calendarId, eventId, resource });
          if (calendarPatchError) {
            throw new Error(calendarPatchError);
          }
          return { id: eventId, ...resource };
        },
        insert: (...args) => {
          calendarCalls.insert.push(args);
          throw new Error('Calendar.Events.insert must never be called during updateAppointment');
        }
      }
    },
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-000000000000',
      formatDate: (date, tz, format) => {
        // America/Sao_Paulo is UTC-3 (fixed)
        const brt = new Date(date.getTime() - 3 * 3600 * 1000);
        const yyyy = String(brt.getUTCFullYear()).padStart(4, '0');
        const MM = String(brt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(brt.getUTCDate()).padStart(2, '0');
        const HH = String(brt.getUTCHours()).padStart(2, '0');
        const mm = String(brt.getUTCMinutes()).padStart(2, '0');
        if (format === 'yyyy-MM-dd') return `${yyyy}-${MM}-${dd}`;
        if (format === 'dd/MM/yyyy') return `${dd}/${MM}/${yyyy}`;
        if (format === 'HH:mm') return `${HH}:${mm}`;
        return `${yyyy}-${MM}-${dd} ${HH}:${mm}`;
      },
      // Strict replica of Google Apps Script Utilities.parseDate for "yyyy-MM-dd HH:mm"
      // Rejects localized separators like "2026-12-01 13.30" with Invalid argument error.
      parseDate: (dateStr, tz, format) => {
        calendarCalls.parseDate.push({ dateStr, tz, format });
        if (format !== 'yyyy-MM-dd HH:mm') {
          throw new Error(`Unexpected format: ${format}`);
        }
        const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(dateStr));
        if (!match) {
          throw new Error(`Invalid argument: ${dateStr}`);
        }
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const hour = Number(match[4]);
        const minute = Number(match[5]);
        // America/Sao_Paulo = UTC-3 -> UTC = local + 3h
        return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, 0));
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  const post = (payload) => {
    const out = context.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  };

  return { context, post, agendamentosSheet, calendarCalls, eventLog };
}

test('Frontend and Apps Script normalize 13.30 -> 13:30, preserve 13:30, and convert 01/12/2026 -> 2026-12-01', () => {
  // Frontend canonical helpers
  assert.equal(normalizeCanonicalAppointmentTime('13.30'), '13:30');
  assert.equal(normalizeCanonicalAppointmentTime('13:30'), '13:30');
  assert.equal(normalizeCanonicalAppointmentTime('9.30'), '09:30');
  assert.equal(normalizeCanonicalAppointmentTime('13h30'), '13:30');
  assert.equal(normalizeCanonicalAppointmentTime('25.99'), '');

  assert.equal(normalizeCanonicalAppointmentDate('01/12/2026'), '2026-12-01');
  assert.equal(normalizeCanonicalAppointmentDate('2026-12-01'), '2026-12-01');
  assert.equal(normalizeCanonicalAppointmentDate('1/12/2026'), '2026-12-01');
  assert.equal(normalizeCanonicalAppointmentDate('01.12.2026'), '2026-12-01');
  assert.equal(normalizeCanonicalAppointmentDate('31/02/2026'), '');

  // Apps Script canonical helpers
  const { context } = createAppsScriptEditHarness();
  assert.equal(context.normalizeBookingTime('13.30'), '13:30');
  assert.equal(context.normalizeBookingTime('13:30'), '13:30');
  assert.equal(context.normalizeBookingTime('9.30'), '09:30');
  assert.equal(context.normalizeBookingDate('01/12/2026'), '2026-12-01');
  assert.equal(context.normalizeBookingDate('2026-12-01'), '2026-12-01');
});

test('updateRemoteAppointment sends canonical yyyy-MM-dd and HH:mm even when called with 01/12/2026 and 13.30', async () => {
  const { updateRemoteAppointment } = await loadEmailNotificationService();
  const originalFetch = globalThis.fetch;
  const capturedBodies = [];
  globalThis.fetch = async (_url, options) => {
    capturedBodies.push(JSON.parse(String(options?.body || '{}')));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        updated: true,
        persisted: true,
        appointmentId: 'apt-1793311222189',
        date: '2026-12-01',
        time: '13:30'
      })
    };
  };

  try {
    const result = await updateRemoteAppointment(
      {
        id: 'apt-1793311222189',
        clientName: 'Giulia Freitas',
        date: '01/12/2026',
        time: '13.30',
        status: 'confirmado'
      },
      'test-session-token'
    );

    assert.equal(result.success, true);
    assert.equal(result.persisted, true);
    assert.equal(capturedBodies.length, 1);
    assert.equal(capturedBodies[0].action, 'updateAppointment');
    assert.equal(capturedBodies[0].date, '2026-12-01');
    assert.equal(capturedBodies[0].time, '13:30');
    assert.equal(result.appointment?.date, '2026-12-01');
    assert.equal(result.appointment?.time, '13:30');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('updateAppointment normalizes 01/12/2026 and 13.30, updates Calendar first preserving duration, then updates Sheet canonically without duplicates', () => {
  const { post, agendamentosSheet, calendarCalls, eventLog } = createAppsScriptEditHarness();

  const res = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-1793311222189',
    date: '01/12/2026',
    time: '13.30'
  });

  assert.equal(res.status, 'success', res.message);
  assert.equal(res.persisted, true);
  assert.equal(res.date, '2026-12-01');
  assert.equal(res.time, '13:30');

  // Utilities.parseDate must receive canonical "2026-12-01 13:30" matching "yyyy-MM-dd HH:mm"
  assert.equal(calendarCalls.parseDate.length, 1);
  assert.deepEqual(calendarCalls.parseDate[0], {
    dateStr: '2026-12-01 13:30',
    tz: 'America/Sao_Paulo',
    format: 'yyyy-MM-dd HH:mm'
  });

  // No duplicate Calendar event created; only existing linked event patched once
  assert.equal(calendarCalls.insert.length, 0);
  assert.equal(calendarCalls.createEvent.length, 0);
  assert.equal(calendarCalls.get.length, 1);
  assert.equal(calendarCalls.patch.length, 1);
  assert.equal(calendarCalls.patch[0].eventId, 'evt-giulia-calendar-123');

  // Calendar event updated to 2026-12-01 13:30 BRT (16:30 UTC) preserving 210 min official duration (180 min + 30 min finishing add-on)
  const patchedStart = new Date(calendarCalls.patch[0].resource.start.dateTime);
  const patchedEnd = new Date(calendarCalls.patch[0].resource.end.dateTime);
  assert.equal(patchedStart.toISOString(), '2026-12-01T16:30:00.000Z');
  assert.equal((patchedEnd.getTime() - patchedStart.getTime()) / 60000, 210, 'Existing official duration (180 min + 30 min finishing add-on) must be preserved');

  // Calendar patch MUST occur strictly before any Sheet mutation
  const calendarPatchIdx = eventLog.findIndex(e => e.type === 'calendar:patch');
  const firstSheetWriteIdx = eventLog.findIndex(e => e.type === 'sheet:setValue' || e.type === 'sheet:setValues');
  assert.ok(calendarPatchIdx !== -1, 'Calendar patch must be recorded');
  assert.ok(firstSheetWriteIdx !== -1, 'Sheet writes must be recorded after Calendar confirms');
  assert.ok(calendarPatchIdx < firstSheetWriteIdx, 'Google Calendar must be updated BEFORE Google Sheets');

  // Sheet row stores canonical yyyy-MM-dd and HH:mm while keeping eventId and all other fields intact
  const savedRow = agendamentosSheet._rows[1];
  assert.equal(savedRow[1], 'Giulia Freitas');
  assert.equal(savedRow[2], '(12) 99999-1111');
  assert.equal(savedRow[3], 'giulia@example.com');
  assert.equal(savedRow[4], 'Alongamento em Fibra Slim + Esmaltação em Gel');
  assert.equal(savedRow[5], '2026-12-01');
  assert.equal(savedRow[6], '13:30');
  assert.equal(savedRow[7], 64);
  assert.equal(savedRow[8], 'confirmado');
  assert.equal(savedRow[9], 'apt-1793311222189');
  assert.equal(savedRow[10], 'Preferência por formato amendoado');
  assert.equal(savedRow[13], '["adicional-esmaltacao-em-gel"]');
  assert.equal(savedRow[15], 'alongamento-fibra-slim');
  assert.equal(savedRow[19], 'evt-giulia-calendar-123');
});

test('updateAppointment preserves original Sheet row completely when Google Calendar update fails', () => {
  const { post, agendamentosSheet, calendarCalls, eventLog } = createAppsScriptEditHarness({
    calendarPatchError: 'Google Calendar API temporarily unavailable'
  });

  const beforeSnapshot = [...agendamentosSheet._rows[1]];

  const res = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-1793311222189',
    date: '01/12/2026',
    time: '13.30',
    notes: 'Nova observação que não deve ser gravada se o Agenda falhar'
  });

  assert.equal(res.status, 'error');
  assert.equal(res.persisted, false);
  assert.match(res.message, /Não foi possível atualizar o evento no Google Agenda\. A planilha não foi alterada\./);
  assert.equal(calendarCalls.insert.length, 0);
  assert.equal(calendarCalls.createEvent.length, 0);

  // Zero writes to Agendamentos sheet and exact original row preserved
  const sheetWrites = eventLog.filter(e => e.sheet === 'Agendamentos' && (e.type === 'sheet:setValue' || e.type === 'sheet:setValues'));
  assert.equal(sheetWrites.length, 0, 'No Sheet cells may be modified when Calendar fails');
  assert.deepEqual(agendamentosSheet._rows[1], beforeSnapshot);
});

test('updateAppointment handles native Date cell in Sheet time column when editing only date', () => {
  const { context, post, agendamentosSheet, calendarCalls } = createAppsScriptEditHarness();
  // Simulate Google Sheets returning a native Date object in column G (11:00 BRT = 14:00 UTC)
  agendamentosSheet._rows[1][6] = vm.runInContext('new Date(Date.UTC(1899, 11, 30, 14, 0, 0))', context);

  const res = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-1793311222189',
    date: '01/12/2026'
  });

  assert.equal(res.status, 'success', res.message);
  assert.equal(calendarCalls.parseDate[0].dateStr, '2026-12-01 11:00');
  assert.equal(agendamentosSheet._rows[1][5], '2026-12-01');
  assert.equal(agendamentosSheet._rows[1][19], 'evt-giulia-calendar-123');
});

test('updateAppointment rejects invalid date or time cleanly without modifying Calendar or Sheet', () => {
  const { post, agendamentosSheet, calendarCalls, eventLog } = createAppsScriptEditHarness();
  const beforeSnapshot = [...agendamentosSheet._rows[1]];

  const badTime = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-1793311222189',
    date: '01/12/2026',
    time: '25.99'
  });
  assert.equal(badTime.status, 'error');
  assert.equal(badTime.persisted, false);

  const badDate = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-1793311222189',
    date: '31/02/2026',
    time: '13.30'
  });
  assert.equal(badDate.status, 'error');
  assert.equal(badDate.persisted, false);

  assert.equal(calendarCalls.patch.length, 0);
  assert.equal(eventLog.filter(e => e.type === 'sheet:setValue').length, 0);
  assert.deepEqual(agendamentosSheet._rows[1], beforeSnapshot);
});
