import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  FINISHING_ADDON_DURATION_MINUTES,
  countAdditionalServiceOccurrences,
  decrementAdditionalServiceId,
  getEligibleFinishingAddons,
  getEligiblePublicComboServices,
  getEligiblePublicDepilationAddons,
  incrementAdditionalServiceId,
  matchesAddonSearch,
  normalizeAdditionalServiceIds,
  sortByTitlePtBr
} from '../../src/services/addonService.ts';
import { calculateProcedureDuration } from '../../src/services/durationService.ts';
import { resolveAppointmentFinancialSummary } from '../../src/services/appointmentPriceService.ts';
import {
  expandRecurringAppointments,
  updateSingleRecurringOccurrence
} from '../../src/services/recurrenceService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const syncGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'CalendarFirstDurationSync.gs'), 'utf8');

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

function createFullHarness({ existingAppointmentsRows = [] } = {}) {
  const propertiesStore = new Map([
    ['ADMIN_PASSWORD', 'senha-admin-teste']
  ]);
  const cacheStore = new Map();

  const servicosHeader = [
    'ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração',
    'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'
  ];

  const servicosSheet = createSheet('Servicos', [
    servicosHeader,
    ['alongamento-fibra-slim', 'Alongamento na Fibra de Vidro', 'alongamento', 160, 'R$ 160,00', '2h 00min', '', '', '', '', '[]', true, '2026-12-01'],
    ['manutencao-fibra-vidro', 'Manutenção de Crescimento', 'manutencao', 120, 'R$ 120,00', '2h 00min', '', '', '', '', '[]', true, '2026-12-01'],
    ['manicure-pedicure-tradicional', 'Manicure e Pedicure Tradicional', 'tradicional', 70, 'R$ 70,00', '90', '', '', '', '', '[]', true, '2026-12-01'],
    ['manicure-tradicional', 'Manicure Tradicional (Mão)', 'tradicional', 40, 'R$ 40,00', '45', '', '', '', '', '[]', true, '2026-12-01'],
    ['pedicure-tradicional', 'Pedicure Tradicional (Pé)', 'tradicional', 40, 'R$ 40,00', '45', '', '', '', '', '[]', true, '2026-12-01'],
    ['spa-das-maos-ouro', 'Spa dos Pés', 'spa', 90, 'R$ 90,00', '60', '', '', '', '', '[]', true, '2026-12-01']
  ]);

  const depilacaoSheet = createSheet('Depilação', [
    servicosHeader,
    ['depilacao-axilas', 'Axilas', 'depilacao', 20, 'R$ 20,00', '15min', '', '', '', '', '[]', true, '2026-12-01']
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
    }), '2026-12-01'],
    ['APP_SETTING', 'PAYMENT_CONFIG', JSON.stringify({
      pixKey: '12974062241',
      pixBeneficiary: 'Angelica do Carmo',
      depositAmount: 40
    }), '2026-12-01']
  ]);

  const agendamentosHeader = [
    'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário',
    'Sinal', 'Status', 'ID Agendamento', 'Observações', 'Local', 'Endereço',
    'Serviços Adicionais', 'Pedido Personalizado', 'ID Serviço', 'Data de Nascimento',
    'Forma de Pagamento', 'Recorrência', 'Google Calendar Event ID'
  ];

  const agendamentosSheet = createSheet('Agendamentos', [
    agendamentosHeader,
    ...existingAppointmentsRows
  ]);

  const sheetsByName = {
    'Agendamentos': agendamentosSheet,
    'Servicos': servicosSheet,
    'Depilação': depilacaoSheet,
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
        list: () => ({ items: [] })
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
        const y = date.getUTCFullYear();
        const m = String(date.getUTCMonth() + 1).padStart(2, '0');
        const d = String(date.getUTCDate()).padStart(2, '0');
        if (fmt === 'dd/MM/yyyy') return `${d}/${m}/${y}`;
        return `${y}-${m}-${d}`;
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);
  vm.runInContext(syncGsSource, context);
  context.isBookingDateInFutureOrToday = () => true;

  const post = (body) => {
    const out = context.doPost({ postData: { contents: JSON.stringify(body) }, parameter: {} });
    return JSON.parse(out.getContent());
  };
  const get = (params) => {
    const out = context.doGet({ parameter: params });
    return JSON.parse(out.getContent());
  };

  const loginRes = post({ action: 'createAdminSession', password: 'senha-admin-teste' });
  assert.equal(loginRes.status, 'success');
  return { context, post, get, adminToken: loginRes.token, agendamentosSheet };
}

