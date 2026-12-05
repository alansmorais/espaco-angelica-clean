import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  normalizeFinishingAddonId,
  normalizeAdditionalServiceIds,
  getEligibleFinishingAddons,
  isFinishingAddonId
} from '../../src/services/addonService.ts';
import { calculateProcedureDuration } from '../../src/services/durationService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const syncGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'CalendarFirstDurationSync.gs'), 'utf8');
const bookingWizardSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BookingWizard.tsx'), 'utf8');

function createFakeSheet(name, initialRows) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map(r => [...r])
    }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => {
        const r = rows[row - 1];
        return r ? (r[col - 1] ?? '') : '';
      },
      setValue: (val) => {
        while (rows.length < row) rows.push([]);
        while (rows[row - 1].length < col) rows[row - 1].push('');
        rows[row - 1][col - 1] = val;
      },
      setValues: (vals) => {
        for (let ri = 0; ri < numRows; ri++) {
          const targetRow = row - 1 + ri;
          while (rows.length <= targetRow) rows.push([]);
          for (let ci = 0; ci < numCols; ci++) {
            while (rows[targetRow].length <= col - 1 + ci) rows[targetRow].push('');
            rows[targetRow][col - 1 + ci] = vals[ri][ci];
          }
        }
      }
    }),
    appendRow: (newRow) => {
      rows.push([...newRow]);
    },
    _rows: rows
  };
}

function createAppsScriptHarness({ extraServicosRows = [], existingAppointmentsRows = [] } = {}) {
  const servicosHeader = [
    'ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração',
    'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'
  ];
  const servicosRows = [
    servicosHeader,
    ['alongamento-fibra-slim', 'Alongamento na Fibra de Vidro', 'alongamento', 160, 'R$ 160,00', '2h 00min', 'Mais Pedido', '', '', '', '', true, ''],
    ['manutencao-fibra-vidro', 'Manutenção de Crescimento', 'manutencao', 120, 'R$ 120,00', '2h 00min', 'Mais Pedido', '', '', '', '', true, ''],
    ['esmaltacao-gel-premium', 'Esmaltação em Gel Premium ( Mão)', 'esmaltacao', 80, 'R$ 80,00', '1h 30min', '', '', '', '', '', true, ''],
    ['nail-art-encapsulada', 'Nail Art Autoral & Encapsulada', 'nailart', 35, 'R$ 35,00', '45', 'Autoral', '', '', '', '', false, ''],
    ['pedicure-tradicional', 'Pedicure Tradicional (Pé)', 'tradicional', 40, 'R$ 40,00', '45', '', '', '', '', '', true, ''],
    ...extraServicosRows
  ];

  const agendamentosHeader = [
    'Carimbo', 'Cliente', 'Telefone', 'Email', 'Procedimento', 'Data', 'Horário',
    'Sinal', 'Status', 'ID Agendamento', 'Observações', 'Local do Atendimento',
    'Endereço Domiciliar', 'IDs Serviços Adicionais', 'Pedido Personalizado',
    'ID Serviço Principal', 'Data Nascimento', 'Método Pagamento', 'Recorrência', 'Google Calendar Event ID'
  ];
  const agendamentosSheet = createFakeSheet('Agendamentos', [agendamentosHeader, ...existingAppointmentsRows]);
  const servicosSheet = createFakeSheet('Servicos', servicosRows);
  const depilacaoSheet = createFakeSheet('Depilação', [
    servicosHeader,
    ['depilacao-buco', 'Buço', 'depilacao', 12, 'R$ 12,00', '15min', '', '', '', '', '', true, '']
  ]);
  const scheduleSheet = createFakeSheet('Configuração da Agenda', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['WEEKLY', 'WEEKLY', JSON.stringify({
      monday: { open: true, openTime: '07:00', closeTime: '20:00' },
      tuesday: { open: true, openTime: '07:00', closeTime: '20:00' },
      wednesday: { open: true, openTime: '07:00', closeTime: '20:00' },
      thursday: { open: true, openTime: '07:00', closeTime: '20:00' },
      friday: { open: true, openTime: '07:00', closeTime: '20:00' },
      saturday: { open: true, openTime: '07:00', closeTime: '20:00' },
      sunday: { open: true, openTime: '07:00', closeTime: '20:00' }
    }), ''],
    ['APP_SETTING', 'PAYMENT_CONFIG', JSON.stringify({
      pixKey: '12974062241',
      pixBeneficiary: 'Angelica do Carmo',
      depositAmount: 40
    }), '']
  ]);

  const sheetsByName = {
    Agendamentos: agendamentosSheet,
    Servicos: servicosSheet,
    'Depilação': depilacaoSheet,
    'Configuração da Agenda': scheduleSheet
  };

  const spreadsheet = {
    getSheetByName: (name) => sheetsByName[name] || null
  };

  const sentEmails = [];
  const propsStore = {
    APPS_SCRIPT_TOKEN: 'test-admin-token',
    GOOGLE_CALENDAR_ID: 'angelikm19@gmail.com'
  };

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      openById: () => spreadsheet,
      flush: () => {}
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {}
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsStore[k] ?? null,
        setProperty: (k, v) => { propsStore[k] = String(v); },
        setProperties: (obj) => Object.assign(propsStore, obj)
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: () => null,
        put: () => {},
        remove: () => {}
      })
    },
    Calendar: {
      Events: {
        list: () => ({ items: [] })
      }
    },
    CalendarApp: {
      getCalendarById: () => ({
        getEvents: () => []
      })
    },
    MailApp: {
      sendEmail: (payload) => { sentEmails.push(payload); }
    },
    Session: {
      getScriptTimeZone: () => 'America/Sao_Paulo'
    },
    Utilities: {
      formatDate: (date, _tz, fmt) => {
        const d = date instanceof Date ? date : new Date(date);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const mi = String(d.getUTCMinutes()).padStart(2, '0');
        if (fmt === 'yyyy-MM-dd') return `${yyyy}-${mm}-${dd}`;
        if (fmt === 'dd/MM/yyyy') return `${dd}/${mm}/${yyyy}`;
        if (fmt === 'HH:mm') return `${hh}:${mi}`;
        return `${yyyy}-${mm}-${dd}`;
      },
      getUuid: () => '12345678-1234-1234-1234-1234567890ab'
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        setMimeType: () => ({
          getContent: () => text
        })
      })
    },
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    Error,
    Set,
    isNaN,
    isFinite
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);
  vm.runInContext(syncGsSource, context);

  function post(payload) {
    const output = context.doPost({
      postData: { contents: JSON.stringify(payload) }
    });
    return JSON.parse(output.getContent());
  }

  function get(params) {
    const output = context.doGet({ parameter: params });
    return JSON.parse(output.getContent());
  }

  return { context, post, get, agendamentosSheet, sentEmails };
}

