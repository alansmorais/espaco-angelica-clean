/**
 * Template oficial aprovado para mensagens de pré-agendamento do Espaço Angelica do Carmo.
 * Preserva integralmente a política de agendamento (sinal de 40% e aviso mínimo de 24h).
 */

export const DEPOSIT_RATE = 0.4;

export function calculateDeposit40(servicePrice: number, depositPercent: number = 40): number {
  const safePercent = Number.isFinite(depositPercent) ? Math.min(100, Math.max(0, depositPercent)) : 40;
  return Math.round(servicePrice * (safePercent / 100) * 100) / 100;
}

export function calculateFullPrepayment(servicePrice: number): number {
  return Math.round(servicePrice * 100) / 100;
}

export function calculateRemainingBalance(servicePrice: number, depositAmount: number): number {
  return Math.max(0, Math.round((servicePrice - depositAmount) * 100) / 100);
}

export function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export interface PreBookingTemplateData {
  clientName: string;
  serviceTitle: string;
  servicePrice?: string;
  date: string;
  time: string;
  depositAmount: number;
  remainingBalance?: number;
  paymentMode?: 'sinal_40' | 'pre_pagamento_100';
  pixKey?: string;
  pixBeneficiary?: string;
  depositPercent?: number;
  notes?: string;
  professionalName?: string;
}

function formatDateForWhatsAppMessage(rawDate: string): string {
  const clean = String(rawDate || '').trim();
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  return clean;
}

/**
 * Constrói a mensagem oficial aprovada pela Angélica com os dados reais da reserva.
 */
export function buildOfficialPreBookingWhatsAppMessage(data: PreBookingTemplateData): string {
  const formattedDate = formatDateForWhatsAppMessage(data.date);
  const observation = String(data.notes || '').trim();
  const profLine = data.professionalName && String(data.professionalName).trim()
    ? [`Profissional: ${String(data.professionalName).trim()}`]
    : [];

  return [
    'Olá! Tudo bem?',
    '',
    `Meu nome é ${data.clientName} e acabei de realizar um agendamento pelo site do Espaço Angélica do Carmo Unhas`,
    '',
    ...profLine,
    `Procedimento: ${data.serviceTitle}`,
    `Data: ${formattedDate}`,
    `Horário: ${data.time}`,
    '',
    `Observação: ${observation}`,
    '',
    'Poderia me enviar a chave Pix para confirmar meu horário? Desde já, agradeço pela atenção!'
  ].join('\n');
}

/**
 * Modelo padrão oficial de confirmação enviada pelo painel administrativo para a cliente.
 */
export const OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE = [
  'Olá, {cliente}!',
  '',
  'Seu agendamento está *confirmado!*',
  '',
  '*Data:* {data}',
  '*Horário:* {horario}',
  '*Procedimento:* {servico}',
  '',
  '*Valor podendo surgir alterações caso necessite adicionais.*',
  '',
  'Até breve!',
  '',
  '*Espaço Angelica do Carmo*',
  '_Felicidade é fazer as unhas !_'
].join('\n');

export function buildAdminConfirmationWhatsAppMessage(
  data: {
    clientName?: string;
    serviceTitle?: string;
    date?: string;
    time?: string;
    servicePrice?: string;
    depositAmount?: number;
    studioAddress?: string;
  },
  customTemplate?: string
): string {
  const template = (customTemplate && customTemplate.trim()) || OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE;
  const formattedDate = formatDateForWhatsAppMessage(data.date || '');
  return template
    .replace(/{cliente}/g, String(data.clientName || '').trim())
    .replace(/{servico}/g, String(data.serviceTitle || 'Procedimento').trim())
    .replace(/{data}/g, formattedDate)
    .replace(/{horario}/g, String(data.time || '').trim())
    .replace(/{valor}/g, String(data.servicePrice || '').trim())
    .replace(/{sinal}/g, data.depositAmount ? `R$ ${formatBRL(data.depositAmount)}` : '')
    .replace(/{endereco}/g, String(data.studioAddress || '').trim());
}

/**
 * Retorna o link oficial do WhatsApp da Angélica com a mensagem pré-preenchida.
 */
