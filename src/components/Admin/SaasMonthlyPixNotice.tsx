import React, { useState, useEffect } from 'react';
import {
  EspacoBillingStatusResponse,
  createEspacoBillingCharge
} from '../../services/saasBillingService';

interface SaasMonthlyPixNoticeProps {
  status: EspacoBillingStatusResponse;
  adminSessionToken: string;
  isChecking: boolean;
  onStatusUpdated: (next: EspacoBillingStatusResponse) => void;
  onRefreshStatus: () => Promise<EspacoBillingStatusResponse | null>;
}

export const SaasMonthlyPixNotice: React.FC<SaasMonthlyPixNoticeProps> = ({
  status,
  adminSessionToken,
  isChecking,
  onStatusUpdated,
  onRefreshStatus
}) => {
  const { cycle, asaas } = status;
  const [expanded, setExpanded] = useState(true);
  const [payerName, setPayerName] = useState(asaas.payerName || 'Espaço Angélica do Carmo');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [mobilePhone, setMobilePhone] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [copiedPix, setCopiedPix] = useState(false);

  useEffect(() => {
    if (asaas.payerName) {
      setPayerName(current => current || asaas.payerName);
    }
  }, [asaas.payerName]);

  if (!cycle.showNotice) return null;

  const isLocked = cycle.locked;
  const isGrace = cycle.phase === 'grace_period';
  const amountLabel = status.amountFormatted || asaas.pendingPayment?.amountFormatted || 'R$ 150,00';
  const pendingPayment = asaas.pendingPayment;

  const containerClasses = isLocked
    ? 'rounded-2xl border-2 border-red-300 bg-white shadow-lg overflow-hidden'
    : isGrace
    ? 'mb-6 rounded-2xl border-2 border-red-300 bg-red-50/70 shadow-sm overflow-hidden'
    : 'mb-6 rounded-2xl border-2 border-[#D4AF37] bg-[#FDFBF9] shadow-sm overflow-hidden';

  const badgeClasses = isLocked || isGrace
    ? 'bg-red-100 text-red-800 border border-red-200'
    : 'bg-[#FBF2D5] text-[#3C2F00] border border-[#E8D9B5]';

  const badgeText = isLocked
    ? 'Acesso bloqueado · Pix pendente'
    : isGrace
    ? cycle.graceDaysRemaining === 1
      ? 'Último dia antes do bloqueio'
      : `Prazo extra: restam ${cycle.graceDaysRemaining} dias`
    : cycle.phase === 'due_today'
    ? 'Vence hoje · Dia 10'
    : `Fechamento do mês · Vence dia 10`;

  const handleCopyPix = async () => {
    if (!pendingPayment?.pixPayload) return;
    try {
      await navigator.clipboard.writeText(pendingPayment.pixPayload);
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 2600);
    } catch {
      setErrorMessage('Não foi possível copiar automaticamente. Selecione o código acima e copie manualmente.');
    }
  };

  const handleCheckPayment = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    const updated = await onRefreshStatus();
    if (updated?.cycle?.paid || !updated?.cycle?.showNotice) {
      return;
    }
    setInfoMessage('Pagamento ainda aguardando confirmação do Asaas. Se você acabou de fazer o Pix, aguarde alguns segundos e clique novamente.');
  };

  const handleGeneratePix = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    setIsGenerating(true);
    try {
      const result = await createEspacoBillingCharge(adminSessionToken, {
        payerName: payerName.trim(),
        cpfCnpj: cpfCnpj.trim() || undefined,
        mobilePhone: mobilePhone.trim() || undefined
      });
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }
      onStatusUpdated(result.data);
      if (result.data.alreadyPaid || result.data.cycle.paid) {
        setInfoMessage('Pagamento já confirmado no Asaas!');
      } else {
        setCpfCnpj('');
        setInfoMessage('QR Code Pix gerado pelo Asaas! Assim que o banco confirmar o pagamento, a liberação acontece automaticamente.');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <section className={containerClasses} aria-label="Aviso mensal de pagamento Pix">
      {/* Header Banner */}
      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#E8D9B5]/80">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isLocked || isGrace
                ? 'bg-red-100 text-red-700 border border-red-200'
                : 'bg-[#FBF2D5] text-[#9A7410] border border-[#E8D9B5]'
            }`}
          >
            <span className="material-symbols-outlined text-[22px]">
              {isLocked ? 'lock' : isGrace ? 'warning' : 'pix'}
            </span>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-syne text-sm sm:text-base font-bold text-[#49382E]">
                {cycle.headline}
              </h2>
              <span className={`px-2.5 py-0.5 rounded-full font-jakarta text-[11px] font-bold ${badgeClasses}`}>
                {badgeText}
              </span>
            </div>
            <p className="font-jakarta text-xs text-[#6B5B4E] mt-1 leading-relaxed">
              {cycle.message}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-jakarta text-[11px] text-[#786C63]">
              <span>
                <strong className="text-[#49382E]">Valor mensal:</strong> {amountLabel}
              </span>
              <span>
                <strong className="text-[#49382E]">Referência:</strong> {cycle.cycleLabel}
              </span>
              <span>
                <strong className="text-[#49382E]">Vencimento:</strong> {cycle.dueDateBr}
              </span>
              {!isLocked && (
                <span>
                  <strong className="text-[#49382E]">Prazo máximo antes do bloqueio:</strong> {cycle.graceEndsDateBr}
                </span>
              )}
            </div>
          </div>
        </div>

        {!isLocked && (
          <button
            type="button"
            onClick={() => setExpanded(prev => !prev)}
            className="self-start sm:self-center px-3.5 py-1.5 rounded-full bg-white hover:bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-jakarta text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <span>{expanded ? 'Ocultar Pix' : 'Ver dados Pix'}</span>
            <span className="material-symbols-outlined text-[16px]">
              {expanded ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        )}
      </div>

      {/* Payment Details Body */}
      {(isLocked || expanded) && (
        <div className="p-4 sm:p-6 bg-white space-y-4">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs">
              {errorMessage}
            </div>
          )}
          {infoMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-jakarta text-xs">
              {infoMessage}
            </div>
          )}

          {pendingPayment && pendingPayment.pixPayload ? (
            <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-5 items-start">
              {/* QR Code Column */}
              <div className="flex flex-col items-center justify-center p-4 rounded-2xl border border-[#E8D9B5] bg-[#FDFBF9]">
                {pendingPayment.encodedImage ? (
                  <img
                    src={`data:image/png;base64,${pendingPayment.encodedImage}`}
                    alt="QR Code Pix Asaas"
                    className="w-48 h-48 object-contain rounded-lg bg-white p-1 border border-[#E8D9B5]"
                  />
                ) : (
                  <div className="w-48 h-48 flex flex-col items-center justify-center rounded-lg bg-white border border-dashed border-[#D4AF37] text-center p-4">
                    <span className="material-symbols-outlined text-[36px] text-[#D4AF37] mb-2">qr_code_2</span>
                    <span className="font-jakarta text-xs text-[#786C63]">
                      Use o código Pix Copia e Cola ao lado ou abra a fatura Asaas.
                    </span>
                  </div>
                )}
                <span className="mt-2 font-jakarta text-[11px] text-[#786C63] text-center">
                  Escaneie com o app do seu banco
                </span>
              </div>

              {/* Copy-and-Paste & Actions Column */}
              <div className="space-y-3 min-w-0">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-jakarta text-[11px] font-bold">
                  <span className="material-symbols-outlined text-[15px]">verified</span>
                  <span>Assinatura Mensal Recorrente · Asaas Pix (Liberação automática)</span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-jakarta text-xs text-[#6B5B4E]">
                  <span>
                    <strong className="text-[#49382E]">Cobrança:</strong>{' '}
                    <code className="px-1.5 py-0.5 rounded bg-[#F7EFEA] text-[#49382E] text-[11px]">
                      {pendingPayment.paymentId || '—'}
                    </code>
                  </span>
                  <span>
                    <strong className="text-[#49382E]">Valor:</strong> {pendingPayment.amountFormatted || amountLabel}
                  </span>
                  {pendingPayment.dueDateBr && (
                    <span>
                      <strong className="text-[#49382E]">Vencimento fatura:</strong> {pendingPayment.dueDateBr}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block font-jakarta text-xs font-bold text-[#49382E] mb-1">
                    Pix Copia e Cola (Asaas)
                  </label>
                  <textarea
                    readOnly
                    rows={3}
                    value={pendingPayment.pixPayload}
                    className="w-full rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-2.5 font-mono text-[11px] text-[#49382E] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyPix()}
                    className="px-4 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {copiedPix ? 'check' : 'content_copy'}
                    </span>
                    <span>{copiedPix ? 'Pix copiado!' : 'Copiar Pix Copia e Cola'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCheckPayment()}
                    disabled={isChecking}
                    className="px-4 py-2.5 rounded-full bg-[#49382E] hover:bg-[#3C2F00] text-white font-jakarta text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <span className={`material-symbols-outlined text-[16px] ${isChecking ? 'animate-spin' : ''}`}>
                      {isChecking ? 'sync' : 'verified_user'}
                    </span>
                    <span>{isChecking ? 'Verificando no Asaas...' : 'Já paguei · verificar agora'}</span>
                  </button>

                  {pendingPayment.invoiceUrl && (
                    <a
                      href={pendingPayment.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2.5 rounded-full bg-white hover:bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-jakarta text-xs font-semibold flex items-center gap-1.5"
                    >
                      <span>Abrir fatura Asaas</span>
                      <span className="material-symbols-outlined text-[15px]">open_in_new</span>
                    </a>
                  )}
                </div>

                <p className="font-jakarta text-[11px] text-[#786C63]">
                  Assim que o banco confirmar o Pix, o Asaas avisa o sistema automaticamente e este aviso desaparece na hora.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleGeneratePix} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-syne text-sm font-bold text-[#49382E]">
                    Gerar QR Code Pix Automático (Asaas · {amountLabel}/mês)
                  </h3>
                  <p className="font-jakarta text-xs text-[#786C63] mt-0.5">
                    Mesmo fluxo do SaaS: informe seu CPF/CNPJ apenas na primeira emissão para ativar a cobrança mensal do dia 10 com liberação automática.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-jakarta text-[11px] font-bold">
                  Asaas Pix
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-jakarta text-xs font-semibold text-[#49382E] mb-1">
                    Nome completo ou Razão Social
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={payerName}
                    onChange={e => setPayerName(e.target.value)}
                    placeholder="Espaço Angélica do Carmo"
                    className="w-full rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] px-3 py-2 font-jakarta text-xs text-[#49382E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block font-jakarta text-xs font-semibold text-[#49382E] mb-1">
                    CPF ou CNPJ (obrigatório Asaas)
                  </label>
                  <input
                    type="text"
                    required={!asaas.hasCpfCnpj}
                    maxLength={18}
                    inputMode="numeric"
                    value={cpfCnpj}
                    onChange={e => setCpfCnpj(e.target.value)}
                    placeholder={
                      asaas.cpfCnpjMasked
                        ? `Salvo: ${asaas.cpfCnpjMasked} (opcional alterar)`
                        : 'Somente números (11 ou 14 dígitos)'
                    }
                    className="w-full rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] px-3 py-2 font-jakarta text-xs text-[#49382E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block font-jakarta text-xs font-semibold text-[#49382E] mb-1">
                    WhatsApp / Celular (opcional)
                  </label>
                  <input
                    type="tel"
                    maxLength={20}
                    value={mobilePhone}
                    onChange={e => setMobilePhone(e.target.value)}
                    placeholder="(12) 99999-9999"
                    className="w-full rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] px-3 py-2 font-jakarta text-xs text-[#49382E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={isGenerating || !asaas.enabled}
                  className="px-5 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[17px]">
                    {isGenerating ? 'sync' : 'qr_code_2'}
                  </span>
                  <span>{isGenerating ? 'Gerando Pix no Asaas...' : 'Gerar QR Code Pix Automático'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCheckPayment()}
                  disabled={isChecking}
                  className="px-4 py-2.5 rounded-full bg-white hover:bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-jakarta text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <span className={`material-symbols-outlined text-[16px] ${isChecking ? 'animate-spin' : ''}`}>
                    refresh
                  </span>
                  <span>{isChecking ? 'Verificando...' : 'Já paguei · verificar agora'}</span>
                </button>
              </div>

              <p className="font-jakarta text-[11px] text-[#786C63]">
                Pagamento processado com segurança via <strong>Asaas</strong>. Nos próximos meses, a cobrança Pix do dia 10 aparece pronta automaticamente entre os dias 7 e 10. Nenhum dado da agenda é perdido durante bloqueios.
              </p>
            </form>
          )}
        </div>
      )}
    </section>
  );
};
