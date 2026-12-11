import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

import {
  OWNER_PROFESSIONAL_ID,
  DEFAULT_SECOND_PROFESSIONAL_ID,
  MAX_PROFESSIONALS,
  getDefaultProfessionals,
  normalizeProfessionalsList,
  canAddAnotherProfessional,
  createNewProfessionalProfile,
  doesProfessionalPerformService,
  getProfessionalsForService,
  getServicesForProfessional,
  filterAppointmentsByProfessional,
  resolveAppointmentProfessionalId,
  getEffectiveScheduleForProfessional,
  getProfessionalShortName,
  canAccessTabForRole,
  getDefaultTabForRole,
  sanitizeProfessionalsForPublic,
  verifyProfessionalPreviewPin
} from '../../src/services/professionalService.ts';
import {
  MIN_PUBLIC_BOOKING_LEAD_MINUTES,
  isSlotMeetingMinimumLeadTime
} from '../../src/services/agendaAvailabilityService.ts';
import { findRealClientOverlaps } from '../../src/services/recurrenceService.ts';
import {
  computeFinancialSummary,
  OFFICIAL_ACCOUNTING_START_DATE
} from '../../src/services/financialSummaryService.ts';
import {
  buildOfficialPreBookingWhatsAppMessage,
  buildOfficialWhatsAppUrl
} from '../../src/services/notificationTemplates.ts';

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

function createAppsScriptSandbox({ calendarEvents = [] } = {}) {
  const code = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const agendamentos = createMockSheet('Agendamentos', [
    [
      'Timestamp', 'Nome', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário', 'Valor Sinal', 'Status',
      'ID', 'Observações', 'Local do Atendimento', 'Endereço Domiciliar', 'IDs Serviços Adicionais',
      'Pedido Personalizado', 'ID Serviço Principal', 'Data de Nascimento', 'Forma de Pagamento',
      'Configuração de Recorrência', 'Google Calendar Event ID', 'Google Calendar Original Start',
      'Ajuste Financeiro / Pacote'
    ],
    // Legacy row with blank Column W (must always default to Angélica!)
    [
      '2026-12-02T10:00:00Z', 'Cliente Legado Silva', '(12) 99111-1111', '', 'Manicure e Pedicure Tradicional',
      '2026-12-10', '10:00', 44, 'confirmado', 'apt-legacy-angelica', '', 'salon', '', '[]', '',
      'manicure-pedicure-trad', '1990-05-05', 'pix', '', '', '', ''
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
  const scheduleSheet = createMockSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['APP_SETTING', 'PAYMENT_CONFIG', JSON.stringify({ pixKey: '12999990000', pixBeneficiary: 'Angelica do Carmo', depositAmount: 40 }), '2026-12-01']
  ]);
  const clientsSheet = createMockSheet('Perfis de Clientes', [
    ['ID', 'Telefone Normalizado', 'Perfil JSON', 'Atualizado em']
  ]);

  const sheetsMap = {
    'Agendamentos': agendamentos,
    'Servicos': servicos,
    'Depilação': depilacao,
    'Bloqueios e Disponibilidade': scheduleSheet,
    'Perfis de Clientes': clientsSheet
  };
  const allSheets = Object.values(sheetsMap);

  const scriptProps = {
    GOOGLE_CALENDAR_ID: 'angelica-official-calendar@group.calendar.google.com'
  };

  const createdCalendarEvents = [];
  const mockCalendar = {
    getEvents: (start, end) =>
      calendarEvents.filter(ev => ev.getStartTime() < end && ev.getEndTime() > start),
    createEvent: (title, start, end, opts) => {
      const ev = {
        id: `gcal-ev-${createdCalendarEvents.length + 1}`,
        title,
        start,
        end,
        opts,
        getId: () => `gcal-ev-${createdCalendarEvents.length + 1}`
      };
      createdCalendarEvents.push(ev);
      return ev;
    }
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
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, value) => Array.from(crypto.createHash('sha256').update(String(value), 'utf8').digest()),
      getUuid: () => 'mock-uuid-' + crypto.randomUUID(),
      formatDate: (date, _tz, fmt) => {
        const d = date instanceof Date ? date : new Date(date);
        // Convert UTC instant to America/Sao_Paulo (-03:00) for predictable test assertions
        const shifted = new Date(d.getTime() - 3 * 60 * 60 * 1000);
        const y = shifted.getUTCFullYear();
        const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
        const day = String(shifted.getUTCDate()).padStart(2, '0');
        const hh = String(shifted.getUTCHours()).padStart(2, '0');
        const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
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
    CalendarApp: {
      getCalendarById: id => (id === 'angelica-official-calendar@group.calendar.google.com' ? mockCalendar : null)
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
  // Keep REAL validateAgainstSavedSchedule & validateAgainstGoogleCalendar; only mock admin token auth
  vm.runInContext(`
    function validateAuthorization(token) {
      if (String(token || '') === 'valid-admin-token') return { valid: true };
      return { valid: false, error: 'Não autorizado.' };
    }
  `, sandbox);

  const post = body => {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(body) }, parameter: {} });
    return JSON.parse(out.getContent());
  };

  return { sandbox, post, agendamentos, scheduleSheet, createdCalendarEvents };
}

