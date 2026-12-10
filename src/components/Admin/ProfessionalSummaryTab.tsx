import React, { useMemo, useState } from 'react';
import { Appointment, FinishingAddon, ProfessionalProfile, Service } from '../../types';
import { formatBRL } from '../../services/notificationTemplates';
import {
  buildAvailableFinancialPeriods,
  computeFinancialSummary,
  DEFAULT_FINANCIAL_PERIOD,
  OFFICIAL_ACCOUNTING_START_DATE
} from '../../services/financialSummaryService';
import { filterAppointmentsByProfessional } from '../../services/professionalService';

interface ProfessionalSummaryTabProps {
  professional: ProfessionalProfile;
  appointments: Appointment[];
  services: Service[];
  addons: FinishingAddon[];
}

export const ProfessionalSummaryTab: React.FC<ProfessionalSummaryTabProps> = ({
  professional,
  appointments,
  services,
  addons
}) => {
  const ownAppointments = useMemo(
    () => filterAppointmentsByProfessional(appointments, professional.id),
    [appointments, professional.id]
  );

  const availablePeriods = useMemo(
    () => buildAvailableFinancialPeriods(ownAppointments, OFFICIAL_ACCOUNTING_START_DATE),
    [ownAppointments]
  );

  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => {
    const hasDefault = availablePeriods.some(p => p.key === DEFAULT_FINANCIAL_PERIOD);
    return hasDefault ? DEFAULT_FINANCIAL_PERIOD : availablePeriods[0]?.key || DEFAULT_FINANCIAL_PERIOD;
  });

  const summary = useMemo(
    () =>
      computeFinancialSummary(
        ownAppointments,
        services,
        addons,
        selectedPeriod,
        OFFICIAL_ACCOUNTING_START_DATE,
        professional.id
      ),
    [ownAppointments, services, addons, selectedPeriod, professional.id]
  );

  return (
    <div className="flex flex-col gap-6 text-[#49382E]">
      {/* Privacy Header */}
      <div className="bg-white rounded-2xl border border-[#E8D9B5] p-5 lg:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-jakarta text-[10px] font-bold uppercase tracking-wider mb-2">
            <span className="material-symbols-outlined text-[14px]">lock</span>
            <span>Visão Individual Exclusiva • Privacidade Ativa</span>
          </div>
          <h1 className="font-syne text-2xl sm:text-3xl font-bold text-[#49382E]">
            Meu Resumo — {professional.name}
          </h1>
          <p className="font-jakarta text-xs sm:text-sm text-[#786C63] mt-1 max-w-2xl">
            Exibe somente os <strong>seus próprios atendimentos</strong>. Dados financeiros da Angélica do Carmo, conciliação Pix e agendas de outras profissionais são privados e não aparecem neste painel.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="font-jakarta text-xs font-semibold text-[#786C63]" htmlFor="prof-summary-period">
            Período:
          </label>
          <select
            id="prof-summary-period"
            value={selectedPeriod}
            onChange={e => setSelectedPeriod(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-jakarta text-xs font-bold text-[#49382E] focus:outline-none focus:border-[#D4AF37]"
          >
            {availablePeriods.map(opt => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Cards (strictly scoped to own appointments) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-[#E8D9B5] p-5 shadow-xs">
          <span className="font-jakarta text-[11px] uppercase tracking-wider text-[#786C63] font-bold">
            Meus Atendimentos Confirmados
          </span>
          <p className="font-syne text-3xl font-bold text-[#49382E] mt-2">
            {summary.confirmedCount}
          </p>
          <p className="font-jakarta text-xs text-[#786C63] mt-1">
            {summary.pendingCount > 0
              ? `+ ${summary.pendingCount} aguardando confirmação`
              : 'Nenhum pendente no período'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#D4AF37]/60 p-5 shadow-xs">
          <span className="font-jakarta text-[11px] uppercase tracking-wider text-[#9A7410] font-bold">
            Valor dos Meus Atendimentos
          </span>
          <p className="font-syne text-3xl font-bold text-[#9A7410] mt-2">
            R$ {formatBRL(summary.confirmedTotalRevenue)}
          </p>
          <p className="font-jakarta text-xs text-[#786C63] mt-1">
            Ticket médio: R$ {formatBRL(summary.averageTicket)}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E8D9B5] p-5 shadow-xs">
          <span className="font-jakarta text-[11px] uppercase tracking-wider text-[#786C63] font-bold">
            Previsto em Pendentes
          </span>
          <p className="font-syne text-3xl font-bold text-[#49382E] mt-2">
            R$ {formatBRL(summary.pendingTotalRevenue)}
          </p>
          <p className="font-jakarta text-xs text-[#786C63] mt-1">
            {summary.periodLabel}
          </p>
        </div>
      </div>

      {/* Own Appointments List */}
      <div className="bg-white rounded-2xl border border-[#E8D9B5] p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-[#E8D9B5] pb-3">
          <h2 className="font-syne text-base font-bold text-[#49382E]">
            Detalhamento dos Meus Atendimentos ({summary.items.length})
          </h2>
          <span className="font-jakarta text-[11px] text-[#786C63]">
            Somente agenda de {professional.shortName}
          </span>
        </div>

        {summary.items.length === 0 ? (
          <div className="py-10 text-center space-y-1">
            <p className="font-syne text-sm font-bold text-[#49382E]">
              Nenhum atendimento contabilizado neste período.
            </p>
            <p className="font-jakarta text-xs text-[#786C63]">
              Quando clientes agendarem com você em {summary.periodLabel}, os atendimentos aparecerão aqui.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#F0E6D7]">
            {summary.items.map(item => (
              <div
                key={item.appointment.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-jakarta text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <strong className="text-[#49382E]">{item.dateIso.split('-').reverse().join('/')}</strong>
                    <span className="text-[#9A7410] font-bold">{item.appointment.time}</span>
                    <span className="font-semibold text-[#49382E] truncate">{item.appointment.clientName}</span>
                  </div>
                  <p className="text-[11px] text-[#786C63] truncate mt-0.5">{item.appointment.serviceTitle}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      item.isConfirmedRevenue
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {item.isConfirmedRevenue ? 'Confirmado' : 'Aguardando confirmação'}
                  </span>
                  <strong className="font-syne text-sm text-[#49382E]">
                    R$ {formatBRL(item.totalPrice)}
                  </strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
