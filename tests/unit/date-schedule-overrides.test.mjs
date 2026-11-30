import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  normalizeDateOverrides,
  validateDateOverrideDraft,
  resolveOperatingHoursForDate,
  doesIntervalFitOperatingHours,
  formatDateOverrideIntervals,
  validateIntervalsList,
  serializeDaySchedulesForComparison,
  mergeRemoteWeeklyScheduleIntoDaySchedules,
  appendNextScheduleInterval
} from '../../src/services/scheduleOverrideService.ts';
import { validateOccurrenceSlot } from '../../src/services/recurrenceService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

const WEEKLY_SCHEDULE = {
  slots: [],
  monday: { open: true, openTime: '09:30', closeTime: '19:30' },
  tuesday: { open: true, openTime: '07:00', closeTime: '17:00' },
  wednesday: { open: true, openTime: '09:30', closeTime: '19:30' },
  thursday: { open: true, openTime: '07:00', closeTime: '17:00' },
  friday: { open: true, openTime: '09:30', closeTime: '19:30' },
  saturday: { open: true, openTime: '11:30', closeTime: '16:00' },
  sunday: { open: false, openTime: '07:00', closeTime: '20:00' }
};

const DAY_SCHEDULES = [
  { dayKey: 'seg', dayLabel: 'Segunda-feira', isOpen: true, openTime: '09:30', closeTime: '19:30' },
  { dayKey: 'ter', dayLabel: 'Terça-feira', isOpen: true, openTime: '07:00', closeTime: '17:00' },
  { dayKey: 'qua', dayLabel: 'Quarta-feira', isOpen: true, openTime: '09:30', closeTime: '19:30' },
  { dayKey: 'qui', dayLabel: 'Quinta-feira', isOpen: true, openTime: '07:00', closeTime: '17:00' },
  { dayKey: 'sex', dayLabel: 'Sexta-feira', isOpen: true, openTime: '09:30', closeTime: '19:30' },
  { dayKey: 'sab', dayLabel: 'Sábado', isOpen: true, openTime: '11:30', closeTime: '16:00' },
  { dayKey: 'dom', dayLabel: 'Domingo', isOpen: false, openTime: '07:00', closeTime: '20:00' }
];

const HOLIDAY_OVERRIDES = [
  {
    date: '2026-12-24',
    isOpen: true,
    label: 'Véspera de Natal',
    intervals: [
      { openTime: '07:00', closeTime: '10:40' },
      { openTime: '13:30', closeTime: '18:00' }
    ]
  },
  {
    date: '2026-12-31',
    isOpen: true,
    label: 'Véspera de Ano Novo',
    intervals: [
      { openTime: '07:00', closeTime: '10:40' },
      { openTime: '13:30', closeTime: '15:00' }
    ]
  },
  {
    date: '2027-01-01',
    isOpen: false,
    label: 'Ano Novo',
    intervals: []
  },
  {
    date: '2027-01-03',
    isOpen: false,
    label: 'Recesso',
    intervals: []
  }
];

function createSheet(name, initialRows) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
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

function createAppsScriptHarness(initialScheduleRows = [['Tipo', 'ID', 'Dados JSON', 'Atualizado em']]) {
  const scheduleSheet = createSheet('Bloqueios e Disponibilidade', initialScheduleRows);
  const spreadsheet = {
    getSheets: () => [scheduleSheet],
    getSheetByName: (name) => (name === 'Bloqueios e Disponibilidade' ? scheduleSheet : null)
  };
  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: { openById: () => spreadsheet },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => 'admin-secret' })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ setMimeType() { return this; }, getContent: () => text })
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: { getUuid: () => '00000000-0000-4000-8000-000000000000' }
  };
  vm.createContext(context);
  vm.runInContext(codeGsSource, context);
  return { context, scheduleSheet };
}

