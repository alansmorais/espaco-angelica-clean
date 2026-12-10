import React, { useState } from 'react';
import { FinishingAddon, PaymentConfig, Service } from '../../types';
import {
  lookupPublicAppointmentsByPhone,
  lookupPublicClientByPhone
} from '../../services/emailNotificationService';
import {
  formatBookingDateBR,
  getLocalClientBookingReceiptsByPhone,
  mergeClientLookupAppointments
} from '../../services/clientBookingLookupService';
import {
  AppointmentComboGroup,
  groupAppointmentsIntoCombos
} from '../../services/appointmentComboService';
import { buildOfficialWhatsAppUrl } from '../../services/notificationTemplates';
import { getTodaySaoPauloIso } from '../../services/manualBookingFormService';

interface MyBookingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  services?: Service[];
  addons?: FinishingAddon[];
  paymentConfig?: PaymentConfig;
  studioWhatsApp?: string;
}

export const MyBookingsModal: React.FC<MyBookingsModalProps> = ({
  isOpen,
  onClose,
  services = [],
  addons = [],
  paymentConfig,
  studioWhatsApp
}) => {
  const [phone, setPhone] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [clientName, setClientName] = useState('');
  const [groups, setGroups] = useState<AppointmentComboGroup[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [serviceUnavailableNotice, setServiceUnavailableNotice] = useState<string | null>(null);
  const [usedLocalFallback, setUsedLocalFallback] = useState(false);

  if (!isOpen) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) {
      setErrorMessage('Informe seu número de WhatsApp com DDD (ex.: (12) 99123-4567).');
      return;
    }

    setIsSearching(true);
    setErrorMessage(null);
    setServiceUnavailableNotice(null);
    setUsedLocalFallback(false);

    const todayIso = getTodaySaoPauloIso();
    const localReceipts = getLocalClientBookingReceiptsByPhone(phone, todayIso);

    try {
      const remote = await lookupPublicAppointmentsByPhone(phone);
      if (remote.success) {
        const merged = mergeClientLookupAppointments(remote.appointments, localReceipts);
        const grouped = groupAppointmentsIntoCombos(merged, services, addons);
        setGroups(grouped);
        setClientName(remote.clientName || grouped[0]?.clientName || '');
        setHasSearched(true);
      } else if (localReceipts.length > 0) {
        const grouped = groupAppointmentsIntoCombos(localReceipts, services, addons);
        setGroups(grouped);
        setClientName(grouped[0]?.clientName || '');
        setUsedLocalFallback(true);
        setHasSearched(true);
      } else {
        let recognizedName = '';
        try {
          const clientProfile = await lookupPublicClientByPhone(phone);
          if (clientProfile.found && clientProfile.clientName) {
            recognizedName = clientProfile.clientName;
          }
        } catch {}

        setGroups([]);
        setClientName(recognizedName);
        setServiceUnavailableNotice(
          recognizedName
            ? `Olá, ${recognizedName}! Localizamos seu cadastro no Espaço Angélica. Para conferir ou confirmar seu horário diretamente com a Angélica, toque no botão do WhatsApp abaixo.`
            : 'No momento não foi possível carregar os horários de outro aparelho automaticamente. Confirme seu agendamento diretamente pelo WhatsApp do Espaço abaixo.'
        );
        setHasSearched(true);
      }
    } catch {
      if (localReceipts.length > 0) {
        const grouped = groupAppointmentsIntoCombos(localReceipts, services, addons);
        setGroups(grouped);
        setClientName(grouped[0]?.clientName || '');
        setUsedLocalFallback(true);
        setHasSearched(true);
      } else {
        setGroups([]);
        setServiceUnavailableNotice(
          'Não foi possível consultar sua agenda agora. Você pode confirmar seu horário diretamente pelo WhatsApp do Espaço abaixo.'
        );
        setHasSearched(true);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const whatsappNumber = studioWhatsApp || '5512974062241';
  const whatsappCleanDigits = (() => {
    const d = whatsappNumber.replace(/\D/g, '');
    return d.startsWith('55') ? d : (d ? `55${d}` : '5512974062241');
  })();
  const directCheckWaUrl = `https://wa.me/${whatsappCleanDigits}?text=${encodeURIComponent(
    `Olá! Tudo bem?\n\n${clientName ? `Meu nome é ${clientName} e ` : ''}Gostaria de confirmar meu agendamento no Espaço Angélica do Carmo.\nMeu WhatsApp: ${phone}`
  )}`;

  return (
    <div
      className="fixed inset-0 z-[90] bg-[#49382E]/65 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Consultar meu agendamento"
      onClick={onClose}
    >
      <div
        className="bg-[#FFFFFF] p-5 sm:p-7 rounded-3xl max-w-lg w-full border border-[#E8D9B5] shadow-2xl relative my-auto space-y-5 max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E8D9B5]">
          <div>
            <span className="font-jakarta text-[10px] uppercase tracking-widest text-[#D4AF37] font-bold block">
              Espaço Angelica do Carmo
            </span>
            <h3 className="font-syne text-xl sm:text-2xl text-[#49382E] font-bold mt-0.5">
              Consultar Meu Agendamento
            </h3>
            <p className="font-jakarta text-xs text-[#786C63] mt-1">
              Informe seu WhatsApp com DDD para confirmar se seu horário já está registrado na agenda oficial.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar consulta de agendamento"
            className="w-9 h-9 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Search Form */}
        <form onSubmit={handleSearch} className="space-y-3 font-jakarta text-xs">
          <label className="block font-semibold text-[#49382E]">
            Seu WhatsApp com DDD *
            <input
              type="tel"
              required
              autoFocus
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="(12) 99123-4567"
              className="mt-1.5 w-full px-4 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-sm text-[#49382E] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <button
            type="submit"
            disabled={isSearching}
            className="w-full py-3 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold text-sm transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <span className={`material-symbols-outlined text-[18px] ${isSearching ? 'animate-spin' : ''}`}>
              {isSearching ? 'progress_activity' : 'search'}
            </span>
            <span>{isSearching ? 'Consultando agenda oficial...' : 'Consultar Meus Agendamentos'}</span>
          </button>
        </form>

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 font-jakarta text-xs">
            {errorMessage}
          </div>
        )}

        {serviceUnavailableNotice && !isSearching && (
          <div className="p-4 rounded-2xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-3 font-jakarta text-xs text-[#49382E]">
            <p className="leading-relaxed">{serviceUnavailableNotice}</p>
            <a
              href={directCheckWaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3 px-4 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white font-bold text-xs transition-all shadow-xs flex items-center justify-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[18px]">chat</span>
              <span>Confirmar Horário pelo WhatsApp</span>
            </a>
          </div>
        )}

        {/* Results */}
        {hasSearched && !isSearching && !errorMessage && !serviceUnavailableNotice && (
          <div className="space-y-3 font-jakarta">
            {groups.length === 0 ? (
              <div className="p-5 rounded-2xl bg-[#FDFBF9] border border-[#E8D9B5] text-center space-y-2">
                <span className="material-symbols-outlined text-[34px] text-[#A39A90] block">
                  event_busy
                </span>
                <p className="text-sm font-bold text-[#49382E]">
                  Nenhum agendamento futuro encontrado para este número.
                </p>
                <p className="text-xs text-[#786C63] leading-relaxed">
                  Confira se digitou o mesmo número de WhatsApp (com DDD) usado no agendamento. Se precisar de ajuda, fale com o Espaço pelo WhatsApp.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-bold text-[#49382E]">
                    {clientName ? `Olá, ${clientName}!` : 'Agendamentos localizados'}
                  </span>
                  <span className="text-[11px] font-bold text-[#9A7410]">
                    {groups.length} {groups.length === 1 ? 'agendamento registrado' : 'agendamentos registrados'}
                  </span>
                </div>

                {usedLocalFallback && (
                  <p className="text-[11px] text-[#786C63] bg-[#FBF2D5]/70 border border-[#E8D9B5] rounded-xl px-3 py-2">
                    Exibindo os comprovantes registrados neste aparelho.
                  </p>
                )}

                <div className="space-y-3">
                  {groups.map(group => {
                    const isConfirmed = group.status === 'confirmado' || group.status === 'concluido';
                    const dateBR = formatBookingDateBR(group.date);
                    const waUrl = buildOfficialWhatsAppUrl(
                      {
                        clientName: group.clientName,
                        serviceTitle: group.combinedServiceTitle,
                        servicePrice: group.totalPriceFormatted || group.primary.servicePrice,
                        date: dateBR,
                        time: group.startTime,
                        depositAmount: group.totalDepositAmount,
                        remainingBalance: group.remainingAmount ?? undefined,
                        paymentMode: group.paymentMode,
                        pixKey: paymentConfig?.pixKey,
                        pixBeneficiary: paymentConfig?.pixBeneficiary,
                        depositPercent: paymentConfig?.depositAmount
                      },
                      whatsappNumber
                    );

                    return (
                      <div
                        key={group.id}
                        className="p-4 rounded-2xl bg-[#FDFBF9] border border-[#E8D9B5] shadow-xs space-y-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              isConfirmed
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-amber-50 text-amber-900 border-amber-300'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[14px]">
                              {isConfirmed ? 'verified' : 'schedule'}
                            </span>
                            <span>
                              {isConfirmed
                                ? 'Confirmado na agenda'
                                : 'Registrado • Aguardando confirmação do Pix'}
                            </span>
                          </span>
                          <span className="text-[10px] font-mono text-[#786C63]">
                            Protocolo: {group.id}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="font-syne text-sm text-[#49382E]">
                              {group.combinedServiceTitle}
                            </strong>
                            {group.isCombo && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 text-[#6B5000] text-[10px] font-bold">
                                Combo • {group.procedureCount} proc.
                              </span>
                            )}
                          </div>
                          <p className="text-[#49382E] font-semibold">
                            Data: <strong>{dateBR}</strong> • Horário: <strong>{group.timeRangeLabel}</strong>
                            {group.totalDurationFormatted ? ` (${group.totalDurationFormatted})` : ''}
                          </p>
                        </div>

                        {!isConfirmed && (
                          <div className="pt-1.5 border-t border-[#E8D9B5]/80 space-y-1.5">
                            <p className="text-[11px] text-[#786C63]">
                              Ainda não enviou a confirmação ou o comprovante do sinal pelo WhatsApp? Envie agora:
                            </p>
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-4 rounded-full bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all"
                            >
                              <span className="material-symbols-outlined text-[17px]">chat</span>
                              <span>Enviar Confirmação pelo WhatsApp</span>
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
