import type { ClientProfile, Appointment } from '../types.ts';
import { expandRecurringAppointments } from './recurrenceService.ts';
import { resolveAppointmentProfessionalId } from './professionalService.ts';
import {
  normalizeCanonicalAppointmentDate,
  normalizeCanonicalAppointmentTime
} from './notificationTemplates.ts';

export const OFFICIAL_CLIENT_FULL_NAMES: Record<string, string> = {
  kristine: 'Kristine Sorensen',
  josefina: 'Josefina Calderón'
};

export function normalizeClientPhoneKey(value: string): string {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.substring(2);
  }
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.substring(1);
  }
  return digits;
}

export function resolveClientFullName(rawName: string, context: string = 'geral'): string {
  const trimmed = String(rawName || '').trim();
  const lower = trimmed.toLowerCase();
  let resolved = trimmed;
  if (lower === 'kristine') resolved = 'Kristine Sorensen';
  else if (lower === 'josefina') resolved = 'Josefina Calderón';

  if (lower.includes('kristine') || lower.includes('josefina')) {
    console.log('[DIAGNOSTICO_PAINEL:RESOLVE_NOME]', {
      nomeEntradaOriginal: rawName,
      nomeFinalResolvido: resolved,
      contexto: context
    });
  }
  return resolved;
}

export function mergeClients(
  remote: ClientProfile[]
): ClientProfile[] {
  const list: ClientProfile[] = [];

  // Only profiles returned by the official spreadsheet/backend are accepted.
  // Never inject fabricated client names, phone numbers, or contact details.
  for (const raw of (remote || [])) {
    if (!raw) continue;
    const resolvedName = resolveClientFullName(raw.name);
    if (!resolvedName) continue;

    // Remove registros fantasmas com primeiro nome isolado ("Kristine" ou "Josefina") sem sobrenome
    const isSingleKristine = resolvedName.toLowerCase() === 'kristine';
    const isSingleJosefina = resolvedName.toLowerCase() === 'josefina';
    if (isSingleKristine || isSingleJosefina) continue;

    const phoneKey = normalizeClientPhoneKey(raw.phone);
    const lowerName = resolvedName.toLowerCase();

    if (lowerName.includes('kristine') || lowerName.includes('josefina')) {
      console.log('[DIAGNOSTICO_PAINEL:CLIENTE_PROCESSADO]', {
        id: raw.id,
        nomeOriginal: raw.name,
        nomeResolvido: resolvedName,
        telefone: raw.phone,
        origem: raw.id?.startsWith('client-') ? 'Dados recebidos do backend oficial' : 'Planilha Oficial Google Sheets (Perfis de Clientes / getClients)'
      });
    }

    // Identifica se já existe cliente correspondente por telefone ou nome completo
    const existingIndex = list.findIndex(c => {
      const cPhone = normalizeClientPhoneKey(c.phone);
      const cName = c.name.toLowerCase();
      if (
        phoneKey &&
        cPhone &&
        (phoneKey === cPhone ||
          (phoneKey.length >= 8 && cPhone.length >= 8 && phoneKey.slice(-8) === cPhone.slice(-8)))
      ) {
        return true;
      }
      if (lowerName === cName) return true;
      return false;
    });

    const normalizedProfile: ClientProfile = {
      ...raw,
      name: resolvedName,
      initials: resolvedName
        .split(/\s+/)
        .map(p => p.charAt(0))
        .slice(0, 2)
        .join('')
        .toUpperCase()
    };

    if (existingIndex >= 0) {
      // Prefer the profile with the fuller official name and richer verified fields.
      // A partial duplicate must never overwrite a complete profile with weaker data.
      const current = list[existingIndex];
      const profileCompleteness = (profile: ClientProfile) =>
        [
          profile.phone,
          profile.email,
          profile.birthDate,
          profile.lastVisit,
          profile.lastService,
          profile.privateNotes,
          profile.anamnese?.gel ? 'gel' : '',
          profile.anamnese?.depilacao ? 'depilacao' : ''
        ]
          .filter(value => String(value || '').trim()).length;
      const incomingPreferred =
        resolvedName.length > current.name.length ||
        (resolvedName.length === current.name.length &&
          profileCompleteness(normalizedProfile) > profileCompleteness(current));
      const primary = incomingPreferred ? normalizedProfile : current;
      const secondary = incomingPreferred ? current : normalizedProfile;
      const bestName = resolvedName.length > current.name.length ? resolvedName : current.name;
      const mergedGel = primary.anamnese?.gel || secondary.anamnese?.gel;
      const mergedDep = primary.anamnese?.depilacao || secondary.anamnese?.depilacao;
      const mergedAnamnese =
        mergedGel || mergedDep
          ? {
              ...(mergedGel ? { gel: mergedGel } : {}),
              ...(mergedDep ? { depilacao: mergedDep } : {})
            }
          : undefined;
      list[existingIndex] = {
        ...secondary,
        ...primary,
        name: bestName,
        initials: bestName
          .split(/\s+/)
          .map(p => p.charAt(0))
          .slice(0, 2)
          .join('')
          .toUpperCase(),
        phone: primary.phone || secondary.phone,
        email: primary.email || secondary.email,
        birthDate: primary.birthDate || secondary.birthDate,
        lastVisit: primary.lastVisit || secondary.lastVisit,
        lastService: primary.lastService || secondary.lastService,
        privateNotes: primary.privateNotes || secondary.privateNotes,
        anamnese: mergedAnamnese
      };
    } else {
      list.push(normalizedProfile);
    }
  }

  return list;
}