test('1. Limite máximo de 3 profissionais no total (incluindo Angélica), proteção da titular e criação da 3ª profissional', () => {
  assert.equal(MAX_PROFESSIONALS, 3);
  const defaults = getDefaultProfessionals();
  assert.equal(defaults.length, 2);
  assert.equal(defaults[0].id, OWNER_PROFESSIONAL_ID);
  assert.equal(defaults[0].isOwner, true);
  assert.equal(defaults[1].id, DEFAULT_SECOND_PROFESSIONAL_ID);
  assert.equal(canAddAnotherProfessional(defaults), true);

  // Add 3rd professional with profile photo
  const third = createNewProfessionalProfile(
    {
      name: 'Camila Souza',
      role: 'Manicure & Pedicure',
      photoUrl: 'https://drive.google.com/thumbnail?id=camila123&sz=w1000',
      allServices: false,
      serviceIds: ['manicure-pedicure-trad']
    },
    defaults
  );
  assert.equal(third.ok, true);
  assert.equal(third.profile.photoUrl, 'https://drive.google.com/thumbnail?id=camila123&sz=w1000');
  const threeProfs = [...defaults, third.profile];
  assert.equal(threeProfs.length, 3);
  assert.equal(canAddAnotherProfessional(threeProfs), false);

  // Attempt to add 4th professional must fail cleanly
  const fourth = createNewProfessionalProfile({ name: 'Quarta Profissional' }, threeProfs);
  assert.equal(fourth.ok, false);
  assert.match(fourth.error, /3 profissionais/i);

  // Normalizer always preserves Angélica and enforces max 3 cap
  const normalized = normalizeProfessionalsList([
    { id: 'angelina', name: 'Angelina' },
    { id: 'prof-camila', name: 'Camila' },
    { id: 'prof-extra', name: 'Quarta' }
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].id, OWNER_PROFESSIONAL_ID);
  assert.equal(normalized[0].isOwner, true);
  assert.equal(getProfessionalShortName(normalized[0]), 'Angélica');
});

test('2. Procedimentos por profissional: Angélica escolhe quais procedimentos Angelina e a 3ª profissional realizam', () => {
  const services = [
    { id: 'srv-fibra', title: 'Alongamento Fibra', active: true },
    { id: 'srv-manicure', title: 'Manicure e Pedicure', active: true },
    { id: 'srv-novo-angelina', title: 'Spa dos Pés VIP', active: true }
  ];
  const [angelica, angelinaBase] = getDefaultProfessionals();
  const angelina = {
    ...angelinaBase,
    allServices: false,
    serviceIds: ['srv-manicure', 'srv-novo-angelina']
  };
  const camilaRes = createNewProfessionalProfile(
    { name: 'Camila', allServices: false, serviceIds: ['srv-manicure'] },
    [angelica, angelina]
  );
  assert.equal(camilaRes.ok, true);
  const team = [angelica, angelina, camilaRes.profile];

  // Fibra: somente Angélica
  assert.equal(doesProfessionalPerformService(angelica, 'srv-fibra'), true);
  assert.equal(doesProfessionalPerformService(angelina, 'srv-fibra'), false);
  assert.deepEqual(getProfessionalsForService(team, 'srv-fibra').map(p => p.id), ['angelica']);

  // Manicure: todas as 3
  assert.deepEqual(
    getProfessionalsForService(team, 'srv-manicure').map(p => p.id),
    ['angelica', 'angelina', camilaRes.profile.id]
  );

  // Novo procedimento criado e marcado para Angelina: Angélica + Angelina
  assert.deepEqual(
    getProfessionalsForService(team, 'srv-novo-angelina').map(p => p.id),
    ['angelica', 'angelina']
  );
  assert.deepEqual(
    getServicesForProfessional(services, angelina).map(s => s.id),
    ['srv-manicure', 'srv-novo-angelina']
  );
});

