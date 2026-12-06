import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { resolveAppointmentFinancialSummary } from '../../src/services/appointmentPriceService.ts';
import {
  isGoogleCalendarImportedBlock,
  canEditBlockInPanel,
  formatCalendarBlockBadge,
  formatCalendarBlockExplanation,
  parseBlockTimeRange
} from '../../src/services/calendarBlockFormatting.ts';
import {
  computeDayAvailabilitySummary,
  computeNextUpcomingAppointmentCountdown
} from '../../src/services/agendaAvailabilityService.ts';
import {
  OFFICIAL_ACCOUNTING_START_DATE,
  DEFAULT_FINANCIAL_PERIOD,
  isOnOrAfterAccountingCutoff,
  buildAvailableFinancialPeriods,
  computeFinancialSummary
} from '../../src/services/financialSummaryService.ts';
import {
  buildPublicAnamneseUrl,
  buildAnamneseWhatsAppLink,
  buildPrintableAnamneseHtml,
  createEmptyGelAnamnese,
  createEmptyDepilacaoAnamnese
} from '../../src/services/anamneseService.ts';
import { hasFullNameWithSurname } from '../../src/services/notificationTemplates.ts';

const ROOT = process.cwd();
const CODE_GS_PATH = path.join(ROOT, 'apps-script', 'Code.gs');

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map(r => r.slice());
  const ensureSize = (r, c) => {
    while (rows.length < r) rows.push([]);
    for (let i = 0; i < rows.length; i++) {
      while (rows[i].length < c) rows[i].push('');
    }
  };
  return {
    name,
    rows,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map(r => r.slice())
    }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => {
        ensureSize(row, col);
        return rows[row - 1][col - 1];
      },
      getValues: () => {
        ensureSize(row + numRows - 1, col + numCols - 1);
        const out = [];
        for (let r = 0; r < numRows; r++) {
          out.push(rows[row - 1 + r].slice(col - 1, col - 1 + numCols));
        }
        return out;
      },
      setValue: val => {
        ensureSize(row, col);
        rows[row - 1][col - 1] = val;
      },
      setValues: vals => {
        ensureSize(row + vals.length - 1, col + (vals[0]?.length || 1) - 1);
        for (let r = 0; r < vals.length; r++) {
          for (let c = 0; c < vals[r].length; c++) {
            rows[row - 1 + r][col - 1 + c] = vals[r][c];
          }
        }
      },
      setFontWeight: () => {}
    }),
    appendRow: rowValues => {
      rows.push(rowValues.slice());
    },
    setFrozenRows: () => {},
    setColumnWidth: () => {},
    deleteRow: rowNum => {
      rows.splice(rowNum - 1, 1);
    }
  };
}

