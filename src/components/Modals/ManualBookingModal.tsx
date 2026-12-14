import React, { useEffect, useRef, useState } from 'react';
import { Appointment, Service, FinishingAddon, BlacklistEntry, PaymentConfig, RecurrenceConfig, ClientProfile, DayScheduleConfig, DateScheduleOverride, ProfessionalProfile } from '../../types';
import {
  OWNER_PROFESSIONAL_ID,
  getDefaultProfessionals,
  resolveProfessionalName
} from '../../services/professionalService';
import { sendAppointmentWhatsAppConfirmation } from '../../services/whatsappService';
import {
  calculateDeposit40,
  calculateFullPrepayment,
  formatBRL,
  OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE,
  hasFullNameWithSurname,
  FULL_NAME_REQUIRED_ERROR
} from '../../services/notificationTemplates';
import { parseCurrencyNumber } from '../../services/appointmentPriceService';
import { fetchPublicAvailability, submitManualBooking } from '../../services/emailNotificationService';
import { getStoredAdminSessionToken } from '../../services/adminSessionStorage';
import {
  AdminClientOverlapConflict,
  calculateRecurrenceDates,
  findRealClientOverlaps,
  mergeAvailabilityWithAdminAppointments,
  validateRecurringOccurrences
} from '../../services/recurrenceService';
import {
  calculateProcedureDuration,
  calculateEndTime,
  OFFICIAL_DURATION_MISSING_ERROR
} from '../../services/durationService';
import {
  countAdditionalServiceOccurrences,
  decrementAdditionalServiceId,
  getEligibleFinishingAddons,
  incrementAdditionalServiceId,
  matchesAddonSearch,
  normalizeAdditionalServiceIds,
  sortByTitlePtBr
} from '../../services/addonService';
import {
  buildCleanManualBookingState,
  getTodaySaoPauloIso
} from '../../services/manualBookingFormService';

interface ManualBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveAppointment: (apt: Appointment) => void;
  services?: Service[];
  addons?: FinishingAddon[];
  blacklist?: BlacklistEntry[];
  adminSessionToken?: string;
  paymentConfig?: PaymentConfig;
  clients?: ClientProfile[];
  appointments?: Appointment[];
  blockedDates?: string[];
  daySchedules?: DayScheduleConfig[];
  dateOverrides?: DateScheduleOverride[];
  initialDate?: string;
  initialTime?: string;
  isEncaixeMode?: boolean;
  professionals?: ProfessionalProfile[];
  initialProfessionalId?: string;
  lockedProfessionalId?: string;
}

