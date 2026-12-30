import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

import {
  OWNER_PROFESSIONAL_ID,
  createDefaultDaySchedulesForProfessional,
  createNewProfessionalProfile,
  getDefaultProfessionals,
  getEffectiveScheduleForProfessional,
  hasProfessionalAnyConfiguredAvailability,
  normalizeProfessionalsList,
  removeProfessionalDateOverride,
  upsertProfessionalDateOverride
} from '../../src/services/professionalService.ts';
import {
  doesIntervalFitOperatingHours,
  getUpcomingOpenDateOverrides,
  resolveOperatingHoursForDate
} from '../../src/services/scheduleOverrideService.ts';
import { mergeAndExpandAppointments } from '../../src/services/clientReconciliationService.ts';
import { expandRecurringAppointments } from '../../src/services/recurrenceService.ts';
import { groupAppointmentsIntoCombos } from '../../src/services/appointmentComboService.ts';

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
    ]
  ]);
  const servicos = createMockSheet('Servicos', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'BadgeType', 'Specs', 'Descrição', 'Nota', 'Ativo', 'Atualizado em'],
    ['manicure-tradicional', 'Manicure Tradicional (Mão)', 'manicure', 40, 'R$ 40,00', '45', '', '', '', '', '', true, '2026-12-01T00:00:00Z'],
    ['alongamento-fibra', 'Alongamento em Fibra', 'alongamento', 200, 'R$ 200,00', '120 min', '', '', '', '', '', true, '2026-12-01T00:00:00Z']
  ]);
  const depilacao = createMockSheet('Depilação', [
    ['ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração', 'Badge', 'BadgeType', 'Specs', 'Descrição', 'Nota', 'Ativo', 'Atualizado em'],
    ['depilacao-axilas', 'Axilas', 'depilacao', 20, 'R$ 20,00', '15min', '', '', '', '', '', true, '2026-12-01T00:00:00Z']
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

  const mockCalendar = {
    getEvents: (start, end) =>
      calendarEvents.filter(ev => ev.getStartTime() < end && ev.getEndTime() > start),
    createEvent: () => ({ getId: () => 'gcal-ev-1' })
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
        get: () => null,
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

  return { sandbox, post };
}

test('1. Profissional com todos os dias fixos fechados detecta falta de horários e aceita datas liberadas manualmente sem alterar Angélica', () => {
  const closedWeek = createDefaultDaySchedulesForProfessional().map(d => ({
    ...d,
    isOpen: false,
    intervals: []
  }));
  const [owner] = getDefaultProfessionals();
  const cibele = {
    id: 'prof-cibele-feria',
    name: 'Cibele Faria',
    shortName: 'Cibele',
    role: 'Profissional do Espaço',
    bio: '',
    avatarColor: '#B76E79',
    isOwner: false,
    active: true,
    allServices: false,
    serviceIds: ['depilacao-axilas', 'manicure-tradicional'],
    daySchedules: closedWeek,
    dateOverrides: []
  };

  // Exact live issue: all 7 weekdays closed + 0 overrides => no public availability
  assert.equal(hasProfessionalAnyConfiguredAvailability(cibele, '2026-12-28'), false);
  assert.equal(hasProfessionalAnyConfiguredAvailability(owner, '2026-12-28'), true);

  // Upsert manual reduced shift on 2027-01-05 (14:00-16:30)
  const updatedTeam = upsertProfessionalDateOverride(
    [owner, cibele],
    'prof-cibele-feria',
    {
      date: '2027-01-05',
      isOpen: true,
      intervals: [{ openTime: '14:00', closeTime: '16:30' }],
      label: 'Plantão reduzido Cibele'
    }
  );
  const updatedOwner = updatedTeam.find(p => p.id === OWNER_PROFESSIONAL_ID);
  const updatedCibele = updatedTeam.find(p => p.id === 'prof-cibele-feria');

  assert.equal(updatedOwner?.dateOverrides, undefined, 'Perfil da Angélica nunca é alterado');
  assert.equal(hasProfessionalAnyConfiguredAvailability(updatedCibele, '2026-12-28'), true);
  assert.equal(getUpcomingOpenDateOverrides(updatedCibele?.dateOverrides, '2026-12-28').length, 1);

  // Trying to upsert on 'angelica' via helper is a no-op
  const ownerAttempt = upsertProfessionalDateOverride(updatedTeam, 'angelica', {
    date: '2027-01-05',
    isOpen: false,
    intervals: []
  });
  assert.deepEqual(ownerAttempt, updatedTeam);

  // Effective schedule resolves closed on normal weekdays and open on 2027-01-05
  const eff = getEffectiveScheduleForProfessional('prof-cibele-feria', updatedTeam, [], []);
  const closedDay = resolveOperatingHoursForDate('2027-01-06', eff.daySchedules, eff.dateOverrides);
  assert.equal(closedDay.isOpen, false);
  assert.equal(closedDay.intervals.length, 0);

  const manualDay = resolveOperatingHoursForDate('2027-01-05', eff.daySchedules, eff.dateOverrides);
  assert.equal(manualDay.isOpen, true);
  assert.equal(manualDay.source, 'override');
  assert.deepEqual(manualDay.intervals, [{ openTime: '14:00', closeTime: '16:30' }]);
  assert.equal(doesIntervalFitOperatingHours(14 * 60, 14 * 60 + 45, manualDay.intervals), true);
  assert.equal(doesIntervalFitOperatingHours(16 * 60, 16 * 60 + 45, manualDay.intervals), false);

  // Removing manual override restores closed state
  const afterRemove = removeProfessionalDateOverride(updatedTeam, 'prof-cibele-feria', '2027-01-05');
  assert.equal(
    hasProfessionalAnyConfiguredAvailability(afterRemove.find(p => p.id === 'prof-cibele-feria'), '2026-12-28'),
    false
  );

  // createNewProfessionalProfile preserves dateOverrides when provided
  const created = createNewProfessionalProfile(
    {
      name: 'Maria Clara',
      allServices: false,
      serviceIds: ['depilacao-axilas'],
      daySchedules: closedWeek,
      dateOverrides: [{ date: '2027-01-10', isOpen: true, intervals: [{ openTime: '09:00', closeTime: '12:00' }] }]
    },
    [owner]
  );
  assert.equal(created.ok, true);
  assert.equal(created.profile.dateOverrides?.length, 1);
  assert.equal(normalizeProfessionalsList([owner, created.profile])[1].dateOverrides?.length, 1);
});

test('2. Apps Script: Cibele com 7 dias fixos fechados + data manual liberada aceita reserva no turno reduzido e ignora Google Agenda da Angélica', () => {
  // Mock Google Calendar busy event on Angélica's official calendar on 2027-01-05 14:00-16:00 BRT (17:00-19:00 UTC)
  const gcalBusyStart = new Date('2027-01-05T17:00:00.000Z');
  const gcalBusyEnd = new Date('2027-01-05T19:00:00.000Z');
  const { post, sandbox } = createAppsScriptSandbox({
    calendarEvents: [
      {
        getTitle: () => 'Compromisso Angélica',
        isAllDayEvent: () => false,
        getStartTime: () => gcalBusyStart,
        getEndTime: () => gcalBusyEnd
      }
    ]
  });
  sandbox.getStudioNowDateAndMinutes_ = () => ({ dateKey: '2026-12-28', minutesOfDay: 10 * 60 });
  sandbox.isBookingDateInFutureOrToday = () => true;

  const closedWeek = createDefaultDaySchedulesForProfessional().map(d => ({
    ...d,
    isOpen: false,
    intervals: []
  }));

  // Persist Cibele with all 7 weekdays closed and ONLY 2027-01-05 14:00-16:30 open manually
  const saveRes = post({
    action: 'saveAppSetting',
    token: 'valid-admin-token',
    settingKey: 'PROFESSIONALS_CONFIG',
    value: [
      { id: 'angelica', name: 'Angélica do Carmo', isOwner: true, active: true, allServices: true },
      {
        id: 'prof-cibele-feria',
        name: 'Cibele Faria',
        shortName: 'Cibele',
        active: true,
        allServices: false,
        serviceIds: ['depilacao-axilas', 'manicure-tradicional'],
        daySchedules: closedWeek,
        dateOverrides: [
          {
            date: '2027-01-05',
            isOpen: true,
            intervals: [{ openTime: '14:00', closeTime: '16:30' }],
            label: 'Horário reduzido Cibele'
          }
        ]
      }
    ]
  });
  assert.equal(saveRes.status, 'success');

  // Public availability returns Cibele's dateOverrides cleanly
  const pub = post({ action: 'getPublicAvailability' });
  assert.equal(pub.status, 'success');
  const pubCibele = pub.professionals.find(p => p.id === 'prof-cibele-feria');
  assert.ok(pubCibele);
  assert.equal(pubCibele.dateOverrides.length, 1);
  assert.equal(pubCibele.dateOverrides[0].date, '2027-01-05');

  // Booking inside Cibele's manual reduced window (2027-01-05 14:30, 45 min) SUCCEEDS even though Angélica is busy in Google Calendar!
  const okBooking = post({
    action: 'createBooking',
    appointmentId: 'apt-cibele-manual-ok',
    clientName: 'Juliana Mendes',
    clientPhone: '(12) 99888-1111',
    clientBirthDate: '1993-04-12',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional (Mão)',
    date: '2027-01-05',
    time: '14:30',
    paymentMode: 'sinal_40',
    depositAmount: 16,
    professionalId: 'prof-cibele-feria'
  });
  assert.equal(okBooking.status, 'success', JSON.stringify(okBooking));
  assert.equal(okBooking.persisted, true);
  assert.equal(okBooking.professionalId, 'prof-cibele-feria');

  // Booking outside Cibele's manual reduced window (16:00 + 45 min = 16:45 > 16:30) MUST fail
  const outsideWindow = post({
    action: 'createBooking',
    appointmentId: 'apt-cibele-outside-window',
    clientName: 'Patrícia Rocha',
    clientPhone: '(12) 99888-2222',
    clientBirthDate: '1991-08-20',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional (Mão)',
    date: '2027-01-05',
    time: '16:00',
    paymentMode: 'sinal_40',
    depositAmount: 16,
    professionalId: 'prof-cibele-feria'
  });
  assert.equal(outsideWindow.status, 'error');
  assert.equal(outsideWindow.code, 'SLOT_UNAVAILABLE');

  // Booking on a non-released weekday (2027-01-06) MUST fail
  const closedWeekday = post({
    action: 'createBooking',
    appointmentId: 'apt-cibele-closed-day',
    clientName: 'Patrícia Rocha',
    clientPhone: '(12) 99888-2222',
    clientBirthDate: '1991-08-20',
    serviceId: 'depilacao-axilas',
    serviceTitle: 'Axilas',
    date: '2027-01-06',
    time: '14:30',
    paymentMode: 'sinal_40',
    depositAmount: 8,
    professionalId: 'prof-cibele-feria'
  });
  assert.equal(closedWeekday.status, 'error');
  assert.equal(closedWeekday.code, 'SLOT_UNAVAILABLE');
});

test('3. Wiring: TeamTab, CalendarTab, App e BookingWizard possuem controle manual por data e validações de agendamento', () => {
  const teamSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'TeamTab.tsx'), 'utf8');
  const calendarSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  const wizardSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'BookingWizard.tsx'), 'utf8');
  const appSource = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');

  assert.ok(teamSource.includes('Datas Específicas / Controle Manual'), 'TeamTab oferece datas específicas manuais por profissional');
  assert.ok(teamSource.includes('validateDateOverrideDraft'), 'TeamTab valida turnos de datas específicas');
  assert.ok(teamSource.includes('+ Adicionar 2º turno'), 'TeamTab suporta múltiplos turnos semanais');
  assert.ok(teamSource.includes('Nenhum horário liberado para clientes'), 'TeamTab avisa quando profissional está ativa com 0 horários abertos');

  assert.ok(appSource.includes('onSaveProfessionals={isProfessionalRestricted ? undefined : handleSaveProfessionals}'), 'App conecta edição manual de datas no CalendarTab somente para a titular');
  assert.ok(calendarSource.includes('upsertProfessionalDateOverride'), 'CalendarTab salva datas liberadas manualmente diretamente na profissional');
  assert.ok(calendarSource.includes('Liberar horários nesta data'), 'CalendarTab exibe botão direto para liberar horários em datas específicas');
  assert.ok(calendarSource.includes('nonOwnerMissingPublicHours'), 'CalendarTab alerta quando profissional não-titular está sem horários liberados');

  assert.ok(
    wizardSource.includes('selectedProfessional.id === OWNER_PROFESSIONAL_ID && configuredActiveSlots.length > 0'),
    'BookingWizard não aplica grade fixa da Angélica em outras profissionais'
  );
  assert.ok(wizardSource.includes('disabled={!isDurationValid || !isSelectedDateBookable}'), 'Etapa 3 impede avançar com data indisponível');
  assert.ok(wizardSource.includes('Próximas datas disponíveis com'), 'Etapa 3 mostra atalhos das próximas datas liberadas da profissional');
  assert.ok(wizardSource.includes('Sem horários liberados online com'), 'Etapa 3 orienta a cliente quando profissional está sem horários liberados');
  assert.equal(
    wizardSource.includes('onClick={() => { setSelectedTime(\'\'); setBookingStep(2); }}'),
    false,
    'Botão Ver outras datas na etapa 4 não deve voltar para a etapa 2 (dados)'
  );
  assert.ok(calendarSource.includes("activeView !== 'mes'"), 'CalendarTab renderiza agendamentos também nas visões Dia e Semana');
  assert.ok(appSource.includes('setSelectedCalendarProfessionalId(savedProfId)'), 'App foca na profissional recém-agendada após salvamento manual');
});