test('Apps Script saveWeeklyScheduleConfig persists dateOverrides and validateAgainstSavedSchedule enforces holiday split shifts and closures', () => {
  const { context } = createAppsScriptHarness();

  const saved = context.saveWeeklyScheduleConfig({
    ...WEEKLY_SCHEDULE,
    dateOverrides: HOLIDAY_OVERRIDES
  });
  assert.equal(saved.status, 'success');
  assert.equal(saved.weeklySchedule.dateOverrides.length, 4);

  // 24/12 (Thu): 07:00-10:40 and 13:30-18:00 (extends past normal Thursday 17:00)
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '07:00', 90).allowed, true, '07:00-08:30 fits morning shift');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '09:00', 90).allowed, true, '09:00-10:30 fits morning shift up to 10:40');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '09:30', 90).allowed, false, '09:30-11:00 overflows 10:40 morning close');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '11:00', 60).allowed, false, '11:00-12:00 is inside break between shifts');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '16:30', 90).allowed, true, '16:30-18:00 is allowed by 24/12 override even though normal Thu closes at 17:00');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-24', '17:00', 90).allowed, false, '17:00-18:30 exceeds 18:00');

  // 31/12 (Thu): 07:00-10:40 and 13:30-15:00
  assert.equal(context.validateAgainstSavedSchedule('2026-12-31', '13:30', 90).allowed, true, '13:30-15:00 fits 90-min service');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-31', '13:30', 120).allowed, false, '13:30-15:30 exceeds 15:00 close');
  assert.equal(context.validateAgainstSavedSchedule('2026-12-31', '15:00', 30).allowed, false, '15:00 is closed on 31/12');

  // 01/01 (Fri) and 03/01 (Sun): closed all day
  assert.equal(context.validateAgainstSavedSchedule('2027-01-01', '10:00', 60).allowed, false, '01/01 closed even though Friday is normally open');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-03', '10:00', 60).allowed, false, '03/01 closed');

  // 05/01 (Tue): no override -> normal Tuesday hours (07:00-17:00) resume automatically
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '07:00', 90).allowed, true, '05/01 resumes normal Tue 07:00-17:00');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '15:30', 90).allowed, true, '05/01 15:30-17:00 allowed');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '16:00', 90).allowed, false, '05/01 16:00-17:30 exceeds Tue 17:00');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-10', '10:00', 60).allowed, false, 'Sundays remain closed');
});

test('Apps Script saveWeeklyScheduleConfig preserves existing dateOverrides if caller omits the field and rejects overlapping shifts', () => {
  const { context } = createAppsScriptHarness();
  context.saveWeeklyScheduleConfig({ ...WEEKLY_SCHEDULE, dateOverrides: HOLIDAY_OVERRIDES });

  // Older caller updates weekly hours without passing dateOverrides
  const updated = context.saveWeeklyScheduleConfig({
    ...WEEKLY_SCHEDULE,
    monday: { open: true, openTime: '09:00', closeTime: '19:00' }
  });
  assert.equal(updated.weeklySchedule.dateOverrides.length, 4, 'Existing dateOverrides must be preserved when omitted');

  // Overlapping intervals must be rejected
  assert.throws(() => {
    context.saveWeeklyScheduleConfig({
      ...WEEKLY_SCHEDULE,
      dateOverrides: [
        {
          date: '2026-12-24',
          isOpen: true,
          intervals: [
            { openTime: '07:00', closeTime: '13:00' },
            { openTime: '12:00', closeTime: '18:00' }
          ]
        }
      ]
    });
  }, /sobrepor/i);
});

test('Frontend scheduleOverrideService and recurrenceService enforce holiday overrides and special Sunday openings', () => {
  const normalized = normalizeDateOverrides(HOLIDAY_OVERRIDES);
  assert.equal(normalized.length, 4);
  assert.equal(formatDateOverrideIntervals(normalized[0].intervals), '07:00 às 10:40 • 13:30 às 18:00');

  const dec24 = resolveOperatingHoursForDate('2026-12-24', DAY_SCHEDULES, normalized);
  assert.equal(dec24.isOpen, true);
  assert.equal(dec24.source, 'override');
  assert.equal(doesIntervalFitOperatingHours(16 * 60 + 30, 18 * 60, dec24.intervals), true);
  assert.equal(doesIntervalFitOperatingHours(11 * 60, 12 * 60, dec24.intervals), false);

  // Recurrence slot validation honors 24/12 extended shift and blocks 01/01 holiday
  assert.equal(
    validateOccurrenceSlot({
      date: '2026-12-24',
      time: '16:30',
      durationMinutes: 90,
      daySchedules: DAY_SCHEDULES,
      dateOverrides: normalized
    }).valid,
    true
  );
  assert.equal(
    validateOccurrenceSlot({
      date: '2027-01-01',
      time: '10:00',
      durationMinutes: 60,
      daySchedules: DAY_SCHEDULES,
      dateOverrides: normalized
    }).valid,
    false
  );

  // Special open Sunday override overrides sunday.isOpen=false
  const specialSunday = normalizeDateOverrides([
    { date: '2026-12-20', isOpen: true, label: 'Domingo Especial de Natal', intervals: [{ openTime: '09:00', closeTime: '14:00' }] }
  ]);
  const sunResolved = resolveOperatingHoursForDate('2026-12-20', DAY_SCHEDULES, specialSunday);
  assert.equal(sunResolved.isOpen, true);
  assert.equal(sunResolved.source, 'override');

  // Draft validator catches overlapping shifts
  const badDraft = validateDateOverrideDraft({
    date: '2026-12-24',
    isOpen: true,
    intervals: [
      { openTime: '08:00', closeTime: '12:00' },
      { openTime: '11:30', closeTime: '15:00' }
    ]
  });
  assert.equal(badDraft.valid, false);
});

