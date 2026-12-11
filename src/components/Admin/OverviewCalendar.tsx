import React, { useMemo, useState } from 'react';
import { Appointment, FinishingAddon, Service, ProfessionalProfile } from '../../types';
import {
  isAllDayCalendarBlock,
  isPartialCalendarBlock,
  isUnclassifiedCalendarBlock,
  canEditBlockInPanel,
  formatCalendarBlockBadge,
  formatCalendarBlockExplanation
} from '../../services/calendarBlockFormatting';
import { resolveAppointmentFinancialSummary } from '../../services/appointmentPriceService';
import { groupAppointmentsIntoCombos } from '../../services/appointmentComboService';
import { getTodaySaoPauloIso } from '../../services/manualBookingFormService';
import {
  filterAppointmentsByProfessional,
  getProfessionalShortName,
  resolveAppointmentProfessionalId
} from '../../services/professionalService';

interface OverviewCalendarProps {
  appointments: Appointment[];
  services?: Service[];
  addons?: FinishingAddon[];
  professionals?: ProfessionalProfile[];
  selectedProfessionalFilter?: string;
  onSelectProfessionalFilter?: (profId: string) => void;
  onOpenAgenda: (dateIso?: string, professionalId?: string) => void;
  onEditAppointment?: (apt: Appointment) => void;
  onEditBlock?: (block: Appointment) => void;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const MONTH_NUMBER: Record<string, number> = {
  jan: 0, janeiro: 0, fev: 1, fevereiro: 1, mar: 2, março: 2, abr: 3, abril: 3,
  mai: 4, maio: 4, jun: 5, junho: 5, jul: 6, julho: 6, ago: 7, agosto: 7,
  set: 8, setembro: 8, out: 9, outubro: 9, nov: 10, novembro: 10, dez: 11, dezembro: 11
};

function parseAppointmentDate(value: string, fallbackYear: number): Date | null {
  const text = String(value || '').trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const slash = text.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (slash) return new Date(Number(slash[3] || fallbackYear), Number(slash[2]) - 1, Number(slash[1]));
  const named = text.match(/(\d{1,2})\s+([A-Za-zÀ-ÿ]+)/);
  if (named) {
    const month = MONTH_NUMBER[named[2].toLocaleLowerCase('pt-BR').replace('.', '')];
    if (month !== undefined) return new Date(fallbackYear, month, Number(named[1]));
  }
  return null;
}

export const OverviewCalendar: React.FC<OverviewCalendarProps> = ({
  appointments,
  services = [],
  addons = [],
  professionals = [],
  selectedProfessionalFilter,
  onSelectProfessionalFilter,
  onOpenAgenda,
  onEditAppointment,
  onEditBlock
}) => {
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const todayKey = getTodaySaoPauloIso();
  const [todayYear, todayMonth] = todayKey.split('-').map(Number);
  const displayedMonth = new Date(todayYear, (todayMonth - 1) + monthOffset, 1);
  const [localProfFilter, setLocalProfFilter] = useState<string>('all');
  const effectiveProfFilter = selectedProfessionalFilter ?? localProfFilter;
  const handleProfFilterChange = (id: string) => {
    setLocalProfFilter(id);
    onSelectProfessionalFilter?.(id);
  };
  const showProfControls = professionals.length >= 2;
  const profById = useMemo(() => new Map(professionals.map(p => [p.id, p])), [professionals]);
  const scopedAppointments = useMemo(
    () => (effectiveProfFilter === 'all' ? appointments : filterAppointmentsByProfessional(appointments, effectiveProfFilter)),
    [appointments, effectiveProfFilter]
  );
  const year = displayedMonth.getFullYear();
  const month = displayedMonth.getMonth();

  const datedAppointments = useMemo(() => scopedAppointments
    .filter(a => a.status !== 'cancelado')
    .map(a => ({ appointment: a, date: parseAppointmentDate(a.date, year) }))
    .filter((item): item is { appointment: Appointment; date: Date } => Boolean(item.date)), [scopedAppointments, year]);

  const byDay = new Map<number, Appointment[]>();
  datedAppointments.forEach(({ appointment, date }) => {
    if (date.getFullYear() !== year || date.getMonth() !== month) return;
    const list = byDay.get(date.getDate()) || [];
    list.push(appointment);
    byDay.set(date.getDate(), list);
  });

  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const selectedAppointments = selectedDate ? (byDay.get(Number(selectedDate.split('-')[2])) || []) : [];
  const selectedBlocks = selectedAppointments.filter(apt => apt.status === 'bloqueado');
  const selectedBookings = selectedAppointments.filter(apt => apt.status !== 'bloqueado');
  const selectedBookingGroups = useMemo(
    () => groupAppointmentsIntoCombos(selectedBookings, services, addons),
    [selectedBookings, services, addons]
  );

  return (
    <section className="rounded-2xl bg-white border border-[#E8D9B5] p-4 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-syne text-xl font-bold text-[#49382E]">Calendário de agendamentos</h2>
          <p className="font-jakarta text-xs text-[#786C63]">Visão mensal dos agendamentos carregados no painel.</p>
        </div>
        <button
          type="button"
          onClick={() => onOpenAgenda(selectedDate || undefined, effectiveProfFilter !== 'all' ? effectiveProfFilter : undefined)}
          className="rounded-full px-4 py-2 bg-[#D4AF37] text-[#3C2F00] text-xs font-bold hover:bg-[#E5C158] cursor-pointer"
        >
          Abrir agenda completa
        </button>
      </div>
      {showProfControls && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3 pb-3 border-b border-[#F0E6D7]">
          <span className="font-jakarta text-[11px] font-semibold text-[#786C63] mr-1">Calendário:</span>
          <button
            type="button"
            onClick={() => handleProfFilterChange('all')}
            className={`px-3 py-1 rounded-full font-jakarta text-[11px] font-bold cursor-pointer transition-all ${
              effectiveProfFilter === 'all'
                ? 'bg-[#49382E] text-[#FBF7F2]'
                : 'bg-[#F7EFEA] text-[#49382E] border border-[#E8D9B5] hover:bg-[#EFE2D8]'
            }`}
          >
            Todas
          </button>
          {professionals.map(prof => (
            <button
              key={prof.id}
              type="button"
              onClick={() => handleProfFilterChange(prof.id)}
              className={`px-3 py-1 rounded-full font-jakarta text-[11px] font-bold cursor-pointer transition-all inline-flex items-center gap-1.5 ${
                effectiveProfFilter === prof.id
                  ? 'bg-[#D4AF37] text-[#3C2F00]'
                  : 'bg-[#FFFFFF] text-[#49382E] border border-[#E8D9B5] hover:border-[#D4AF37]'
              }`}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: prof.avatarColor || '#D4AF37' }} />
              <span>{getProfessionalShortName(prof)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between mb-3">
        <button type="button" aria-label="Mês anterior" onClick={() => { setMonthOffset(v => v - 1); setSelectedDate(null); }} className="rounded-full border border-[#E8D9B5] px-3 py-1.5 text-[#49382E]">‹</button>
        <h3 className="font-jakarta font-bold text-sm capitalize text-[#49382E]">{MONTHS[month]} {year}</h3>
        <button type="button" aria-label="Próximo mês" onClick={() => { setMonthOffset(v => v + 1); setSelectedDate(null); }} className="rounded-full border border-[#E8D9B5] px-3 py-1.5 text-[#49382E]">›</button>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map(day => <div key={day} className="py-2 text-center text-[10px] sm:text-xs font-bold text-[#786C63]">{day}</div>)}
        {cells.map((day, index) => {
          const key = day ? `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}` : `empty-${index}`;
          const dayItems = day ? (byDay.get(day) || []) : [];
          const dayBlocksCount = dayItems.filter(apt => apt.status === 'bloqueado').length;
          const dayBookingsCount = groupAppointmentsIntoCombos(
            dayItems.filter(apt => apt.status !== 'bloqueado'),
            services,
            addons
          ).length;
          const count = dayBlocksCount + dayBookingsCount;
          const allDayBlocked = dayItems.some(apt => isAllDayCalendarBlock(apt));
          const partialBlocked = !allDayBlocked && dayItems.some(apt => isPartialCalendarBlock(apt));
          const selected = selectedDate === key;
          const isToday = Boolean(day && key === todayKey);
          return <button key={key} type="button" disabled={!day} onClick={() => day && setSelectedDate(key)} className={`min-h-12 sm:min-h-14 rounded-lg border text-sm flex flex-col items-center justify-center gap-1 ${!day ? 'border-transparent' : selected ? 'border-[#D4AF37] bg-[#FBF2D5]' : isToday ? 'border-emerald-400 bg-emerald-50 font-bold text-emerald-900' : 'border-[#F0E6D7] hover:bg-[#FBF7F2]'} ${count ? 'font-bold text-[#49382E]' : 'text-[#786C63]'}`}>
            {day || ''}
            {count > 0 && <span className={`rounded-full min-w-4 px-1 text-[9px] leading-4 ${allDayBlocked ? 'bg-red-100 text-red-800' : partialBlocked ? 'bg-amber-100 text-amber-900' : 'bg-[#D4AF37] text-[#3C2F00]'}`}>{count}{allDayBlocked ? ' 🔒' : ''}</span>}
          </button>;
        })}
      </div>
      <div className="mt-4 border-t border-[#F0E6D7] pt-3">
        <h4 className="font-jakarta text-sm font-bold text-[#49382E] mb-2">{selectedDate ? `Agendamentos de ${selectedDate.split('-').reverse().join('/')}` : 'Selecione um dia para ver os agendamentos'}</h4>
        {selectedDate && selectedAppointments.length === 0 && <p className="text-xs text-[#786C63]">Nenhum agendamento ou bloqueio registrado nesta data.</p>}
        {selectedBlocks.map(apt => {
          const unclassified = isUnclassifiedCalendarBlock(apt);
          const editableBlock = canEditBlockInPanel(apt);
          const blockProfId = resolveAppointmentProfessionalId(apt);
          const blockProf = profById.get(blockProfId);
          return <div key={apt.id} className={`w-full flex flex-wrap items-center justify-between gap-3 text-left rounded-xl p-3 mb-2 border ${unclassified ? 'bg-amber-50 border-amber-200' : 'bg-red-50 border-red-200'}`}>
            <span className="min-w-0 flex-1">
              <span className={`flex items-center gap-1.5 flex-wrap font-jakarta text-xs font-bold ${unclassified ? 'text-amber-950' : 'text-red-900'}`}>
                <span className="truncate">{unclassified ? '⚠️' : '🔒'} {apt.clientName || 'Bloqueio de Agenda'} · {formatCalendarBlockBadge(apt)}</span>
                {showProfControls && blockProf && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/90 border border-[#E8D9B5] text-[10px] font-bold text-[#49382E]">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: blockProf.avatarColor || '#D4AF37' }} />
                    {getProfessionalShortName(blockProf)}
                  </span>
                )}
              </span>
              <span className={`block font-jakarta text-[11px] ${unclassified ? 'text-amber-900' : 'text-red-700'}`}>{apt.time || 'Dia inteiro'} · {formatCalendarBlockExplanation(apt)}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {editableBlock && onEditBlock && (
                <button
                  type="button"
                  onClick={() => onEditBlock(apt)}
                  className="rounded-full bg-white border border-[#D4AF37] px-3 py-1 text-xs font-bold text-[#3C2F00] hover:bg-[#FBF2D5] cursor-pointer"
                >
                  Editar bloqueio
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenAgenda(selectedDate || undefined, blockProfId)}
                className={`text-xs font-bold cursor-pointer ${unclassified ? 'text-amber-900' : 'text-red-800'} hover:underline`}
              >
                Ver na agenda →
              </button>
            </div>
          </div>;
        })}
        {selectedBookingGroups.map(group => {
          const singleFinancial = !group.isCombo ? resolveAppointmentFinancialSummary(group.primary, services, addons) : null;
          const totalFormatted = group.isCombo ? group.totalPriceFormatted : singleFinancial?.totalFormatted;
          const hasDiscount = group.isCombo ? group.hasDiscount : Boolean(singleFinancial?.hasDiscount);
          const discountFormatted = group.isCombo ? group.discountFormatted : singleFinancial?.discountFormatted;
          const depositAmount = group.isCombo ? group.totalDepositAmount : (singleFinancial?.depositAmount || 0);
          const depositFormatted = group.isCombo ? group.totalDepositFormatted : (singleFinancial?.depositFormatted || '');
          const aptProfId = resolveAppointmentProfessionalId(group.primary);
          const aptProf = profById.get(aptProfId);
          return (
            <div key={group.id} className="w-full flex flex-wrap items-center justify-between gap-3 text-left rounded-xl p-3 mb-2 bg-[#FBF7F2] border border-[#E8D9B5]">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 font-jakarta text-xs font-bold text-[#49382E]">
                  <span className="truncate">{group.clientName}</span>
                  {showProfControls && aptProf && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-[#E8D9B5] text-[10px] font-bold text-[#49382E]">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: aptProf.avatarColor || '#D4AF37' }} />
                      {getProfessionalShortName(aptProf)}
                    </span>
                  )}
                  {group.isCombo && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 text-[#6B5000] text-[10px] font-bold shrink-0">
                      Combo • {group.procedureCount} proc.
                    </span>
                  )}
                  <span className="font-semibold text-[#5C4B3E]">· {group.combinedServiceTitle}</span>
                </span>
                <span className="block font-jakarta text-[11px] text-[#786C63] mt-0.5">
                  {group.timeRangeLabel}
                  {group.totalDurationFormatted ? ` (${group.totalDurationFormatted})` : ''} · {group.status}
                  {totalFormatted && (
                    <strong className="text-[#49382E]">
                      {' '}· Total: {totalFormatted}
                      {hasDiscount && discountFormatted ? ` (Desc. -${discountFormatted})` : ''}
                    </strong>
                  )}
                  {depositAmount > 0 && (
                    <span className="text-[#9A7410]">
                      {' '}({group.paymentMode === 'pre_pagamento_100' ? 'Pix 100%' : 'Sinal'}: {depositFormatted})
                    </span>
                  )}
                </span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {onEditAppointment && (
                  <button
                    type="button"
                    onClick={() => onEditAppointment(group.primary)}
                    className="inline-flex items-center gap-1 rounded-full bg-white border border-[#D4AF37] px-3 py-1 text-xs font-bold text-[#3C2F00] hover:bg-[#FBF2D5] cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px] text-[#9A7410]">edit</span>
                    <span>Editar</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenAgenda(selectedDate || undefined, aptProfId)}
                  className="text-xs font-bold text-[#9A7410] hover:underline cursor-pointer"
                >
                  Ver agenda →
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
