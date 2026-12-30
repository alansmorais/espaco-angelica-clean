import type { Appointment, FinishingAddon, Service } from '../types.ts';
import {
  formatBRL,
  normalizeCanonicalAppointmentDate,
  normalizeCanonicalAppointmentTime
} from './notificationTemplates.ts';
import {
  calculateEndTime,
  calculateProcedureDuration,
  formatDurationMinutes,
  minutesToTime,
  parseDurationMinutes,
  timeToMinutes
} from './durationService.ts';
import { resolveAppointmentFinancialSummary } from './appointmentPriceService.ts';
import { normalizeClientPhoneKey } from './clientReconciliationService.ts';
import { resolveAppointmentProfessionalId } from './professionalService.ts';

export interface ComboProcedureItem {
  appointment: Appointment;
  title: string;
  startTime: string;
  endTime: string | null;
  durationMinutes: number | null;
  durationFormatted: string;
  totalPrice: number | null;
  totalPriceFormatted: string | null;
  depositAmount: number;
  depositFormatted: string;
}

export interface AppointmentComboGroup {
  /** Deterministic key for React keys and selection state (primary appointment's id) */
  id: string;
  /** Primary (earliest) appointment in the combo */
  primary: Appointment;
  /** All appointments in the combo, sorted chronologically by start time */
  appointments: Appointment[];
  /** True when 2+ consecutive appointment rows were grouped into a single combo */
  isCombo: boolean;
  /** Total number of procedures across the combo */
  procedureCount: number;
  /** Combined service title e.g. "Axilas + Perna Completa + Virilha Completa + Barriga" */
  combinedServiceTitle: string;
  /** Individual procedure items in chronological order */
  procedures: ComboProcedureItem[];
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
  date: string;
  dateIso: string;
  /** Start time of earliest procedure (HH:mm) */
  startTime: string;
  /** End time of latest procedure (HH:mm), e.g. "09:15" */
  endTime: string | null;
  /** Human-readable time range e.g. "07:00 às 09:15" or "07:00" */
  timeRangeLabel: string;
  /** Total duration across all procedures in minutes */
  totalDurationMinutes: number | null;
  /** Formatted total duration e.g. "2h 15min" */
  totalDurationFormatted: string;
  /** Summed total price across all procedures */
  totalPrice: number | null;
  totalPriceFormatted: string | null;
  /** Summed original price before discounts (when any discount exists) */
  originalPrice: number | null;
  originalPriceFormatted: string | null;
  /** Summed discount amount */
  discountAmount: number;
  discountFormatted: string | null;
  hasDiscount: boolean;
  /** Summed Pix deposit amount */
  totalDepositAmount: number;
  totalDepositFormatted: string;
  /** Summed remaining balance */
  remainingAmount: number | null;
  remainingFormatted: string | null;
  /** Resolved payment mode for the combo */
  paymentMode: 'sinal_40' | 'pre_pagamento_100';
  status: Appointment['status'];
  depositStatus: Appointment['depositStatus'];
  /** Virtual combined Appointment object for unified WhatsApp / Gmail / ledger usage */
  syntheticAppointment: Appointment;
}

export interface GroupComboOptions {
  /** Maximum gap in minutes between the end of one procedure and start of the next (default: 15) */
  maxGapMinutes?: number;
}

