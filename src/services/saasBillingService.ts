export const SAAS_BILLING_API_BASE =
  'https://alansm-booking-api-production.alanpkmorais.workers.dev';

export type EspacoBillingPhase =
  | 'upcoming'
  | 'due_soon'
  | 'due_today'
  | 'grace_period'
  | 'locked'
  | 'paid';

export interface EspacoBillingCycle {
  cycleMonth: string;
  cycleLabel: string;
  todayIso: string;
  dueDate: string;
  dueDateBr: string;
  graceEndsDate: string;
  graceEndsDateBr: string;
  lockDate: string;
  lockDateBr: string;
  phase: EspacoBillingPhase;
  showNotice: boolean;
  locked: boolean;
  paid: boolean;
  daysUntilDue: number;
  graceDaysRemaining: number;
  headline: string;
  message: string;
}

export interface EspacoAsaasPendingPayment {
  paymentId: string;
  status: string;
  planId: string;
  amountMinor: number;
  amountFormatted: string;
  dueDate: string;
  dueDateBr: string;
  invoiceUrl: string;
  pixPayload: string;
  encodedImage: string;
  expirationDate: string;
}

export interface EspacoBillingStatusResponse {
  ok: true;
  alreadyPaid?: boolean;
  tenantId: string;
  tenantName?: string;
  planId?: string;
  planName?: string;
  amountMinor?: number;
  amountFormatted?: string;
  billingDay?: number;
  noticeStartDay?: number;
  graceDays?: number;
  cycle: EspacoBillingCycle;
  asaas: {
    enabled: boolean;
    environment: 'production' | 'sandbox' | string;
    subscriptionId: string;
    hasCpfCnpj: boolean;
    cpfCnpjMasked: string;
    payerName: string;
    pendingPayment: EspacoAsaasPendingPayment | null;
  };
}

export interface EspacoBillingChargePayload {
  payerName?: string;
  cpfCnpj?: string;
  mobilePhone?: string;
}

export async function fetchEspacoBillingStatus(
  adminSessionToken: string
): Promise<{ ok: true; data: EspacoBillingStatusResponse } | { ok: false; error: string }> {
  const token = String(adminSessionToken || '').trim();
  if (!token) {
    return { ok: false, error: 'Sessão administrativa ausente.' };
  }

  try {
    const response = await fetch(`${SAAS_BILLING_API_BASE}/api/espaco-angelica/billing-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({})
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.ok !== true || !payload.cycle) {
      return {
        ok: false,
        error: payload?.error?.message || 'Não foi possível consultar a mensalidade no momento.'
      };
    }
    return { ok: true, data: payload as EspacoBillingStatusResponse };
  } catch {
    // Fail open on transient network failures so the owner is never accidentally locked out.
    return { ok: false, error: 'Falha de rede ao consultar o status da mensalidade.' };
  }
}

export async function createEspacoBillingCharge(
  adminSessionToken: string,
  input: EspacoBillingChargePayload
): Promise<{ ok: true; data: EspacoBillingStatusResponse } | { ok: false; error: string }> {
  const token = String(adminSessionToken || '').trim();
  if (!token) {
    return { ok: false, error: 'Sessão administrativa ausente.' };
  }

  try {
    const response = await fetch(`${SAAS_BILLING_API_BASE}/api/espaco-angelica/billing-charge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        payerName: input.payerName || undefined,
        cpfCnpj: input.cpfCnpj || undefined,
        mobilePhone: input.mobilePhone || undefined
      })
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.ok !== true || !payload.cycle) {
      return {
        ok: false,
        error: payload?.error?.message || 'Não foi possível gerar o Pix no Asaas. Verifique os dados e tente novamente.'
      };
    }
    return { ok: true, data: payload as EspacoBillingStatusResponse };
  } catch {
    return { ok: false, error: 'Falha de conexão com o Asaas. Tente novamente em instantes.' };
  }
}
