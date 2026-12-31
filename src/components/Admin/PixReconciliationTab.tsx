import React, { useEffect, useMemo, useState } from 'react';
import { Appointment, FinishingAddon, Service } from '../../types';
import { sendAppointmentWhatsAppConfirmation } from '../../services/whatsappService';
import { sendGmailConfirmation } from '../../services/gmailService';
import { formatBRL } from '../../services/notificationTemplates';
import { isOnOrAfterAccountingCutoff } from '../../services/financialSummaryService';
import {
  AppointmentComboGroup,
  buildRescheduledComboAppointments,
  groupAppointmentsIntoCombos
} from '../../services/appointmentComboService';
import {
  extractPendingPixClientNames,
  formatPendingPixClientNamesSummary
} from '../../services/pendingPixSummaryService';

interface PixReconciliationTabProps {
  appointments?: Appointment[];
  services?: Service[];
  addons?: FinishingAddon[];
  onUpdateAppointment?: (apt: Appointment, options?: { skipRefresh?: boolean }) => Promise<void> | void;
  onDeleteAppointment?: (apt: Appointment, options?: { skipRefresh?: boolean }) => Promise<void>;
}

export const PixReconciliationTab: React.FC<PixReconciliationTabProps> = ({
  appointments = [],
  services = [],
  addons = [],
  onUpdateAppointment,
  onDeleteAppointment
}) => {
  const [showPolicy, setShowPolicy] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ text: string; isError?: boolean } | null>(null);
  const [isSendingWa, setIsSendingWa] = useState(false);
  const [isSendingGmail, setIsSendingGmail] = useState(false);
  const [isSavingAppointment, setIsSavingAppointment] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');

  const showToast = (text: string, isError = false) => {
    setToastMessage({ text, isError });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Derive pending and liquidated lists strictly from 01/12/2026 onward (excluding blocks/cancelled/test rows)
  const countableAppointments = useMemo(
    () =>
      appointments.filter(
        a =>
          a.status !== 'cancelado' &&
          a.status !== 'bloqueado' &&
          a.status !== 'teste_sistema' &&
          isOnOrAfterAccountingCutoff(a.date)
      ),
    [appointments]
  );

  const pendingList = useMemo(
    () =>
      countableAppointments.filter(
        a => a.status === 'pendente_pix' || a.depositStatus === 'pendente'
      ),
    [countableAppointments]
  );

  const liquidatedList = useMemo(
    () =>
      countableAppointments.filter(
        a => a.depositStatus === 'liquidado' || a.status === 'confirmado' || a.status === 'concluido'
      ),
    [countableAppointments]
  );

  const pendingGroups = useMemo(
    () => groupAppointmentsIntoCombos(pendingList, services, addons),
    [pendingList, services, addons]
  );
  const pendingClientNames = useMemo(
    () => extractPendingPixClientNames(pendingGroups),
    [pendingGroups]
  );

  const liquidatedGroups = useMemo(
    () => groupAppointmentsIntoCombos(liquidatedList, services, addons),
    [liquidatedList, services, addons]
  );

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    pendingGroups.length > 0 ? pendingGroups[0].id : null
  );

  const selectedGroup: AppointmentComboGroup | null =
    pendingGroups.find(g => g.id === selectedGroupId) || pendingGroups[0] || null;

  useEffect(() => {
    setDraftDate(selectedGroup?.date || '');
    setDraftTime(selectedGroup?.startTime || '');
  }, [selectedGroup?.id, selectedGroup?.date, selectedGroup?.startTime]);

  const handleSaveAppointmentDetails = async (group: AppointmentComboGroup) => {
    if (!onUpdateAppointment) return;
    const rescheduled = buildRescheduledComboAppointments(group, draftDate, draftTime);
    const hasChanges = rescheduled.some((item, idx) => {
      const original = group.appointments[idx];
      return item.date !== original.date || item.time !== original.time;
    });
    if (!hasChanges) {
      showToast('Data e horário já estão atualizados.');
      return;
    }
    setIsSavingAppointment(true);
    try {
      for (let i = 0; i < rescheduled.length; i++) {
        await onUpdateAppointment(rescheduled[i], { skipRefresh: i < rescheduled.length - 1 });
      }
      showToast(
        group.isCombo
          ? `Data e horários dos ${group.appointments.length} procedimentos do combo atualizados no Google Agenda e na planilha.`
          : 'Data e horário atualizados no Google Agenda e na planilha.'
      );
    } catch (err: any) {
      showToast(err.message || 'Não foi possível salvar a alteração do agendamento.', true);
    } finally {
      setIsSavingAppointment(false);
    }
  };

  const totalPendingAmount = pendingGroups.reduce((acc, g) => acc + (g.totalDepositAmount || 0), 0);
  const totalLiquidatedAmount = liquidatedGroups.reduce((acc, g) => acc + (g.totalDepositAmount || 0), 0);

  const handleApprove = async (group: AppointmentComboGroup) => {
    setIsSendingWa(true);
    let waSent = false;
    const waSentAt = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
    let waMessage = '';
    try {
      // Save any date/time correction first. The WhatsApp confirmation must use
      // the exact details the owner reviewed, never the stale pre-edit appointment.
      const rescheduled = buildRescheduledComboAppointments(group, draftDate, draftTime);
      const hasDateOrTimeChange = rescheduled.some((item, idx) => {
        const original = group.appointments[idx];
        return item.date !== original.date || item.time !== original.time;
      });
      if (hasDateOrTimeChange) {
        if (!onUpdateAppointment) throw new Error('Não foi possível salvar a alteração do agendamento.');
        for (let i = 0; i < rescheduled.length; i++) {
          await onUpdateAppointment(rescheduled[i], { skipRefresh: true });
        }
      }

      const reviewedSynthetic: Appointment = {
        ...group.syntheticAppointment,
        date: rescheduled[0]?.date || group.date,
        time: rescheduled[0]?.time || group.startTime
      };

      const waRes = await sendAppointmentWhatsAppConfirmation(reviewedSynthetic);
      waSent = waRes.status === 'sent';
      waMessage = waRes.previewText || waRes.message;
      if (waRes.status !== 'sent' && waRes.fallbackUrl && typeof window !== 'undefined') {
        window.open(waRes.fallbackUrl, '_blank');
      }

      if (onUpdateAppointment) {
        for (let i = 0; i < rescheduled.length; i++) {
          await onUpdateAppointment(
            {
              ...rescheduled[i],
              status: 'confirmado',
              depositStatus: 'liquidado',
              whatsappStatus: waSent ? 'enviado' : 'falha',
              whatsappSentAt: waSentAt,
              whatsappLastMessage: waMessage
            },
            { skipRefresh: i < rescheduled.length - 1 }
          );
        }
      }
      showToast(
        `Pagamento de R$ ${formatBRL(group.totalDepositAmount)} APROVADO! Confirmação única enviada para ${group.clientName}${group.isCombo ? ` (combo com ${group.procedureCount} procedimentos)` : ''}.`
      );
    } catch (err: any) {
      showToast(err.message || 'Não foi possível concluir a aprovação do sinal Pix.', true);
    } finally {
      setIsSendingWa(false);
    }
  };

  const handleResendWhatsApp = async (group: AppointmentComboGroup) => {
    setIsSendingWa(true);
    try {
      const waRes = await sendAppointmentWhatsAppConfirmation(group.syntheticAppointment);
      if (waRes.status !== 'sent' && waRes.fallbackUrl && typeof window !== 'undefined') {
        window.open(waRes.fallbackUrl, '_blank');
      }
      if (onUpdateAppointment) {
        const waSentAt = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
        for (let i = 0; i < group.appointments.length; i++) {
          await onUpdateAppointment(
            {
              ...group.appointments[i],
              whatsappStatus: waRes.status === 'sent' ? 'enviado' : waRes.status === 'simulated' ? 'simulado' : 'falha',
              whatsappSentAt: waSentAt,
              whatsappLastMessage: waRes.previewText || waRes.message
            },
            { skipRefresh: i < group.appointments.length - 1 }
          );
        }
      }
      showToast(waRes.message || `Confirmação WhatsApp reenviada para ${group.clientName}!`);
    } catch {
      showToast('Falha ao reenviar WhatsApp.', true);
    } finally {
      setIsSendingWa(false);
    }
  };

  const handleSendGmailEmail = async (group: AppointmentComboGroup) => {
    let email = group.clientEmail;
    if (!email) {
      email = prompt('Informe o e-mail da cliente para o envio da confirmação via Gmail:') || '';
      if (!email || !email.includes('@')) return;
    }

    setIsSendingGmail(true);
    try {
      const synthetic = group.syntheticAppointment;
      const result = await sendGmailConfirmation(
        '',
        email,
        group.clientName,
        group.combinedServiceTitle,
        group.date,
        group.startTime,
        group.totalPriceFormatted || synthetic.servicePrice,
        group.totalDepositAmount,
        synthetic.notes
      );
      if (!result.success) throw new Error(result.message || 'O Apps Script não confirmou o envio do e-mail.');

      if (onUpdateAppointment) {
        const gmailSentAt = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
        for (let i = 0; i < group.appointments.length; i++) {
          await onUpdateAppointment(
            {
              ...group.appointments[i],
              clientEmail: email,
              gmailStatus: 'enviado',
              gmailSentAt
            },
            { skipRefresh: i < group.appointments.length - 1 }
          );
        }
      }

      showToast(`E-mail de confirmação enviado com sucesso via Gmail para ${email}!`);
    } catch (err: any) {
      showToast(err.message || 'Erro ao enviar e-mail via Gmail.', true);
    } finally {
      setIsSendingGmail(false);
    }
  };

  const handleReject = async (group: AppointmentComboGroup) => {
    const confirmText = group.isCombo
      ? `Deseja recusar o combo de ${group.clientName} (${group.procedureCount} procedimentos: ${group.combinedServiceTitle}) e liberar todos os horários (${group.timeRangeLabel}) na grade?`
      : `Deseja recusar a solicitação de ${group.clientName} e liberar o horário na grade?`;

    if (confirm(confirmText)) {
      if (onDeleteAppointment) {
        try {
          for (let i = 0; i < group.appointments.length; i++) {
            await onDeleteAppointment(group.appointments[i], { skipRefresh: i < group.appointments.length - 1 });
          }
          showToast(
            group.isCombo
              ? `Combo de ${group.clientName} (${group.appointments.length} registros) excluído da planilha.`
              : `Solicitação de ${group.clientName} excluída da planilha.`,
            true
          );
        } catch (err: any) {
          showToast(err.message || 'Não foi possível excluir o agendamento.', true);
        }
      } else if (onUpdateAppointment) {
        for (let i = 0; i < group.appointments.length; i++) {
          await onUpdateAppointment(
            {
              ...group.appointments[i],
              status: 'cancelado',
              depositStatus: 'recusado'
            },
            { skipRefresh: i < group.appointments.length - 1 }
          );
        }
        showToast(`Solicitação de ${group.clientName} cancelada e vaga liberada.`, true);
      }
    }
  };

  const handleRequestNewReceipt = (group: AppointmentComboGroup) => {
    const phoneDigits = group.clientPhone.replace(/\D/g, '');
    const comboDetail = group.isCombo
      ? ` (${group.combinedServiceTitle}, duração total ${group.totalDurationFormatted || group.timeRangeLabel})`
      : '';
    const msg = encodeURIComponent(
      `Olá, ${group.clientName}! Aqui é a Angélica do Carmo do Espaço. Identificamos sua solicitação de agendamento para ${group.date} às ${group.startTime}${comboDetail}, no valor de R$ ${formatBRL(group.totalDepositAmount)}, mas precisamos da confirmação do comprovante da chave Pix (12) 97406-2241 para liberar sua vaga. Você poderia nos enviar o comprovante por aqui? Obrigada!`
    );
    window.open(`https://wa.me/${phoneDigits || '5512974062241'}?text=${msg}`, '_blank');
    showToast(`WhatsApp aberto para solicitar comprovante de ${group.clientName}.`);
  };

  return (
    <div className="flex flex-col gap-6 text-[#49382E]">
      {/* Toast Feedback */}
      {toastMessage && (
        <div
          className={`p-4 rounded-xl font-jakarta text-xs font-bold flex items-center justify-between shadow-xs transition-all ${
            toastMessage.isError
              ? 'bg-red-100 text-red-800 border border-red-300'
              : 'bg-[#D4AF37] text-[#3C2F00]'
          }`}
        >
          <span>{toastMessage.text}</span>
          <button onClick={() => setToastMessage(null)} className="cursor-pointer">
            <span className="material-symbols-outlined text-[18px]">
              {toastMessage.isError ? 'close' : 'check'}
            </span>
          </button>
        </div>
      )}

      {/* Top Bar Context & Real Key Metrics */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5 text-[#D4AF37] mb-1">
            <span className="material-symbols-outlined text-[18px]">verified_user</span>
            <span className="font-jakarta text-[11px] uppercase tracking-widest font-bold">
              Conferência Manual de Sinais Pix
            </span>
          </div>
          <h1 className="font-syne text-2xl sm:text-3xl md:text-4xl text-[#49382E] font-bold tracking-tight">
            Conciliação de Sinais Pix
          </h1>
          <p className="font-jakarta text-xs sm:text-sm text-[#786C63] mt-1">
            Conferência manual de pagamentos de sinais Pix (Chave (12) 97406-2241) contabilizados exclusivamente a partir de 01/12/2026.
          </p>
        </div>

        {/* Real Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <div className="p-3.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs flex flex-col justify-between">
            <span className="font-jakarta text-[10px] uppercase text-[#786C63] font-bold">
              Sinais Pendentes
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="font-syne text-xl text-[#D4AF37] font-bold">
                {pendingGroups.length}
              </span>
              <span className="font-jakarta text-[10px] text-[#786C63]">
                (R$ {formatBRL(totalPendingAmount)})
              </span>
            </div>
            {pendingClientNames.length > 0 && (
              <span
                className="font-jakarta text-[10px] font-semibold text-[#49382E] truncate mt-0.5"
                title={`Clientes pendentes: ${pendingClientNames.join(', ')}`}
              >
                {formatPendingPixClientNamesSummary(pendingClientNames, 2)}
              </span>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs flex flex-col justify-between">
            <span className="font-jakarta text-[10px] uppercase text-[#786C63] font-bold">
              Sinais Confirmados
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="font-syne text-xl text-[#49382E] font-bold">
                {liquidatedGroups.length}
              </span>
              <span className="font-jakarta text-[10px] text-emerald-600 font-semibold">
                (R$ {formatBRL(totalLiquidatedAmount)})
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs flex flex-col justify-between col-span-2 sm:col-span-1">
            <span className="font-jakarta text-[10px] uppercase text-[#786C63] font-bold">
              Chave Pix Ativa
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="font-mono text-sm text-[#D4AF37] font-bold">
                (12) 97406-2241
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Manual Check Notice */}
      <div className="p-4 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#FBF2D5] border border-[#E8D9B5] flex items-center justify-center shrink-0 text-[#D4AF37]">
            <span className="material-symbols-outlined text-[20px]">account_balance</span>
          </div>
          <div className="flex flex-col">
            <span className="font-jakarta text-xs text-[#49382E] font-bold">
              Regra de Conciliação Segura: Conferência Obrigatória no App do Banco
            </span>
            <span className="font-jakarta text-xs text-[#786C63]">
              Abra o aplicativo bancário da conta Angelica do Carmo ME, verifique se o valor correspondente foi compensado no extrato antes de clicar em Aprovar.
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowPolicy(!showPolicy)}
          className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] transition-colors font-jakarta text-xs font-semibold shrink-0 cursor-pointer border border-[#E8D9B5]"
        >
          <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">info</span>
          <span>{showPolicy ? 'Ocultar Diretrizes' : 'Ver Diretrizes'}</span>
        </button>
      </div>

      {/* Policy Drawer Details */}
      {showPolicy && (
        <div className="p-5 rounded-2xl bg-[#FDFBF9] border border-[#E8D9B5] shadow-xs grid grid-cols-1 md:grid-cols-3 gap-4 font-jakarta text-xs">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-[#D4AF37] font-bold">
              <span className="material-symbols-outlined text-[16px]">timer</span>
              <span>Janela de Reserva (Sinal 40%)</span>
            </div>
            <p className="text-[#786C63] leading-relaxed">
              Para confirmar o horário, é necessário pagar um sinal de 40% do valor do procedimento (descontado do valor total no dia do atendimento). Sem comprovante, a vaga pode ser liberada.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-[#D4AF37] font-bold">
              <span className="material-symbols-outlined text-[16px]">event_repeat</span>
              <span>Cancelamento &amp; Reagendamento</span>
            </div>
            <p className="text-[#786C63] leading-relaxed">
              Mudanças de data exigem pelo menos 24 horas de antecedência, mantendo o sinal pago. Em caso de desistência ou não comparecimento, o sinal não é reembolsado.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-[#D4AF37] font-bold">
              <span className="material-symbols-outlined text-[16px]">block</span>
              <span>Inadimplentes e No-Show</span>
            </div>
            <p className="text-[#786C63] leading-relaxed">
              Clientes com histórico de faltas sem aviso prévio são direcionadas ao protocolo de pré-pagamento 100% via Pix.
            </p>
          </div>
        </div>
      )}

      {/* Main Workspace: Pending List & Inspection */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Pending Items List (5 cols) */}
        <div className="xl:col-span-5 bg-[#FFFFFF] rounded-2xl p-5 border border-[#E8D9B5] shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E8D9B5]">
            <h3 className="font-syne text-base text-[#49382E] font-bold">
              Solicitações Aguardando Conferência
            </h3>
            <span className="font-jakarta text-xs text-[#D4AF37] font-bold">
              {pendingGroups.length} registro(s)
            </span>
          </div>

          <div className="space-y-2.5 max-h-[550px] overflow-y-auto pr-1">
            {pendingGroups.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#786C63]">
                <span className="material-symbols-outlined text-[36px] text-[#A39A90] block mb-2">
                  check_circle
                </span>
                <strong className="text-[#49382E] block mb-1">Nenhum sinal Pix pendente de conferência no momento.</strong>
                <p className="text-[11px] text-[#786C63]">
                  Novos comprovantes enviados pelos clientes aparecerão aqui para verificação manual.
                </p>
              </div>
            ) : (
              pendingGroups.map(group => {
                const isSelected = selectedGroup?.id === group.id;
                const modeLabel =
                  group.paymentMode === 'pre_pagamento_100'
                    ? 'Pré-pagamento (100%)'
                    : 'Sinal (40%)';
                return (
                  <div
                    key={group.id}
                    onClick={() => setSelectedGroupId(group.id)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-[#FBF2D5] border-[#D4AF37] shadow-xs'
                        : 'bg-[#FDFBF9] border-[#E8D9B5] hover:border-[#D4AF37]'
                    }`}
                  >
                    <div className="flex flex-col min-w-0 gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-syne text-sm font-bold text-[#49382E] truncate">
                          {group.clientName}
                        </span>
                        {group.isCombo && (
                          <span className="px-2 py-0.5 rounded-full bg-[#D4AF37]/20 text-[#6B5000] border border-[#D4AF37]/50 font-jakarta text-[10px] font-bold shrink-0">
                            Combo • {group.procedureCount} procedimentos
                          </span>
                        )}
                      </div>
                      <span className="font-jakarta text-xs text-[#49382E] font-medium leading-snug">
                        {group.combinedServiceTitle}
                      </span>
                      <span className="font-jakarta text-[11px] text-[#786C63]">
                        {group.date} • {group.timeRangeLabel}
                        {group.totalDurationFormatted ? ` • Duração total: ${group.totalDurationFormatted}` : ''}
                      </span>
                      <span className="font-jakarta text-[11px] text-[#D4AF37] font-bold mt-0.5">
                        {modeLabel}: R$ {formatBRL(group.totalDepositAmount)}
                      </span>
                    </div>

                    <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300 font-jakarta text-[10px] font-bold shrink-0">
                      Pendente
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Item Inspection Panel (7 cols) */}
        <div className="xl:col-span-7 bg-[#FFFFFF] rounded-2xl p-6 border border-[#E8D9B5] shadow-xs">
          {selectedGroup ? (
            <div className="space-y-5 font-jakarta text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E8D9B5]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] text-[#D4AF37] uppercase tracking-wider font-bold">
                      Conferência de Sinal Pix
                    </span>
                    {selectedGroup.isCombo && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FBF2D5] text-[#6B5000] border border-[#D4AF37]/60 text-[10px] font-bold">
                        Combo • {selectedGroup.procedureCount} procedimentos
                      </span>
                    )}
                  </div>
                  <h3 className="font-syne text-lg text-[#49382E] font-bold mt-0.5">
                    {selectedGroup.clientName}
                  </h3>
                  <span className="text-[#786C63]">
                    WhatsApp: {selectedGroup.clientPhone}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRequestNewReceipt(selectedGroup)}
                    className="px-3.5 py-1.5 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] border border-[#E8D9B5] transition-colors font-semibold shadow-xs cursor-pointer"
                  >
                    Abrir WhatsApp
                  </button>
                </div>
              </div>

              {/* Transaction Specs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-1.5">
                  <span className="text-[10px] text-[#786C63] uppercase font-bold block">
                    {selectedGroup.isCombo
                      ? `Combo (${selectedGroup.procedureCount} procedimentos)${selectedGroup.totalPriceFormatted ? ` • ${selectedGroup.totalPriceFormatted}` : ''}`
                      : `Procedimento Solicitado${selectedGroup.totalPriceFormatted ? ` (${selectedGroup.totalPriceFormatted})` : selectedGroup.primary.servicePrice ? ` (${selectedGroup.primary.servicePrice})` : ''}`}
                  </span>
                  <span className="font-syne text-sm text-[#49382E] font-bold block leading-snug">
                    {selectedGroup.combinedServiceTitle}
                  </span>
                  <span className="text-[#786C63] block">
                    {selectedGroup.date} • {selectedGroup.timeRangeLabel}
                  </span>
                  {selectedGroup.totalDurationFormatted && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FBF2D5] border border-[#E8D9B5] text-[11px] font-bold text-[#49382E]">
                      <span className="material-symbols-outlined text-[13px] text-[#D4AF37]">schedule</span>
                      Duração total: {selectedGroup.totalDurationFormatted}
                    </span>
                  )}
                  {selectedGroup.isCombo && (
                    <div className="pt-2 mt-1 border-t border-[#E8D9B5]/70 space-y-1">
                      {selectedGroup.procedures.map(proc => (
                        <div key={proc.appointment.id} className="flex items-center justify-between gap-2 text-[11px] text-[#786C63]">
                          <span className="truncate">
                            • <strong className="text-[#49382E]">{proc.title}</strong>
                            {proc.durationFormatted ? ` (${proc.durationFormatted})` : ''}
                          </span>
                          <span className="shrink-0 font-semibold text-[#49382E]">
                            {proc.totalPriceFormatted || proc.depositFormatted}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-1">
                  <span className="text-[10px] text-[#786C63] uppercase font-bold block">
                    Valor a Conferir na Conta (
                    {selectedGroup.paymentMode === 'pre_pagamento_100'
                      ? 'Pré-pagamento 100%'
                      : 'Sinal 40%'}
                    )
                  </span>
                  <span className="font-syne text-xl text-[#D4AF37] font-bold block">
                    R$ {formatBRL(selectedGroup.totalDepositAmount)}
                  </span>
                  <span className="text-[#786C63] block">
                    Chave Celular: (12) 97406-2241
                  </span>
                  {selectedGroup.remainingFormatted && selectedGroup.remainingAmount !== null && selectedGroup.remainingAmount > 0 && (
                    <span className="text-[11px] text-[#786C63] block">
                      Saldo restante no atendimento: <strong className="text-[#49382E]">{selectedGroup.remainingFormatted}</strong>
                    </span>
                  )}
                </div>
              </div>

              {selectedGroup.syntheticAppointment.receiptFileName && (
                <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] flex items-center gap-2 text-[#49382E]">
                  <span className="material-symbols-outlined text-[18px] text-[#D4AF37]">attach_file</span>
                  <span>Arquivo anexado pelo cliente: <strong>{selectedGroup.syntheticAppointment.receiptFileName}</strong></span>
                </div>
              )}

              {/* Review and correct appointment details before Pix approval */}
              <div className="p-4 rounded-xl bg-[#FBF2D5] border border-[#D4AF37] space-y-3">
                <div>
                  <span className="font-bold text-[#49382E] block">Revisar agendamento antes de aprovar o Pix</span>
                  <span className="text-[11px] text-[#786C63]">
                    {selectedGroup.isCombo
                      ? 'Se a cliente combinou outra data ou horário inicial pelo WhatsApp, corrija aqui. Todos os procedimentos do combo serão reagendados em sequência no Google Agenda e na planilha.'
                      : 'Se a cliente combinou outra data ou horário pelo WhatsApp, corrija aqui. A alteração será salva no Google Agenda e na planilha antes da confirmação.'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 font-semibold text-[#49382E]">
                    Data (dd/mm/aaaa)
                    <input type="text" value={draftDate} onChange={e => setDraftDate(e.target.value)} placeholder="03/12/2026" className="w-full rounded-lg border border-[#D8C8A8] bg-white px-3 py-2 text-sm" />
                  </label>
                  <label className="flex flex-col gap-1 font-semibold text-[#49382E]">
                    {selectedGroup.isCombo ? 'Horário inicial do combo' : 'Horário'}
                    <input type="time" value={draftTime} onChange={e => setDraftTime(e.target.value)} className="w-full rounded-lg border border-[#D8C8A8] bg-white px-3 py-2 text-sm" />
                  </label>
                </div>
                <button type="button" disabled={isSavingAppointment || isSendingWa || !draftDate.trim() || !draftTime.trim()} onClick={() => handleSaveAppointmentDetails(selectedGroup)} className="px-4 py-2 rounded-full bg-[#49382E] text-white text-xs font-bold disabled:opacity-50">
                  {isSavingAppointment ? 'Salvando alteração...' : 'Salvar data e horário'}
                </button>
              </div>

              {/* Gmail Confirmation Card */}
              <div className="p-3.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#EA4335] text-[20px]">mail</span>
                  <div>
                    <span className="font-bold text-[#49382E] block">
                      Confirmação por E-mail (Google Gmail)
                    </span>
                    <span className="text-[11px] text-[#786C63]">
                      {selectedGroup.clientEmail
                        ? `E-mail: ${selectedGroup.clientEmail} ${selectedGroup.syntheticAppointment.gmailStatus === 'enviado' ? '(✓ Enviado via Gmail)' : ''}`
                        : 'Nenhum e-mail cadastrado (será solicitado ao enviar)'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isSendingGmail}
                  onClick={() => handleSendGmailEmail(selectedGroup)}
                  className="px-4 py-2 rounded-full bg-[#EA4335] hover:bg-[#D93825] text-white text-xs font-bold transition-all shadow-xs shrink-0 cursor-pointer flex items-center gap-1.5 active:scale-95 min-h-[38px]"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {isSendingGmail ? 'sync' : 'send'}
                  </span>
                  <span>{isSendingGmail ? 'Enviando Gmail...' : 'Enviar E-mail via Gmail'}</span>
                </button>
              </div>

              {/* WhatsApp Business API Automation Notice */}
              <div className="p-3.5 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#25D366] text-[20px]">mark_chat_read</span>
                  <div>
                    <span className="font-bold text-[#49382E] block">
                      Confirmação Automática WhatsApp Business
                    </span>
                    <span className="text-[11px] text-[#786C63]">
                      {selectedGroup.syntheticAppointment.whatsappStatus === 'enviado'
                        ? `✓ Mensagem oficial entregue para ${selectedGroup.clientPhone} às ${selectedGroup.syntheticAppointment.whatsappSentAt || ''}`
                        : `O sistema enviará uma única confirmação com endereço, procedimentos e horário para ${selectedGroup.clientPhone} no momento da aprovação.`}
                    </span>
                  </div>
                </div>

                {selectedGroup.syntheticAppointment.whatsappStatus === 'enviado' && (
                  <button
                    type="button"
                    disabled={isSendingWa}
                    onClick={() => handleResendWhatsApp(selectedGroup)}
                    className="px-3 py-1.5 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] hover:border-[#D4AF37] text-[11px] font-bold transition-all shadow-xs shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[14px] text-[#D4AF37]">replay</span>
                    <span>Reenviar WhatsApp</span>
                  </button>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-4 border-t border-[#E8D9B5] flex flex-col sm:flex-row items-center gap-3">
                <button
                  type="button"
                  disabled={isSendingWa}
                  onClick={() => handleApprove(selectedGroup)}
                  className="w-full sm:flex-1 py-3 rounded-full bg-[#D4AF37] text-[#3C2F00] font-jakarta text-xs font-bold hover:bg-[#E5C158] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {isSendingWa ? 'sync' : 'check_circle'}
                  </span>
                  <span>
                    {isSendingWa
                      ? 'Aprovando & Enviando WhatsApp...'
                      : selectedGroup.isCombo
                      ? 'Aprovar Combo & Disparar Confirmação WhatsApp'
                      : 'Aprovar Sinal & Disparar Confirmação WhatsApp'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleReject(selectedGroup)}
                  className="w-full sm:w-auto px-5 py-3 rounded-full bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition-all text-xs font-semibold cursor-pointer"
                >
                  {selectedGroup.isCombo ? 'Recusar Combo / Liberar Vagas' : 'Recusar / Liberar Vaga'}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-16 text-center text-xs text-[#786C63] space-y-2">
              <span className="material-symbols-outlined text-[36px] text-[#A39A90] block">
                check_box
              </span>
              <p className="font-semibold text-[#49382E]">Nenhuma solicitação pendente selecionada.</p>
              <p className="text-[11px] text-[#786C63]">
                Selecione uma solicitação da lista para analisar o valor e confirmar ou liberar a vaga na grade.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
