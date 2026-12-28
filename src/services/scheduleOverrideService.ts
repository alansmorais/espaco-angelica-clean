import type { DateScheduleOverride, DayScheduleConfig, ScheduleInterval } from '../types.ts';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;

export function scheduleTimeToMinutes(value: string): number | null {
  const match = TIME_RE.exec(String(value || '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function normalizeScheduleTime(value: string): string {
  const match = TIME_RE.exec(String(value || '').trim());
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return '';
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function isValidIsoDateKey(dateStr: string): boolean {
  const match = ISO_DATE_RE.exec(String(dateStr || '').trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function normalizeDateOverrides(raw: unknown): DateScheduleOverride[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: DateScheduleOverride[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const date = String(obj.date || '').trim();
    if (!isValidIsoDateKey(date) || seen.has(date)) continue;
    seen.add(date);

    const isOpen = obj.isOpen === true || obj.open === true;
    const label = String(obj.label || '').trim().slice(0, 80);
    const intervals: ScheduleInterval[] = [];

    if (isOpen && Array.isArray(obj.intervals)) {
      const parsedIntervals: Array<{ openTime: string; closeTime: string; openMin: number; closeMin: number }> = [];
      for (const rawInt of obj.intervals) {
        if (!rawInt || typeof rawInt !== 'object') continue;
        const intObj = rawInt as Record<string, unknown>;
        const openTime = normalizeScheduleTime(String(intObj.openTime || ''));
        const closeTime = normalizeScheduleTime(String(intObj.closeTime || ''));
        const openMin = scheduleTimeToMinutes(openTime);
        const closeMin = scheduleTimeToMinutes(closeTime);
        if (openMin !== null && closeMin !== null && closeMin > openMin) {
          parsedIntervals.push({ openTime, closeTime, openMin, closeMin });
        }
      }
      parsedIntervals.sort((a, b) => a.openMin - b.openMin);
      for (const itemInt of parsedIntervals) {
        intervals.push({ openTime: itemInt.openTime, closeTime: itemInt.closeTime });
      }
    }

    if (isOpen && intervals.length === 0) continue;

    result.push({
      date,
      isOpen,
      intervals: isOpen ? intervals : [],
      ...(label ? { label } : {})
    });
  }

  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export function validateDateOverrideDraft(
  draft: DateScheduleOverride
): { valid: boolean; error?: string; normalized?: DateScheduleOverride } {
  const date = String(draft.date || '').trim();
  if (!isValidIsoDateKey(date)) {
    return { valid: false, error: 'Selecione uma data válida (AAAA-MM-DD).' };
  }

  const label = String(draft.label || '').trim().slice(0, 80);
  if (!draft.isOpen) {
    return {
      valid: true,
      normalized: {
        date,
        isOpen: false,
        intervals: [],
        ...(label ? { label } : {})
      }
    };
  }

  const rawIntervals = Array.isArray(draft.intervals) ? draft.intervals : [];
  if (rawIntervals.length === 0) {
    return { valid: false, error: 'Adicione pelo menos um turno de atendimento para uma data aberta.' };
  }

  const parsed: Array<{ openTime: string; closeTime: string; openMin: number; closeMin: number }> = [];
  for (let i = 0; i < rawIntervals.length; i++) {
    const openTime = normalizeScheduleTime(rawIntervals[i]?.openTime || '');
    const closeTime = normalizeScheduleTime(rawIntervals[i]?.closeTime || '');
    const openMin = scheduleTimeToMinutes(openTime);
    const closeMin = scheduleTimeToMinutes(closeTime);
    if (openMin === null || closeMin === null) {
      return { valid: false, error: `Informe horários válidos no turno ${i + 1}.` };
    }
    if (closeMin <= openMin) {
      return { valid: false, error: `No turno ${i + 1}, o horário de encerramento deve ser posterior ao de abertura.` };
    }
    parsed.push({ openTime, closeTime, openMin, closeMin });
  }

  parsed.sort((a, b) => a.openMin - b.openMin);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].openMin < parsed[i - 1].closeMin) {
      return {
        valid: false,
        error: `Os turnos (${parsed[i - 1].openTime}–${parsed[i - 1].closeTime} e ${parsed[i].openTime}–${parsed[i].closeTime}) não podem se sobrepor.`
      };
    }
  }

  return {
    valid: true,
    normalized: {
      date,
      isOpen: true,
      intervals: parsed.map(item => ({ openTime: item.openTime, closeTime: item.closeTime })),
      ...(label ? { label } : {})
    }
  };
}

export function findDateScheduleOverride(
  overrides: DateScheduleOverride[] | undefined,
  dateKey: string
): DateScheduleOverride | undefined {
  if (!Array.isArray(overrides) || overrides.length === 0) return undefined;
  const cleanKey = String(dateKey || '').trim();
  return overrides.find(item => item.date === cleanKey);
}

export function normalizeIntervalsList(raw: unknown): ScheduleInterval[] {
  if (!Array.isArray(raw)) return [];
  const parsed: Array<{ openTime: string; closeTime: string; openMin: number; closeMin: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const openTime = normalizeScheduleTime(String(obj.openTime || ''));
    const closeTime = normalizeScheduleTime(String(obj.closeTime || ''));
    const openMin = scheduleTimeToMinutes(openTime);
    const closeMin = scheduleTimeToMinutes(closeTime);
    if (openMin !== null && closeMin !== null && closeMin > openMin) {
      parsed.push({ openTime, closeTime, openMin, closeMin });
    }
  }
  parsed.sort((a, b) => a.openMin - b.openMin);
  return parsed.map(item => ({ openTime: item.openTime, closeTime: item.closeTime }));
}

export function validateIntervalsList(
  rawIntervals: ScheduleInterval[],
  contextLabel: string
): { valid: boolean; error?: string; normalized?: ScheduleInterval[] } {
  if (!Array.isArray(rawIntervals) || rawIntervals.length === 0) {
    return { valid: false, error: `Informe pelo menos um turno para ${contextLabel}.` };
  }
  const parsed: Array<{ openTime: string; closeTime: string; openMin: number; closeMin: number }> = [];
  for (let i = 0; i < rawIntervals.length; i++) {
    const openTime = normalizeScheduleTime(rawIntervals[i]?.openTime || '');
    const closeTime = normalizeScheduleTime(rawIntervals[i]?.closeTime || '');
    const openMin = scheduleTimeToMinutes(openTime);
    const closeMin = scheduleTimeToMinutes(closeTime);
    if (openMin === null || closeMin === null) {
      return { valid: false, error: `Informe horários válidos no turno ${i + 1} de ${contextLabel}.` };
    }
    if (closeMin <= openMin) {
      return { valid: false, error: `No turno ${i + 1} de ${contextLabel}, o encerramento deve ser posterior à abertura.` };
    }
    parsed.push({ openTime, closeTime, openMin, closeMin });
  }
  parsed.sort((a, b) => a.openMin - b.openMin);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].openMin < parsed[i - 1].closeMin) {
      return {
        valid: false,
        error: `Em ${contextLabel}, os turnos (${parsed[i - 1].openTime}–${parsed[i - 1].closeTime} e ${parsed[i].openTime}–${parsed[i].closeTime}) não podem se sobrepor.`
      };
    }
  }
  return {
    valid: true,
    normalized: parsed.map(item => ({ openTime: item.openTime, closeTime: item.closeTime }))
  };
}