test('1. Todos os 12 adicionais de acabamento têm +30 min, vêm em ordem alfabética e somam tempo no frontend e backend', () => {
  const { get, post, context } = createFullHarness();
  const catalogRes = get({ action: 'getServices' });

  assert.equal(catalogRes.status, 'success');
  assert.equal(catalogRes.addons.length, 12, 'Deve conter todos os 12 adicionais oficiais');
  for (const addon of catalogRes.addons) {
    assert.equal(addon.durationMinutes, 30, `Adicional "${addon.title}" deve ter +30 min`);
  }

  // Verificar ordem alfabética pt-BR
  const titles = catalogRes.addons.map(a => a.title);
  const sortedTitles = [...titles].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  assert.deepEqual(titles, sortedTitles, 'Adicionais devem vir em ordem alfabética');

  // Frontend calculateProcedureDuration inclui +30 min por adicional de acabamento
  assert.equal(FINISHING_ADDON_DURATION_MINUTES, 30);
  const alongamento = catalogRes.services.find(s => s.id === 'alongamento-fibra-slim');
  const eligible = getEligibleFinishingAddons(alongamento, catalogRes.addons);
  const cromado = eligible.find(a => a.id === 'adicional-cromado');
  const encapsulada = eligible.find(a => a.id === 'adicional-encapsulada');

  const dur1 = calculateProcedureDuration(alongamento, [], [cromado]);
  assert.equal(dur1.totalMinutes, 150, '120 min (Alongamento) + 30 min (Cromado) = 150 min');

  const dur2 = calculateProcedureDuration(alongamento, [], [cromado, encapsulada]);
  assert.equal(dur2.totalMinutes, 180, '120 + 30 + 30 = 180 min');

  // Backend createBooking público também soma +30 min para decoração
  const publicRes = post({
    action: 'createBooking',
    appointmentId: 'apt-decoracao-public',
    clientName: 'Juliana Costa',
    clientPhone: '(12) 98888-1111',
    clientBirthDate: '1994-03-10',
    serviceId: 'alongamento-fibra-slim',
    serviceTitle: 'Alongamento na Fibra de Vidro + Cromado',
    servicePrice: 'R$ 190,00',
    additionalServiceIds: ['adicional-cromado'],
    date: '2026-12-23',
    time: '14:00',
    depositAmount: 76,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true
  });
  assert.equal(publicRes.status, 'success', publicRes.message);
  assert.equal(publicRes.durationMinutes, 150);

  // CalendarFirstDurationSync também soma +30 min
  const syncCatalog = {
    byId: {
      'alongamento-fibra-slim': [{ id: 'alongamento-fibra-slim', title: 'Alongamento na Fibra de Vidro', normalizedTitle: 'alongamento na fibra de vidro', durationMinutes: 120, sheetName: 'Servicos', row: 2 }],
      'manicure-pedicure-tradicional': [{ id: 'manicure-pedicure-tradicional', title: 'Manicure e Pedicure Tradicional', normalizedTitle: 'manicure e pedicure tradicional', durationMinutes: 90, sheetName: 'Servicos', row: 4 }]
    },
    byTitle: {}
  };
  const syncWithAddon = context.cfsResolveServiceDuration_(syncCatalog, 'alongamento-fibra-slim', 'Alongamento na Fibra de Vidro + Cromado', ['adicional-cromado']);
  assert.equal(syncWithAddon.ok, true);
  assert.equal(syncWithAddon.durationMinutes, 150);

  const syncMotherDaughter = context.cfsResolveServiceDuration_(syncCatalog, 'manicure-pedicure-tradicional', 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional', ['manicure-pedicure-tradicional']);
  assert.equal(syncMotherDaughter.ok, true);
  assert.equal(syncMotherDaughter.durationMinutes, 180, 'Mãe + filha Pé e Mão = 90 + 90 = 180 min');
});

test('2. Caso Maria de Jesus Abreu (Admin): pode repetir Manicure e Pedicure Tradicional como adicional (mãe + filha), somando R$ 140 e 180 min — site público bloqueia repetição', () => {
  const { post, adminToken } = createFullHarness();

  // Público NÃO pode repetir o mesmo procedimento principal
  const publicRepeat = post({
    action: 'createBooking',
    appointmentId: 'apt-public-repeat-blocked',
    clientName: 'Cliente Pública',
    clientPhone: '(12) 98888-2222',
    clientBirthDate: '1990-01-01',
    serviceId: 'manicure-pedicure-tradicional',
    serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
    servicePrice: 'R$ 140,00',
    additionalServiceIds: ['manicure-pedicure-tradicional'],
    date: '2026-12-23',
    time: '16:00',
    depositAmount: 56,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true
  });
  assert.equal(publicRepeat.status, 'error');
  assert.match(publicRepeat.message, /duplicado/i);

  // Admin autenticado PODE repetir Manicure e Pedicure Tradicional (mãe + filha)
  const adminRepeat = post({
    action: 'createBooking',
    appointmentId: 'apt-maria-jesus-mae-filha',
    clientName: 'Maria de Jesus Abreu',
    clientPhone: '(12) 98888-3333',
    clientBirthDate: '1980-06-15',
    serviceId: 'manicure-pedicure-tradicional',
    serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
    servicePrice: 'R$ 140,00',
    additionalServiceIds: ['manicure-pedicure-tradicional'],
    date: '2026-12-23',
    time: '16:00',
    depositAmount: 56,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    adminOverride: true,
    token: adminToken,
    isE2ETest: true
  });
  assert.equal(adminRepeat.status, 'success', adminRepeat.message);
  assert.equal(adminRepeat.persisted, true);
  assert.equal(adminRepeat.totalPrice, 140);
  assert.equal(adminRepeat.servicePrice, 'R$ 140,00');
  assert.equal(adminRepeat.durationMinutes, 180);

  // fetchAppointmentsFromSheet retorna valor total somado (R$ 140,00) + duração somada (180 min) + sinal (R$ 56)
  const fetched = post({ action: 'getAppointments', token: adminToken });
  assert.equal(fetched.status, 'success');
  const maria = fetched.appointments.find(a => a.id === 'apt-maria-jesus-mae-filha');
  assert.ok(maria);
  assert.equal(maria.totalPrice, 140);
  assert.equal(maria.servicePrice, 'R$ 140,00');
  assert.equal(maria.serviceDuration, '180 min');
  assert.equal(maria.depositAmount, 56);
  assert.deepEqual(maria.additionalServiceIds, ['manicure-pedicure-tradicional']);

  // Helpers de quantidade e ordenação alfabética no frontend
  const ids1 = incrementAdditionalServiceId([], 'manicure-pedicure-tradicional');
  const ids2 = incrementAdditionalServiceId(ids1, 'manicure-pedicure-tradicional');
  const normalizedAdmin = normalizeAdditionalServiceIds(ids2, 'manicure-pedicure-tradicional', [], {
    allowRepeatedCatalogServices: true
  });
  assert.equal(countAdditionalServiceOccurrences(normalizedAdmin, 'manicure-pedicure-tradicional'), 2);
  const afterDec = decrementAdditionalServiceId(normalizedAdmin, 'manicure-pedicure-tradicional');
  assert.equal(countAdditionalServiceOccurrences(afterDec, 'manicure-pedicure-tradicional'), 1);

  const sorted = sortByTitlePtBr([{ title: 'Spa dos Pés' }, { title: 'Axilas' }, { title: 'Manicure e Pedicure Tradicional' }]);
  assert.deepEqual(sorted.map(s => s.title), ['Axilas', 'Manicure e Pedicure Tradicional', 'Spa dos Pés']);
});

test('3. resolveAppointmentFinancialSummary exibe valor total somado, sinal Pix (ex.: R$ 80) e saldo restante na Visão Geral e Agenda', () => {
  const services = [
    { id: 'alongamento-fibra-slim', title: 'Alongamento na Fibra de Vidro', price: 160, priceFormatted: 'R$ 160,00', duration: '2h 00min', category: 'alongamento', specs: [], description: '', note: '', imageUrl: '' },
    { id: 'manicure-pedicure-tradicional', title: 'Manicure e Pedicure Tradicional', price: 70, priceFormatted: 'R$ 70,00', duration: '90', category: 'tradicional', specs: [], description: '', note: '', imageUrl: '' },
    { id: 'pedicure-tradicional', title: 'Pedicure Tradicional (Pé)', price: 40, priceFormatted: 'R$ 40,00', duration: '45', category: 'tradicional', specs: [], description: '', note: '', imageUrl: '' }
  ];
  const addons = [
    { id: 'adicional-cromado', title: 'Cromado', price: 30, priceFormatted: 'R$ 30,00', durationMinutes: 30, active: true, eligibleGroups: ['alongamento', 'gel'] }
  ];

  // Ex.: Alongamento (160) + Pedicure (40) = Total R$ 200,00 com sinal R$ 80,00 -> restante R$ 120,00
  const summary = resolveAppointmentFinancialSummary(
    {
      serviceId: 'alongamento-fibra-slim',
      serviceTitle: 'Alongamento na Fibra de Vidro + Pedicure Tradicional (Pé)',
      additionalServiceIds: ['pedicure-tradicional'],
      depositAmount: 80
    },
    services,
    addons
  );
  assert.equal(summary.totalPrice, 200);
  assert.equal(summary.totalFormatted, 'R$ 200,00');
  assert.equal(summary.depositAmount, 80);
  assert.equal(summary.remainingAmount, 120);
  assert.equal(summary.remainingFormatted, 'R$ 120,00');

  // Ex.: Mãe + Filha (2x Manicure e Pedicure Tradicional) = R$ 140,00
  const motherDaughterSummary = resolveAppointmentFinancialSummary(
    {
      serviceId: 'manicure-pedicure-tradicional',
      serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
      additionalServiceIds: ['manicure-pedicure-tradicional'],
      depositAmount: 56
    },
    services,
    addons
  );
  assert.equal(motherDaughterSummary.totalPrice, 140);
  assert.equal(motherDaughterSummary.totalFormatted, 'R$ 140,00');
  assert.equal(motherDaughterSummary.remainingFormatted, 'R$ 84,00');

  // Ex.: Agendamento importado sem serviceId (só título somado com " + ")
  const titleOnlySummary = resolveAppointmentFinancialSummary(
    {
      serviceTitle: 'Alongamento na Fibra de Vidro + Cromado',
      depositAmount: 76
    },
    services,
    addons
  );
  assert.equal(titleOnlySummary.totalPrice, 190);
  assert.equal(titleOnlySummary.totalFormatted, 'R$ 190,00');
  assert.equal(titleOnlySummary.remainingFormatted, 'R$ 114,00');
});

test('4. Caso Monique Hellen: remarcar Sessão 2 recorrente de 25/12 para 23/12 às 19:00 funciona mesmo se Sessão 2 só existia expandida (sem recriar fantasma dia 25)', () => {
  const moniqueRec = {
    frequencyDays: 14,
    frequencyLabel: 'Semanal (a cada 2 semanas / quinzenal)',
    recurrenceType: 'biweekly',
    totalSessions: 4,
    seriesId: 'series-monique-1',
    currentSession: 1,
    upcomingDates: ['2026-12-25', '2027-01-08', '2027-01-22']
  };

  // Apenas a Sessão 1 (dia 11/12) existe na planilha inicialmente; Sessão 2 (dia 25/12) é virtual/expandida
  const { post, adminToken, agendamentosSheet } = createFullHarness({
    existingAppointmentsRows: [
      [
        new Date('2026-12-05T08:00:00Z'), 'Monique Hellen', '(12) 99777-4444', '',
        'Manicure e Pedicure Tradicional', '2026-12-11', '14:00', 28, 'confirmado',
        'apt-monique-1', 'Pacote quinzenal', 'salon', '', '[]', '',
        'manicure-pedicure-tradicional', '1993-08-20', 'pacote_mensal', JSON.stringify(moniqueRec), ''
      ]
    ]
  });

  // 1. Remarcar Sessão 2 (apt-monique-1-rec-2) de 25/12 para 23/12 às 19:00 (editScope = 'single')
  const rescheduleRes = post({
    action: 'updateAppointment',
    token: adminToken,
    appointmentId: 'apt-monique-1-rec-2',
    editScope: 'single',
    originalDate: '2026-12-25',
    date: '2026-12-23',
    time: '19:00',
    clientName: 'Monique Hellen',
    clientPhone: '(12) 99777-4444',
    serviceId: 'manicure-pedicure-tradicional',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    status: 'confirmado',
    recurrence: {
      ...moniqueRec,
      currentSession: 2
    }
  });

  assert.equal(rescheduleRes.status, 'success', rescheduleRes.message);
  assert.equal(rescheduleRes.persisted, true);
  assert.equal(rescheduleRes.materialized, true, 'Deve materializar a sessão filha na planilha');
  assert.equal(rescheduleRes.date, '2026-12-23');
  assert.equal(rescheduleRes.time, '19:00');
  assert.equal(agendamentosSheet._rows.length, 3, 'Planilha agora tem Sessão 1 + Sessão 2 materializada');

  // Sessão 1 mantém sua data original (11/12 às 14:00) e teve upcomingDates atualizado (25/12 -> 23/12)
  assert.equal(agendamentosSheet._rows[1][5], '2026-12-11');
  assert.equal(agendamentosSheet._rows[1][6], '14:00');
  const updatedParentRec = JSON.parse(agendamentosSheet._rows[1][18]);
  assert.deepEqual(updatedParentRec.upcomingDates, ['2026-12-23', '2027-01-08', '2027-01-22']);

  // Ao recarregar e expandir no frontend, NÃO existe nenhum fantasma no dia 25/12!
  const fetched = post({ action: 'getAppointments', token: adminToken });
  const expanded = expandRecurringAppointments(fetched.appointments);
  const moniqueDates = expanded
    .filter(a => a.clientName === 'Monique Hellen')
    .map(a => ({ id: a.id, date: a.date, time: a.time, session: a.recurrence?.currentSession }));

  assert.equal(moniqueDates.length, 4, 'Deve ter exatamente 4 sessões (sem duplicar dia 25)');
  assert.equal(moniqueDates.some(x => x.date === '2026-12-25'), false, 'Dia 25/12 não pode reaparecer como fantasma');
  const session2 = moniqueDates.find(x => x.session === 2);
  assert.ok(session2);
  assert.equal(session2.date, '2026-12-23');
  assert.equal(session2.time, '19:00');

  // Helper de atualização no estado local do frontend também mantém tudo sincronizado
  const initialLocal = expandRecurringAppointments([
    {
      id: 'apt-monique-1',
      clientName: 'Monique Hellen',
      clientPhone: '(12) 99777-4444',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      servicePrice: 'R$ 70,00',
      serviceDuration: '90 min',
      date: '2026-12-11',
      time: '14:00',
      status: 'confirmado',
      depositAmount: 28,
      depositStatus: 'liquidado',
      recurrence: moniqueRec
    }
  ]);
  const localAfterMove = updateSingleRecurringOccurrence(
    initialLocal,
    { ...initialLocal.find(a => a.id === 'apt-monique-1-rec-2'), date: '2026-12-23', time: '19:00' },
    '2026-12-25'
  );
  assert.equal(localAfterMove.some(a => a.date === '2026-12-25'), false);
  assert.equal(localAfterMove.find(a => a.id === 'apt-monique-1-rec-2')?.date, '2026-12-23');
  assert.equal(localAfterMove.find(a => a.id === 'apt-monique-1-rec-2')?.time, '19:00');
});

test('5. Wiring: admin libera todos os procedimentos em ordem alfabética com repetição, site público libera todos os procedimentos + acabamentos sem repetição, e edição recorrente inicia em "somente esta sessão"', () => {
  const wizardSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BookingWizard.tsx'), 'utf8');
  const manualModalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'ManualBookingModal.tsx'), 'utf8');
  const editModalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'EditAppointmentModal.tsx'), 'utf8');
  const overviewCalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'OverviewCalendar.tsx'), 'utf8');
  const overviewTabSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'OverviewTab.tsx'), 'utf8');
  const calendarTabSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');

  // BookingWizard soma duração total de todos os procedimentos selecionados + 30 min dos acabamentos, sem permitir repetição (admin-only)
  assert.ok(wizardSource.includes('getEligiblePublicComboServices'));
  assert.ok(wizardSource.includes('calculateProcedureDuration(selectedService, selectedComboServices, selectedFinishingAddons)'));
  assert.ok(wizardSource.includes('Todos os Procedimentos • Monte seu Combo (A–Z)'));
  assert.equal(wizardSource.includes('allowRepeatedCatalogServices'), false);
  assert.equal(wizardSource.includes('setShowAdditionalServices(true)'), false);

  // Modais admin ordenam A-Z, permitem repetir procedimento e incluem +30 min
  assert.ok(manualModalSource.includes('sortByTitlePtBr'));
  assert.ok(manualModalSource.includes('allowRepeatedCatalogServices: true'));
  assert.ok(editModalSource.includes('sortByTitlePtBr'));
  assert.ok(editModalSource.includes('allowRepeatedCatalogServices: true'));

  // EditAppointmentModal inicia em 'single' (alterar somente esta sessão)
  assert.ok(editModalSource.includes("useState<'single' | 'series'>('single')"));
  assert.ok(editModalSource.includes('Alterar somente esta sessão'));

  // Visão Geral e Agenda exibem valor total somado
  assert.ok(overviewCalSource.includes('resolveAppointmentFinancialSummary'));
  assert.ok(overviewTabSource.includes('resolveAppointmentFinancialSummary'));
  assert.ok(calendarTabSource.includes('resolveAppointmentFinancialSummary'));
  assert.ok(calendarTabSource.includes('Valor Total do Procedimento:'));
});

