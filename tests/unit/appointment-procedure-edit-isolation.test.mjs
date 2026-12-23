import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

import {
  expandRecurringAppointments,
  updateRecurringSeries,
  updateSingleRecurringOccurrence
} from '../../src/services/recurrenceService.ts';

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
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text, 'utf8').toString('base64')}`);
}

function createSheet(name, initialRows) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => (rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      getDisplayValue: () => String(rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      getValues: () => rows.slice(row - 1, row - 1 + numRows).map(r => r.slice(col - 1, col - 1 + numCols)),
      setValue: (val) => {
        while (rows.length < row) rows.push([]);
        while (rows[row - 1].length < col) rows[row - 1].push('');
        rows[row - 1][col - 1] = val;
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
      }
    }),
    appendRow: (newRow) => rows.push([...newRow]),
    deleteRow: (rowNumber) => rows.splice(rowNumber - 1, 1),
    _rows: rows
  };
}

function createHarness({ existingAppointmentsRows = [] } = {}) {
  const propertiesStore = new Map([
    ['ADMIN_PASSWORD', 'senha-admin-teste'],
    ['GOOGLE_CALENDAR_ID', 'angelikm19@gmail.com']
  ]);
  const cacheStore = new Map();
  const calendarPatches = [];

  const servicosHeader = [
    'ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração',
    'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'
  ];

  const servicosSheet = createSheet('Servicos', [
    servicosHeader,
    ['manicure-pedicure-tradicional', 'Manicure e Pedicure Tradicional', 'tradicional', 70, 'R$ 70,00', '1h 10min', '', '', '', '', '[]', true, '2026-12-09'],
    ['manicure-tradicional', 'Manicure Tradicional (Mão)', 'tradicional', 40, 'R$ 40,00', '45', '', '', '', '', '[]', true, '2026-12-01'],
    ['pedicure-tradicional', 'Pedicure Tradicional (Pé)', 'tradicional', 40, 'R$ 40,00', '45', '', '', '', '', '[]', true, '2026-12-01']
  ]);

  const scheduleSheet = createSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['WEEKLY_SCHEDULE', 'default', JSON.stringify({
      monday: { open: true, openTime: '07:00', closeTime: '20:00' },
      tuesday: { open: true, openTime: '07:00', closeTime: '20:00' },
      wednesday: { open: true, openTime: '07:00', closeTime: '20:00' },
      thursday: { open: true, openTime: '07:00', closeTime: '20:00' },
      friday: { open: true, openTime: '07:00', closeTime: '20:00' },
      saturday: { open: true, openTime: '07:00', closeTime: '20:00' },
      sunday: { open: true, openTime: '07:00', closeTime: '20:00' },
      dateOverrides: []
    }), '2026-12-01']
  ]);

  const agendamentosHeader = [
    'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário',
    'Sinal', 'Status', 'ID Agendamento', 'Observações', 'Local', 'Endereço',
    'Serviços Adicionais', 'Pedido Personalizado', 'ID Serviço', 'Data de Nascimento',
    'Forma de Pagamento', 'Recorrência', 'Google Calendar Event ID', 'Original Start',
    'Ajuste Financeiro', 'ID Profissional', 'Profissional'
  ];

  const agendamentosSheet = createSheet('Agendamentos', [
    agendamentosHeader,
    ...existingAppointmentsRows
  ]);

  const sheetsByName = {
    'Agendamentos': agendamentosSheet,
    'Servicos': servicosSheet,
    'Bloqueios e Disponibilidade': scheduleSheet
  };

  const spreadsheet = {
    getSheets: () => Object.values(sheetsByName),
    getSheetByName: (name) => sheetsByName[name] || null
  };

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: { openById: () => spreadsheet, flush: () => {} },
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
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ setMimeType() { return this; }, getContent: () => text })
    },
    MailApp: { sendEmail: () => {} },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"status":1}' }) },
    Calendar: {
      Events: {
        list: () => ({ items: [] }),
        get: (_calId, eventId) => ({ id: eventId, status: 'confirmed' }),
        patch: (resource, calendarId, eventId) => {
          calendarPatches.push({ resource, calendarId, eventId });
          return { id: eventId, ...resource };
        }
      }
    },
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
        const brt = new Date(date.getTime() - 3 * 3600 * 1000);
        const y = brt.getUTCFullYear();
        const m = String(brt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(brt.getUTCDate()).padStart(2, '0');
        const hh = String(brt.getUTCHours()).padStart(2, '0');
        const mm = String(brt.getUTCMinutes()).padStart(2, '0');
        if (fmt === 'dd/MM/yyyy') return `${d}/${m}/${y}`;
        if (fmt === 'HH:mm') return `${hh}:${mm}`;
        return `${y}-${m}-${d}`;
      },
      parseDate: (dateStr, _tz, format) => {
        assert.equal(format, 'yyyy-MM-dd HH:mm');
        const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(dateStr));
        assert.ok(m, `Invalid parseDate input: ${dateStr}`);
        return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) + 3, Number(m[5]), 0));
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
  return { context, post, adminToken: loginRes.token, agendamentosSheet, calendarPatches };
}

test('1. Cenário 23/12 Maria (2h20 = 2x Pé e Mão) + Monique rec-2 (tirar adicional / mudar para só Mão 45min) persiste limpo e isolado', () => {
  const moniqueRec1 = {
    frequencyDays: 14,
    frequencyLabel: 'Quinzenal',
    recurrenceType: 'biweekly',
    totalSessions: 2,
    seriesId: 'series-monique-real',
    currentSession: 1,
    upcomingDates: ['2026-12-23']
  };
  const moniqueRec2 = {
    ...moniqueRec1,
    currentSession: 2
  };

  const { post, adminToken, calendarPatches } = createHarness({
    existingAppointmentsRows: [
      // Maria de Jesus Abreu: 23/12 16:00 — 2x Manicure e Pedicure Tradicional (140 min = 2h20)
      [
        new Date('2026-12-01T10:00:00Z'), 'Maria de Jesus Abreu', '(12) 99111-0001', '',
        'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional', '2026-12-23', '16:00', 56, 'confirmado',
        'apt-1793902283321', 'Mãe + filha', 'salon', '', '["manicure-pedicure-tradicional"]', '',
        'manicure-pedicure-tradicional', '1980-05-10', 'pix', '', 'gcal-maria-evt', '', '', 'angelica', 'Angélica do Carmo'
      ],
      // Monique Sessão 1: 11/12 18:30 — 115 min (Pé e Mão + Mão)
      [
        new Date('2026-12-05T10:00:00Z'), 'Monique Hellen', '(12) 99222-0002', '',
        'Manicure e Pedicure Tradicional + Manicure Tradicional (Mão)', '2026-12-11', '18:30', 40, 'confirmado',
        'apt-1796434389307', 'Pacote', 'salon', '', '["manicure-tradicional"]', '',
        'manicure-pedicure-tradicional', '1993-08-20', 'pacote_mensal', JSON.stringify(moniqueRec1), '', '', '', 'angelica', 'Angélica do Carmo'
      ],
      // Monique Sessão 2: 23/12 19:00 — com procedimento extra indesejado e evento vinculado no Calendar
      [
        new Date('2026-12-06T10:00:00Z'), 'Monique Hellen', '(12) 99222-0002', '',
        'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional', '2026-12-23', '19:00', 40, 'confirmado',
        'apt-1796434389307-rec-2', 'Pacote', 'salon', '', '["manicure-pedicure-tradicional"]', '',
        'manicure-pedicure-tradicional', '1993-08-20', 'pacote_mensal', JSON.stringify(moniqueRec2), 'gcal-monique-rec2', '', '', 'angelica', 'Angélica do Carmo'
      ]
    ]
  });

  // Angélica altera Monique Sessão 2 (23/12 19:00) para somente 1x Manicure Tradicional (Mão), limpando adicionais
  const updateRes = post({
    action: 'updateAppointment',
    token: adminToken,
    appointmentId: 'apt-1796434389307-rec-2',
    editScope: 'single',
    originalDate: '2026-12-23',
    date: '2026-12-23',
    time: '19:00',
    clientName: 'Monique Hellen',
    clientPhone: '(12) 99222-0002',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional (Mão)',
    additionalServiceIds: [],
    status: 'confirmado',
    recurrence: moniqueRec2
  });

  assert.equal(updateRes.status, 'success', updateRes.message);
  assert.equal(updateRes.persisted, true);
  assert.equal(updateRes.serviceId, 'manicure-tradicional');
  assert.equal(updateRes.serviceTitle, 'Manicure Tradicional (Mão)');
  assert.deepEqual(updateRes.additionalServiceIds, []);
  assert.equal(updateRes.serviceDuration, '45 min');

  // Google Calendar linked event end time was patched to 19:45 BRT (22:45 UTC) even though date/time did not change
  assert.equal(calendarPatches.length, 1);
  assert.equal(calendarPatches[0].eventId, 'gcal-monique-rec2');
  assert.equal(calendarPatches[0].resource.end.dateTime, '2026-12-23T22:45:00.000Z');

  // Recarrega via getAppointments + expandRecurringAppointments
  const fetched = post({ action: 'getAppointments', token: adminToken });
  assert.equal(fetched.status, 'success');
  const expanded = expandRecurringAppointments(fetched.appointments);

  // Maria continua exatamente com 2h20 (140 min) e 2x Manicure e Pedicure Tradicional
  const maria = expanded.find(a => a.id === 'apt-1793902283321');
  assert.ok(maria);
  assert.equal(maria.serviceDuration, '140 min');
  assert.deepEqual(maria.additionalServiceIds, ['manicure-pedicure-tradicional']);
  assert.equal(maria.serviceTitle, 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional');

  // Monique Sessão 1 (11/12) não foi alterada
  const monique1 = expanded.find(a => a.id === 'apt-1796434389307');
  assert.ok(monique1);
  assert.equal(monique1.serviceDuration, '115 min');

  // Monique Sessão 2 (23/12) agora tem EXATAMENTE só a mão (45 min, sem adicionais)
  const monique2 = expanded.find(a => a.id === 'apt-1796434389307-rec-2');
  assert.ok(monique2);
  assert.equal(monique2.serviceId, 'manicure-tradicional');
  assert.equal(monique2.serviceTitle, 'Manicure Tradicional (Mão)');
  assert.deepEqual(monique2.additionalServiceIds, []);
  assert.equal(monique2.serviceDuration, '45 min');

  // Disponibilidade pública também reflete 140 min para Maria e 45 min para Monique
  const avail = post({ action: 'getPublicAvailability' });
  const mariaSlot = avail.slots.find(s => s.id === 'apt-1793902283321');
  const moniqueSlot = avail.slots.find(s => s.id === 'apt-1796434389307-rec-2');
  assert.equal(mariaSlot.serviceDuration, '140 min');
  assert.equal(moniqueSlot.serviceDuration, '45 min');
});

test('2. buildPreBookingEmailPayload preserva procedimentos repetidos no agendamento manual admin, mas deduplica no público', async () => {
  const { buildPreBookingEmailPayload } = await loadEmailNotificationService();
  const baseApt = {
    id: 'apt-test-repeat',
    clientName: 'Maria de Jesus Abreu',
    clientPhone: '(12) 99111-0001',
    serviceId: 'manicure-pedicure-tradicional',
    additionalServiceIds: ['manicure-pedicure-tradicional'],
    serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
    date: '2026-12-23',
    time: '16:00',
    depositAmount: 56,
    status: 'confirmado'
  };

  const adminPayload = buildPreBookingEmailPayload(baseApt, { allowRepeatedCatalogServices: true });
  assert.deepEqual(adminPayload.additionalServiceIds, ['manicure-pedicure-tradicional']);

  const publicPayload = buildPreBookingEmailPayload(baseApt, { allowRepeatedCatalogServices: false });
  assert.deepEqual(publicPayload.additionalServiceIds, []);
});

test('3. updateRecurringSeries respeita fromDate e propaga serviceId/additionalServiceIds apenas para sessões futuras', () => {
  const list = [
    {
      id: 'apt-m-1',
      clientName: 'Monique Hellen',
      clientPhone: '12992220002',
      serviceId: 'manicure-pedicure-tradicional',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      additionalServiceIds: ['manicure-tradicional'],
      date: '2026-12-11',
      time: '18:30',
      status: 'confirmado',
      depositAmount: 40,
      depositStatus: 'liquidado',
      recurrence: { seriesId: 's-1', currentSession: 1, totalSessions: 3, frequencyDays: 14, frequencyLabel: 'Quinzenal' }
    },
    {
      id: 'apt-m-1-rec-2',
      clientName: 'Monique Hellen',
      clientPhone: '12992220002',
      serviceId: 'manicure-pedicure-tradicional',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      additionalServiceIds: ['manicure-pedicure-tradicional'],
      date: '2026-12-23',
      time: '19:00',
      status: 'confirmado',
      depositAmount: 40,
      depositStatus: 'liquidado',
      recurrence: { seriesId: 's-1', currentSession: 2, totalSessions: 3, frequencyDays: 14, frequencyLabel: 'Quinzenal' }
    },
    {
      id: 'apt-m-1-rec-3',
      clientName: 'Monique Hellen',
      clientPhone: '12992220002',
      serviceId: 'manicure-pedicure-tradicional',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      additionalServiceIds: ['manicure-pedicure-tradicional'],
      date: '2027-01-08',
      time: '19:00',
      status: 'confirmado',
      depositAmount: 40,
      depositStatus: 'liquidado',
      recurrence: { seriesId: 's-1', currentSession: 3, totalSessions: 3, frequencyDays: 14, frequencyLabel: 'Quinzenal' }
    }
  ];

  const updated = updateRecurringSeries(
    list,
    's-1',
    {
      serviceId: 'manicure-tradicional',
      serviceTitle: 'Manicure Tradicional (Mão)',
      additionalServiceIds: []
    },
    { fromDate: '2026-12-23' }
  );

  // Sessão passada (11/12) preservada intacta
  assert.equal(updated[0].serviceId, 'manicure-pedicure-tradicional');
  assert.deepEqual(updated[0].additionalServiceIds, ['manicure-tradicional']);

  // Sessões 23/12 e 08/01 atualizadas com additionalServiceIds = []
  assert.equal(updated[1].serviceId, 'manicure-tradicional');
  assert.deepEqual(updated[1].additionalServiceIds, []);
  assert.equal(updated[2].serviceId, 'manicure-tradicional');
  assert.deepEqual(updated[2].additionalServiceIds, []);

  // Edição de sessão única mantém Sessão 1 inalterada
  const singleUpdated = updateSingleRecurringOccurrence(
    list,
    { ...list[1], serviceId: 'manicure-tradicional', serviceTitle: 'Manicure Tradicional (Mão)', additionalServiceIds: [] },
    '2026-12-23'
  );
  assert.equal(singleUpdated.find(a => a.id === 'apt-m-1')?.serviceId, 'manicure-pedicure-tradicional');
  assert.deepEqual(singleUpdated.find(a => a.id === 'apt-m-1-rec-2')?.additionalServiceIds, []);
});

test('4. Wiring: EditAppointmentModal é montado isoladamente por appointment.id, exibe chips removíveis de adicionais e mostra erros visíveis ao salvar', () => {
  const calendarTab = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  const overviewTab = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'OverviewTab.tsx'), 'utf8');
  const editModal = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'EditAppointmentModal.tsx'), 'utf8');

  assert.ok(calendarTab.includes('key={editingAppointment.id}'), 'CalendarTab deve isolar EditAppointmentModal por key={editingAppointment.id}');
  assert.ok(overviewTab.includes('key={editingAppointment.id}'), 'OverviewTab deve isolar EditAppointmentModal por key={editingAppointment.id}');
  assert.ok(editModal.includes('initializedKeyRef'), 'EditAppointmentModal deve proteger edições contra reset durante sync');
  assert.ok(editModal.includes('Remover todos os adicionais'), 'EditAppointmentModal deve oferecer botão para remover todos os adicionais');
  assert.ok(editModal.includes('removeAdditionalAtIndex'), 'EditAppointmentModal deve permitir remover cada adicional individualmente');
  assert.ok(editModal.includes('Não foi possível salvar:'), 'EditAppointmentModal deve exibir erro próximo ao botão Salvar');
});