function createAppsScriptSandbox() {
  const code = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const agendamentos = createMockSheet('Agendamentos', [
    [
      'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário', 'Valor Sinal', 'Status',
      'ID', 'Observações', 'Local do Atendimento', 'Endereço Domiciliar', 'IDs Serviços Adicionais',
      'Pedido Personalizado', 'ID Serviço Principal', 'Data de Nascimento', 'Forma de Pagamento',
      'Configuração de Recorrência', 'Google Calendar Event ID', 'Google Calendar Original Start',
      'Ajuste Financeiro / Pacote'
    ]
  ]);
  const servicos = createMockSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'BadgeType', 'Specs', 'Descrição', 'Nota', 'Ativo', 'Atualizado em'],
    ['manicure-pedicure-trad', 'Manicure e Pedicure Tradicional', 'tradicional', 110, 'R$ 110,00', '90 min', '', '', '', '', '', true, '2026-12-01T00:00:00Z'],
    ['alongamento-fibra', 'Alongamento em Fibra', 'alongamento', 200, 'R$ 200,00', '120 min', '', '', '', '', '', true, '2026-12-01T00:00:00Z']
  ]);
  const depilacao = createMockSheet('Depilação', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'BadgeType', 'Specs', 'Descrição', 'Nota', 'Ativo', 'Atualizado em'],
    ['depilacao-axilas', 'Axilas', 'depilacao', 35, 'R$ 35,00', '30 min', '', '', '', '', '', true, '2026-12-01T00:00:00Z']
  ]);
  const appSettings = createMockSheet('Configurações do App', [
    ['Chave', 'Valor JSON', 'Atualizado em'],
    ['PAYMENT_CONFIG', JSON.stringify({ pixKey: '12999990000', pixBeneficiary: 'Angelica do Carmo', depositAmount: 40 }), '2026-12-01']
  ]);
  const clientsSheet = createMockSheet('Perfis de Clientes', [
    ['ID', 'Telefone Normalizado', 'Perfil JSON', 'Atualizado em']
  ]);
  const scheduleSheet = createMockSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['APP_SETTING', 'PAYMENT_CONFIG', JSON.stringify({ pixKey: '12999990000', pixBeneficiary: 'Angelica do Carmo', depositAmount: 40 }), '2026-12-01']
  ]);

  const sheetsMap = {
    'Agendamentos': agendamentos,
    'Servicos': servicos,
    'Depilação': depilacao,
    'Configurações do App': appSettings,
    'Perfis de Clientes': clientsSheet,
    'Bloqueios e Disponibilidade': scheduleSheet
  };
  const allSheets = Object.values(sheetsMap);

  const scriptProps = {
    ADMIN_SESSION_TOKEN_VALID: JSON.stringify({ expiresAt: Date.now() + 86400000 })
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    isNaN,
    isFinite,
    encodeURIComponent,
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      formatDate: (date, _tz, fmt) => {
        const d = date instanceof Date ? date : new Date(date);
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const mm = String(d.getUTCMinutes()).padStart(2, '0');
        if (fmt === 'yyyy-MM-dd') return `${y}-${m}-${day}`;
        if (fmt === 'dd/MM/yyyy') return `${day}/${m}/${y}`;
        if (fmt === 'HH:mm') return `${hh}:${mm}`;
        return `${y}-${m}-${day}`;
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: str => ({
        _text: str,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {}
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => scriptProps[key] || null,
        setProperty: (key, val) => { scriptProps[key] = String(val); },
        deleteProperty: key => { delete scriptProps[key]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: key => (key === 'admin_session_valid-admin-token' ? JSON.stringify({ valid: true, expiresAt: Date.now() + 86400000 }) : null),
        put: () => {},
        remove: () => {}
      })
    },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: name => sheetsMap[name] || null,
        getSheets: () => allSheets,
        insertSheet: name => {
          const created = createMockSheet(name);
          sheetsMap[name] = created;
          allSheets.push(created);
          return created;
        }
      }),
      flush: () => {}
    },
    MailApp: { sendEmail: () => {} },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{}' }) }
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  // Override validateAuthorization in sandbox for deterministic admin token testing
  vm.runInContext(`
    function validateAuthorization(token) {
      if (String(token || '') === 'valid-admin-token') return { valid: true };
      return { valid: false, error: 'Não autorizado.' };
    }
    function validateAgainstSavedSchedule() { return { allowed: true }; }
    function validateAgainstGoogleCalendar() { return { allowed: true }; }
  `, sandbox);

  const post = payload => {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(payload) }, parameter: {} });
    return JSON.parse(out.getContent());
  };

  return { sandbox, post, agendamentos, clientsSheet };
}