export function getDayConfigIntervals(day: Pick<DayScheduleConfig, 'isOpen' | 'openTime' | 'closeTime' | 'intervals'>): ScheduleInterval[] {
  if (!day || !day.isOpen) return [];
  const fromArray = normalizeIntervalsList(day.intervals);
  if (fromArray.length > 0) return fromArray;
  const openTime = normalizeScheduleTime(day.openTime || '07:00') || '07:00';
  const closeTime = normalizeScheduleTime(day.closeTime || '19:30') || '19:30';
  const openMin = scheduleTimeToMinutes(openTime);
  const closeMin = scheduleTimeToMinutes(closeTime);
  if (openMin !== null && closeMin !== null && closeMin > openMin) {
    return [{ openTime, closeTime }];
  }
  return [];
}

export function resolveOperatingHoursForDate(
  dateKey: string,
  daySchedules?: DayScheduleConfig[],
  dateOverrides?: DateScheduleOverride[]
): {
  isOpen: boolean;
  intervals: ScheduleInterval[];
  source: 'override' | 'weekly' | 'default';
  label?: string;
} {
  const override = findDateScheduleOverride(dateOverrides, dateKey);
  if (override) {
    return {
      isOpen: override.isOpen && override.intervals.length > 0,
      intervals: override.isOpen ? override.intervals : [],
      source: 'override',
      label: override.label
    };
  }

  if (daySchedules && daySchedules.length > 0 && isValidIsoDateKey(dateKey)) {
    const [year, month, day] = dateKey.split('-').map(Number);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    const keys = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const dayConfig = daySchedules.find(d => d.dayKey === keys[utcDate.getUTCDay()]);
    if (dayConfig) {
      if (!dayConfig.isOpen) {
        return { isOpen: false, intervals: [], source: 'weekly', label: dayConfig.dayLabel };
      }
      const dayIntervals = getDayConfigIntervals(dayConfig);
      return {
        isOpen: dayIntervals.length > 0,
        intervals: dayIntervals,
        source: 'weekly',
        label: dayConfig.dayLabel
      };
    }
  }

  return {
    isOpen: true,
    intervals: [{ openTime: '07:00', closeTime: '19:30' }],
    source: 'default'
  };
}

