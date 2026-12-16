import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSrc = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const emailServiceSrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'emailNotificationService.ts'), 'utf8');
const appSrc = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');

function makeSheet(name, rows) {
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    appendRow: (row) => { rows.push([...row]); },
    deleteRow: (idx) => { rows.splice(idx - 1, 1); },
    getRange: (r, c, numRows = 1, numCols = 1) => ({
      getValue: () => rows[r - 1]?.[c - 1],
      getValues: () => rows.slice(r - 1, r - 1 + numRows).map(row => row.slice(c - 1, c - 1 + numCols)),
      setValue: (v) => {
        while (rows.length < r) rows.push([]);
        rows[r - 1][c - 1] = v;
      },
      setValues: (vals) => {
        for (let i = 0; i < numRows; i++) {
          const idx = r - 1 + i;
          while (rows.length <= idx) rows.push([]);
          for (let j = 0; j < numCols; j++) {
            rows[idx][c - 1 + j] = vals[i][j];
          }
        }
      }
    }),
    setFrozenRows: () => {}
  };
}

function createBlockHarness() {
  const agendamentosRows = [
    [
      'Timestamp', 'Nome', 'Telefone', 'Email', 'Servico', 'Data', 'Hora', 'Sinal', 'Status',
      'ID', 'Notas', 'Local', 'End', 'Add', 'Custom', 'SvcId', 'Nasc', 'Pag', 'Rec', 'CalId', 'OrigStart', 'Adj',
      'ProfissionalId', 'ProfissionalNome'
    ],
    // Exact 16/12/2026 production bug reproduction:
    // Angelina's block was persisted to Agendamentos with row[22] = 'angelica' due to old submitBlockSchedule omitting professionalId
    [
      new Date('2026-12-14T19:05:59Z'), 'Dia Bloqueado', '', '', 'Bloqueio de Agenda', '2026-12-16', 'Dia Inteiro', 0,
      'bloqueado', 'apt-block-20261216-1797275157441-0s5aw', 'Folga / Descanso', 'salon', '', '[]', '', '', '', '', '', '', '', '',
      'angelica', 'Angélica do Carmo'
    ]
  ];

  const scheduleRows = [
    ['Tipo', 'ID', 'JSON', 'Atualizado em'],
    [
      'WEEKLY_SCHEDULE',
      'weekly',
      JSON.stringify({
        monday: { open: true, openTime: '07:00', closeTime: '20:00' },
        tuesday: { open: true, openTime: '07:00', closeTime: '20:00' },
        wednesday: { open: true, openTime: '07:00', closeTime: '20:00' },
        thursday: { open: true, openTime: '07:00', closeTime: '20:00' },
        friday: { open: true, openTime: '07:00', closeTime: '20:00' },
        saturday: { open: true, openTime: '07:00', closeTime: '20:00' },
        sunday: { open: true, openTime: '07:00', closeTime: '20:00' },
        dateOverrides: []
      }),
      new Date()
    ],
    [
      'BLOCK',
      'apt-block-20261216-1797275157441-0s5aw',
      JSON.stringify({
        id: 'apt-block-20261216-1797275157441-0s5aw',
        date: '2026-12-16',
        allDay: true,
        startTime: '',
        endTime: '',
        reason: 'Folga / Descanso',
        active: true,
        professionalId: 'angelina'
      }),
      new Date()
    ],
    [
      'APP_SETTING',
      'PAYMENT_CONFIG',
      JSON.stringify({ pixKey: '12999999999', pixBeneficiary: 'Angélica do Carmo', depositAmount: 40 }),
      new Date()
    ]
  ];

  const servicesRows = [
    ['ID', 'Nome', 'Categoria', 'Preco', 'Specs', 'Duracao', 'Desc', 'Nota', 'Img', 'Ativo'],
    ['manicure-tradicional', 'Manicure Tradicional (Mão)', 'tradicional', 40, '[]', '45 min', '', '', '', true]
  ];

  const propsMap = { ADMIN_PASSWORD: 'owner-secret-password' };
  const cacheMap = {};
  const sheets = {
    Agendamentos: makeSheet('Agendamentos', agendamentosRows),
    'Bloqueios e Disponibilidade': makeSheet('Bloqueios e Disponibilidade', scheduleRows),
    'Serviços': makeSheet('Serviços', servicesRows)
  };

  const sandbox = {
    console,
    JSON,
    Date,
    Math,
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, _tz, fmt) => {
        const dt = new Date(d);
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const day = String(dt.getUTCDate()).padStart(2, '0');
        const hh = String(dt.getUTCHours()).padStart(2, '0');
        const mm = String(dt.getUTCMinutes()).padStart(2, '0');
        if (fmt === 'dd/MM/yyyy') return `${day}/${m}/${y}`;
        if (fmt === 'HH:mm') return `${hh}:${mm}`;
        return `${y}-${m}-${day}`;
      },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str)).digest()),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({ setMimeType: () => ({ getContent: () => txt }) })
    },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => {
          const r = [];
          sheets[n] = makeSheet(n, r);
          return sheets[n];
        }
      }),
      flush: () => {}
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsMap[k] ?? null,
        setProperty: (k, v) => { propsMap[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheMap[k] ?? null,
        put: (k, v) => { cacheMap[k] = String(v); },
        remove: (k) => { delete cacheMap[k]; }
      })
    },
    MailApp: { sendEmail: () => {}, getRemainingDailyQuota: () => 100 },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    CalendarApp: {
      getDefaultCalendar: () => ({
        getEvents: () => [],
        createEvent: () => ({ getId: () => 'cal-ev-1', setDescription: () => {} })
      }),
      getCalendarById: () => ({
        getEvents: () => [],
        createEvent: () => ({ getId: () => 'cal-ev-1', setDescription: () => {} })
      })
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(codeGsSrc, sandbox);
  sandbox.getOfficialSheet = () => sheets['Agendamentos'];
  sandbox.getCalendarBusySlotsForPublic_ = () => ({ slots: [], blockedDates: [] });
  sandbox.getSaoPauloNowPartsServer_ = () => ({ dateKey: '2026-12-16', minutesOfDay: 14 * 60 }); // 14:00 SP
  sandbox.isBookingDateInFutureOrToday = () => true;

  const post = (payload) => {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(payload) }, parameter: {} });
    return JSON.parse(out.getContent());
  };

  const ownerLogin = post({ action: 'createAdminSession', password: 'owner-secret-password' });
  assert.equal(ownerLogin.status, 'success');

  return { sandbox, post, ownerToken: ownerLogin.token, agendamentosRows, scheduleRows };
}