test('SettingsTab provides general weekly hours bulk editor with explicit save and App does not seed fake fixed slots', () => {
  const settingsSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'SettingsTab.tsx'), 'utf8');
  const appSource = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');

  assert.ok(settingsSource.includes('Horário Geral de Funcionamento (Semanal)'));
  assert.ok(settingsSource.includes('Modificar Horário Geral de Uma Vez'));
  assert.ok(settingsSource.includes('Salvar Horário Geral'));
  assert.ok(settingsSource.includes('Adicionar 2º turno'));
  assert.ok(appSource.includes('useState<TimeSlotConfig[]>([])'), 'App must default to automatic empty slots so saving general hours never writes 26 hardcoded slots');
});

test('Apps Script and frontend enforce 2 open/close shifts per regular weekday (e.g. Mon 09:30-10:50 & 13:30-19:00, Tue 07:00-10:50 & 13:30-17:50)', () => {
  const { context } = createAppsScriptHarness();

  const splitWeekly = {
    slots: [],
    monday: { open: true, openTime: '09:30', closeTime: '19:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '19:00' }] },
    tuesday: { open: true, openTime: '07:00', closeTime: '17:50', intervals: [{ openTime: '07:00', closeTime: '10:50' }, { openTime: '13:30', closeTime: '17:50' }] },
    wednesday: { open: true, openTime: '09:30', closeTime: '19:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '19:00' }] },
    thursday: { open: true, openTime: '07:00', closeTime: '17:50', intervals: [{ openTime: '07:00', closeTime: '10:50' }, { openTime: '13:30', closeTime: '17:50' }] },
    friday: { open: true, openTime: '09:30', closeTime: '19:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '19:00' }] },
    saturday: { open: true, openTime: '11:30', closeTime: '16:00', intervals: [{ openTime: '11:30', closeTime: '16:00' }] },
    sunday: { open: false, openTime: '07:00', closeTime: '20:00', intervals: [] },
    dateOverrides: HOLIDAY_OVERRIDES
  };

  const saved = context.saveWeeklyScheduleConfig(splitWeekly);
  assert.equal(saved.status, 'success');
  assert.equal(saved.weeklySchedule.monday.intervals.length, 2);

  // Monday 2027-01-04: 09:30-10:50 and 13:30-19:00
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '09:30', 60).allowed, true, 'Mon 09:30-10:30 fits 1st shift');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '10:00', 60).allowed, false, 'Mon 10:00-11:00 overflows 10:50');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '11:30', 60).allowed, false, 'Mon 11:30-12:30 is inside lunch break');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '13:30', 90).allowed, true, 'Mon 13:30-15:00 fits 2nd shift');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '17:30', 90).allowed, true, 'Mon 17:30-19:00 fits 2nd shift');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-04', '18:00', 90).allowed, false, 'Mon 18:00-19:30 overflows 19:00');

  // Tuesday 2027-01-05: 07:00-10:50 and 13:30-17:50
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '07:00', 120).allowed, true, 'Tue 07:00-09:00 fits 1st shift');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '16:20', 90).allowed, true, 'Tue 16:20-17:50 fits 2nd shift');
  assert.equal(context.validateAgainstSavedSchedule('2027-01-05', '16:30', 90).allowed, false, 'Tue 16:30-18:00 overflows 17:50');

  // Overlapping weekday shifts must be rejected
  assert.throws(() => {
    context.saveWeeklyScheduleConfig({
      ...splitWeekly,
      monday: { open: true, openTime: '09:00', closeTime: '19:00', intervals: [{ openTime: '09:00', closeTime: '14:00' }, { openTime: '13:30', closeTime: '19:00' }] }
    });
  }, /sobrepor/i);

  // Frontend resolveOperatingHoursForDate & recurrenceService enforce weekday 2-shift breaks too
  const splitDaySchedules = DAY_SCHEDULES.map(d => {
    if (['seg', 'qua', 'sex'].includes(d.dayKey)) {
      return { ...d, openTime: '09:30', closeTime: '19:00', intervals: [{ openTime: '09:30', closeTime: '10:50' }, { openTime: '13:30', closeTime: '19:00' }] };
    }
    return d;
  });
  const monResolved = resolveOperatingHoursForDate('2027-01-04', splitDaySchedules, HOLIDAY_OVERRIDES);
  assert.equal(monResolved.isOpen, true);
  assert.equal(monResolved.intervals.length, 2);
  assert.equal(
    validateOccurrenceSlot({
      date: '2027-01-04',
      time: '11:30',
      durationMinutes: 60,
      daySchedules: splitDaySchedules,
      dateOverrides: HOLIDAY_OVERRIDES
    }).valid,
    false
  );
  assert.equal(
    validateOccurrenceSlot({
      date: '2027-01-04',
      time: '13:30',
      durationMinutes: 90,
      daySchedules: splitDaySchedules,
      dateOverrides: HOLIDAY_OVERRIDES
    }).valid,
    true
  );
});