test('6. Site público: TODOS os procedimentos ativos aparecem como adicionais no mesmo agendamento (A–Z), respeitam profissional e somam duração total e preço no frontend e Apps Script', () => {
  const catalog = [
    { id: 'alongamento-fibra-slim', title: 'Alongamento na Fibra de Vidro', category: 'alongamento', price: 160, priceFormatted: 'R$ 160,00', duration: '2h', active: true, specs: [], description: '', note: '', imageUrl: '' },
    { id: 'pedicure-tradicional', title: 'Pedicure Tradicional (Pé)', category: 'tradicional', price: 40, priceFormatted: 'R$ 40,00', duration: '45 min', active: true, specs: [], description: '', note: '', imageUrl: '' },
    { id: 'manicure-tradicional', title: 'Manicure Tradicional (Mão)', category: 'tradicional', price: 40, priceFormatted: 'R$ 40,00', duration: '45 min', active: true, specs: [], description: '', note: '', imageUrl: '' },
    { id: 'depilacao-virilha-completa', title: 'Virilha Completa', category: 'depilacao', price: 70, priceFormatted: 'R$ 70,00', duration: '45min', active: true, specs: [], description: '', note: '', imageUrl: '' },
    { id: 'depilacao-axilas', title: 'Axilas', category: 'depilacao', price: 20, priceFormatted: 'R$ 20,00', duration: '15min', active: true, specs: [], description: '', note: '', imageUrl: '' },
    { id: 'depilacao-inativa', title: 'Inativa', category: 'depilacao', price: 10, priceFormatted: 'R$ 10,00', duration: '15min', active: false, specs: [], description: '', note: '', imageUrl: '' }
  ];

  // Quando principal é Alongamento: lista TODOS os demais 4 procedimentos ativos (Manicure, Pedicure, Axilas, Virilha) em A-Z, exclui principal e inativo
  const comboForAlong = getEligiblePublicComboServices(catalog[0], catalog, { allServices: true });
  assert.deepEqual(
    comboForAlong.map(s => s.id),
    ['depilacao-axilas', 'manicure-tradicional', 'pedicure-tradicional', 'depilacao-virilha-completa']
  );

  // Respeita serviços habilitados da profissional escolhida (ex.: profissional que só faz Manicure + Pedicure)
  const comboForRestrictedProf = getEligiblePublicComboServices(catalog[2], catalog, {
    allServices: false,
    serviceIds: ['manicure-tradicional', 'pedicure-tradicional']
  });
  assert.deepEqual(comboForRestrictedProf.map(s => s.id), ['pedicure-tradicional']);

  // Helper de depilação continua disponível
  const depForAlong = getEligiblePublicDepilationAddons(catalog[0], catalog, { allServices: true });
  assert.deepEqual(depForAlong.map(s => s.id), ['depilacao-axilas', 'depilacao-virilha-completa']);

  // Soma duração total: Alongamento (120min) + Pedicure (45min) + Axilas (15min) = 180min (3h)
  const chosenExtras = [catalog[1], catalog[4]];
  const comboDur = calculateProcedureDuration(catalog[0], chosenExtras, []);
  assert.equal(comboDur.isValid, true);
  assert.equal(comboDur.totalMinutes, 180);
  assert.equal(comboDur.formatted, '3h');

  // Apps Script público aceita combo multi-categoria (Alongamento + Pedicure + Axilas) somando preço e duração total reais
  const { post } = createFullHarness();
  const publicMultiCombo = post({
    action: 'createBooking',
    appointmentId: 'apt-public-all-proc-combo-1',
    clientName: 'Camila Ferreira',
    clientPhone: '(12) 99777-8899',
    clientBirthDate: '1994-08-12',
    serviceId: 'alongamento-fibra-slim',
    serviceTitle: 'Alongamento na Fibra de Vidro + Pedicure Tradicional (Pé) + Axilas',
    servicePrice: 'R$ 220,00',
    additionalServiceIds: ['pedicure-tradicional', 'depilacao-axilas'],
    date: '2026-12-23',
    time: '14:00',
    depositAmount: 88,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true
  });
  assert.equal(publicMultiCombo.status, 'success', JSON.stringify(publicMultiCombo));
  assert.equal(publicMultiCombo.persisted, true);
  assert.equal(publicMultiCombo.totalPrice, 220);
  assert.equal(publicMultiCombo.durationMinutes, 180, '120 min (Alongamento) + 45 min (Pedicure) + 15 min (Axilas) = 180 min');
});

