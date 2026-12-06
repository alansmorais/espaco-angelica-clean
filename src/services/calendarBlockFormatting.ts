import type { Appointment } from '../types.ts';

export function isAllDayCalendarBlock(apt: Pick<Appointment, 'status' | 'time'>): boolean {
  if (apt.status !== 'bloqueado') return false;
  const time = String(apt.time || '').trim().toLowerCase();
  return !time || time === 'dia inteiro' || time === 'dia todo' || time === 'all day' || time === '00:00';
}

export function isPartialCalendarBlock(apt: Pick<Appointment, 'status' | 'time'>): boolean {
  return apt.status === 'bloqueado' && !isAllDayCalendarBlock(apt);
}

export function isUnclassifiedCalendarBlock(apt: Pick<Appointment, 'status' | 'notes' | 'blockReason'>): boolean {
  if (apt.status !== 'bloqueado') return false;
  const raw = `${apt.notes || ''} ${apt.blockReason || ''}`;
  return /UNCLASSIFIED_CALENDAR_EVENT|TITLE_MUST_CONTAIN_KNOWN_CLIENT|CLIENT_NAME_NOT_CONFIRMED|AMBIGUOUS_|não classificado|sem identificação inequívoca/i.test(raw);
}

export function isGoogleCalendarImportedBlock(
  apt: Pick<Appointment, 'status' | 'notes' | 'blockReason'> & Partial<Pick<Appointment, 'id' | 'calendarEventId' | 'serviceTitle'>>
): boolean {
  if (apt.status !== 'bloqueado') return false;
  const id = String(apt.id || '').trim();
  const hasCalendarEventId = Boolean(String(apt.calendarEventId || '').trim());
  // Site-created blocks use the apt-block-* prefix and have no linked Google Calendar event ID.
  if (id.startsWith('apt-block-') && !hasCalendarEventId) return false;
  if (id.startsWith('gcal-busy-') || hasCalendarEventId) return true;
  const raw = `${apt.notes || ''} ${apt.blockReason || ''} ${apt.serviceTitle || ''}`;
  return /UNCLASSIFIED_CALENDAR_EVENT|ALL_DAY_OR_MISSING_START|PROTECTED_OR_TEST_EVENT|NON_STANDARD_EVENT_TYPE|importado do Google Agenda|Google Agenda/i.test(raw);
}

export function canEditBlockInPanel(
  apt: Pick<Appointment, 'status' | 'notes' | 'blockReason'> & Partial<Pick<Appointment, 'id' | 'calendarEventId' | 'serviceTitle'>>
): boolean {
  return apt.status === 'bloqueado' && !isGoogleCalendarImportedBlock(apt);
}

export function parseBlockTimeRange(time?: string): { isAllDay: boolean; startTime: string; endTime: string } {
  const raw = String(time || '').trim();
  const lower = raw.toLowerCase();
  if (!raw || lower === 'dia inteiro' || lower === 'dia todo' || lower === 'all day' || lower === '00:00') {
    return { isAllDay: true, startTime: '09:00', endTime: '19:30' };
  }
  const match = raw.match(/(\d{1,2}:\d{2})\s*(?:às|as|-|–|a)\s*(\d{1,2}:\d{2})/i);
  if (match) {
    const pad = (val: string) => {
      const [h, m] = val.split(':');
      return `${String(Number(h)).padStart(2, '0')}:${String(Number(m)).padStart(2, '0')}`;
    };
    return { isAllDay: false, startTime: pad(match[1]), endTime: pad(match[2]) };
  }
  return { isAllDay: true, startTime: '09:00', endTime: '19:30' };
}

export function formatCalendarBlockBadge(
  apt: Pick<Appointment, 'status' | 'time' | 'notes' | 'blockReason'> & Partial<Pick<Appointment, 'id' | 'calendarEventId' | 'serviceTitle'>>
): string {
  const isGoogleBlock = isGoogleCalendarImportedBlock(apt);
  if (isAllDayCalendarBlock(apt)) {
    return isGoogleBlock ? 'Dia inteiro bloqueado (Google Agenda)' : 'Dia inteiro bloqueado (Painel)';
  }
  if (isUnclassifiedCalendarBlock(apt)) return 'Não classificado · Revisão';
  return isGoogleBlock ? 'Bloqueio do Google Agenda' : 'Bloqueio pelo Painel';
}

export function formatCalendarBlockExplanation(
  apt: Pick<Appointment, 'status' | 'time' | 'notes' | 'blockReason'> & Partial<Pick<Appointment, 'id' | 'calendarEventId' | 'serviceTitle'>>
): string {
  const raw = String(apt.notes || apt.blockReason || '').trim();
  const isGoogleBlock = isGoogleCalendarImportedBlock(apt);
  if (!raw) {
    if (isAllDayCalendarBlock(apt)) {
      return isGoogleBlock
        ? 'Bloqueio de dia inteiro importado do Google Agenda.'
        : 'Dia inteiro bloqueado pelo painel administrativo.';
    }
    return isGoogleBlock
      ? 'Horário indisponível no Google Agenda.'
      : 'Horário bloqueado pelo painel administrativo.';
  }
  if (/UNCLASSIFIED_CALENDAR_EVENT|TITLE_MUST_CONTAIN_KNOWN_CLIENT|CLIENT_NAME_NOT_CONFIRMED|AMBIGUOUS_/i.test(raw)) {
    return 'Evento do Google Agenda mantido como bloqueio porque o título e a descrição não identificam de forma segura uma cliente e um procedimento oficial. Atualize o evento no Google Agenda com nome da cliente e procedimento para classificar automaticamente.';
  }
  if (/ALL_DAY_OR_MISSING_START/i.test(raw)) {
    return 'Bloqueio de dia inteiro importado do Google Agenda.';
  }
  if (/PROTECTED_OR_TEST_EVENT|NON_STANDARD_EVENT_TYPE/i.test(raw)) {
    return 'Evento pessoal ou bloqueio protegido importado do Google Agenda.';
  }
  return raw;
}
