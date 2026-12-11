import type { Appointment, FinishingAddon, Service } from '../types.ts';
import { normalizeCanonicalAppointmentDate } from './notificationTemplates.ts';
import { resolveAppointmentFinancialSummary } from './appointmentPriceService.ts';
import { groupAppointmentsIntoCombos } from './appointmentComboService.ts';

/**
 * Data oficial de corte contábil aprovada pela Angélica.
 * Registros anteriores a 01/12/2026 permanecem intactos no histórico da planilha,
 * mas não entram na contabilidade padrão de faturamento.
 */
export const OFFICIAL_ACCOUNTING_START_DATE = '2026-12-01';
export const DEFAULT_FINANCIAL_PERIOD = '2026-12';

export type FinancialPeriodOption = {
  key: string;
  label: string;
};

export interface FinancialLedgerItem {
  appointment: Appointment;
  dateIso: string;
  totalPrice: number;
  originalPrice: number | null;
  discountAmount: number;
  depositAmount: number;
  remainingAmount: number;
  isConfirmedRevenue: boolean;
  isPendingPix: boolean;
}

export interface FinancialPeriodSummary {
  periodKey: string;
  periodLabel: string;
  cutoffDate: string;
  /** Soma do valor real total (já aplicando descontos/pacotes) dos agendamentos confirmados/concluídos */
  confirmedTotalRevenue: number;
  /** Soma de sinais Pix já liquidados/confirmados no período */
  receivedDepositsRevenue: number;
  /** Saldo restante a receber no dia do atendimento (confirmedTotalRevenue - receivedDepositsRevenue) */
  remainingConfirmedBalance: number;
  /** Valor total previsto dos agendamentos pendentes de conferência Pix */
  pendingTotalRevenue: number;
  /** Soma de sinais aguardando conferência Pix */
  pendingDepositsRevenue: number;
  /** Soma total de descontos de pacotes aplicados no período */
  totalDiscountsGiven: number;
  confirmedCount: number;
  pendingCount: number;
  totalActiveCount: number;
  averageTicket: number;
  /** Quantidade de registros válidos anteriores a 01/12/2026 preservados fora da soma oficial */
  excludedPreCutoffCount: number;
  items: FinancialLedgerItem[];
}

const MONTH_NAMES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

export function formatMonthKeyPtBr(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const monthIdx = Number(match[2]) - 1;
  return `${MONTH_NAMES_PT[monthIdx] || match[2]} ${match[1]}`;
}

export function extractAppointmentIsoDate(rawDate?: string): string {
  return normalizeCanonicalAppointmentDate(rawDate);
}

/**
 * Retorna true apenas se a data do agendamento for igual ou posterior à data oficial
 * de corte contábil (01/12/2026). Nada anterior a essa data entra na contabilidade.
 */
export function isOnOrAfterAccountingCutoff(
  rawDate?: string,
  cutoffDate: string = OFFICIAL_ACCOUNTING_START_DATE
): boolean {
  const iso = extractAppointmentIsoDate(rawDate);
  return Boolean(iso && iso >= cutoffDate);
}

export function buildAvailableFinancialPeriods(
  appointments: Appointment[],
  cutoffDate: string = OFFICIAL_ACCOUNTING_START_DATE
): FinancialPeriodOption[] {
  const cutoffMonth = cutoffDate.slice(0, 7);
  const monthSet = new Set<string>([cutoffMonth]);

  for (const apt of appointments) {
    if (!apt || apt.status === 'cancelado' || apt.status === 'teste_sistema' || apt.status === 'bloqueado') continue;
    const iso = extractAppointmentIsoDate(apt.date);
    if (iso && iso >= cutoffDate) {
      monthSet.add(iso.slice(0, 7));
    }
  }

  const sortedMonths = Array.from(monthSet).sort((a, b) => a.localeCompare(b));
  const options: FinancialPeriodOption[] = sortedMonths.map(key => ({
    key,
    label: `${formatMonthKeyPtBr(key)}${key === cutoffMonth ? ' (a partir de 01/12)' : ''}`
  }));

  options.push({
    key: 'from-cutoff',
    label: `Acumulado desde ${cutoffDate.split('-').reverse().join('/')}`
  });

  return options;
}