function normalizeClientNameKey(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSameComboClient(a: Appointment, b: Appointment): boolean {
  const phoneA = normalizeClientPhoneKey(a.clientPhone || '');
  const phoneB = normalizeClientPhoneKey(b.clientPhone || '');
  const nameA = normalizeClientNameKey(a.clientName);
  const nameB = normalizeClientNameKey(b.clientName);

  const phonesComparable = phoneA.length >= 8 && phoneB.length >= 8;
  if (phonesComparable) {
    const phonesMatch = phoneA === phoneB || phoneA.slice(-8) === phoneB.slice(-8);
    if (!phonesMatch) return false;
    if (!nameA || !nameB) return true;
    return nameA === nameB || nameA.startsWith(nameB) || nameB.startsWith(nameA);
  }

  return Boolean(nameA && nameB && nameA === nameB);
}

export function getComboStatusBucket(apt: Appointment): string {
  if (!apt) return 'other';
  if (apt.status === 'bloqueado' || apt.status === 'cancelado' || apt.status === 'teste_sistema') {
    return apt.status;
  }
  if (apt.status === 'concluido') return 'concluido';
  const isConfirmed = apt.status === 'confirmado' || apt.depositStatus === 'liquidado';
  const isPending = !isConfirmed && (apt.status === 'pendente_pix' || apt.depositStatus === 'pendente');
  if (isPending) return 'pending';
  if (isConfirmed) return 'confirmado';
  return String(apt.status || 'other');
}

/**
 * Resolve a duração oficial (em minutos) de um agendamento individual usando o catálogo oficial
 * (incluindo adicionais) e fazendo fallback para `apt.serviceDuration` vindo do servidor.
 */
export function resolveSingleAppointmentDurationMinutes(
  apt: Appointment,
  services: Service[] = [],
  addons: FinishingAddon[] = []
): number | null {
  const mainTitle = String(apt.serviceTitle || '').split(/\s*\+\s*/)[0]?.trim().toLowerCase();
  const mainService =
    (apt.serviceId ? services.find(s => s.id.toLowerCase() === apt.serviceId!.trim().toLowerCase()) : undefined) ||
    (mainTitle ? services.find(s => s.title.trim().toLowerCase() === mainTitle) : undefined);

  if (mainService) {
    const addIds = Array.isArray(apt.additionalServiceIds) ? apt.additionalServiceIds : [];
    const selectedAddons: FinishingAddon[] = [];
    const selectedServices: Service[] = [];
    for (const rawId of addIds) {
      const lower = String(rawId || '').trim().toLowerCase();
      if (!lower) continue;
      const addon = addons.find(
        a => a.id.toLowerCase() === lower || a.legacyIds?.some(l => l.toLowerCase() === lower)
      );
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
  return parsed && parsed > 0 ? parsed : null;
}

function buildComboGroup(
  cluster: Appointment[],
  services: Service[],
  addons: FinishingAddon[]
): AppointmentComboGroup {
  const sorted = [...cluster].sort((a, b) => {
    const mA = timeToMinutes(normalizeCanonicalAppointmentTime(a.time)) ?? 0;
    const mB = timeToMinutes(normalizeCanonicalAppointmentTime(b.time)) ?? 0;
    if (mA !== mB) return mA - mB;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const primary = sorted[0];
  const dateIso = normalizeCanonicalAppointmentDate(primary.date);
  const startTime = normalizeCanonicalAppointmentTime(primary.time) || String(primary.time || '').trim();
  const startMinutes = timeToMinutes(startTime);

  const procedures: ComboProcedureItem[] = [];
  let sumDuration = 0;
  let allDurationsKnown = true;
  let maxEndMinutes: number | null = null;

  let sumTotalPrice = 0;
  let hasAnyTotalPrice = false;
  let sumOriginalPrice = 0;
  let hasAnyOriginalPrice = false;
  let sumDiscount = 0;
  let sumDeposit = 0;
  let procedureCount = 0;

  for (const apt of sorted) {
    const itemStart = normalizeCanonicalAppointmentTime(apt.time) || String(apt.time || '').trim();
    const itemStartMin = timeToMinutes(itemStart);
    const durMin = resolveSingleAppointmentDurationMinutes(apt, services, addons);
    const itemEnd = durMin && itemStart ? calculateEndTime(itemStart, durMin) : null;

    if (durMin && durMin > 0) {
      sumDuration += durMin;
      if (itemStartMin !== null) {
        const endMin = itemStartMin + durMin;
        maxEndMinutes = maxEndMinutes === null ? endMin : Math.max(maxEndMinutes, endMin);
      }
    } else {
      allDurationsKnown = false;
    }

    const fin = resolveAppointmentFinancialSummary(apt, services, addons);
    if (fin.totalPrice !== null && fin.totalPrice > 0) {
      sumTotalPrice += fin.totalPrice;
      hasAnyTotalPrice = true;
    }
    if (fin.originalPrice !== null && fin.originalPrice > 0) {
      sumOriginalPrice += fin.originalPrice;
      hasAnyOriginalPrice = true;
    } else if (fin.totalPrice !== null && fin.totalPrice > 0) {
      sumOriginalPrice += fin.totalPrice;
      hasAnyOriginalPrice = true;
    }
    sumDiscount += fin.discountAmount || 0;
    sumDeposit += fin.depositAmount || 0;

    const cleanTitle = String(apt.serviceTitle || '').trim();
    const titleParts = cleanTitle
      ? cleanTitle.split(/\s*\+\s*/).map(p => p.trim()).filter(Boolean)
      : [];
    procedureCount += Math.max(1, titleParts.length);

    procedures.push({
      appointment: apt,
      title: cleanTitle || 'Procedimento',
      startTime: itemStart,
      endTime: itemEnd,
      durationMinutes: durMin,
      durationFormatted: durMin ? formatDurationMinutes(durMin) : String(apt.serviceDuration || '').trim(),
      totalPrice: fin.totalPrice,
      totalPriceFormatted: fin.totalFormatted,
      depositAmount: fin.depositAmount,
      depositFormatted: fin.depositFormatted
    });
  }

  const totalDurationMinutes = sumDuration > 0
    ? (allDurationsKnown ? sumDuration : sumDuration)
    : null;
  const totalDurationFormatted = totalDurationMinutes
    ? formatDurationMinutes(totalDurationMinutes)
    : String(primary.serviceDuration || '').trim();

  const endTime = maxEndMinutes !== null
    ? minutesToTime(maxEndMinutes)
    : (startMinutes !== null && totalDurationMinutes ? minutesToTime(startMinutes + totalDurationMinutes) : null);

  const timeRangeLabel = startTime && endTime ? `${startTime} às ${endTime}` : startTime;

  const combinedServiceTitle = sorted
    .map(a => String(a.serviceTitle || '').trim())
    .filter(Boolean)
    .join(' + ');

  const roundedTotal = hasAnyTotalPrice ? Math.round(sumTotalPrice * 100) / 100 : null;
  const roundedOriginal = hasAnyOriginalPrice ? Math.round(sumOriginalPrice * 100) / 100 : null;
  const roundedDiscount = Math.round(sumDiscount * 100) / 100;
  const roundedDeposit = Math.round(sumDeposit * 100) / 100;
  const hasDiscount = roundedDiscount > 0.009 || (
    roundedTotal !== null &&
    roundedOriginal !== null &&
    roundedOriginal - roundedTotal > 0.009
  );
  const remainingAmount = roundedTotal !== null
    ? Math.max(0, Math.round((roundedTotal - roundedDeposit) * 100) / 100)
    : null;

  const allFullPrepayment =
    sorted.every(a => a.paymentMode === 'pre_pagamento_100') ||
    (roundedTotal !== null && roundedTotal > 0 && Math.abs(roundedDeposit - roundedTotal) <= 0.01);
  const paymentMode: 'sinal_40' | 'pre_pagamento_100' = allFullPrepayment
    ? 'pre_pagamento_100'
    : 'sinal_40';

  const bestName = sorted.reduce(
    (longest, apt) => (String(apt.clientName || '').trim().length > longest.length ? String(apt.clientName || '').trim() : longest),
    String(primary.clientName || '').trim()
  );
  const bestPhone = sorted.find(a => String(a.clientPhone || '').trim())?.clientPhone || primary.clientPhone || '';
  const bestEmail = sorted.find(a => String(a.clientEmail || '').trim())?.clientEmail || primary.clientEmail;
  const bestReceipt = sorted.find(a => String(a.receiptFileName || '').trim())?.receiptFileName || primary.receiptFileName;

  const uniqueNotes = Array.from(
    new Set(sorted.map(a => String(a.notes || '').trim()).filter(Boolean))
  ).join(' • ');

  const syntheticAppointment: Appointment = {
    ...primary,
    clientName: bestName,
    clientPhone: bestPhone,
    clientEmail: bestEmail,
    serviceTitle: combinedServiceTitle || primary.serviceTitle,
    servicePrice: roundedTotal !== null ? `R$ ${formatBRL(roundedTotal)}` : primary.servicePrice,
    totalPrice: roundedTotal ?? primary.totalPrice,
    originalPrice: hasDiscount && roundedOriginal !== null ? roundedOriginal : primary.originalPrice,
    discountAmount: roundedDiscount > 0 ? roundedDiscount : primary.discountAmount,
    serviceDuration: totalDurationFormatted || primary.serviceDuration,
    date: primary.date,
    time: startTime || primary.time,
    depositAmount: roundedDeposit,
    paymentMode,
    receiptFileName: bestReceipt,
    notes: uniqueNotes || primary.notes,
    whatsappStatus: sorted.every(a => a.whatsappStatus === 'enviado')
      ? 'enviado'
      : sorted.find(a => a.whatsappStatus)?.whatsappStatus,
    whatsappSentAt: sorted.find(a => a.whatsappSentAt)?.whatsappSentAt,
    gmailStatus: sorted.every(a => a.gmailStatus === 'enviado')
      ? 'enviado'
      : sorted.find(a => a.gmailStatus)?.gmailStatus
  };

  return {
    id: primary.id,
    primary,
    appointments: sorted,
    isCombo: sorted.length > 1,
    procedureCount,
    combinedServiceTitle: combinedServiceTitle || primary.serviceTitle,
    procedures,
    clientName: bestName,
    clientPhone: bestPhone,
    clientEmail: bestEmail,
    date: primary.date,
    dateIso,
    startTime,
    endTime,
    timeRangeLabel,
    totalDurationMinutes,
    totalDurationFormatted,
    totalPrice: roundedTotal,
    totalPriceFormatted: roundedTotal !== null ? `R$ ${formatBRL(roundedTotal)}` : null,
    originalPrice: hasDiscount ? roundedOriginal : null,
    originalPriceFormatted: hasDiscount && roundedOriginal !== null ? `R$ ${formatBRL(roundedOriginal)}` : null,
    discountAmount: roundedDiscount,
    discountFormatted: roundedDiscount > 0 ? `R$ ${formatBRL(roundedDiscount)}` : null,
    hasDiscount,
    totalDepositAmount: roundedDeposit,
    totalDepositFormatted: `R$ ${formatBRL(roundedDeposit)}`,
    remainingAmount,
    remainingFormatted: remainingAmount !== null ? `R$ ${formatBRL(remainingAmount)}` : null,
    paymentMode,
    status: primary.status,
    depositStatus: primary.depositStatus,
    syntheticAppointment
  };
}

/**
 * Agrupa agendamentos consecutivos da mesma cliente no mesmo dia (e mesmo status)
 * em um único Combo, mostrando o nome 1 vez só, todos os procedimentos e a duração total.
 * Bloqueios, cancelados e testes nunca são agrupados.
 */
export function groupAppointmentsIntoCombos(
  appointments: Appointment[] = [],
  services: Service[] = [],
  addons: FinishingAddon[] = [],
  options: GroupComboOptions = {}
): AppointmentComboGroup[] {
  const maxGapMinutes = options.maxGapMinutes ?? 15;
  const passthrough: Appointment[] = [];
  const buckets = new Map<string, Appointment[]>();

  for (const apt of appointments) {
    if (!apt) continue;
    if (apt.status === 'bloqueado' || apt.status === 'cancelado' || apt.status === 'teste_sistema') {
      passthrough.push(apt);
      continue;
    }
    const dateIso = normalizeCanonicalAppointmentDate(apt.date);
    const startMin = timeToMinutes(normalizeCanonicalAppointmentTime(apt.time));
    if (!dateIso || startMin === null) {
      passthrough.push(apt);
      continue;
    }
    const profKey = resolveAppointmentProfessionalId(apt);
    const key = `${profKey}::${dateIso}::${getComboStatusBucket(apt)}`;
    const list = buckets.get(key) || [];
    list.push(apt);
    buckets.set(key, list);
  }

  const groups: AppointmentComboGroup[] = [];

  for (const bucketItems of buckets.values()) {
    const sorted = [...bucketItems].sort((a, b) => {
      const mA = timeToMinutes(normalizeCanonicalAppointmentTime(a.time)) ?? 0;
      const mB = timeToMinutes(normalizeCanonicalAppointmentTime(b.time)) ?? 0;
      if (mA !== mB) return mA - mB;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    interface OpenCluster {
      items: Appointment[];
      startMin: number;
      endMin: number | null;
    }

    const clusters: OpenCluster[] = [];

    for (const apt of sorted) {
      const aptStart = timeToMinutes(normalizeCanonicalAppointmentTime(apt.time)) ?? 0;
      const aptDur = resolveSingleAppointmentDurationMinutes(apt, services, addons);
      const aptEnd = aptDur ? aptStart + aptDur : null;

      let matchedCluster: OpenCluster | null = null;
      for (let i = clusters.length - 1; i >= 0; i--) {
        const candidate = clusters[i];
        if (!isSameComboClient(candidate.items[0], apt)) continue;
        if (candidate.endMin !== null) {
          if (aptStart >= candidate.startMin && aptStart <= candidate.endMin + maxGapMinutes) {
            matchedCluster = candidate;
            break;
          }
        } else if (aptStart === candidate.startMin) {
          matchedCluster = candidate;
          break;
        }
      }

      if (matchedCluster) {
        matchedCluster.items.push(apt);
        if (aptEnd !== null) {
          matchedCluster.endMin = matchedCluster.endMin === null
            ? aptEnd
            : Math.max(matchedCluster.endMin, aptEnd);
        }
      } else {
        clusters.push({
          items: [apt],
          startMin: aptStart,
          endMin: aptEnd
        });
      }
    }

    for (const cluster of clusters) {
      groups.push(buildComboGroup(cluster.items, services, addons));
    }
  }

  for (const apt of passthrough) {
    groups.push(buildComboGroup([apt], services, addons));
  }

  groups.sort((a, b) => {
    const dateCmp = a.dateIso.localeCompare(b.dateIso);
    if (dateCmp !== 0) return dateCmp;
    const mA = timeToMinutes(a.startTime) ?? 9999;
    const mB = timeToMinutes(b.startTime) ?? 9999;
    if (mA !== mB) return mA - mB;
    return a.id.localeCompare(b.id);
  });

  return groups;
}

/**
 * Recalcula data e horários encadeados de todos os procedimentos de um combo
 * ao reagendar o combo inteiro para uma nova data/horário inicial.
 */
export function buildRescheduledComboAppointments(
  group: AppointmentComboGroup,
  newDate: string,
  newStartTime: string
): Appointment[] {
  const cleanDate = newDate.trim() || group.date;
  const cleanStart = normalizeCanonicalAppointmentTime(newStartTime) || newStartTime.trim() || group.startTime;
  const baseStartMin = timeToMinutes(cleanStart);
  const origBaseMin = timeToMinutes(group.startTime);

  let cursorMin = baseStartMin;

  return group.procedures.map((proc, index) => {
    let targetTime = cleanStart;
    if (index > 0 && baseStartMin !== null) {
      if (cursorMin !== null) {
        targetTime = minutesToTime(cursorMin) || cleanStart;
      } else if (origBaseMin !== null) {
        const procOrigMin = timeToMinutes(proc.startTime);
        if (procOrigMin !== null) {
          targetTime = minutesToTime(baseStartMin + Math.max(0, procOrigMin - origBaseMin)) || cleanStart;
        }
      }
    }

    if (cursorMin !== null) {
      if (proc.durationMinutes && proc.durationMinutes > 0) {
        cursorMin += proc.durationMinutes;
      } else if (index + 1 < group.procedures.length) {
        const curOrig = timeToMinutes(proc.startTime);
        const nextOrig = timeToMinutes(group.procedures[index + 1].startTime);
        if (curOrig !== null && nextOrig !== null && nextOrig > curOrig) {
          cursorMin += nextOrig - curOrig;
        }
      }
    }

    return {
      ...proc.appointment,
      date: cleanDate,
      time: targetTime
    };
  });
}