// =========================================================================
// ITEM 1: Package discounts / custom pricing (Frontend + Apps Script)
// =========================================================================
test('Item 1: Desconto/pacote (ex.: Monique R$ 220 -> R$ 200) funciona no resumo financeiro e no Apps Script apenas para admin autenticado', () => {
  const services = [
    { id: 'manicure-pedicure-trad', title: 'Manicure e Pedicure Tradicional', price: 110, priceFormatted: 'R$ 110,00', duration: '90 min', category: 'tradicional', specs: [], description: '', note: '', imageUrl: '' }
  ];

  // Frontend financial summary with package price
  const fin = resolveAppointmentFinancialSummary(
    {
      serviceId: 'manicure-pedicure-trad',
      additionalServiceIds: ['manicure-pedicure-trad'],
      serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
      customTotalPrice: 200,
      discountAmount: 20,
      originalPrice: 220,
      depositAmount: 80
    },
    services,
    []
  );
  assert.strictEqual(fin.originalPrice, 220);
  assert.strictEqual(fin.discountAmount, 20);
  assert.strictEqual(fin.totalPrice, 200);
  assert.strictEqual(fin.hasDiscount, true);
  assert.strictEqual(fin.remainingAmount, 120);

  // Apps Script backend: authenticated admin creates discounted package booking (R$ 220 -> R$ 200)
  const { post } = createAppsScriptSandbox();
  const adminRes = post({
    action: 'createBooking',
    token: 'valid-admin-token',
    adminOverride: true,
    appointmentId: 'apt-monique-pacote-1',
    clientName: 'Monique Hellen',
    clientPhone: '(12) 99111-2233',
    clientBirthDate: '1995-04-12',
    serviceId: 'manicure-pedicure-trad',
    additionalServiceIds: ['manicure-pedicure-trad'],
    serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
    servicePrice: 'R$ 200,00',
    customTotalPrice: 200,
    discountAmount: 20,
    depositAmount: 80,
    paymentMode: 'sinal_40',
    paymentMethod: 'pacote_mensal',
    date: '2026-12-11',
    time: '14:00',
    status: 'confirmado',
    isE2ETest: true
  });
  assert.strictEqual(adminRes.status, 'success', `Expected admin discounted booking to succeed, got: ${JSON.stringify(adminRes)}`);
  assert.strictEqual(adminRes.persisted, true);

  // Read back via getAppointments -> must include customTotalPrice=200, originalPrice=220, discountAmount=20
  const fetched = post({ action: 'getAppointments', token: 'valid-admin-token' });
  assert.strictEqual(fetched.status, 'success');
  const savedApt = fetched.appointments.find(a => a.id === 'apt-monique-pacote-1');
  assert.ok(savedApt);
  assert.strictEqual(savedApt.totalPrice, 200);
  assert.strictEqual(savedApt.customTotalPrice, 200);
  assert.strictEqual(savedApt.originalPrice, 220);
  assert.strictEqual(savedApt.discountAmount, 20);
  assert.strictEqual(savedApt.servicePrice, 'R$ 200,00');

  // Public booking MUST NOT be able to tamper price or apply discount
  const publicTamper = post({
    action: 'createBooking',
    appointmentId: 'apt-public-tamper-1',
    clientName: 'Cliente Publica',
    clientPhone: '(12) 99222-3344',
    clientBirthDate: '1996-05-10',
    serviceId: 'alongamento-fibra',
    serviceTitle: 'Alongamento em Fibra',
    servicePrice: 'R$ 150,00',
    customTotalPrice: 150,
    discountAmount: 50,
    depositAmount: 60,
    paymentMode: 'sinal_40',
    date: '2026-12-12',
    time: '10:00',
    isE2ETest: true
  });
  assert.strictEqual(publicTamper.status, 'error');
  assert.strictEqual(publicTamper.code, 'INVALID_PRICE');

  // Admin updateAppointment updates package price on an existing appointment
  const updated = post({
    action: 'updateAppointment',
    token: 'valid-admin-token',
    appointmentId: 'apt-monique-pacote-1',
    customTotalPrice: 190,
    discountAmount: 30,
    originalPrice: 220
  });
  assert.strictEqual(updated.status, 'success');
  const fetchedAfterEdit = post({ action: 'getAppointments', token: 'valid-admin-token' });
  const editedApt = fetchedAfterEdit.appointments.find(a => a.id === 'apt-monique-pacote-1');
  assert.strictEqual(editedApt.totalPrice, 190);
  assert.strictEqual(editedApt.discountAmount, 30);
});

