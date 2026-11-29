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
 * Filtra os adicionais oficiais recebidos do servidor que estão ativos e são
 * compatíveis com o procedimento principal selecionado.
 */
export function getEligibleFinishingAddons(
  mainService: Service | null | undefined,
  officialAddons: FinishingAddon[] = []
): FinishingAddon[] {
  const group = getServiceAddonGroup(mainService);
  if (!group) return [];
  const seen = new Set<string>();
  return officialAddons.filter(addon => {
    if (!addon || !addon.id || addon.active === false) return false;
    if (!Number.isFinite(addon.price) || addon.price < 0) return false;
    if (!Array.isArray(addon.eligibleGroups) || !addon.eligibleGroups.includes(group)) return false;
    const key = addon.id.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Normaliza aliases legados para IDs canônicos e remove duplicatas ou
 * referências ao próprio procedimento principal.
 */
export function normalizeAdditionalServiceIds(
  rawIds: string[] = [],
  mainServiceId?: string,
  officialAddons: FinishingAddon[] = []
): string[] {
  const mainKey = String(mainServiceId || '').trim().toLowerCase();
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const rawId of rawIds) {
    const canonicalId = normalizeFinishingAddonId(rawId, officialAddons);
    if (!canonicalId) continue;
    const key = canonicalId.toLowerCase();
    if ((mainKey && key === mainKey) || seen.has(key)) continue;
    seen.add(key);
    normalized.push(canonicalId);
  }

  return normalized;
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
