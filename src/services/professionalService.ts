import type {
  AdminSessionRole,
  Appointment,
  DateScheduleOverride,
  DayScheduleConfig,
  ProfessionalProfile,
  Service
} from '../types.ts';
import {
  getDayConfigIntervals,
  getUpcomingOpenDateOverrides,
  normalizeDateOverrides
} from './scheduleOverrideService.ts';

export type PanelTabKey =
  | 'visao-geral'
  | 'agenda-bloqueios'
  | 'meu-resumo'
  | 'equipe-profissionais'
  | 'confirmacao-sinais-pix'
  | 'gestao-clientes'
  | 'financeiro-servicos'
  | 'configuracoes';

/**
 * Política rígida de controle de acesso por perfil:
 * - 'owner' (Angélica): acesso completo a todas as abas administrativas e financeiras.
 * - 'professional' (Angelina / 3ª profissional): acesso restrito SOMENTE à própria agenda e bloqueios,
 *   e opcionalmente à aba 'meu-resumo' (exclusivamente os próprios atendimentos) se habilitada pela titular.
 *   NUNCA acessa Visão Geral, Financeiro da Angélica, Sinais Pix, Clientes, Equipe ou Configurações.
 */
export function canAccessTabForRole(
  tab: PanelTabKey,
  role: AdminSessionRole,
  canViewOwnSummary: boolean = false
): boolean {
  if (role === 'owner') {
    return tab !== 'meu-resumo';
  }
  if (tab === 'agenda-bloqueios') return true;
  if (tab === 'meu-resumo') return Boolean(canViewOwnSummary);
  return false;
}

export function getDefaultTabForRole(role: AdminSessionRole): PanelTabKey {
  return role === 'owner' ? 'visao-geral' : 'agenda-bloqueios';
}

export function sanitizeProfessionalsForPublic(list: ProfessionalProfile[]): ProfessionalProfile[] {
  return normalizeProfessionalsList(list).map(prof => {
    const { accessPin: _pin, hasAccessPin: _hasPin, canViewOwnSummary: _summary, ...publicFields } = prof;
    return publicFields;
  });
}

export function verifyProfessionalPreviewPin(
  professionals: ProfessionalProfile[],
  professionalId: string,
  enteredPin: string
): { valid: boolean; professional?: ProfessionalProfile; error?: string } {
  const targetId = normalizeProfessionalId(professionalId);
  if (targetId === OWNER_PROFESSIONAL_ID) {
    return { valid: false, error: 'Use a senha administrativa oficial para entrar como Angélica.' };
  }
  const prof = professionals.find(p => normalizeProfessionalId(p.id) === targetId);
  if (!prof) {
    return { valid: false, error: 'Profissional não encontrada.' };
  }
  if (prof.active === false) {
    return { valid: false, error: 'Este perfil está pausado no momento.' };
  }
  const configuredPin = String(prof.accessPin || '').trim();
  const provided = String(enteredPin || '').trim();
  if (!configuredPin) {
    return {
      valid: false,
      error: `Nenhuma senha individual foi definida para ${prof.shortName} ainda. Peça à Angélica para configurar em Equipe & Profissionais (ou use o botão "Ver painel como ${prof.shortName}").`
    };
  }
  if (!provided || provided !== configuredPin) {
    return { valid: false, error: `Senha individual incorreta para ${prof.shortName}.` };
  }
  return { valid: true, professional: prof };
}

export const OWNER_PROFESSIONAL_ID = 'angelica';
export const DEFAULT_SECOND_PROFESSIONAL_ID = 'angelina';
/** Limite máximo de profissionais no estúdio, incluindo a Angélica (Angélica + Angelina + até 1 extra). */
export const MAX_PROFESSIONALS = 3;

const PROFESSIONALS_PREVIEW_STORAGE_KEY = 'angelica_preview_professionals_v1';

const AVATAR_PALETTE = ['#D4AF37', '#B76E79', '#5E8B7E', '#8C6BB1'];