// =========================================================================
// ITEM 2: Site blocks vs Google Calendar blocks + editing blocks
// =========================================================================
test('Item 2: Bloqueio criado no painel NÃO mostra "Bloqueio do Google Agenda" e libera edição no painel', () => {
  const sitePartialBlock = {
    id: 'apt-block-20261207-1796000001-abc12',
    status: 'bloqueado',
    time: '09:00 às 11:00',
    notes: 'Compromisso pessoal',
    blockReason: 'Compromisso Pessoal'
  };
  assert.strictEqual(isGoogleCalendarImportedBlock(sitePartialBlock), false);
  assert.strictEqual(canEditBlockInPanel(sitePartialBlock), true);
  assert.strictEqual(formatCalendarBlockBadge(sitePartialBlock), 'Bloqueio pelo Painel');

  const siteAllDayBlock = {
    id: 'apt-block-20261208-1796000002-def34',
    status: 'bloqueado',
    time: 'Dia Inteiro',
    notes: '',
    blockReason: 'Folga / Descanso'
  };
  assert.strictEqual(isGoogleCalendarImportedBlock(siteAllDayBlock), false);
  assert.strictEqual(canEditBlockInPanel(siteAllDayBlock), true);
  assert.strictEqual(formatCalendarBlockBadge(siteAllDayBlock), 'Dia inteiro bloqueado (Painel)');

  const gcalBlock = {
    id: 'gcal-busy-20261209-xyz',
    status: 'bloqueado',
    time: '11:00 às 12:00',
    calendarEventId: 'evt-google-1',
    notes: '',
    blockReason: ''
  };
  assert.strictEqual(isGoogleCalendarImportedBlock(gcalBlock), true);
  assert.strictEqual(canEditBlockInPanel(gcalBlock), false);
  assert.strictEqual(formatCalendarBlockBadge(gcalBlock), 'Bloqueio do Google Agenda');
  assert.match(formatCalendarBlockExplanation(gcalBlock), /Google Agenda/i);

  assert.deepStrictEqual(parseBlockTimeRange('09:00 às 12:30'), {
    isAllDay: false,
    startTime: '09:00',
    endTime: '12:30'
  });
  assert.strictEqual(parseBlockTimeRange('Dia Inteiro').isAllDay, true);
});

// =========================================================================
// ITEM 3: Past days accessible and editable in CalendarTab & OverviewCalendar
// =========================================================================
test('Item 3: Dias anteriores não ficam bloqueados (disabled) em CalendarTab e OverviewCalendar permite editar diretamente', () => {
  const calendarSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  assert.strictEqual(calendarSrc.includes('disabled={!day || isPastDay}'), false, 'CalendarTab must NOT disable past day buttons');
  assert.ok(calendarSrc.includes('EditBlockModal'), 'CalendarTab must include EditBlockModal');

  const overviewCalSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'OverviewCalendar.tsx'), 'utf8');
  assert.ok(overviewCalSrc.includes('onEditAppointment'), 'OverviewCalendar must expose onEditAppointment');
  assert.ok(overviewCalSrc.includes('onEditBlock'), 'OverviewCalendar must expose onEditBlock');
});

// =========================================================================
// ITEM 4: Countdown to next appointment + available free slots sequence
// =========================================================================
test('Item 4: Calcula tempo restante para próximo atendimento (ex.: Amanda às 13:30) e lista horários livres clicáveis', () => {
  const daySchedules = [
    {
      dayKey: 'seg',
      dayLabel: 'Segunda-feira',
      isOpen: true,
      openTime: '07:00',
      closeTime: '19:30',
      intervals: [
        { openTime: '07:00', closeTime: '10:40' },
        { openTime: '13:00', closeTime: '19:30' }
      ]
    }
  ];
  const appointments = [
    {
      id: 'apt-amanda-1',
      clientName: 'Amanda Silva',
      clientPhone: '(12) 99000-1111',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      servicePrice: 'R$ 110,00',
      serviceDuration: '90 min',
      date: '2026-12-07',
      time: '13:30',
      status: 'confirmado',
      depositAmount: 44,
      depositStatus: 'liquidado'
    }
  ];

  // 2026-12-07 11:00 America/Sao_Paulo = 2026-12-07T14:00:00Z
  const nowMon11amSP = new Date('2026-12-07T14:00:00Z');
  const daySummary = computeDayAvailabilitySummary({
    dateIso: '2026-12-07',
    appointments,
    daySchedules,
    now: nowMon11amSP
  });

  assert.strictEqual(daySummary.isClosedDay, false);
  assert.strictEqual(daySummary.freeWindows.length, 3);
  assert.strictEqual(daySummary.freeWindows[0].startTime, '07:00');
  assert.strictEqual(daySummary.freeWindows[0].endTime, '10:40');
  assert.strictEqual(daySummary.freeWindows[1].startTime, '13:00');
  assert.strictEqual(daySummary.freeWindows[1].endTime, '13:30');
  assert.strictEqual(daySummary.freeWindows[2].startTime, '15:00');
  assert.strictEqual(daySummary.freeWindows[2].endTime, '19:30');

  // Available clickable slots after 11:00 should start with 13:00, then 15:00, 15:30...
  assert.strictEqual(daySummary.availableStartSlots[0].time, '13:00');
  assert.strictEqual(daySummary.availableStartSlots[1].time, '15:00');
  assert.match(daySummary.nextAppointmentOnDay.countdownLabel, /Faltam 2h 30min/);

  const globalCountdown = computeNextUpcomingAppointmentCountdown({
    appointments,
    now: nowMon11amSP
  });
  assert.ok(globalCountdown);
  assert.strictEqual(globalCountdown.minutesUntilStart, 150);
  assert.match(globalCountdown.headline, /Faltam 2h 30min para Amanda Silva/);
});