export function doesIntervalFitOperatingHours(
  startMinutes: number,
  endMinutes: number,
  intervals: ScheduleInterval[]
): boolean {
  if (!Array.isArray(intervals) || intervals.length === 0) return false;
  return intervals.some(interval => {
    const open = scheduleTimeToMinutes(interval.openTime);
    const close = scheduleTimeToMinutes(interval.closeTime);
    return open !== null && close !== null && startMinutes >= open && endMinutes <= close;
  });
}

export function formatDateOverrideIntervals(intervals: ScheduleInterval[]): string {
  if (!Array.isArray(intervals) || intervals.length === 0) return '';
  return intervals.map(item => `${item.openTime} às ${item.closeTime}`).join(' • ');
}

export function formatIsoDateWithWeekdayBR(dateKey: string): string {
  if (!isValidIsoDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-');
  const utcDate = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 12, 0, 0));
  const weekday = utcDate
    .toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' })
    .replace(/\.$/, '');
  return `${d}/${m}/${y} (${weekday}.)`;
}

export function getUpcomingOpenDateOverrides(
  overrides: DateScheduleOverride[] | undefined,
  todayIso: string
): DateScheduleOverride[] {
  const normalized = normalizeDateOverrides(overrides);
  const cleanToday = isValidIsoDateKey(todayIso) ? todayIso : '';
  return normalized.filter(
    item => item.isOpen && item.intervals.length > 0 && (!cleanToday || item.date >= cleanToday)
  );
}

function formatMinutesToScheduleTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Serializes weekday schedules for equality checks without dropping partially
 * edited or overlapping draft intervals, so adding/editing a 2nd shift always
 * registers as an unsaved change and unchanged server polls keep referential stability.
 */
export function serializeDaySchedulesForComparison(days: DayScheduleConfig[]): string {
  return JSON.stringify(
    (Array.isArray(days) ? days : []).map(day => {
      if (!day.isOpen) {
        return { dayKey: day.dayKey, isOpen: false, intervals: [] };
      }
      const rawIntervals = Array.isArray(day.intervals) && day.intervals.length > 0
        ? day.intervals.map(item => ({
            openTime: String(item?.openTime ?? '').trim(),
            closeTime: String(item?.closeTime ?? '').trim()
          }))
        : [{
            openTime: String(day.openTime ?? '').trim(),
            closeTime: String(day.closeTime ?? '').trim()
          }];
      return {
        dayKey: day.dayKey,
        isOpen: true,
        intervals: rawIntervals
      };
    })
  );
}

const DAY_KEY_TO_REMOTE_KEY: Record<string, string> = {
  seg: 'monday',
  ter: 'tuesday',
  qua: 'wednesday',
  qui: 'thursday',
  sex: 'friday',
  sab: 'saturday',
  dom: 'sunday'
};

/**
 * Merges a remote weeklySchedule payload into local DayScheduleConfig[] state,
 * returning the exact existing array reference when no day schedule actually changed.
 */
