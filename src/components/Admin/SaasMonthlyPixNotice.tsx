import React, { useMemo, useState } from 'react';
import {
  EspacoBillingStatusResponse,
  reportEspacoDirectPixPayment
} from '../../services/saasBillingService';
import {
  DIRECT_PIX_KEY,
  DIRECT_PIX_KEY_FORMATTED,
  DIRECT_PIX_KEY_TYPE,
  DIRECT_PIX_RECIPIENT_CITY,
  DIRECT_PIX_RECIPIENT_NAME,
  buildDirectPixBrCode,
  renderDirectPixQrDataUri
} from '../../utils/directPixQr';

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
  const { cycle } = status;
  const [expanded, setExpanded] = useState(true);
  const [isReporting, setIsReporting] = useState(false);
  const [reportedLocal, setReportedLocal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);

  const directPix = useMemo(() => {
    const key = status.pix?.key || DIRECT_PIX_KEY;
    const keyFormatted = status.pix?.keyFormatted || DIRECT_PIX_KEY_FORMATTED;
    const keyType = status.pix?.keyType || DIRECT_PIX_KEY_TYPE;
    const recipientName = status.pix?.recipientName || DIRECT_PIX_RECIPIENT_NAME;
    const recipientCity = status.pix?.recipientCity || DIRECT_PIX_RECIPIENT_CITY;
    const amountMinor = status.pix?.amountMinor || status.amountMinor || 15000;
    const amountFormatted = status.pix?.amountFormatted || status.amountFormatted || 'R$ 150,00';
    const txid = status.pix?.txid || `ANGELICA${String(cycle.cycleMonth || '2027-01').replace('-', '')}`;
    const brCode =
      status.pix?.brCode ||
      buildDirectPixBrCode({
        key,
        name: recipientName,
        city: recipientCity,
        amountMinor,
        txid
      });
    const qrDataUri = renderDirectPixQrDataUri(brCode, 192);
    return {
      key,
      keyFormatted,
      keyType,
      recipientName,
      amountMinor,
      amountFormatted,
      txid,
      brCode,
      qrDataUri
    };
  }, [status, cycle.cycleMonth]);

  if (!cycle.showNotice) return null;

  const isLocked = cycle.locked;
  const isGrace = cycle.phase === 'grace_period';
  const isPendingReview = status.paymentStatus === 'pending_review' || reportedLocal;

  const containerClasses = isLocked
    ? 'rounded-2xl border-2 border-red-300 bg-white shadow-lg overflow-hidden'
    : isGrace
    ? 'mb-6 rounded-2xl border-2 border-red-300 bg-red-50/70 shadow-sm overflow-hidden'
    : 'mb-6 rounded-2xl border-2 border-[#D4AF37] bg-[#FDFBF9] shadow-sm overflow-hidden';

  const badgeClasses = isPendingReview
    ? 'bg-blue-100 text-blue-800 border border-blue-200'
    : isLocked || isGrace
    ? 'bg-red-100 text-red-800 border border-red-200'
    : 'bg-[#FBF2D5] text-[#3C2F00] border border-[#E8D9B5]';

  const badgeText = isPendingReview
    ? 'Pix avisado · Aguardando conferência'
    : isLocked
    ? 'Acesso bloqueado · Pix pendente'
    : isGrace
    ? cycle.graceDaysRemaining === 1
      ? 'Último dia antes do bloqueio'
      : `Prazo extra: restam ${cycle.graceDaysRemaining} dias`
    : cycle.phase === 'due_today'
    ? 'Vence hoje · Dia 10'
    : 'Fechamento do mês · Vence dia 10';

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(directPix.key);
      setCopiedKey(true);
      setErrorMessage(null);
      setTimeout(() => setCopiedKey(false), 2600);
    } catch {
      setErrorMessage(`Copie manualmente a chave Pix (${directPix.keyType}): ${directPix.key}`);
    }
  };

  const handleCopyPix = async () => {
    try {
      await navigator.clipboard.writeText(directPix.brCode);
      setCopiedPix(true);
      setErrorMessage(null);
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
    setInfoMessage(
      'Pagamento ainda aguardando conferência manual. Assim que for confirmado, este aviso desaparece automaticamente.'
    );
  };

  const handleReportPix = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsReporting(true);
    try {
      const result = await reportEspacoDirectPixPayment(adminSessionToken, {
        payerName: 'Espaço Angélica do Carmo',
        note: `Pix direto mensalidade ${cycle.cycleLabel}`
      });
      if (result.ok) {
        onStatusUpdated(result.data);
        if (result.data.alreadyPaid || result.data.cycle.paid) {
          setInfoMessage('Pagamento já confirmado! Acesso liberado.');
          return;
        }
      }
      setReportedLocal(true);
      setInfoMessage(
        'Aviso registrado! Vamos conferir o seu Pix manualmente e liberar o ciclo assim que o recebimento for confirmado.'
      );
    } finally {
      setIsReporting(false);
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
                <strong className="text-[#49382E]">Valor mensal:</strong> {directPix.amountFormatted}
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

      {/* Direct Pix Payment Details Body */}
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
          {isPendingReview && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-jakarta text-xs flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px] text-blue-700 shrink-0">schedule</span>
              <span>
                <strong>Pagamento avisado!</strong> Estamos conferindo o seu Pix manualmente. Assim que for confirmado, este aviso desaparece automaticamente.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-5 items-start">
            {/* QR Code Column */}
            <div className="flex flex-col items-center justify-center p-4 rounded-2xl border border-[#E8D9B5] bg-[#FDFBF9]">
              {directPix.qrDataUri ? (
                <img
                  src={directPix.qrDataUri}
                  alt="QR Code Pix Direto"
                  className="w-48 h-48 object-contain rounded-lg bg-white p-1 border border-[#E8D9B5]"
                />
              ) : (
                <div className="w-48 h-48 flex flex-col items-center justify-center rounded-lg bg-white border border-dashed border-[#D4AF37] text-center p-4">
                  <span className="material-symbols-outlined text-[36px] text-[#D4AF37] mb-2">qr_code_2</span>
                  <span className="font-jakarta text-xs text-[#786C63]">
                    Use a chave Pix ou o código Copia e Cola ao lado.
                  </span>
                </div>
              )}
              <span className="mt-2 font-jakarta text-[11px] text-[#786C63] text-center">
                Escaneie no app do seu banco
              </span>
            </div>

            {/* Key, Copy-and-Paste & Manual Report Column */}
            <div className="space-y-3 min-w-0">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-jakarta text-[11px] font-bold">
                <span className="material-symbols-outlined text-[15px]">verified</span>
                <span>Pix Direto · Conferência Manual · {directPix.amountFormatted}</span>
              </div>

              <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-1.5 font-jakarta text-xs text-[#6B5B4E]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-[#49382E]">Chave Pix ({directPix.keyType}):</strong>{' '}
                    <code className="px-1.5 py-0.5 rounded bg-white border border-[#E8D9B5] text-[#49382E] font-mono text-[11px]">
                      {directPix.keyFormatted}
                    </code>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyKey()}
                    className="px-3 py-1 rounded-full bg-white hover:bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-jakarta text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      {copiedKey ? 'check' : 'content_copy'}
                    </span>
                    <span>{copiedKey ? 'Chave copiada!' : 'Copiar chave Pix'}</span>
                  </button>
                </div>
                <div>
                  <strong className="text-[#49382E]">Favorecido:</strong> {directPix.recipientName}
                </div>
                <div>
                  <strong className="text-[#49382E]">Valor:</strong> {directPix.amountFormatted} &nbsp;·&nbsp;{' '}
                  <strong className="text-[#49382E]">Identificador:</strong>{' '}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-[#E8D9B5] text-[#49382E] text-[11px]">
                    {directPix.txid}
                  </code>
                </div>
              </div>

              <div>
                <label className="block font-jakarta text-xs font-bold text-[#49382E] mb-1">
                  Pix Copia e Cola
                </label>
                <textarea
                  readOnly
                  rows={2}
                  value={directPix.brCode}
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
                  onClick={() => void handleReportPix()}
                  disabled={isReporting}
                  className="px-4 py-2.5 rounded-full bg-[#49382E] hover:bg-[#3C2F00] text-white font-jakarta text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <span className={`material-symbols-outlined text-[16px] ${isReporting ? 'animate-spin' : ''}`}>
                    {isReporting ? 'sync' : 'send'}
                  </span>
                  <span>
                    {isReporting
                      ? 'Enviando aviso...'
                      : isPendingReview
                      ? 'Avisar novamente'
                      : 'Já fiz o Pix · Avisar'}
                  </span>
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
                  <span>{isChecking ? 'Verificando...' : 'Verificar liberação'}</span>
                </button>
              </div>

              <p className="font-jakarta text-[11px] text-[#786C63]">
                Após fazer o Pix direto para a chave <strong>{directPix.keyFormatted}</strong>, clique em{' '}
                <strong>Já fiz o Pix · Avisar</strong>. Assim que o pagamento for conferido manualmente, o aviso some automaticamente. Nenhum dado da agenda é perdido durante bloqueios.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