// =========================================================================
// ITEM 5: Client Edit persistence + 2 Anamnese Forms (Digital + Print + Public Link)
// =========================================================================
test('Item 5: Fichas de anamnese (Gel e Depilação) geram link WhatsApp, HTML A4 presencial/preenchido e persistem via submitPublicAnamnese + edição de cliente', () => {
  const gelLink = buildPublicAnamneseUrl('gel', { name: 'Ana Paula', phone: '(12) 99123-4567' }, 'https://espacoangelica.alansmsolutions.com');
  assert.ok(gelLink.includes('anamnese=gel'));
  assert.ok(gelLink.includes('Ana+Paula'));

  const waLink = buildAnamneseWhatsAppLink('depilacao', { name: 'Ana Paula', phone: '(12) 99123-4567' }, 'https://espacoangelica.alansmsolutions.com');
  assert.ok(waLink.startsWith('https://wa.me/5512991234567?text='));
  assert.ok(decodeURIComponent(waLink).includes('anamnese=depilacao'));

  const blankGelHtml = buildPrintableAnamneseHtml({ type: 'gel', blankTemplate: true });
  assert.ok(blankGelHtml.includes('Espaço Angélica do Carmo'));
  assert.ok(blankGelHtml.includes('Assinatura da Cliente'));

  const filledDep = {
    ...createEmptyDepilacaoAnamnese({ name: 'Ana Paula', phone: '(12) 99123-4567' }),
    areasDesejadas: ['Axilas', 'Pernas Inteiras'],
    usaAcidosOuRetinoides: 'sim',
    acidosDetalhes: 'Ácido glicólico noturno',
    termoAceito: true,
    assinaturaDataUrl: 'data:image/png;base64,iVBORw0KGgo='
  };
  const filledDepHtml = buildPrintableAnamneseHtml({ type: 'depilacao', form: filledDep });
  assert.ok(filledDepHtml.includes('Ácido glicólico noturno'));
  assert.ok(filledDepHtml.includes('data:image/png;base64,iVBORw0KGgo='));

  // Backend test: saveClient with manual edit + privateNotes -> submitPublicAnamnese preserves privateNotes & edited name!
  const { post } = createAppsScriptSandbox();
  const savedClient = post({
    action: 'saveClient',
    token: 'valid-admin-token',
    client: {
      id: 'client-12991234567',
      name: 'Ana Paula Oliveira',
      initials: 'AO',
      phone: '(12) 99123-4567',
      privateNotes: 'Nota confidencial da Angélica',
      isBlacklisted: false,
      updatedManually: true
    }
  });
  assert.strictEqual(savedClient.saved, true);

  // Public anamnese rejects single-word name
  const badNameRes = post({
    action: 'submitPublicAnamnese',
    anamneseType: 'gel',
    clientName: 'Ana',
    clientPhone: '(12) 99123-4567',
    form: { ...createEmptyGelAnamnese(), termoAceito: true }
  });
  assert.strictEqual(badNameRes.status, 'error');
  assert.strictEqual(badNameRes.code, 'FULL_NAME_REQUIRED');

  // Public anamnese succeeds WITHOUT admin token and merges anamnese.gel without erasing privateNotes!
  const okGelRes = post({
    action: 'submitPublicAnamnese',
    anamneseType: 'gel',
    clientName: 'Ana Paula',
    clientPhone: '(12) 99123-4567',
    form: {
      ...createEmptyGelAnamnese({ name: 'Ana Paula', phone: '(12) 99123-4567' }),
      alergiaProdutosQuimicos: 'sim',
      alergiaDetalhes: 'Esmalte com tolueno',
      termoAceito: true,
      assinaturaDataUrl: 'data:image/png;base64,iVBORw0KGgo='
    }
  });
  assert.strictEqual(okGelRes.status, 'success');
  assert.strictEqual(okGelRes.saved, true);

  const clientsRes = post({ action: 'getClients', token: 'valid-admin-token' });
  const ana = clientsRes.clients.find(c => c.id === 'client-12991234567');
  assert.ok(ana);
  assert.strictEqual(ana.name, 'Ana Paula Oliveira', 'Manual admin edit on client name must be preserved');
  assert.strictEqual(ana.privateNotes, 'Nota confidencial da Angélica', 'Public anamnese must never erase privateNotes');
  assert.strictEqual(ana.anamnese?.gel?.alergiaDetalhes, 'Esmalte com tolueno');
  assert.strictEqual(ana.anamnese?.gel?.filledBy, 'client');
});