export function createDefaultDaySchedulesForProfessional(): DayScheduleConfig[] {
  return [
    {
      dayKey: 'seg',
      dayLabel: 'Segunda-feira',
      isOpen: true,
      openTime: '09:00',
      closeTime: '19:00',
      intervals: [{ openTime: '09:00', closeTime: '19:00' }]
    },
    {
      dayKey: 'ter',
      dayLabel: 'Terça-feira',
      isOpen: true,
      openTime: '09:00',
      closeTime: '19:00',
      intervals: [{ openTime: '09:00', closeTime: '19:00' }]
    },
    {
      dayKey: 'qua',
      dayLabel: 'Quarta-feira',
      isOpen: true,
      openTime: '09:00',
      closeTime: '19:00',
      intervals: [{ openTime: '09:00', closeTime: '19:00' }]
    },
    {
      dayKey: 'qui',
      dayLabel: 'Quinta-feira',
      isOpen: true,
      openTime: '09:00',
      closeTime: '19:00',
      intervals: [{ openTime: '09:00', closeTime: '19:00' }]
    },
    {
      dayKey: 'sex',
      dayLabel: 'Sexta-feira',
      isOpen: true,
      openTime: '09:00',
      closeTime: '19:00',
      intervals: [{ openTime: '09:00', closeTime: '19:00' }]
    },
    {
      dayKey: 'sab',
      dayLabel: 'Sábado',
      isOpen: true,
      openTime: '09:00',
      closeTime: '18:00',
      intervals: [{ openTime: '09:00', closeTime: '18:00' }]
    },
    {
      dayKey: 'dom',
      dayLabel: 'Domingo',
      isOpen: false,
      openTime: '09:00',
      closeTime: '18:00',
      intervals: []
    }
  ];
}

export function createOwnerProfessionalProfile(): ProfessionalProfile {
  return {
    id: OWNER_PROFESSIONAL_ID,
    name: 'Angélica do Carmo',
    shortName: 'Angélica',
    role: 'Master Artist • Fundadora',
    bio: 'Especialista em alongamento em gel, fibra de vidro, blindagem e cuidados de alta precisão.',
    avatarColor: '#D4AF37',
    isOwner: true,
    active: true,
    allServices: true,
    serviceIds: []
  };
}

export function createDefaultAngelinaProfile(): ProfessionalProfile {
  return {
    id: DEFAULT_SECOND_PROFESSIONAL_ID,
    name: 'Angelina',
    shortName: 'Angelina',
    role: 'Profissional do Espaço',
    bio: 'Atendimento personalizado com agenda individual no Espaço Angélica do Carmo.',
    avatarColor: '#B76E79',
    isOwner: false,
    active: true,
    allServices: true,
    serviceIds: [],
    daySchedules: createDefaultDaySchedulesForProfessional(),
    dateOverrides: []
  };
}

export function getDefaultProfessionals(): ProfessionalProfile[] {
  return [createOwnerProfessionalProfile(), createDefaultAngelinaProfile()];
}

export function normalizeProfessionalId(rawId?: string | null): string {
  const clean = String(rawId || '').trim().toLowerCase();
  return clean || OWNER_PROFESSIONAL_ID;
}

export function resolveAppointmentProfessionalId(
  apt?: Pick<Appointment, 'professionalId'> | null
): string {
  return normalizeProfessionalId(apt?.professionalId);
}

export function resolveProfessionalName(
  professionalId: string | undefined,
  professionals: ProfessionalProfile[] = getDefaultProfessionals(),
  fallbackName?: string
): string {
  const norm = normalizeProfessionalId(professionalId);
  const found = professionals.find(p => normalizeProfessionalId(p.id) === norm);
  if (found) return found.name;
  if (fallbackName && fallbackName.trim()) return fallbackName.trim();
  if (norm === OWNER_PROFESSIONAL_ID) return 'Angélica do Carmo';
  if (norm === DEFAULT_SECOND_PROFESSIONAL_ID) return 'Angelina';
  return 'Angélica do Carmo';
}

