import React, { useEffect, useMemo, useState } from 'react';
import { Appointment, TimeSlotConfig, Service, FinishingAddon, DayScheduleConfig, DateScheduleOverride, ProfessionalProfile, ScheduleInterval } from '../../types';
import { sendAppointmentWhatsAppConfirmation } from '../../services/whatsappService';
import { formatBRL, areDatesEqual, buildAdminConfirmationWhatsAppMessage } from '../../services/notificationTemplates';
import {
  isAllDayCalendarBlock,
  isPartialCalendarBlock,
  isUnclassifiedCalendarBlock,
  isGoogleCalendarImportedBlock,
  canEditBlockInPanel,
  formatCalendarBlockBadge,
  formatCalendarBlockExplanation
} from '../../services/calendarBlockFormatting';
import { EditAppointmentModal, EditAppointmentSaveOptions } from '../Modals/EditAppointmentModal';
import { EditBlockModal } from '../Modals/EditBlockModal';
import { getTodaySaoPauloIso } from '../../services/manualBookingFormService';
import { resolveAppointmentFinancialSummary } from '../../services/appointmentPriceService';
import {
  AppointmentComboGroup,
  groupAppointmentsIntoCombos
} from '../../services/appointmentComboService';
import { getPendingPixGroups } from '../../services/pendingPixSummaryService';
import {
  computeDayAvailabilitySummary,
  computeNextUpcomingAppointmentCountdown,
  formatMinutesDurationPtBr
} from '../../services/agendaAvailabilityService';
import {
  canAddAnotherProfessional,
  filterAppointmentsByProfessional,
  getDefaultProfessionals,
  getEffectiveScheduleForProfessional,
  hasProfessionalAnyConfiguredAvailability,
  MAX_PROFESSIONALS,
  OWNER_PROFESSIONAL_ID,
  removeProfessionalDateOverride,
  upsertProfessionalDateOverride
} from '../../services/professionalService';
import {
  appendNextScheduleInterval,
  findDateScheduleOverride,
  formatDateOverrideIntervals,
  formatIsoDateWithWeekdayBR,
  getUpcomingOpenDateOverrides,
  validateDateOverrideDraft
} from '../../services/scheduleOverrideService';

interface CalendarTabProps {
  onOpenBlockModal: (date?: string, startTime?: string, endTime?: string, professionalId?: string) => void;
  onOpenExtraEncaixeModal: (date?: string, professionalId?: string) => void;
  onOpenManualBookingForDate?: (date: string, time?: string, professionalId?: string) => void;
  onOpenScheduleSettings?: () => void;
  onOpenTeamManager?: () => void;
  onSelectClientForDossier: (clientName: string) => void;
  selectedDateKey?: string;
  onSelectedDateChange?: (date: string) => void;
  professionals?: ProfessionalProfile[];
  selectedProfessionalId?: string;
  onSelectedProfessionalChange?: (professionalId: string) => void;
  restrictedToProfessionalId?: string;
  hideFinancialAmounts?: boolean;
  appointments?: Appointment[];
  timeSlots?: TimeSlotConfig[];
  daySchedules?: DayScheduleConfig[];
  dateOverrides?: DateScheduleOverride[];
  services?: Service[];
  addons?: FinishingAddon[];
  onUpdateAppointment?: (apt: Appointment, options?: EditAppointmentSaveOptions & { skipRefresh?: boolean }) => Promise<void> | void;
  onSaveEditedBlock?: (updatedBlock: Appointment) => Promise<void> | void;
  onDeleteAppointment?: (apt: Appointment, options?: { skipRefresh?: boolean }) => Promise<void>;
  onSaveProfessionals?: (nextList: ProfessionalProfile[]) => Promise<{ success: boolean; localOnly?: boolean; error?: string }>;
  onSyncCalendar?: () => Promise<void> | void;
  isSyncingCalendar?: boolean;
}

