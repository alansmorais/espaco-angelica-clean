export interface CleanManualBookingFormState {
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientBirthDate: string;
  paymentMethod: 'debito' | 'credito' | 'pix' | 'permuta' | 'pacote_mensal' | 'outro';
  selectedServiceId: string;
  additionalServiceIds: string[];
  showAdditionalServices: boolean;
  customRequest: string;
  appointmentLocation: 'salon' | 'home';
  homeAddress: string;
  date: string;
  time: string;
  paymentMode: 'sinal_40' | 'pre_pagamento_100';
  depositStatus: 'liquidado' | 'pendente';
  isRecurring: boolean;
  recurrenceInterval: 'weekly' | 'biweekly' | 'monthly';
  totalSessions: number;
  notes: string;
  sendWhatsAppAuto: boolean;
}

/**
 * Returns today's ISO date (yyyy-MM-dd) in the official studio timezone (America/Sao_Paulo).
 */
export function getTodaySaoPauloIso(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/**
 * Resolves the initial date for a new manual booking:
 * - Honors the clicked calendar date if it is a valid yyyy-MM-dd date on or after today.
 * - Never allows past dates: falls back to todayIso if missing, invalid, or in the past.
 */
export function resolveInitialManualBookingDate(
  initialDate?: string | null,
  todayIso: string = getTodaySaoPauloIso()
): string {
  const safeToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '').trim())
    ? String(todayIso).trim()
    : getTodaySaoPauloIso();

  const candidate = String(initialDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    return safeToday;
  }

  // Validate real calendar date (reject e.g. 2026-02-31)
  const [year, month, day] = candidate.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return safeToday;
  }

  return candidate >= safeToday ? candidate : safeToday;
}

/**
 * Builds a completely clean form state for every new manual booking.
 * - Client fields, procedure selection, and time ALWAYS start blank.
 * - Date starts with the clicked calendar date (today or future) or today.
 */
export function buildCleanManualBookingState(params?: {
  initialDate?: string | null;
  initialTime?: string | null;
  todayIso?: string;
}): CleanManualBookingFormState {
  const todayIso = params?.todayIso || getTodaySaoPauloIso();
  const rawTime = String(params?.initialTime || '').trim();
  const validInitialTime = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : '';
  return {
    clientName: '',
    clientPhone: '',
    clientEmail: '',
    clientBirthDate: '',
    paymentMethod: 'pix',
    selectedServiceId: '',
    additionalServiceIds: [],
    showAdditionalServices: false,
    customRequest: '',
    appointmentLocation: 'salon',
    homeAddress: '',
    date: resolveInitialManualBookingDate(params?.initialDate, todayIso),
    time: validInitialTime,
    paymentMode: 'sinal_40',
    depositStatus: 'liquidado',
    isRecurring: false,
    recurrenceInterval: 'weekly',
    totalSessions: 4,
    notes: '',
    sendWhatsAppAuto: true
  };
}