// =========================================================================
// ITEM 6: Mandatory First Name + Surname validation
// =========================================================================
test('Item 6: Exige nome e sobrenome completos no frontend e no Apps Script createBooking', () => {
  assert.strictEqual(hasFullNameWithSurname('Maria'), false);
  assert.strictEqual(hasFullNameWithSurname('Maria da'), false);
  assert.strictEqual(hasFullNameWithSurname('Maria S.'), false);
  assert.strictEqual(hasFullNameWithSurname('   '), false);
  assert.strictEqual(hasFullNameWithSurname('Maria Silva'), true);
  assert.strictEqual(hasFullNameWithSurname('Ana de Souza'), true);
  assert.strictEqual(hasFullNameWithSurname('Ana Sá'), true);
  assert.strictEqual(hasFullNameWithSurname('Maria de Jesus Abreu'), true);

  const { post } = createAppsScriptSandbox();
  const singleNameBooking = post({
    action: 'createBooking',
    appointmentId: 'apt-single-name-1',
    clientName: 'Juliana',
    clientPhone: '(12) 99888-7766',
    clientBirthDate: '1994-03-20',
    serviceId: 'alongamento-fibra',
    serviceTitle: 'Alongamento em Fibra',
    servicePrice: 'R$ 200,00',
    depositAmount: 80,
    paymentMode: 'sinal_40',
    date: '2026-12-15',
    time: '14:00',
    isE2ETest: true
  });
  assert.strictEqual(singleNameBooking.status, 'error');
  assert.strictEqual(singleNameBooking.code, 'FULL_NAME_REQUIRED');
});