export function getProfessionalShortName(
  professionalOrId: ProfessionalProfile | string | undefined,
  professionals: ProfessionalProfile[] = getDefaultProfessionals()
): string {
  if (professionalOrId && typeof professionalOrId === 'object') {
    return professionalOrId.shortName || professionalOrId.name.split(/\s+/)[0] || professionalOrId.name;
  }
  const norm = normalizeProfessionalId(professionalOrId);
  const found = professionals.find(p => normalizeProfessionalId(p.id) === norm);
  if (found) return found.shortName || found.name.split(/\s+/)[0] || found.name;
  return norm === DEFAULT_SECOND_PROFESSIONAL_ID ? 'Angelina' : 'Angélica';
}

export function normalizeProfessionalsList(rawList?: unknown): ProfessionalProfile[] {
  const source = Array.isArray(rawList) ? rawList : [];
  const byId = new Map<string, ProfessionalProfile>();

  // Angélica is always preserved first as protected owner profile.
  const ownerBase = createOwnerProfessionalProfile();
  byId.set(OWNER_PROFESSIONAL_ID, ownerBase);

  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<ProfessionalProfile>;
    const id = normalizeProfessionalId(raw.id);
    if (!id) continue;

    if (id === OWNER_PROFESSIONAL_ID) {
      byId.set(OWNER_PROFESSIONAL_ID, {
        ...ownerBase,
        name: String(raw.name || ownerBase.name).trim() || ownerBase.name,
        shortName: String(raw.shortName || ownerBase.shortName).trim() || ownerBase.shortName,
        role: String(raw.role || ownerBase.role).trim() || ownerBase.role,
        bio: typeof raw.bio === 'string' ? raw.bio.trim() : ownerBase.bio,
        avatarColor: String(raw.avatarColor || ownerBase.avatarColor).trim() || ownerBase.avatarColor,
        photoUrl: typeof raw.photoUrl === 'string' && raw.photoUrl.trim() ? raw.photoUrl.trim() : undefined,
        isOwner: true,
        active: true,
        allServices: raw.allServices !== false,
        serviceIds: Array.isArray(raw.serviceIds) ? Array.from(new Set(raw.serviceIds.map(String).filter(Boolean))) : []
      });
      continue;
    }

    if (byId.size >= MAX_PROFESSIONALS && !byId.has(id)) continue;

    const cleanName = String(raw.name || '').trim();
    if (!cleanName) continue;
    const shortName = String(raw.shortName || cleanName.split(/\s+/)[0] || cleanName).trim();

    byId.set(id, {
      id,
      name: cleanName,
      shortName,
      role: String(raw.role || 'Profissional do Espaço').trim() || 'Profissional do Espaço',
      bio: typeof raw.bio === 'string' ? raw.bio.trim() : '',
      avatarColor: String(raw.avatarColor || AVATAR_PALETTE[byId.size % AVATAR_PALETTE.length]),
      photoUrl: typeof raw.photoUrl === 'string' && raw.photoUrl.trim() ? raw.photoUrl.trim() : undefined,
      isOwner: false,
      active: raw.active !== false,
      allServices: raw.allServices === true,
      serviceIds: Array.isArray(raw.serviceIds)
        ? Array.from(new Set(raw.serviceIds.map(v => String(v || '').trim()).filter(Boolean)))
        : [],
      daySchedules:
        Array.isArray(raw.daySchedules) && raw.daySchedules.length > 0
          ? raw.daySchedules
          : createDefaultDaySchedulesForProfessional(),
      dateOverrides: normalizeDateOverrides(raw.dateOverrides),
      googleCalendarId: typeof raw.googleCalendarId === 'string' ? raw.googleCalendarId.trim() : undefined,
      accessPin: typeof raw.accessPin === 'string' && raw.accessPin.trim() ? raw.accessPin.trim() : undefined,
      hasAccessPin: raw.hasAccessPin === true || Boolean(typeof raw.accessPin === 'string' && raw.accessPin.trim()),
      canViewOwnSummary: raw.canViewOwnSummary === true,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined
    });
  }

  // If no saved list was provided at all (fresh install / legacy @55 backend), seed Angelina too.
  if (source.length === 0) {
    byId.set(DEFAULT_SECOND_PROFESSIONAL_ID, createDefaultAngelinaProfile());
  }

  return Array.from(byId.values()).slice(0, MAX_PROFESSIONALS);
}

export function canAddAnotherProfessional(professionals: ProfessionalProfile[]): boolean {
  return professionals.length < MAX_PROFESSIONALS;
}

