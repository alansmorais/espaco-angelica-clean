/**
 * Espaço Angélica do Carmo - Canonical Finishing Add-On Helpers
 *
 * Preços e títulos oficiais dos adicionais vêm exclusivamente do servidor
 * (Google Apps Script / catálogo oficial `getServices`).
 * Este módulo contém apenas normalização de IDs legados, deduplicação e
 * filtragem de elegibilidade — nunca define uma segunda tabela de preços.
 */

import type { AddonEligibleGroup, FinishingAddon, Service } from '../types.ts';
import { isServiceInCategory } from './catalogService.ts';

export const FINISHING_ADDON_DURATION_MINUTES = 30;

export const LEGACY_FINISHING_ADDON_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  'addon-gel': 'adicional-esmaltacao-em-gel',
  'addon-gel-decoracao': 'adicional-esmaltacao-em-gel-decoracao',
  'addon-tradicional': 'adicional-esmaltacao-tradicional',
  'addon-baby-boomer': 'adicional-baby-boomer',
  'addon-encapsulada': 'adicional-encapsulada',
  'addon-cromado': 'adicional-cromado',
  'addon-espelhado': 'adicional-espelhado',
  'addon-olho-gato': 'adicional-olho-de-gato',
  'addon-degrade': 'adicional-degrade',
  'addon-marmorizado': 'adicional-marmorizado',
  'addon-holografico': 'adicional-holografico',
  'addon-reversa-3d': 'adicional-reversa-3d'
});

/**
 * Converte um ID de adicional (canônico ou alias legado como `addon-gel`)
 * para seu identificador canônico único.
 */
export function normalizeFinishingAddonId(
  rawId: string,
  officialAddons: FinishingAddon[] = []
): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();

  for (const addon of officialAddons) {
    if (!addon?.id) continue;
    if (addon.id.toLowerCase() === lower) return addon.id;
    if (Array.isArray(addon.legacyIds) && addon.legacyIds.some(alias => String(alias || '').trim().toLowerCase() === lower)) {
      return addon.id;
    }
  }

  return LEGACY_FINISHING_ADDON_ID_MAP[lower] || trimmed;
}

/**
 * Determina a qual grupo de adicionais o procedimento principal pertence.
 */
export function getServiceAddonGroup(service: Service | null | undefined): AddonEligibleGroup | null {
  if (!service) return null;
  if (isServiceInCategory(service, 'alongamento')) return 'alongamento';
  if (isServiceInCategory(service, 'gel')) return 'gel';
  return null;
}

/**
 * Ordena qualquer lista de procedimentos ou adicionais em ordem alfabética (pt-BR).
 */
export function sortByTitlePtBr<T extends { title: string }>(items: T[] = []): T[] {
  return [...items].sort((a, b) =>
    String(a?.title || '').localeCompare(String(b?.title || ''), 'pt-BR', { sensitivity: 'base' })
  );
}

/**
 * Retorna a duração oficial em minutos de um adicional de acabamento (+30 min padrão).
 */
export function getFinishingAddonDurationMinutes(
  addon: Partial<Pick<FinishingAddon, 'durationMinutes'>> | null | undefined
): number {
  const raw = Number(addon?.durationMinutes);
  return Number.isFinite(raw) && raw > 0 ? raw : FINISHING_ADDON_DURATION_MINUTES;
}

/**
 * Filtra os adicionais oficiais recebidos do servidor que estão ativos e são
 * compatíveis com o procedimento principal selecionado, em ordem alfabética.
 */
