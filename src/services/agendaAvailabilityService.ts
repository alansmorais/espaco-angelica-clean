import type {
  Appointment,
  DateScheduleOverride,
  DayScheduleConfig,
  FinishingAddon,
  ScheduleInterval,
  Service
} from '../types.ts';
import {
  areDatesEqual,
  normalizeCanonicalAppointmentDate,
  normalizeCanonicalAppointmentTime
} from './notificationTemplates.ts';
import { isAllDayCalendarBlock, parseBlockTimeRange } from './calendarBlockFormatting.ts';
import { calculateProcedureDuration, parseDurationMinutes } from './durationService.ts';
import { groupAppointmentsIntoCombos } from './appointmentComboService.ts';

export interface TimeWindowMinutes {
  startMinutes: number;
  endMinutes: number;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface OccupiedSlotSummary extends TimeWindowMinutes {
  id: string;
  kind: 'appointment' | 'block';
  label: string;
  serviceTitle: string;
  status: string;
  appointment: Appointment;
}

export interface AvailableStartSlot {
  time: string;
  startMinutes: number;
  freeUntil: string;
  freeDurationMinutes: number;
}

export interface DayAvailabilitySummary {
  dateIso: string;
  isClosedDay: boolean;
  isAllDayBlocked: boolean;
  operatingWindows: TimeWindowMinutes[];
  occupiedSlots: OccupiedSlotSummary[];
  freeWindows: TimeWindowMinutes[];
  availableStartSlots: AvailableStartSlot[];
  totalFreeMinutes: number;
  nextAppointmentOnDay: {
    appointment: Appointment;
    startTime: string;
    endTime: string;
    freeMinutesBefore: number | null;
    countdownLabel: string;
  } | null;
}

export interface GlobalNextAppointmentCountdown {
  appointment: Appointment;
  dateIso: string;
  startTime: string;
  endTime: string;
  isInProgress: boolean;
  minutesUntilStart: number;
  minutesRemainingIfInProgress: number;
  headline: string;
  detail: string;
}

const WEEKDAY_KEYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const;

export function timeStringToMinutes(time?: string): number | null {
  const canonical = normalizeCanonicalAppointmentTime(time);
  if (!canonical) return null;
  const [h, m] = canonical.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTimeString(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatMinutesDurationPtBr(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  if (mins === 0) return '0 min';
  const days = Math.floor(mins / (24 * 60));
  const remAfterDays = mins % (24 * 60);
  const hours = Math.floor(remAfterDays / 60);
  const remMins = remAfterDays % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'dia' : 'dias'}`);
  if (hours > 0) parts.push(`${hours}h`);
  if (remMins > 0) parts.push(`${remMins}min`);
  return parts.join(' ');
}

export function getSaoPauloNowParts(now: Date = new Date()): { dateIso: string; minutesOfDay: number; timeStr: string } {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute || '0');
  return {
    dateIso: `${map.year}-${map.month}-${map.day}`,
    minutesOfDay: hour * 60 + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  };
}

export const MIN_PUBLIC_BOOKING_LEAD_MINUTES = 30;
export const ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES = 0;

export const MIN_PUBLIC_BOOKING_LEAD_ERROR =
  'Agendamentos online com a Angélica exigem pelo menos 30 minutos de antecedência. Por favor, escolha um horário mais tarde ou outra data.';

export const PAST_SLOT_BOOKING_ERROR =
  'Este horário já passou. Por favor, escolha um horário futuro ou outra data.';

/**
 * Regra oficial de antecedência mínima por profissional no agendamento online:
 * - Angélica (titular): mínimo de 30 minutos de antecedência.
 * - Angelina: agendamento direto (0 min — bloqueia apenas horários já passados).
 */
export function getPublicBookingLeadMinutesForProfessional(professionalId?: string | null): number {
  const norm = String(professionalId || '').trim().toLowerCase();
  if (norm === 'angelina') {
    return ANGELINA_PUBLIC_BOOKING_LEAD_MINUTES;
  }
  return MIN_PUBLIC_BOOKING_LEAD_MINUTES;
}

/**
 * Verifica se o horário selecionado respeita a antecedência mínima (30 min para Angélica;
 * direto / 0 min para Angelina, bloqueando apenas horários já passados <= agora)
 * em relação ao horário oficial do estúdio (America/Sao_Paulo), inclusive virada de meia-noite.
 */
export function isSlotMeetingMinimumLeadTime(
  dateKey: string,
  slotTime: string,
  nowParts: { dateIso: string; minutesOfDay: number } = getSaoPauloNowParts(),
  minLeadMinutes: number = MIN_PUBLIC_BOOKING_LEAD_MINUTES
): boolean {
  const canonicalDate = normalizeCanonicalAppointmentDate(dateKey);
  const slotMinutes = timeStringToMinutes(slotTime);
  if (!canonicalDate || slotMinutes === null) return false;

  const todayCanonical = normalizeCanonicalAppointmentDate(nowParts.dateIso);
  if (!todayCanonical) return false;

  const [ty, tm, td] = todayCanonical.split('-').map(Number);
  const [sy, sm, sd] = canonicalDate.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const slotUtc = Date.UTC(sy, sm - 1, sd);
  const dayDiff = Math.round((slotUtc - todayUtc) / 86400000);

  if (dayDiff < 0) return false;
  if (dayDiff > 1) return true;

  const minutesUntilSlot = dayDiff * 1440 + slotMinutes - nowParts.minutesOfDay;
  if (minLeadMinutes <= 0) {
    return minutesUntilSlot > 0;
  }
  return minutesUntilSlot >= minLeadMinutes;
}

function resolveOperatingIntervalsForDate(
  dateIso: string,
  daySchedules: DayScheduleConfig[] = [],
  dateOverrides: DateScheduleOverride[] = []
): { isClosed: boolean; intervals: TimeWindowMinutes[] } {
  const toWindows = (rawList: ScheduleInterval[]): TimeWindowMinutes[] => {
    const out: TimeWindowMinutes[] = [];
    for (const item of rawList) {
      const s = timeStringToMinutes(item.openTime);
      const e = timeStringToMinutes(item.closeTime);
      if (s !== null && e !== null && e > s) {
        out.push({
          startMinutes: s,
          endMinutes: e,
          startTime: minutesToTimeString(s),
          endTime: minutesToTimeString(e),
          durationMinutes: e - s
        });
      }
    }
    return out.sort((a, b) => a.startMinutes - b.startMinutes);
  };

  const override = dateOverrides.find(o => normalizeCanonicalAppointmentDate(o.date) === dateIso);
  if (override) {
    if (!override.isOpen) return { isClosed: true, intervals: [] };
    const wins = toWindows(override.intervals || []);
    return { isClosed: wins.length === 0, intervals: wins };
  }

  const probe = new Date(`${dateIso}T12:00:00Z`);
  if (Number.isNaN(probe.getTime())) {
    return { isClosed: false, intervals: toWindows([{ openTime: '08:00', closeTime: '19:30' }]) };
  }
  const weekdayKey = WEEKDAY_KEYS[probe.getUTCDay()];
  const dayConfig = daySchedules.find(d => String(d.dayKey || '').toLowerCase() === weekdayKey);
  if (dayConfig) {
    if (!dayConfig.isOpen) return { isClosed: true, intervals: [] };
    const rawIntervals = Array.isArray(dayConfig.intervals) && dayConfig.intervals.length > 0
      ? dayConfig.intervals
      : [{ openTime: dayConfig.openTime, closeTime: dayConfig.closeTime }];
    const wins = toWindows(rawIntervals);
    return { isClosed: wins.length === 0, intervals: wins };
  }

  // Fallback when schedule settings are not loaded yet
  return {
    isClosed: false,
    intervals: toWindows([{ openTime: '08:00', closeTime: '19:30' }])
  };
}

function resolveAppointmentDurationMinutes(
  apt: Appointment,
  services: Service[] = [],
  addons: FinishingAddon[] = []
): number {
  const mainService =
    (apt.serviceId ? services.find(s => s.id === apt.serviceId) : undefined) ||
    services.find(s => s.title.trim().toLowerCase() === String(apt.serviceTitle || '').split(/\s*\+\s*/)[0]?.trim().toLowerCase());

  if (mainService) {
    const addIds = Array.isArray(apt.additionalServiceIds) ? apt.additionalServiceIds : [];
    const selectedAddons: FinishingAddon[] = [];
    const selectedServices: Service[] = [];
    for (const rawId of addIds) {
      const lower = String(rawId || '').trim().toLowerCase();
      const addon = addons.find(a => a.id.toLowerCase() === lower || a.legacyIds?.some(l => l.toLowerCase() === lower));
      if (addon) {
        selectedAddons.push(addon);
        continue;
      }
      const svc = services.find(s => s.id.toLowerCase() === lower);
      if (svc) selectedServices.push(svc);
    }
    const calc = calculateProcedureDuration(mainService, selectedServices, selectedAddons);
    if (calc.isValid && calc.totalMinutes && calc.totalMinutes > 0) {
      return calc.totalMinutes;
    }
  }

  const parsed = parseDurationMinutes(apt.serviceDuration);
  return parsed && parsed > 0 ? parsed : 60;
}

function subtractOccupiedIntervals(
  operating: TimeWindowMinutes[],
  occupied: Array<{ startMinutes: number; endMinutes: number }>
): TimeWindowMinutes[] {
  let free: Array<{ startMinutes: number; endMinutes: number }> = operating.map(w => ({
    startMinutes: w.startMinutes,
    endMinutes: w.endMinutes
  }));

  for (const occ of occupied) {
    const nextFree: Array<{ startMinutes: number; endMinutes: number }> = [];
    for (const seg of free) {
      if (occ.endMinutes <= seg.startMinutes || occ.startMinutes >= seg.endMinutes) {
        nextFree.push(seg);
      } else {
        if (occ.startMinutes > seg.startMinutes) {
          nextFree.push({ startMinutes: seg.startMinutes, endMinutes: occ.startMinutes });
        }
        if (occ.endMinutes < seg.endMinutes) {
          nextFree.push({ startMinutes: occ.endMinutes, endMinutes: seg.endMinutes });
        }
      }
    }
    free = nextFree;
  }

  return free
    .filter(seg => seg.endMinutes - seg.startMinutes >= 15)
    .sort((a, b) => a.startMinutes - b.startMinutes)
    .map(seg => ({
      startMinutes: seg.startMinutes,
      endMinutes: seg.endMinutes,
      startTime: minutesToTimeString(seg.startMinutes),
      endTime: minutesToTimeString(seg.endMinutes),
      durationMinutes: seg.endMinutes - seg.startMinutes
    }));
}

/**
 * Calcula a linha do tempo do dia selecionado: janelas de funcionamento, atendimentos/bloqueios ocupados,
 * janelas livres e sequência clicável de horários disponíveis (intervalos de 30 min).
 */
export function computeDayAvailabilitySummary(params: {
  dateIso: string;
  appointments: Appointment[];
  daySchedules?: DayScheduleConfig[];
  dateOverrides?: DateScheduleOverride[];
  services?: Service[];
  addons?: FinishingAddon[];
  now?: Date;
  slotStepMinutes?: number;
}): DayAvailabilitySummary {
  const {
    dateIso,
    appointments = [],
    daySchedules = [],
    dateOverrides = [],
    services = [],
    addons = [],
    now = new Date(),
    slotStepMinutes = 30
  } = params;

  const { isClosed, intervals: operatingWindows } = resolveOperatingIntervalsForDate(dateIso, daySchedules, dateOverrides);
  const dayItems = appointments.filter(
    a => a.status !== 'cancelado' && a.status !== 'teste_sistema' && areDatesEqual(a.date, dateIso)
  );
  const isAllDayBlocked = dayItems.some(a => isAllDayCalendarBlock(a));

  const occupiedSlots: OccupiedSlotSummary[] = [];
  for (const apt of dayItems) {
    if (apt.status === 'bloqueado') {
      if (isAllDayCalendarBlock(apt)) {
        occupiedSlots.push({
          id: apt.id,
          kind: 'block',
          label: apt.clientName || 'Dia Bloqueado',
          serviceTitle: apt.serviceTitle || 'Dia Inteiro',
          status: apt.status,
          startMinutes: 0,
          endMinutes: 23 * 60 + 59,
          startTime: '00:00',
          endTime: '23:59',
          durationMinutes: 24 * 60,
          appointment: apt
        });
      } else {
        const range = parseBlockTimeRange(apt.time);
        const s = timeStringToMinutes(range.startTime);
        const e = timeStringToMinutes(range.endTime);
        if (s !== null && e !== null && e > s) {
          occupiedSlots.push({
            id: apt.id,
            kind: 'block',
            label: apt.clientName || 'Horário Bloqueado',
            serviceTitle: apt.serviceTitle || 'Bloqueio',
            status: apt.status,
            startMinutes: s,
            endMinutes: e,
            startTime: minutesToTimeString(s),
            endTime: minutesToTimeString(e),
            durationMinutes: e - s,
            appointment: apt
          });
        }
      }
      continue;
    }

    const start = timeStringToMinutes(apt.time);
    if (start === null) continue;
    const duration = resolveAppointmentDurationMinutes(apt, services, addons);
    const end = Math.min(23 * 60 + 59, start + duration);
    occupiedSlots.push({
      id: apt.id,
      kind: 'appointment',
      label: apt.clientName,
      serviceTitle: apt.serviceTitle,
      status: apt.status,
      startMinutes: start,
      endMinutes: end,
      startTime: minutesToTimeString(start),
      endTime: minutesToTimeString(end),
      durationMinutes: end - start,
      appointment: apt
    });
  }

  occupiedSlots.sort((a, b) => a.startMinutes - b.startMinutes);

  const freeWindows = isClosed || isAllDayBlocked
    ? []
    : subtractOccupiedIntervals(operatingWindows, occupiedSlots);

  const nowParts = getSaoPauloNowParts(now);
  const isToday = dateIso === nowParts.dateIso;
  const isPastDay = dateIso < nowParts.dateIso;

  const availableStartSlots: AvailableStartSlot[] = [];
  if (!isPastDay) {
    for (const win of freeWindows) {
      let cursor = win.startMinutes;
      // Align cursor to next step if today and window started in the past
      if (isToday && cursor < nowParts.minutesOfDay) {
        cursor = Math.ceil(nowParts.minutesOfDay / slotStepMinutes) * slotStepMinutes;
      }
      while (cursor + 30 <= win.endMinutes) {
        availableStartSlots.push({
          time: minutesToTimeString(cursor),
          startMinutes: cursor,
          freeUntil: win.endTime,
          freeDurationMinutes: win.endMinutes - cursor
        });
        cursor += slotStepMinutes;
      }
    }
  }

  const totalFreeMinutes = freeWindows.reduce((acc, w) => acc + w.durationMinutes, 0);

  // Next real appointment on this selected day
  const clientOccupied = occupiedSlots.filter(o => o.kind === 'appointment');
  let nextOnDay: DayAvailabilitySummary['nextAppointmentOnDay'] = null;
  const candidateOnDay = isToday
    ? clientOccupied.find(o => o.endMinutes > nowParts.minutesOfDay)
    : clientOccupied[0];

  if (candidateOnDay) {
    const freeBefore = freeWindows
      .filter(w => w.endMinutes <= candidateOnDay.startMinutes)
      .reduce((acc, w) => acc + w.durationMinutes, 0);
    let countdownLabel = '';
    if (isToday) {
      if (nowParts.minutesOfDay >= candidateOnDay.startMinutes && nowParts.minutesOfDay < candidateOnDay.endMinutes) {
        countdownLabel = `Em atendimento agora (termina às ${candidateOnDay.endTime})`;
      } else {
        const diff = candidateOnDay.startMinutes - nowParts.minutesOfDay;
        countdownLabel = `Faltam ${formatMinutesDurationPtBr(diff)} para iniciar (${candidateOnDay.startTime})`;
      }
    } else if (isPastDay) {
      countdownLabel = `Atendimento realizado às ${candidateOnDay.startTime}–${candidateOnDay.endTime}`;
    } else {
      countdownLabel = freeBefore > 0
        ? `${formatMinutesDurationPtBr(freeBefore)} livres antes de ${candidateOnDay.label} (${candidateOnDay.startTime})`
        : `Primeiro atendimento do dia às ${candidateOnDay.startTime}`;
    }

    nextOnDay = {
      appointment: candidateOnDay.appointment,
      startTime: candidateOnDay.startTime,
      endTime: candidateOnDay.endTime,
      freeMinutesBefore: freeBefore,
      countdownLabel
    };
  }

  return {
    dateIso,
    isClosedDay: isClosed,
    isAllDayBlocked,
    operatingWindows,
    occupiedSlots,
    freeWindows,
    availableStartSlots,
    totalFreeMinutes,
    nextAppointmentOnDay: nextOnDay
  };
}

/**
 * Encontra o próximo atendimento futuro global a partir de `now` (fuso America/Sao_Paulo)
 * para mostrar quanto tempo falta para a próxima cliente (mesmo que seja amanhã ou na segunda).
 */
export function computeNextUpcomingAppointmentCountdown(params: {
  appointments: Appointment[];
  services?: Service[];
  addons?: FinishingAddon[];
  now?: Date;
}): GlobalNextAppointmentCountdown | null {
  const { appointments = [], services = [], addons = [], now = new Date() } = params;
  const nowParts = getSaoPauloNowParts(now);

  const toAbsoluteMinutes = (dateIso: string, minutesOfDay: number): number => {
    const [y, m, d] = dateIso.split('-').map(Number);
    const utcDayMs = Date.UTC(y, m - 1, d);
    return Math.floor(utcDayMs / 60000) + minutesOfDay;
  };
  const nowAbs = toAbsoluteMinutes(nowParts.dateIso, nowParts.minutesOfDay);

  const activeBookings = appointments.filter(
    apt => apt && apt.status !== 'cancelado' && apt.status !== 'bloqueado' && apt.status !== 'teste_sistema'
  );
  const grouped = groupAppointmentsIntoCombos(activeBookings, services, addons);

  let best: {
    appointment: Appointment;
    dateIso: string;
    startTime: string;
    endTime: string;
    startAbs: number;
    endAbs: number;
  } | null = null;

  for (const group of grouped) {
    const dateIso = group.dateIso || normalizeCanonicalAppointmentDate(group.date);
    const startMins = timeStringToMinutes(group.startTime);
    if (!dateIso || startMins === null) continue;
    const duration =
      group.totalDurationMinutes && group.totalDurationMinutes > 0
        ? group.totalDurationMinutes
        : resolveAppointmentDurationMinutes(group.primary, services, addons);
    const endMins = Math.min(23 * 60 + 59, startMins + duration);
    const startAbs = toAbsoluteMinutes(dateIso, startMins);
    const endAbs = toAbsoluteMinutes(dateIso, endMins);
    if (endAbs <= nowAbs) continue;
    if (!best || startAbs < best.startAbs) {
      best = {
        appointment: group.syntheticAppointment,
        dateIso,
        startTime: minutesToTimeString(startMins),
        endTime: minutesToTimeString(endMins),
        startAbs,
        endAbs
      };
    }
  }

  if (!best) return null;

  const isInProgress = nowAbs >= best.startAbs && nowAbs < best.endAbs;
  const minutesUntilStart = Math.max(0, best.startAbs - nowAbs);
  const minutesRemainingIfInProgress = isInProgress ? Math.max(0, best.endAbs - nowAbs) : 0;
  const dateBR = best.dateIso.split('-').reverse().join('/');
  const isToday = best.dateIso === nowParts.dateIso;

  const headline = isInProgress
    ? `Em atendimento agora: ${best.appointment.clientName} (até ${best.endTime})`
    : `Faltam ${formatMinutesDurationPtBr(minutesUntilStart)} para ${best.appointment.clientName}`;

  const detail = isInProgress
    ? `Restam ${formatMinutesDurationPtBr(minutesRemainingIfInProgress)} • ${best.appointment.serviceTitle}`
    : `${isToday ? 'Hoje' : dateBR} às ${best.startTime} (até ${best.endTime}) • ${best.appointment.serviceTitle}`;

  return {
    appointment: best.appointment,
    dateIso: best.dateIso,
    startTime: best.startTime,
    endTime: best.endTime,
    isInProgress,
    minutesUntilStart,
    minutesRemainingIfInProgress,
    headline,
    detail
  };
}