export const CalendarTab: React.FC<CalendarTabProps> = ({
  onOpenBlockModal,
  onOpenExtraEncaixeModal,
  onOpenManualBookingForDate,
  onOpenScheduleSettings,
  onOpenTeamManager,
  onSelectClientForDossier,
  selectedDateKey,
  onSelectedDateChange,
  professionals = getDefaultProfessionals(),
  selectedProfessionalId,
  onSelectedProfessionalChange,
  restrictedToProfessionalId,
  hideFinancialAmounts = false,
  appointments = [],
  timeSlots = [],
  daySchedules = [],
  dateOverrides = [],
  services = [],
  addons = [],
  onUpdateAppointment,
  onSaveEditedBlock,
  onDeleteAppointment,
  onSaveProfessionals,
  onSyncCalendar,
  isSyncingCalendar = false
}) => {
  const [internalProfessionalId, setInternalProfessionalId] = useState<string>(
    restrictedToProfessionalId || selectedProfessionalId || OWNER_PROFESSIONAL_ID
  );
  const isRestrictedMode = Boolean(restrictedToProfessionalId);
  const activeProfessionalId = restrictedToProfessionalId || selectedProfessionalId || internalProfessionalId;
  const activeProfessional =
    professionals.find(p => p.id === activeProfessionalId) || professionals[0];
  const isOwnerCalendar = !isRestrictedMode && activeProfessionalId === OWNER_PROFESSIONAL_ID;

  const handleSwitchProfessional = (profId: string) => {
    if (isRestrictedMode) return;
    setInternalProfessionalId(profId);
    setSelectedSlotKey(null);
    onSelectedProfessionalChange?.(profId);
  };

  const scopedAppointments = useMemo(
    () => filterAppointmentsByProfessional(appointments, activeProfessionalId),
    [appointments, activeProfessionalId]
  );

  const effectiveSchedule = useMemo(
    () =>
      getEffectiveScheduleForProfessional(
        activeProfessionalId,
        professionals,
        daySchedules,
        dateOverrides
      ),
    [activeProfessionalId, professionals, daySchedules, dateOverrides]
  );

  const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);
  const [editingBlock, setEditingBlock] = useState<Appointment | null>(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'dia' | 'semana' | 'mes'>('mes');
  const [selectedDayLabel, setSelectedDayLabel] = useState<string>(() =>
    /^\d{4}-\d{2}-\d{2}$/.test(String(selectedDateKey || '').trim())
      ? String(selectedDateKey).trim()
      : getTodaySaoPauloIso()
  );
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [manualHoursEditorOpen, setManualHoursEditorOpen] = useState(false);
  const [manualEditorIsOpen, setManualEditorIsOpen] = useState(true);
  const [manualEditorIntervals, setManualEditorIntervals] = useState<ScheduleInterval[]>([
    { openTime: '14:00', closeTime: '18:00' }
  ]);
  const [manualEditorLabel, setManualEditorLabel] = useState('');
  const [manualEditorError, setManualEditorError] = useState<string | null>(null);
  const [isSavingManualHours, setIsSavingManualHours] = useState(false);

  const canManageManualProfDate = Boolean(
    !isOwnerCalendar && !isRestrictedMode && activeProfessional && onSaveProfessionals
  );

  const openManualDateEditorForDay = (dateIso: string) => {
    const existing = findDateScheduleOverride(effectiveSchedule.dateOverrides, dateIso);
    if (existing) {
      setManualEditorIsOpen(existing.isOpen);
      setManualEditorIntervals(
        existing.isOpen && existing.intervals.length > 0
          ? existing.intervals.map(item => ({ ...item }))
          : [{ openTime: '14:00', closeTime: '18:00' }]
      );
      setManualEditorLabel(existing.label || '');
    } else {
      setManualEditorIsOpen(true);
      setManualEditorIntervals([{ openTime: '14:00', closeTime: '18:00' }]);
      setManualEditorLabel('');
    }
    setManualEditorError(null);
    setManualHoursEditorOpen(true);
  };

  const handleSaveManualProfDateOverride = async () => {
    if (!canManageManualProfDate || !activeProfessional || !onSaveProfessionals) return;
    setManualEditorError(null);
    const validation = validateDateOverrideDraft({
      date: selectedDayLabel,
      isOpen: manualEditorIsOpen,
      intervals: manualEditorIsOpen ? manualEditorIntervals : [],
      label: manualEditorLabel
    });
    if (!validation.valid || !validation.normalized) {
      setManualEditorError(validation.error || 'Verifique os horários informados.');
      return;
    }
    setIsSavingManualHours(true);
    try {
      const nextList = upsertProfessionalDateOverride(
        professionals,
        activeProfessional.id,
        validation.normalized
      );
      const res = await onSaveProfessionals(nextList);
      if (!res.success) {
        setManualEditorError(res.error || 'Não foi possível salvar os horários desta data.');
        return;
      }
      setManualHoursEditorOpen(false);
      showNotice(
        validation.normalized.isOpen
          ? `Horários de ${activeProfessional.shortName} liberados em ${formatIsoDateWithWeekdayBR(selectedDayLabel)} (${formatDateOverrideIntervals(validation.normalized.intervals)})!`
          : `Data ${formatIsoDateWithWeekdayBR(selectedDayLabel)} marcada como fechada para ${activeProfessional.shortName}.`
      );
    } finally {
      setIsSavingManualHours(false);
    }
  };

  const handleRemoveManualProfDateOverride = async (dateIso: string) => {
    if (!canManageManualProfDate || !activeProfessional || !onSaveProfessionals) return;
    setIsSavingManualHours(true);
    try {
      const nextList = removeProfessionalDateOverride(professionals, activeProfessional.id, dateIso);
      const res = await onSaveProfessionals(nextList);
      if (!res.success) {
        setManualEditorError(res.error || 'Não foi possível remover a regra manual desta data.');
        return;
      }
      if (dateIso === selectedDayLabel) {
        setManualHoursEditorOpen(false);
      }
      showNotice(`Regra manual de ${formatIsoDateWithWeekdayBR(dateIso)} removida da agenda de ${activeProfessional.shortName}.`);
    } finally {
      setIsSavingManualHours(false);
    }
  };

  const handleSelectDay = (nextDate: string) => {
    setSelectedDayLabel(nextDate);
    setSelectedSlotKey(null);
    setManualHoursEditorOpen(false);
    setManualEditorError(null);
    onSelectedDateChange?.(nextDate);
  };

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 4000);
  };

  // Group active bookings into combos across all dates (scoped strictly to the active professional calendar)
  const allBookingCombos = useMemo(
    () =>
      groupAppointmentsIntoCombos(
        scopedAppointments.filter(a => a.status !== 'cancelado' && a.status !== 'bloqueado'),
        services,
        addons
      ),
    [scopedAppointments, services, addons]
  );

  // Find selected block or selected combo group if any
  const selectedBlock = scopedAppointments.find(a => a.status === 'bloqueado' && a.id === selectedSlotKey) || null;
  const selectedComboGroup: AppointmentComboGroup | null =
    !selectedBlock && selectedSlotKey
      ? allBookingCombos.find(
          g => g.id === selectedSlotKey || g.appointments.some(a => a.id === selectedSlotKey)
        ) || null
      : null;
  const selectedAppointment = selectedBlock || selectedComboGroup?.primary || null;

  // Real counts derived from actual data (combos counted once; pending Pix respects 01/12/2026 cutoff)
  const confirmedCount = allBookingCombos.filter(g => g.status === 'confirmado').length;
  const pendingPixGroups = useMemo(
    () => getPendingPixGroups(scopedAppointments, services, addons),
    [scopedAppointments, services, addons]
  );
  const pendingCount = pendingPixGroups.length;
  const completedCount = allBookingCombos.filter(g => g.status === 'concluido').length;

  const handleFinalizeCombo = async (group: AppointmentComboGroup) => {
    if (!onUpdateAppointment) return;
    for (let i = 0; i < group.appointments.length; i++) {
      await onUpdateAppointment(
        {
          ...group.appointments[i],
          status: 'concluido',
          depositStatus: 'liquidado'
        },
        { skipRefresh: i < group.appointments.length - 1 }
      );
    }
    showNotice(
      group.isCombo
        ? `Combo de ${group.clientName} (${group.procedureCount} procedimentos) finalizado e marcado como concluído.`
        : `Atendimento de ${group.clientName} finalizado e marcado como concluído.`
    );
  };

  const handleSaveEditedAppointment = async (updated: Appointment, options?: EditAppointmentSaveOptions) => {
    if (onUpdateAppointment) {
      await onUpdateAppointment(updated, options);
      showNotice(`Agendamento de ${updated.clientName} atualizado com sucesso.`);
    }
  };

  const handleSaveEditedBlock = async (updatedBlock: Appointment) => {
    if (onSaveEditedBlock) {
      await onSaveEditedBlock(updatedBlock);
      showNotice(`Bloqueio de ${updatedBlock.date} atualizado com sucesso.`);
    } else if (onUpdateAppointment) {
      await onUpdateAppointment(updatedBlock);
      showNotice(`Bloqueio de ${updatedBlock.date} atualizado com sucesso.`);
    }
  };

  const handleDeleteAppointment = async (apt: Appointment) => {
    const isBlock = apt.status === 'bloqueado';
    const isRecurring = Boolean(apt.recurrence?.seriesId);
    const isGoogleCalendarBlock = apt.id.startsWith('gcal-busy-');
    let confirmMsg = isGoogleCalendarBlock
      ? `Deseja desbloquear ${apt.date} às ${apt.time || 'dia inteiro'}? O evento correspondente será removido do Google Agenda e o painel será sincronizado com a planilha.`
      : isBlock
        ? `Deseja remover o bloqueio da data ${apt.date}?`
        : `Deseja excluir permanentemente o agendamento de ${apt.clientName} em ${apt.date} às ${apt.time}?`;

    if (isRecurring) {
      confirmMsg += '\n\nEste atendimento faz parte de uma série recorrente. A exclusão removerá esta sessão da agenda sem duplicar registros.';
    }

    if (!onDeleteAppointment || !confirm(confirmMsg)) {
      return;
    }
    try {
      await onDeleteAppointment(apt);
      setSelectedSlotKey(null);
      showNotice(isGoogleCalendarBlock ? 'Bloqueio do Google Agenda removido e painel sincronizado.' : isBlock ? `Bloqueio da data ${apt.date} removido.` : `Agendamento de ${apt.clientName} excluído.`);
    } catch (err: any) {
      showNotice(err.message || 'Não foi possível excluir o agendamento.');
    }
  };

  const handleDeleteCombo = async (group: AppointmentComboGroup) => {
    if (!group.isCombo) {
      await handleDeleteAppointment(group.primary);
      return;
    }
    const confirmMsg = `Deseja excluir permanentemente o combo de ${group.clientName} (${group.procedureCount} procedimentos: ${group.combinedServiceTitle}) em ${group.date} (${group.timeRangeLabel})?`;
    if (!onDeleteAppointment || !confirm(confirmMsg)) {
      return;
    }
    try {
      for (let i = 0; i < group.appointments.length; i++) {
        await onDeleteAppointment(group.appointments[i], { skipRefresh: i < group.appointments.length - 1 });
      }
      setSelectedSlotKey(null);
      showNotice(`Combo de ${group.clientName} (${group.appointments.length} procedimentos) excluído.`);
    } catch (err: any) {
      showNotice(err.message || 'Não foi possível excluir o combo.');
    }
  };

  const [isDispatchingWa, setIsDispatchingWa] = useState(false);

  const handleDispatchConfirmationWhatsApp = async (group: AppointmentComboGroup) => {
    setIsDispatchingWa(true);
    try {
      const res = await sendAppointmentWhatsAppConfirmation(group.syntheticAppointment);
      if (onUpdateAppointment) {
        const sentAt = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
        for (let i = 0; i < group.appointments.length; i++) {
          await onUpdateAppointment(
            {
              ...group.appointments[i],
              whatsappStatus: res.status === 'sent' ? 'enviado' : res.status === 'simulated' ? 'simulado' : 'falha',
              whatsappSentAt: sentAt,
              whatsappLastMessage: res.previewText || res.message
            },
            { skipRefresh: i < group.appointments.length - 1 }
          );
        }
      }
      if (res.status !== 'sent' && res.fallbackUrl && typeof window !== 'undefined') {
        window.open(res.fallbackUrl, '_blank');
      }
      showNotice(res.message || `Confirmação de agendamento disparada via WhatsApp para ${group.clientName}!`);
    } catch {
      showNotice('Erro ao disparar confirmação via WhatsApp.');
    } finally {
      setIsDispatchingWa(false);
    }
  };

  const handleSendReminderWhatsApp = (group: AppointmentComboGroup) => {
    const phoneDigits = group.clientPhone.replace(/\D/g, '');
    if (!phoneDigits) {
      alert('Número de telefone não informado para esta cliente.');
      return;
    }
    const cleanPhone = phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`;
    const msg = encodeURIComponent(
      buildAdminConfirmationWhatsAppMessage({
        clientName: group.clientName,
        serviceTitle: group.combinedServiceTitle,
        date: group.date,
        time: group.startTime,
        servicePrice: group.totalPriceFormatted || group.primary.servicePrice,
        depositAmount: group.totalDepositAmount
      })
    );
    window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
  };

  const [visibleMonth, setVisibleMonth] = useState(() => {
    const initialIso = /^\d{4}-\d{2}-\d{2}$/.test(String(selectedDateKey || '').trim())
      ? String(selectedDateKey).trim()
      : getTodaySaoPauloIso();
    const [y, m] = initialIso.split('-').map(Number);
    return new Date(y, m - 1, 1);
  });

  useEffect(() => {
    const incoming = String(selectedDateKey || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(incoming) && incoming !== selectedDayLabel) {
      setSelectedDayLabel(incoming);
      const [y, m] = incoming.split('-').map(Number);
      if (y && m) {
        setVisibleMonth(new Date(y, m - 1, 1));
      }
    }
  }, [selectedDateKey]);

  const formatDate = (date: Date) => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  const [selY, selM, selD] = selectedDayLabel.split('-').map(Number);
  const selectedDate = new Date(selY, (selM || 1) - 1, selD || 1, 12, 0, 0);
  const daysHeader = Array.from({ length: 5 }, (_, i) => {
    const date = new Date(selectedDate);
    date.setDate(date.getDate() + i - 2);
    return { label: date.toLocaleDateString('pt-BR', { weekday: 'short' }), num: String(date.getDate()), full: formatDate(date) };
  });
  const monthStart = (visibleMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const monthCells = [...Array(monthStart).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)] as (number | null)[];
  const todayKey = getTodaySaoPauloIso();
  const isSelectedDayPast = Boolean(selectedDayLabel && selectedDayLabel < todayKey);
  const selectedDayManualOverride = findDateScheduleOverride(effectiveSchedule.dateOverrides, selectedDayLabel);
  const upcomingProfManualDates = useMemo(
    () => (isOwnerCalendar ? [] : getUpcomingOpenDateOverrides(effectiveSchedule.dateOverrides, todayKey)),
    [isOwnerCalendar, effectiveSchedule.dateOverrides, todayKey]
  );
  const nonOwnerMissingPublicHours = Boolean(
    !isOwnerCalendar &&
      activeProfessional &&
      activeProfessional.active !== false &&
      !hasProfessionalAnyConfiguredAvailability(activeProfessional, todayKey)
  );
  const dayAppointments = scopedAppointments
    .filter(a => a.status !== 'cancelado' && areDatesEqual(a.date, selectedDayLabel))
    .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  const selectedDayBlocks = dayAppointments.filter(a => a.status === 'bloqueado');
  const dayBookingGroups = useMemo(
    () =>
      groupAppointmentsIntoCombos(
        dayAppointments.filter(a => a.status !== 'bloqueado'),
        services,
        addons
      ),
    [dayAppointments, services, addons]
  );
  const dayTimelineEntries = useMemo(() => {
    const entries: Array<
      | { kind: 'block'; sortKey: string; block: Appointment }
      | { kind: 'booking'; sortKey: string; group: AppointmentComboGroup }
    > = [
      ...selectedDayBlocks.map(block => ({
        kind: 'block' as const,
        sortKey: String(block.time || '00:00'),
        block
      })),
      ...dayBookingGroups.map(group => ({
        kind: 'booking' as const,
        sortKey: String(group.startTime || '00:00'),
        group
      }))
    ];
    return entries.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }, [selectedDayBlocks, dayBookingGroups]);

  const dayAvailability = useMemo(
    () =>
      computeDayAvailabilitySummary({
        dateIso: selectedDayLabel,
        appointments: scopedAppointments,
        daySchedules: effectiveSchedule.daySchedules,
        dateOverrides: effectiveSchedule.dateOverrides,
        services,
        addons
      }),
    [selectedDayLabel, scopedAppointments, effectiveSchedule, services, addons]
  );

  const nextUpcomingCountdown = useMemo(
    () =>
      computeNextUpcomingAppointmentCountdown({
        appointments: scopedAppointments,
        services,
        addons
      }),
    [scopedAppointments, services, addons]
  );

  return (
    <div className="flex flex-col gap-6 text-[#49382E]">
      {/* Individual Professional Calendar Switcher (or locked header in restricted professional mode) */}
      {isRestrictedMode ? (
        <div className="bg-emerald-50/70 p-3.5 sm:p-4 rounded-2xl border border-emerald-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            {activeProfessional?.photoUrl ? (
              <img
                src={activeProfessional.photoUrl}
                alt={activeProfessional.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-emerald-300 shrink-0"
              />
            ) : (
              <span
                className="w-9 h-9 rounded-full flex items-center justify-center text-white font-syne font-bold text-sm shrink-0"
                style={{ backgroundColor: activeProfessional?.avatarColor || '#B76E79' }}
              >
                {(activeProfessional?.name || 'P').charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <strong className="font-syne text-sm sm:text-base text-[#49382E]">
                  Minha Agenda Individual — {activeProfessional?.name}
                </strong>
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 font-jakarta text-[10px] font-bold">
                  Acesso Restrito
                </span>
              </div>
              <p className="font-jakarta text-[11px] text-emerald-900/90">
                Você visualiza e gerencia apenas os seus próprios horários e bloqueios. Dados da Angélica ficam protegidos.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-[#E8D9B5] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {professionals.map(prof => {
              const isSelected = prof.id === activeProfessionalId;
              const profDayCount = filterAppointmentsByProfessional(appointments, prof.id).filter(
                a => a.status !== 'cancelado' && areDatesEqual(a.date, selectedDayLabel)
              ).length;
              return (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() => handleSwitchProfessional(prof.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border font-jakarta text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#FBF2D5] border-[#D4AF37] text-[#3C2F00] shadow-xs'
                      : 'bg-[#FDFBF9] border-[#E8D9B5] text-[#786C63] hover:bg-[#F7EFEA] hover:text-[#49382E]'
                  }`}
                >
                  {prof.photoUrl ? (
                    <img
                      src={prof.photoUrl}
                      alt={prof.name}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded-full object-cover shrink-0 border border-[#E8D9B5]"
                    />
                  ) : (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                    />
                  )}
                  <span>{prof.name}</span>
                  {prof.isOwner && (
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-[#D4AF37]/25 text-[#3C2F00] font-bold">
                      Oficial
                    </span>
                  )}
                  {!prof.active && (
                    <span className="text-[9px] uppercase px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-600">
                      Pausada
                    </span>
                  )}
                  {profDayCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-white border border-[#E8D9B5] text-[10px] text-[#49382E]">
                      {profDayCount}
                    </span>
                  )}
                </button>
              );
            })}
            {onOpenTeamManager && canAddAnotherProfessional(professionals) && (
              <button
                type="button"
                onClick={onOpenTeamManager}
                className="flex items-center gap-1 px-3 py-2 rounded-xl border border-dashed border-[#D4AF37] bg-[#FDFBF9] hover:bg-[#FBF2D5] font-jakarta text-xs font-bold text-[#9A7410] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">person_add</span>
                <span>+ Profissional ({professionals.length}/{MAX_PROFESSIONALS})</span>
              </button>
            )}
          </div>
          <div className="font-jakarta text-[11px] text-[#786C63] flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">
              {isOwnerCalendar ? 'verified' : 'event_note'}
            </span>
            <span>
              {isOwnerCalendar
                ? 'Calendário oficial original da Angélica (Google Agenda ativo)'
                : `Calendário individual de ${activeProfessional?.name || 'Profissional'} (independente do da Angélica)`}
            </span>
          </div>
        </div>
      )}

      {/* Top Action Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-[#FFFFFF] p-4 lg:p-6 rounded-2xl border border-[#E8D9B5] shadow-xs relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 z-10">
          {/* Week Date Navigator */}
          <div className="flex items-center gap-2 bg-[#F7EFEA] px-4 py-1.5 rounded-full border border-[#E8D9B5]">
            <span className="material-symbols-outlined text-[#D4AF37] text-[18px]">calendar_month</span>
            <span className="font-syne text-sm sm:text-base text-[#49382E] font-bold tracking-tight">
              Calendário — {activeProfessional?.shortName || 'Angélica'}
            </span>
          </div>

          {/* View Segmented Pill */}
          <div className="flex items-center p-1 bg-[#FDFBF9] rounded-full border border-[#E8D9B5]">
            {(['dia', 'semana', 'mes'] as const).map(view => (
              <button
                key={view}
                type="button"
                onClick={() => setActiveView(view)}
                className={`px-3.5 py-1 rounded-full font-jakarta text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  activeView === view
                    ? 'bg-[#D4AF37] text-[#3C2F00] font-bold shadow-xs'
                    : 'text-[#786C63] hover:text-[#49382E]'
                }`}
              >
                {view}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Espaço Actions */}
        <div className="flex flex-wrap items-center gap-2.5 z-10">
          {onSyncCalendar && isOwnerCalendar && (
            <button
              type="button"
              disabled={isSyncingCalendar}
              onClick={() => void onSyncCalendar()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FBF2D5] text-[#3C2F00] hover:bg-[#F3E2AE] disabled:opacity-60 transition-all font-jakarta text-xs font-bold border border-[#D4AF37]/60 shadow-xs cursor-pointer"
            >
              <span className={`material-symbols-outlined text-[17px] text-[#9A7410] ${isSyncingCalendar ? 'animate-spin' : ''}`}>sync</span>
              <span>{isSyncingCalendar ? 'Sincronizando...' : 'Sincronizar Google Agenda'}</span>
            </button>
          )}
          {isOwnerCalendar && onOpenScheduleSettings && (
            <button
              type="button"
              onClick={onOpenScheduleSettings}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FFFFFF] text-[#49382E] hover:text-[#D4AF37] hover:bg-[#FDFBF9] transition-all font-jakarta text-xs font-semibold border border-[#E8D9B5] shadow-xs cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px] text-[#D4AF37]">schedule</span>
              <span>Horário Geral</span>
            </button>
          )}
          {!isOwnerCalendar && !isRestrictedMode && onOpenTeamManager && (
            <button
              type="button"
              onClick={onOpenTeamManager}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FFFFFF] text-[#49382E] hover:text-[#D4AF37] hover:bg-[#FDFBF9] transition-all font-jakarta text-xs font-semibold border border-[#E8D9B5] shadow-xs cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px] text-[#D4AF37]">tune</span>
              <span>Horários &amp; Serviços de {activeProfessional?.shortName}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenBlockModal(selectedDayLabel, undefined, undefined, activeProfessionalId)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FFFFFF] text-[#49382E] hover:text-[#D4AF37] hover:bg-[#FDFBF9] transition-all font-jakarta text-xs font-semibold border border-[#E8D9B5] shadow-xs cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px] text-[#D4AF37]">block</span>
            <span>Bloquear Horário / Folga</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenExtraEncaixeModal(selectedDayLabel, activeProfessionalId)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FFFFFF] text-[#49382E] hover:text-[#D4AF37] hover:bg-[#FDFBF9] transition-all font-jakarta text-xs font-semibold border border-[#E8D9B5] shadow-xs cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px] text-[#D4AF37]">flash_on</span>
            <span>Encaixe Extraordinário</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3.5 rounded-xl bg-[#D4AF37] text-[#3C2F00] font-jakarta text-xs font-bold flex items-center justify-between shadow-xs">
          <span>{actionNotice}</span>
          <button onClick={() => setActionNotice(null)}>
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      )}

      {nonOwnerMissingPublicHours && activeProfessional && (
        <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 font-jakarta text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-2.5">
            <span className="material-symbols-outlined text-amber-700 text-[22px] shrink-0 mt-0.5">event_busy</span>
            <div>
              <strong className="font-syne text-sm block text-amber-950">
                {activeProfessional.shortName} está sem horários liberados no site
              </strong>
              <p className="mt-0.5 text-[11px] text-amber-900 leading-relaxed">
                Todos os dias da semana de {activeProfessional.shortName} estão marcados como fechados e nenhuma data específica foi liberada ainda, por isso as clientes não conseguem escolher data/horário online. Selecione uma data no calendário abaixo e clique em <strong>&ldquo;Liberar horários nesta data&rdquo;</strong> para controlar os horários reduzidos dela manualmente.
              </p>
            </div>
          </div>
          {canManageManualProfDate && !isSelectedDayPast && (
            <button
              type="button"
              onClick={() => openManualDateEditorForDay(selectedDayLabel)}
              className="px-4 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold text-xs shrink-0 cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px]">event_available</span>
              <span>Liberar horários em {selectedDate.toLocaleDateString('pt-BR')}</span>
            </button>
          )}
        </div>
      )}

      {/* Real Status Legend */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="flex items-center gap-2 px-3 py-2 bg-[#FFFFFF] rounded-xl border border-[#E8D9B5] shadow-xs">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          <div className="flex flex-col font-jakarta">
            <span className="text-[10px] text-[#786C63] uppercase font-bold">Confirmados</span>
            <span className="text-xs text-[#49382E] font-bold">{confirmedCount} na grade</span>
          </div>
        </div>

        <div className="flex items-start gap-2 px-3 py-2 bg-[#FFFFFF] rounded-xl border border-[#E8D9B5] shadow-xs min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-[#D4AF37] mt-1 shrink-0" />
          <div className="flex flex-col font-jakarta min-w-0 flex-1">
            <span className="text-[10px] text-[#786C63] uppercase font-bold">Aguardando Pix</span>
            <span className="text-xs text-[#49382E] font-bold">
              {pendingCount} {pendingCount === 1 ? 'pendente' : 'pendentes'}
            </span>
            {pendingPixGroups.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {pendingPixGroups.slice(0, 3).map(group => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      if (group.dateIso) {
                        handleSelectDay(group.dateIso);
                        const [py, pm] = group.dateIso.split('-').map(Number);
                        if (py && pm) setVisibleMonth(new Date(py, pm - 1, 1));
                      }
                      setSelectedSlotKey(group.id);
                    }}
                    title={`Ir para ${group.clientName} (${group.date} às ${group.startTime})`}
                    className="max-w-full truncate rounded-full bg-[#FBF2D5] hover:bg-[#F3E2AE] border border-[#D4AF37]/60 px-2 py-0.5 text-[10px] font-bold text-[#3C2F00] cursor-pointer"
                  >
                    {group.clientName}
                  </button>
                ))}
                {pendingPixGroups.length > 3 && (
                  <span className="text-[10px] font-semibold text-[#9A7410]">
                    +{pendingPixGroups.length - 3}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 px-3 py-2 bg-[#FFFFFF] rounded-xl border border-[#E8D9B5] shadow-xs">
          <div className="w-2.5 h-2.5 rounded-full bg-[#A39A90]" />
          <div className="flex flex-col font-jakarta">
            <span className="text-[10px] text-[#786C63] uppercase font-bold">Concluídos</span>
            <span className="text-xs text-[#49382E] font-bold">{completedCount} finalizados</span>
          </div>
        </div>

        <div className="flex items-center gap-2 px-3 py-2 bg-[#FFFFFF] rounded-xl border border-[#E8D9B5] shadow-xs">
          <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
          <div className="flex flex-col font-jakarta">
            <span className="text-[10px] text-[#786C63] uppercase font-bold">Bloqueios</span>
            <span className="text-xs text-[#49382E] font-bold">
              {scopedAppointments.filter(a => a.status === 'bloqueado').length} registros
            </span>
          </div>
        </div>
      </div>

      {/* Main Workspace (8 cols grid + 4 cols Dossier) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Calendar Timetable Grid (8 cols) */}
        <div className="xl:col-span-8 flex flex-col bg-[#FFFFFF] rounded-2xl p-4 lg:p-6 border border-[#E8D9B5] shadow-xs overflow-hidden">
          {activeView === 'mes' && (
            <div className="mb-5 border border-[#E8D9B5] rounded-2xl p-3 sm:p-4">
              <div className="flex items-center justify-between mb-4">
                <button type="button" aria-label="Mês anterior" onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1))} className="px-3 py-2 border rounded-lg">‹</button>
                <strong className="capitalize">{visibleMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</strong>
                <button type="button" aria-label="Próximo mês" onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1))} className="px-3 py-2 border rounded-lg">›</button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d => <strong key={d} className="py-2">{d}</strong>)}
                {monthCells.map((day, i) => {
                  const date = day ? formatDate(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day)) : '';
                  const isPastDay = Boolean(date && date < todayKey);
                  const items = day ? scopedAppointments.filter(a => a.status !== 'cancelado' && areDatesEqual(a.date, date)) : [];
                  const dayBlocksCount = items.filter(a => a.status === 'bloqueado').length;
                  const dayCombosCount = groupAppointmentsIntoCombos(
                    items.filter(a => a.status !== 'bloqueado'),
                    services,
                    addons
                  ).length;
                  const badgeCount = dayBlocksCount + dayCombosCount;
                  const allDayBlocked = items.some(a => isAllDayCalendarBlock(a));
                  const partialBlocked = !allDayBlocked && items.some(a => isPartialCalendarBlock(a));
                  const cellOverride = !isOwnerCalendar && date
                    ? findDateScheduleOverride(effectiveSchedule.dateOverrides, date)
                    : undefined;
                  const hasManualOpenOverride = Boolean(cellOverride && cellOverride.isOpen && cellOverride.intervals.length > 0);
                  return <button key={i} type="button" disabled={!day} onClick={() => { if (day) { handleSelectDay(date); } }} title={isPastDay ? 'Dia anterior — clique para visualizar ou editar' : hasManualOpenOverride ? `Horário liberado manualmente: ${formatDateOverrideIntervals(cellOverride!.intervals)}` : undefined} className={`min-h-14 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition-colors ${!day ? 'border-transparent' : date === selectedDayLabel ? 'bg-[#FBF2D5] border-[#D4AF37] font-bold text-[#3C2F00] cursor-pointer' : hasManualOpenOverride && !isPastDay ? 'bg-emerald-50 border-emerald-400 text-emerald-950 font-bold hover:bg-emerald-100/70 cursor-pointer' : date === todayKey ? 'bg-emerald-50/70 border-emerald-300 font-bold cursor-pointer' : isPastDay ? 'bg-[#F9F6F2] text-[#786C63] border-[#E8DFD3] hover:bg-[#F3EBE0] cursor-pointer' : 'border-[#E8D9B5] hover:bg-[#F7EFEA] cursor-pointer'}`}>
                    <span>{day || ''}</span>
                    {hasManualOpenOverride && !isPastDay && (
                      <span className="text-[9px] leading-none rounded-full px-1.5 py-0.5 bg-emerald-600 text-white font-bold">
                        aberto
                      </span>
                    )}
                    {badgeCount > 0 && <span className={`text-[10px] rounded-full px-1.5 ${allDayBlocked ? 'bg-red-100 text-red-800' : partialBlocked ? 'bg-amber-100 text-amber-900' : 'bg-[#D4AF37] text-[#3C2F00]'}`}>{badgeCount}{allDayBlocked ? ' 🔒' : ''}</span>}
                  </button>;
                })}
              </div>
              <div className="mt-4 border-t pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>Agendamentos de {selectedDate.toLocaleDateString('pt-BR')}</strong>
                    {isSelectedDayPast && (
                      <span className="rounded-full bg-[#F7EFEA] border border-[#E8D9B5] px-2.5 py-0.5 text-[10px] font-bold text-[#786C63]">
                        Dia anterior • Consulta e edição liberadas
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenManualBookingForDate && !isSelectedDayPast && (
                      <button
                        type="button"
                        onClick={() => onOpenManualBookingForDate(selectedDayLabel, undefined, activeProfessionalId)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] text-xs font-bold cursor-pointer transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]">add_circle</span>
                        <span>Agendar nesta data ({activeProfessional?.shortName})</span>
                      </button>
                    )}
                    {canManageManualProfDate && !isSelectedDayPast && (
                      <button
                        type="button"
                        onClick={() => openManualDateEditorForDay(selectedDayLabel)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]">event_available</span>
                        <span>
                          {selectedDayManualOverride?.isOpen
                            ? `Editar horários liberados (${activeProfessional?.shortName})`
                            : `Liberar horários nesta data (${activeProfessional?.shortName})`}
                        </span>
                      </button>
                    )}
                    {!isSelectedDayPast && (
                      <button
                        type="button"
                        onClick={() => onOpenBlockModal(selectedDayLabel, undefined, undefined, activeProfessionalId)}
                        className="px-3 py-2 rounded-lg bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] border border-[#E8D9B5] text-xs font-bold cursor-pointer transition-colors"
                      >
                        Bloquear esta data / horário
                      </button>
                    )}
                  </div>
                </div>

                {canManageManualProfDate && manualHoursEditorOpen && !isSelectedDayPast && (
                  <div className="mb-3 p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-300 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <strong className="font-syne text-sm text-emerald-950 block">
                          Controle Manual — {activeProfessional?.shortName} em {formatIsoDateWithWeekdayBR(selectedDayLabel)}
                        </strong>
                        <p className="text-[11px] text-emerald-900 mt-0.5">
                          Defina o(s) turno(s) exatos liberados para clientes agendarem online nesta data (sem mexer na agenda da Angélica).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setManualHoursEditorOpen(false)}
                        className="text-emerald-900 hover:text-emerald-950 p-1 cursor-pointer"
                        aria-label="Fechar editor manual"
                      >
                        <span className="material-symbols-outlined text-[18px]">close</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-emerald-950">
                        <input
                          type="radio"
                          name="cal-manual-mode"
                          checked={manualEditorIsOpen}
                          onChange={() => setManualEditorIsOpen(true)}
                          className="accent-emerald-700"
                        />
                        <span>Liberar atendimento nesta data</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-emerald-950">
                        <input
                          type="radio"
                          name="cal-manual-mode"
                          checked={!manualEditorIsOpen}
                          onChange={() => setManualEditorIsOpen(false)}
                          className="accent-emerald-700"
                        />
                        <span>Fechar esta data (Folga)</span>
                      </label>
                    </div>

                    {manualEditorIsOpen && (
                      <div className="space-y-2">
                        {manualEditorIntervals.map((interval, idx) => (
                          <div key={`cal-ov-${idx}`} className="flex flex-wrap items-center gap-2">
                            <input
                              type="time"
                              value={interval.openTime}
                              onChange={e =>
                                setManualEditorIntervals(curr =>
                                  curr.map((item, i) => (i === idx ? { ...item, openTime: e.target.value } : item))
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 font-semibold text-[#49382E]"
                            />
                            <span className="text-emerald-900 font-semibold">às</span>
                            <input
                              type="time"
                              value={interval.closeTime}
                              onChange={e =>
                                setManualEditorIntervals(curr =>
                                  curr.map((item, i) => (i === idx ? { ...item, closeTime: e.target.value } : item))
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 font-semibold text-[#49382E]"
                            />
                            {manualEditorIntervals.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setManualEditorIntervals(curr => curr.filter((_, i) => i !== idx))
                                }
                                className="px-2 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 text-[11px] font-bold cursor-pointer"
                              >
                                Remover
                              </button>
                            )}
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => setManualEditorIntervals(curr => appendNextScheduleInterval(curr))}
                          className="text-[11px] font-bold text-emerald-800 hover:text-emerald-950 cursor-pointer"
                        >
                          + Adicionar outro turno nesta data
                        </button>
                      </div>
                    )}

                    <input
                      type="text"
                      value={manualEditorLabel}
                      onChange={e => setManualEditorLabel(e.target.value)}
                      placeholder="Observação opcional (ex.: Horário reduzido da tarde)"
                      className="w-full px-3 py-2 rounded-lg bg-white border border-emerald-300 text-xs text-[#49382E] focus:outline-none focus:border-emerald-600"
                    />

                    {manualEditorError && (
                      <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px] font-semibold">
                        {manualEditorError}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isSavingManualHours}
                        onClick={() => void handleSaveManualProfDateOverride()}
                        className="px-4 py-2 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {isSavingManualHours ? 'Salvando...' : 'Salvar horários desta data'}
                      </button>
                      {selectedDayManualOverride && (
                        <button
                          type="button"
                          disabled={isSavingManualHours}
                          onClick={() => void handleRemoveManualProfDateOverride(selectedDayLabel)}
                          className="px-3 py-2 rounded-full bg-white hover:bg-red-50 text-red-700 border border-red-200 font-bold text-xs cursor-pointer disabled:opacity-50"
                        >
                          Remover regra manual desta data
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {canManageManualProfDate && upcomingProfManualDates.length > 0 && (
                  <div className="mb-3 p-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-1.5 text-[11px]">
                    <span className="font-bold text-[#49382E] block">
                      Próximas datas liberadas manualmente para {activeProfessional?.shortName}:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {upcomingProfManualDates.map(item => (
                        <button
                          key={item.date}
                          type="button"
                          onClick={() => handleSelectDay(item.date)}
                          className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer transition-colors ${
                            item.date === selectedDayLabel
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-emerald-50 text-emerald-950 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {formatIsoDateWithWeekdayBR(item.date)} • {formatDateOverrideIntervals(item.intervals)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {dayTimelineEntries.length === 0 ? <p className="text-xs text-[#786C63]">Nenhum agendamento nesta data.</p> : dayTimelineEntries.map(entry => {
                  if (entry.kind === 'block') {
                    const a = entry.block;
                    const unclassified = isUnclassifiedCalendarBlock(a);
                    const editableBlock = canEditBlockInPanel(a);
                    return (
                      <div
                        key={a.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedSlotKey(a.id)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSlotKey(a.id); } }}
                        className={`w-full text-left p-3 mb-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                          selectedSlotKey === a.id
                            ? 'border-[#D4AF37] bg-[#FBF2D5]'
                            : unclassified
                            ? 'border-amber-300 bg-amber-50/70 hover:bg-amber-50'
                            : 'border-red-200 bg-red-50/60 hover:bg-red-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <strong>{a.time || 'Dia inteiro'} · {a.clientName}</strong> — {a.serviceTitle}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              unclassified ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800'
                            }`}>
                              {formatCalendarBlockBadge(a)}
                            </span>
                            {editableBlock && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setEditingBlock(a);
                                }}
                                className="rounded-full bg-white border border-[#D4AF37] px-2 py-0.5 text-[10px] font-bold text-[#49382E] hover:bg-[#FBF2D5] cursor-pointer"
                              >
                                Editar
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-1 text-[11px] text-[#786C63]">
                          {formatCalendarBlockExplanation(a)}
                        </p>
                      </div>
                    );
                  }

                  const group = entry.group;
                  const singleFinancial = !group.isCombo ? resolveAppointmentFinancialSummary(group.primary, services, addons) : null;
                  const totalFormatted = group.isCombo ? group.totalPriceFormatted : singleFinancial?.totalFormatted;
                  const hasDiscount = group.isCombo ? group.hasDiscount : Boolean(singleFinancial?.hasDiscount);
                  const discountFormatted = group.isCombo ? group.discountFormatted : singleFinancial?.discountFormatted;
                  const isSelected = selectedComboGroup?.id === group.id;

                  return (
                    <div
                      key={group.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedSlotKey(group.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSlotKey(group.id); } }}
                      className={`w-full text-left p-3 mb-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#D4AF37] bg-[#FBF2D5]'
                          : 'border-[#E8D9B5] hover:bg-[#FBF2D5]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <strong>{group.timeRangeLabel}{group.totalDurationFormatted ? ` (${group.totalDurationFormatted})` : ''} · {group.clientName}</strong>
                          {group.isCombo && (
                            <span className="rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 px-2 py-0.5 text-[10px] font-bold text-[#6B5000]">
                              Combo • {group.procedureCount} proc.
                            </span>
                          )}
                          <span>— {group.combinedServiceTitle}</span>
                          {!hideFinancialAmounts && totalFormatted && (
                            <strong className="text-[#9A7410]">
                              • Total: {totalFormatted}
                              {hasDiscount && discountFormatted ? ` (Desc. -${discountFormatted})` : ''}
                            </strong>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-full px-2 py-0.5 text-[10px] font-bold bg-[#F7EFEA] text-[#49382E]">
                            {group.status}
                          </span>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setEditingAppointment(group.primary);
                            }}
                            className="rounded-full bg-white border border-[#E8D9B5] px-2 py-0.5 text-[10px] font-bold text-[#49382E] hover:border-[#D4AF37] cursor-pointer"
                          >
                            Editar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {/* Day Selector Buttons */}
          <div className="grid grid-cols-5 gap-2 pb-4 border-b border-[#E8D9B5] mb-4">
            {daysHeader.map(d => {
              const dayItems = scopedAppointments.filter(
                a => a.status !== 'cancelado' && areDatesEqual(a.date, d.full)
              );
              const dayAllDayBlocked = dayItems.some(a => isAllDayCalendarBlock(a));
              const dayPartialBlocked = !dayAllDayBlocked && dayItems.some(a => isPartialCalendarBlock(a));
              const dayBookingsCount = groupAppointmentsIntoCombos(
                dayItems.filter(a => a.status !== 'bloqueado'),
                services,
                addons
              ).length;
              return (
                <button
                  key={d.full}
                  type="button"
                  onClick={() => handleSelectDay(d.full)}
                  className={`flex flex-col items-center p-2.5 rounded-xl transition-all cursor-pointer border relative ${
                    selectedDayLabel === d.full
                      ? dayAllDayBlocked
                        ? 'bg-red-50 border-red-400 text-red-900 shadow-xs'
                        : 'bg-[#FBF2D5] border-[#D4AF37] text-[#3C2F00] shadow-xs'
                      : dayAllDayBlocked
                      ? 'bg-red-50/60 text-red-700 border-red-200 hover:bg-red-50'
                      : dayPartialBlocked
                      ? 'bg-amber-50/60 text-amber-900 border-amber-200 hover:bg-amber-50'
                      : 'bg-[#FDFBF9] text-[#786C63] border-[#E8D9B5] hover:bg-[#F7EFEA] hover:text-[#49382E]'
                  }`}
                >
                  {dayAllDayBlocked && (
                    <span className="absolute top-1 right-1 material-symbols-outlined text-[13px] text-red-500" title="Dia inteiro bloqueado">
                      lock
                    </span>
                  )}
                  {dayPartialBlocked && (
                    <span className="absolute top-1 right-1 material-symbols-outlined text-[13px] text-amber-600" title="Bloqueio parcial ou evento em revisão">
                      schedule
                    </span>
                  )}
                  <span className="font-jakarta text-[10px] uppercase font-bold">{d.label}</span>
                  <span className="font-syne text-base font-bold">{d.num}</span>
                  {dayBookingsCount > 0 && (
                    <span className="mt-0.5 px-1.5 py-0.5 rounded-full bg-[#D4AF37] text-[#3C2F00] font-jakarta text-[9px] font-bold leading-none">
                      {dayBookingsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeView !== 'mes' && (
            <section className="mb-4 rounded-2xl border border-[#E8D9B5] bg-[#FDFBF9] p-4 space-y-2.5" aria-label="Agendamentos do dia selecionado">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-syne text-sm text-[#49382E]">
                    Agendamentos de {selectedDate.toLocaleDateString('pt-BR')} — {activeProfessional?.shortName || 'Profissional'}
                  </strong>
                  <span className="rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 px-2 py-0.5 text-[10px] font-bold text-[#3C2F00]">
                    {dayBookingGroups.length} atendimento(s)
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {onOpenManualBookingForDate && !isSelectedDayPast && (
                    <button
                      type="button"
                      onClick={() => onOpenManualBookingForDate(selectedDayLabel, undefined, activeProfessionalId)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] text-xs font-bold cursor-pointer transition-colors"
                    >
                      <span className="material-symbols-outlined text-[15px]">add_circle</span>
                      <span>Agendar nesta data ({activeProfessional?.shortName})</span>
                    </button>
                  )}
                </div>
              </div>
              {dayBookingGroups.length === 0 ? (
                <p className="text-xs text-[#786C63]">Nenhum atendimento agendado nesta data.</p>
              ) : (
                <div className="space-y-2">
                  {dayBookingGroups.map(group => {
                    const singleFinancial = !group.isCombo ? resolveAppointmentFinancialSummary(group.primary, services, addons) : null;
                    const totalFormatted = group.isCombo ? group.totalPriceFormatted : singleFinancial?.totalFormatted;
                    const hasDiscount = group.isCombo ? group.hasDiscount : Boolean(singleFinancial?.hasDiscount);
                    const discountFormatted = group.isCombo ? group.discountFormatted : singleFinancial?.discountFormatted;
                    const isSelected = selectedComboGroup?.id === group.id;
                    return (
                      <div
                        key={group.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedSlotKey(group.id)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSlotKey(group.id); } }}
                        className={`w-full text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer bg-white ${
                          isSelected
                            ? 'border-[#D4AF37] bg-[#FBF2D5]'
                            : 'border-[#E8D9B5] hover:border-[#D4AF37]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <strong>{group.timeRangeLabel}{group.totalDurationFormatted ? ` (${group.totalDurationFormatted})` : ''} · {group.clientName}</strong>
                            {group.isCombo && (
                              <span className="rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 px-2 py-0.5 text-[10px] font-bold text-[#6B5000]">
                                Combo • {group.procedureCount} proc.
                              </span>
                            )}
                            <span>— {group.combinedServiceTitle}</span>
                            {!hideFinancialAmounts && totalFormatted && (
                              <strong className="text-[#9A7410]">
                                • Total: {totalFormatted}
                                {hasDiscount && discountFormatted ? ` (Desc. -${discountFormatted})` : ''}
                              </strong>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-bold bg-[#F7EFEA] text-[#49382E]">
                              {group.status}
                            </span>
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setEditingAppointment(group.primary);
                              }}
                              className="rounded-full bg-white border border-[#E8D9B5] px-2 py-0.5 text-[10px] font-bold text-[#49382E] hover:border-[#D4AF37] cursor-pointer"
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {selectedDayBlocks.length > 0 && activeView !== 'mes' && (
            <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5" aria-label="Bloqueios do dia selecionado">
              <div className="mb-2 flex items-center gap-2 text-amber-950">
                <span className="material-symbols-outlined text-[18px]">event_busy</span>
                <strong className="font-syne text-sm">Bloqueios registrados neste dia</strong>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">{selectedDayBlocks.length}</span>
              </div>
              <div className="space-y-2">
                {selectedDayBlocks.map(block => (
                  <div
                    key={block.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedSlotKey(block.id)}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSlotKey(block.id); } }}
                    className="flex w-full items-start justify-between gap-3 rounded-lg border border-amber-200 bg-white/90 p-2.5 text-left hover:bg-white cursor-pointer"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-jakarta text-xs font-bold text-[#49382E]">
                        {block.clientName || 'Bloqueio de agenda'} · <span className="text-amber-800">{formatCalendarBlockBadge(block)}</span>
                      </span>
                      <span className="mt-0.5 block font-jakarta text-[11px] text-[#786C63]">
                        {block.time || 'Dia inteiro'} · {formatCalendarBlockExplanation(block)}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {canEditBlockInPanel(block) && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setEditingBlock(block);
                          }}
                          className="rounded-full border border-[#D4AF37] bg-[#FBF2D5] px-2.5 py-0.5 font-jakarta text-[10px] font-bold text-[#3C2F00] cursor-pointer"
                        >
                          Editar
                        </button>
                      )}
                      <span className="font-jakarta text-[10px] font-bold text-amber-900">Ver</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Próximo Atendimento & Sequência de Horários Disponíveis */}
          <section className="mb-4 rounded-2xl border border-[#E8D9B5] bg-[#FDFBF9] p-4 space-y-3" aria-label="Próximo atendimento e horários disponíveis">
            {nextUpcomingCountdown && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-[#FBF2D5] border border-[#D4AF37]/60 px-3.5 py-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="material-symbols-outlined text-[#9A7410] text-[20px] shrink-0 mt-0.5">
                    {nextUpcomingCountdown.isInProgress ? 'timelapse' : 'timer'}
                  </span>
                  <div className="min-w-0">
                    <span className="block font-syne text-xs sm:text-sm font-bold text-[#3C2F00]">
                      {nextUpcomingCountdown.headline}
                    </span>
                    <span className="block font-jakarta text-[11px] text-[#5C4B20] truncate">
                      {nextUpcomingCountdown.detail}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleSelectDay(nextUpcomingCountdown.dateIso);
                    setSelectedSlotKey(nextUpcomingCountdown.appointment.id);
                  }}
                  className="self-start sm:self-center shrink-0 rounded-full bg-white border border-[#D4AF37] px-3 py-1 text-[11px] font-bold text-[#3C2F00] hover:bg-[#FAF1D6] cursor-pointer"
                >
                  Ir para atendimento
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-syne text-sm font-bold text-[#49382E] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[#D4AF37] text-[18px]">event_available</span>
                  <span>
                    Horários disponíveis em {selectedDate.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}
                  </span>
                </h4>
                {dayAvailability.nextAppointmentOnDay && (
                  <p className="font-jakarta text-[11px] text-[#786C63] mt-0.5">
                    {dayAvailability.nextAppointmentOnDay.countdownLabel}
                  </p>
                )}
              </div>
              {!isSelectedDayPast && dayAvailability.totalFreeMinutes > 0 && (
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 font-jakarta text-[11px] font-bold text-emerald-800">
                  {formatMinutesDurationPtBr(dayAvailability.totalFreeMinutes)} livres • {dayAvailability.availableStartSlots.length} horários
                </span>
              )}
            </div>

            {isSelectedDayPast ? (
              <p className="font-jakarta text-xs text-[#786C63]">
                Esta é uma data anterior. Clique em qualquer atendimento acima para visualizar ou editar detalhes e valores.
              </p>
            ) : dayAvailability.isAllDayBlocked ? (
              <p className="font-jakarta text-xs text-red-700">
                Dia inteiro bloqueado. Você pode editar/desbloquear ou fazer um encaixe pelo botão &ldquo;Encaixe Extraordinário&rdquo;.
              </p>
            ) : dayAvailability.isClosedDay ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="font-jakarta text-xs text-[#786C63]">
                  {isOwnerCalendar
                    ? 'Dia marcado como fechado no Horário Geral. Para encaixar uma cliente mesmo assim, use “Agendar nesta data”.'
                    : `Dia fechado no expediente individual de ${activeProfessional?.shortName || 'esta profissional'}. Clique em “Liberar horários nesta data” para abrir horários online neste dia ou use “Agendar nesta data” para encaixe manual.`}
                </p>
                {canManageManualProfDate && !isSelectedDayPast && (
                  <button
                    type="button"
                    onClick={() => openManualDateEditorForDay(selectedDayLabel)}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-jakarta text-[11px] font-bold cursor-pointer"
                  >
                    + Liberar horários nesta data
                  </button>
                )}
              </div>
            ) : dayAvailability.freeWindows.length === 0 ? (
              <p className="font-jakarta text-xs text-[#786C63]">
                Todos os horários dentro do expediente estão preenchidos neste dia.
              </p>
            ) : (
              <div className="space-y-2.5">
                {dayAvailability.freeWindows.map(win => {
                  const windowSlots = dayAvailability.availableStartSlots.filter(
                    slot => slot.startMinutes >= win.startMinutes && slot.startMinutes < win.endMinutes
                  );
                  return (
                    <div
                      key={`${win.startTime}-${win.endTime}`}
                      className="rounded-xl border border-[#E8D9B5] bg-white p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span className="font-syne text-xs font-bold text-[#49382E]">
                            {win.startTime} às {win.endTime}
                          </span>
                          <span className="font-jakarta text-[11px] text-emerald-700 font-semibold">
                            ({formatMinutesDurationPtBr(win.durationMinutes)} livres)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenBlockModal(selectedDayLabel, win.startTime, win.endTime, activeProfessionalId)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] border border-[#E8D9B5] px-2.5 py-1 font-jakarta text-[10px] font-bold text-[#49382E] cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[13px] text-[#9A7410]">block</span>
                          <span>Bloquear intervalo</span>
                        </button>
                      </div>
                      {windowSlots.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {windowSlots.map(slot => (
                            <button
                              key={slot.time}
                              type="button"
                              onClick={() => onOpenManualBookingForDate?.(selectedDayLabel, slot.time, activeProfessionalId)}
                              title={`Clique para agendar com ${activeProfessional?.shortName || 'Angélica'} às ${slot.time} (livre até ${slot.freeUntil})`}
                              className="rounded-lg border border-emerald-200 bg-emerald-50/70 hover:bg-[#FBF2D5] hover:border-[#D4AF37] px-2.5 py-1 font-jakarta text-[11px] font-bold text-[#49382E] transition-colors cursor-pointer"
                            >
                              {slot.time}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Active Full-Day Block Banner — ONLY for actual all-day blocks, never partial timed blocks */}
          {(() => {
            const currentDayBlock = scopedAppointments.find(
              a => isAllDayCalendarBlock(a) && areDatesEqual(a.date, selectedDayLabel)
            );
            if (!currentDayBlock) return null;
            return (
              <div className="p-3.5 mb-3 rounded-xl bg-red-50 border border-red-200 text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-red-600 text-[20px] shrink-0">lock</span>
                  <div>
                    <span className="font-syne text-xs font-bold block">Esta data está BLOQUEADA para agendamentos (Dia Inteiro)</span>
                    <span className="font-jakarta text-[11px] text-red-700">
                      {formatCalendarBlockExplanation(currentDayBlock)}
                    </span>
                  </div>
                </div>
                {onDeleteAppointment && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteAppointment(currentDayBlock)}
                    className="px-3 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white font-jakarta text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1 shrink-0"
                  >
                    <span className="material-symbols-outlined text-[14px]">lock_open</span>
                    <span>Desbloquear Data</span>
                  </button>
                )}
              </div>
            );
          })()}

          {timeSlots.some(s => s.active) && (
            <>
          <div className="text-xs text-[#786C63] mb-3 font-jakarta flex items-center justify-between">
            <span>Visualizando grade de: <strong className="text-[#49382E]">{selectedDayLabel}</strong></span>
            <span className="text-[#D4AF37] font-semibold">Clique em um agendamento para ver detalhes</span>
          </div>

          {/* Schedule Slots Rows */}
          <div className="space-y-2.5 overflow-y-auto max-h-[650px] pr-1">
            {timeSlots.filter(s => s.active).map(slot => {
              const dayBlockApt = scopedAppointments.find(
                a => a.status === 'bloqueado' &&
                     (String(a.time || '').toLocaleLowerCase('pt-BR') === 'dia inteiro' || String(a.serviceDuration || '').toLocaleLowerCase('pt-BR') === 'dia inteiro') &&
                     areDatesEqual(a.date, selectedDayLabel)
              );
              const matchingCombo = dayBookingGroups.find(g => g.startTime === slot.time) || null;
              const continuationCombo = !matchingCombo
                ? dayBookingGroups.find(
                    g => g.isCombo && g.appointments.some((a, idx) => idx > 0 && a.time === slot.time)
                  ) || null
                : null;
              const matchingBlock = !matchingCombo && !continuationCombo
                ? scopedAppointments.find(a => a.status === 'bloqueado' && a.time === slot.time && areDatesEqual(a.date, selectedDayLabel)) || dayBlockApt
                : null;
              const matchingApt = matchingCombo?.primary || matchingBlock || null;
              const isBlocked = slot.status === 'bloqueado' || slot.status === 'autoclave' || slot.status === 'almoco' || Boolean(matchingBlock);
              const isSelected = Boolean(
                (matchingCombo && selectedComboGroup?.id === matchingCombo.id) ||
                (continuationCombo && selectedComboGroup?.id === continuationCombo.id) ||
                (matchingBlock && selectedSlotKey === matchingBlock.id)
              );

              if (continuationCombo) {
                return (
                  <div
                    key={slot.id}
                    className={`px-3.5 py-2 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-[#FBF2D5]/80 border-[#D4AF37]'
                        : 'bg-[#FDFBF9] border-[#E8D9B5]/80 hover:border-[#D4AF37]'
                    }`}
                    onClick={() => setSelectedSlotKey(continuationCombo.id)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-14 py-1 rounded-lg bg-[#F7EFEA] border border-[#E8D9B5] text-center font-syne text-xs font-bold text-[#786C63] shrink-0">
                        {slot.time}
                      </div>
                      <span className="font-jakarta text-xs text-[#786C63] truncate">
                        Continuação do combo de <strong className="text-[#49382E]">{continuationCombo.clientName}</strong> ({continuationCombo.timeRangeLabel})
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF2D5] text-[#6B5000] border border-[#D4AF37]/50 shrink-0">
                      Combo
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={slot.id}
                  className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isSelected
                      ? 'bg-[#FBF2D5] border-[#D4AF37] shadow-xs'
                      : matchingApt
                      ? matchingApt.status === 'bloqueado'
                        ? 'bg-red-50/70 border-red-200 hover:border-red-400 cursor-pointer shadow-xs'
                        : 'bg-[#FFFFFF] border-[#E8D9B5] hover:border-[#D4AF37] cursor-pointer shadow-xs'
                      : isBlocked
                      ? 'bg-red-50 border-red-200 opacity-80'
                      : 'bg-[#FDFBF9] border-[#E8D9B5]'
                  }`}
                  onClick={() => {
                    if (matchingCombo) setSelectedSlotKey(matchingCombo.id);
                    else if (matchingBlock) setSelectedSlotKey(matchingBlock.id);
                  }}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-14 py-1.5 rounded-lg bg-[#F7EFEA] border border-[#E8D9B5] text-center font-syne text-sm font-bold text-[#49382E] shrink-0">
                      {slot.time}
                    </div>

                    <div className="flex flex-col min-w-0">
                      {matchingBlock ? (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="font-syne text-sm font-bold text-red-900 truncate">
                              {matchingBlock.clientName || 'Bloqueio de Agenda'}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 border border-red-300">
                              Bloqueado
                            </span>
                          </div>
                          <span className="font-jakarta text-xs text-red-700">
                            {matchingBlock.notes || matchingBlock.blockReason || 'Horário indisponível pela administração'}
                          </span>
                        </>
                      ) : matchingCombo ? (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-syne text-sm font-bold text-[#49382E] truncate">
                              {matchingCombo.clientName}
                            </span>
                            {matchingCombo.isCombo && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF2D5] text-[#6B5000] border border-[#D4AF37]/60">
                                Combo • {matchingCombo.procedureCount} proc.
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                matchingCombo.status === 'confirmado' || matchingCombo.status === 'concluido'
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}
                            >
                              {matchingCombo.status === 'confirmado' || matchingCombo.status === 'concluido' ? 'Confirmado' : 'Aguardando Pix'}
                            </span>
                          </div>
                          <span className="font-jakarta text-xs text-[#786C63]">
                            {matchingCombo.combinedServiceTitle}
                            {matchingCombo.totalDurationFormatted ? ` • ${matchingCombo.timeRangeLabel} (${matchingCombo.totalDurationFormatted})` : ''}
                            {matchingCombo.totalPriceFormatted ? ` • Total: ${matchingCombo.totalPriceFormatted}` : ''}
                          </span>
                        </>
                      ) : isBlocked ? (
                        <div className="flex items-center gap-1.5 text-xs text-red-700 font-medium">
                          <span className="material-symbols-outlined text-[16px]">block</span>
                          <span>Bloqueado: {slot.note || 'Intervalo / Indisponível'}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-xs text-[#786C63]">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          <span>Horário Disponível para Atendimento</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {matchingBlock ? (
                    onDeleteAppointment && (
                      <div className="flex items-center gap-2 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            void handleDeleteAppointment(matchingBlock);
                          }}
                          className="px-3 py-1 rounded-full bg-red-100 hover:bg-red-200 text-red-800 border border-red-300 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                          title="Desbloquear horário/data"
                        >
                          <span className="material-symbols-outlined text-[14px]">lock_open</span>
                          <span>Desbloquear</span>
                        </button>
                      </div>
                    )
                  ) : matchingCombo ? (
                    <div className="flex items-center gap-2 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setEditingAppointment(matchingCombo.primary);
                        }}
                        className="px-3 py-1 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] text-xs font-semibold hover:border-[#D4AF37] hover:text-[#D4AF37] transition-colors inline-flex items-center gap-1 shadow-xs cursor-pointer"
                        title="Editar agendamento"
                      >
                        <span className="material-symbols-outlined text-[14px] text-[#D4AF37]">edit</span>
                        <span>Editar</span>
                      </button>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleSendReminderWhatsApp(matchingCombo);
                        }}
                        className="px-3 py-1 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] text-xs font-semibold hover:border-[#D4AF37] hover:text-[#D4AF37] transition-colors inline-flex items-center gap-1 shadow-xs cursor-pointer"
                        title="Enviar lembrete pelo WhatsApp"
                      >
                        <span className="material-symbols-outlined text-[14px] text-[#D4AF37]">chat</span>
                        <span>Lembrete</span>
                      </button>

                      {onDeleteAppointment && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            void handleDeleteCombo(matchingCombo);
                          }}
                          className="px-2.5 py-1 rounded-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition-colors inline-flex items-center gap-1 shadow-xs cursor-pointer"
                          title={matchingCombo.isCombo ? 'Excluir combo' : 'Excluir agendamento'}
                        >
                          <span className="material-symbols-outlined text-[14px]">delete</span>
                          <span>Excluir</span>
                        </button>
                      )}

                      {matchingCombo.status !== 'concluido' && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            void handleFinalizeCombo(matchingCombo);
                          }}
                          className="px-3 py-1 rounded-full bg-[#D4AF37] text-[#3C2F00] text-xs font-bold hover:bg-[#E5C158] transition-colors shadow-xs cursor-pointer"
                        >
                          Concluir
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
            </>
          )}
        </div>

        {/* Dossier Right Panel (4 cols) */}
        <div className="xl:col-span-4 bg-[#FFFFFF] rounded-2xl p-5 border border-[#E8D9B5] shadow-xs">
          <div className="flex items-center gap-2 pb-3 border-b border-[#E8D9B5] mb-4">
            <span className="material-symbols-outlined text-[#D4AF37]">receipt_long</span>
            <h3 className="font-syne text-base text-[#49382E] font-bold">
              Ficha Técnica do Atendimento
            </h3>
          </div>

          {selectedBlock ? (
            <div className="space-y-4 font-jakarta text-xs">
              <div className={`p-3.5 rounded-xl border space-y-1 ${isUnclassifiedCalendarBlock(selectedBlock) ? 'bg-amber-50 border-amber-200' : 'bg-red-50 border-red-200'}`}>
                <span className={`text-[10px] uppercase tracking-wider font-bold ${isUnclassifiedCalendarBlock(selectedBlock) ? 'text-amber-800' : 'text-red-600'}`}>
                  {formatCalendarBlockBadge(selectedBlock)}
                </span>
                <div className={`font-syne text-base font-bold ${isUnclassifiedCalendarBlock(selectedBlock) ? 'text-amber-950' : 'text-red-900'}`}>
                  {selectedBlock.clientName || 'Bloqueio de Agenda'}
                </div>
                <div className={isUnclassifiedCalendarBlock(selectedBlock) ? 'text-amber-900' : 'text-red-700'}>
                  Data: <strong>{selectedBlock.date}</strong> • Horário: <strong>{selectedBlock.time || 'Dia inteiro'}</strong>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] text-[#786C63]">
                <strong className="text-[#49382E] block mb-0.5">Detalhes:</strong>
                {formatCalendarBlockExplanation(selectedBlock)}
              </div>

              <div className="pt-3 border-t border-[#E8D9B5] flex flex-col gap-2">
                {canEditBlockInPanel(selectedBlock) && (
                  <button
                    type="button"
                    onClick={() => setEditingBlock(selectedBlock)}
                    className="w-full py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                    <span>Editar Horário / Motivo do Bloqueio</span>
                  </button>
                )}
                {isGoogleCalendarImportedBlock(selectedBlock) && (
                  <p className="text-[11px] text-[#786C63] text-center px-2">
                    Este bloqueio foi importado do Google Agenda. Você pode removê-lo abaixo ou editá-lo diretamente no Google Agenda.
                  </p>
                )}
                {onDeleteAppointment && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteAppointment(selectedBlock)}
                    className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[16px]">lock_open</span>
                    <span>Desbloquear Data / Horário</span>
                  </button>
                )}
              </div>
            </div>
          ) : selectedComboGroup && selectedAppointment ? (
            <div className="space-y-4 font-jakarta text-xs">
              <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-[#D4AF37] uppercase tracking-wider font-bold">
                    Cliente
                  </span>
                  {selectedComboGroup.isCombo && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 text-[#6B5000] text-[10px] font-bold">
                      Combo • {selectedComboGroup.procedureCount} procedimentos
                    </span>
                  )}
                </div>
                <div className="font-syne text-base text-[#49382E] font-bold">
                  {selectedComboGroup.clientName}
                </div>
                <div className="text-[#786C63]">
                  WhatsApp: {selectedComboGroup.clientPhone}
                </div>
                {selectedAppointment.clientInstagram && (
                  <div className="text-[#D4AF37] font-semibold">
                    Instagram: {selectedAppointment.clientInstagram}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex justify-between gap-3 text-[#786C63]">
                  <span className="shrink-0">{selectedComboGroup.isCombo ? 'Procedimentos:' : 'Procedimento:'}</span>
                  <span className="text-[#49382E] font-semibold text-right">{selectedComboGroup.combinedServiceTitle}</span>
                </div>
                <div className="flex justify-between gap-3 text-[#786C63]">
                  <span>Data &amp; Hora:</span>
                  <span className="text-[#49382E] font-semibold">
                    {selectedComboGroup.date} • {selectedComboGroup.timeRangeLabel}
                  </span>
                </div>
                {selectedComboGroup.totalDurationFormatted && (
                  <div className="flex justify-between gap-3 text-[#786C63]">
                    <span>Duração Total:</span>
                    <span className="text-[#49382E] font-bold">
                      {selectedComboGroup.totalDurationFormatted}
                    </span>
                  </div>
                )}
                {!hideFinancialAmounts && (() => {
                  const singleFinancial = !selectedComboGroup.isCombo
                    ? resolveAppointmentFinancialSummary(selectedAppointment, services, addons)
                    : null;
                  const totalFormatted = selectedComboGroup.isCombo
                    ? selectedComboGroup.totalPriceFormatted
                    : singleFinancial?.totalFormatted;
                  const hasDiscount = selectedComboGroup.isCombo
                    ? selectedComboGroup.hasDiscount
                    : Boolean(singleFinancial?.hasDiscount);
                  const originalFormatted = selectedComboGroup.isCombo
                    ? selectedComboGroup.originalPriceFormatted
                    : singleFinancial?.originalFormatted;
                  const discountFormatted = selectedComboGroup.isCombo
                    ? selectedComboGroup.discountFormatted
                    : singleFinancial?.discountFormatted;
                  const remainingFormatted = selectedComboGroup.isCombo
                    ? selectedComboGroup.remainingFormatted
                    : singleFinancial?.remainingFormatted;
                  const remainingAmount = selectedComboGroup.isCombo
                    ? selectedComboGroup.remainingAmount
                    : singleFinancial?.remainingAmount;
                  return (
                    <>
                      <div className="flex justify-between text-[#786C63]">
                        <span>Valor Total do Procedimento:</span>
                        <span className="text-[#49382E] font-bold">
                          {totalFormatted || '—'}
                        </span>
                      </div>
                      {hasDiscount && originalFormatted && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Valor Tabela / Desconto Pacote:</span>
                          <span className="font-semibold">
                            <span className="line-through text-[#786C63] mr-1">{originalFormatted}</span>
                            {discountFormatted ? `(-${discountFormatted})` : '(Pacote)'}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-[#786C63]">
                        <span>
                          {selectedComboGroup.paymentMode === 'pre_pagamento_100'
                            ? 'Pré-pagamento Pix (100%):'
                            : 'Sinal Pix (40%):'}
                        </span>
                        <span className="text-[#D4AF37] font-bold">
                          R$ {formatBRL(selectedComboGroup.totalDepositAmount)} ({selectedComboGroup.depositStatus})
                        </span>
                      </div>
                      {remainingFormatted && remainingAmount !== null && remainingAmount !== undefined && remainingAmount > 0 && (
                        <div className="flex justify-between text-[#786C63]">
                          <span>Saldo Restante:</span>
                          <span className="text-[#49382E] font-semibold">
                            {remainingFormatted}
                          </span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {selectedComboGroup.isCombo && (
                <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-2">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-[#9A7410] block">
                    Itens do Combo ({selectedComboGroup.procedures.length})
                  </span>
                  <div className="space-y-1.5">
                    {selectedComboGroup.procedures.map(proc => (
                      <div
                        key={proc.appointment.id}
                        className="flex items-center justify-between gap-2 text-[11px] bg-white rounded-lg border border-[#E8D9B5]/80 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[#49382E] block truncate">{proc.title}</span>
                          <span className="text-[#786C63]">
                            {proc.startTime}{proc.endTime ? `–${proc.endTime}` : ''}
                            {proc.durationFormatted ? ` • ${proc.durationFormatted}` : ''}
                            {!hideFinancialAmounts && proc.totalPriceFormatted ? ` • ${proc.totalPriceFormatted}` : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingAppointment(proc.appointment)}
                          className="shrink-0 rounded-full border border-[#E8D9B5] px-2 py-0.5 text-[10px] font-bold text-[#49382E] hover:border-[#D4AF37] cursor-pointer"
                        >
                          Editar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedAppointment.nailCondition && (
                <div className="p-3 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] text-[#786C63]">
                  <strong className="text-[#49382E] block mb-0.5">Condição da Lâmina:</strong>
                  {selectedAppointment.nailCondition}
                </div>
              )}

              {selectedComboGroup.syntheticAppointment.notes && (
                <div className="p-3 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] text-[#786C63]">
                  <strong className="text-[#49382E] block mb-0.5">Observações:</strong>
                  {selectedComboGroup.syntheticAppointment.notes}
                </div>
              )}

              {selectedAppointment.recurrence && (
                <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#49382E] flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[#D4AF37] text-[16px]">update</span>
                      Série Recorrente
                    </span>
                    <span className="text-[10px] bg-[#E8D9B5]/40 text-[#49382E] font-bold px-2 py-0.5 rounded-full">
                      Sessão {selectedAppointment.recurrence.currentSession || 1} de {selectedAppointment.recurrence.totalSessions || 2}
                    </span>
                  </div>
                  <div className="text-[#786C63] text-[11px] space-y-0.5">
                    <div>Frequência: <strong className="text-[#49382E]">{selectedAppointment.recurrence.frequencyLabel || 'Recorrente'}</strong></div>
                    {selectedAppointment.recurrence.seriesId && (
                      <div>Série: <code className="text-[#49382E] text-[10px]">{selectedAppointment.recurrence.seriesId}</code></div>
                    )}
                  </div>
                  {Array.isArray(selectedAppointment.recurrence.upcomingDates) && selectedAppointment.recurrence.upcomingDates.length > 0 && (
                    <div className="pt-1 border-t border-[#E8D9B5]/50">
                      <span className="text-[10px] font-semibold text-[#786C63] uppercase block mb-1">Próximas Sessões:</span>
                      <div className="flex flex-wrap gap-1">
                        {selectedAppointment.recurrence.upcomingDates.map((upDate, uIdx) => (
                          <span key={upDate} className="bg-white border border-[#E8D9B5] text-[#49382E] text-[10px] px-2 py-0.5 rounded-md font-medium">
                            Sessão {uIdx + 2}: {upDate}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* WhatsApp Business Confirmation Status Badge */}
              <div className="p-3 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined text-[#25D366] text-[18px]">
                    {selectedComboGroup.syntheticAppointment.whatsappStatus === 'enviado' ? 'verified' : 'chat'}
                  </span>
                  <div className="truncate">
                    <span className="font-bold text-[#49382E] block text-[11px]">
                      WhatsApp Business API
                    </span>
                    <span className="text-[10px] text-[#786C63]">
                      {selectedComboGroup.syntheticAppointment.whatsappStatus === 'enviado'
                        ? `Enviado às ${selectedComboGroup.syntheticAppointment.whatsappSentAt || ''}`
                        : selectedComboGroup.syntheticAppointment.whatsappStatus === 'simulado'
                        ? 'Simulado com Sucesso'
                        : selectedComboGroup.syntheticAppointment.whatsappStatus === 'falha'
                        ? 'Falha no envio anterior'
                        : 'Confirmação pendente'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isDispatchingWa}
                  onClick={() => handleDispatchConfirmationWhatsApp(selectedComboGroup)}
                  className="px-2.5 py-1 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] text-[10px] font-bold transition-all shadow-xs shrink-0 cursor-pointer flex items-center gap-1 disabled:opacity-50"
                  title="Enviar mensagem oficial de confirmação com data, horário e endereço via WhatsApp"
                >
                  <span className="material-symbols-outlined text-[13px]">
                    {isDispatchingWa ? 'sync' : 'send'}
                  </span>
                  <span>{isDispatchingWa ? 'Enviando...' : 'Disparar Confirmação'}</span>
                </button>
              </div>

              <div className="pt-3 border-t border-[#E8D9B5] flex flex-col gap-2">
                {selectedComboGroup.status !== 'concluido' && (
                  <button
                    type="button"
                    onClick={() => void handleFinalizeCombo(selectedComboGroup)}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[16px]">check_circle</span>
                    <span>{selectedComboGroup.isCombo ? 'Concluir Combo' : 'Concluir Atendimento'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingAppointment(selectedAppointment)}
                  className="w-full py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">edit</span>
                  <span>{selectedComboGroup.isCombo ? 'Editar Procedimento Principal' : 'Editar Agendamento'}</span>
                </button>
                {onDeleteAppointment && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteCombo(selectedComboGroup)}
                    className="w-full py-2.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-red-200"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                    <span>{selectedComboGroup.isCombo ? 'Excluir Combo Completo' : 'Excluir Agendamento'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSendReminderWhatsApp(selectedComboGroup)}
                  className="w-full py-2.5 rounded-xl bg-[#FFFFFF] hover:bg-[#FDFBF9] text-[#49382E] hover:text-[#D4AF37] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-[#E8D9B5] shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">chat</span>
                  <span>Abrir Conversa Manual (wa.me)</span>
                </button>

                {!isRestrictedMode && (
                  <button
                    type="button"
                    onClick={() => onSelectClientForDossier(selectedComboGroup.clientName)}
                    className="w-full py-2.5 rounded-xl bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] transition-all text-center cursor-pointer border border-[#E8D9B5] font-semibold"
                  >
                    Ver Perfil Completo na Gestão de Clientes
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-[#786C63] space-y-2">
              <span className="material-symbols-outlined text-[36px] text-[#A39A90] block">
                touch_app
              </span>
              <p className="font-semibold text-[#49382E]">Nenhum agendamento selecionado.</p>
              <p className="text-[11px] text-[#786C63]">
                Selecione um horário com agendamento na grade ao lado para inspecionar os detalhes do procedimento.
              </p>
            </div>
          )}
        </div>
      </div>

      {editingAppointment && (
        <EditAppointmentModal
          key={editingAppointment.id}
          isOpen={true}
          appointment={editingAppointment}
          onClose={() => setEditingAppointment(null)}
          onSave={handleSaveEditedAppointment}
          services={services}
          addons={addons}
          professionals={professionals}
          lockedProfessionalId={restrictedToProfessionalId}
        />
      )}

      <EditBlockModal
        isOpen={Boolean(editingBlock)}
        block={editingBlock}
        onClose={() => setEditingBlock(null)}
        onSaveBlock={handleSaveEditedBlock}
      />
    </div>
  );
};
