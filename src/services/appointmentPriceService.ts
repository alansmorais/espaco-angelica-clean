import type { Appointment, FinishingAddon, Service } from '../types.ts';
import { formatBRL } from './notificationTemplates.ts';
import { normalizeFinishingAddonId } from './addonService.ts';

export interface AppointmentFinancialSummary {
  totalPrice: number | null;
  totalFormatted: string | null;
  originalPrice: number | null;
  originalFormatted: string | null;
  discountAmount: number;
  discountFormatted: string | null;
  hasDiscount: boolean;
  depositAmount: number;
  depositFormatted: string;
  remainingAmount: number | null;
  remainingFormatted: string | null;
}

export function parseCurrencyNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/^r\$\s*/i, '').replace(/\s+/g, '');
  if (!cleaned || !/^[\d.,]+$/.test(cleaned)) return null;
  let normalized = cleaned;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  if (hasComma && hasDot) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Resolve o valor total somado (procedimento principal + todos os adicionais, inclusive repetidos),
 * eventuais descontos ou valores fechados de pacote, o sinal Pix registrado e o saldo restante a receber.
 */
export function resolveAppointmentFinancialSummary(
  apt: Partial<Appointment> | null | undefined,
  services: Service[] = [],
  addons: FinishingAddon[] = []
): AppointmentFinancialSummary {
  const depositAmount = Number(apt?.depositAmount || 0);
  const safeDeposit = Number.isFinite(depositAmount) && depositAmount > 0 ? Math.round(depositAmount * 100) / 100 : 0;

  const byId = new Map<string, number>();
  const byTitle = new Map<string, number>();

  for (const s of services) {
    if (!s || !Number.isFinite(s.price) || s.price < 0) continue;
    if (s.id) byId.set(s.id.trim().toLowerCase(), s.price);
    if (s.title) byTitle.set(s.title.trim().toLowerCase(), s.price);
  }
  for (const a of addons) {
    if (!a || !Number.isFinite(a.price) || a.price < 0) continue;
    if (a.id) byId.set(a.id.trim().toLowerCase(), a.price);
    if (a.title) byTitle.set(a.title.trim().toLowerCase(), a.price);
    if (Array.isArray(a.legacyIds)) {
      for (const alias of a.legacyIds) {
        if (alias) byId.set(String(alias).trim().toLowerCase(), a.price);
      }
    }
  }

  const lookupPrice = (id?: string, title?: string): number | null => {
    const cleanId = String(id || '').trim();
    if (cleanId) {
      const canonical = normalizeFinishingAddonId(cleanId, addons).toLowerCase();
      if (byId.has(canonical)) return byId.get(canonical)!;
      if (byId.has(cleanId.toLowerCase())) return byId.get(cleanId.toLowerCase())!;
    }
    const cleanTitle = String(title || '').trim().toLowerCase();
    if (cleanTitle && byTitle.has(cleanTitle)) return byTitle.get(cleanTitle)!;
    return null;
  };

  let catalogTotalPrice: number | null = null;

  // 1. Prefer authoritative server/catalog calculation from main serviceId + additionalServiceIds (preserves repeats)
  const rawTitle = String(apt?.serviceTitle || '').trim();
  const segments = rawTitle
    ? rawTitle.split(/\s*\+\s*/).map(seg => seg.trim()).filter(Boolean)
    : [];
  const mainPrice =
    lookupPrice(apt?.serviceId, rawTitle) ??
    (segments.length > 0 ? lookupPrice(undefined, segments[0]) : null);

  const addIds = Array.isArray(apt?.additionalServiceIds) ? apt!.additionalServiceIds! : [];
  if (mainPrice !== null) {
    let sum = mainPrice;
    if (addIds.length > 0) {
      for (const addId of addIds) {
        const addPrice = lookupPrice(addId);
        if (addPrice !== null) sum += addPrice;
      }
    } else if (segments.length > 1) {
      for (let i = 1; i < segments.length; i++) {
        const segPrice = lookupPrice(undefined, segments[i]);
        if (segPrice !== null) sum += segPrice;
      }
    }
    catalogTotalPrice = Math.round(sum * 100) / 100;
  } else if (segments.length > 1) {
    let segSum = 0;
    let matchedAny = false;
    for (const seg of segments) {
      const p = lookupPrice(undefined, seg);
      if (p !== null) {
        segSum += p;
        matchedAny = true;
      }
    }
    if (matchedAny && segSum > 0) {
      catalogTotalPrice = Math.round(segSum * 100) / 100;
    }
  }

  // 2. Apply explicit admin package / discount override if present
  const explicitCustomTotal = parseCurrencyNumber(apt?.customTotalPrice);
  const explicitDiscount = parseCurrencyNumber(apt?.discountAmount);
  const explicitOriginal = parseCurrencyNumber(apt?.originalPrice);

  let totalPrice: number | null = catalogTotalPrice;
  let originalPrice: number | null = explicitOriginal ?? catalogTotalPrice;
  let discountAmount = 0;

  if (explicitCustomTotal !== null && explicitCustomTotal > 0) {
    totalPrice = Math.round(explicitCustomTotal * 100) / 100;
    const baseOriginal = explicitOriginal ?? catalogTotalPrice;
    originalPrice = baseOriginal !== null && baseOriginal > 0 ? Math.round(baseOriginal * 100) / 100 : null;
    if (explicitDiscount !== null && explicitDiscount > 0) {
      discountAmount = Math.round(explicitDiscount * 100) / 100;
    } else if (originalPrice !== null && originalPrice > totalPrice) {
      discountAmount = Math.round((originalPrice - totalPrice) * 100) / 100;
    }
  } else if (explicitDiscount !== null && explicitDiscount > 0 && catalogTotalPrice !== null) {
    discountAmount = Math.min(catalogTotalPrice, Math.round(explicitDiscount * 100) / 100);
    originalPrice = catalogTotalPrice;
    totalPrice = Math.max(0, Math.round((catalogTotalPrice - discountAmount) * 100) / 100);
  }

  // 3. Fall back to server-provided totalPrice or formatted servicePrice string
  if (totalPrice === null) {
    const explicitNumeric = parseCurrencyNumber((apt as any)?.totalPrice);
    if (explicitNumeric !== null && explicitNumeric > 0) {
      totalPrice = Math.round(explicitNumeric * 100) / 100;
    } else {
      const parsedFormatted = parseCurrencyNumber(apt?.servicePrice);
      if (parsedFormatted !== null && parsedFormatted > 0) {
        totalPrice = Math.round(parsedFormatted * 100) / 100;
      }
    }
  }

  const hasDiscount = discountAmount > 0.009 || (
    explicitCustomTotal !== null &&
    originalPrice !== null &&
    Math.abs(originalPrice - explicitCustomTotal) > 0.009
  );
  const remainingAmount =
    totalPrice !== null ? Math.max(0, Math.round((totalPrice - safeDeposit) * 100) / 100) : null;

  return {
    totalPrice,
    totalFormatted: totalPrice !== null ? `R$ ${formatBRL(totalPrice)}` : null,
    originalPrice: originalPrice !== null && originalPrice > 0 ? originalPrice : null,
    originalFormatted: originalPrice !== null && originalPrice > 0 ? `R$ ${formatBRL(originalPrice)}` : null,
    discountAmount,
    discountFormatted: discountAmount > 0 ? `R$ ${formatBRL(discountAmount)}` : null,
    hasDiscount,
    depositAmount: safeDeposit,
    depositFormatted: `R$ ${formatBRL(safeDeposit)}`,
    remainingAmount,
    remainingFormatted: remainingAmount !== null ? `R$ ${formatBRL(remainingAmount)}` : null
  };
}