test('3. Apps Script: calendários independentes — Angélica e Angelina atendem no mesmo horário sem conflito, Google Calendar da Angélica fica 100% exclusivo dela e legado sem Coluna W permanece na Angélica', () => {
  // Mock Google Calendar busy event on Angélica's official Google Calendar: 2026-12-16 14:00-16:00 BRT (17:00-19:00 UTC)
  const gcalBusyStart = new Date('2026-12-16T17:00:00.000Z');
  const gcalBusyEnd = new Date('2026-12-16T19:00:00.000Z');
  const { post, agendamentos } = createAppsScriptSandbox({
    calendarEvents: [
      {
        getTitle: () => 'Compromisso Pessoal Angélica',
        isAllDayEvent: () => false,
        getStartTime: () => gcalBusyStart,
        getEndTime: () => gcalBusyEnd
      }
    ]
  });

  // 3a. Configure Angelina to ONLY perform 'manicure-pedicure-trad' (not 'alongamento-fibra')
  const saveTeam = post({
    action: 'saveAppSetting',
    token: 'valid-admin-token',
    settingKey: 'PROFESSIONALS_CONFIG',
    value: [
      { id: 'angelica', name: 'Angélica do Carmo', isOwner: true, active: true, allServices: true },
      {
        id: 'angelina',
        name: 'Angelina',
        photoUrl: 'https://drive.google.com/thumbnail?id=angelina456&sz=w1000',
        active: true,
        allServices: false,
        serviceIds: ['manicure-pedicure-trad']
      },
      {
        id: 'prof-camila',
        name: 'Camila Souza',
        active: true,
        allServices: false,
        serviceIds: ['manicure-pedicure-trad']
      }
    ]
  });
  assert.equal(saveTeam.status, 'success');

  // Attempting to save 4 professionals must be rejected by server!
  const saveFour = post({
    action: 'saveAppSetting',
    token: 'valid-admin-token',
    settingKey: 'PROFESSIONALS_CONFIG',
    value: [
      { id: 'angelica', name: 'Angélica do Carmo', isOwner: true, active: true },
      { id: 'angelina', name: 'Angelina', active: true },
      { id: 'prof-3', name: 'Prof 3', active: true },
      { id: 'prof-4', name: 'Prof 4', active: true }
    ]
  });
  assert.equal(saveFour.status, 'error');
  assert.match(String(saveFour.message || saveFour.error || ''), /3/);

  // 3b. Public getPublicProfessionals returns all 3 professionals (including photoUrl)
  const pubProfs = post({ action: 'getPublicProfessionals' });
  assert.equal(pubProfs.status, 'success');
  assert.equal(pubProfs.professionals.length, 3);
  assert.equal(pubProfs.maxProfessionals, 3);
  assert.equal(
    pubProfs.professionals.find(p => p.id === 'angelina')?.photoUrl,
    'https://drive.google.com/thumbnail?id=angelina456&sz=w1000'
  );

  // 3c. Legacy row with blank Column W defaults to 'angelica'
  const fetched = post({ action: 'getAppointments', token: 'valid-admin-token', syncCalendar: false });
  assert.equal(fetched.status, 'success');
  const legacyApt = fetched.appointments.find(a => a.id === 'apt-legacy-angelica');
  assert.ok(legacyApt);
  assert.equal(legacyApt.professionalId, 'angelica');

  // 3d. Booking Angélica at 2026-12-15 14:00 succeeds
  const bookAngelica = post({
    action: 'createBooking',
    appointmentId: 'apt-ang-15',
    clientName: 'Maria Silva',
    clientPhone: '(12) 99222-2222',
    clientBirthDate: '1992-03-10',
    serviceId: 'alongamento-fibra',
    serviceTitle: 'Alongamento em Fibra',
    date: '2026-12-15',
    time: '14:00',
    paymentMode: 'sinal_40',
    depositAmount: 80,
    professionalId: 'angelica'
  });
  assert.equal(bookAngelica.status, 'success', JSON.stringify(bookAngelica));
  assert.equal(bookAngelica.persisted, true, JSON.stringify(bookAngelica));
  assert.equal(bookAngelica.professionalId, 'angelica');

  // 3e. Booking Angelina at the EXACT SAME date & time (2026-12-15 14:00) ALSO succeeds!
  const bookAngelina = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-15',
    clientName: 'Carla Oliveira',
    clientPhone: '(12) 99333-3333',
    clientBirthDate: '1994-06-15',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-15',
    time: '14:00',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelina'
  });
  assert.equal(bookAngelina.status, 'success');
  assert.equal(bookAngelina.persisted, true);
  assert.equal(bookAngelina.professionalId, 'angelina');

  // Verify Columns W & X were added cleanly in the Sheet without corrupting existing columns
  assert.equal(agendamentos.rows[0][22], 'Profissional ID');
  assert.equal(agendamentos.rows[0][23], 'Profissional Nome');

  // 3f. Booking a second client with Angelina at 2026-12-15 14:30 MUST fail with SLOT_UNAVAILABLE
  const conflictAngelina = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-15-clash',
    clientName: 'Fernanda Costa',
    clientPhone: '(12) 99444-4444',
    clientBirthDate: '1995-07-20',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-15',
    time: '14:30',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelina'
  });
  assert.equal(conflictAngelina.status, 'error');
  assert.equal(conflictAngelina.code, 'SLOT_UNAVAILABLE');

  // 3g. Booking Angelina on a procedure NOT assigned to her ('alongamento-fibra') is rejected
  const disallowedService = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-fibra',
    clientName: 'Beatriz Lima',
    clientPhone: '(12) 99555-5555',
    clientBirthDate: '1991-02-02',
    serviceId: 'alongamento-fibra',
    serviceTitle: 'Alongamento em Fibra',
    date: '2026-12-17',
    time: '10:00',
    paymentMode: 'sinal_40',
    depositAmount: 80,
    professionalId: 'angelina'
  });
  assert.equal(disallowedService.status, 'error');
  assert.equal(disallowedService.code, 'SERVICE_NOT_AVAILABLE_FOR_PROFESSIONAL');

  // 3h. Angélica's Google Calendar busy event on 2026-12-16 14:00-16:00 blocks ONLY Angélica, NOT Angelina!
  const blockedOnAngelica = post({
    action: 'createBooking',
    appointmentId: 'apt-ang-16-gcal',
    clientName: 'Julia Mendes',
    clientPhone: '(12) 99666-6666',
    clientBirthDate: '1990-01-01',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-16',
    time: '14:30',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelica'
  });
  assert.equal(blockedOnAngelica.status, 'error');
  assert.equal(blockedOnAngelica.code, 'SLOT_UNAVAILABLE');

  const freeOnAngelina = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-16-free',
    clientName: 'Julia Mendes',
    clientPhone: '(12) 99666-6666',
    clientBirthDate: '1990-01-01',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-16',
    time: '14:30',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelina'
  });
  assert.equal(freeOnAngelina.status, 'success');
  assert.equal(freeOnAngelina.persisted, true);

  // 3i. Blocking Angelina's calendar on 2026-12-18 does NOT block Angélica on 2026-12-18!
  const blockAngelina = post({
    action: 'saveScheduleBlock',
    token: 'valid-admin-token',
    block: {
      id: 'blk-angelina-18',
      date: '2026-12-18',
      allDay: true,
      reason: 'Folga da Angelina',
      active: true,
      professionalId: 'angelina'
    }
  });
  assert.equal(blockAngelina.status, 'success');

  const avail = post({ action: 'getPublicAvailability' });
  assert.equal(avail.status, 'success');
  assert.ok((avail.blockedDatesByProfessional?.angelina || []).includes('2026-12-18'));
  assert.equal((avail.blockedDates || []).includes('2026-12-18'), false);

  const bookAngelica18 = post({
    action: 'createBooking',
    appointmentId: 'apt-ang-18-ok',
    clientName: 'Helena Dias',
    clientPhone: '(12) 99777-7777',
    clientBirthDate: '1988-09-09',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-18',
    time: '10:00',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelica'
  });
  assert.equal(bookAngelica18.status, 'success');

  const bookAngelina18Blocked = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-18-blocked',
    clientName: 'Helena Dias',
    clientPhone: '(12) 99777-7777',
    clientBirthDate: '1988-09-09',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-18',
    time: '10:00',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelina'
  });
  assert.equal(bookAngelina18Blocked.status, 'error');
  assert.equal(bookAngelina18Blocked.code, 'SLOT_UNAVAILABLE');
});

