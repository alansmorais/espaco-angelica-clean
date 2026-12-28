import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Service, FinishingAddon, Appointment, TimeSlotConfig, BlacklistEntry, StudioAddressConfig, PaymentConfig, RecurrenceConfig, DayScheduleConfig, DateScheduleOverride, ProfessionalProfile } from '../types';
import {
  OWNER_PROFESSIONAL_ID,
  getDefaultProfessionals,
  getProfessionalsForService,
  filterAppointmentsByProfessional,
  getEffectiveScheduleForProfessional,
  getProfessionalShortName,
  normalizeProfessionalsList
} from '../services/professionalService';
import {
  buildOfficialWhatsAppUrl,
  calculateDeposit40,
  calculateFullPrepayment,
  calculateRemainingBalance,
  formatBRL,
  areDatesEqual,
  hasFullNameWithSurname,
  FULL_NAME_REQUIRED_ERROR
} from '../services/notificationTemplates';
import {
  parseDurationMinutes,
  formatDurationMinutes,
  calculateProcedureDuration,
  calculateEndTime,
  OFFICIAL_DURATION_MISSING_ERROR
} from '../services/durationService';
import { triggerNewPreBookingEmailNotification, lookupPublicClientByPhone, fetchPublicAvailability } from '../services/emailNotificationService';
import {
  getEligibleFinishingAddons,
  getEligiblePublicComboServices,
  matchesAddonSearch,
  normalizeAdditionalServiceIds
} from '../services/addonService';
import {
  normalizeDateOverrides,
  findDateScheduleOverride,
  resolveOperatingHoursForDate,
  doesIntervalFitOperatingHours,
  formatDateOverrideIntervals,
  formatIsoDateWithWeekdayBR
} from '../services/scheduleOverrideService';
import {
  formatBookingDateBR,
  saveLocalClientBookingReceipt
} from '../services/clientBookingLookupService';
import {
  getSaoPauloNowParts,
  MIN_PUBLIC_BOOKING_LEAD_MINUTES,
  MIN_PUBLIC_BOOKING_LEAD_ERROR,
  PAST_SLOT_BOOKING_ERROR,
  getPublicBookingLeadMinutesForProfessional,
  isSlotMeetingMinimumLeadTime
} from '../services/agendaAvailabilityService';

interface BookingWizardProps {
  selectedService: Service;
  onBookingConfirmed: (newApt: Appointment) => void;
  onClose?: () => void;
  timeSlots?: TimeSlotConfig[];
  blacklist?: BlacklistEntry[];
  studioAddress?: StudioAddressConfig;
  studioWhatsApp?: string;
  paymentConfig?: PaymentConfig;
  services?: Service[];
  addons?: FinishingAddon[];
  onSelectService?: (service: Service) => void;
  appointments?: Appointment[];
  blockedDates?: string[];
  blockedDatesByProfessional?: Record<string, string[]>;
  daySchedules?: DayScheduleConfig[];
  dateOverrides?: DateScheduleOverride[];
  professionals?: ProfessionalProfile[];
  initialProfessionalId?: string;
}