test('7. Busca com lupa nos adicionais ignora acentos/maiúsculas e está integrada nos modais admin e site público', () => {
  assert.equal(matchesAddonSearch('Degradê', 'degrade'), true);
  assert.equal(matchesAddonSearch('Esmaltação em Gel', 'esmaltacao'), true);
  assert.equal(matchesAddonSearch('Pedicure Tradicional (Pé)', 'pe'), true);
  assert.equal(matchesAddonSearch('Manicure Tradicional (Mão)', 'mao'), true);
  assert.equal(matchesAddonSearch('Baby boomer', '   '), true);
  assert.equal(matchesAddonSearch('Baby boomer', 'virilha'), false);

  const manualModalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'ManualBookingModal.tsx'), 'utf8');
  const editModalSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'EditAppointmentModal.tsx'), 'utf8');
  const wizardSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BookingWizard.tsx'), 'utf8');

  for (const src of [manualModalSource, editModalSource, wizardSource]) {
    assert.ok(src.includes('matchesAddonSearch'));
    assert.ok(src.includes('additionalSearchQuery'));
    assert.ok(src.includes('search'));
  }
  assert.ok(manualModalSource.includes('Pesquisar adicional ou procedimento...'));
  assert.ok(editModalSource.includes('Pesquisar adicional ou procedimento...'));
});