export function mergeAndExpandAppointments(remote: Appointment[]): Appointment[] {
  if (!Array.isArray(remote) || remote.length === 0) return [];
  const map = new Map<string, Appointment>();

  for (const raw of remote) {
    if (!raw || !raw.id) continue;
    const resolvedName = resolveClientFullName(raw.clientName, 'agendamentos_planilha');
    const apt: Appointment = {
      ...raw,
      clientName: resolvedName,
      clientInitials: resolvedName
        ? resolvedName
            .split(/\s+/)
            .map(p => p.charAt(0))
            .slice(0, 2)
            .join('')
            .toUpperCase()
        : raw.clientInitials
    };

    if (resolvedName.toLowerCase().includes('kristine') || resolvedName.toLowerCase().includes('josefina')) {
      console.log('[DIAGNOSTICO_PAINEL:AGENDAMENTO_RECEBIDO_PLANILHA]', {
        id: raw.id,
        nomePlanilhaOriginal: raw.clientName,
        nomeFinal: resolvedName,
        telefone: raw.clientPhone,
        data: raw.date,
        horario: raw.time,
        servico: raw.serviceTitle,
        origem: raw.id?.startsWith('apt-sheet-') || raw.id?.startsWith('apt-1') ? 'Planilha Oficial Google Sheets (Aba Agendamentos)' : 'Memória / Outra Origem'
      });
    }

    if (map.has(apt.id)) {
      const existing = map.get(apt.id)!;
      if (apt.clientName.length > existing.clientName.length) {
        map.set(apt.id, apt);
      }
    } else {
      map.set(apt.id, apt);
    }
  }

  // Deduplicação secundária (somente dentro da MESMA profissional e MESMA pessoa):
  // unifica duplicatas reais do mesmo horário/dia (ex.: "Kristine" vs "Kristine Sorensen"
  // ou pré-agendamento pendente_pix duplicado após confirmação manual), mas NUNCA apaga
  // agendamentos em profissionais diferentes (ex.: Angélica vs Cibele) nem pessoas distintas
  // que compartilham o mesmo telefone de contato no mesmo horário.
  const normalizeIdentityName = (value?: string) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const isSamePersonIdentity = (nameA: string, nameB: string): boolean => {
    const a = normalizeIdentityName(nameA);
    const b = normalizeIdentityName(nameB);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.includes('kristine') && b.includes('kristine')) return true;
    if (a.includes('josefina') && b.includes('josefina')) return true;
    const tokensA = a.split(' ');
    const tokensB = b.split(' ');
    if (tokensA.length === 1 && tokensB.length > 1 && tokensB[0] === tokensA[0]) return true;
    if (tokensB.length === 1 && tokensA.length > 1 && tokensA[0] === tokensB[0]) return true;
    return false;
  };

  const getAppointmentPriorityScore = (item: Appointment): number => {
    let score = 0;
    if (item.status === 'concluido') score += 400;
    else if (item.status === 'confirmado') score += 300;
    else if (item.status === 'pendente_pix') score += 200;
    else if (item.status === 'bloqueado') score += 100;
    if (item.id.startsWith('apt-1')) score += 50;
    score += Math.min(40, String(item.clientName || '').trim().length);
    return score;
  };

  const uniqueList: Appointment[] = [];
  for (const apt of map.values()) {
    const aptProfId = resolveAppointmentProfessionalId(apt);
    const aptDateKey = normalizeCanonicalAppointmentDate(apt.date) || String(apt.date || '').trim();
    const aptTimeKey = normalizeCanonicalAppointmentTime(apt.time) || String(apt.time || '').trim();

    const isDuplicate = uniqueList.some((existing, idx) => {
      if (resolveAppointmentProfessionalId(existing) !== aptProfId) {
        return false;
      }
      const existingDateKey = normalizeCanonicalAppointmentDate(existing.date) || String(existing.date || '').trim();
      const existingTimeKey = normalizeCanonicalAppointmentTime(existing.time) || String(existing.time || '').trim();
      const sameDate = Boolean(existingDateKey && aptDateKey && existingDateKey === aptDateKey);
      const sameTime = Boolean(existingTimeKey && aptTimeKey && existingTimeKey === aptTimeKey);
      if (!sameDate || !sameTime) return false;

      const sameIdentity = isSamePersonIdentity(existing.clientName, apt.clientName);
      if (!sameIdentity) return false;

      if (getAppointmentPriorityScore(apt) > getAppointmentPriorityScore(existing)) {
        uniqueList[idx] = apt;
      }
      return true;
    });

    if (!isDuplicate) {
      uniqueList.push(apt);
    }
  }

  return expandRecurringAppointments(uniqueList);
}