export function createNewProfessionalProfile(
  input: {
    name: string;
    role?: string;
    bio?: string;
    photoUrl?: string;
    allServices?: boolean;
    serviceIds?: string[];
    googleCalendarId?: string;
    daySchedules?: DayScheduleConfig[];
    dateOverrides?: DateScheduleOverride[];
    accessPin?: string;
    canViewOwnSummary?: boolean;
  },
  existing: ProfessionalProfile[]
): { ok: true; profile: ProfessionalProfile } | { ok: false; error: string } {
  if (existing.length >= MAX_PROFESSIONALS) {
    return {
      ok: false,
      error: `Limite máximo atingido: o estúdio suporta até ${MAX_PROFESSIONALS} profissionais no total (incluindo a Angélica).`
    };
  }
  const cleanName = String(input.name || '').trim();
  if (cleanName.length < 2) {
    return { ok: false, error: 'Informe o nome da profissional (mínimo 2 caracteres).' };
  }
  const slugBase = cleanName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'profissional';

  let id = `prof-${slugBase}`;
  let suffix = 2;
  const existingIds = new Set(existing.map(p => normalizeProfessionalId(p.id)));
  while (existingIds.has(id)) {
    id = `prof-${slugBase}-${suffix++}`;
  }

  const usedColors = new Set(existing.map(p => p.avatarColor));
  const color = AVATAR_PALETTE.find(c => !usedColors.has(c)) || AVATAR_PALETTE[existing.length % AVATAR_PALETTE.length];
  const nowIso = new Date().toISOString();

  return {
    ok: true,
    profile: {
      id,
      name: cleanName,
      shortName: cleanName.split(/\s+/)[0] || cleanName,
      role: String(input.role || 'Profissional do Espaço').trim() || 'Profissional do Espaço',
      bio: String(input.bio || '').trim(),
      avatarColor: color,
      photoUrl: String(input.photoUrl || '').trim() || undefined,
      isOwner: false,
      active: true,
      allServices: input.allServices === true,
      serviceIds: Array.isArray(input.serviceIds)
        ? Array.from(new Set(input.serviceIds.map(String).filter(Boolean)))
        : [],
      daySchedules:
        Array.isArray(input.daySchedules) && input.daySchedules.length > 0
          ? input.daySchedules
          : createDefaultDaySchedulesForProfessional(),
      dateOverrides: normalizeDateOverrides(input.dateOverrides),
      googleCalendarId: String(input.googleCalendarId || '').trim() || undefined,
      accessPin: String(input.accessPin || '').trim() || undefined,
      hasAccessPin: Boolean(String(input.accessPin || '').trim()),
      canViewOwnSummary: input.canViewOwnSummary === true,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  };
}

export function doesProfessionalPerformService(
  professional: ProfessionalProfile | null | undefined,
  serviceId?: string | null
): boolean {
  if (!professional || !professional.active) return false;
  if (professional.allServices) return true;
  const cleanId = String(serviceId || '').trim().toLowerCase();
  if (!cleanId) return true;
  return (professional.serviceIds || []).some(id => String(id || '').trim().toLowerCase() === cleanId);
}

export function getProfessionalsForService(
  professionals: ProfessionalProfile[],
  serviceId?: string | null
): ProfessionalProfile[] {
  return professionals.filter(p => doesProfessionalPerformService(p, serviceId));
}

export function getServicesForProfessional(
  services: Service[],
  professional: ProfessionalProfile | null | undefined
): Service[] {
  const activeServices = services.filter(s => s.active !== false);
  if (!professional) return activeServices;
  return activeServices.filter(s => doesProfessionalPerformService(professional, s.id));
}

export function doesAppointmentBelongToProfessional(
  apt: Pick<Appointment, 'professionalId'>,
  professionalId: string
): boolean {
  if (professionalId === 'all') return true;
  return resolveAppointmentProfessionalId(apt) === normalizeProfessionalId(professionalId);
}

export function filterAppointmentsByProfessional(
  appointments: Appointment[],
  professionalId: string
): Appointment[] {
  if (!professionalId || professionalId === 'all') return appointments;
  const target = normalizeProfessionalId(professionalId);
  return appointments.filter(apt => resolveAppointmentProfessionalId(apt) === target);
}

export function getEffectiveScheduleForProfessional(
  professionalId: string,
  professionals: ProfessionalProfile[],
  ownerDaySchedules: DayScheduleConfig[],
  ownerDateOverrides: DateScheduleOverride[]
): { daySchedules: DayScheduleConfig[]; dateOverrides: DateScheduleOverride[] } {
  const norm = normalizeProfessionalId(professionalId);
  if (norm === OWNER_PROFESSIONAL_ID) {
    return {
      daySchedules: ownerDaySchedules,
      dateOverrides: ownerDateOverrides
    };
  }
  const prof = professionals.find(p => normalizeProfessionalId(p.id) === norm);
  return {
    daySchedules:
      prof?.daySchedules && prof.daySchedules.length > 0
        ? prof.daySchedules
        : createDefaultDaySchedulesForProfessional(),
    dateOverrides: normalizeDateOverrides(prof?.dateOverrides)
  };
}

/**
 * Checks whether a non-owner professional has at least one open weekday
 * (with valid intervals) OR at least one upcoming/today open manual date override.
 */
export function hasProfessionalAnyConfiguredAvailability(
  prof: ProfessionalProfile | null | undefined,
  todayIso: string
): boolean {
  if (!prof) return false;
  if (prof.isOwner || normalizeProfessionalId(prof.id) === OWNER_PROFESSIONAL_ID) {
    return true;
  }
  const hasOpenWeekday = Array.isArray(prof.daySchedules)
    ? prof.daySchedules.some(day => day.isOpen && getDayConfigIntervals(day).length > 0)
    : true;
  if (hasOpenWeekday) return true;
  return getUpcomingOpenDateOverrides(prof.dateOverrides, todayIso).length > 0;
}

/**
 * Returns a new professionals list with a date-specific manual schedule override
 * inserted or updated exclusively on the target non-owner professional.
 * Never mutates the owner's (Angélica) official profile.
 */
export function upsertProfessionalDateOverride(
  professionals: ProfessionalProfile[],
  professionalId: string,
  override: DateScheduleOverride
): ProfessionalProfile[] {
  const targetId = normalizeProfessionalId(professionalId);
  if (targetId === OWNER_PROFESSIONAL_ID) return professionals;
  const nowIso = new Date().toISOString();
  return professionals.map(prof => {
    if (normalizeProfessionalId(prof.id) !== targetId) return prof;
    const existing = normalizeDateOverrides(prof.dateOverrides).filter(
      item => item.date !== override.date
    );
    const nextOverrides = normalizeDateOverrides([...existing, override]);
    return {
      ...prof,
      dateOverrides: nextOverrides,
      updatedAt: nowIso
    };
  });
}

/**
 * Returns a new professionals list with a date-specific manual schedule override
 * removed exclusively from the target non-owner professional.
 * Never mutates the owner's (Angélica) official profile.
 */
export function removeProfessionalDateOverride(
  professionals: ProfessionalProfile[],
  professionalId: string,
  dateKey: string
): ProfessionalProfile[] {
  const targetId = normalizeProfessionalId(professionalId);
  if (targetId === OWNER_PROFESSIONAL_ID) return professionals;
  const cleanDate = String(dateKey || '').trim();
  const nowIso = new Date().toISOString();
  return professionals.map(prof => {
    if (normalizeProfessionalId(prof.id) !== targetId) return prof;
    const nextOverrides = normalizeDateOverrides(prof.dateOverrides).filter(
      item => item.date !== cleanDate
    );
    return {
      ...prof,
      dateOverrides: nextOverrides,
      updatedAt: nowIso
    };
  });
}

export function loadCachedProfessionals(): ProfessionalProfile[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PROFESSIONALS_PREVIEW_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? normalizeProfessionalsList(parsed) : null;
  } catch {
    return null;
  }
}

export function saveCachedProfessionals(professionals: ProfessionalProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PROFESSIONALS_PREVIEW_STORAGE_KEY,
      JSON.stringify(normalizeProfessionalsList(professionals))
    );
  } catch {}
}