test('4. Regressão ao vivo (30/12 e 31/12): mergeAndExpandAppointments, expandRecurringAppointments e groupAppointmentsIntoCombos nunca apagam nem misturam agendamentos da Cibele com Angélica mesmo com mesmo telefone/horário', () => {
  const liveRows = [
    {
      id: 'apt-1798550891037',
      clientName: 'priscila ferraz',
      clientPhone: '11982011728',
      serviceTitle: 'Manicure Tradicional (Mão)',
      serviceDuration: '45 min',
      date: '2026-12-31',
      time: '14:15',
      status: 'confirmado',
      depositAmount: 16,
      professionalId: 'angelica',
      professionalName: 'Angélica do Carmo'
    },
    {
      id: 'apt-1798551473169',
      clientName: 'Fátima Corrêa',
      clientPhone: '11982011728',
      serviceTitle: 'Manicure Tradicional (Mão)',
      serviceDuration: '45 min',
      date: '2026-12-31',
      time: '14:00',
      status: 'confirmado',
      depositAmount: 16,
      professionalId: 'angelica',
      professionalName: 'Angélica do Carmo'
    },
    {
      id: 'apt-1798571015750',
      clientName: 'priscila ferraz',
      clientPhone: '11982011728',
      serviceTitle: 'Manicure Tradicional (Mão)',
      serviceDuration: '45 min',
      date: '2026-12-31',
      time: '14:00',
      status: 'confirmado',
      depositAmount: 16,
      professionalId: 'prof-cibele-feria',
      professionalName: 'Cibele Faria'
    },
    {
      id: 'apt-1798588817352',
      clientName: 'Daniela Gomes',
      clientPhone: '11982161018',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      serviceDuration: '70 min',
      date: '2026-12-30',
      time: '09:00',
      status: 'pendente_pix',
      depositAmount: 28,
      professionalId: 'prof-cibele-feria',
      professionalName: 'Cibele Faria'
    },
    {
      id: 'apt-1798588941982',
      clientName: 'Roberta Devides',
      clientPhone: '11982161018',
      serviceTitle: 'Pedicure Tradicional (Pé)',
      serviceDuration: '45 min',
      date: '2026-12-30',
      time: '09:00',
      status: 'confirmado',
      depositAmount: 16,
      professionalId: 'angelica',
      professionalName: 'Angélica do Carmo'
    },
    {
      id: 'apt-1798589697939',
      clientName: 'Daniela Gomes',
      clientPhone: '11982161018',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      serviceDuration: '70 min',
      date: '2026-12-30',
      time: '09:00',
      status: 'confirmado',
      depositAmount: 28,
      professionalId: 'prof-cibele-feria',
      professionalName: 'Cibele Faria'
    }
  ];

  const merged = mergeAndExpandAppointments(liveRows);
  // 5 distinct real bookings:
  // - 30/12 09:00 Roberta Devides (angelica)
  // - 30/12 09:00 Daniela Gomes (prof-cibele-feria, confirmado preferred over duplicate pendente_pix)
  // - 31/12 14:00 Fátima Corrêa (angelica)
  // - 31/12 14:00 priscila ferraz (prof-cibele-feria)
  // - 31/12 14:15 priscila ferraz (angelica)
  assert.equal(merged.length, 5, JSON.stringify(merged.map(a => `${a.date} ${a.time} ${a.professionalId} ${a.clientName} ${a.status}`)));

  const danielaCibele = merged.find(a => a.professionalId === 'prof-cibele-feria' && a.date === '2026-12-30');
  assert.ok(danielaCibele, 'Daniela Gomes (Cibele 30/12 09:00) deve aparecer na agenda da Cibele');
  assert.equal(danielaCibele.status, 'confirmado', 'Deve preferir o agendamento confirmado sobre a duplicata pendente_pix');
  assert.equal(danielaCibele.id, 'apt-1798589697939');

  const robertaAngelica = merged.find(a => a.professionalId === 'angelica' && a.date === '2026-12-30');
  assert.ok(robertaAngelica, 'Roberta Devides (Angélica 30/12 09:00) deve ser preservada');

  const fatimaAngelica = merged.find(a => a.professionalId === 'angelica' && a.clientName === 'Fátima Corrêa');
  assert.ok(fatimaAngelica, 'Fátima Corrêa (Angélica 31/12 14:00) deve ser preservada');

  const priscilaCibele = merged.find(a => a.professionalId === 'prof-cibele-feria' && a.date === '2026-12-31');
  assert.ok(priscilaCibele, 'priscila ferraz (Cibele 31/12 14:00) deve ser preservada');

  // Same client at exact same date & time on two DIFFERENT professionals must both survive expandRecurringAppointments
  const sameClientTwoProfs = expandRecurringAppointments([
    { id: 'apt-a', clientName: 'Ana Souza', date: '2027-01-05', time: '10:00', status: 'confirmado', professionalId: 'angelica' },
    { id: 'apt-b', clientName: 'Ana Souza', date: '2027-01-05', time: '10:00', status: 'confirmado', professionalId: 'prof-cibele-feria' }
  ]);
  assert.equal(sameClientTwoProfs.length, 2);

  // Combos must never merge appointments from different professionals (priscila ferraz 14:00 Cibele vs 14:15 Angélica)
  const dec31Groups = groupAppointmentsIntoCombos(
    merged.filter(a => a.date === '2026-12-31'),
    [],
    []
  );
  assert.equal(dec31Groups.length, 3, 'Fátima (Angélica 14:00), Priscila (Cibele 14:00) e Priscila (Angélica 14:15) devem ficar separados');
});