test('4. Frontend services: sobreposição isolada por profissional, faturamento filtrado por profissional (>= 01/12/2026) e WhatsApp com nome da profissional', () => {
  const appointments = [
    {
      id: 'a1',
      clientName: 'Ana Paula',
      clientPhone: '12991111111',
      serviceTitle: 'Alongamento em Fibra',
      servicePrice: 'R$ 200,00',
      serviceDuration: '120 min',
      date: '2026-12-10',
      time: '14:00',
      status: 'confirmado',
      depositAmount: 80,
      depositStatus: 'liquidado',
      paymentMode: 'sinal_40'
      // legacy blank professionalId -> angelica
    },
    {
      id: 'a2',
      clientName: 'Bruna Alves',
      clientPhone: '12992222222',
      serviceTitle: 'Manicure e Pedicure',
      servicePrice: 'R$ 110,00',
      serviceDuration: '90 min',
      date: '2026-12-10',
      time: '14:00',
      status: 'confirmado',
      depositAmount: 44,
      depositStatus: 'liquidado',
      paymentMode: 'sinal_40',
      professionalId: 'angelina',
      professionalName: 'Angelina'
    },
    {
      id: 'a-old',
      clientName: 'Antes de Dezembro',
      clientPhone: '12993333333',
      serviceTitle: 'Manicure',
      servicePrice: 'R$ 90,00',
      serviceDuration: '60 min',
      date: '2026-11-28',
      time: '10:00',
      status: 'confirmado',
      depositAmount: 36,
      depositStatus: 'liquidado',
      paymentMode: 'sinal_40',
      professionalId: 'angelina'
    }
  ];

  // Legacy blank professionalId resolves to angelica
  assert.equal(resolveAppointmentProfessionalId(appointments[0]), 'angelica');
  assert.equal(filterAppointmentsByProfessional(appointments, 'angelica').length, 1);
  assert.equal(filterAppointmentsByProfessional(appointments, 'angelina').length, 2);

  // Overlap check scoped by professional: booking Camila at 14:00 does NOT clash with Angélica or Angelina
  const overlapsCamila = findRealClientOverlaps({
    dates: ['2026-12-10'],
    time: '14:00',
    durationMinutes: 60,
    appointments,
    professionalId: 'prof-camila'
  });
  assert.equal(overlapsCamila.length, 0);

  // Overlap check on Angelina's calendar at 14:30 DOES clash with Bruna Alves
  const overlapsAngelina = findRealClientOverlaps({
    dates: ['2026-12-10'],
    time: '14:30',
    durationMinutes: 60,
    appointments,
    professionalId: 'angelina'
  });
  assert.equal(overlapsAngelina.length, 1);
  assert.equal(overlapsAngelina[0].clientName, 'Bruna Alves');

  // Financial summary by professional respects strict 01/12/2026 cutoff
  const finAll = computeFinancialSummary(appointments, [], [], '2026-12', OFFICIAL_ACCOUNTING_START_DATE, 'all');
  assert.equal(finAll.confirmedTotalRevenue, 310);

  const finAngelica = computeFinancialSummary(appointments, [], [], '2026-12', OFFICIAL_ACCOUNTING_START_DATE, 'angelica');
  assert.equal(finAngelica.confirmedTotalRevenue, 200);

  const finAngelina = computeFinancialSummary(appointments, [], [], '2026-12', OFFICIAL_ACCOUNTING_START_DATE, 'angelina');
  assert.equal(finAngelina.confirmedTotalRevenue, 110);

  // WhatsApp message includes professional when provided
  const waMsg = buildOfficialPreBookingWhatsAppMessage({
    clientName: 'Carla Oliveira',
    serviceTitle: 'Manicure e Pedicure',
    servicePrice: 'R$ 110,00',
    professionalName: 'Angelina',
    date: '2026-12-15',
    time: '14:00',
    depositAmount: 44,
    remainingBalance: 66,
    paymentMode: 'sinal_40'
  });
  assert.ok(waMsg.includes('Profissional: Angelina'));
  assert.ok(buildOfficialWhatsAppUrl({
    clientName: 'Carla Oliveira',
    serviceTitle: 'Manicure e Pedicure',
    servicePrice: 'R$ 110,00',
    professionalName: 'Angelina',
    date: '2026-12-15',
    time: '14:00',
    depositAmount: 44,
    remainingBalance: 66,
    paymentMode: 'sinal_40'
  }).includes('Angelina'));

  // Individual schedule helper keeps owner schedule untouched for Angélica and returns Angelina's own schedule
  const ownerDays = [{ dayKey: 'seg', dayLabel: 'Segunda-feira', isOpen: false, openTime: '09:00', closeTime: '18:00' }];
  const profs = getDefaultProfessionals();
  const angSched = getEffectiveScheduleForProfessional('angelica', profs, ownerDays, []);
  assert.equal(angSched.daySchedules[0].isOpen, false);
  const angelinaSched = getEffectiveScheduleForProfessional('angelina', profs, ownerDays, []);
  assert.equal(angelinaSched.daySchedules.length, 7);
});