export function computeFinancialSummary(
  appointments: Appointment[],
  services: Service[] = [],
  addons: FinishingAddon[] = [],
  periodKey: string = DEFAULT_FINANCIAL_PERIOD,
  cutoffDate: string = OFFICIAL_ACCOUNTING_START_DATE,
  professionalFilter: string = 'all'
): FinancialPeriodSummary {
  const normalizedProfFilter = String(professionalFilter || 'all').trim().toLowerCase();
  const activeBookings = appointments.filter(a => {
    if (!a || a.status === 'cancelado' || a.status === 'teste_sistema' || a.status === 'bloqueado') return false;
    if (normalizedProfFilter && normalizedProfFilter !== 'all') {
      const aptProf = String(a.professionalId || 'angelica').trim().toLowerCase();
      return aptProf === normalizedProfFilter;
    }
    return true;
  });

  let excludedPreCutoffCount = 0;
  const periodBookings: Appointment[] = [];

  for (const apt of activeBookings) {
    const dateIso = extractAppointmentIsoDate(apt.date);
    const isBeforeCutoff = !dateIso || dateIso < cutoffDate;
    if (isBeforeCutoff) {
      if (dateIso) excludedPreCutoffCount++;
      // Regra estrita: nada anterior a 01/12/2026 entra na contabilidade.
      continue;
    }

    let inPeriod = false;
    if (periodKey === 'from-cutoff') {
      inPeriod = true;
    } else if (/^\d{4}-\d{2}$/.test(periodKey)) {
      inPeriod = dateIso.startsWith(periodKey);
    } else {
      inPeriod = true;
    }

    if (!inPeriod) continue;
    periodBookings.push(apt);
  }

  const groupedCombos = groupAppointmentsIntoCombos(periodBookings, services, addons);
  const items: FinancialLedgerItem[] = [];

  for (const group of groupedCombos) {
    const apt = group.syntheticAppointment;
    const dateIso = group.dateIso || extractAppointmentIsoDate(apt.date);
    const singleFin = !group.isCombo ? resolveAppointmentFinancialSummary(group.primary, services, addons) : null;
    const resolvedTotal = group.isCombo ? group.totalPrice : singleFin?.totalPrice ?? null;
    const depositAmount = group.isCombo ? group.totalDepositAmount : (singleFin?.depositAmount ?? 0);
    const totalPrice = resolvedTotal !== null && resolvedTotal > 0 ? resolvedTotal : depositAmount;
    const originalPrice = group.isCombo ? group.originalPrice : (singleFin?.originalPrice ?? null);
    const discountAmount = group.isCombo ? group.discountAmount : (singleFin?.discountAmount ?? 0);
    const isConfirmedRevenue =
      group.status === 'confirmado' || group.status === 'concluido' || group.depositStatus === 'liquidado';
    const isPendingPix =
      !isConfirmedRevenue && (group.status === 'pendente_pix' || group.depositStatus === 'pendente');

    items.push({
      appointment: apt,
      dateIso,
      totalPrice: Math.round(totalPrice * 100) / 100,
      originalPrice,
      discountAmount,
      depositAmount,
      remainingAmount: Math.max(0, Math.round((totalPrice - depositAmount) * 100) / 100),
      isConfirmedRevenue,
      isPendingPix
    });
  }

  items.sort((a, b) => {
    const cmpDate = b.dateIso.localeCompare(a.dateIso);
    if (cmpDate !== 0) return cmpDate;
    return String(b.appointment.time || '').localeCompare(String(a.appointment.time || ''));
  });

  let confirmedTotalRevenue = 0;
  let receivedDepositsRevenue = 0;
  let pendingTotalRevenue = 0;
  let pendingDepositsRevenue = 0;
  let totalDiscountsGiven = 0;
  let confirmedCount = 0;
  let pendingCount = 0;

  for (const item of items) {
    totalDiscountsGiven += item.discountAmount;
    if (item.isConfirmedRevenue) {
      confirmedCount++;
      confirmedTotalRevenue += item.totalPrice;
      receivedDepositsRevenue += item.depositAmount;
    } else if (item.isPendingPix) {
      pendingCount++;
      pendingTotalRevenue += item.totalPrice;
      pendingDepositsRevenue += item.depositAmount;
    }
  }

  confirmedTotalRevenue = Math.round(confirmedTotalRevenue * 100) / 100;
  receivedDepositsRevenue = Math.round(receivedDepositsRevenue * 100) / 100;
  pendingTotalRevenue = Math.round(pendingTotalRevenue * 100) / 100;
  pendingDepositsRevenue = Math.round(pendingDepositsRevenue * 100) / 100;
  totalDiscountsGiven = Math.round(totalDiscountsGiven * 100) / 100;

  const remainingConfirmedBalance = Math.max(
    0,
    Math.round((confirmedTotalRevenue - receivedDepositsRevenue) * 100) / 100
  );
  const averageTicket = confirmedCount > 0
    ? Math.round((confirmedTotalRevenue / confirmedCount) * 100) / 100
    : 0;

  const periodLabel =
    periodKey === 'from-cutoff'
      ? `Desde ${cutoffDate.split('-').reverse().join('/')}`
      : /^\d{4}-\d{2}$/.test(periodKey)
      ? formatMonthKeyPtBr(periodKey)
      : `Desde ${cutoffDate.split('-').reverse().join('/')}`;

  return {
    periodKey,
    periodLabel,
    cutoffDate,
    confirmedTotalRevenue,
    receivedDepositsRevenue,
    remainingConfirmedBalance,
    pendingTotalRevenue,
    pendingDepositsRevenue,
    totalDiscountsGiven,
    confirmedCount,
    pendingCount,
    totalActiveCount: items.length,
    averageTicket,
    excludedPreCutoffCount,
    items
  };
}