export function buildOfficialWhatsAppUrl(data: PreBookingTemplateData, phone: string = '5512974062241'): string {
  const digits = phone.replace(/\D/g, '');
  const cleanPhone = digits.startsWith('55') ? digits : (digits ? `55${digits}` : '5512974062241');
  const message = buildOfficialPreBookingWhatsAppMessage(data);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

const PORTUGUESE_MONTHS: Record<string, string> = {
  jan: '01', janeiro: '01',
  fev: '02', fevereiro: '02',
  mar: '03', marco: '03', março: '03',
  abr: '04', abril: '04',
  mai: '05', maio: '05',
  jun: '06', junho: '06',
  jul: '07', julho: '07',
  ago: '08', agosto: '08',
  set: '09', setembro: '09',
  out: '10', outubro: '10',
  nov: '11', novembro: '11',
  dez: '12', dezembro: '12'
};

/**
 * Normaliza qualquer formato de data (ex: 'Quarta, 13 Nov', '2024-11-13', '13/11/2024', '13 Nov')
 * em uma chave canônica 'MM-DD' sem risco de falsos positivos em comparações parciais.
 */
export function normalizeDateKey(rawDate?: string): string {
  if (!rawDate || typeof rawDate !== 'string') return '';
  const clean = rawDate
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!clean) return '';

  // 1. Formato ISO YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, , m, d] = isoMatch;
    return `${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 2. Formato DD/MM/YYYY ou DD/MM
  const slashMatch = clean.match(/^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?/);
  if (slashMatch) {
    const [, d, m] = slashMatch;
    return `${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 3. Formato textual brasileiro: 'Quarta, 13 Nov', '13 de Novembro', '13 Nov'
  const dayMatch = clean.match(/\b([0-3]?\d)\b/);
  const monthMatch = clean.match(/\b(jan(?:eiro)?|fev(?:ereiro)?|mar(?:co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)\b/);

  if (dayMatch && monthMatch) {
    const day = dayMatch[1].padStart(2, '0');
    const monthKey = monthMatch[1];
    const month = PORTUGUESE_MONTHS[monthKey] || monthKey;
    return `${month}-${day}`;
  }

  // Fallback seguro: string limpa sem pontuações nem espaços múltiplos
  return clean.replace(/[,\.\-\/]/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractExplicitYear(rawDate?: string): string {
  const clean = String(rawDate || '').trim();
  if (!clean) return '';
  const iso = clean.match(/^(\d{4})-\d{1,2}-\d{1,2}/);
  if (iso) return iso[1];
  const dmy = clean.match(/^\d{1,2}[/.]\d{1,2}[/.](\d{4})/);
  if (dmy) return dmy[1];
  const anyYear = clean.match(/\b((?:19|20)\d{2})\b/);
  return anyYear ? anyYear[1] : '';
}

/**
 * Compara se duas representações de data se referem exatamente ao mesmo dia calendário,
 * sem falsos positivos causados por substrings, dias da semana parciais ou anos diferentes.
 */
export function areDatesEqual(dateA?: string, dateB?: string): boolean {
  if (!dateA || !dateB) return false;
  const aTrim = dateA.trim().toLowerCase();
  const bTrim = dateB.trim().toLowerCase();
  if (aTrim === bTrim) return true;

  const yearA = extractExplicitYear(aTrim);
  const yearB = extractExplicitYear(bTrim);
  if (yearA && yearB && yearA !== yearB) return false;

  const keyA = normalizeDateKey(aTrim);
  const keyB = normalizeDateKey(bTrim);
  return Boolean(keyA && keyB && keyA === keyB);
}

/**
 * Normaliza datas de agendamento para o formato canônico `yyyy-MM-dd` (ex.: `01/12/2026` -> `2026-12-01`).
 * Retorna string vazia se a data for inválida ou inexistente no calendário.
 */
export function normalizeCanonicalAppointmentDate(value?: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmyMatch = raw.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (dmyMatch) {
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  } else {
    return '';
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return '';
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Normaliza horários de agendamento (inclusive formatos localizados como `13.30`) para `HH:mm`.
 * Retorna string vazia se o horário for inválido.
 */
export function normalizeCanonicalAppointmentTime(value?: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{1,2})\s*[:.hH]\s*(\d{2})(?:[:.]\d{2})?$/);
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return '';
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export const FULL_NAME_REQUIRED_ERROR = 'Informe nome e sobrenome completos (ex.: Maria Silva).';

const NAME_CONNECTORS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/**
 * Valida se o nome informado contém pelo menos nome e sobrenome (2+ palavras reais),
 * ignorando preposições comuns em português (de, da, do, das, dos, e).
 */
export function hasFullNameWithSurname(rawName?: string): boolean {
  const clean = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  const meaningfulParts = clean
    .split(' ')
    .map(part => part.replace(/[^A-Za-zÀ-ÿ'-]/g, ''))
    .filter(part => part.length >= 2 && !NAME_CONNECTORS.has(part.toLowerCase()));
  return meaningfulParts.length >= 2;
}