test('1. Live 16/12/2026 bug fix: Angelina block does NOT leak into Angélica public availability, admin calendar, or createBooking', () => {
  const { post, ownerToken } = createBlockHarness();

  // 1a. Public availability: 2026-12-16 MUST NOT block Angélica, MUST block Angelina
  const avail = post({ action: 'getPublicAvailability' });
  assert.equal(avail.status, 'success');
  assert.equal(avail.blockedDates.includes('2026-12-16'), false, 'Angélica blockedDates must NOT include Angelina block 2026-12-16');
  assert.equal((avail.blockedDatesByProfessional.angelica || []).includes('2026-12-16'), false, 'blockedDatesByProfessional.angelica must NOT include 2026-12-16');
  assert.equal((avail.blockedDatesByProfessional.angelina || []).includes('2026-12-16'), true, 'blockedDatesByProfessional.angelina MUST still include 2026-12-16');

  // 1b. Admin getAppointments: block resolves to Angelina (never shown on Angélica's calendar)
  const adminList = post({ action: 'getAppointments', token: ownerToken });
  assert.equal(adminList.status, 'success');
  const blockApt = adminList.appointments.find(a => a.id === 'apt-block-20261216-1797275157441-0s5aw');
  assert.ok(blockApt);
  assert.equal(blockApt.professionalId, 'angelina');
  assert.equal(blockApt.professionalName, 'Angelina');

  // 1c. Public createBooking for Angélica on 2026-12-16 at 18:00 MUST SUCCEED
  const angelicaBooking = post({
    action: 'createBooking',
    appointmentId: 'apt-angelica-16dec-18h',
    clientName: 'Juliana Costa',
    clientPhone: '(12) 99888-7766',
    clientBirthDate: '1995-05-10',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional (Mão)',
    servicePrice: 'R$ 40,00',
    date: '2026-12-16',
    time: '18:00',
    depositAmount: 16,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    professionalId: 'angelica',
    isE2ETest: true
  });
  assert.equal(angelicaBooking.status, 'success', JSON.stringify(angelicaBooking));
  assert.equal(angelicaBooking.persisted, true);

  // 1d. Public createBooking for Angelina on 2026-12-16 at 18:00 MUST STILL BE BLOCKED
  const angelinaBooking = post({
    action: 'createBooking',
    appointmentId: 'apt-angelina-16dec-18h',
    clientName: 'Paula Rocha',
    clientPhone: '(12) 99777-6655',
    clientBirthDate: '1992-03-14',
    serviceId: 'manicure-tradicional',
    serviceTitle: 'Manicure Tradicional (Mão)',
    servicePrice: 'R$ 40,00',
    date: '2026-12-16',
    time: '18:00',
    depositAmount: 16,
    paymentMode: 'sinal_40',
    appointmentLocation: 'salon',
    professionalId: 'angelina',
    isE2ETest: true
  });
  assert.equal(angelinaBooking.status, 'error');
  assert.match(angelinaBooking.message, /bloqueada/i);
});

test('2. New Angelina block persists professionalId=angelina in both schedule config and Agendamentos', () => {
  const { post, ownerToken, agendamentosRows } = createBlockHarness();
  const blockId = 'apt-block-20261218-angelina-folga';

  const savedSched = post({
    action: 'saveScheduleBlock',
    token: ownerToken,
    block: { id: blockId, date: '2026-12-18', allDay: true, reason: 'Folga', active: true, professionalId: 'angelina' }
  });
  assert.equal(savedSched.status, 'success', JSON.stringify(savedSched));

  const savedRow = post({
    action: 'blockSchedule',
    token: ownerToken,
    appointmentId: blockId,
    date: '2026-12-18',
    time: 'Dia Inteiro',
    blockReason: 'Folga',
    professionalId: 'angelina',
    professionalName: 'Angelina'
  });
  assert.equal(savedRow.status, 'success');

  const appended = agendamentosRows.find(r => r[9] === blockId);
  assert.ok(appended);
  assert.equal(appended[22], 'angelina');
  assert.equal(appended[23], 'Angelina');
});

test('3. Frontend wiring: submitBlockSchedule sends professionalId/professionalName and App.tsx scopes remote blocks without DD/MM/YYYY duplication', () => {
  assert.match(emailServiceSrc, /action:\s*'blockSchedule'[\s\S]{0,400}professionalId:\s*blockApt\.professionalId/);
  assert.match(emailServiceSrc, /action:\s*'blockSchedule'[\s\S]{0,400}professionalName:\s*blockApt\.professionalName/);
  assert.match(appSrc, /id:\s*`apt-block-remote-\$\{normalizedProfId\}-/);
  assert.match(appSrc, /normalizeCanonicalAppointmentDate\(String\(a\.date \|\| ''\)\)/);
  assert.match(appSrc, /const compositeKey = `\$\{normalizedProfId\}::\$\{canonicalDate\}`/);
});
