import type { Appointment } from '../types.ts';
import { normalizeClientPhoneKey } from './clientReconciliationService.ts';
import { normalizeCanonicalAppointmentDate } from './notificationTemplates.ts';

const CLIENT_BOOKING_RECEIPTS_KEY = 'angelica_client_booking_receipts_v1';

export function formatBookingDateBR(rawDate?: string): string {
  const clean = String(rawDate || '').trim();
  if (!clean) return '';
  const iso = normalizeCanonicalAppointmentDate(clean);
  if (iso) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  return clean;
}

export function saveLocalClientBookingReceipt(apt: Appointment): void {
  if (typeof window === 'undefined' || !apt || !apt.id) return;
  try {
    const raw = window.localStorage.getItem(CLIENT_BOOKING_RECEIPTS_KEY);
    const list: Appointment[] = raw ? JSON.parse(raw) : [];
    const safeList = Array.isArray(list) ? list : [];
    const normalized: Appointment = {
      ...apt,
      date: formatBookingDateBR(apt.date) || apt.date
    };
    const next = [normalized, ...safeList.filter(item => item && item.id !== apt.id)].slice(0, 50);
    window.localStorage.setItem(CLIENT_BOOKING_RECEIPTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function getLocalClientBookingReceiptsByPhone(
  phone: string,
  todayIso?: string
): Appointment[] {
  if (typeof window === 'undefined') return [];
  const targetKey = normalizeClientPhoneKey(phone);
  if (targetKey.length < 8) return [];
  try {
    const raw = window.localStorage.getItem(CLIENT_BOOKING_RECEIPTS_KEY);
    const list: Appointment[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(apt => {
      if (!apt || !apt.clientPhone) return false;
      if (apt.status === 'cancelado' || apt.status === 'bloqueado' || apt.status === 'teste_sistema') return false;
      const itemKey = normalizeClientPhoneKey(apt.clientPhone);
      if (itemKey.length < 8) return false;
      const match = itemKey === targetKey || itemKey.slice(-8) === targetKey.slice(-8);
      if (!match) return false;
      if (todayIso) {
        const aptIso = normalizeCanonicalAppointmentDate(apt.date);
        if (aptIso && aptIso < todayIso) return false;
      }
      return true;
    });
  } catch {
    return [];
  }
}

/**
 * Mescla os agendamentos retornados pela planilha oficial (fonte principal) com eventuais
 * comprovantes locais salvos no aparelho, evitando duplicatas pelo ID ou data/horário/serviço.
 */
export function mergeClientLookupAppointments(
  remoteAppointments: Appointment[] = [],
  localReceipts: Appointment[] = []
): Appointment[] {
  const byId = new Map<string, Appointment>();
  const signatureSet = new Set<string>();

  const signatureOf = (apt: Appointment) => {
    const dateIso = normalizeCanonicalAppointmentDate(apt.date);
    const time = String(apt.time || '').trim();
    const title = String(apt.serviceTitle || '').trim().toLowerCase();
    return `${dateIso}::${time}::${title}`;
  };

  for (const apt of remoteAppointments) {
    if (!apt || !apt.id) continue;
    byId.set(apt.id, apt);
    signatureSet.add(signatureOf(apt));
  }

  for (const local of localReceipts) {
    if (!local || !local.id) continue;
    if (byId.has(local.id) || signatureSet.has(signatureOf(local))) continue;
    byId.set(local.id, local);
    signatureSet.add(signatureOf(local));
  }

  return Array.from(byId.values()).sort((a, b) => {
    const dA = normalizeCanonicalAppointmentDate(a.date);
    const dB = normalizeCanonicalAppointmentDate(b.date);
    if (dA !== dB) return dA.localeCompare(dB);
    return String(a.time || '').localeCompare(String(b.time || ''));
  });
}