// =========================================================================
// ITEM 7: Accurate Financial Accounting starting from 01/12/2026
// =========================================================================
test('Item 7: Contabilidade financeira começa em 01/12/2026 sem cancelar histórico anterior, exclui bloqueios/cancelados e soma valor real com descontos', () => {
  const services = [
    { id: 'manicure-pedicure-trad', title: 'Manicure e Pedicure Tradicional', price: 110, priceFormatted: 'R$ 110,00', duration: '90 min', category: 'tradicional', specs: [], description: '', note: '', imageUrl: '' },
    { id: 'alongamento-fibra', title: 'Alongamento em Fibra', price: 200, priceFormatted: 'R$ 200,00', duration: '120 min', category: 'alongamento', specs: [], description: '', note: '', imageUrl: '' }
  ];

  const appointments = [
    // November (pre-cutoff -> preserved in sheet, excluded from Dec/2026 accounting)
    {
      id: 'apt-nov-1', clientName: 'Cliente Novembro', clientPhone: '12990000001',
      serviceId: 'alongamento-fibra', serviceTitle: 'Alongamento em Fibra', servicePrice: 'R$ 200,00', serviceDuration: '120 min',
      date: '2026-11-28', time: '14:00', status: 'concluido', depositAmount: 80, depositStatus: 'liquidado'
    },
    // December confirmed package with discount (R$ 220 -> R$ 200)
    {
      id: 'apt-dec-monique', clientName: 'Monique Hellen', clientPhone: '12990000002',
      serviceId: 'manicure-pedicure-trad', additionalServiceIds: ['manicure-pedicure-trad'],
      serviceTitle: 'Manicure e Pedicure Tradicional + Manicure e Pedicure Tradicional',
      customTotalPrice: 200, discountAmount: 20, originalPrice: 220, servicePrice: 'R$ 200,00', serviceDuration: '180 min',
      date: '2026-12-11', time: '14:00', status: 'confirmado', depositAmount: 80, depositStatus: 'liquidado'
    },
    // December pending Pix (R$ 200 total, R$ 80 pending signal)
    {
      id: 'apt-dec-pending', clientName: 'Camila Costa', clientPhone: '12990000003',
      serviceId: 'alongamento-fibra', serviceTitle: 'Alongamento em Fibra', servicePrice: 'R$ 200,00', serviceDuration: '120 min',
      date: '2026-12-12', time: '10:00', status: 'pendente_pix', depositAmount: 80, depositStatus: 'pendente'
    },
    // December blocked row (must NEVER enter financial sum)
    {
      id: 'apt-block-dec', clientName: 'Dia Bloqueado', clientPhone: '',
      serviceTitle: 'Bloqueio: Folga', servicePrice: 'R$ 0,00', serviceDuration: 'Dia Inteiro',
      date: '2026-12-13', time: 'Dia Inteiro', status: 'bloqueado', depositAmount: 0, depositStatus: 'liquidado'
    },
    // December cancelled booking (must NEVER enter financial sum)
    {
      id: 'apt-dec-cancel', clientName: 'Joana Souza', clientPhone: '12990000004',
      serviceId: 'alongamento-fibra', serviceTitle: 'Alongamento em Fibra', servicePrice: 'R$ 200,00', serviceDuration: '120 min',
      date: '2026-12-14', time: '15:00', status: 'cancelado', depositAmount: 80, depositStatus: 'estornado'
    }
  ];

  const decSummary = computeFinancialSummary(appointments, services, [], DEFAULT_FINANCIAL_PERIOD, OFFICIAL_ACCOUNTING_START_DATE);
  assert.strictEqual(decSummary.excludedPreCutoffCount, 1);
  assert.strictEqual(decSummary.confirmedCount, 1);
  assert.strictEqual(decSummary.confirmedTotalRevenue, 200);
  assert.strictEqual(decSummary.receivedDepositsRevenue, 80);
  assert.strictEqual(decSummary.remainingConfirmedBalance, 120);
  assert.strictEqual(decSummary.totalDiscountsGiven, 20);
  assert.strictEqual(decSummary.pendingCount, 1);
  assert.strictEqual(decSummary.pendingTotalRevenue, 200);
  assert.strictEqual(decSummary.pendingDepositsRevenue, 80);
  assert.strictEqual(decSummary.averageTicket, 200);
  // Original November record was NEVER mutated or cancelled
  assert.strictEqual(appointments[0].status, 'concluido');

  // Hard cutoff: NOTHING prior to 01/12/2026 is EVER counted even with 'from-cutoff' or unknown period keys
  assert.strictEqual(isOnOrAfterAccountingCutoff('2026-11-30'), false);
  assert.strictEqual(isOnOrAfterAccountingCutoff('30/11/2026'), false);
  assert.strictEqual(isOnOrAfterAccountingCutoff('2026-12-01'), true);
  assert.strictEqual(isOnOrAfterAccountingCutoff('01/12/2026'), true);

  const fromCutoffSummary = computeFinancialSummary(appointments, services, [], 'from-cutoff', OFFICIAL_ACCOUNTING_START_DATE);
  assert.strictEqual(fromCutoffSummary.confirmedCount, 1);
  assert.strictEqual(fromCutoffSummary.confirmedTotalRevenue, 200);

  const forcedAllAttempt = computeFinancialSummary(appointments, services, [], 'all-history', OFFICIAL_ACCOUNTING_START_DATE);
  assert.strictEqual(forcedAllAttempt.confirmedCount, 1, 'Nothing prior to 01/12/2026 may ever be counted');
  assert.strictEqual(forcedAllAttempt.confirmedTotalRevenue, 200);

  const periods = buildAvailableFinancialPeriods(appointments, OFFICIAL_ACCOUNTING_START_DATE);
  assert.ok(periods.some(p => p.key === '2026-12'));
  assert.ok(periods.some(p => p.key === 'from-cutoff'));
  assert.strictEqual(periods.some(p => p.key === 'all-history'), false, 'all-history option must not exist');
});