export function mergeRemoteWeeklyScheduleIntoDaySchedules(
  current: DayScheduleConfig[],
  weekly: Record<string, any> | null | undefined
): DayScheduleConfig[] {
  if (!weekly || typeof weekly !== 'object') return current;
  const next = current.map(day => {
    const saved = weekly[DAY_KEY_TO_REMOTE_KEY[day.dayKey]];
    if (!saved || typeof saved !== 'object') return day;
    const savedIntervals = normalizeIntervalsList(saved.intervals);
    const openTime = savedIntervals[0]?.openTime || String(saved.openTime || day.openTime);
    const closeTime = savedIntervals[savedIntervals.length - 1]?.closeTime || String(saved.closeTime || day.closeTime);
    return {
      ...day,
      isOpen: saved.open === true,
      openTime,
      closeTime,
      intervals: saved.open === true
        ? (savedIntervals.length > 0 ? savedIntervals : [{ openTime, closeTime }])
        : []
    };
  });

  if (serializeDaySchedulesForComparison(current) === serializeDaySchedulesForComparison(next)) {
    return current;
  }
  return next;
}

/**
 * Appends a sensible, non-overlapping additional shift to an existing list of shifts.
 * When splitting a single full-day shift spanning midday (e.g. 09:30–19:30 or 07:00–17:00),
 * splits cleanly into morning + afternoon shifts while preserving original open & close times.
 */
export function appendNextScheduleInterval(currentShifts: ScheduleInterval[]): ScheduleInterval[] {
  const copy = (Array.isArray(currentShifts) ? currentShifts : []).map(item => ({
    openTime: String(item?.openTime ?? ''),
    closeTime: String(item?.closeTime ?? '')
  }));

  if (copy.length === 0) {
    return [
      { openTime: '09:00', closeTime: '12:00' },
      { openTime: '13:30', closeTime: '19:00' }
    ];
  }

  if (copy.length === 1) {
    const first = copy[0];
    const openMin = scheduleTimeToMinutes(first.openTime);
    const closeMin = scheduleTimeToMinutes(first.closeTime);

    // Classic full-day shift spanning lunch (e.g. 09:30–19:30 or 07:00–17:00):
    // split into non-overlapping 1st & 2nd shifts while keeping opening and closing times.
    if (openMin !== null && closeMin !== null && openMin <= 11 * 60 && closeMin > 13 * 60 + 30) {
      return [
        { openTime: first.openTime, closeTime: '12:00' },
        { openTime: '13:30', closeTime: first.closeTime }
      ];
    }

    if (closeMin !== null && closeMin <= 13 * 60 + 30) {
      return [...copy, { openTime: '13:30', closeTime: '19:00' }];
    }

    if (closeMin !== null && closeMin <= 20 * 60) {
      const nextStart = Math.min(closeMin + 60, 21 * 60);
      const nextEnd = Math.min(nextStart + 180, 22 * 60);
      return [...copy, { openTime: formatMinutesToScheduleTime(nextStart), closeTime: formatMinutesToScheduleTime(nextEnd) }];
    }

    if (openMin !== null && closeMin !== null && closeMin - openMin >= 120) {
      const mid = Math.floor((openMin + closeMin) / 2 / 30) * 30;
      const secondStart = Math.min(mid + 30, closeMin - 30);
      if (mid > openMin && secondStart < closeMin) {
        return [
          { openTime: first.openTime, closeTime: formatMinutesToScheduleTime(mid) },
          { openTime: formatMinutesToScheduleTime(secondStart), closeTime: first.closeTime }
        ];
      }
    }
  }

  const last = copy[copy.length - 1];
  const lastCloseMin = scheduleTimeToMinutes(last.closeTime);
  if (lastCloseMin !== null && lastCloseMin <= 13 * 60 + 30) {
    return [...copy, { openTime: '13:30', closeTime: '19:00' }];
  }
  if (lastCloseMin !== null && lastCloseMin < 22 * 60) {
    const nextStart = Math.min(lastCloseMin + 30, 22 * 60);
    const nextEnd = Math.min(nextStart + 120, 23 * 60);
    if (nextEnd > nextStart) {
      return [...copy, { openTime: formatMinutesToScheduleTime(nextStart), closeTime: formatMinutesToScheduleTime(nextEnd) }];
    }
  }

  return [...copy, { openTime: '19:00', closeTime: '21:00' }];
}
