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
    const date = new Date(`${dateKey}T12:00:00`);
    const keys = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const dayConfig = daySchedules.find(day => day.dayKey === keys[date.getDay()]);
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
  const date = new Date(`${dateKey}T12:00:00`);
  const weekday = date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace(/\.$/, '');
  return `${d}/${m}/${y} (${weekday}.)`;
}