export const ManualBookingModal: React.FC<ManualBookingModalProps> = ({
  isOpen,
  onClose,
  onSaveAppointment,
  services = [],
  addons = [],
  blacklist = [],
  adminSessionToken,
  paymentConfig = { pixKey: '', pixBeneficiary: '', depositAmount: 40 },
  clients = [],
  appointments = [],
  blockedDates = [],
  daySchedules = [],
  dateOverrides = [],
  initialDate,
  initialTime,
  isEncaixeMode = false,
  professionals,
  initialProfessionalId,
  lockedProfessionalId
}) => {
  const effectiveProfessionals = professionals && professionals.length > 0 ? professionals : getDefaultProfessionals();
  const initialForm = buildCleanManualBookingState({ initialDate, initialTime });
  const [selectedProfessionalId, setSelectedProfessionalId] = useState<string>(lockedProfessionalId || initialProfessionalId || OWNER_PROFESSIONAL_ID);
  const [clientName, setClientName] = useState(initialForm.clientName);
  const [clientPhone, setClientPhone] = useState(initialForm.clientPhone);
  const [clientEmail, setClientEmail] = useState(initialForm.clientEmail);
  const [clientBirthDate, setClientBirthDate] = useState(initialForm.clientBirthDate);
  const [paymentMethod, setPaymentMethod] = useState<'debito' | 'credito' | 'pix' | 'permuta' | 'pacote_mensal' | 'outro'>(initialForm.paymentMethod);
  const [selectedServiceId, setSelectedServiceId] = useState(initialForm.selectedServiceId);
  const [additionalServiceIds, setAdditionalServiceIds] = useState<string[]>(initialForm.additionalServiceIds);
  const [showAdditionalServices, setShowAdditionalServices] = useState(initialForm.showAdditionalServices);
  const [additionalSearchQuery, setAdditionalSearchQuery] = useState('');
  const [customRequest, setCustomRequest] = useState(initialForm.customRequest);
  const [appointmentLocation, setAppointmentLocation] = useState<'salon' | 'home'>(initialForm.appointmentLocation);
  const [homeAddress, setHomeAddress] = useState(initialForm.homeAddress);
  const [date, setDate] = useState(initialForm.date);
  const [time, setTime] = useState(initialForm.time);
  const [paymentMode, setPaymentMode] = useState<'sinal_40' | 'pre_pagamento_100'>(initialForm.paymentMode);
  const [depositStatus, setDepositStatus] = useState<'liquidado' | 'pendente'>(initialForm.depositStatus);
  const [isRecurring, setIsRecurring] = useState(initialForm.isRecurring);
  const [recurrenceInterval, setRecurrenceInterval] = useState<'weekly' | 'biweekly' | 'monthly'>(initialForm.recurrenceInterval);
  const [totalSessions, setTotalSessions] = useState(initialForm.totalSessions);
  const [notes, setNotes] = useState(initialForm.notes);
  const [discountInput, setDiscountInput] = useState('');
  const [customTotalInput, setCustomTotalInput] = useState('');
  const [sendWhatsAppAuto, setSendWhatsAppAuto] = useState<boolean>(initialForm.sendWhatsAppAuto);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingOverlapConflicts, setPendingOverlapConflicts] = useState<AdminClientOverlapConflict[] | null>(null);
  const [persistedAppointmentId, setPersistedAppointmentId] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isNameFocused, setIsNameFocused] = useState(false);
  const overlapAlertRef = useRef<HTMLDivElement | null>(null);

  const resetFormState = (targetDate?: string, targetTime?: string, targetProfId: string = lockedProfessionalId || initialProfessionalId || OWNER_PROFESSIONAL_ID) => {
    const clean = buildCleanManualBookingState({ initialDate: targetDate, initialTime: targetTime });
    setSelectedProfessionalId(lockedProfessionalId || targetProfId);
    setClientName(clean.clientName);
    setClientPhone(clean.clientPhone);
    setClientEmail(clean.clientEmail);
    setClientBirthDate(clean.clientBirthDate);
    setPaymentMethod(clean.paymentMethod);
    setSelectedServiceId(clean.selectedServiceId);
    setAdditionalServiceIds(clean.additionalServiceIds);
    setShowAdditionalServices(clean.showAdditionalServices);
    setAdditionalSearchQuery('');
    setCustomRequest(clean.customRequest);
    setAppointmentLocation(clean.appointmentLocation);
    setHomeAddress(clean.homeAddress);
    setDate(clean.date);
    setTime(clean.time);
    setPaymentMode(clean.paymentMode);
    setDepositStatus(clean.depositStatus);
    setIsRecurring(clean.isRecurring);
    setRecurrenceInterval(clean.recurrenceInterval);
    setTotalSessions(clean.totalSessions);
    setNotes(clean.notes);
    setDiscountInput('');
    setCustomTotalInput('');
    setSendWhatsAppAuto(clean.sendWhatsAppAuto);
    setPersistedAppointmentId(null);
    setPendingOverlapConflicts(null);
    setSubmitError(null);
    setShowSuggestions(false);
    setIsNameFocused(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    resetFormState(initialDate, initialTime, lockedProfessionalId || initialProfessionalId);
  }, [isOpen, initialDate, initialTime, initialProfessionalId, lockedProfessionalId]);

  useEffect(() => {
    setPendingOverlapConflicts(null);
  }, [date, time, selectedServiceId, additionalServiceIds, isRecurring, recurrenceInterval, totalSessions, selectedProfessionalId]);

  useEffect(() => {
    if (pendingOverlapConflicts && pendingOverlapConflicts.length > 0) {
      overlapAlertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [pendingOverlapConflicts]);

  const trimmedInput = clientName.trim();
  const searchDigits = trimmedInput.replace(/\D/g, '');
  const searchLower = trimmedInput.toLowerCase();
  const matchingClients = searchLower.length >= 1
    ? (clients || []).filter(c => {
        const nameMatch = c.name.toLowerCase().includes(searchLower);
        const phoneMatch = searchDigits.length >= 2 && c.phone.replace(/\D/g, '').includes(searchDigits);
        return nameMatch || phoneMatch;
      })
    : [];

  const handleSelectClient = (c: ClientProfile) => {
    setClientName(c.name);
    setClientPhone(c.phone);
    if (c.email) setClientEmail(c.email);
    if (c.birthDate) setClientBirthDate(c.birthDate);
    setShowSuggestions(false);
  };

  if (!isOpen) return null;

  const handleClose = () => {
    if (isSubmitting) return;
    resetFormState(initialDate, initialTime, initialProfessionalId);
    onClose();
  };

  const todayIso = getTodaySaoPauloIso();

  // Check if client phone is in blacklist
  const normalized = clientPhone.replace(/\D/g, '');
  const matchedBlacklist = blacklist.find(b => {
    if (!b.active) return false;
    const bDigits = b.phone.replace(/\D/g, '');
    return bDigits.length >= 8 && (normalized.includes(bDigits) || bDigits.includes(normalized));
  });

  const isInadimplente = Boolean(matchedBlacklist);
  const effectivePaymentMode = isInadimplente ? 'pre_pagamento_100' : paymentMode;

  const selectedService = selectedServiceId
    ? services.find(s => s.id === selectedServiceId) || null
    : null;
  const eligibleFinishingAddons = selectedService ? getEligibleFinishingAddons(selectedService, addons) : [];
  const sortedActiveCatalogServices = sortByTitlePtBr(services.filter(service => service.active !== false));
  const catalogServiceById = new Map(services.map(service => [service.id.toLowerCase(), service]));
  const normalizedAdditionalIds = selectedService
    ? normalizeAdditionalServiceIds(additionalServiceIds, selectedService.id, addons, {
        allowRepeatedCatalogServices: true
      })
    : [];
  const selectedFinishingAddons = eligibleFinishingAddons.filter(addon => normalizedAdditionalIds.includes(addon.id));
  const additionalCatalogServices = selectedService
    ? normalizedAdditionalIds
        .map(id => catalogServiceById.get(id.toLowerCase()))
        .filter((service): service is Service => Boolean(service))
    : [];
  const additionalServices = [
    ...selectedFinishingAddons.map(addon => ({ id: addon.id, title: addon.title, price: addon.price, priceFormatted: addon.priceFormatted })),
    ...additionalCatalogServices.map(service => ({ id: service.id, title: service.title, price: service.price, priceFormatted: service.priceFormatted }))
  ];
  const canonicalAdditionalServiceIds = additionalServices.map(item => item.id);
  // Official duration sums main procedure + all selected catalog procedures (including repeats) + 30 min per finishing add-on.
  const procedureDuration = selectedService
    ? calculateProcedureDuration(selectedService, additionalCatalogServices, selectedFinishingAddons)
    : null;
  const catalogTotalPrice = Math.round(((selectedService?.price || 0) + additionalServices.reduce((sum, service) => sum + service.price, 0)) * 100) / 100;
  const parsedCustomTotal = customTotalInput.trim() ? parseCurrencyNumber(customTotalInput) : null;
  const parsedDiscount = discountInput.trim() ? parseCurrencyNumber(discountInput) : null;
  const effectiveTotalPrice = selectedService
    ? parsedCustomTotal !== null && parsedCustomTotal > 0
      ? Math.round(parsedCustomTotal * 100) / 100
      : parsedDiscount !== null && parsedDiscount > 0 && parsedDiscount < catalogTotalPrice
      ? Math.max(0.01, Math.round((catalogTotalPrice - parsedDiscount) * 100) / 100)
      : catalogTotalPrice
    : 0;
  const appliedDiscountAmount = selectedService && catalogTotalPrice > effectiveTotalPrice
    ? Math.round((catalogTotalPrice - effectiveTotalPrice) * 100) / 100
    : 0;
  const hasPackageAdjustment = Boolean(
    selectedService &&
    (appliedDiscountAmount > 0.009 || (parsedCustomTotal !== null && Math.abs(parsedCustomTotal - catalogTotalPrice) > 0.009))
  );
  const totalPrice = effectiveTotalPrice;
  const standardDeposit = selectedService ? calculateDeposit40(totalPrice, paymentConfig.depositAmount) : 0;
  const fullPrepayment = selectedService ? calculateFullPrepayment(totalPrice) : 0;

  const recurrenceValidation = !isRecurring || !selectedService || !time.trim()
    ? null
    : validateRecurringOccurrences({
        baseDate: date.trim(),
        time: time.trim(),
        durationMinutes: procedureDuration?.totalMinutes || 45,
        frequencyOrType: recurrenceInterval,
        totalSessions,
        daySchedules,
        dateOverrides,
        blockedDates,
        appointments,
        ignoreScheduleAndBlocks: true,
        options: {
          clientName: clientName.trim(),
          serviceTitle: selectedService.title
        }
      });

  const formatDateBR = (isoDate: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
    return match ? `${match[3]}/${match[2]}/${match[1]}` : isoDate;
  };

  const submitBooking = async (allowClientOverlap: boolean) => {
    // GitHub Pages uses the official Google Apps Script backend. Do not block
    // manual bookings by hostname; submitManualBooking must confirm persisted=true.
    setSubmitError(null);

    const trimmedName = clientName.trim();
    if (!hasFullNameWithSurname(trimmedName)) {
      setSubmitError(FULL_NAME_REQUIRED_ERROR);
      return;
    }

    if (customTotalInput.trim() && (parsedCustomTotal === null || parsedCustomTotal <= 0)) {
      setSubmitError('Informe um valor final de pacote válido maior que zero.');
      return;
    }
    if (discountInput.trim() && !customTotalInput.trim() && (parsedDiscount === null || parsedDiscount < 0 || parsedDiscount >= catalogTotalPrice)) {
      setSubmitError('O desconto deve ser menor que o valor total de tabela dos procedimentos.');
      return;
    }

    const trimmedPhone = clientPhone.trim();
    const phoneDigits = trimmedPhone.replace(/\D/g, '');
    if (!trimmedPhone || phoneDigits.length < 8) {
      setSubmitError('Por favor, informe o WhatsApp da cliente com DDD.');
      return;
    }

    if (!clientBirthDate.trim()) {
      setSubmitError('A data de nascimento da cliente é obrigatória.');
      return;
    }

    if (!selectedService) {
      setSubmitError('Por favor, selecione o procedimento do atendimento.');
      return;
    }

    if (!date.trim()) {
      setSubmitError('Por favor, informe a data do atendimento.');
      return;
    }
    if (date.trim() < todayIso) {
      setSubmitError('Não é possível agendar em uma data passada. Selecione hoje ou uma data futura.');
      return;
    }
    if (!time.trim()) {
      setSubmitError('Por favor, informe o horário do atendimento.');
      return;
    }
    if (appointmentLocation === 'home' && homeAddress.trim().length < 8) {
      setSubmitError('Informe o endereço completo para atendimento em domicílio.');
      return;
    }

    if (!procedureDuration || !procedureDuration.isValid || !procedureDuration.totalMinutes) {
      setSubmitError(procedureDuration?.error || OFFICIAL_DURATION_MISSING_ERROR);
      return;
    }

    const finalServiceTitle = [selectedService.title, ...additionalServices.map(service => service.title)].join(' + ');
    const recurrenceUpcomingDates = isRecurring
      ? calculateRecurrenceDates(date.trim(), recurrenceInterval, totalSessions, {
          clientName: trimmedName,
          serviceTitle: finalServiceTitle
        })
      : undefined;

    // A administradora pode agendar livremente fora do expediente, em pausas, dias fechados ou bloqueios.
    // Só exibimos um aviso rápido (com confirmação em 1 clique) se houver sobreposição com outra cliente real.
    if (!allowClientOverlap) {
      let mergedAppointments = appointments;
      try {
        const freshAvailability = await fetchPublicAvailability();
        if (freshAvailability.success && Array.isArray(freshAvailability.appointments)) {
          mergedAppointments = mergeAvailabilityWithAdminAppointments(
            appointments,
            freshAvailability.appointments
          );
        }
      } catch (error) {
        console.warn('[ManualBooking] Não foi possível atualizar a disponibilidade; usando dados já carregados.', error);
      }

      const targetDates = isRecurring && recurrenceUpcomingDates
        ? [date.trim(), ...recurrenceUpcomingDates]
        : [date.trim()];

      const clientOverlaps = findRealClientOverlaps({
        dates: targetDates,
        time: time.trim(),
        durationMinutes: procedureDuration.totalMinutes,
        appointments: mergedAppointments,
        professionalId: selectedProfessionalId
      });

      if (clientOverlaps.length > 0) {
        setPendingOverlapConflicts(clientOverlaps);
        return;
      }
    }

    setPendingOverlapConflicts(null);
    setIsSubmitting(true);

    // Reuse appointmentId across retries to prevent duplicate Google Sheets records
    const appointmentId = persistedAppointmentId || `apt-${Date.now()}`;
    if (!persistedAppointmentId) {
      setPersistedAppointmentId(appointmentId);
    }

    const seriesId = `series-${Date.now()}`;
    const freqDays = recurrenceInterval === 'weekly' ? 7 : recurrenceInterval === 'biweekly' ? 14 : 30;
    const freqLabel = recurrenceInterval === 'weekly'
      ? 'Semanal (a cada semana)'
      : recurrenceInterval === 'biweekly'
      ? 'Semanal (a cada 2 semanas / quinzenal)'
      : 'Mensal (mesmo dia do mês)';

    const recurrenceConfig: RecurrenceConfig | undefined = isRecurring
      ? {
          frequencyDays: freqDays,
          frequencyLabel: freqLabel,
          recurrenceType: recurrenceInterval,
          totalSessions,
          seriesId,
          currentSession: 1,
          upcomingDates: recurrenceUpcomingDates
        }
      : undefined;

    const depositAmount = effectivePaymentMode === 'pre_pagamento_100' ? fullPrepayment : standardDeposit;

    const newApt: Appointment = {
      id: appointmentId,
      clientName: trimmedName,
      clientPhone: trimmedPhone,
      clientEmail: clientEmail.trim() || undefined,
      clientBirthDate,
      paymentMethod,
      serviceId: selectedService.id,
      additionalServiceIds: canonicalAdditionalServiceIds,
      customRequest: customRequest.trim() || undefined,
      appointmentLocation,
      homeAddress: appointmentLocation === 'home' ? homeAddress.trim() : undefined,
      serviceTitle: finalServiceTitle,
      servicePrice: `R$ ${formatBRL(totalPrice)}`,
      totalPrice,
      originalPrice: hasPackageAdjustment ? catalogTotalPrice : undefined,
      discountAmount: appliedDiscountAmount > 0 ? appliedDiscountAmount : undefined,
      customTotalPrice: hasPackageAdjustment ? totalPrice : undefined,
      serviceDuration: procedureDuration.formatted,
      professionalId: selectedProfessionalId,
      professionalName: resolveProfessionalName(selectedProfessionalId, effectiveProfessionals),
      date: date.trim(),
      time: time.trim(),
      status: depositStatus === 'liquidado' ? 'confirmado' : 'pendente_pix',
      depositAmount,
      depositStatus,
      paymentMode: effectivePaymentMode,
      requiresFullPrepayment: isInadimplente,
      isBlacklisted: isInadimplente,
      recurrence: recurrenceConfig,
      notes: isRecurring
        ? `[Série Recorrente: ${seriesId} - Sessão 1/${totalSessions}] ${notes.trim()}`.trim()
        : (notes.trim() || undefined),
      clientInitials: trimmedName
        .split(' ')
        .map(n => n[0])
        .slice(0, 2)
        .join('')
        .toUpperCase()
    };

    try {
      const token = getStoredAdminSessionToken(adminSessionToken);

      const dispatchResult = await submitManualBooking(newApt, token, {
        adminOverride: true,
        allowClientOverlap
      });

      if (!dispatchResult.success || dispatchResult.persisted !== true) {
        setIsSubmitting(false);
        if (dispatchResult.clientOverlap || dispatchResult.code === 'CLIENT_OVERLAP') {
          setPendingOverlapConflicts([
            {
              session: 1,
              date: date.trim(),
              clientName: dispatchResult.conflictingClientName || '',
              time: dispatchResult.conflictingTime || time.trim(),
              endTime: '',
              serviceTitle: dispatchResult.conflictingService || '',
              appointmentId: ''
            }
          ]);
          return;
        }
        setSubmitError(
          dispatchResult.message ||
            'Falha ao persistir agendamento no Google Sheets. O servidor não confirmou a gravação.'
        );
        return;
      }

      // Persistir sessões futuras na planilha oficial para garantir bloqueio em cascata
      if (isRecurring && recurrenceUpcomingDates && recurrenceUpcomingDates.length > 0) {
        for (let i = 0; i < recurrenceUpcomingDates.length; i++) {
          const subDate = recurrenceUpcomingDates[i];
          const sessionNum = i + 2;
          const subId = `${appointmentId}-rec-${sessionNum}`;
          const subApt: Appointment = {
            ...newApt,
            id: subId,
            date: subDate,
            time: newApt.time,
            notes: `[Série Recorrente: ${seriesId} - Sessão ${sessionNum}/${totalSessions}] ${notes.trim()}`.trim(),
            recurrence: {
              frequencyDays: freqDays,
              frequencyLabel: freqLabel,
              recurrenceType: recurrenceInterval,
              totalSessions,
              seriesId,
              currentSession: sessionNum
            }
          };
          try {
            await submitManualBooking(subApt, token, {
              adminOverride: true,
              allowClientOverlap
            });
          } catch (e) {
            console.warn('Falha ao persistir sessão futura:', e);
          }
        }
      }

      // Disparar WhatsApp se habilitado
      if (sendWhatsAppAuto && trimmedPhone) {
        try {
          const waRes = await sendAppointmentWhatsAppConfirmation(newApt, OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE);
          newApt.whatsappStatus = waRes.status === 'sent' ? 'enviado' : waRes.status === 'simulated' ? 'simulado' : 'falha';
          newApt.whatsappSentAt = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
          newApt.whatsappLastMessage = waRes.previewText || waRes.message;
          if (waRes.status !== 'sent' && waRes.fallbackUrl && typeof window !== 'undefined') {
            window.open(waRes.fallbackUrl, '_blank');
          }
        } catch {}
      }

      // Limpar TODOS os campos do formulário após sucesso
      resetFormState(initialDate);
      setIsSubmitting(false);

      // Notificar salvamento confirmado pelo servidor e fechar modal
      onSaveAppointment(newApt);
      onClose();
    } catch (err: any) {
      setIsSubmitting(false);
      setSubmitError(
        err?.message ||
          'Falha de comunicação ao conectar ao servidor. Os dados foram mantidos intactos no formulário para nova tentativa.'
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitBooking(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#49382E]/50 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#FFFFFF] p-6 sm:p-8 rounded-3xl max-w-lg w-full border border-[#E8D9B5] shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-[#E8D9B5] mb-5">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[#D4AF37] text-[24px]">
              {isEncaixeMode ? 'flash_on' : 'add_circle'}
            </span>
            <h3 className="font-syne text-lg sm:text-xl text-[#49382E] font-bold">
              {isEncaixeMode ? 'Encaixe / Agendamento Manual' : 'Novo Agendamento Manual'}
            </h3>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="w-8 h-8 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {submitError && (
          <div className="p-3.5 mb-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5 shadow-xs">
            <span className="material-symbols-outlined text-[20px] text-red-600 shrink-0 mt-0.5">error</span>
            <div>
              <strong className="block font-semibold">Falha na Gravação da Reserva</strong>
              <span>{submitError}</span>
            </div>
          </div>
        )}

        {isInadimplente && (
          <div className="p-3 mb-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-red-600">warning</span>
            <span>
              <strong>Alerta de Inadimplência:</strong> Número cadastrado na lista de restrição. Exigido 100% de Pré-pagamento via Pix.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4 font-jakarta text-xs">
          {effectiveProfessionals.length >= 2 && (
            <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]">
              <label className="block text-[#49382E] font-bold mb-1.5 flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">person_pin</span>
                <span>Calendário / Profissional *</span>
              </label>
              {lockedProfessionalId ? (
                <div className="w-full px-3.5 py-2.5 rounded-xl bg-emerald-50/70 text-emerald-950 border border-emerald-200 font-semibold text-sm flex items-center justify-between">
                  <span>{resolveProfessionalName(lockedProfessionalId, effectiveProfessionals)}</span>
                  <span className="text-[10px] uppercase font-bold text-emerald-700">Sua Agenda</span>
                </div>
              ) : (
                <select
                  value={selectedProfessionalId}
                  onChange={e => setSelectedProfessionalId(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] font-semibold text-sm min-h-[42px]"
                >
                  {effectiveProfessionals.map(prof => (
                    <option key={prof.id} value={prof.id}>
                      {prof.name}{prof.isOwner ? ' (Calendário Oficial)' : ''}{!prof.active ? ' [Inativa]' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="relative">
            <label className="block text-[#49382E] font-semibold mb-1">Nome Completo da Cliente *</label>
            <input
              type="text"
              name="manual_booking_client_name"
              autoComplete="off"
              value={clientName}
              onChange={e => {
                setClientName(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => {
                setIsNameFocused(true);
                setShowSuggestions(true);
              }}
              onBlur={() => {
                setTimeout(() => {
                  setShowSuggestions(false);
                  setIsNameFocused(false);
                }, 200);
              }}
              placeholder="Ex: Amanda Rezende (ou digite uma letra como 'K')"
              disabled={isSubmitting}
              className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px] disabled:opacity-60"
            />
            {showSuggestions && isNameFocused && matchingClients.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-xl bg-white border border-[#E8D9B5] shadow-lg divide-y divide-[#E8D9B5]/40">
                {matchingClients.map(c => (
                  <button
                    key={c.id || c.phone}
                    type="button"
                    onMouseDown={() => handleSelectClient(c)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-[#FDFBF9] transition-colors flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <span className="font-semibold text-xs text-[#49382E] block">{c.name}</span>
                      <span className="text-[11px] text-[#786C63]">{c.phone}</span>
                    </div>
                    {c.tier && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F7EFEA] text-[#D4AF37] font-bold border border-[#E8D9B5]/60">
                        {c.tier}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#49382E] font-semibold mb-1">WhatsApp com DDD *</label>
              <input
                type="tel"
                name="manual_booking_client_phone"
                autoComplete="off"
                value={clientPhone}
                onChange={e => setClientPhone(e.target.value)}
                placeholder="(12) 98888-7777"
                disabled={isSubmitting}
                className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[#49382E] font-semibold mb-1">E-mail da Cliente (Opcional)</label>
              <input
                type="email"
                name="manual_booking_client_email"
                autoComplete="off"
                value={clientEmail}
                onChange={e => setClientEmail(e.target.value)}
                placeholder="cliente@exemplo.com"
                disabled={isSubmitting}
                className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px] disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="block text-[#49382E] font-semibold mb-1">Data de nascimento da cliente *</label>
            <input required type="date" name="manual_booking_client_birth" autoComplete="off" value={clientBirthDate} max={todayIso} onChange={e => setClientBirthDate(e.target.value)} disabled={isSubmitting}
              className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] min-h-[44px]" />
          </div>
          <div>
            <label className="block text-[#49382E] font-semibold mb-1">Procedimento *</label>
            <select
              required
              value={selectedServiceId}
              onChange={e => { setSelectedServiceId(e.target.value); setAdditionalServiceIds([]); setShowAdditionalServices(false); }}
              disabled={isSubmitting}
              className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px] disabled:opacity-60"
            >
              <option value="">Selecione um procedimento...</option>
              {services.map(s => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.priceFormatted})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 rounded-xl border border-[#E8D9B5] p-3">
            <div className="flex items-center justify-between gap-3">
              <label className="block text-[#49382E] font-semibold">Serviços adicionais</label>
              <button type="button" onClick={() => { setAdditionalSearchQuery(''); setShowAdditionalServices(true); }} disabled={isSubmitting || !selectedService}
                className="rounded-full border border-[#D4AF37] px-3 py-2 font-bold text-[#49382E] hover:bg-[#F7EFEA] disabled:opacity-50">
                {additionalServiceIds.length ? `Revisar (${additionalServiceIds.length})` : 'Ver opções'}
              </button>
            </div>
            <p className="text-[#786C63]">
              {selectedService
                ? 'Selecione outros procedimentos para realizar no mesmo atendimento. Os preços cadastrados permanecem inalterados.'
                : 'Selecione primeiro o procedimento principal para liberar os serviços adicionais.'}
            </p>
            {additionalServices.length > 0 && (
              <div className="space-y-1">
                {additionalServices.map((service, idx) => (
                  <div key={`${service.id}-${idx}`} className="flex justify-between gap-2">
                    <span>{service.title}</span>
                    <span>{service.priceFormatted}</span>
                  </div>
                ))}
              </div>
            )}
            {showAdditionalServices && selectedService && (() => {
              const filteredFinishingAddons = eligibleFinishingAddons.filter(addon =>
                matchesAddonSearch(addon.title, additionalSearchQuery)
              );
              const filteredCatalogServices = sortedActiveCatalogServices.filter(service =>
                matchesAddonSearch(service.title, additionalSearchQuery)
              );
              return <div className="fixed inset-0 z-[70] bg-[#49382E]/50 backdrop-blur-sm flex items-center justify-center p-4">
              <div role="dialog" aria-modal="true" aria-label="Serviços adicionais" className="w-full max-w-md max-h-[80vh] overflow-y-auto rounded-2xl bg-white border border-[#E8D9B5] p-5 shadow-2xl">
                <div className="sticky top-0 z-10 -mx-5 -mt-5 px-5 pt-5 pb-3 mb-3 bg-white border-b border-[#E8D9B5]/80">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <h4 className="font-bold text-sm text-[#49382E]">Adicionar serviços ao agendamento</h4>
                    <button type="button" onClick={() => { setAdditionalSearchQuery(''); setShowAdditionalServices(false); }} className="rounded-full px-3 py-2 border border-[#E8D9B5] cursor-pointer">Fechar</button>
                  </div>
                  <p className="text-xs text-[#786C63] mb-3">Em ordem alfabética (A–Z). Todos os procedimentos ativos podem ser somados — inclusive repetir o mesmo procedimento (ex.: mãe + filha). Cada acabamento/decoração soma +30 min.</p>
                  <div className="relative">
                    <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-[#9A7410]">
                      search
                    </span>
                    <input
                      type="text"
                      value={additionalSearchQuery}
                      onChange={event => setAdditionalSearchQuery(event.target.value)}
                      placeholder="Pesquisar adicional ou procedimento..."
                      aria-label="Pesquisar adicional ou procedimento"
                      className="w-full rounded-full border border-[#D4AF37] bg-[#FDFBF9] pl-9 pr-9 py-2 text-xs text-[#49382E] placeholder-[#786C63] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/30"
                    />
                    {additionalSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setAdditionalSearchQuery('')}
                        aria-label="Limpar pesquisa de adicionais"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#E8D9B5]/70 hover:bg-[#E8D9B5] text-[#49382E] flex items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">close</span>
                      </button>
                    )}
                  </div>
                </div>
                {filteredFinishingAddons.length > 0 && (
                  <div className="mb-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#9A7410] pb-1 border-b border-[#E8D9B5]">
                      Acabamentos e Decorações (+30 min cada)
                    </div>
                    {filteredFinishingAddons.map(addon => (
                      <label key={addon.id} className="flex items-start gap-2 py-2.5 border-b border-[#E8D9B5] text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={canonicalAdditionalServiceIds.includes(addon.id)}
                          onChange={event =>
                            setAdditionalServiceIds(current =>
                              event.target.checked
                                ? normalizeAdditionalServiceIds([...current, addon.id], selectedService.id, addons, { allowRepeatedCatalogServices: true })
                                : current.filter(id => id !== addon.id)
                            )
                          }
                        />
                        <span className="flex-1">
                          <span className="block font-semibold text-[#49382E]">{addon.title}</span>
                          <span className="block text-[#786C63]">+{addon.durationMinutes || 30} min no atendimento</span>
                        </span>
                        <span className="font-semibold whitespace-nowrap">{addon.priceFormatted}</span>
                      </label>
                    ))}
                  </div>
                )}
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#9A7410] pb-1 border-b border-[#E8D9B5]">
                    Todos os Procedimentos (A–Z)
                  </div>
                  {filteredCatalogServices.map(service => {
                    const qty = countAdditionalServiceOccurrences(normalizedAdditionalIds, service.id);
                    const isSameAsMain = service.id === selectedService.id;
                    return (
                      <div key={service.id} className="flex items-center gap-2 py-2.5 border-b border-[#E8D9B5] text-xs">
                        <div className="flex-1 min-w-0">
                          <span className="block font-semibold text-[#49382E]">
                            {service.title}
                            {isSameAsMain && (
                              <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#FBF2D5] text-[#9A7410] border border-[#E8D9B5]">
                                +1 igual ao principal
                              </span>
                            )}
                          </span>
                          <span className="block text-[#786C63]">
                            {service.duration ? `${service.duration} • ` : ''}{service.priceFormatted}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            aria-label={`Remover ${service.title}`}
                            disabled={qty === 0}
                            onClick={() => setAdditionalServiceIds(current => decrementAdditionalServiceId(current, service.id))}
                            className="w-7 h-7 rounded-full border border-[#E8D9B5] bg-[#FDFBF9] text-[#49382E] font-bold flex items-center justify-center disabled:opacity-35 cursor-pointer"
                          >
                            −
                          </button>
                          <span className="w-5 text-center font-bold text-[#49382E]">{qty}</span>
                          <button
                            type="button"
                            aria-label={`Adicionar ${service.title}`}
                            onClick={() =>
                              setAdditionalServiceIds(current =>
                                normalizeAdditionalServiceIds(
                                  incrementAdditionalServiceId(current, service.id),
                                  selectedService.id,
                                  addons,
                                  { allowRepeatedCatalogServices: true }
                                )
                              )
                            }
                            className="w-7 h-7 rounded-full border border-[#D4AF37] bg-[#FBF2D5] text-[#3C2F00] font-bold flex items-center justify-center cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {filteredFinishingAddons.length === 0 && filteredCatalogServices.length === 0 && (
                    <p className="text-xs text-[#786C63] py-4 text-center">
                      {additionalSearchQuery.trim()
                        ? `Nenhum procedimento encontrado para "${additionalSearchQuery.trim()}".`
                        : 'Não há outros serviços ativos cadastrados.'}
                    </p>
                  )}
                </div>
                <button type="button" onClick={() => { setAdditionalSearchQuery(''); setShowAdditionalServices(false); }} className="mt-4 w-full rounded-full bg-[#D4AF37] px-4 py-3 font-bold text-[#49382E] cursor-pointer">Confirmar seleção</button>
              </div>
            </div>;
            })()}
            <label className="block font-semibold pt-2">Pedido personalizado (preço sujeito à confirmação)
              <textarea value={customRequest} onChange={event => setCustomRequest(event.target.value)} rows={2}
                className="mt-1 w-full rounded-lg border border-[#E8D9B5] bg-[#FDFBF9] p-2" />
            </label>
            <label className="block font-semibold pt-2">Local do atendimento</label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2"><input type="radio" name="manualLocation" checked={appointmentLocation === 'salon'} onChange={() => setAppointmentLocation('salon')} /> Espaço</label>
              <label className="flex items-center gap-2"><input type="radio" name="manualLocation" checked={appointmentLocation === 'home'} onChange={() => setAppointmentLocation('home')} /> Domicílio</label>
            </div>
            {appointmentLocation === 'home' && <label className="block font-semibold">Endereço completo *
              <textarea required value={homeAddress} onChange={event => setHomeAddress(event.target.value)} rows={2}
                className="mt-1 w-full rounded-lg border border-[#E8D9B5] bg-[#FDFBF9] p-2" />
            </label>}
            <div className="font-bold text-sm flex flex-wrap items-center gap-2">
              <span>
                Total dos serviços: {selectedService ? `R$ ${formatBRL(totalPrice)}` : 'Selecione um procedimento'}
              </span>
              {hasPackageAdjustment && (
                <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                  Tabela: R$ {formatBRL(catalogTotalPrice)}
                  {appliedDiscountAmount > 0 ? ` • Desconto: -R$ ${formatBRL(appliedDiscountAmount)}` : ' • Valor de pacote'}
                </span>
              )}
            </div>
            {selectedService && (
              <div className="mt-2 p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#49382E] flex items-center gap-1">
                    <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">sell</span>
                    Desconto / Valor do Pacote (opcional)
                  </span>
                  {(discountInput || customTotalInput) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountInput('');
                        setCustomTotalInput('');
                      }}
                      className="text-[11px] font-semibold text-[#9A7410] hover:underline cursor-pointer"
                    >
                      Limpar ajuste
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block text-[11px] text-[#786C63]">
                    Desconto (R$)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={discountInput}
                      onChange={e => {
                        const raw = e.target.value;
                        setDiscountInput(raw);
                        const num = parseCurrencyNumber(raw);
                        if (num !== null && num > 0 && num < catalogTotalPrice) {
                          setCustomTotalInput((catalogTotalPrice - num).toFixed(2).replace('.', ','));
                        } else if (!raw.trim()) {
                          setCustomTotalInput('');
                        }
                      }}
                      placeholder="Ex.: 20,00"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-white border border-[#E8D9B5] text-[#49382E] font-semibold focus:outline-none focus:border-[#D4AF37]"
                    />
                  </label>
                  <label className="block text-[11px] text-[#786C63]">
                    Valor Final / Pacote (R$)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={customTotalInput}
                      onChange={e => {
                        const raw = e.target.value;
                        setCustomTotalInput(raw);
                        const num = parseCurrencyNumber(raw);
                        if (num !== null && num > 0 && num < catalogTotalPrice) {
                          setDiscountInput((catalogTotalPrice - num).toFixed(2).replace('.', ','));
                        } else {
                          setDiscountInput('');
                        }
                      }}
                      placeholder={`Ex.: ${formatBRL(catalogTotalPrice)}`}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-white border border-[#E8D9B5] text-[#49382E] font-semibold focus:outline-none focus:border-[#D4AF37]"
                    />
                  </label>
                </div>
              </div>
            )}
            <div className="text-xs text-[#786C63] mt-0.5">
              Duração oficial total:{' '}
              <strong className="text-[#49382E]">
                {selectedService ? (procedureDuration?.formatted || 'Não configurada') : 'Selecione um procedimento'}
              </strong>
              {selectedService && time && procedureDuration?.totalMinutes ? ` (término previsto às ${calculateEndTime(time, procedureDuration.totalMinutes)})` : ''}
            </div>
            {selectedService && procedureDuration && !procedureDuration.isValid && (
              <div className="text-xs text-rose-600 font-semibold mt-1">
                ⚠️ {procedureDuration.error || OFFICIAL_DURATION_MISSING_ERROR}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#49382E] font-semibold mb-1">Data *</label>
                <input
                  required
                  type="date"
                  name="manual_booking_date"
                  autoComplete="off"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  min={todayIso}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-[#49382E] font-semibold mb-1">Horário *</label>
                <input
                  required
                  type="time"
                  name="manual_booking_time"
                  autoComplete="off"
                  value={time}
                  onChange={e => setTime(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                />
              </div>
            </div>
            <p className="text-[11px] text-[#786C63] flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[#D4AF37] text-[15px] shrink-0">verified_user</span>
              <span>Modo administradora: você pode agendar em qualquer dia ou horário (inclusive pausas, dias fechados e bloqueios). Se houver outra cliente no mesmo horário, avisaremos antes de salvar.</span>
            </p>
          </div>

          {/* Agendamento Recorrente */}
          <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#49382E] flex items-center gap-1.5 text-sm">
                <span className="material-symbols-outlined text-[#D4AF37] text-[18px]">update</span>
                Agendamento Recorrente (Painel da Angélica)
              </span>
              <input
                type="checkbox"
                checked={isRecurring}
                onChange={e => setIsRecurring(e.target.checked)}
                className="w-4 h-4 rounded text-[#D4AF37] focus:ring-[#D4AF37] cursor-pointer"
              />
            </div>
            {isRecurring && (
              <div className="space-y-3 pt-1 text-[12px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#786C63] block mb-1 font-medium">Intervalo de Recorrência</label>
                    <select
                      value={recurrenceInterval}
                      onChange={e => setRecurrenceInterval(e.target.value as 'weekly' | 'biweekly' | 'monthly')}
                      className="w-full p-2.5 rounded-lg bg-[#FFFFFF] text-[#49382E] border border-[#E8D9B5] font-medium"
                    >
                      <option value="weekly">Semanal (a cada semana)</option>
                      <option value="biweekly">Semanal (a cada 2 semanas / quinzenal)</option>
                      <option value="monthly">Mensal (mesmo dia do mês)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[#786C63] block mb-1 font-medium">Qtd. Total de Sessões</label>
                    <select
                      value={totalSessions}
                      onChange={e => setTotalSessions(Number(e.target.value))}
                      className="w-full p-2.5 rounded-lg bg-[#FFFFFF] text-[#49382E] border border-[#E8D9B5] font-medium"
                    >
                      <option value={2}>2 sessões</option>
                      <option value={3}>3 sessões</option>
                      <option value={4}>4 sessões (Recomendado)</option>
                      <option value={6}>6 sessões</option>
                      <option value={8}>8 sessões</option>
                      <option value={12}>12 sessões</option>
                    </select>
                  </div>
                </div>

                {/* Visualização Completa de Próximas Datas com Checagem de Conflitos */}
                {recurrenceValidation && (
                  <div className="p-3 rounded-xl bg-white border border-[#E8D9B5] space-y-2">
                    <span className="text-[#49382E] font-semibold block text-[11px] uppercase tracking-wider">
                      Cronograma Completo das Sessões ({recurrenceValidation.allDates.length} datas)
                    </span>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {recurrenceValidation.allDates.map((d, idx) => {
                        const sessionNum = idx + 1;
                        const conflict = recurrenceValidation.conflicts.find(c => c.session === sessionNum);
                        return (
                          <div
                            key={d + '-' + sessionNum}
                            className={`flex items-center justify-between p-2 rounded-lg text-[11px] border ${
                              conflict
                                ? 'bg-rose-50/80 border-rose-200 text-rose-800'
                                : 'bg-[#FAF8F5] border-[#E8D9B5]/60 text-[#49382E]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[#D4AF37]">Sessão {sessionNum}:</span>
                              <span>{d} às {time}</span>
                            </div>
                            {conflict ? (
                              <span className="text-[10px] bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded font-semibold flex items-center gap-0.5">
                                <span className="material-symbols-outlined text-[12px]">warning</span>
                                Conflito
                              </span>
                            ) : (
                              <span className="text-[10px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-semibold flex items-center gap-0.5">
                                <span className="material-symbols-outlined text-[12px]">check</span>
                                Horário Livre
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {recurrenceValidation.conflicts.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] leading-relaxed">
                        <strong className="block mb-0.5">Aviso de Sobreposição com Outra Cliente:</strong>
                        {recurrenceValidation.conflicts.map(c => (
                          <div key={c.session} className="text-[10px]">
                            • Sessão {c.session} ({formatDateBR(c.date)}): {c.reason}
                          </div>
                        ))}
                        <span className="block mt-1 text-[10px] text-amber-800">
                          Ao salvar, você poderá confirmar o encaixe mesmo assim em 1 clique.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Forma de Pagamento */}
          <div>
            <label className="block text-[#49382E] font-semibold mb-1">Forma de pagamento</label>
            <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value as typeof paymentMethod)} className="mb-2 w-full p-3 rounded-xl bg-white border border-[#E8D9B5] text-[#49382E]">
              <option value="debito">Cartão de débito</option><option value="credito">Cartão de crédito</option><option value="pix">Pix</option><option value="permuta">Permuta</option><option value="pacote_mensal">Pacote mensal</option><option value="outro">Outro</option>
            </select>
            <label className="block text-[#49382E] font-semibold mb-1">Condição do Pix (quando aplicável)</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isInadimplente}
                onClick={() => setPaymentMode('sinal_40')}
                className={`py-2 px-2.5 rounded-xl font-bold cursor-pointer transition-all border ${
                  effectivePaymentMode === 'sinal_40'
                    ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] shadow-xs'
                    : isInadimplente
                    ? 'bg-[#F7EFEA] text-[#A39A90] border-[#E8D9B5] cursor-not-allowed'
                    : 'bg-[#FFFFFF] text-[#49382E] border-[#E8D9B5] hover:bg-[#FDFBF9]'
                }`}
              >
                Sinal 40% ({selectedService ? `R$ ${formatBRL(standardDeposit)}` : '—'})
              </button>
              <button
                type="button"
                onClick={() => setPaymentMode('pre_pagamento_100')}
                className={`py-2 px-2.5 rounded-xl font-bold cursor-pointer transition-all border ${
                  effectivePaymentMode === 'pre_pagamento_100'
                    ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] shadow-xs'
                    : 'bg-[#FFFFFF] text-[#49382E] border-[#E8D9B5] hover:bg-[#FDFBF9]'
                }`}
              >
                100% Pré-pago ({selectedService ? `R$ ${formatBRL(fullPrepayment)}` : '—'})
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[#49382E] font-semibold mb-1">Status da Liquidação</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDepositStatus('liquidado')}
                className={`py-2 px-3 rounded-xl font-bold cursor-pointer transition-all border ${
                  depositStatus === 'liquidado'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-[#FFFFFF] text-[#786C63] border-[#E8D9B5] hover:bg-[#FDFBF9]'
                }`}
              >
                Já Liquidado / Confirmado
              </button>
              <button
                type="button"
                onClick={() => setDepositStatus('pendente')}
                className={`py-2 px-3 rounded-xl font-bold cursor-pointer transition-all border ${
                  depositStatus === 'pendente'
                    ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] shadow-xs'
                    : 'bg-[#FFFFFF] text-[#786C63] border-[#E8D9B5] hover:bg-[#FDFBF9]'
                }`}
              >
                Aguardando Comprovante Pix
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[#49382E] font-semibold mb-1">Observações / Ficha</label>
            <input
              type="text"
              name="manual_booking_notes"
              autoComplete="off"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Ex: Formato almond, sensibilidade leve"
              className="w-full px-4 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          {/* WhatsApp Confirmation Toggle */}
          <div className="p-3.5 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[#25D366] text-[20px]">chat</span>
              <div>
                <span className="font-bold text-[#49382E] block text-xs">
                  Disparar Confirmação Automática via WhatsApp
                </span>
                <span className="text-[11px] text-[#786C63]">
                  Envia comprovante, endereço e orientações para {clientPhone.trim() || 'o telefone da cliente'}.
                </span>
              </div>
            </div>

            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={sendWhatsAppAuto}
                onChange={e => setSendWhatsAppAuto(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-[#E8D9B5] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#25D366]"></div>
            </label>
          </div>

          {pendingOverlapConflicts && pendingOverlapConflicts.length > 0 && (
            <div
              ref={overlapAlertRef}
              role="alert"
              className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-400 text-amber-950 text-xs space-y-3 shadow-sm"
            >
              <div className="flex items-start gap-2.5">
                <span className="material-symbols-outlined text-[22px] text-amber-600 shrink-0 mt-0.5">warning</span>
                <div className="space-y-1">
                  <strong className="block text-sm font-bold text-amber-950">
                    Já existe atendimento agendado nesse horário
                  </strong>
                  <p className="text-amber-900 leading-relaxed">
                    Encontramos outra cliente marcada no mesmo intervalo. Deseja confirmar o encaixe mesmo assim?
                  </p>
                  <ul className="space-y-1 pt-1 text-[11px] text-amber-900">
                    {pendingOverlapConflicts.map((item, idx) => (
                      <li key={`${item.date}-${item.appointmentId || idx}`} className="font-medium">
                        • {isRecurring ? `Sessão ${item.session} • ` : ''}{formatDateBR(item.date)} —{' '}
                        <strong>{item.clientName || 'Outra cliente agendada'}</strong> às{' '}
                        {item.endTime ? `${item.time} às ${item.endTime}` : item.time}
                        {item.serviceTitle ? ` (${item.serviceTitle})` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingOverlapConflicts(null)}
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-full bg-white border border-amber-300 text-amber-950 font-semibold hover:bg-amber-100/60 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Alterar Horário
                </button>
                <button
                  type="button"
                  onClick={() => void submitBooking(true)}
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-white font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">check_circle</span>
                  <span>Confirmar Encaixe Mesmo Assim</span>
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E8D9B5]">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className={`px-6 py-2.5 rounded-full font-bold shadow-md transition-all flex items-center gap-2 ${
                isSubmitting
                  ? 'bg-[#E8D9B5] text-[#786C63] cursor-not-allowed'
                  : 'bg-[#D4AF37] text-[#3C2F00] hover:bg-[#E5C158] cursor-pointer'
              }`}
            >
              {isSubmitting ? (
                <>
                  <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
                  <span aria-live="polite">Salvando agendamento... Não toque novamente.</span>
                </>
              ) : (
                <span>Inserir na Grade</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