test('Background availability polling preserves daySchedules reference when unchanged and never wipes unsaved 2nd-shift drafts', () => {
  // 1. Identical server payload must return the exact same array reference (prevents 30s poll wipeout)
  const initialMerged = mergeRemoteWeeklyScheduleIntoDaySchedules(DAY_SCHEDULES, WEEKLY_SCHEDULE);
  const secondPoll = mergeRemoteWeeklyScheduleIntoDaySchedules(initialMerged, WEEKLY_SCHEDULE);
  assert.equal(secondPoll, initialMerged, 'Unchanged 30s poll must keep identical daySchedules array reference');

  // 2. Saving 2 shifts per day must round-trip cleanly and keep referential stability on subsequent polls
  const twoShiftWeekly = {
    ...WEEKLY_SCHEDULE,
    monday: {
      open: true,
      openTime: '09:30',
      closeTime: '19:00',
      intervals: [
        { openTime: '09:30', closeTime: '10:50' },
        { openTime: '13:30', closeTime: '19:00' }
      ]
    }
  };
  const updated = mergeRemoteWeeklyScheduleIntoDaySchedules(initialMerged, twoShiftWeekly);
  assert.notEqual(updated, initialMerged);
  assert.deepEqual(updated[0].intervals, [
    { openTime: '09:30', closeTime: '10:50' },
    { openTime: '13:30', closeTime: '19:00' }
  ]);
  assert.equal(
    mergeRemoteWeeklyScheduleIntoDaySchedules(updated, twoShiftWeekly),
    updated,
    'Subsequent poll with identical 2-shift schedule must preserve array reference'
  );

  // 3. Adding an incomplete or overlapping 2nd shift MUST still change comparison signature so Save stays enabled
  const withPartialSecondShift = initialMerged.map((d, idx) =>
    idx === 0
      ? { ...d, intervals: [{ openTime: '09:30', closeTime: '19:30' }, { openTime: '13:30', closeTime: '' }] }
      : d
  );
  assert.notEqual(
    serializeDaySchedulesForComparison(withPartialSecondShift),
    serializeDaySchedulesForComparison(initialMerged),
    'Partial 2nd shift must register as an unsaved change'
  );

  // 4. appendNextScheduleInterval must ALWAYS produce valid, non-overlapping shifts for real schedules
  const splitMon = appendNextScheduleInterval([{ openTime: '09:30', closeTime: '19:30' }]);
  assert.equal(splitMon.length, 2);
  assert.deepEqual(splitMon, [
    { openTime: '09:30', closeTime: '12:00' },
    { openTime: '13:30', closeTime: '19:30' }
  ]);
  assert.equal(validateIntervalsList(splitMon, 'Segunda-feira').valid, true);

  const splitTue = appendNextScheduleInterval([{ openTime: '07:00', closeTime: '17:00' }]);
  assert.deepEqual(splitTue, [
    { openTime: '07:00', closeTime: '12:00' },
    { openTime: '13:30', closeTime: '17:00' }
  ]);
  assert.equal(validateIntervalsList(splitTue, 'Terça-feira').valid, true);

  const afterShortMorning = appendNextScheduleInterval([{ openTime: '09:30', closeTime: '10:50' }]);
  assert.deepEqual(afterShortMorning, [
    { openTime: '09:30', closeTime: '10:50' },
    { openTime: '13:30', closeTime: '19:00' }
  ]);
  assert.equal(validateIntervalsList(afterShortMorning, 'Segunda-feira').valid, true);

  const afterSat = appendNextScheduleInterval([{ openTime: '11:30', closeTime: '16:00' }]);
  assert.equal(afterSat.length, 2);
  assert.equal(validateIntervalsList(afterSat, 'Sábado').valid, true);

  // 5. Source-level guards in App.tsx and SettingsTab.tsx prevent regression of the 30s overwrite & save race
  const settingsSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'SettingsTab.tsx'), 'utf8');
  const appSource = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
  assert.ok(settingsSource.includes('hasUnsavedDayChangesRef'), 'SettingsTab must guard draftDays against background sync overwrites');
  assert.ok(settingsSource.includes('serializeDaySchedulesForComparison'), 'SettingsTab must compare raw draft intervals');
  assert.ok(appSource.includes('scheduleSyncVersionRef'), 'App must guard in-flight availability polls against overwriting newly saved schedules');
  assert.ok(appSource.includes('mergeRemoteWeeklyScheduleIntoDaySchedules'), 'App must keep referential stability when polled weekly schedule is unchanged');
});