function buildBookingPayload(overrides = {}) {
  return {
    action: 'createBooking',
    appointmentId: `apt-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    clientName: 'Cliente Teste Oficial',
    clientPhone: '(12) 99999-8888',
    clientEmail: 'cliente@exemplo.com',
    clientBirthDate: '1992-05-15',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento',
    servicePrice: 'R$ 120,00',
    additionalServiceIds: [],
    date: '2027-02-18',
    time: '10:00',
    depositAmount: 48,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    isE2ETest: true,
    ...overrides
  };
}

test('1. getServices retorna catálogo oficial com adicional canônico Esmaltação em Gel a R$ 25,00 sem alterar outros serviços', () => {
  const { get } = createAppsScriptHarness();
  const res = get({ action: 'getServices' });

  assert.equal(res.status, 'success');
  assert.ok(Array.isArray(res.addons), 'getServices deve expor lista oficial addons');

  const esmaltacaoGel = res.addons.find(a => a.id === 'adicional-esmaltacao-em-gel');
  assert.ok(esmaltacaoGel, 'adicional-esmaltacao-em-gel deve existir em addons');
  assert.equal(esmaltacaoGel.title, 'Esmaltação em Gel');
  assert.equal(esmaltacaoGel.price, 25);
  assert.equal(esmaltacaoGel.priceFormatted, 'R$ 25,00');
  assert.equal(esmaltacaoGel.durationMinutes, 30);
  assert.equal(esmaltacaoGel.active, true);
  assert.ok(esmaltacaoGel.eligibleGroups.includes('gel'));
  assert.ok(esmaltacaoGel.eligibleGroups.includes('alongamento'));
  assert.ok(esmaltacaoGel.legacyIds.includes('addon-gel'));

  const manutencao = res.services.find(s => s.id === 'manutencao-fibra-vidro');
  assert.equal(manutencao.price, 120);
  assert.equal(manutencao.duration, '2h 00min');
});

test('2. Manutenção de Crescimento sem adicional é aceita com preço R$ 120,00 e duração 120 min', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();
  const res = post(buildBookingPayload({
    appointmentId: 'apt-manutencao-solo',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento',
    servicePrice: 'R$ 120,00',
    additionalServiceIds: [],
    depositAmount: 48
  }));

  assert.equal(res.status, 'success');
  assert.equal(res.persisted, true);
  assert.equal(res.totalPrice, 120);
  assert.equal(res.servicePrice, 'R$ 120,00');
  assert.equal(res.depositAmount, 48);
  assert.equal(res.durationMinutes, 120);
  assert.deepEqual(res.additionalServiceIds, []);
  assert.equal(agendamentosSheet._rows.length, 2);
});

test('3. Manutenção de Crescimento + Esmaltação em Gel (ID canônico) é aceita com total R$ 145,00 e duração de 150 min (120 + 30)', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();
  const res = post(buildBookingPayload({
    appointmentId: 'apt-manutencao-gel-canonico',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel',
    servicePrice: 'R$ 145,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel'],
    depositAmount: 58
  }));

  assert.equal(res.status, 'success', res.message);
  assert.equal(res.persisted, true);
  assert.equal(res.totalPrice, 145);
  assert.equal(res.servicePrice, 'R$ 145,00');
  assert.equal(res.depositAmount, 58);
  assert.equal(res.durationMinutes, 150, 'Adicional Esmaltação em Gel soma +30 min aos 120 min da Manutenção');
  assert.deepEqual(res.additionalServiceIds, ['adicional-esmaltacao-em-gel']);

  const savedRow = agendamentosSheet._rows[1];
  assert.equal(savedRow[4], 'Manutenção de Crescimento + Esmaltação em Gel');
  assert.equal(savedRow[7], 58);
  assert.equal(savedRow[13], '["adicional-esmaltacao-em-gel"]');
  assert.equal(savedRow[15], 'manutencao-fibra-vidro');
});

test('4. Compatibilidade legada: envio de addon-gel converte com segurança para adicional-esmaltacao-em-gel sem erro', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();
  const res = post(buildBookingPayload({
    appointmentId: 'apt-manutencao-gel-legado',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel',
    servicePrice: 'R$ 145,00',
    additionalServiceIds: ['addon-gel'],
    depositAmount: 58
  }));

  assert.equal(res.status, 'success', res.message);
  assert.equal(res.persisted, true);
  assert.equal(res.totalPrice, 145);
  assert.equal(res.durationMinutes, 150);
  assert.deepEqual(res.additionalServiceIds, ['adicional-esmaltacao-em-gel']);
  assert.equal(agendamentosSheet._rows[1][13], '["adicional-esmaltacao-em-gel"]');
});

test('5. Manutenção de Crescimento + outros adicionais válidos (acabamentos e serviço avulso do catálogo)', () => {
  const harnessA = createAppsScriptHarness();
  const resFinishing = harnessA.post(buildBookingPayload({
    appointmentId: 'apt-manutencao-multi-acabamento',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel + Encapsulada',
    servicePrice: 'R$ 175,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel', 'adicional-encapsulada'],
    depositAmount: 70
  }));

  assert.equal(resFinishing.status, 'success', resFinishing.message);
  assert.equal(resFinishing.totalPrice, 175);
  assert.equal(resFinishing.durationMinutes, 180, '120 min (Manutenção) + 30 min (Esmaltação em Gel) + 30 min (Encapsulada)');
  assert.deepEqual(resFinishing.additionalServiceIds, ['adicional-esmaltacao-em-gel', 'adicional-encapsulada']);

  const harnessB = createAppsScriptHarness();
  const resMixed = harnessB.post(buildBookingPayload({
    appointmentId: 'apt-manutencao-misto',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel + Pedicure Tradicional (Pé)',
    servicePrice: 'R$ 185,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel', 'pedicure-tradicional'],
    depositAmount: 74
  }));

  assert.equal(resMixed.status, 'success', resMixed.message);
  assert.equal(resMixed.totalPrice, 185);
  assert.equal(resMixed.durationMinutes, 195, '120 min (Manutenção) + 30 min (Esmaltação em Gel) + 45 min (Pedicure)');
});

test('6. Rejeita adicional desconhecido, adicional inativo e adicional incompatível com o procedimento', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();

  const unknown = post(buildBookingPayload({
    appointmentId: 'apt-unknown-addon',
    serviceTitle: 'Manutenção de Crescimento + Desconhecido',
    servicePrice: 'R$ 145,00',
    additionalServiceIds: ['addon-fantasma'],
    depositAmount: 58
  }));
  assert.equal(unknown.status, 'error');
  assert.match(unknown.message, /não encontrado, inativo ou com preço inválido/i);

  const inactive = post(buildBookingPayload({
    appointmentId: 'apt-inactive-addon',
    serviceTitle: 'Manutenção de Crescimento + Nail Art Autoral & Encapsulada',
    servicePrice: 'R$ 155,00',
    additionalServiceIds: ['nail-art-encapsulada'],
    depositAmount: 62
  }));
  assert.equal(inactive.status, 'error');
  assert.match(inactive.message, /não encontrado, inativo ou com preço inválido/i);

  const incompatible = post(buildBookingPayload({
    appointmentId: 'apt-incompatible-addon',
    serviceId: 'manutencao-fibra-vidro',
    serviceTitle: 'Manutenção de Crescimento + Baby boomer',
    servicePrice: 'R$ 150,00',
    additionalServiceIds: ['adicional-baby-boomer'],
    depositAmount: 60
  }));
  assert.equal(incompatible.status, 'error');
  assert.match(incompatible.message, /não é compatível/i);

  assert.equal(agendamentosSheet._rows.length, 1, 'Nenhuma reserva inválida deve ser gravada');
});

test('7. Rejeita adicional desativado explicitamente na aba Servicos da planilha oficial', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness({
    extraServicosRows: [
      ['adicional-esmaltacao-em-gel', 'Esmaltação em Gel', 'nailart', 25, 'R$ 25,00', '0', '', '', '', '', '', false, '']
    ]
  });

  const res = post(buildBookingPayload({
    appointmentId: 'apt-sheet-disabled-addon',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel',
    servicePrice: 'R$ 145,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel'],
    depositAmount: 58
  }));
  assert.equal(res.status, 'error');
  assert.match(res.message, /não encontrado, inativo ou com preço inválido/i);
  assert.equal(agendamentosSheet._rows.length, 1);
});

test('8. Rejeita tentativa de adulterar preço total ou valor do sinal no frontend', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();

  const tamperedPrice = post(buildBookingPayload({
    appointmentId: 'apt-tampered-price',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel',
    servicePrice: 'R$ 120,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel'],
    depositAmount: 58
  }));
  assert.equal(tamperedPrice.status, 'error');
  assert.equal(tamperedPrice.code, 'INVALID_PRICE');

  const tamperedDeposit = post(buildBookingPayload({
    appointmentId: 'apt-tampered-deposit',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel',
    servicePrice: 'R$ 145,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel'],
    depositAmount: 10
  }));
  assert.equal(tamperedDeposit.status, 'error');
  assert.equal(tamperedDeposit.code, 'INVALID_DEPOSIT_AMOUNT');

  assert.equal(agendamentosSheet._rows.length, 1, 'Reservas com preço adulterado jamais podem ser gravadas');
});

test('9. Rejeita adicional duplicado (mesmo ID duas vezes ou alias legado + ID canônico juntos)', () => {
  const { post, agendamentosSheet } = createAppsScriptHarness();

  const dupCanonical = post(buildBookingPayload({
    appointmentId: 'apt-dup-canonical',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel + Esmaltação em Gel',
    servicePrice: 'R$ 170,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel', 'adicional-esmaltacao-em-gel'],
    depositAmount: 68
  }));
  assert.equal(dupCanonical.status, 'error');
  assert.match(dupCanonical.message, /duplicado/i);

  const dupAlias = post(buildBookingPayload({
    appointmentId: 'apt-dup-alias',
    serviceTitle: 'Manutenção de Crescimento + Esmaltação em Gel + Esmaltação em Gel',
    servicePrice: 'R$ 170,00',
    additionalServiceIds: ['adicional-esmaltacao-em-gel', 'addon-gel'],
    depositAmount: 68
  }));
  assert.equal(dupAlias.status, 'error');
  assert.match(dupAlias.message, /duplicado/i);

  assert.equal(agendamentosSheet._rows.length, 1);
});

test('10. Compatibilidade com agendamentos existentes: updateAppointment, fetchAppointmentsFromSheet e CalendarFirstDurationSync', () => {
  const { context, post, agendamentosSheet } = createAppsScriptHarness({
    existingAppointmentsRows: [
      [
        '2026-11-29T10:00:00Z', 'Cliente Antiga', '12999990000', 'antiga@exemplo.com',
        'Manutenção de Crescimento + Esmaltação em Gel', '2027-02-20', '14:00',
        58, 'confirmado', 'apt-legado-1', '', 'salon', '', '["addon-gel"]', '',
        'manutencao-fibra-vidro', '1990-01-01', 'pix', '', ''
      ]
    ]
  });

  const fetched = post({ action: 'getAppointments', token: 'test-admin-token' });
  assert.equal(fetched.status, 'success');
  assert.equal(fetched.appointments.length, 1);
  assert.deepEqual(fetched.appointments[0].additionalServiceIds, ['adicional-esmaltacao-em-gel']);
  assert.equal(fetched.appointments[0].serviceDuration, '150 min');
  assert.equal(fetched.appointments[0].servicePrice, 'R$ 145,00');
  assert.equal(fetched.appointments[0].totalPrice, 145);

  const updated = post({
    action: 'updateAppointment',
    token: 'test-admin-token',
    appointmentId: 'apt-legado-1',
    time: '15:00',
    additionalServiceIds: ['addon-gel']
  });
  assert.equal(updated.status, 'success', updated.message);
  assert.equal(agendamentosSheet._rows[1][13], '["adicional-esmaltacao-em-gel"]');

  const catalog = {
    byId: {
      'manutencao-fibra-vidro': [{
        id: 'manutencao-fibra-vidro',
        title: 'Manutenção de Crescimento',
        normalizedTitle: 'manutencao de crescimento',
        durationMinutes: 120,
        sheetName: 'Servicos',
        row: 3
      }]
    },
    byTitle: {}
  };
  const syncCanonical = context.cfsResolveServiceDuration_(
    catalog,
    'manutencao-fibra-vidro',
    'Manutenção de Crescimento + Esmaltação em Gel',
    ['adicional-esmaltacao-em-gel']
  );
  assert.equal(syncCanonical.ok, true);
  assert.equal(syncCanonical.durationMinutes, 150);

  const syncLegacy = context.cfsResolveServiceDuration_(
    catalog,
    'manutencao-fibra-vidro',
    'Manutenção de Crescimento + Esmaltação em Gel',
    ['addon-gel']
  );
  assert.equal(syncLegacy.ok, true);
  assert.equal(syncLegacy.durationMinutes, 150);

  const syncDup = context.cfsResolveServiceDuration_(
    catalog,
    'manutencao-fibra-vidro',
    'Manutenção de Crescimento + Esmaltação em Gel',
    ['adicional-esmaltacao-em-gel', 'addon-gel']
  );
  assert.equal(syncDup.ok, false);
  assert.equal(syncDup.errorCode, 'INVALID_ADDITIONAL_DURATION');
});

test('11. Frontend usa fonte única de preços do servidor e normaliza aliases sem duplicar adicionais', () => {
  assert.equal(
    bookingWizardSource.includes("'addon-gel'"),
    false,
    'BookingWizard.tsx não pode mais manter tabela hardcoded com addon-gel/preços duplicados'
  );

  const { get } = createAppsScriptHarness();
  const serverCatalog = get({ action: 'getServices' });
  const manutencao = serverCatalog.services.find(s => s.id === 'manutencao-fibra-vidro');

  const eligibleForManutencao = getEligibleFinishingAddons(manutencao, serverCatalog.addons);
  const gelAddon = eligibleForManutencao.find(a => a.id === 'adicional-esmaltacao-em-gel');
  assert.ok(gelAddon, 'Esmaltação em Gel deve ser elegível para Manutenção de Crescimento');
  assert.equal(gelAddon.price, 25);
  assert.equal(eligibleForManutencao.some(a => a.id === 'adicional-baby-boomer'), false);

  assert.equal(normalizeFinishingAddonId('addon-gel', serverCatalog.addons), 'adicional-esmaltacao-em-gel');
  assert.equal(isFinishingAddonId('addon-gel', serverCatalog.addons), true);
  assert.deepEqual(
    normalizeAdditionalServiceIds(['addon-gel', 'adicional-esmaltacao-em-gel', 'manutencao-fibra-vidro'], 'manutencao-fibra-vidro', serverCatalog.addons),
    ['adicional-esmaltacao-em-gel']
  );

  const duration = calculateProcedureDuration(manutencao);
  assert.equal(duration.isValid, true);
  assert.equal(duration.totalMinutes, 120);
});