export const BookingWizard: React.FC<BookingWizardProps> = ({
  selectedService,
  onBookingConfirmed,
  onClose,
  timeSlots = [],
  blacklist = [],
  studioAddress = { street: '', number: '', neighborhood: '', city: '', state: '', fullAddress: '', mapsUrl: '', wazeUrl: '' },
  studioWhatsApp,
  paymentConfig = { pixKey: '', pixBeneficiary: '', depositAmount: 40 },
  services = [],
  addons = [],
  onSelectService,
  appointments = [],
  blockedDates = [],
  blockedDatesByProfessional,
  daySchedules,
  dateOverrides = [],
  professionals,
  initialProfessionalId
}) => {
  // Booking dates must follow the studio's timezone, not the customer's device timezone.
  // This avoids showing yesterday/tomorrow when the customer is outside Brazil.
  const getStudioToday = () => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const part = (type: string) => parts.find(item => item.type === type)?.value || '';
    return new Date(Number(part('year')), Number(part('month')) - 1, Number(part('day')));
  };
  const today = getStudioToday();
  const toDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const [selectedDate, setSelectedDate] = useState<string>(() => toDateKey(getStudioToday()));
  const [visibleMonth, setVisibleMonth] = useState<Date>(() => {
    const studioToday = getStudioToday();
    return new Date(studioToday.getFullYear(), studioToday.getMonth(), 1);
  });
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [bookingStep, setBookingStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [activeAppointments, setActiveAppointments] = useState<Appointment[]>(appointments);
  const [activeBlockedDates, setActiveBlockedDates] = useState<string[]>(blockedDates);
  const [activeBlockedDatesByProfessional, setActiveBlockedDatesByProfessional] = useState<Record<string, string[]>>(blockedDatesByProfessional || {});
  const [activeDateOverrides, setActiveDateOverrides] = useState<DateScheduleOverride[]>(dateOverrides);
  const [activeProfessionals, setActiveProfessionals] = useState<ProfessionalProfile[]>(() =>
    (professionals && professionals.length > 0 ? professionals : getDefaultProfessionals()).filter(p => p.active !== false)
  );

  useEffect(() => {
    setActiveAppointments(appointments);
  }, [appointments]);

  useEffect(() => {
    setActiveBlockedDates(blockedDates);
  }, [blockedDates]);

  useEffect(() => {
    if (blockedDatesByProfessional) {
      setActiveBlockedDatesByProfessional(blockedDatesByProfessional);
    }
  }, [blockedDatesByProfessional]);

  useEffect(() => {
    setActiveDateOverrides(dateOverrides);
  }, [dateOverrides]);

  useEffect(() => {
    if (professionals && professionals.length > 0) {
      setActiveProfessionals(professionals.filter(p => p.active !== false));
    }
  }, [professionals]);

  const eligibleProfessionals = (() => {
    const matched = getProfessionalsForService(activeProfessionals, selectedService.id);
    if (matched.length > 0) return matched;
    const owner = activeProfessionals.find(p => p.id === OWNER_PROFESSIONAL_ID) || getDefaultProfessionals()[0];
    return [owner];
  })();

  const [selectedProfessionalId, setSelectedProfessionalId] = useState<string>(() => {
    if (initialProfessionalId && eligibleProfessionals.some(p => p.id === initialProfessionalId)) {
      return initialProfessionalId;
    }
    return eligibleProfessionals[0]?.id || OWNER_PROFESSIONAL_ID;
  });

  useEffect(() => {
    if (initialProfessionalId && eligibleProfessionals.some(p => p.id === initialProfessionalId)) {
      setSelectedProfessionalId(initialProfessionalId);
      setSelectedTime('');
    }
  }, [selectedService.id, initialProfessionalId]);

  useEffect(() => {
    if (!eligibleProfessionals.some(p => p.id === selectedProfessionalId)) {
      setSelectedProfessionalId(eligibleProfessionals[0]?.id || OWNER_PROFESSIONAL_ID);
      setSelectedTime('');
    }
  }, [selectedService.id, activeProfessionals, selectedProfessionalId]);

  const selectedProfessional =
    eligibleProfessionals.find(p => p.id === selectedProfessionalId) ||
    eligibleProfessionals[0] ||
    getDefaultProfessionals()[0];

  const profAppointments = filterAppointmentsByProfessional(activeAppointments, selectedProfessional.id);
  const profBlockedDates =
    activeBlockedDatesByProfessional[selectedProfessional.id] ??
    (selectedProfessional.id === OWNER_PROFESSIONAL_ID ? activeBlockedDates : []);
  const effectiveSchedule = getEffectiveScheduleForProfessional(
    selectedProfessional.id,
    activeProfessionals,
    daySchedules || [],
    activeDateOverrides
  );
  const effectiveDaySchedules = effectiveSchedule.daySchedules;
  const effectiveDateOverrides = effectiveSchedule.dateOverrides;

  const refreshAvailability = useCallback(async () => {
    try {
      const res = await fetchPublicAvailability();
      if (res.success) {
        if (Array.isArray(res.appointments)) setActiveAppointments(res.appointments);
        if (Array.isArray(res.blockedDates)) setActiveBlockedDates(res.blockedDates);
        if (res.blockedDatesByProfessional && typeof res.blockedDatesByProfessional === 'object') {
          setActiveBlockedDatesByProfessional(res.blockedDatesByProfessional);
        }
        if (Array.isArray(res.professionals) && res.professionals.length > 0) {
          setActiveProfessionals(normalizeProfessionalsList(res.professionals).filter(p => p.active !== false));
        }
        if (res.weeklySchedule && Array.isArray(res.weeklySchedule.dateOverrides)) {
          setActiveDateOverrides(normalizeDateOverrides(res.weeklySchedule.dateOverrides));
        }
      }
    } catch {}
  }, []);
  const [additionalServiceIds, setAdditionalServiceIds] = useState<string[]>([]);
  const [showAdditionalServices, setShowAdditionalServices] = useState(false);
  const [additionalSearchQuery, setAdditionalSearchQuery] = useState('');
  const [showAddAnotherPrompt, setShowAddAnotherPrompt] = useState(false);
  const [customRequest, setCustomRequest] = useState<string>('');
  const [appointmentLocation, setAppointmentLocation] = useState<'salon' | 'home'>('salon');
  const [homeAddress, setHomeAddress] = useState<string>('');
  const [clientName, setClientName] = useState<string>('');
  const [clientPhone, setClientPhone] = useState<string>('');
  const [isLookingUpClient, setIsLookingUpClient] = useState<boolean>(false);
  const [clientLookupMessage, setClientLookupMessage] = useState<string>('');
  const [isReturningClient, setIsReturningClient] = useState<boolean>(false);
  const [isManualEdit, setIsManualEdit] = useState<boolean>(false);
  const lastQueriedPhoneRef = useRef<string>('');
  const [clientEmail, setClientEmail] = useState<string>('');
  const [clientBirthDate, setClientBirthDate] = useState<string>('');

  const formatBirthDateBR = (dateStr: string) => {
    if (!dateStr) return '';
    const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    return dateStr;
  };

  const performClientLookup = useCallback(async (phoneToQuery: string) => {
    const digits = phoneToQuery.replace(/\D/g, '');
    if (digits.length < 8) return;
    if (lastQueriedPhoneRef.current === digits) return;
    lastQueriedPhoneRef.current = digits;
    setIsLookingUpClient(true);
    setClientLookupMessage('');
    try {
      const result = await lookupPublicClientByPhone(phoneToQuery);
      if (result.success && result.found && result.clientName) {
        setClientName(result.clientName);
        if (result.clientEmail && !clientEmail) setClientEmail(result.clientEmail);
        if (result.clientBirthDate) setClientBirthDate(result.clientBirthDate);
        setIsReturningClient(true);
        setIsManualEdit(false);
        if (result.isComplete || (result.clientName && result.clientBirthDate)) {
          setClientLookupMessage('');
        } else {
          setClientLookupMessage('Cadastro localizado. Para concluir, informe sua data de nascimento.');
        }
      } else if (result.success) {
        setIsReturningClient(false);
        setIsManualEdit(true);
        setClientLookupMessage('Novo cadastro: preencha seus dados para seu agendamento.');
      } else {
        setIsReturningClient(false);
        setIsManualEdit(true);
        setClientLookupMessage(result.error || 'Não foi possível consultar o cadastro. Preencha seus dados abaixo.');
      }
    } catch {
      setIsReturningClient(false);
      setIsManualEdit(true);
    } finally {
      setIsLookingUpClient(false);
    }
  }, [clientEmail]);

  useEffect(() => {
    const digits = clientPhone.replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) {
      const timer = setTimeout(() => {
        performClientLookup(clientPhone);
      }, 400);
      return () => clearTimeout(timer);
    }
  }, [clientPhone, performClientLookup]);

  const handlePhoneChange = (val: string) => {
    setClientPhone(val);
    const digits = val.replace(/\D/g, '');
    if (digits !== lastQueriedPhoneRef.current) {
      lastQueriedPhoneRef.current = '';
      setIsReturningClient(false);
      setIsManualEdit(false);
      setClientLookupMessage('');
    }
  };

  const [clientInstagram, setClientInstagram] = useState<string>('');
  const [nailCondition, setNailCondition] = useState<string>('Unhas naturais sem nenhum produto');
  const [clientNotes, setClientNotes] = useState<string>('');
  const [bookingWhatsAppModal, setBookingWhatsAppModal] = useState<boolean>(false);
  const [hasClickedWhatsApp, setHasClickedWhatsApp] = useState<boolean>(false);
  const [confirmedAppointment, setConfirmedAppointment] = useState<Appointment | null>(null);
  const [isSubmittingBooking, setIsSubmittingBooking] = useState<boolean>(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [persistedAppointmentId, setPersistedAppointmentId] = useState<string | null>(null);
  const wizardSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    wizardSectionRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [bookingStep]);


  // Requirement 7: Opção de Pré-pagamento via Pix (Sinal de 40% ou 100%)
  const [paymentMode, setPaymentMode] = useState<'sinal_40' | 'pre_pagamento_100'>('sinal_40');

  // Requirement 6: Checagem de Inadimplência
  const normalizedPhone = clientPhone.replace(/\D/g, '');
  const matchedBlacklist = blacklist.find(b => {
    if (!b.active) return false;
    const bDigits = b.phone.replace(/\D/g, '');
    return bDigits.length >= 8 && (normalizedPhone.includes(bDigits) || bDigits.includes(normalizedPhone));
  });

  const isInadimplente = Boolean(matchedBlacklist);
  const effectivePaymentMode = isInadimplente ? 'pre_pagamento_100' : paymentMode;

  const isAllDayBlock = (value: string) => ['dia inteiro', 'dia todo', 'all day'].includes(String(value || '').trim().toLowerCase());
  const isDateBlocked = (dateStr: string): boolean => {
    if (profBlockedDates.some(bd => areDatesEqual(bd, dateStr))) return true;
    const operating = resolveOperatingHoursForDate(dateStr, effectiveDaySchedules, effectiveDateOverrides);
    if (!operating.isOpen || operating.intervals.length === 0) return true;
    return profAppointments.some(a => a.status === 'bloqueado' && areDatesEqual(a.date, dateStr) && isAllDayBlock(a.time));
  };
  const timeToMinutes = (value: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
    if (!match) return null;
    const hours = Number(match[1]), minutes = Number(match[2]);
    return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
  };
  useEffect(() => {
    setShowAdditionalServices(false);
    setAdditionalSearchQuery('');
  }, [selectedService.id]);

  // Official finishing add-ons come exclusively from the server catalogue (`getServices.addons`),
  // and all active catalog procedures enabled for the chosen professional can also be combined in a single booking.
  const eligibleAdditionalServices = getEligibleFinishingAddons(selectedService, addons);
  const eligibleComboServices = getEligiblePublicComboServices(selectedService, services, selectedProfessional);
  const supportsAddons = eligibleAdditionalServices.length > 0 || eligibleComboServices.length > 0;
  useEffect(() => {
    const eligibleIds = new Set([
      ...eligibleAdditionalServices.map(addon => addon.id),
      ...eligibleComboServices.map(service => service.id)
    ]);
    setAdditionalServiceIds(current => {
      const normalized = normalizeAdditionalServiceIds(current, selectedService.id, addons)
        .filter(id => eligibleIds.has(id));
      if (normalized.length === current.length && normalized.every((id, index) => id === current[index])) {
        return current;
      }
      return normalized;
    });
  }, [selectedService.id, selectedProfessional.id, addons, services]);
  const selectedFinishingAddons = eligibleAdditionalServices.filter(service => additionalServiceIds.includes(service.id));
  const selectedComboServices = eligibleComboServices.filter(service => additionalServiceIds.includes(service.id));
  const additionalServices = [...selectedFinishingAddons, ...selectedComboServices];
  const canonicalAdditionalServiceIds = additionalServices.map(service => service.id);
  const procedureDuration = calculateProcedureDuration(selectedService, selectedComboServices, selectedFinishingAddons);
  const filteredFinishingAddons = eligibleAdditionalServices.filter(item =>
    matchesAddonSearch(item.title, additionalSearchQuery)
  );
  const filteredComboServices = eligibleComboServices.filter(item =>
    matchesAddonSearch(item.title, additionalSearchQuery)
  );
  const combinedDurationMinutes = procedureDuration.totalMinutes || 0;
  const isDurationValid = procedureDuration.isValid && combinedDurationMinutes > 0;

  const requiredLeadMinutes = getPublicBookingLeadMinutesForProfessional(selectedProfessional.id);
  const leadTimeErrorMessage = requiredLeadMinutes > 0
    ? MIN_PUBLIC_BOOKING_LEAD_ERROR
    : PAST_SLOT_BOOKING_ERROR;

  const isSlotBlockedByMinLeadTime = (slotTime: string, dateKey: string = selectedDate): boolean => {
    return !isSlotMeetingMinimumLeadTime(
      dateKey,
      slotTime,
      getSaoPauloNowParts(),
      requiredLeadMinutes
    );
  };

  const isSlotUnavailable = (slotTime: string, dateKey: string = selectedDate): boolean => {
    const start = timeToMinutes(slotTime);
    if (start === null) return true;
    if (!isDurationValid || !procedureDuration.totalMinutes) return true;

    if (isSlotBlockedByMinLeadTime(slotTime, dateKey)) {
      return true;
    }

    // Only reserve the actual time occupied by this procedure (plus any
    // explicitly selected additional procedures).
    const requestedDuration = procedureDuration.totalMinutes;
    const end = start + requestedDuration;

    const dateOverride = findDateScheduleOverride(effectiveDateOverrides, dateKey);
    if (dateOverride) {
      if (!dateOverride.isOpen || !doesIntervalFitOperatingHours(start, end, dateOverride.intervals)) {
        return true;
      }
    } else if (effectiveDaySchedules && effectiveDaySchedules.length > 0) {
      const operating = resolveOperatingHoursForDate(dateKey, effectiveDaySchedules, effectiveDateOverrides);
      if (!operating.isOpen || !doesIntervalFitOperatingHours(start, end, operating.intervals)) {
        return true;
      }
    }

    return profAppointments.some(a => {
      if (!areDatesEqual(a.date, dateKey) || ['cancelado', 'teste_sistema'].includes(a.status)) return false;
      const raw = String(a.time || '').trim();
      if (a.status === 'bloqueado') {
        if (isAllDayBlock(raw)) return true;
        const interval = /^(\d{1,2}:\d{2})\s*(?:às|as|-)\s*(\d{1,2}:\d{2})$/i.exec(raw);
        if (interval) {
          const blockStart = timeToMinutes(interval[1]), blockEnd = timeToMinutes(interval[2]);
          return blockStart !== null && blockEnd !== null && start < blockEnd && end > blockStart;
        }
      }
      const occupiedStart = timeToMinutes(raw);
      if (occupiedStart === null) return false;
      const occupiedDuration = parseDurationMinutes(a.serviceDuration);
      if (!occupiedDuration || occupiedDuration <= 0) return false;
      const occupiedEnd = occupiedStart + occupiedDuration;
      return start < occupiedEnd && end > occupiedStart;
    });
  };

  const isPastDate = (date: Date) => toDateKey(date) < toDateKey(today);

  const configuredActiveSlots = timeSlots.filter(slot => slot.active);
  const selectedDateOverride = findDateScheduleOverride(effectiveDateOverrides, selectedDate);

  const getCandidateSlotsForDate = (dateKey: string): TimeSlotConfig[] => {
    if (!isDurationValid || !procedureDuration.totalMinutes) return [];
    const duration = procedureDuration.totalMinutes;
    const dateOverride = findDateScheduleOverride(effectiveDateOverrides, dateKey);

    if (dateOverride) {
      if (!dateOverride.isOpen || dateOverride.intervals.length === 0) return [];
      const seenTimes = new Set<string>();
      const generated: TimeSlotConfig[] = [];
      for (const interval of dateOverride.intervals) {
        const opening = timeToMinutes(interval.openTime);
        const closing = timeToMinutes(interval.closeTime);
        if (opening === null || closing === null || closing <= opening) continue;
        for (let minute = opening; minute + duration <= closing; minute += 15) {
          const hh = String(Math.floor(minute / 60)).padStart(2, '0');
          const mm = String(minute % 60).padStart(2, '0');
          const label = `${hh}:${mm}`;
          if (seenTimes.has(label)) continue;
          seenTimes.add(label);
          generated.push({ id: `generated-${dateKey}-${hh}${mm}`, time: label, active: true, status: 'disponivel' });
        }
      }
      return generated.sort((a, b) => (timeToMinutes(a.time) ?? 0) - (timeToMinutes(b.time) ?? 0));
    }

    if (selectedProfessional.id === OWNER_PROFESSIONAL_ID && configuredActiveSlots.length > 0) {
      return configuredActiveSlots;
    }

    const operating = resolveOperatingHoursForDate(dateKey, effectiveDaySchedules, effectiveDateOverrides);
    if (!operating.isOpen || operating.intervals.length === 0) return [];
    const seenTimes = new Set<string>();
    const generated: TimeSlotConfig[] = [];
    for (const interval of operating.intervals) {
      const opening = timeToMinutes(interval.openTime) ?? 420;
      const closing = timeToMinutes(interval.closeTime) ?? 1170;
      for (let minute = opening; minute + duration <= closing; minute += 15) {
        const hh = String(Math.floor(minute / 60)).padStart(2, '0');
        const mm = String(minute % 60).padStart(2, '0');
        const label = `${hh}:${mm}`;
        if (seenTimes.has(label)) continue;
        seenTimes.add(label);
        generated.push({ id: `generated-${dateKey}-${hh}${mm}`, time: label, active: true, status: 'disponivel' });
      }
    }
    return generated.sort((a, b) => (timeToMinutes(a.time) ?? 0) - (timeToMinutes(b.time) ?? 0));
  };

  const generatedTimeSlots: TimeSlotConfig[] = getCandidateSlotsForDate(selectedDate);

  const hasAnyBookableSlotOnDate = (dateKey: string): boolean => {
    if (!dateKey || !isDurationValid || !procedureDuration.totalMinutes) return false;
    if (isDateBlocked(dateKey)) return false;
    const candidateSlots = getCandidateSlotsForDate(dateKey);
    return candidateSlots.some(
      slot => slot.active && slot.status === 'disponivel' && !isSlotUnavailable(slot.time, dateKey)
    );
  };

  const todayKey = toDateKey(today);
  const upcomingAvailableDates = (() => {
    const dates: string[] = [];
    if (!isDurationValid || !procedureDuration.totalMinutes) return dates;
    const base = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0);
    for (let offset = 0; offset <= 120 && dates.length < 8; offset++) {
      const candidate = new Date(base);
      candidate.setDate(base.getDate() + offset);
      const key = toDateKey(candidate);
      if (hasAnyBookableSlotOnDate(key)) {
        dates.push(key);
      }
    }
    return dates;
  })();

  const firstAvailableDateKey = upcomingAvailableDates[0] || '';
  const isSelectedDateBookable = Boolean(
    selectedDate && selectedDate >= todayKey && hasAnyBookableSlotOnDate(selectedDate)
  );

  useEffect(() => {
    if (!firstAvailableDateKey) return;
    if (!isSelectedDateBookable && selectedDate !== firstAvailableDateKey) {
      setSelectedDate(firstAvailableDateKey);
      setSelectedTime('');
      const [ny, nm] = firstAvailableDateKey.split('-').map(Number);
      if (ny && nm) {
        setVisibleMonth(new Date(ny, nm - 1, 1));
      }
    }
  }, [firstAvailableDateKey, isSelectedDateBookable, selectedDate, selectedProfessional.id]);

  const nextAvailableSuggestion = (() => {
    const selectedDaySlots = generatedTimeSlots
      .filter(slot => slot.active && slot.status === 'disponivel')
      .sort((a, b) => (timeToMinutes(a.time) ?? 0) - (timeToMinutes(b.time) ?? 0));
    // First offer another time on the date the client already selected.
    if (!isDateBlocked(selectedDate)) {
      const sameDaySlot = selectedDaySlots.find(slot => !isSlotUnavailable(slot.time, selectedDate));
      if (sameDaySlot) {
        return { date: selectedDate, time: sameDaySlot.time, label: 'Nesta mesma data', sameDate: true };
      }
    }
    // Only suggest a different date if the selected date has no free configured slots.
    for (let offset = 1; offset <= 120; offset++) {
      const candidate = new Date(`${selectedDate}T12:00:00`);
      candidate.setDate(candidate.getDate() + offset);
      const candidateKey = toDateKey(candidate);
      if (isPastDate(candidate) || isDateBlocked(candidateKey)) continue;
      const candidateSlots = getCandidateSlotsForDate(candidateKey)
        .filter(slot => slot.active && slot.status === 'disponivel')
        .sort((a, b) => (timeToMinutes(a.time) ?? 0) - (timeToMinutes(b.time) ?? 0));
      const available = candidateSlots.find(slot => !isSlotUnavailable(slot.time, candidateKey));
      if (available) return { date: candidateKey, time: available.time, label: candidate.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }), sameDate: false };
    }
    return null;
  })();
  const dateLabel = (date: Date) => date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const monthLabel = visibleMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const monthOffset = (visibleMonth.getFullYear() - today.getFullYear()) * 12 + visibleMonth.getMonth() - today.getMonth();
  const monthStartOffset = (new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1).getDay() + 6) % 7;
  const daysInVisibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const calendarCells: Array<number | null> = [
    ...Array.from({ length: monthStartOffset }, () => null),
    ...Array.from({ length: daysInVisibleMonth }, (_, index) => index + 1)
  ];
  const isDateUnavailable = (date: Date) => {
    const key = toDateKey(date);
    const sameDayAppointments = profAppointments.filter(a => areDatesEqual(a.date, key) && !['cancelado', 'teste_sistema'].includes(a.status));
    if (
      isDateBlocked(key) ||
      (sameDayAppointments.length > 0 && sameDayAppointments.every(a => a.status === 'bloqueado' && isAllDayBlock(a.time)))
    ) {
      return true;
    }
    return !hasAnyBookableSlotOnDate(key);
  };

  // Price calculations (40% deposit or 100% full prepayment of selected procedure's official price)
  const servicePrice = selectedService.price + additionalServices.reduce((sum, service) => sum + service.price, 0);
  const fullPrepayment = calculateFullPrepayment(servicePrice);
  const standardDeposit = calculateDeposit40(servicePrice, paymentConfig.depositAmount);
  const standardBalance = calculateRemainingBalance(servicePrice, standardDeposit);

  const depositValue = effectivePaymentMode === 'pre_pagamento_100'
    ? fullPrepayment
    : standardDeposit;

  const balanceRemaining = effectivePaymentMode === 'pre_pagamento_100'
    ? 0
    : calculateRemainingBalance(servicePrice, depositValue);

  const handleConfirmBooking = async () => {
    if (bookingStep !== 6) {
      setSubmissionError('Conclua as etapas do agendamento antes de avançar para a revisão.');
      return;
    }
    // GitHub Pages is explicitly configured to use the official Apps Script endpoint.
    // Success is shown only after the server confirms persistence.
    if (isSubmittingBooking) return;

    if (!selectedTime) {
      setSubmissionError('Por favor, selecione um horário para o agendamento.');
      setBookingStep(4);
      return;
    }

    if (isDateBlocked(selectedDate)) {
      setSubmissionError(
        'A data selecionada está temporariamente bloqueada para novos agendamentos pela administração. Por favor, escolha outra data.'
      );
      setBookingStep(2);
      return;
    }

    if (isSlotBlockedByMinLeadTime(selectedTime, selectedDate)) {
      setSelectedTime('');
      setPersistedAppointmentId(null);
      setBookingStep(4);
      setSubmissionError(leadTimeErrorMessage);
      return;
    }

    if (!hasFullNameWithSurname(clientName)) {
      setSubmissionError(FULL_NAME_REQUIRED_ERROR);
      alert(FULL_NAME_REQUIRED_ERROR);
      return;
    }
    if (!clientPhone.trim()) {
      alert('Por favor informe seu telefone WhatsApp para contato.');
      return;
    }
    if (!clientBirthDate.trim()) {
      setSubmissionError('Informe sua data de nascimento para continuar.');
      return;
    }
    if (appointmentLocation === 'home' && homeAddress.trim().length < 8) {
      setSubmissionError('Informe o endereço completo para atendimento em domicílio.');
      return;
    }

    if (!isDurationValid || !procedureDuration.totalMinutes) {
      setSubmissionError(procedureDuration.error || OFFICIAL_DURATION_MISSING_ERROR);
      return;
    }

    setIsSubmittingBooking(true);
    setSubmissionError(null);

    // Pre-submission refresh: verify slot availability in real time before sending
    try {
      const freshAvail = await fetchPublicAvailability();
      let currentAppts = activeAppointments;
      let currentBlocked = activeBlockedDates;
      let currentBlockedByProf = activeBlockedDatesByProfessional;
      if (freshAvail.success) {
        if (Array.isArray(freshAvail.appointments)) {
          currentAppts = freshAvail.appointments;
          setActiveAppointments(freshAvail.appointments);
        }
        if (Array.isArray(freshAvail.blockedDates)) {
          currentBlocked = freshAvail.blockedDates;
          setActiveBlockedDates(freshAvail.blockedDates);
        }
        if (freshAvail.blockedDatesByProfessional && typeof freshAvail.blockedDatesByProfessional === 'object') {
          currentBlockedByProf = freshAvail.blockedDatesByProfessional;
          setActiveBlockedDatesByProfessional(freshAvail.blockedDatesByProfessional);
        }
      }

      const profCurrentAppts = filterAppointmentsByProfessional(currentAppts, selectedProfessional.id);
      const profCurrentBlocked =
        currentBlockedByProf[selectedProfessional.id] ??
        (selectedProfessional.id === OWNER_PROFESSIONAL_ID ? currentBlocked : []);

      const slotIsBusy = profCurrentAppts.some(a => {
        if (!areDatesEqual(a.date, selectedDate) || ['cancelado', 'teste_sistema'].includes(a.status)) return false;
        const raw = String(a.time || '').trim();
        if (a.status === 'bloqueado') {
          if (isAllDayBlock(raw)) return true;
          const interval = /^(\d{1,2}:\d{2})\s*(?:às|as|-)\s*(\d{1,2}:\d{2})$/i.exec(raw);
          if (interval) {
            const blockStart = timeToMinutes(interval[1]), blockEnd = timeToMinutes(interval[2]);
            const startMin = timeToMinutes(selectedTime);
            return blockStart !== null && blockEnd !== null && startMin !== null && startMin < blockEnd && (startMin + combinedDurationMinutes) > blockStart;
          }
        }
        const occupiedStart = timeToMinutes(raw);
        if (occupiedStart === null) return false;
        const occupiedDuration = parseDurationMinutes(a.serviceDuration);
        if (!occupiedDuration || occupiedDuration <= 0) return false;
        const occupiedEnd = occupiedStart + occupiedDuration;
        const startMin = timeToMinutes(selectedTime);
        return startMin !== null && startMin < occupiedEnd && (startMin + combinedDurationMinutes) > occupiedStart;
      }) || profCurrentBlocked.some(bd => areDatesEqual(bd, selectedDate));

      if (slotIsBusy) {
        setSelectedTime('');
        setPersistedAppointmentId(null);
        setBookingStep(4);
        setSubmissionError('Este horário acabou de ser reservado. Por favor, escolha outro horário.');
        setIsSubmittingBooking(false);
        return;
      }
    } catch {}

    const finalName = clientName.trim();
    const finalPhone = clientPhone.trim();

    // In public booking, recurrence is admin-only. Customers always book a single session.
    const recurrenceConfig: RecurrenceConfig | undefined = undefined;

    // Reutiliza o mesmo ID em tentativas de reenvio para evitar duplicatas
    const appointmentId = persistedAppointmentId || `apt-${Date.now()}`;
    if (!persistedAppointmentId) {
      setPersistedAppointmentId(appointmentId);
    }

    const newAppointment: Appointment = {
      id: appointmentId,
      clientName: finalName,
      clientPhone: finalPhone,
      clientEmail: clientEmail.trim() || undefined,
      clientBirthDate,
      clientInstagram: clientInstagram || undefined,
      nailCondition,
      notes: clientNotes || undefined,
      serviceId: selectedService.id,
      additionalServiceIds: canonicalAdditionalServiceIds,
      customRequest: customRequest.trim() || undefined,
      appointmentLocation,
      homeAddress: appointmentLocation === 'home' ? homeAddress.trim() : undefined,
      serviceTitle: [selectedService.title, ...additionalServices.map(service => service.title)].join(' + '),
      servicePrice: `R$ ${formatBRL(servicePrice)}`,
      serviceDuration: procedureDuration.formatted,
      professionalId: selectedProfessional.id,
      professionalName: selectedProfessional.name,
      date: selectedDate,
      time: selectedTime,
      status: 'pendente_pix',
      depositAmount: depositValue,
      depositStatus: 'pendente',
      paymentMode: effectivePaymentMode,
      requiresFullPrepayment: isInadimplente,
      isBlacklisted: isInadimplente,
      recurrence: recurrenceConfig,
      clientInitials: finalName
        .split(' ')
        .map(n => n[0])
        .slice(0, 2)
        .join('')
        .toUpperCase()
    };

    try {
      const dispatchResult = await triggerNewPreBookingEmailNotification(newAppointment);

      if (dispatchResult.success && dispatchResult.persisted === true) {
        saveLocalClientBookingReceipt(newAppointment);
        onBookingConfirmed(newAppointment);
        setConfirmedAppointment(newAppointment);
        setSubmissionError(null);
        setHasClickedWhatsApp(false);
        setBookingWhatsAppModal(true);
      } else {
        if (dispatchResult.conflict || dispatchResult.code === 'SLOT_UNAVAILABLE' || dispatchResult.code === 'MIN_LEAD_TIME_NOT_MET') {
          setSelectedTime('');
          setPersistedAppointmentId(null);
          setBookingStep(4);
          setSubmissionError(
            dispatchResult.message || 'Este horário acabou de ser reservado. Por favor, escolha outro horário.'
          );
          void refreshAvailability();
        } else {
          setSubmissionError(
            dispatchResult.message || 'Não foi possível confirmar e persistir a reserva na planilha oficial do Espaço. Por favor, tente novamente.'
          );
        }
      }
    } catch (err: any) {
      setSubmissionError(
        err?.message || 'Falha de comunicação ao conectar com o servidor do Espaço. Verifique sua conexão e tente novamente.'
      );
    } finally {
      setIsSubmittingBooking(false);
    }
  };

  return (
    <section ref={wizardSectionRef} className="fixed inset-0 z-[80] overflow-y-auto bg-[#49382E]/60 px-3 py-4 sm:px-6 sm:py-8" id="wizard-agendamento" role="dialog" aria-modal="true" aria-label="Solicitação de agendamento">
      <div className="mx-auto min-h-full w-full max-w-6xl rounded-2xl bg-[#FBF7F2] px-3 py-5 shadow-2xl sm:px-8 sm:py-8 lg:px-12">
        <div className="mb-4 flex justify-end">
          <button type="button" onClick={onClose} aria-label="Fechar agendamento" className="flex min-h-11 items-center gap-2 rounded-full border border-[#E8D9B5] bg-white px-4 py-2 text-sm font-semibold text-[#49382E] hover:bg-[#F7EFEA]"><span aria-hidden="true">×</span> Fechar</button>
        </div>
        {/* Header */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <span className="font-jakarta text-[11px] uppercase tracking-widest text-[#D4AF37] font-bold">
            Reserva em 3 Etapas • Haute Protocol
          </span>
          <h2 className="font-syne text-2xl sm:text-3xl md:text-4xl text-[#49382E] font-bold mt-1">
            Agendamento &amp; Escolha de Horário
          </h2>
          <p className="font-jakarta text-sm text-[#786C63] mt-2 leading-relaxed">
            Selecione seu horário e envie sua solicitação para atendimento privativo no Pontal da Cruz, São Sebastião - SP.
          </p>
        </div>

        {/* 3-Step Progress Ribbon - Compact & Responsive on Mobile */}
        <div className="mb-8 sm:mb-10 p-3 sm:p-5 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 p-1.5 rounded-xl bg-[#FDFBF9] sm:bg-transparent border sm:border-0 border-[#E8D9B5]/40">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#D4AF37] text-[#3C2F00] flex items-center justify-center font-bold font-jakarta text-xs shadow-xs shrink-0">
                1
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[9px] sm:text-[10px] font-jakarta text-[#D4AF37] uppercase tracking-wider font-bold">
                  Procedimento
                </span>
                <span className="text-[11px] sm:text-sm font-jakarta text-[#49382E] truncate font-semibold">
                  {selectedService.title}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 p-1.5 rounded-xl bg-[#FDFBF9] sm:bg-transparent border sm:border-0 border-[#E8D9B5]/40">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#F7EFEA] text-[#49382E] flex items-center justify-center font-bold font-jakarta text-xs shrink-0 border border-[#E8D9B5]">
                2
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[9px] sm:text-[10px] font-jakarta text-[#786C63] uppercase tracking-wider font-bold">
                  Data &amp; Hora
                </span>
                <span className="text-[11px] sm:text-sm font-jakarta text-[#49382E] truncate font-semibold">
                  {selectedDate} • {selectedTime}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 p-1.5 rounded-xl bg-[#FDFBF9] sm:bg-transparent border sm:border-0 border-[#E8D9B5]/40">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#F7EFEA] text-[#786C63] flex items-center justify-center font-bold font-jakarta text-xs shrink-0 border border-[#E8D9B5]">
                3
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[9px] sm:text-[10px] font-jakarta text-[#786C63] uppercase tracking-wider font-bold">
                  {effectivePaymentMode === 'pre_pagamento_100' ? 'Pix (100%)' : 'Sinal (40%)'}
                </span>
                <span className="text-[11px] sm:text-sm font-jakarta text-[#D4AF37] truncate font-semibold">
                  R$ {formatBRL(depositValue)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Blacklist Delinquent Warning Banner */}
        {isInadimplente && (
          <div className="mb-8 p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-300 shadow-md flex items-start gap-4">
            <span className="material-symbols-outlined text-amber-700 text-[28px] shrink-0 mt-0.5">
              gpp_maybe
            </span>
            <div className="flex-1 font-jakarta text-xs leading-relaxed">
              <h4 className="font-syne text-sm sm:text-base font-bold text-amber-900">
                Protocolo Especial de Agendamento Ativado
              </h4>
              <p className="text-amber-800 mt-1">
                Identificamos uma restrição cadastral prévia para o número <strong>{clientPhone}</strong> ({matchedBlacklist?.reason || 'No-show / Pendência'}).
              </p>
              <p className="text-amber-950 mt-1.5 font-semibold">
                Para confirmação deste horário na grade, é exigido o <strong>Pré-pagamento Integral (100% via Pix: R$ {formatBRL(servicePrice)})</strong>.
              </p>
            </div>
          </div>
        )}

        {/* Main 2-Col Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Flow (7 cols) */}
          <div className="lg:col-span-7 space-y-6">
            <div className="flex flex-wrap gap-2" aria-label="Etapas do agendamento">
              {[
                { n: 1, label: 'Procedimento' }, { n: 2, label: 'Seus dados' }, { n: 3, label: 'Data' },
                { n: 4, label: 'Horário' }, { n: 5, label: 'Pagamento' }, { n: 6, label: 'Revisão final' }
              ].map(step => (
                <span key={step.n} className={`rounded-full px-3 py-1.5 text-xs font-semibold border ${bookingStep === step.n ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]' : bookingStep > step.n ? 'bg-[#F7EFEA] text-[#49382E] border-[#E8D9B5]' : 'bg-white text-[#786C63] border-[#E8D9B5]'}`}>
                  {step.n}. {step.label}
                </span>
              ))}
            </div>

            {submissionError && (
              <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs text-left space-y-2 shadow-sm">
                <div className="flex items-center gap-1.5 font-bold text-rose-800">
                  <span className="material-symbols-outlined text-[18px]">error</span>
                  <span>Atenção para concluir seu agendamento</span>
                </div>
                <p className="leading-relaxed text-[11px] text-rose-800">{submissionError}</p>
              </div>
            )}

            {bookingStep === 2 && (
              <div className="p-5 sm:p-7 rounded-2xl bg-white border border-[#E8D9B5] shadow-md space-y-4">
                <h3 className="font-syne text-lg font-semibold text-[#49382E]">1. Informe seu WhatsApp</h3>
                <p className="font-jakarta text-xs text-[#786C63]">
                  Informe seu número com DDD. Se você já tem cadastro no Espaço Angélica, seus dados serão recuperados automaticamente da planilha oficial.
                </p>

                <div>
                  <label className="block text-xs font-semibold text-[#49382E]">
                    WhatsApp com DDD *
                    <div className="relative mt-1">
                      <input
                        required
                        type="tel"
                        value={clientPhone}
                        onChange={e => handlePhoneChange(e.target.value)}
                        onBlur={() => {
                          const digits = clientPhone.replace(/\D/g, '');
                          if (digits.length >= 10 && !isReturningClient && !isLookingUpClient) {
                            performClientLookup(clientPhone);
                          }
                        }}
                        className="w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-sm pr-10"
                        placeholder="(12) 99123-4567"
                      />
                      {isLookingUpClient && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                          <span className="material-symbols-outlined text-[#D4AF37] animate-spin text-[20px]">
                            progress_activity
                          </span>
                        </div>
                      )}
                    </div>
                  </label>
                </div>

                {!isReturningClient && !isLookingUpClient && clientPhone.replace(/\D/g, '').length >= 8 && (
                  <button
                    type="button"
                    onClick={() => performClientLookup(clientPhone)}
                    className="w-full rounded-full border border-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#49382E] hover:bg-[#FBF2D5] transition-colors"
                  >
                    Consultar meu cadastro
                  </button>
                )}

                {clientLookupMessage && !isReturningClient && (
                  <p className="text-xs text-[#786C63]" role="status">
                    {clientLookupMessage}
                  </p>
                )}

                {/* CASO A: Cadastro Completo Recuperado da Coluna Q */}
                {isReturningClient && hasFullNameWithSurname(clientName) && clientBirthDate.trim() && !isManualEdit ? (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[#FBF2D5]/70 border border-[#D4AF37] space-y-3">
                    <div className="flex items-center gap-2 text-[#3C2F00]">
                      <span className="material-symbols-outlined text-[#D4AF37] text-[22px]">verified</span>
                      <h4 className="font-syne font-bold text-base">Olá, {clientName}!</h4>
                    </div>
                    <p className="font-jakarta text-xs text-[#49382E]">
                      Seu cadastro foi localizado com sucesso. Não é necessário preencher seus dados novamente.
                    </p>
                    <div className="text-xs text-[#786C63] space-y-1.5 bg-white/90 p-3.5 rounded-xl border border-[#E8D9B5]">
                      <p className="flex justify-between items-center">
                        <span className="font-semibold text-[#49382E]">Nome:</span>
                        <span>{clientName}</span>
                      </p>
                      <p className="flex justify-between items-center">
                        <span className="font-semibold text-[#49382E]">WhatsApp:</span>
                        <span>{clientPhone}</span>
                      </p>
                      {clientEmail && (
                        <p className="flex justify-between items-center">
                          <span className="font-semibold text-[#49382E]">E-mail:</span>
                          <span>{clientEmail}</span>
                        </p>
                      )}
                      <p className="flex justify-between items-center">
                        <span className="font-semibold text-[#49382E]">Data de Nascimento:</span>
                        <span className="font-bold text-[#49382E]">{formatBirthDateBR(clientBirthDate)}</span>
                      </p>
                    </div>

                    <div className="pt-2 space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSubmissionError(null);
                          setBookingStep(3);
                        }}
                        className="w-full rounded-full bg-[#D4AF37] px-5 py-3 font-bold text-[#3C2F00] shadow-sm hover:brightness-105 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Continuar para escolher a data</span>
                        <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                      </button>
                      <div className="text-center">
                        <button
                          type="button"
                          onClick={() => setIsManualEdit(true)}
                          className="text-[11px] text-[#786C63] hover:text-[#49382E] underline underline-offset-2 transition-colors cursor-pointer"
                        >
                          Deseja alterar algum dado cadastrado? Clique aqui
                        </button>
                      </div>
                    </div>
                  </div>
                ) : isReturningClient && hasFullNameWithSurname(clientName) && !clientBirthDate.trim() && !isManualEdit ? (
                  /* CASO B: Cadastro Parcial (Nome encontrado, mas Data de Nascimento ausente na Coluna Q) */
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                      <span className="material-symbols-outlined text-[18px] shrink-0 text-amber-700">info</span>
                      <div>
                        <strong>Olá, {clientName}!</strong> Localizamos seu cadastro. Para concluir seu agendamento, por favor informe apenas sua data de nascimento.
                      </div>
                    </div>

                    <label className="block text-xs font-semibold text-[#49382E]">
                      Nome completo
                      <input
                        value={clientName}
                        readOnly
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-medium cursor-not-allowed opacity-90"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-[#49382E]">
                      E-mail (opcional)
                      <input
                        type="email"
                        value={clientEmail}
                        onChange={e => setClientEmail(e.target.value)}
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                        placeholder="voce@exemplo.com"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-[#49382E]">
                      Data de nascimento *
                      <input
                        required
                        type="date"
                        max={toDateKey(today)}
                        value={clientBirthDate}
                        onChange={e => setClientBirthDate(e.target.value)}
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => {
                        if (!clientBirthDate.trim()) {
                          setSubmissionError('Por favor informe sua data de nascimento para continuar.');
                          return;
                        }
                        setSubmissionError(null);
                        setBookingStep(3);
                      }}
                      className="w-full rounded-full bg-[#D4AF37] px-5 py-3 font-bold text-[#3C2F00] shadow-sm hover:brightness-105 active:scale-98 transition-all cursor-pointer"
                    >
                      Continuar para escolher a data
                    </button>
                  </div>
                ) : (
                  /* CASO C: Novo Cadastro ou Modo de Edição */
                  <div className="space-y-4">
                    {isReturningClient && clientName.trim() && !hasFullNameWithSurname(clientName) && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                        <span className="material-symbols-outlined text-[18px] shrink-0 text-amber-700">info</span>
                        <span>
                          Identificamos seu telefone, mas seu cadastro está apenas com o primeiro nome. Por favor, complete seu <strong>nome e sobrenome</strong> abaixo.
                        </span>
                      </div>
                    )}
                    <label className="block text-xs font-semibold text-[#49382E]">
                      Nome e sobrenome *
                      <input
                        required
                        value={clientName}
                        onChange={e => setClientName(e.target.value)}
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                        placeholder="Ex.: Maria Silva"
                      />
                      <span className="mt-1 block text-[11px] font-normal text-[#786C63]">
                        Obrigatório informar primeiro nome e sobrenome para evitar confusão na agenda.
                      </span>
                    </label>
                    <label className="block text-xs font-semibold text-[#49382E]">
                      E-mail (opcional)
                      <input
                        type="email"
                        value={clientEmail}
                        onChange={e => setClientEmail(e.target.value)}
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                        placeholder="voce@exemplo.com"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-[#49382E]">
                      Data de nascimento *
                      <input
                        required
                        type="date"
                        max={toDateKey(today)}
                        value={clientBirthDate}
                        onChange={e => setClientBirthDate(e.target.value)}
                        className="mt-1 w-full px-3.5 py-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                      />
                    </label>

                    <div className="space-y-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (!clientName.trim() || !clientPhone.trim() || !clientBirthDate.trim()) {
                            setSubmissionError('Preencha o nome e sobrenome, o WhatsApp e a data de nascimento para continuar.');
                            return;
                          }
                          if (!hasFullNameWithSurname(clientName)) {
                            setSubmissionError(FULL_NAME_REQUIRED_ERROR);
                            return;
                          }
                          setSubmissionError(null);
                          setBookingStep(3);
                        }}
                        className="w-full rounded-full bg-[#D4AF37] px-5 py-3 font-bold text-[#3C2F00] shadow-sm hover:brightness-105 active:scale-98 transition-all cursor-pointer"
                      >
                        Continuar para escolher a data
                      </button>

                      {isManualEdit && isReturningClient && (
                        <div className="text-center">
                          <button
                            type="button"
                            onClick={() => setIsManualEdit(false)}
                            className="text-[11px] text-[#786C63] hover:text-[#49382E] underline underline-offset-2 transition-colors cursor-pointer"
                          >
                            Voltar para o cadastro identificado
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {bookingStep === 1 && (
              <div className="p-5 sm:p-7 rounded-2xl bg-white border border-[#E8D9B5] shadow-md space-y-5">
                <div>
                  <span className="font-jakarta text-[10px] uppercase tracking-widest font-bold text-[#D4AF37]">Etapa 1 · Procedimento escolhido</span>
                  <h3 className="mt-1 font-syne text-lg font-semibold text-[#49382E]">Seu procedimento</h3>
                  <p className="mt-1 text-xs text-[#786C63]">Você já escolheu este serviço na Vitrine. Não é necessário selecioná-lo novamente.</p>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-4">
                  {selectedService.imageUrl && (
                    <img src={selectedService.imageUrl} alt={selectedService.title} className="h-16 w-16 shrink-0 rounded-xl border border-[#E8D9B5] object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <strong className="block font-syne text-base text-[#49382E]">{selectedService.title}</strong>
                    <span className="mt-1 block text-xs text-[#786C63]">{selectedService.duration} · {selectedService.priceFormatted}</span>
                  </div>
                </div>

                {/* Professional Selection */}
                <div className="rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="font-syne text-sm font-semibold text-[#49382E]">
                        {eligibleProfessionals.length > 1 ? 'Escolha a Profissional' : 'Profissional Responsável'}
                      </h4>
                      <p className="mt-0.5 text-[11px] text-[#786C63]">
                        {eligibleProfessionals.length > 1
                          ? 'Selecione com qual profissional do Espaço deseja agendar. A agenda de horários será atualizada automaticamente.'
                          : 'Este procedimento é realizado exclusivamente por esta especialista.'}
                      </p>
                    </div>
                  </div>
                  <div className={`grid gap-2.5 ${eligibleProfessionals.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                    {eligibleProfessionals.map(prof => {
                      const isChosen = selectedProfessional.id === prof.id;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => {
                            setSelectedProfessionalId(prof.id);
                            setSelectedTime('');
                            setSubmissionError(null);
                          }}
                          className={`p-3 rounded-xl border text-left transition-all flex items-start gap-3 cursor-pointer ${
                            isChosen
                              ? 'bg-[#FFFFFF] border-[#D4AF37] ring-2 ring-[#D4AF37]/30 shadow-xs'
                              : 'bg-[#FFFFFF]/70 border-[#E8D9B5] hover:border-[#D4AF37]/60'
                          }`}
                        >
                          {prof.photoUrl ? (
                            <img
                              src={prof.photoUrl}
                              alt={prof.name}
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-full shrink-0 object-cover border-2 border-[#E8D9B5] shadow-xs bg-[#F7EFEA]"
                            />
                          ) : (
                            <span
                              className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center text-white font-syne font-bold text-xs shadow-xs"
                              style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                            >
                              {getProfessionalShortName(prof).slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <strong className="font-syne text-sm text-[#49382E] truncate">{prof.name}</strong>
                              {isChosen && (
                                <span className="material-symbols-outlined text-[#D4AF37] text-[18px] shrink-0">check_circle</span>
                              )}
                            </div>
                            <span className="block text-[11px] text-[#786C63] truncate">{prof.role}</span>
                            {prof.bio && (
                              <span className="block text-[10px] text-[#786C63]/90 mt-0.5 line-clamp-2">{prof.bio}</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                {supportsAddons ? (
                  <div className="rounded-xl border border-[#E8D9B5] bg-[#FBF7F2] p-4 space-y-3">
                    <div>
                      <h4 className="font-syne text-sm font-semibold text-[#49382E]">Personalize seu procedimento ou monte seu combo</h4>
                      <p className="mt-1 text-xs text-[#786C63]">Adicione outros procedimentos ou acabamentos no mesmo agendamento. Os valores e a duração total são somados automaticamente.</p>
                    </div>
                    <div className="relative">
                      <button type="button" aria-expanded={showAdditionalServices} onClick={() => setShowAdditionalServices(value => !value)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#D4AF37] bg-white px-4 py-3 text-left text-sm font-semibold text-[#49382E] cursor-pointer">
                        <span>{additionalServices.length ? `${additionalServices.length} procedimento(s) adicional(is) selecionado(s)` : 'Adicionar mais procedimentos / acabamentos (opcional)'}</span>
                        <span className={`transition-transform ${showAdditionalServices ? 'rotate-180' : ''}`}>▾</span>
                      </button>
                      {showAdditionalServices && (
                        <div className="absolute left-0 right-0 top-full z-30 mt-2 max-h-96 overflow-y-auto rounded-xl border border-[#E8D9B5] bg-white p-3 shadow-xl space-y-3">
                          <div className="space-y-2">
                            <p className="text-xs text-[#786C63]">Marque todas as opções desejadas para somar no mesmo horário:</p>
                            <div className="relative">
                              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[17px] text-[#9A7410]">
                                search
                              </span>
                              <input
                                type="text"
                                value={additionalSearchQuery}
                                onChange={e => setAdditionalSearchQuery(e.target.value)}
                                placeholder="Buscar procedimento (ex.: Pedicure, Axilas, Gel...)"
                                aria-label="Buscar procedimento adicional"
                                className="w-full rounded-full border border-[#D4AF37] bg-[#FDFBF9] pl-9 pr-9 py-2 text-xs text-[#49382E] outline-none focus:ring-2 focus:ring-[#D4AF37]/30"
                              />
                              {additionalSearchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setAdditionalSearchQuery('')}
                                  aria-label="Limpar busca de procedimento"
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#E8D9B5]/70 hover:bg-[#E8D9B5] text-[#49382E] flex items-center justify-center cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[14px]">close</span>
                                </button>
                              )}
                            </div>
                          </div>
                          {filteredFinishingAddons.length > 0 && (
                            <div>
                              <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7410] pb-1 border-b border-[#E8D9B5]">
                                Acabamentos e Decorações (+30 min cada)
                              </div>
                              {filteredFinishingAddons.map(service => (
                                <label key={service.id} className="flex cursor-pointer items-start gap-3 border-b border-[#E8D9B5] py-3 text-xs last:border-0">
                                  <input type="checkbox" checked={additionalServiceIds.includes(service.id)} onChange={event => setAdditionalServiceIds(current => event.target.checked ? normalizeAdditionalServiceIds([...current, service.id], selectedService.id, addons) : current.filter(id => id !== service.id))} className="mt-0.5 h-4 w-4 accent-[#D4AF37]" />
                                  <span className="min-w-0 flex-1">
                                    <span className="block font-semibold text-[#49382E]">{service.title}</span>
                                    <span className="block text-[11px] text-[#786C63]">+{service.durationMinutes || 30} min no atendimento</span>
                                  </span>
                                  <strong className="whitespace-nowrap text-[#49382E]">{service.priceFormatted}</strong>
                                </label>
                              ))}
                            </div>
                          )}
                          {filteredComboServices.length > 0 && (
                            <div>
                              <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7410] pb-1 border-b border-[#E8D9B5]">
                                Todos os Procedimentos • Monte seu Combo (A–Z)
                              </div>
                              {filteredComboServices.map(service => {
                                const parsedDur = parseDurationMinutes(service.duration);
                                const formattedDur = formatDurationMinutes(parsedDur) || service.duration;
                                return (
                                  <label key={service.id} className="flex cursor-pointer items-start gap-3 border-b border-[#E8D9B5] py-3 text-xs last:border-0">
                                    <input type="checkbox" checked={additionalServiceIds.includes(service.id)} onChange={event => setAdditionalServiceIds(current => event.target.checked ? normalizeAdditionalServiceIds([...current, service.id], selectedService.id, addons) : current.filter(id => id !== service.id))} className="mt-0.5 h-4 w-4 accent-[#D4AF37]" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block font-semibold text-[#49382E]">{service.title}</span>
                                      {formattedDur && (
                                        <span className="block text-[11px] text-[#786C63]">+{formattedDur} no atendimento</span>
                                      )}
                                    </span>
                                    <strong className="whitespace-nowrap text-[#49382E]">{service.priceFormatted}</strong>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                          {filteredFinishingAddons.length === 0 && filteredComboServices.length === 0 && (
                            <p className="py-3 text-center text-xs text-[#786C63]">Nenhum procedimento encontrado para essa busca.</p>
                          )}
                          <button type="button" onClick={() => setShowAdditionalServices(false)} className="mt-1 w-full rounded-full bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#3C2F00]">Concluir seleção</button>
                        </div>
                      )}
                    </div>
                    {additionalServices.length > 0 && (
                      <div className="space-y-2 border-t border-[#E8D9B5] pt-3">
                        {additionalServices.map(service => (
                          <div key={service.id} className="flex justify-between gap-2 text-xs text-[#49382E]">
                            <span>{service.title}</span><strong>{service.priceFormatted}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#786C63]">Este serviço não possui opções adicionais nesta etapa. Você pode continuar diretamente.</p>
                )}
                <div className="rounded-xl bg-[#FDFBF9] p-4 flex items-center justify-between gap-4">
                  <div>
                    <span className="block text-[10px] uppercase tracking-wider text-[#786C63]">Total atual</span>
                    <strong className="font-syne text-lg text-[#49382E]">R$ {formatBRL(servicePrice)}</strong>
                    <span className="block text-[10px] text-[#786C63]">
                      Sinal de 40%: R$ {formatBRL(standardDeposit)}
                      {isDurationValid && procedureDuration.formatted ? ` • Duração total: ${procedureDuration.formatted}` : ''}
                    </span>
                  </div>
                  <button type="button" disabled={!isDurationValid} onClick={() => { if (!isDurationValid) return; setSubmissionError(null); setBookingStep(2); }} className="rounded-full bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#3C2F00] disabled:cursor-not-allowed disabled:opacity-50">
                    Continuar para seus dados
                  </button>
                </div>
              </div>
            )}

            {/* Panel 1: Data e Horário */}
            <div className={`p-5 sm:p-7 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-md space-y-5 ${bookingStep === 3 || bookingStep === 4 ? '' : 'hidden'}`}>
              <div className="flex items-center justify-between pb-3 border-b border-[#E8D9B5]">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#D4AF37]">calendar_today</span>
                  <h3 className="font-syne text-lg text-[#49382E] font-semibold">
                    1. Escolha a Data
                  </h3>
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FDFBF9] border border-[#E8D9B5] font-jakarta text-[11px] font-semibold text-[#49382E]">
                    {selectedProfessional.photoUrl ? (
                      <img
                        src={selectedProfessional.photoUrl}
                        alt={selectedProfessional.name}
                        referrerPolicy="no-referrer"
                        className="w-4 h-4 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: selectedProfessional.avatarColor || '#D4AF37' }} />
                    )}
                    Agenda: {getProfessionalShortName(selectedProfessional)}
                  </span>
                </div>
              </div>

              {/* Dynamic calendar: today through four months ahead */}
              <div className={`space-y-3 ${bookingStep === 3 ? '' : 'hidden'}`}>
                <div className="flex items-center justify-between gap-3">
                  <button type="button" aria-label="Mês anterior" disabled={monthOffset <= 0}
                    onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1))}
                    className="rounded-lg border border-[#E8D9B5] px-3 py-2 disabled:opacity-30 disabled:cursor-not-allowed">‹</button>
                  <h4 className="font-syne font-semibold capitalize text-[#49382E]">{monthLabel}</h4>
                  <button type="button" aria-label="Próximo mês" disabled={monthOffset >= 4}
                    onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1))}
                    className="rounded-lg border border-[#E8D9B5] px-3 py-2 disabled:opacity-30 disabled:cursor-not-allowed">›</button>
                </div>
                <div className="grid grid-cols-7 gap-1.5 text-center">
                  {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(day => (
                    <span key={day} className="py-1 text-[10px] font-semibold text-[#786C63]">{day}</span>
                  ))}
                  {calendarCells.map((day, index) => {
                    if (day === null) return <span key={`blank-${index}`} />;
                    const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day);
                    const key = toDateKey(date);
                    const past = isPastDate(date);
                    const unavailable = isDateUnavailable(date);
                    const selected = selectedDate === key;
                    const disabled = past || unavailable;
                    return (
                      <button key={key} type="button" disabled={disabled}
                        aria-label={dateLabel(date)} aria-pressed={selected}
                        onClick={() => { setSelectedDate(key); setSelectedTime(''); void refreshAvailability(); }}
                        className={`min-h-10 rounded-lg border text-xs font-semibold transition-colors ${disabled ? 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed' : selected ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]' : 'bg-[#FDFBF9] text-[#49382E] border-[#E8D9B5] hover:border-[#D4AF37]'}`}>
                        {day}
                      </button>
                    );
                  })}
                </div>
                <p className="font-jakarta text-[11px] text-[#786C63]">Selecione uma data disponível. A agenda mostra o mês atual e até quatro meses à frente.</p>

                {upcomingAvailableDates.length > 0 && selectedProfessional.id !== OWNER_PROFESSIONAL_ID && (
                  <div className="rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-3 space-y-2">
                    <span className="block font-jakarta text-[11px] font-bold text-[#49382E]">
                      Próximas datas disponíveis com {getProfessionalShortName(selectedProfessional)}:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {upcomingAvailableDates.map(dateKey => {
                        const isPicked = selectedDate === dateKey;
                        return (
                          <button
                            key={dateKey}
                            type="button"
                            onClick={() => {
                              setSelectedDate(dateKey);
                              setSelectedTime('');
                              const [ny, nm] = dateKey.split('-').map(Number);
                              if (ny && nm) setVisibleMonth(new Date(ny, nm - 1, 1));
                              void refreshAvailability();
                            }}
                            className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                              isPicked
                                ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]'
                                : 'bg-white text-[#49382E] border-[#E8D9B5] hover:border-[#D4AF37]'
                            }`}
                          >
                            {formatIsoDateWithWeekdayBR(dateKey)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isDurationValid && upcomingAvailableDates.length === 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 space-y-2.5 text-center">
                    <div className="flex items-center justify-center gap-1.5 font-syne text-sm font-bold text-amber-950">
                      <span className="material-symbols-outlined text-[19px] text-amber-700">calendar_clock</span>
                      <span>
                        Sem horários liberados online com {getProfessionalShortName(selectedProfessional)} no momento
                      </span>
                    </div>
                    <p className="font-jakarta text-xs text-amber-900 leading-relaxed">
                      A agenda online de <strong>{selectedProfessional.name}</strong> ainda não possui horários disponíveis para este procedimento
                      {procedureDuration.formatted ? ` (${procedureDuration.formatted})` : ''}.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      {eligibleProfessionals
                        .filter(p => p.id !== selectedProfessional.id)
                        .map(altProf => (
                          <button
                            key={altProf.id}
                            type="button"
                            onClick={() => {
                              setSelectedProfessionalId(altProf.id);
                              setSelectedTime('');
                              setSubmissionError(null);
                            }}
                            className="px-4 py-2 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold cursor-pointer"
                          >
                            Ver horários com {getProfessionalShortName(altProf)}
                          </button>
                        ))}
                      {String(studioWhatsApp || '').replace(/\D/g, '').length >= 10 && (
                        <a
                          href={`https://wa.me/${String(studioWhatsApp || '').replace(/\D/g, '').startsWith('55') ? String(studioWhatsApp || '').replace(/\D/g, '') : `55${String(studioWhatsApp || '').replace(/\D/g, '')}`}?text=${encodeURIComponent(`Olá! Gostaria de verificar horários disponíveis com ${selectedProfessional.name} para ${selectedService.title}.`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-4 py-2 rounded-full bg-white border border-amber-400 text-amber-950 hover:bg-amber-100 font-jakarta text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <span className="material-symbols-outlined text-[15px]">chat</span>
                          <span>Consultar pelo WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {<div className="flex flex-wrap gap-2 pt-2"><button type="button" onClick={() => { setSelectedTime(''); setBookingStep(1); setShowAddAnotherPrompt(false); setShowAdditionalServices(false); }} className="rounded-full border border-[#D4AF37] px-4 py-2.5 text-xs font-bold text-[#49382E] hover:bg-[#FBF2D5]">← Voltar aos procedimentos</button><button type="button" onClick={() => { setSelectedTime(''); setBookingStep(3); }} className="rounded-full border border-[#E8D9B5] px-4 py-2.5 text-xs font-semibold text-[#786C63] hover:bg-[#FDFBF9]">Escolher outra data</button></div>
              /* Time Slots Section */}
              {bookingStep === 4 && <div className="pt-3 border-t border-[#E8D9B5] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-jakarta text-xs text-[#786C63] font-medium block">
                      Horários Disponíveis para {selectedDate}:
                    </span>
                    <span className="font-jakarta text-[11px] text-[#8E7B6E] block mt-0.5">
                      {requiredLeadMinutes > 0
                        ? `Antecedência mínima de ${requiredLeadMinutes} minutos para agendamentos online.`
                        : 'Agendamento direto liberado para horários futuros de hoje.'}
                    </span>
                  </div>
                  <span className="font-jakarta text-[10px] text-[#D4AF37] font-semibold shrink-0">
                    {isDateBlocked(selectedDate)
                      ? '0 horários abertos (Data Bloqueada)'
                      : `${generatedTimeSlots.filter(s => s.status === 'disponivel' && s.active && !isSlotUnavailable(s.time)).length} horários abertos`}
                  </span>
                </div>

                {selectedDateOverride && selectedDateOverride.isOpen && selectedDateOverride.intervals.length > 0 && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#FBF2D5]/70 border border-[#D4AF37]/60 text-[11px] font-jakarta text-[#49382E] flex items-center gap-2">
                    <span className="material-symbols-outlined text-[16px] text-[#D4AF37] shrink-0">event_available</span>
                    <span>
                      <strong>Horário especial{selectedDateOverride.label ? ` (${selectedDateOverride.label})` : ''}:</strong>{' '}
                      {formatDateOverrideIntervals(selectedDateOverride.intervals)}
                    </span>
                  </div>
                )}

                {!isDateBlocked(selectedDate) && generatedTimeSlots.filter(s => s.active && s.status === 'disponivel' && !isSlotUnavailable(s.time)).length === 0 ? (
                  <div className="rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-4 text-center space-y-2">
                    <p className="font-jakarta text-sm font-semibold text-[#49382E]">Não há horários disponíveis nesta data.</p>
                    <p className="font-jakarta text-xs text-[#786C63]">{nextAvailableSuggestion?.sameDate ? 'Este horário não está disponível. Podemos sugerir outro horário nesta mesma data:' : 'Não encontramos outro horário livre nesta data. Podemos sugerir a próxima data disponível:'}</p>
                    {nextAvailableSuggestion ? (
                      <div className="rounded-lg bg-white border border-[#E8D9B5] p-3 space-y-1">
                        <p className="font-jakarta text-sm font-bold text-[#49382E]">{nextAvailableSuggestion.label}</p>
                        <p className="font-jakarta text-sm text-[#786C63]">às <strong>{nextAvailableSuggestion.time}</strong></p>
                        <button type="button" onClick={() => { setSelectedDate(nextAvailableSuggestion.date); setSelectedTime(nextAvailableSuggestion.time); const [ny, nm] = nextAvailableSuggestion.date.split('-').map(Number); setVisibleMonth(new Date(ny, (nm || 1) - 1, 1)); setSubmissionError(null); }} className="mt-2 rounded-full bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#3C2F00]">Escolher {nextAvailableSuggestion.time}</button>
                      </div>
                    ) : <p className="font-jakarta text-xs text-[#786C63]">Não encontramos horários configurados nos próximos 120 dias. Entre em contato com o Espaço para combinar um horário.</p>}
                    <button type="button" onClick={() => { setSelectedTime(''); setBookingStep(3); }} className="rounded-full border border-[#D4AF37] px-4 py-2 text-xs font-bold text-[#49382E]">Ver outras datas</button>
                  </div>
                ) : isDateBlocked(selectedDate) ? (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-center space-y-2">
                    <div className="flex items-center justify-center gap-1.5 text-red-700 font-syne text-xs sm:text-sm font-bold">
                      <span className="material-symbols-outlined text-[18px]">event_busy</span>
                      <span>Esta data não está disponível para atendimentos com {getProfessionalShortName(selectedProfessional)}</span>
                    </div>
                    <p className="font-jakarta text-[11px] text-red-600">
                      Por favor, selecione outra data disponível no calendário para prosseguir com seu agendamento.
                    </p>
                    <button
                      type="button"
                      onClick={() => { setSelectedTime(''); setBookingStep(3); }}
                      className="rounded-full border border-red-300 bg-white px-4 py-1.5 text-xs font-bold text-red-800 hover:bg-red-100 cursor-pointer"
                    >
                      Escolher outra data
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
                    {generatedTimeSlots.map(slot => {
                      const blockedByMinLead = isSlotBlockedByMinLeadTime(slot.time);
                      const isBlocked = slot.status === 'bloqueado' || slot.status === 'autoclave' || slot.status === 'almoco' || blockedByMinLead || isSlotUnavailable(slot.time);
                      const isSelected = selectedTime === slot.time && !isBlocked;

                      return (
                        <button
                          key={slot.id}
                          type="button"
                          disabled={isBlocked}
                          onClick={() => setSelectedTime(slot.time)}
                          className={`p-2 sm:p-2.5 rounded-xl border text-center transition-all min-h-[48px] flex flex-col items-center justify-center active:scale-95 ${
                            isBlocked
                              ? 'bg-[#F7EFEA] border-rose-200 text-[#786C63]/50 cursor-not-allowed'
                              : isSelected
                              ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] font-bold shadow-xs cursor-pointer'
                              : 'bg-[#FDFBF9] border-[#E8D9B5] text-[#49382E] hover:border-[#D4AF37]/50 cursor-pointer'
                          }`}
                          title={slot.note || (isBlocked ? (blockedByMinLead ? (requiredLeadMinutes > 0 ? `Antecedência mínima de ${requiredLeadMinutes} minutos` : 'Horário já passou') : (isSlotUnavailable(slot.time) ? 'Horário Ocupado' : 'Horário Bloqueado')) : 'Horário Disponível')}
                        >
                          <span className="font-syne text-sm font-bold block">{slot.time}</span>
                          <span className="text-[10px] block font-jakarta truncate max-w-full px-1">
                            {isBlocked ? (slot.note?.slice(0, 10) || (blockedByMinLead ? (requiredLeadMinutes > 0 ? `Mín. ${requiredLeadMinutes}m` : 'Passou') : (isSlotUnavailable(slot.time) ? 'Ocupado' : 'Bloqueado'))) : 'Disponível'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>}
              {selectedTime && isDurationValid && procedureDuration.totalMinutes && (
                <div className="p-3.5 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] text-xs text-[#49382E] flex items-center justify-between shadow-xs">
                  <div>
                    <span className="block font-semibold">Horário selecionado:</span>
                    <span className="text-[#D4AF37] font-bold text-sm">{selectedTime} às {calculateEndTime(selectedTime, procedureDuration.totalMinutes)}</span>
                  </div>
                  <span className="font-semibold text-xs px-2.5 py-1 rounded-full bg-[#FFFFFF] border border-[#E8D9B5]">{procedureDuration.formatted}</span>
                </div>
              )}
              {!isDurationValid && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium">
                  ⚠️ {procedureDuration.error || OFFICIAL_DURATION_MISSING_ERROR}
                </div>
              )}
              {bookingStep === 3 && (
                <button
                  type="button"
                  disabled={!isDurationValid || !isSelectedDateBookable}
                  onClick={() => {
                    if (!isDurationValid || !isSelectedDateBookable) {
                      setSubmissionError(`Não há horários disponíveis para ${getProfessionalShortName(selectedProfessional)} na data selecionada. Escolha uma data disponível ou outra profissional.`);
                      return;
                    }
                    setSubmissionError(null);
                    setSelectedTime('');
                    void refreshAvailability();
                    setBookingStep(4);
                  }}
                  className="w-full rounded-full bg-[#D4AF37] disabled:opacity-50 disabled:cursor-not-allowed px-5 py-3 font-bold text-[#3C2F00]"
                >
                  Continuar para escolher o horário
                </button>
              )}
              {bookingStep === 4 && <button type="button" disabled={!isDurationValid} onClick={() => { if (!isDurationValid) { setSubmissionError(procedureDuration.error || OFFICIAL_DURATION_MISSING_ERROR); return; } if (selectedTime && isSlotBlockedByMinLeadTime(selectedTime, selectedDate)) { setSelectedTime(''); setSubmissionError(leadTimeErrorMessage); return; } if (!selectedTime || isSlotUnavailable(selectedTime) || isDateBlocked(selectedDate)) { setSubmissionError('Esse horário não está disponível. Por favor, escolha outro horário ou outra data.'); return; } setSubmissionError(null); setBookingStep(5); }} className="w-full rounded-full bg-[#D4AF37] disabled:opacity-50 disabled:cursor-not-allowed px-5 py-3 font-bold text-[#3C2F00]">Continuar para revisão</button>}
            </div>


            {/* Panel 3: Dados da Cliente */}
            <div className="hidden">
              <div className="flex items-center gap-2 pb-3 border-b border-[#E8D9B5]">
                <span className="material-symbols-outlined text-[#D4AF37]">person</span>
                <h3 className="font-syne text-lg text-[#49382E] font-semibold">
                  3. Dados Pessoais &amp; Anamnese
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 font-jakarta text-xs">
                <div>
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">Nome Completo *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Vanessa Lima"
                    value={clientName}
                    onChange={e => setClientName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">WhatsApp com DDD *</label>
                  <input
                    type="tel"
                    required
                    placeholder="Ex: (12) 99123-4567"
                    value={clientPhone}
                    onChange={e => setClientPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">E-mail (para confirmação via Gmail)</label>
                  <input
                    type="email"
                    placeholder="seu.email@exemplo.com"
                    value={clientEmail}
                    onChange={e => setClientEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">Instagram (opcional)</label>
                  <input
                    type="text"
                    placeholder="@seu.perfil"
                    value={clientInstagram}
                    onChange={e => setClientInstagram(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">Condição Atual das Unhas</label>
                  <select
                    value={nailCondition}
                    onChange={e => setNailCondition(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px]"
                  >
                    <option value="Unhas naturais sem nenhum produto">Unhas naturais sem produto</option>
                    <option value="Alongamento de outro profissional (requer remoção)">Alongamento de outro espaço</option>
                    <option value="Unhas roídas ou muito curtas">Unhas roídas ou muito curtas</option>
                    <option value="Unhas com gel / blindagem atual">Unhas com gel / blindagem atual</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[#49382E] font-medium mb-1 text-xs">Observações ou Preferências de Nail Art</label>
                  <textarea
                    rows={2}
                    placeholder="Alguma alergia a esmaltes, formato preferido (Almond, Bailarina, Quadrada) ou referência de foto..."
                    value={clientNotes}
                    onChange={e => setClientNotes(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[70px]"
                  />
                </div>
              </div>
            </div>

            {/* Panel 4: Escolha de Pagamento Pix (Sinal vs Pré-pagamento Total) */}
            <div className={`p-5 sm:p-7 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-md relative overflow-hidden ${bookingStep === 5 ? '' : 'hidden'}`}>
              <div className="flex items-start justify-between gap-4 mb-4">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#D4AF37] text-[26px]">
                    payments
                  </span>
                  <div>
                    <h3 className="font-syne text-lg sm:text-xl text-[#49382E] font-semibold">
                      Opções de Pré-pagamento via Pix
                    </h3>
                    <p className="font-jakarta text-xs text-[#786C63]">
                      Escolha como deseja garantir sua vaga no Espaço privativo
                    </p>
                  </div>
                </div>

                <span className="px-3 py-1 rounded-full bg-[#FBF2D5] text-[#3C2F00] font-jakarta text-xs font-bold shrink-0 border border-[#E8D9B5]">
                  Pix Banco Central
                </span>
              </div>

              {/* Payment Mode Selector Tabs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5 font-jakarta text-xs">
                {/* Option A: Sinal Padrão (40%) */}
                <button
                  type="button"
                  disabled={isInadimplente}
                  onClick={() => setPaymentMode('sinal_40')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    effectivePaymentMode === 'sinal_40'
                      ? 'bg-[#FDFBF9] border-[#D4AF37] shadow-xs ring-1 ring-[#D4AF37]'
                      : isInadimplente
                      ? 'bg-[#F7EFEA] border-[#E8D9B5]/40 opacity-30 cursor-not-allowed'
                      : 'bg-[#FFFFFF] border-[#E8D9B5] hover:border-[#D4AF37]/40 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-syne text-sm font-bold text-[#49382E]">Sinal (40%)</span>
                    <span className="font-bold text-[#D4AF37] text-base">R$ {formatBRL(standardDeposit)}</span>
                  </div>
                  <p className="text-[#786C63] leading-relaxed">
                    Garante a vaga e é descontado do valor total no dia do atendimento. Saldo restante: <strong>R$ {formatBRL(standardBalance)}</strong>.
                  </p>
                  {isInadimplente && (
                    <span className="text-[10px] text-red-500 font-bold block mt-1">
                      Indisponível para números com restrição
                    </span>
                  )}
                </button>

                {/* Option B: Pré-pagamento Total 100% Pix */}
                <button
                  type="button"
                  onClick={() => setPaymentMode('pre_pagamento_100')}
                  className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                    effectivePaymentMode === 'pre_pagamento_100'
                      ? 'bg-[#FDFBF9] border-[#D4AF37] shadow-xs ring-1 ring-[#D4AF37]'
                      : 'bg-[#FFFFFF] border-[#E8D9B5] hover:border-[#D4AF37]/40'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-syne text-sm font-bold text-[#49382E]">Pré-pagamento Total (100%)</span>
                    <span className="font-bold text-[#D4AF37] text-base">
                      R$ {formatBRL(fullPrepayment)}
                    </span>
                  </div>
                  <p className="text-[#786C63] leading-relaxed">
                    Procedimento quitado com prioridade VIP. Chegue ao Espaço sem preocupações financeiras adicionais ao final.
                  </p>
                </button>
              </div>

              {/* Pix via WhatsApp Box (Pix key is never displayed on the public page) */}
              <div className="p-4 rounded-xl bg-[#F7EFEA] border border-[#E8D9B5] space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-[#FFFFFF] flex items-center justify-center text-[#25D366] border border-[#E8D9B5] shrink-0 shadow-xs">
                    <span className="material-symbols-outlined text-[24px]">chat</span>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h4 className="font-syne text-sm font-bold text-[#49382E]">
                      Solicite a chave Pix pelo WhatsApp
                    </h4>
                    <p className="font-jakarta text-xs text-[#786C63] leading-relaxed">
                      Por segurança, a chave Pix não é exibida nesta página. Primeiro finalize seu agendamento na próxima etapa e, em seguida, toque no botão do WhatsApp para pedir a chave Pix oficial e enviar o comprovante.
                    </p>
                    <p className="font-jakarta text-xs text-[#49382E] pt-1">
                      Valor a transferir ({effectivePaymentMode === 'pre_pagamento_100' ? 'Pré-pagamento 100%' : 'Sinal 40%'}):{' '}
                      <strong className="text-[#9A7410] text-sm">R$ {formatBRL(depositValue)}</strong>
                    </p>
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => { setSubmissionError(null); setBookingStep(6); }} className="mt-4 w-full rounded-full bg-[#D4AF37] px-5 py-3 font-bold text-[#3C2F00] hover:brightness-105 cursor-pointer">Continuar para revisão final</button>
            </div>

            {/* Final review: nothing is sent to the server until the customer confirms below. */}
            {bookingStep === 6 && (
              <div className="p-5 sm:p-7 rounded-2xl bg-white border-2 border-[#D4AF37] shadow-md space-y-4">
                <div>
                  <span className="font-jakarta text-[10px] uppercase tracking-widest font-bold text-[#D4AF37]">Etapa final · Falta só 1 clique para salvar</span>
                  <h3 className="mt-1 font-syne text-lg font-semibold text-[#49382E]">Revise e confirme seu agendamento</h3>
                  <p className="mt-1 text-xs text-[#786C63]">Confira a data e o horário abaixo e clique em <strong>“Confirmar &amp; Salvar Agendamento”</strong>. Depois de salvo, abrirá o botão do WhatsApp para pedir a chave Pix.</p>
                </div>
                <div className="rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] p-4 space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-3"><span className="text-[#786C63]">Profissional</span><strong className="text-right text-[#49382E]">{selectedProfessional.name}</strong></div>
                  <div className="flex items-center justify-between gap-3"><span className="text-[#786C63]">Serviço</span><strong className="text-right text-[#49382E]">{selectedService.title}</strong></div>
                  {additionalServices.length > 0 && <div className="flex items-start justify-between gap-3"><span className="text-[#786C63]">Adicionais</span><strong className="text-right text-[#49382E]">{additionalServices.map(item => item.title).join(', ')}</strong></div>}
                  <div className="flex items-center justify-between gap-3"><span className="text-[#786C63]">Data</span><strong className="text-[#49382E]">{formatBookingDateBR(selectedDate)}</strong></div>
                  <div className="flex items-center justify-between gap-3"><span className="text-[#786C63]">Horário</span><strong className="text-lg text-[#49382E]">{selectedTime}</strong></div>
                  <div className="flex items-center justify-between gap-3 border-t border-[#E8D9B5] pt-3"><span className="text-[#786C63]">Total</span><strong className="text-[#49382E]">R$ {formatBRL(servicePrice)}</strong></div>
                  <div className="flex items-center justify-between gap-3 text-xs"><span className="text-[#786C63]">{effectivePaymentMode === 'pre_pagamento_100' ? 'Pré-pagamento (100%)' : 'Sinal (40%)'} via Pix (chave no WhatsApp)</span><strong className="text-[#9A7410]">R$ {formatBRL(depositValue)}</strong></div>
                </div>
                <button
                  type="button"
                  disabled={isSubmittingBooking}
                  onClick={handleConfirmBooking}
                  className={`w-full py-4 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-sm sm:text-base font-bold transition-all shadow-[0_12px_32px_-4px_rgba(212,175,55,0.35)] flex items-center justify-center gap-2 min-h-[52px] ${
                    isSubmittingBooking ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer active:scale-98'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">check_circle</span>
                  <span>{isSubmittingBooking ? 'Registrando agendamento...' : 'Confirmar & Salvar Agendamento'}</span>
                </button>
                <button type="button" onClick={() => { setSubmissionError(null); setSelectedTime(''); void refreshAvailability(); setBookingStep(3); }} className="w-full rounded-full border border-[#E8D9B5] bg-white px-5 py-2.5 text-xs font-semibold text-[#49382E] hover:bg-[#FBF2D5] cursor-pointer">Alterar data ou horário</button>
                <p className="text-center text-[11px] text-[#786C63]">Seu horário só é reservado na agenda após clicar no botão dourado acima.</p>
              </div>
            )}
          </div>

          {/* Right Summary Sticky Card (5 cols) */}
          <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-28">
            {bookingStep >= 3 ? (
            <div className="p-6 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xl relative overflow-hidden">
              <div className="flex items-center justify-between pb-3 border-b border-[#E8D9B5]">
                <span className="font-jakarta text-[11px] uppercase tracking-widest text-[#D4AF37] font-bold">
                  Resumo da Solicitação
                </span>
                <span className="font-jakarta text-[11px] text-[#786C63]">
                  Pontal da Cruz, SP
                </span>
              </div>

              {/* Selected Service Card */}
              <div className="py-4 border-b border-[#E8D9B5] space-y-2.5">
                <div className="flex items-center gap-3.5">
                  <img
                    src={selectedService.imageUrl}
                    alt={selectedService.title}
                    className="w-16 h-16 rounded-xl object-cover border border-[#E8D9B5] shadow-xs shrink-0"
                  />
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-syne text-base font-bold text-[#49382E] truncate">
                      {selectedService.title}
                    </span>
                    <span className="font-jakarta text-xs text-[#786C63]">
                      Duração estimada: {selectedService.duration}
                    </span>
                    <span className="font-jakarta text-xs text-[#49382E] font-bold mt-0.5">
                      {selectedService.priceFormatted}
                    </span>
                  </div>
                </div>

                <p className="pt-1 text-[10px] text-[#786C63]">Serviço principal selecionado — exibido apenas para conferência.</p>
              </div>

              <div className="py-4 border-b border-[#E8D9B5] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="font-syne font-semibold text-sm text-[#49382E]">Serviços adicionais</h4>

                </div>
                <p className="text-[10px] text-[#786C63]">Escolha entre os serviços ativos cadastrados no sistema. Os preços são os valores oficiais carregados do cadastro.</p>
                {additionalServices.map(service => <div key={service.id} className="flex justify-between gap-2 text-xs"><span>{service.title}</span><span className="font-semibold">{service.priceFormatted}</span></div>)}
                <label className="block text-xs font-semibold text-[#49382E]">Pedido personalizado (opcional)
                  <textarea value={customRequest} onChange={event => setCustomRequest(event.target.value)}
                    placeholder="Ex.: decoração especial de unhas (preço sujeito à confirmação)"
                    rows={2} className="mt-1 w-full rounded-lg border border-[#E8D9B5] bg-[#FDFBF9] p-2 text-xs" />
                </label>
                <p className="text-[10px] text-[#786C63]">Pedidos personalizados sem preço cadastrado precisam de confirmação e não alteram o total automaticamente.</p>
                <h4 className="font-syne font-semibold text-sm text-[#49382E] pt-1">Local do atendimento</h4>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2"><input type="radio" name="appointmentLocation" checked={appointmentLocation === 'salon'} onChange={() => setAppointmentLocation('salon')} /> No Espaço</label>
                  <label className="flex items-center gap-2"><input type="radio" name="appointmentLocation" checked={appointmentLocation === 'home'} onChange={() => setAppointmentLocation('home')} /> Em domicílio</label>
                </div>
                {appointmentLocation === 'home' && (
                  <label className="block text-xs font-semibold text-[#49382E]">Endereço completo *
                    <textarea required value={homeAddress} onChange={event => setHomeAddress(event.target.value)}
                      placeholder="Rua, número, bairro, cidade e referência" rows={2}
                      className="mt-1 w-full rounded-lg border border-[#E8D9B5] bg-[#FDFBF9] p-2 text-xs" />
                  </label>
                )}
              </div>

              {/* Booking Specifications */}
              <div className="py-4 space-y-2.5 font-jakarta text-xs">
                <div className="flex justify-between items-center text-[#786C63]">
                  <span>Profissional:</span>
                  <span className="text-[#49382E] font-semibold inline-flex items-center gap-1.5">
                    {selectedProfessional.photoUrl ? (
                      <img
                        src={selectedProfessional.photoUrl}
                        alt={selectedProfessional.name}
                        referrerPolicy="no-referrer"
                        className="w-5 h-5 rounded-full object-cover border border-[#E8D9B5] shrink-0"
                      />
                    ) : (
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: selectedProfessional.avatarColor || '#D4AF37' }} />
                    )}
                    {selectedProfessional.name}
                  </span>
                </div>

                <div className="flex justify-between text-[#786C63]">
                  <span>Data Selecionada:</span>
                  <span className="text-[#49382E] font-medium">{formatBookingDateBR(selectedDate)}</span>
                </div>

                <div className="flex justify-between text-[#786C63]">
                  <span>Horário Selecionado:</span>
                  <span className="text-[#49382E] font-medium">{selectedTime}</span>
                </div>

                {/* Price Breakdown */}
                <div className="pt-2 border-t border-[#E8D9B5] space-y-2 text-xs">
                  <div className="flex justify-between text-[#786C63]">
                    <span>Total do procedimento</span>
                    <span className="text-[#49382E] font-semibold">R$ {formatBRL(servicePrice)}</span>
                  </div>

                  {effectivePaymentMode === 'pre_pagamento_100' ? (
                    <>
                      <div className="flex justify-between text-[#786C63]">
                        <span>Sinal (40%)</span>
                        <span className="text-[#49382E] font-medium">R$ {formatBRL(standardDeposit)}</span>
                      </div>
                      <div className="flex justify-between text-[#D4AF37] font-bold">
                        <span>Valor via Pix Antecipado (100%)</span>
                        <span>R$ {formatBRL(depositValue)}</span>
                      </div>
                      <div className="pt-2 flex justify-between font-syne text-sm sm:text-base text-[#49382E] font-bold border-t border-[#E8D9B5]">
                        <span>Saldo restante a pagar no atendimento</span>
                        <span className="text-emerald-700">R$ 0,00</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex justify-between text-[#D4AF37]">
                        <span className="font-semibold">Sinal (40%)</span>
                        <span className="font-bold">R$ {formatBRL(depositValue)}</span>
                      </div>
                      <div className="pt-2 flex justify-between font-syne text-sm sm:text-base text-[#49382E] font-bold border-t border-[#E8D9B5]">
                        <span>Saldo restante a pagar no atendimento</span>
                        <span className="text-[#D4AF37]">R$ {formatBRL(balanceRemaining)}</span>
                      </div>
                    </>
                  )}
                </div>

                {/* Appointment Policy Displayed Before Submission */}
                <div className="mt-4 p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-2 text-[11px] text-[#786C63] leading-relaxed">
                  <div className="flex items-center gap-1.5 text-[#49382E] font-syne font-bold text-xs uppercase tracking-wider">
                    <span className="material-symbols-outlined text-[#D4AF37] text-[16px]">policy</span>
                    <span>POLÍTICA DE AGENDAMENTO</span>
                  </div>
                  <ul className="space-y-1.5 list-disc pl-4">
                    <li>
                      Para confirmar o horário, é necessário pagar um sinal de 40% do valor do procedimento.
                    </li>
                    <li>
                      O sinal garante a vaga e é descontado do valor total no dia do atendimento.
                    </li>
                    <li>
                      Em caso de desistência ou não comparecimento, o sinal não é reembolsado, pois cobre o bloqueio da vaga e os preparativos.
                    </li>
                    <li>
                      Mudanças de data exigem pelo menos 24 horas de antecedência, mantendo o sinal pago.
                    </li>
                  </ul>
                </div>
              </div>

              {/* Final confirmation is available only on the dedicated review step. */}
              {bookingStep === 6 && (
              <div className="mt-4 space-y-2">
                {submissionError && (
                  <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs text-left space-y-2.5 shadow-sm">
                    <div className="flex items-center gap-1.5 font-bold text-rose-800">
                      <span className="material-symbols-outlined text-[18px]">error</span>
                      <span>Não foi possível registrar seu agendamento</span>
                    </div>
                    <p className="leading-relaxed text-[11px] text-rose-800">
                      {submissionError}
                    </p>
                    <button
                      type="button"
                      disabled={isSubmittingBooking}
                      onClick={handleConfirmBooking}
                      className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-jakarta text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[16px]">refresh</span>
                      <span>{isSubmittingBooking ? 'Tentando novamente...' : 'Tentar Novamente'}</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSubmittingBooking}
                  onClick={handleConfirmBooking}
                  className={`w-full py-3.5 sm:py-4 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-sm sm:text-base font-bold transition-all duration-300 shadow-[0_12px_32px_-4px_rgba(212,175,55,0.35)] flex items-center justify-center gap-2 min-h-[50px] ${
                    isSubmittingBooking ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer active:scale-98'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">check_circle</span>
                  <span>{isSubmittingBooking ? 'Registrando agendamento...' : 'Confirmar & Salvar Agendamento'}</span>
                </button>
                <p className="text-center font-jakarta text-[11px] text-[#786C63] leading-tight">
                  O agendamento será salvo automaticamente no sistema e encaminhado para validação do Pix pela Angélica.
                </p>
              </div>
              )}
            </div>
            ) : null}

            {/* Endereço do Espaço */}
            <div className="p-4 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] flex items-start gap-3 shadow-xs">
              <span className="material-symbols-outlined text-[#D4AF37] text-[22px] shrink-0 mt-0.5">
                location_on
              </span>
              <div className="font-jakarta text-[11px] text-[#786C63] leading-snug">
                <span className="text-[#49382E] font-bold block mb-0.5">Espaço Angelica do Carmo</span>
                <span>{studioAddress.fullAddress}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Booking Success Modal — Comprovante de Registro + Passo Final Obrigatório no WhatsApp */}
      {bookingWhatsAppModal && (() => {
        const displayDateBR = formatBookingDateBR(confirmedAppointment?.date || selectedDate);
        const displayTime = confirmedAppointment?.time || selectedTime;
        const displayEndTime = procedureDuration.totalMinutes
          ? calculateEndTime(displayTime, procedureDuration.totalMinutes)
          : null;
        const displayServiceTitle = confirmedAppointment?.serviceTitle || selectedService.title;
        const displayProtocol = confirmedAppointment?.id || persistedAppointmentId || '';
        const isSystemTestBooking = Boolean(
          confirmedAppointment?.status === 'teste_sistema' ||
          (confirmedAppointment?.id && confirmedAppointment.id.startsWith('test-')) ||
          (confirmedAppointment?.clientName && confirmedAppointment.clientName.toLowerCase().includes('teste_sistema')) ||
          (clientName && clientName.toLowerCase().includes('teste_sistema'))
        );
        const officialWaHref = buildOfficialWhatsAppUrl(
          {
            clientName: confirmedAppointment?.clientName || clientName,
            serviceTitle: displayServiceTitle,
            servicePrice: confirmedAppointment?.servicePrice || selectedService.priceFormatted,
            professionalName: confirmedAppointment?.professionalName || selectedProfessional.name,
            date: displayDateBR,
            time: displayTime,
            depositAmount: confirmedAppointment?.depositAmount || depositValue,
            remainingBalance: balanceRemaining,
            paymentMode: confirmedAppointment?.paymentMode || effectivePaymentMode,
            depositPercent: paymentConfig.depositAmount,
            notes: [confirmedAppointment?.notes || clientNotes, confirmedAppointment?.customRequest || customRequest]
              .map(value => String(value || '').trim())
              .filter(Boolean)
              .join(' • ') || undefined
          },
          studioWhatsApp || '5512974062241'
        );

        return (
        <div className="fixed inset-0 z-50 bg-[#49382E]/70 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#FFFFFF] p-5 sm:p-7 rounded-3xl max-w-md w-full border-2 border-[#D4AF37] shadow-2xl text-center space-y-4 my-auto">
            <div className="flex flex-col items-center gap-2">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center border-2 border-emerald-300 shadow-xs">
                <span className="material-symbols-outlined text-[38px]">verified</span>
              </div>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 font-jakarta text-[10px] uppercase tracking-wider font-extrabold">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Agendamento Registrado no Sistema
              </span>
            </div>

            <div>
              <h3 className="font-syne text-xl sm:text-2xl text-[#49382E] font-bold leading-tight">
                Pré-Agendamento Registrado!
              </h3>
              <p className="font-jakarta text-xs text-[#786C63] mt-1 leading-relaxed">
                Seu horário com <strong>{selectedProfessional.name}</strong> já está salvo na agenda oficial do Espaço Angélica do Carmo.
              </p>
              {displayProtocol && (
                <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded-md bg-[#FDFBF9] border border-[#E8D9B5] font-mono text-[11px] font-bold text-[#49382E]">
                  Protocolo: {displayProtocol}
                </span>
              )}
            </div>

            {/* Structured Registration Receipt */}
            <div className="p-3.5 rounded-2xl bg-[#FDFBF9] border border-[#E8D9B5] text-xs text-[#49382E] text-left space-y-1.5">
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E8D9B5]/80">
                <span className="text-[10px] uppercase tracking-wider font-bold text-[#9A7410]">
                  Comprovante do Registro
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                  Aguardando Pix
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#786C63]">Cliente:</span>
                <strong className="text-right">{confirmedAppointment?.clientName || clientName}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#786C63]">Profissional:</span>
                <strong className="text-right">{confirmedAppointment?.professionalName || selectedProfessional.name}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#786C63]">Procedimento:</span>
                <strong className="text-right">{displayServiceTitle}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#786C63]">Data:</span>
                <strong>{displayDateBR}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#786C63]">Horário:</span>
                <strong>
                  {displayTime}{displayEndTime ? ` às ${displayEndTime}` : ''}
                  {procedureDuration.formatted ? ` (${procedureDuration.formatted})` : ''}
                </strong>
              </div>
              <div className="pt-1.5 mt-1 border-t border-[#E8D9B5]/80 flex items-center justify-between text-[11px]">
                <span className="text-[#786C63]">
                  {(confirmedAppointment?.paymentMode || effectivePaymentMode) === 'pre_pagamento_100'
                    ? 'Pré-pagamento (100%):'
                    : 'Sinal (40%):'}
                </span>
                <strong className="text-[#D4AF37] text-xs">R$ {formatBRL(depositValue)}</strong>
              </div>
              <div className="text-[11px] text-[#786C63] flex items-center justify-between">
                <span>Total: R$ {formatBRL(servicePrice)}</span>
                <span>Saldo no dia: R$ {formatBRL(balanceRemaining)}</span>
              </div>
              <div className="text-[11px] text-[#786C63] pt-0.5">
                <strong>Chave Pix:</strong> solicite pelo WhatsApp abaixo para efetuar o pagamento.
              </div>
            </div>

            {/* Mandatory-feeling WhatsApp Final Step or Safe Test Indicator */}
            {isSystemTestBooking ? (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold space-y-1">
                <div className="flex items-center justify-center gap-1.5 text-amber-800">
                  <span className="material-symbols-outlined text-[18px]">security</span>
                  <span>Modo Teste de Sistema Ativo</span>
                </div>
                <p className="text-[11px] text-amber-700 font-normal">
                  Disparo de WhatsApp para cliente e notificações para a titular estão desativados neste teste seguro.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-emerald-50/90 border-2 border-[#25D366] text-left space-y-3">
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 font-jakarta text-[10px] uppercase tracking-wider font-extrabold text-emerald-900">
                    <span className="material-symbols-outlined text-[15px] text-[#25D366]">priority_high</span>
                    Último passo para confirmar sua vaga
                  </span>
                  <p className="font-jakarta text-xs text-[#2F3E35] leading-relaxed">
                    Toque no botão verde abaixo para <strong>pedir a chave Pix no WhatsApp da Angélica</strong> e enviar sua confirmação pronta.
                  </p>
                </div>

                <a
                  href={officialWaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setHasClickedWhatsApp(true)}
                  className="w-full py-3.5 px-4 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white font-jakarta text-xs sm:text-sm font-extrabold transition-all shadow-[0_10px_24px_rgba(37,211,102,0.4)] flex items-center justify-center gap-2 cursor-pointer active:scale-95 min-h-[52px]"
                >
                  <span className="material-symbols-outlined text-[22px]">chat</span>
                  <span>Pedir Chave Pix • Enviar Confirmação no WhatsApp Agora</span>
                </a>

                {hasClickedWhatsApp ? (
                  <p className="text-[11px] text-emerald-800 font-semibold text-center flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined text-[15px]">check_circle</span>
                    <span>WhatsApp aberto! Envie a mensagem para receber a chave Pix e concluir.</span>
                  </p>
                ) : (
                  <p className="text-[10px] text-emerald-900/80 text-center leading-tight">
                    A mensagem já vai preenchida com sua data, horário, procedimento e pedido da chave Pix — basta tocar em enviar.
                  </p>
                )}
              </div>
            )}

            {hasClickedWhatsApp || isSystemTestBooking ? (
              <button
                type="button"
                onClick={() => {
                  setBookingWhatsAppModal(false);
                  setIsSubmittingBooking(false);
                  onClose?.();
                }}
                className="w-full py-2.5 rounded-full bg-[#49382E] hover:bg-[#362921] text-white font-jakarta text-xs font-bold transition-all cursor-pointer"
              >
                Concluir e Voltar ao Site
              </button>
            ) : (
              <div className="pt-1 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setBookingWhatsAppModal(false);
                    setIsSubmittingBooking(false);
                    onClose?.();
                  }}
                  className="text-[11px] text-[#786C63] hover:text-[#49382E] underline underline-offset-2 font-jakarta cursor-pointer"
                >
                  Já enviei no WhatsApp / Fechar
                </button>
                <p className="text-[10px] text-[#A39A90] font-jakarta">
                  Você também pode conferir este agendamento a qualquer momento em “Consultar meu agendamento”.
                </p>
              </div>
            )}
          </div>
        </div>
        );
      })()}
    </section>
  );
};