import type { Appointment } from '../types.ts';

export interface NewBookingAlertItem {
  id: string;
  clientName: string;
  clientPhone?: string;
  serviceTitle: string;
  date: string;
  time: string;
  depositAmount: number;
  status?: string;
  isTestPreview?: boolean;
}

const BOOKING_BROADCAST_CHANNEL = 'angelica_new_booking_alert';
const BOOKING_STORAGE_SIGNAL_KEY = 'angelica_new_booking_signal';

/**
 * Returns true only for genuine incoming client bookings that should ring the admin bell.
 * Excludes blocks, cancelled/test rows, synthetic recurring clones, and Google Calendar imports.
 */
export function isAlertableBooking(apt: Appointment | null | undefined): boolean {
  if (!apt || !apt.id) return false;
  const id = String(apt.id).trim();
  if (!id) return false;

  const lowerId = id.toLowerCase();
  if (
    lowerId.startsWith('apt-block-') ||
    lowerId.startsWith('block-') ||
    lowerId.startsWith('apt-gcal-') ||
    lowerId.startsWith('gcal-busy-') ||
    lowerId.startsWith('test-') ||
    lowerId.startsWith('e2e-') ||
    /-rec-\d+$/i.test(id)
  ) {
    return false;
  }

  if ((apt as any).isExpandedOccurrence === true) {
    return false;
  }

  const status = String(apt.status || '').trim().toLowerCase();
  if (status === 'bloqueado' || status === 'cancelado' || status === 'teste_sistema') {
    return false;
  }

  return true;
}

export function toNewBookingAlertItem(apt: Appointment): NewBookingAlertItem {
  return {
    id: String(apt.id),
    clientName: String(apt.clientName || 'Nova Cliente').trim(),
    clientPhone: apt.clientPhone ? String(apt.clientPhone).trim() : undefined,
    serviceTitle: String(apt.serviceTitle || 'Procedimento').trim(),
    date: String(apt.date || '').trim(),
    time: String(apt.time || '').trim(),
    depositAmount: Number(apt.depositAmount || 0),
    status: apt.status
  };
}

/**
 * Compares a freshly synced appointment list against previously seen IDs.
 * - On the first sync (`baselineInitialized === false`), seeds `seenIds` with all existing IDs
 *   and returns `[]` so historical bookings never trigger false alarms on login/reload.
 * - On subsequent syncs (`baselineInitialized === true`), returns genuinely new alertable bookings
 *   and marks all returned IDs as seen so the same booking never rings twice.
 */
export function detectNewIncomingBookings(
  appointments: Appointment[],
  seenIds: Set<string>,
  baselineInitialized: boolean
): NewBookingAlertItem[] {
  const list = Array.isArray(appointments) ? appointments : [];
  if (!baselineInitialized) {
    for (const apt of list) {
      if (apt && apt.id) seenIds.add(String(apt.id));
    }
    return [];
  }

  const incoming: NewBookingAlertItem[] = [];
  for (const apt of list) {
    if (!apt || !apt.id) continue;
    const id = String(apt.id);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    if (isAlertableBooking(apt)) {
      incoming.push(toNewBookingAlertItem(apt));
    }
  }
  return incoming;
}

/**
 * Broadcasts a newly confirmed public booking to any open Admin Panel tab in the same browser
 * so the bell rings immediately without waiting for the next polling interval.
 */
export function broadcastNewBookingToAdminTabs(apt: Appointment): void {
  if (typeof window === 'undefined' || !isAlertableBooking(apt)) return;
  const payload = toNewBookingAlertItem(apt);

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(BOOKING_BROADCAST_CHANNEL);
      channel.postMessage({ type: 'NEW_BOOKING', booking: payload, ts: Date.now() });
      channel.close();
    }
  } catch {}

  try {
    window.localStorage.setItem(
      BOOKING_STORAGE_SIGNAL_KEY,
      JSON.stringify({ booking: payload, ts: Date.now() })
    );
  } catch {}
}

/**
 * Subscribes the Admin Panel to instant cross-tab booking notifications.
 */
export function subscribeToCrossTabBookings(
  onNewBooking: (booking: NewBookingAlertItem) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(BOOKING_BROADCAST_CHANNEL);
      channel.onmessage = (event: MessageEvent) => {
        const data = event?.data;
        if (data?.type === 'NEW_BOOKING' && data.booking?.id) {
          onNewBooking(data.booking as NewBookingAlertItem);
        }
      };
    }
  } catch {}

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== BOOKING_STORAGE_SIGNAL_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue);
      if (parsed?.booking?.id) {
        onNewBooking(parsed.booking as NewBookingAlertItem);
      }
    } catch {}
  };

  window.addEventListener('storage', handleStorage);

  return () => {
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      try {
        channel.close();
      } catch {}
    }
  };
}