test('5. Wiring: UI multi-profissional conectada em App, CalendarTab, TeamTab, ServiceCatalog, BookingWizard e FinancialTab sem quebrar invariantes', () => {
  const appSource = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  const calendarSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  const teamSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'TeamTab.tsx'), 'utf8');
  const catalogSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ServiceCatalog.tsx'), 'utf8');
  const wizardSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'BookingWizard.tsx'), 'utf8');
  const financialSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'FinancialTab.tsx'), 'utf8');

  assert.ok(appSource.includes('useState<TimeSlotConfig[]>([])'), 'Invariante timeSlots vazio preservada');
  assert.ok(appSource.includes("adminTab === 'equipe-profissionais'"), 'Aba Equipe & Profissionais montada no App');
  assert.ok(appSource.includes('PROFESSIONALS_CONFIG'), 'App persiste PROFESSIONALS_CONFIG com fallback de preview');
  assert.ok(calendarSource.includes('isOwnerCalendar'), 'CalendarTab isola Google Agenda exclusivamente na Angélica');
  assert.ok(teamSource.includes('MAX_PROFESSIONALS'), 'TeamTab aplica limite de 3 profissionais no total');
  assert.ok(catalogSource.includes('Escolha a Profissional'), 'Vitrine pública exibe filtro de profissionais');
  assert.ok(wizardSource.includes('Escolha a Profissional'), 'BookingWizard permite escolher entre Angélica, Angelina e 3ª profissional');
  assert.equal(wizardSource.includes('setShowAdditionalServices(true)'), false, 'Menu de adicionais deve iniciar fechado para a cliente abrir se interessada');
  assert.ok(teamSource.includes('Foto da Profissional'), 'TeamTab permite adicionar/alterar foto das profissionais');
  assert.ok(wizardSource.includes('prof.photoUrl'), 'BookingWizard exibe foto da profissional quando cadastrada');
  assert.ok(catalogSource.includes('prof.photoUrl'), 'ServiceCatalog exibe foto da profissional quando cadastrada');
  assert.ok(financialSource.includes('Profissionais que realizam este procedimento'), 'FinancialTab permite marcar quais profissionais realizam ao criar/editar procedimento');
});