export function getEligibleFinishingAddons(
  mainService: Service | null | undefined,
  officialAddons: FinishingAddon[] = []
): FinishingAddon[] {
  const group = getServiceAddonGroup(mainService);
  if (!group) return [];
  const seen = new Set<string>();
  const filtered = officialAddons
    .filter(addon => {
      if (!addon || !addon.id || addon.active === false) return false;
      if (!Number.isFinite(addon.price) || addon.price < 0) return false;
      if (!Array.isArray(addon.eligibleGroups) || !addon.eligibleGroups.includes(group)) return false;
      const key = addon.id.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(addon => ({
      ...addon,
      durationMinutes: getFinishingAddonDurationMinutes(addon)
    }));
  return sortByTitlePtBr(filtered);
}

/**
 * Retorna TODOS os procedimentos ativos do catálogo que podem ser adicionados
 * no mesmo agendamento público (ordem alfabética A-Z), excluindo o próprio serviço
 * principal e respeitando os procedimentos habilitados para a profissional selecionada.
 */
export function getEligiblePublicComboServices(
  mainService: Service | null | undefined,
  catalogServices: Service[] = [],
  professional?: { active?: boolean; allServices?: boolean; serviceIds?: string[] } | null
): Service[] {
  if (!mainService) return [];
  const mainKey = String(mainService.id || '').trim().toLowerCase();
  const seen = new Set<string>();
  const filtered = catalogServices.filter(service => {
    if (!service || !service.id || service.active === false) return false;
    if (!Number.isFinite(service.price) || service.price < 0) return false;
    const key = service.id.trim().toLowerCase();
    if (key === mainKey || seen.has(key)) return false;
    if (professional && professional.allServices !== true) {
      const allowedIds = Array.isArray(professional.serviceIds) ? professional.serviceIds : [];
      if (!allowedIds.some(id => String(id || '').trim().toLowerCase() === key)) return false;
    }
    seen.add(key);
    return true;
  });
  return sortByTitlePtBr(filtered);
}

/**
 * Retorna os serviços ativos de Depilação que podem ser adicionados como combo
 * no agendamento público (ordem alfabética A-Z).
 */
export function getEligiblePublicDepilationAddons(
  mainService: Service | null | undefined,
  catalogServices: Service[] = [],
  professional?: { active?: boolean; allServices?: boolean; serviceIds?: string[] } | null
): Service[] {
  return getEligiblePublicComboServices(mainService, catalogServices, professional).filter(service =>
    isServiceInCategory(service, 'depilacao')
  );
}

/**
 * Normaliza aliases legados para IDs canônicos.
 * - Por padrão (site público): remove duplicatas e o próprio procedimento principal.
 * - Com `allowRepeatedCatalogServices: true` (painel administrativo): mantém deduplicação
 *   para adicionais de acabamento, mas permite repetir qualquer procedimento do catálogo
 *   (inclusive o próprio procedimento principal, ex.: mãe + filha fazendo Pé e Mão).
 */
export function normalizeAdditionalServiceIds(
  rawIds: string[] = [],
  mainServiceId?: string,
  officialAddons: FinishingAddon[] = [],
  options?: { allowRepeatedCatalogServices?: boolean }
): string[] {
  const mainKey = String(mainServiceId || '').trim().toLowerCase();
  const allowRepeatedCatalog = Boolean(options?.allowRepeatedCatalogServices);
  const seen = new Set<string>();
  const seenFinishing = new Set<string>();
  const normalized: string[] = [];

  for (const rawId of rawIds) {
    const canonicalId = normalizeFinishingAddonId(rawId, officialAddons);
    if (!canonicalId) continue;
    const key = canonicalId.toLowerCase();
    const isFinishing = isFinishingAddonId(canonicalId, officialAddons);

    if (allowRepeatedCatalog && !isFinishing) {
      normalized.push(canonicalId);
      continue;
    }

    if (isFinishing) {
      if (seenFinishing.has(key)) continue;
      seenFinishing.add(key);
      normalized.push(canonicalId);
      continue;
    }

    if ((mainKey && key === mainKey) || seen.has(key)) continue;
    seen.add(key);
    normalized.push(canonicalId);
  }

  return normalized;
}

export function countAdditionalServiceOccurrences(ids: string[] = [], targetId: string): number {
  const targetKey = String(targetId || '').trim().toLowerCase();
  if (!targetKey) return 0;
  return ids.reduce((count, id) => (String(id || '').trim().toLowerCase() === targetKey ? count + 1 : count), 0);
}

export function incrementAdditionalServiceId(ids: string[] = [], targetId: string): string[] {
  const clean = String(targetId || '').trim();
  if (!clean) return ids;
  return [...ids, clean];
}

export function decrementAdditionalServiceId(ids: string[] = [], targetId: string): string[] {
  const targetKey = String(targetId || '').trim().toLowerCase();
  const idx = ids.findIndex(id => String(id || '').trim().toLowerCase() === targetKey);
  if (idx === -1) return ids;
  return [...ids.slice(0, idx), ...ids.slice(idx + 1)];
}

/**
 * Normaliza texto para busca rápida nos adicionais (remove acentos e ignora maiúsculas/minúsculas).
 * Ex.: "degrade" encontra "Degradê", "pe" encontra "Pé", "depilacao" encontra "Depilação".
 */
export function normalizeAddonSearchText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesAddonSearch(title: string, query: string): boolean {
  const normalizedQuery = normalizeAddonSearchText(query);
  if (!normalizedQuery) return true;
  return normalizeAddonSearchText(title).includes(normalizedQuery);
}

/**
 * Verifica se um ID corresponde a um adicional de acabamento oficial
 * (que não altera a duração do procedimento principal).
 */
export function isFinishingAddonId(
  rawId: string,
  officialAddons: FinishingAddon[] = []
): boolean {
  const trimmed = String(rawId || '').trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed in LEGACY_FINISHING_ADDON_ID_MAP) return true;
  if (Object.values(LEGACY_FINISHING_ADDON_ID_MAP).includes(trimmed)) return true;
  return officialAddons.some(addon => {
    if (!addon?.id) return false;
    if (addon.id.toLowerCase() === trimmed) return true;
    return Array.isArray(addon.legacyIds) && addon.legacyIds.some(alias => String(alias || '').trim().toLowerCase() === trimmed);
  });
}