test('6. Antecedência mínima de 30 minutos para Angélica e agendamento direto (0 min) para Angelina', () => {
  assert.equal(MIN_PUBLIC_BOOKING_LEAD_MINUTES, 30);
  const now0845 = { dateIso: '2026-12-10', minutesOfDay: 8 * 60 + 45 };
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:00', now0845, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:14', now0845, 30), false);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:15', now0845, 30), true);
  assert.equal(isSlotMeetingMinimumLeadTime('2026-12-10', '09:00', now0845, 0), true);

  const wizardSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'BookingWizard.tsx'), 'utf8');
  assert.ok(wizardSource.includes('isSlotMeetingMinimumLeadTime'));
  assert.ok(wizardSource.includes('getPublicBookingLeadMinutesForProfessional'));
  assert.ok(wizardSource.includes('Antecedência mínima de'));

  const { post, sandbox } = createAppsScriptSandbox();
  sandbox.getStudioNowDateAndMinutes_ = () => ({ dateKey: '2026-12-11', minutesOfDay: 9 * 60 + 45 });
  sandbox.isBookingDateInFutureOrToday = () => true;

  // Angélica < 30 min -> BLOQUEADO
  const blockedAngelica15 = post({
    action: 'createBooking',
    appointmentId: 'apt-preview-lead-15-angelica',
    clientName: 'Luiza Fernandes',
    clientPhone: '(12) 99123-4567',
    clientBirthDate: '1995-05-10',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-11',
    time: '10:00',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelica'
  });
  assert.equal(blockedAngelica15.status, 'error');
  assert.equal(blockedAngelica15.code, 'MIN_LEAD_TIME_NOT_MET');

  // Angélica >= 30 min -> PERMITIDO
  const allowedAngelica30 = post({
    action: 'createBooking',
    appointmentId: 'apt-preview-lead-30-angelica',
    clientName: 'Luiza Fernandes',
    clientPhone: '(12) 99123-4567',
    clientBirthDate: '1995-05-10',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-11',
    time: '10:15',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelica'
  });
  assert.equal(allowedAngelica30.status, 'success', JSON.stringify(allowedAngelica30));
  assert.equal(allowedAngelica30.persisted, true);

  // Angelina direto (10:00 às 09:45 = +15 min) -> PERMITIDO DIRETO!
  const allowedAngelinaDirect = post({
    action: 'createBooking',
    appointmentId: 'apt-preview-lead-15-angelina',
    clientName: 'Luiza Fernandes',
    clientPhone: '(12) 99123-4567',
    clientBirthDate: '1995-05-10',
    serviceId: 'manicure-pedicure-trad',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-11',
    time: '10:00',
    paymentMode: 'sinal_40',
    depositAmount: 44,
    professionalId: 'angelina'
  });
  assert.equal(allowedAngelinaDirect.status, 'success', JSON.stringify(allowedAngelinaDirect));
  assert.equal(allowedAngelinaDirect.persisted, true);
});

test('7. Controle de Acesso por Perfil (Privacidade Financeira): Angelina e 3ª profissional NUNCA veem financeiro, Pix, clientes ou agenda da Angélica', () => {
  // 7a. Frontend policy matrix
  assert.equal(canAccessTabForRole('agenda-bloqueios', 'professional', false), true);
  assert.equal(canAccessTabForRole('meu-resumo', 'professional', false), false);
  assert.equal(canAccessTabForRole('meu-resumo', 'professional', true), true);
  assert.equal(canAccessTabForRole('visao-geral', 'professional', true), false);
  assert.equal(canAccessTabForRole('financeiro-servicos', 'professional', true), false);
  assert.equal(canAccessTabForRole('confirmacao-sinais-pix', 'professional', true), false);
  assert.equal(canAccessTabForRole('gestao-clientes', 'professional', true), false);
  assert.equal(canAccessTabForRole('equipe-profissionais', 'professional', true), false);
  assert.equal(canAccessTabForRole('configuracoes', 'professional', true), false);
  assert.equal(getDefaultTabForRole('professional'), 'agenda-bloqueios');
  assert.equal(getDefaultTabForRole('owner'), 'visao-geral');

  // Owner has full access to all administrative tabs
  for (const ownerTab of ['visao-geral', 'agenda-bloqueios', 'equipe-profissionais', 'confirmacao-sinais-pix', 'gestao-clientes', 'financeiro-servicos', 'configuracoes']) {
    assert.equal(canAccessTabForRole(ownerTab, 'owner'), true, `Titular deve acessar ${ownerTab}`);
  }

  // Sanitization strips PIN before public exposure
  const teamWithPin = normalizeProfessionalsList([
    { id: 'angelica', name: 'Angélica do Carmo', isOwner: true, active: true, allServices: true },
    { id: 'angelina', name: 'Angelina', active: true, allServices: true, accessPin: 'segredo-angelina', canViewOwnSummary: false }
  ]);
  const publicTeam = sanitizeProfessionalsForPublic(teamWithPin);
  assert.equal(publicTeam.find(p => p.id === 'angelina')?.accessPin, undefined);
  assert.equal(publicTeam.find(p => p.id === 'angelina')?.hasAccessPin, undefined);
  assert.equal(verifyProfessionalPreviewPin(teamWithPin, 'angelina', 'segredo-angelina').valid, true);
  assert.equal(verifyProfessionalPreviewPin(teamWithPin, 'angelina', 'errado').valid, false);
  assert.equal(verifyProfessionalPreviewPin(teamWithPin, 'angelica', 'segredo-angelina').valid, false);

  // 7b. UI wiring assertions
  const sidebarSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'AdminSidebar.tsx'), 'utf8');
  const teamTabSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'TeamTab.tsx'), 'utf8');
  const calendarTabSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  const appSource = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.ok(sidebarSource.includes('canAccessTabForRole'));
  assert.ok(sidebarSource.includes('Acesso Profissional Restrito'));
  assert.ok(teamTabSource.includes('Acesso Individual &amp; Privacidade Financeira'));
  assert.ok(teamTabSource.includes('Ver painel como'));
  assert.ok(calendarTabSource.includes('restrictedToProfessionalId'));
  assert.ok(calendarTabSource.includes('hideFinancialAmounts'));
  assert.ok(appSource.includes('ProfessionalSummaryTab'));
  assert.ok(appSource.includes('isProfessionalRestricted'));

  // 7c. Full Apps Script VM end-to-end RBAC test (REAL createAdminSession + validateAuthorization)
  const code = fs.readFileSync(CODE_GS_PATH, 'utf8');
  const agendamentos = createMockSheet('Agendamentos', [
    [
      'Carimbo de Data/Hora', 'Cliente', 'Telefone', 'E-mail', 'Serviço', 'Data', 'Horário',
      'Sinal (R$)', 'Status', 'ID Agendamento', 'Observações', 'Local', 'Endereço',
      'Adicionais', 'Pedido', 'ID Serviço', 'Nascimento', 'Pagamento', 'Recorrência',
      'Calendar Event ID', 'Valor Tabela', 'Desconto', 'Profissional ID', 'Profissional Nome'
    ],
    [
      '2026-12-02T10:00:00Z', 'Cliente Exclusiva Angélica', '(12) 99111-1111', '', 'Alongamento em Fibra',
      '2026-12-18', '14:00', 80, 'confirmado', 'apt-owner-secret-1', '', 'salon', '', '[]', '', 'alongamento-fibra',
      '1990-01-01', 'pix', '', '', 200, 0, 'angelica', 'Angélica do Carmo'
    ],
    [
      '2026-12-02T11:00:00Z', 'Cliente da Angelina', '(12) 99222-2222', '', 'Manicure e Pedicure Tradicional',
      '2026-12-18', '15:00', 44, 'confirmado', 'apt-angelina-own-1', '', 'salon', '', '[]', '', 'manicure-pedicure-trad',
      '1992-05-05', 'pix', '', '', 110, 0, 'angelina', 'Angelina'
    ]
  ]);
  const servicos = createMockSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'Descrição', 'Obs', 'Imagem', 'Specs', 'Ativo', 'Atualizado Em'],
    ['alongamento-fibra', 'Alongamento em Fibra', 'alongamento', 200, 'R$ 200,00', '2h', '', '', '', '', '[]', true, '2026-12-01T00:00:00Z'],
    ['manicure-pedicure-trad', 'Manicure e Pedicure Tradicional', 'tradicional', 110, 'R$ 110,00', '90 min', '', '', '', '', '[]', true, '2026-12-01T00:00:00Z']
  ]);
  const bloqueios = createMockSheet('Bloqueios e Disponibilidade', [
    ['Tipo', 'ID', 'Dados JSON', 'Atualizado em'],
    ['APP_SETTING', 'PAYMENT_CONFIG', JSON.stringify({ pixKey: '12974062241', pixBeneficiary: 'Angélica', depositAmount: 40 }), '2026-12-01']
  ]);
  const clientes = createMockSheet('Clientes', [
    ['ID', 'Nome', 'Telefone'],
    ['cli-1', 'Cliente VIP Angélica', '(12) 99111-1111']
  ]);
  const sheetsMap = {
    Agendamentos: agendamentos,
    Servicos: servicos,
    'Bloqueios e Disponibilidade': bloqueios,
    Clientes: clientes
  };
  const propsStore = {
    ADMIN_PASSWORD: 'owner-master-password',
    APPS_SCRIPT_TOKEN: 'legacy-master-token'
  };
  const cacheStore = new Map();
  const rbacSandbox = {
    console,
    Date,
    Math,
    JSON,
    Intl,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    Set,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, value) => Array.from(crypto.createHash('sha256').update(String(value), 'utf8').digest()),
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, _tz, fmt) => {
        const d = date instanceof Date ? date : new Date(date);
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        if (fmt === 'dd/MM/yyyy') return `${day}/${m}/${y}`;
        if (fmt === 'HH:mm') return '10:00';
        return `${y}-${m}-${day}`;
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: str => ({ _text: str, setMimeType() { return this; }, getContent() { return this._text; } })
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: k => { delete propsStore[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => cacheStore.get(k) ?? null,
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: k => { cacheStore.delete(k); }
      })
    },
    CalendarApp: { getDefaultCalendar: () => ({ getEvents: () => [] }), getCalendarById: () => ({ getEvents: () => [] }) },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: n => sheetsMap[n] || null,
        getSheets: () => Object.values(sheetsMap),
        insertSheet: n => { sheetsMap[n] = createMockSheet(n); return sheetsMap[n]; }
      }),
      flush: () => {}
    },
    MailApp: { sendEmail: () => {} }
  };
  vm.createContext(rbacSandbox);
  vm.runInContext(code, rbacSandbox);
  const rbacPost = payload => JSON.parse(rbacSandbox.doPost({ postData: { contents: JSON.stringify(payload) }, parameter: {} }).getContent());

  // Owner logs in and sets Angelina's PIN (hashed on server!)
  const ownerLogin = rbacPost({ action: 'createAdminSession', password: 'owner-master-password' });
  assert.equal(ownerLogin.status, 'success');
  assert.equal(ownerLogin.role, 'owner');
  const ownerToken = ownerLogin.token;

  const savedConfig = rbacPost({
    action: 'saveAppSetting',
    token: ownerToken,
    settingKey: 'PROFESSIONALS_CONFIG',
    value: [
      { id: 'angelica', name: 'Angélica do Carmo', isOwner: true, active: true, allServices: true },
      { id: 'angelina', name: 'Angelina', active: true, allServices: true, accessPin: 'angelina-pin-2026', canViewOwnSummary: false }
    ]
  });
  assert.equal(savedConfig.status, 'success');

  // Public endpoint MUST NOT expose accessPin or accessPinHash
  const publicProfs = rbacPost({ action: 'getPublicProfessionals' });
  const pubAngelina = publicProfs.professionals.find(p => p.id === 'angelina');
  assert.equal(pubAngelina.accessPin, undefined);
  assert.equal(pubAngelina.accessPinHash, undefined);

  // Owner getAppSettings returns hasAccessPin=true and strips hash
  const ownerSettings = rbacPost({ action: 'getAppSettings', token: ownerToken });
  const settingsAngelina = ownerSettings.settings.PROFESSIONALS_CONFIG.find(p => p.id === 'angelina');
  assert.equal(settingsAngelina.hasAccessPin, true);
  assert.equal(settingsAngelina.accessPin, undefined);
  assert.equal(settingsAngelina.accessPinHash, undefined);

  // Angelina logs in with wrong PIN -> rejected; right PIN -> professional session!
  const wrongLogin = rbacPost({ action: 'createAdminSession', password: 'wrong', professionalId: 'angelina' });
  assert.equal(wrongLogin.status, 'error');

  const angelinaLogin = rbacPost({ action: 'createAdminSession', password: 'angelina-pin-2026', professionalId: 'angelina' });
  assert.equal(angelinaLogin.status, 'success', JSON.stringify(angelinaLogin));
  assert.equal(angelinaLogin.role, 'professional');
  assert.equal(angelinaLogin.professionalId, 'angelina');
  assert.equal(angelinaLogin.canViewOwnSummary, false);
  const angelinaToken = angelinaLogin.token;

  // Angelina's getAppointments returns ONLY Angelina's rows — ZERO Angélica rows!
  const angelinaApts = rbacPost({ action: 'getAppointments', token: angelinaToken });
  assert.equal(angelinaApts.status, 'success');
  assert.equal(angelinaApts.appointments.length, 1);
  assert.equal(angelinaApts.appointments[0].id, 'apt-angelina-own-1');
  assert.equal(angelinaApts.appointments.some(a => a.id === 'apt-owner-secret-1'), false);

  // Owner's getAppointments still sees BOTH rows!
  const ownerApts = rbacPost({ action: 'getAppointments', token: ownerToken });
  assert.equal(ownerApts.appointments.length, 2);

  // Angelina is BLOCKED from all owner-only financial / config / clients / catalog actions!
  for (const forbiddenAction of [
    { action: 'getAppSettings' },
    { action: 'saveAppSetting', settingKey: 'PAYMENT_CONFIG', value: {} },
    { action: 'getClients' },
    { action: 'saveService', service: { id: 'x', title: 'X', price: 10 } },
    { action: 'deleteService', serviceId: 'alongamento-fibra' },
    { action: 'saveWeeklySchedule', weeklySchedule: {} },
    { action: 'syncCalendarNow' }
  ]) {
    const res = rbacPost({ ...forbiddenAction, token: angelinaToken });
    assert.equal(res.status, 'error', `${forbiddenAction.action} deveria ser bloqueada`);
    assert.equal(res.code, 'FORBIDDEN_FOR_PROFESSIONAL', `${forbiddenAction.action} deve retornar FORBIDDEN_FOR_PROFESSIONAL`);
  }

  // Angelina CANNOT edit or delete Angélica's appointment!
  const editOwnerApt = rbacPost({
    action: 'updateAppointment',
    token: angelinaToken,
    appointmentId: 'apt-owner-secret-1',
    status: 'cancelado'
  });
  assert.equal(editOwnerApt.status, 'error');
  assert.equal(editOwnerApt.code, 'FORBIDDEN_FOR_PROFESSIONAL');

  const deleteOwnerApt = rbacPost({
    action: 'deleteAppointment',
    token: angelinaToken,
    appointmentId: 'apt-owner-secret-1'
  });
  assert.equal(deleteOwnerApt.status, 'error');
  assert.equal(deleteOwnerApt.code, 'FORBIDDEN_FOR_PROFESSIONAL');

  // Angelina CANNOT create an admin booking or block on Angélica's calendar!
  const blockOwnerCal = rbacPost({
    action: 'saveScheduleBlock',
    token: angelinaToken,
    block: { date: '2026-12-20', allDay: true, reason: 'Teste', professionalId: 'angelica' }
  });
  assert.equal(blockOwnerCal.status, 'error');
  assert.equal(blockOwnerCal.code, 'FORBIDDEN_FOR_PROFESSIONAL');

  // Angelina CAN block her OWN calendar and update her OWN appointment!
  const blockOwnCal = rbacPost({
    action: 'saveScheduleBlock',
    token: angelinaToken,
    block: { id: 'blk-angelina-1', date: '2026-12-20', allDay: true, reason: 'Folga Angelina', professionalId: 'angelina' }
  });
  assert.equal(blockOwnCal.status, 'success', JSON.stringify(blockOwnCal));

  const editOwnApt = rbacPost({
    action: 'updateAppointment',
    token: angelinaToken,
    appointmentId: 'apt-angelina-own-1',
    status: 'concluido'
  });
  assert.equal(editOwnApt.status, 'success', JSON.stringify(editOwnApt));
});
