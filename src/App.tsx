/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';

import {
  Service,
  FinishingAddon,
  Appointment,
  ClientProfile,
  TimeSlotConfig,
  DayScheduleConfig,
  DateScheduleOverride,
  BlacklistEntry,
  StudioAddressConfig,
  WhatsAppConfig,
  PaymentConfig,
  ProfessionalProfile,
  AdminSessionRole,
  AdminSessionMeta
} from './types';
import {
  OWNER_PROFESSIONAL_ID,
  MAX_PROFESSIONALS,
  getDefaultProfessionals,
  normalizeProfessionalsList,
  resolveProfessionalName,
  resolveAppointmentProfessionalId,
  filterAppointmentsByProfessional,
  canAccessTabForRole,
  getDefaultTabForRole,
  sanitizeProfessionalsForPublic,
  verifyProfessionalPreviewPin,
  loadCachedProfessionals,
  saveCachedProfessionals
} from './services/professionalService';
import {
  normalizeDateOverrides,
  getDayConfigIntervals,
  mergeRemoteWeeklyScheduleIntoDaySchedules
} from './services/scheduleOverrideService';
import {
  registerUserInteraction,
  unlockAdminAudio,
  isAudioUnlocked,
  isAdminBellEnabled,
  setAdminBellEnabled,
  startLoudBookingBellAlarm,
  stopLoudBookingBellAlarm,
  isLoudBookingBellBlocked,
  requestBrowserNotificationPermission,
  getBrowserNotificationPermission,
  showBrowserBookingNotification
} from './services/soundNotificationService';
import {
  getStoredAdminSessionToken,
  saveStoredAdminSessionToken,
  clearStoredAdminSessionToken,
  getStoredAdminSessionMeta,
  saveStoredAdminSessionMeta
} from './services/adminSessionStorage';
import {
  NewBookingAlertItem,
  detectNewIncomingBookings,
  broadcastNewBookingToAdminTabs,
  subscribeToCrossTabBookings
} from './services/bookingAlertService';
import { calculateDeposit40, formatBRL, normalizeCanonicalAppointmentDate } from './services/notificationTemplates';
import {
  deleteRemoteAppointment,
  deleteRemoteGoogleCalendarBlock,
  updateRemoteAppointment,
  fetchRemoteAppointments,
  fetchRemoteAppointmentsDetailed,
  fetchPublicAvailability,
  submitBlockSchedule,
  fetchRemoteCatalog,
  saveRemoteService,
  deleteRemoteService,
  createAdminSession,
  revokeAdminSession,
  fetchRemoteScheduleConfig,
  saveRemoteWeeklySchedule,
  fetchRemoteAppSettings,
  saveRemoteAppSetting,
  fetchRemoteClients,
  saveRemoteClient,
  deleteRemoteClient,
  fetchPublicStudioAddress,
  fetchPublicPaymentConfig,
  fetchPublicProfessionals,
  saveRemoteScheduleBlock,
  deleteRemoteScheduleBlock
} from './services/emailNotificationService';

// Public Components
import { HeaderPublic } from './components/HeaderPublic';
import { HeroSection } from './components/HeroSection';
import { ServiceCatalog } from './components/ServiceCatalog';
import { BookingWizard } from './components/BookingWizard';
import { LocationSection } from './components/LocationSection';
import { FooterPublic } from './components/FooterPublic';
import { AboutModal } from './components/Modals/AboutModal';
import { FAQModal } from './components/Modals/FAQModal';

// Admin Components
import { AdminSidebar, AdminTab } from './components/Admin/AdminSidebar';
import { AdminHeader } from './components/Admin/AdminHeader';
import { OverviewTab } from './components/Admin/OverviewTab';
import { CalendarTab } from './components/Admin/CalendarTab';
import { ProfessionalSummaryTab } from './components/Admin/ProfessionalSummaryTab';
import { TeamTab } from './components/Admin/TeamTab';
import { PixReconciliationTab } from './components/Admin/PixReconciliationTab';
import { ClientsTab } from './components/Admin/ClientsTab';
import { FinancialTab } from './components/Admin/FinancialTab';
import { SettingsTab } from './components/Admin/SettingsTab';
import { SaasMonthlyPixNotice } from './components/Admin/SaasMonthlyPixNotice';
import {
  EspacoBillingStatusResponse,
  fetchEspacoBillingStatus
} from './services/saasBillingService';

// Modals
import { ManualBookingModal } from './components/Modals/ManualBookingModal';
import { BlockScheduleModal, BlockScheduleData } from './components/Modals/BlockScheduleModal';
import { NewClientModal } from './components/Modals/NewClientModal';
import { NewBookingBellModal } from './components/Modals/NewBookingBellModal';
import { MyBookingsModal } from './components/Modals/MyBookingsModal';
import { PublicAnamnesePage } from './components/Public/PublicAnamnesePage';
import { AnamneseType } from './types';
import { parseBlockTimeRange } from './services/calendarBlockFormatting';
import { isOnOrAfterAccountingCutoff } from './services/financialSummaryService';
import { groupAppointmentsIntoCombos } from './services/appointmentComboService';
import {
  extractPendingPixClientNames,
  getPendingPixGroups
} from './services/pendingPixSummaryService';
import {
  expandRecurringAppointments,
  updateRecurringSeries,
  updateSingleRecurringOccurrence,
  cancelRecurringSeries
} from './services/recurrenceService';
import { getTodaySaoPauloIso, resolveInitialManualBookingDate } from './services/manualBookingFormService';

import {
  mergeClients,
  mergeAndExpandAppointments,
  resolveClientFullName,
  normalizeClientPhoneKey
} from './services/clientReconciliationService';

export {
  mergeClients,
  mergeAndExpandAppointments,
  resolveClientFullName,
  normalizeClientPhoneKey
};


const READ_ONLY_PREVIEW = false; // Admin actions are enabled; every write must be confirmed by the official Apps Script/Sheets backend.

export default function App() {
  const [publicAnamneseRoute, setPublicAnamneseRoute] = useState<{
    type: AnamneseType;
    name: string;
    phone: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawType = String(params.get('anamnese') || '').trim().toLowerCase();
      if (rawType === 'gel' || rawType === 'depilacao') {
        return {
          type: rawType,
          name: String(params.get('nome') || '').trim(),
          phone: String(params.get('telefone') || '').trim()
        };
      }
    } catch {}
    return null;
  });

  // The isolated preview must never write to the official spreadsheet or expose admin controls.
  // Enable mutations only after Apps Script and payment flows are validated and approved.
  // Admin Login Modal & Persistent Session State (server-issued revocable token saved in localStorage)
  const [adminSessionToken, setAdminSessionToken] = useState<string>(() => getStoredAdminSessionToken());
  const [adminSessionMeta, setAdminSessionMeta] = useState<AdminSessionMeta>(() => getStoredAdminSessionMeta());
  const [isPreviewPinSession, setIsPreviewPinSession] = useState<boolean>(false);
  const [simulatedProfessionalId, setSimulatedProfessionalId] = useState<string | null>(null);
  // Start directly in admin mode when a saved admin session token exists; server validation runs immediately
  // and falls back to 'public' if the session was revoked or expired (HTTP 401).
  const [appMode, setAppMode] = useState<'public' | 'admin'>(() =>
    !READ_ONLY_PREVIEW && Boolean(getStoredAdminSessionToken()) ? 'admin' : 'public'
  );
  const [adminLoginModalOpen, setAdminLoginModalOpen] = useState(false);
  const [loginProfileId, setLoginProfileId] = useState<string>(OWNER_PROFESSIONAL_ID);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);
  const [isVerifyingAdminLogin, setIsVerifyingAdminLogin] = useState(false);

  const [isLoadingRemoteAppointments, setIsLoadingRemoteAppointments] = useState(false);
  const [remoteAppointmentsError, setRemoteAppointmentsError] = useState<string | null>(null);
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const entered = adminPasswordInput.trim();
    if (!entered) return;

    setIsVerifyingAdminLogin(true);
    setAdminLoginError(null);

    try {
      const targetProfId = loginProfileId || OWNER_PROFESSIONAL_ID;
      const isProfessionalLogin = targetProfId !== OWNER_PROFESSIONAL_ID;
      const session = await createAdminSession(entered, isProfessionalLogin ? targetProfId : undefined);

      if (session.success && session.token) {
        const resolvedRole: AdminSessionRole = session.role === 'professional' ? 'professional' : 'owner';
        const resolvedProfId = resolvedRole === 'professional'
          ? (session.professionalId || targetProfId)
          : OWNER_PROFESSIONAL_ID;
        const resolvedMeta: AdminSessionMeta = {
          role: resolvedRole,
          professionalId: resolvedProfId,
          professionalName: session.professionalName || resolveProfessionalName(resolvedProfId, professionals),
          canViewOwnSummary: resolvedRole === 'owner' ? true : session.canViewOwnSummary === true
        };
        const result = await fetchRemoteAppointmentsDetailed(session.token, {
          syncCalendar: resolvedRole === 'owner'
        });
        if (result.success) {
          setIsPreviewPinSession(false);
          setSimulatedProfessionalId(null);
          setAdminSessionToken(session.token);
          setAdminSessionMeta(resolvedMeta);
          saveStoredAdminSessionToken(session.token);
          saveStoredAdminSessionMeta(resolvedMeta);
          setAppointments(mergeAndExpandAppointments(result.appointments));
          if (resolvedRole === 'owner') {
            detectNewIncomingBookings(result.appointments, seenNotificationIdsRef.current, false);
            bookingAlertBaselineReadyRef.current = true;
          } else {
            setSelectedCalendarProfessionalId(resolvedProfId);
            setAdminTab('agenda-bloqueios');
          }
          setRemoteAppointmentsError(null);
          setAdminLoginModalOpen(false);
          setAdminPasswordInput('');
          setAppMode('admin');
          if (resolvedRole === 'owner') {
            void unlockAdminAudio().then(() => setAudioUnlocked(isAudioUnlocked()));
          }
          return;
        } else if (result.statusCode === 401) {
          setAdminLoginError('Senha administrativa incorreta ou não configurada no servidor. Acesso não autorizado.');
          return;
        } else {
          setAdminLoginError(
            result.error || 'Falha de comunicação ao verificar credencial com o servidor administrativo. Acesso negado.'
          );
          return;
        }
      }

      // Preview-only fallback when testing professional PIN login while production Apps Script remains untouched.
      if (isProfessionalLogin) {
        const localCheck = verifyProfessionalPreviewPin(professionals, targetProfId, entered);
        if (localCheck.valid && localCheck.professional) {
          const prof = localCheck.professional;
          const previewMeta: AdminSessionMeta = {
            role: 'professional',
            professionalId: prof.id,
            professionalName: prof.name,
            canViewOwnSummary: prof.canViewOwnSummary === true
          };
          setIsPreviewPinSession(true);
          setSimulatedProfessionalId(null);
          setAdminSessionMeta(previewMeta);
          setSelectedCalendarProfessionalId(prof.id);
          setAdminTab('agenda-bloqueios');
          setAppointments(filterAppointmentsByProfessional(publicAvailability, prof.id));
          setRemoteAppointmentsError(null);
          setAdminLoginModalOpen(false);
          setAdminPasswordInput('');
          setAppMode('admin');
          return;
        }
        setAdminLoginError(localCheck.error || session.error || 'Senha individual incorreta.');
        return;
      }

      setAdminLoginError(session.error || 'Não foi possível criar uma sessão administrativa segura.');
    } catch (err: any) {
      setAdminLoginError('Erro de conexão ao verificar credencial administrativa.');
    } finally {
      setIsVerifyingAdminLogin(false);
    }
  };

  const refreshRemoteAppointments = async (syncCalendar = true) => {
    const token = getStoredAdminSessionToken(adminSessionToken);
    if (!token) return;
    setIsLoadingRemoteAppointments(true);
    setRemoteAppointmentsError(null);
    try {
      const result = await fetchRemoteAppointmentsDetailed(token, { syncCalendar });
      if (result.success) {
        setAppointments(mergeAndExpandAppointments(result.appointments));
        processSyncedAppointmentsForBell(result.appointments);
        if (result.calendarSync?.error) {
          setRemoteAppointmentsError(result.calendarSync.error);
        } else if (result.lastBackgroundSync?.status === 'error' && result.lastBackgroundSync.error) {
          setRemoteAppointmentsError(`Última sincronização automática do Google Agenda falhou: ${result.lastBackgroundSync.error}`);
        }
      } else {
        setRemoteAppointmentsError(result.error || 'Erro ao sincronizar com o servidor.');
      }
    } catch (err: any) {
      setRemoteAppointmentsError('Falha de rede ao sincronizar com o Google Agenda e a planilha.');
    } finally {
      setIsLoadingRemoteAppointments(false);
    }
  };

  const handleViewAsClient = () => {
    stopLoudBookingBellAlarm();
    setNewBookingAlerts([]);
    setAudioBlockedDuringAlert(false);
    setAppMode('public');
  };

  const handleOpenAdminAccess = () => {
    setAdminLoginError(null);
    if (!READ_ONLY_PREVIEW && (getStoredAdminSessionToken(adminSessionToken) || isPreviewPinSession)) {
      setAppMode('admin');
      return;
    }
    setLoginProfileId(OWNER_PROFESSIONAL_ID);
    setAdminLoginModalOpen(true);
  };

  const handleAdminLogout = () => {
    stopLoudBookingBellAlarm();
    setNewBookingAlerts([]);
    setAudioBlockedDuringAlert(false);
    bookingAlertBaselineReadyRef.current = false;
    seenNotificationIdsRef.current.clear();
    const token = getStoredAdminSessionToken(adminSessionToken);
    if (token) void revokeAdminSession(token);
    clearStoredAdminSessionToken();
    setAdminSessionToken('');
    setIsPreviewPinSession(false);
    setSimulatedProfessionalId(null);
    setAdminSessionMeta({
      role: 'owner',
      professionalId: OWNER_PROFESSIONAL_ID,
      professionalName: 'Angélica do Carmo',
      canViewOwnSummary: true
    });
    setAdminTab('visao-geral');
    setAppMode('public');
  };

  // Admin Active Tab
  const [adminTab, setAdminTab] = useState<AdminTab>(() =>
    getDefaultTabForRole(getStoredAdminSessionMeta().role)
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [adminSearch, setAdminSearch] = useState<string>('');

  // 1 & 2: Services State (Shared between Public Catalog & Admin Price/Photo Manager)
  const [services, setServices] = useState<Service[]>([]);
  const [finishingAddons, setFinishingAddons] = useState<FinishingAddon[]>([]);
  const [serviceCatalogError, setServiceCatalogError] = useState<string | null>(null);
  const [serviceCatalogLoaded, setServiceCatalogLoaded] = useState(false);

  const activeServices = services.filter(s => s.active !== false);
  const [professionals, setProfessionals] = useState<ProfessionalProfile[]>(
    () => loadCachedProfessionals() || getDefaultProfessionals()
  );
  const [publicProfessionalFilter, setPublicProfessionalFilter] = useState<string>('all');
  const [selectedBookingProfessionalId, setSelectedBookingProfessionalId] = useState<string | undefined>(undefined);
  const [selectedCalendarProfessionalId, setSelectedCalendarProfessionalId] = useState<string>(OWNER_PROFESSIONAL_ID);
  const [publicAvailability, setPublicAvailability] = useState<Appointment[]>([]);
  const [publicBlockedDates, setPublicBlockedDates] = useState<string[]>([]);
  const [publicBlockedDatesByProfessional, setPublicBlockedDatesByProfessional] = useState<Record<string, string[]>>({});
  const [publicAvailabilityLoaded, setPublicAvailabilityLoaded] = useState(false);
  const [publicScheduleLoaded, setPublicScheduleLoaded] = useState(false);
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [promptSelectService, setPromptSelectService] = useState(false);
  const [publicAvailabilityError, setPublicAvailabilityError] = useState<string | null>(null);
  const [selectedService, setSelectedService] = useState<Service | undefined>(undefined);

  // 4: Operating Hours & Optional Fixed Time Slots State
  // Empty array means automatic 15-min slot generation inside the configured General Operating Hours.
  const [timeSlots, setTimeSlots] = useState<TimeSlotConfig[]>([]);
  // Default schedule requested by the owner: every day, 07:00–20:00.
  // The administrator can still close individual weekdays or change their hours in Settings.
  const [daySchedules, setDaySchedules] = useState<DayScheduleConfig[]>([
    { dayKey: 'seg', dayLabel: 'Segunda-feira', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'ter', dayLabel: 'Terça-feira', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'qua', dayLabel: 'Quarta-feira', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'qui', dayLabel: 'Quinta-feira', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'sex', dayLabel: 'Sexta-feira', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'sab', dayLabel: 'Sábado', isOpen: true, openTime: '07:00', closeTime: '20:00' },
    { dayKey: 'dom', dayLabel: 'Domingo', isOpen: true, openTime: '07:00', closeTime: '20:00' }
  ]);
  const [dateScheduleOverrides, setDateScheduleOverrides] = useState<DateScheduleOverride[]>([]);
  // Monotonic version incremented before/after every weekly schedule mutation so in-flight
  // 30-second availability polls started before a save can never overwrite newly saved shifts.
  const scheduleSyncVersionRef = useRef<number>(0);

  const applyRemoteWeeklySchedule = React.useCallback((weekly: Record<string, any> | null | undefined) => {
    if (!weekly || typeof weekly !== 'object') return;
    setDaySchedules(current => mergeRemoteWeeklyScheduleIntoDaySchedules(current, weekly));
    if (Array.isArray(weekly.slots)) {
      const nextSlots = weekly.slots.filter((slot: any) => slot && typeof slot.id === 'string' && typeof slot.time === 'string');
      setTimeSlots(current => JSON.stringify(current) === JSON.stringify(nextSlots) ? current : nextSlots);
    }
    if (Array.isArray(weekly.dateOverrides)) {
      const nextOverrides = normalizeDateOverrides(weekly.dateOverrides);
      setDateScheduleOverrides(current => JSON.stringify(current) === JSON.stringify(nextOverrides) ? current : nextOverrides);
    }
  }, []);

  // 6: Inadimplentes Blacklist State (Requires 100% Pre-payment via Pix)
  const [blacklist, setBlacklist] = useState<BlacklistEntry[]>([]);

  // Studio address has no client-side fallback; it is loaded from the official Apps Script/Sheets settings.
  const [studioAddress, setStudioAddress] = useState<StudioAddressConfig>({ street: '', number: '', neighborhood: '', city: '', state: '', fullAddress: '', mapsUrl: '', wazeUrl: '' });
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>({ pixKey: '', pixBeneficiary: '', depositAmount: 40 });
  const [paymentConfigLoaded, setPaymentConfigLoaded] = useState(false);
  const [paymentConfigConfigured, setPaymentConfigConfigured] = useState(false);

  // Appointments & Clients State (Real data strictly loaded from official Google Sheets backend)
  const [appointments, setAppointments] = useState<Appointment[]>([]);

  const [clients, setClients] = useState<ClientProfile[]>([]);
  // Monotonic version incremented before/after every client/anamnese mutation so
  // stale 30-second background polls started before a save can never overwrite it.
  const clientsSyncVersionRef = useRef<number>(0);
  const [saasBillingStatus, setSaasBillingStatus] = useState<EspacoBillingStatusResponse | null>(null);
  const [isCheckingSaasBilling, setIsCheckingSaasBilling] = useState(false);

  const refreshSaasBillingStatus = React.useCallback(async (): Promise<EspacoBillingStatusResponse | null> => {
    if (appMode !== 'admin' || !adminSessionToken || adminSessionMeta.role === 'professional' || isPreviewPinSession || READ_ONLY_PREVIEW) {
      setSaasBillingStatus(null);
      return null;
    }
    setIsCheckingSaasBilling(true);
    try {
      const result = await fetchEspacoBillingStatus(adminSessionToken);
      if (result.ok) {
        setSaasBillingStatus(result.data);
        return result.data;
      }
      return null;
    } finally {
      setIsCheckingSaasBilling(false);
    }
  }, [appMode, adminSessionToken, adminSessionMeta.role, isPreviewPinSession]);

  useEffect(() => {
    if (appMode !== 'admin' || !adminSessionToken || adminSessionMeta.role === 'professional' || isPreviewPinSession || READ_ONLY_PREVIEW) {
      setSaasBillingStatus(null);
      return;
    }
    void refreshSaasBillingStatus();
  }, [appMode, adminSessionToken, adminSessionMeta.role, isPreviewPinSession, refreshSaasBillingStatus]);

  useEffect(() => {
    // The owner-provided deployed Code.gs may create the schedule-config tab while
    // servicing getScheduleConfig. Do not call that action from this read-only preview.
    if (appMode !== 'admin' || READ_ONLY_PREVIEW) return;
    let active = true;
    const versionAtStart = scheduleSyncVersionRef.current;
    void fetchRemoteScheduleConfig(adminSessionToken).then(result => {
      if (!active || scheduleSyncVersionRef.current !== versionAtStart || !result.success || !result.weeklySchedule) return;
      applyRemoteWeeklySchedule(result.weeklySchedule);
    }).catch(error => console.error('[Schedule config] Read failed:', error));
    return () => { active = false; };
  }, [appMode, adminSessionToken, applyRemoteWeeklySchedule]);

  useEffect(() => {
    // Public test mode reads the official payment settings only. No writes occur here.
    let active = true;
    void fetchPublicPaymentConfig().then(result => {
      if (!active) return;
      if (result.success && result.paymentConfig) {
        setPaymentConfig(result.paymentConfig);
        setPaymentConfigConfigured(result.configured);
      } else {
        setPaymentConfigConfigured(false);
      }
      setPaymentConfigLoaded(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPublicStudioAddress().then(result => {
      if (active && result.success && result.address) setStudioAddress(result.address);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPublicProfessionals().then(result => {
      if (active && result.success && Array.isArray(result.professionals) && result.professionals.length > 0) {
        const normalized = normalizeProfessionalsList(result.professionals);
        setProfessionals(normalized);
        saveCachedProfessionals(normalized);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (appMode !== 'admin' || !adminSessionToken || adminSessionMeta.role === 'professional' || isPreviewPinSession) return;
    let active = true;
    const syncClients = async () => {
      const versionAtStart = clientsSyncVersionRef.current;
      const result = await fetchRemoteClients(adminSessionToken);
      if (active && result.success && clientsSyncVersionRef.current === versionAtStart) {
        setClients(mergeClients(result.clients));
      } else if (active && !result.success) {
        console.error('[Official clients] Read failed:', result.error);
      }
    };
    void syncClients();
    const interval = setInterval(() => { void syncClients(); }, 30000);
    return () => { active = false; clearInterval(interval); };
  }, [appMode, adminSessionToken, adminSessionMeta.role, isPreviewPinSession]);

  useEffect(() => {
    if (appMode !== 'admin' || !adminSessionToken || adminSessionMeta.role === 'professional' || isPreviewPinSession) return;
    let active = true;
    void fetchRemoteAppSettings(adminSessionToken).then(result => {
      if (!active || !result.success || !result.settings) return;
      const settings = result.settings;
      if (Array.isArray(settings.BLACKLIST)) setBlacklist(settings.BLACKLIST as BlacklistEntry[]);
      if (settings.STUDIO_ADDRESS && typeof settings.STUDIO_ADDRESS === 'object') setStudioAddress(settings.STUDIO_ADDRESS as StudioAddressConfig);
      if (settings.WHATSAPP_CONFIG && typeof settings.WHATSAPP_CONFIG === 'object') setWhatsappConfig(settings.WHATSAPP_CONFIG as WhatsAppConfig);
      if (Array.isArray(settings.PROFESSIONALS_CONFIG) && settings.PROFESSIONALS_CONFIG.length > 0) {
        const normalized = normalizeProfessionalsList(settings.PROFESSIONALS_CONFIG);
        setProfessionals(normalized);
        saveCachedProfessionals(normalized);
      }
    }).catch(error => console.error('[Official app settings] Read failed:', error));
    return () => { active = false; };
  }, [appMode, adminSessionToken, adminSessionMeta.role, isPreviewPinSession]);

  const handleUpdateBlacklist = async (next: BlacklistEntry[]) => {
    if (READ_ONLY_PREVIEW) { window.alert('Alterações desativadas na pré-visualização.'); return; }
    const result = await saveRemoteAppSetting('BLACKLIST', next, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível salvar a lista de bloqueio na planilha oficial. ' + (result.error || ''));
      return;
    }
    setBlacklist(next);
  };

  const handleUpdateStudioAddress = async (next: StudioAddressConfig): Promise<boolean> => {
    if (READ_ONLY_PREVIEW) { window.alert('Alterações desativadas na pré-visualização.'); return false; }
    const result = await saveRemoteAppSetting('STUDIO_ADDRESS', next, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível salvar o endereço na planilha oficial. ' + (result.error || ''));
      return false;
    }
    setStudioAddress(next);
    return true;
  };

  const handleUpdatePaymentConfig = async (next: PaymentConfig): Promise<boolean> => {
    if (READ_ONLY_PREVIEW) { window.alert('Alterações desativadas na pré-visualização.'); return false; }
    if (!next.pixKey.trim() || !next.pixBeneficiary.trim()) {
      window.alert('Informe a chave Pix oficial e o nome do favorecido antes de salvar.');
      return false;
    }
    if (!Number.isFinite(next.depositAmount) || next.depositAmount <= 0 || next.depositAmount > 100) {
      window.alert('O percentual do sinal deve ser maior que 0 e menor ou igual a 100.');
      return false;
    }
    const result = await saveRemoteAppSetting('PAYMENT_CONFIG', next, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível salvar as regras de Pix na planilha oficial. ' + (result.error || ''));
      return false;
    }
    setPaymentConfig(next);
    setPaymentConfigConfigured(Boolean(next.pixKey.trim() && next.pixBeneficiary.trim()));
    return true;
  };

  const handleUpdateWhatsappConfig = async (next: WhatsAppConfig): Promise<boolean> => {
    if (READ_ONLY_PREVIEW) { window.alert('Alterações desativadas na pré-visualização.'); return false; }
    const result = await saveRemoteAppSetting('WHATSAPP_CONFIG', next, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível salvar as configurações do WhatsApp na planilha oficial. ' + (result.error || ''));
      return false;
    }
    setWhatsappConfig(next);
    return true;
  };

  const handleSaveProfessionals = async (
    nextList: ProfessionalProfile[]
  ): Promise<{ success: boolean; localOnly?: boolean; error?: string }> => {
    if (READ_ONLY_PREVIEW) {
      return { success: false, error: 'Alterações desativadas na pré-visualização.' };
    }
    const normalized = normalizeProfessionalsList(nextList);
    const result = await saveRemoteAppSetting('PROFESSIONALS_CONFIG', normalized, adminSessionToken);
    if (result.success) {
      setProfessionals(normalized);
      saveCachedProfessionals(normalized);
      return { success: true };
    }
    const errMsg = String(result.error || '');
    // Fallback elegante para testes na preview branch enquanto o Apps Script em produção (@55) ainda não foi atualizado.
    if (/n[aã]o permitido|desconhecid|inv[aá]lid|not allowed/i.test(errMsg)) {
      setProfessionals(normalized);
      saveCachedProfessionals(normalized);
      return { success: true, localOnly: true };
    }
    return {
      success: false,
      error: errMsg || 'Não foi possível salvar a equipe de profissionais na planilha oficial.'
    };
  };

  const persistWeeklySchedule = async (
    nextDays: DayScheduleConfig[],
    nextSlots: TimeSlotConfig[],
    nextOverrides: DateScheduleOverride[] = dateScheduleOverrides
  ): Promise<boolean> => {
    if (READ_ONLY_PREVIEW) { window.alert('Alterações de agenda desativadas na pré-visualização.'); return false; }
    const dayMap: Record<string, string> = { seg: 'monday', ter: 'tuesday', qua: 'wednesday', qui: 'thursday', sex: 'friday', sab: 'saturday', dom: 'sunday' };
    const normalizedOverrides = normalizeDateOverrides(nextOverrides);
    const weeklySchedule: Record<string, unknown> = {
      slots: nextSlots.map(slot => ({ ...slot })),
      dateOverrides: normalizedOverrides
    };
    nextDays.forEach(day => {
      const key = dayMap[day.dayKey];
      if (!key) return;
      if (day.isOpen) {
        const dayIntervals = getDayConfigIntervals(day);
        const openTime = dayIntervals[0]?.openTime || day.openTime;
        const closeTime = dayIntervals[dayIntervals.length - 1]?.closeTime || day.closeTime;
        weeklySchedule[key] = {
          open: true,
          openTime,
          closeTime,
          intervals: dayIntervals.length > 0 ? dayIntervals : [{ openTime, closeTime }]
        };
      } else {
        weeklySchedule[key] = {
          open: false,
          openTime: day.openTime,
          closeTime: day.closeTime,
          intervals: []
        };
      }
    });
    scheduleSyncVersionRef.current += 1;
    const result = await saveRemoteWeeklySchedule(weeklySchedule, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível salvar a agenda na planilha oficial. Nenhuma alteração local foi aplicada. ' + (result.error || ''));
      return false;
    }
    scheduleSyncVersionRef.current += 1;
    if (result.weeklySchedule) {
      applyRemoteWeeklySchedule(result.weeklySchedule);
    }
    return true;
  };

  const handleUpdateTimeSlots = async (nextSlots: TimeSlotConfig[]): Promise<boolean> => {
    const saved = await persistWeeklySchedule(daySchedules, nextSlots, dateScheduleOverrides);
    if (saved) setTimeSlots(nextSlots);
    return saved;
  };

  const handleUpdateDaySchedules = async (nextDays: DayScheduleConfig[]): Promise<boolean> => {
    const saved = await persistWeeklySchedule(nextDays, timeSlots, dateScheduleOverrides);
    if (saved) setDaySchedules(nextDays);
    return saved;
  };

  const handleUpdateDateScheduleOverrides = async (nextOverrides: DateScheduleOverride[]): Promise<boolean> => {
    const normalized = normalizeDateOverrides(nextOverrides);
    const saved = await persistWeeklySchedule(daySchedules, timeSlots, normalized);
    if (saved) setDateScheduleOverrides(normalized);
    return saved;
  };

  // Restore an existing server-issued session after refresh; expired sessions are rejected server-side.
  useEffect(() => {
    if (READ_ONLY_PREVIEW) return;
    const token = adminSessionToken;
    if (!token) return;
    let active = true;
    void fetchRemoteAppointmentsDetailed(token).then(result => {
      if (!active) return;
      if (result.success) {
        setAppointments(mergeAndExpandAppointments(result.appointments));
        detectNewIncomingBookings(result.appointments, seenNotificationIdsRef.current, false);
        bookingAlertBaselineReadyRef.current = true;
        setRemoteAppointmentsError(null);
        setAppMode('admin');
      } else if (result.statusCode === 401) {
        clearStoredAdminSessionToken();
        setAdminSessionToken('');
        setAppMode('public');
      } else {
        // Keep the saved session on transient network/502 errors so the next sync reconnects seamlessly.
        setRemoteAppointmentsError(result.error || 'Não foi possível validar a sessão administrativa no momento.');
      }
    }).catch(() => {
      if (!active) return;
      setRemoteAppointmentsError('Não foi possível validar a sessão administrativa.');
    });
    return () => { active = false; };
  // Intentionally run only once on page load to validate the stored session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Official service catalogue is always reloaded from Google Sheets; do not cache it as a source of truth.

  // Centralized synchronization with Google Apps Script / Google Sheets only.
  useEffect(() => {
    if (appMode !== 'admin') return;
    let isMounted = true;

    const syncRemote = async () => {
      const token = getStoredAdminSessionToken(adminSessionToken);
      if (!token) return;

      try {
        setIsLoadingRemoteAppointments(true);
        const result = await fetchRemoteAppointmentsDetailed(token);
        if (!isMounted) return;

        if (result.success) {
          setRemoteAppointmentsError(null);
          setAppointments(mergeAndExpandAppointments(result.appointments));
          processSyncedAppointmentsForBell(result.appointments);
        } else if (result.statusCode === 401) {
          stopLoudBookingBellAlarm();
          setNewBookingAlerts([]);
          setAudioBlockedDuringAlert(false);
          bookingAlertBaselineReadyRef.current = false;
          seenNotificationIdsRef.current.clear();
          clearStoredAdminSessionToken();
          setAdminSessionToken('');
          setAppMode('public');
          setAdminLoginError('Sessão administrativa expirada ou não autorizada pelo servidor. Faça login novamente.');
        } else {
          setRemoteAppointmentsError(result.error || 'Falha ao sincronizar com Google Sheets.');
        }
      } catch (err: any) {
        if (isMounted) {
          setRemoteAppointmentsError('Falha ao conectar ao servidor para sincronização.');
        }
      } finally {
        if (isMounted) {
          setIsLoadingRemoteAppointments(false);
        }
      }
    };

    syncRemote();
    const interval = setInterval(syncRemote, 30000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [appMode, adminSessionToken]);

  // Public availability is read from the official Apps Script. Booking writes are sent to
  // the same backend and must only be treated as successful when persistence is confirmed.
  useEffect(() => {
    let isMounted = true;
    const syncAvailability = async () => {
      const versionAtStart = scheduleSyncVersionRef.current;
      const result = await fetchPublicAvailability();
      if (!isMounted) return;
      if (result.success) {
        setPublicAvailability(result.appointments);
        setPublicBlockedDates(result.blockedDates);
        if (result.blockedDatesByProfessional && typeof result.blockedDatesByProfessional === 'object') {
          setPublicBlockedDatesByProfessional(result.blockedDatesByProfessional);
        }
        if (Array.isArray(result.professionals) && result.professionals.length > 0) {
          const normalizedProfs = normalizeProfessionalsList(result.professionals);
          setProfessionals(normalizedProfs);
          saveCachedProfessionals(normalizedProfs);
        }
        if (result.weeklySchedule) {
          setPublicScheduleLoaded(true);
          if (scheduleSyncVersionRef.current === versionAtStart) {
            applyRemoteWeeklySchedule(result.weeklySchedule);
          }
        }
        setPublicAvailabilityLoaded(true);
        setPublicAvailabilityError(null);
      } else {
        setPublicAvailabilityLoaded(false);
        setPublicAvailabilityError(result.error || 'A disponibilidade oficial não está acessível.');
      }
    };
    void syncAvailability();
    const interval = setInterval(() => { void syncAvailability(); }, 30000);
    return () => { isMounted = false; clearInterval(interval); };
  }, [applyRemoteWeeklySchedule]);

  // Authoritative blocked dates per professional are synced below after session role derivation.

  const refreshOfficialCatalog = React.useCallback(async (isMountedCheck?: () => boolean) => {
    const remoteCatalog = await fetchRemoteCatalog();
    if (isMountedCheck && !isMountedCheck()) return;
    setServices(remoteCatalog.services);
    setFinishingAddons(remoteCatalog.addons);
    setServiceCatalogError(null);
    setServiceCatalogLoaded(true);
    setSelectedService(current =>
      current ? remoteCatalog.services.find(service => service.id === current.id) : undefined
    );
  }, []);

  // Read the official service catalogue when an explicit Apps Script URL is
  // configured. Admin changes and public booking requests use the official Apps Script backend.
  useEffect(() => {
    let isMounted = true;
    const syncServices = async () => {
      try {
        await refreshOfficialCatalog(() => isMounted);
      } catch (error) {
        if (isMounted) {
          setServices([]);
          setFinishingAddons([]);
          setServiceCatalogError(error instanceof Error ? error.message : 'Não foi possível carregar o catálogo oficial.');
          setServiceCatalogLoaded(true);
        }
        console.error('[Official service catalogue] Read failed:', error);
      }
    };
    syncServices();
    return () => {
      isMounted = false;
    };
  }, [refreshOfficialCatalog]);

  // Reload authoritative catalog prices whenever entering the admin dashboard.
  useEffect(() => {
    if (appMode !== 'admin') return;
    let isMounted = true;
    refreshOfficialCatalog(() => isMounted).catch(error => {
      console.error('[Official service catalogue] Admin refresh failed:', error);
    });
    return () => {
      isMounted = false;
    };
  }, [appMode, refreshOfficialCatalog]);

  // WhatsApp Business API Config State
  const [whatsappConfig, setWhatsappConfig] = useState<WhatsAppConfig>({ autoSendOnConfirm: false });

  const [waGlobalToast, setWaGlobalToast] = useState<{
    message: string;
    clientName: string;
    clientPhone: string;
    success: boolean;
    fallbackUrl?: string;
  } | null>(null);

  // Admin Real-time Loud Bell Notification State (rings continuously until closed)
  const [newBookingAlerts, setNewBookingAlerts] = useState<NewBookingAlertItem[]>([]);
  const [bellEnabled, setBellEnabled] = useState<boolean>(() => isAdminBellEnabled());
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isAudioUnlocked());
  const [audioBlockedDuringAlert, setAudioBlockedDuringAlert] = useState<boolean>(false);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );

  // Set of appointment IDs already seen so historical bookings never ring on login/refresh
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const bookingAlertBaselineReadyRef = useRef<boolean>(false);

  const triggerIncomingBookingBell = React.useCallback((
    items: NewBookingAlertItem[],
    options?: { force?: boolean }
  ) => {
    if (!items.length) return;
    setNewBookingAlerts(prev => {
      const incomingIds = new Set(items.map(item => item.id));
      return [...items, ...prev.filter(existing => !incomingIds.has(existing.id))];
    });
    const alarmState = startLoudBookingBellAlarm({ force: options?.force });
    setAudioBlockedDuringAlert(alarmState.blocked);
    setAudioUnlocked(isAudioUnlocked());

    if (!items[0].isTestPreview) {
      showBrowserBookingNotification({
        clientName: items[0].clientName,
        serviceTitle: items[0].serviceTitle,
        date: items[0].date,
        time: items[0].time,
        count: items.length
      });
    }
  }, []);

  const handleCloseAndSilenceBell = React.useCallback(() => {
    stopLoudBookingBellAlarm();
    setAudioBlockedDuringAlert(false);
    setNewBookingAlerts([]);
  }, []);

  const processSyncedAppointmentsForBell = React.useCallback((rawAppointments: Appointment[]) => {
    const incoming = detectNewIncomingBookings(
      rawAppointments,
      seenNotificationIdsRef.current,
      bookingAlertBaselineReadyRef.current
    );
    bookingAlertBaselineReadyRef.current = true;
    if (incoming.length > 0) {
      triggerIncomingBookingBell(incoming);
    }
  }, [triggerIncomingBookingBell]);

  const handleUnlockAudio = React.useCallback(() => {
    void unlockAdminAudio().then(unlocked => {
      setAudioUnlocked(unlocked || isAudioUnlocked());
      setAudioBlockedDuringAlert(isLoudBookingBellBlocked());
    });
  }, []);

  const handleToggleBellEnabled = React.useCallback(() => {
    setBellEnabled(prev => {
      const next = !prev;
      setAdminBellEnabled(next);
      if (!next) {
        setAudioBlockedDuringAlert(false);
      }
      return next;
    });
  }, []);

  const handleTestLoudBell = React.useCallback(() => {
    void unlockAdminAudio().then(() => {
      setAudioUnlocked(isAudioUnlocked());
      triggerIncomingBookingBell(
        [{
          id: `test-bell-${Date.now()}`,
          clientName: 'Teste de Campainha',
          serviceTitle: 'Novo Agendamento (Demonstração)',
          date: 'Hoje',
          time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          depositAmount: 40,
          isTestPreview: true
        }],
        { force: true }
      );
    });
  }, [triggerIncomingBookingBell]);

  const handleEnableBrowserNotifications = React.useCallback(() => {
    void requestBrowserNotificationPermission().then(permission => {
      setBrowserNotifPermission(permission);
    });
  }, []);

  // Unlock browser Web Audio API on user interaction (and keep status synced)
  useEffect(() => {
    const handleInteraction = () => {
      registerUserInteraction();
      setAudioUnlocked(isAudioUnlocked());
      setAudioBlockedDuringAlert(isLoudBookingBellBlocked());
    };
    window.addEventListener('pointerdown', handleInteraction);
    window.addEventListener('click', handleInteraction);
    window.addEventListener('touchstart', handleInteraction);
    window.addEventListener('keydown', handleInteraction);
    return () => {
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('click', handleInteraction);
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, []);

  // Instant cross-tab notification if a customer books in another tab of the same browser
  useEffect(() => {
    if (appMode !== 'admin') return;
    return subscribeToCrossTabBookings(booking => {
      if (seenNotificationIdsRef.current.has(booking.id)) return;
      seenNotificationIdsRef.current.add(booking.id);
      triggerIncomingBookingBell([booking]);
      void refreshRemoteAppointments(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appMode, triggerIncomingBookingBell]);

  // Flash browser tab title while the booking bell popup is open; restore on close
  useEffect(() => {
    if (typeof document === 'undefined' || newBookingAlerts.length === 0) return;
    const originalTitle = document.title;
    let showingAlertTitle = true;
    const alertTitle = newBookingAlerts.length > 1
      ? `🔔 (${newBookingAlerts.length}) NOVOS AGENDAMENTOS!`
      : '🔔 NOVO AGENDAMENTO!';
    document.title = alertTitle;
    const titleInterval = setInterval(() => {
      showingAlertTitle = !showingAlertTitle;
      document.title = showingAlertTitle ? alertTitle : originalTitle;
    }, 900);
    return () => {
      clearInterval(titleInterval);
      document.title = originalTitle;
    };
  }, [newBookingAlerts.length]);

  // Ensure alarm stops if App unmounts
  useEffect(() => {
    return () => {
      stopLoudBookingBellAlarm();
    };
  }, []);

  // Modals state
  const [aboutModalOpen, setAboutModalOpen] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('angelica_about_modal_seen');
    } catch {
      return true;
    }
  });
  const [faqModalOpen, setFaqModalOpen] = useState<boolean>(false);
  const [myBookingsModalOpen, setMyBookingsModalOpen] = useState<boolean>(false);
  const [manualBookingModalOpen, setManualBookingModalOpen] = useState<boolean>(false);
  const [manualBookingInitialDate, setManualBookingInitialDate] = useState<string | undefined>(undefined);
  const [manualBookingInitialTime, setManualBookingInitialTime] = useState<string | undefined>(undefined);
  const [manualBookingInitialProfessionalId, setManualBookingInitialProfessionalId] = useState<string | undefined>(undefined);
  const [manualBookingEncaixeMode, setManualBookingEncaixeMode] = useState<boolean>(false);
  const [manualBookingOpenCount, setManualBookingOpenCount] = useState<number>(0);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(() => getTodaySaoPauloIso());
  const [blockModalOpen, setBlockModalOpen] = useState<boolean>(false);
  const [blockModalInitialDate, setBlockModalInitialDate] = useState<string | undefined>(undefined);
  const [blockModalInitialStartTime, setBlockModalInitialStartTime] = useState<string | undefined>(undefined);
  const [blockModalInitialEndTime, setBlockModalInitialEndTime] = useState<string | undefined>(undefined);
  const [blockModalInitialProfessionalId, setBlockModalInitialProfessionalId] = useState<string | undefined>(undefined);
  const [newClientModalOpen, setNewClientModalOpen] = useState<boolean>(false);

  const isPreviewSimulation = Boolean(simulatedProfessionalId && adminSessionMeta.role === 'owner');
  const effectiveSessionRole: AdminSessionRole = isPreviewSimulation ? 'professional' : adminSessionMeta.role;
  const effectiveSessionProfessionalId = isPreviewSimulation
    ? simulatedProfessionalId!
    : adminSessionMeta.professionalId;
  const isProfessionalRestricted = effectiveSessionRole === 'professional';
  const activeSessionProfessional =
    professionals.find(p => p.id === effectiveSessionProfessionalId) || null;
  const effectiveCanViewOwnSummary = isProfessionalRestricted
    ? Boolean(activeSessionProfessional?.canViewOwnSummary ?? adminSessionMeta.canViewOwnSummary)
    : true;
  const publicSafeProfessionals = sanitizeProfessionalsForPublic(professionals);
  const visibleAdminAppointments = isProfessionalRestricted
    ? filterAppointmentsByProfessional(appointments, effectiveSessionProfessionalId)
    : appointments;

  // Merge authoritative remote all-day blocked dates per professional (without ever duplicating
  // existing sheet blocks whose date is formatted DD/MM/YYYY, and never leaking another professional's block).
  useEffect(() => {
    if (READ_ONLY_PREVIEW || appMode !== 'admin') return;
    const targetProfEntries: Array<[string, string[]]> = isProfessionalRestricted
      ? [[effectiveSessionProfessionalId, publicBlockedDatesByProfessional[effectiveSessionProfessionalId] || []]]
      : Object.keys(publicBlockedDatesByProfessional).length > 0
      ? Object.entries(publicBlockedDatesByProfessional)
      : [[OWNER_PROFESSIONAL_ID, publicBlockedDates]];

    const activeRemoteKeySet = new Set<string>();
    const desiredRemoteBlocks: Appointment[] = [];

    for (const [profId, dates] of targetProfEntries) {
      const normalizedProfId = String(profId || OWNER_PROFESSIONAL_ID).trim().toLowerCase() || OWNER_PROFESSIONAL_ID;
      const profName = resolveProfessionalName(normalizedProfId, professionals);
      for (const rawDate of dates || []) {
        const canonicalDate = normalizeCanonicalAppointmentDate(String(rawDate || ''));
        if (!canonicalDate) continue;
        const compositeKey = `${normalizedProfId}::${canonicalDate}`;
        if (activeRemoteKeySet.has(compositeKey)) continue;
        activeRemoteKeySet.add(compositeKey);
        desiredRemoteBlocks.push({
          id: `apt-block-remote-${normalizedProfId}-${canonicalDate.replace(/[^a-zA-Z0-9]/g, '')}`,
          clientName: 'Dia Bloqueado',
          clientPhone: '',
          date: canonicalDate,
          time: 'Dia Inteiro',
          serviceTitle: 'Bloqueio de Agenda',
          servicePrice: 'R$ 0,00',
          serviceDuration: 'Dia Inteiro',
          status: 'bloqueado' as const,
          paymentMode: 'sinal_40' as const,
          depositAmount: 0,
          depositStatus: 'liquidado' as const,
          professionalId: normalizedProfId,
          professionalName: profName
        });
      }
    }

    setAppointments(prev => {
      const nonSynthetic = prev.filter(a => !a.id.startsWith('apt-block-remote-'));
      const existingBlockKeys = new Set(
        nonSynthetic
          .filter(a => a.status === 'bloqueado')
          .map(a => {
            const profKey = resolveAppointmentProfessionalId(a);
            const dateKey = normalizeCanonicalAppointmentDate(String(a.date || ''));
            return dateKey ? `${profKey}::${dateKey}` : '';
          })
          .filter(Boolean)
      );
      const toAdd = desiredRemoteBlocks.filter(
        b => !existingBlockKeys.has(`${b.professionalId}::${b.date}`)
      );
      const next = toAdd.length > 0 ? [...toAdd, ...nonSynthetic] : nonSynthetic;
      if (
        next.length === prev.length &&
        next.every((item, idx) => item.id === prev[idx]?.id)
      ) {
        return prev;
      }
      return next;
    });
  }, [
    appMode,
    isProfessionalRestricted,
    effectiveSessionProfessionalId,
    publicBlockedDates,
    publicBlockedDatesByProfessional,
    professionals
  ]);

  useEffect(() => {
    if (appMode !== 'admin') return;
    if (!canAccessTabForRole(adminTab, effectiveSessionRole, effectiveCanViewOwnSummary)) {
      setAdminTab(getDefaultTabForRole(effectiveSessionRole));
    }
  }, [appMode, adminTab, effectiveSessionRole, effectiveCanViewOwnSummary]);

  const handleStartPreviewAsProfessional = (professionalId: string) => {
    if (adminSessionMeta.role !== 'owner' || professionalId === OWNER_PROFESSIONAL_ID) return;
    setSimulatedProfessionalId(professionalId);
    setSelectedCalendarProfessionalId(professionalId);
    setAdminTab('agenda-bloqueios');
  };

  const handleExitPreviewAsProfessional = () => {
    setSimulatedProfessionalId(null);
    setAdminTab('equipe-profissionais');
  };

  const openManualBookingModal = (options?: { date?: string; time?: string; encaixe?: boolean; professionalId?: string }) => {
    setManualBookingInitialDate(resolveInitialManualBookingDate(options?.date));
    setManualBookingInitialTime(options?.time);
    setManualBookingInitialProfessionalId(
      isProfessionalRestricted
        ? effectiveSessionProfessionalId
        : (options?.professionalId || (adminTab === 'agenda-bloqueios' ? selectedCalendarProfessionalId : OWNER_PROFESSIONAL_ID))
    );
    setManualBookingEncaixeMode(Boolean(options?.encaixe));
    setManualBookingOpenCount(count => count + 1);
    setManualBookingModalOpen(true);
  };

  // Disable service writes during the isolated read-only preview.
  const handleUpdateService = async (updated: Service) => {
    if (READ_ONLY_PREVIEW) throw new Error('Edição de serviços desativada na pré-visualização.');
    const res = await saveRemoteService(updated, adminSessionToken);
    if (!res.success) throw new Error(res.error || 'Falha ao atualizar procedimento na planilha oficial.');
    const finalService = res.service || updated;
    setServices(prev => prev.map(s => (s.id === finalService.id ? finalService : s)));
    if (selectedService?.id === finalService.id) setSelectedService(finalService);
    try {
      await refreshOfficialCatalog();
    } catch (refreshError) {
      console.error('[Official service catalogue] Post-update refresh failed:', refreshError);
    }
  };

  const handleAddService = async (newService: Service) => {
    if (READ_ONLY_PREVIEW) throw new Error('Criação de serviços desativada na pré-visualização.');
    const res = await saveRemoteService(newService, adminSessionToken);
    if (!res.success) throw new Error(res.error || 'Falha ao salvar serviço na planilha oficial.');
    const finalService = res.service || newService;
    setServices(prev => [finalService, ...prev.filter(s => s.id !== finalService.id)]);
    try {
      await refreshOfficialCatalog();
    } catch (refreshError) {
      console.error('[Official service catalogue] Post-add refresh failed:', refreshError);
    }
  };

  const handleDeleteService = async (id: string) => {
    if (READ_ONLY_PREVIEW) throw new Error('Alteração de serviços desativada na pré-visualização.');
    const res = await deleteRemoteService(id, adminSessionToken);
    if (!res.success) throw new Error(res.error || 'Falha ao desativar serviço na planilha oficial.');
    setServices(prev => {
      const remaining = prev.filter(s => s.id !== id);
      if (selectedService?.id === id) setSelectedService(undefined);
      return remaining;
    });
  };

  // Handlers for client booking
  const handleSelectService = (service: Service, preferredProfessionalId?: string) => {
    setPromptSelectService(false);
    setSelectedService(service);
    setSelectedBookingProfessionalId(preferredProfessionalId);
    setBookingModalOpen(true);
  };

  const handleCloseBookingModal = () => {
    setBookingModalOpen(false);
    setSelectedService(undefined);
    setSelectedBookingProfessionalId(undefined);
  };

  const handleOpenBookingFromCta = () => {
    const resolved = selectedService
      ? activeServices.find(service => service.id === selectedService.id)
      : undefined;
    if (resolved) {
      setPromptSelectService(false);
      setBookingModalOpen(true);
      return;
    }
    setPromptSelectService(true);
    const el = document.getElementById('catalogo-vitrine');
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleBookingConfirmed = (newApt: Appointment) => {
    if (READ_ONLY_PREVIEW) return;
    setAppointments(prev => expandRecurringAppointments([newApt, ...prev.filter(a => a.id !== newApt.id)]));
    setPublicAvailability(prev => [newApt, ...prev.filter(a => a.id !== newApt.id)]);
    // Notify any open Admin Panel tab in this browser without ringing on the public customer page.
    broadcastNewBookingToAdminTabs(newApt);
    fetchPublicAvailability().then(res => {
      if (res.success) {
        if (Array.isArray(res.appointments)) setPublicAvailability(res.appointments);
        if (Array.isArray(res.blockedDates)) setPublicBlockedDates(res.blockedDates);
        if (res.blockedDatesByProfessional && typeof res.blockedDatesByProfessional === 'object') {
          setPublicBlockedDatesByProfessional(res.blockedDatesByProfessional);
        }
      }
    }).catch(() => {});
  };

  const handleUpdateAppointment = async (
    updated: Appointment,
    options?: { editScope?: 'single' | 'series'; originalDate?: string; allowClientOverlap?: boolean; skipRefresh?: boolean }
  ) => {
    if (READ_ONLY_PREVIEW) throw new Error('Alterações de agendamentos desativadas na pré-visualização.');
    const editScope = options?.editScope || 'single';
    // Persist to backend / Google Sheets official storage
    const result = await updateRemoteAppointment(updated, adminSessionToken, {
      editScope,
      originalDate: options?.originalDate,
      allowClientOverlap: options?.allowClientOverlap
    });
    if (!result.success || !result.persisted) {
      const err: any = new Error(result.error || 'Falha ao atualizar o agendamento no servidor.');
      if (result.clientOverlap || result.code === 'CLIENT_OVERLAP') {
        err.clientOverlap = true;
        err.code = 'CLIENT_OVERLAP';
      }
      throw err;
    }

    const finalized = result.appointment ? { ...updated, ...result.appointment } : updated;
    setAppointments(prev => {
      if (finalized.recurrence?.seriesId && editScope === 'series') {
        if (finalized.status === 'cancelado') {
          return cancelRecurringSeries(prev, finalized.recurrence.seriesId, { fromDate: finalized.date });
        }
        return updateRecurringSeries(
          prev,
          finalized.recurrence.seriesId,
          {
            time: finalized.time,
            serviceId: finalized.serviceId,
            serviceTitle: finalized.serviceTitle,
            additionalServiceIds: finalized.additionalServiceIds,
            servicePrice: finalized.servicePrice,
            totalPrice: finalized.totalPrice,
            originalPrice: finalized.originalPrice,
            discountAmount: finalized.discountAmount,
            customTotalPrice: finalized.customTotalPrice,
            serviceDuration: finalized.serviceDuration
          },
          { fromDate: finalized.date }
        );
      }
      if (finalized.recurrence?.seriesId) {
        return updateSingleRecurringOccurrence(prev, finalized, options?.originalDate);
      }
      return expandRecurringAppointments(prev.map(a => (a.id === updated.id ? finalized : a)));
    });

    if (!options?.skipRefresh) {
      await refreshRemoteAppointments();
    }
    // A confirmação por WhatsApp é exclusiva da criação manual no painel administrativo.
    // Alterar o estado de um agendamento existente nunca dispara esta mensagem.
  };

  const handleDeleteAppointment = async (
    appointment: Appointment,
    options?: { skipRefresh?: boolean }
  ) => {
    if (READ_ONLY_PREVIEW) throw new Error('Exclusão de agendamentos desativada na pré-visualização.');
    const token = getStoredAdminSessionToken(adminSessionToken);
    const isGoogleCalendarBlock = appointment.id.startsWith('gcal-busy-');
    const result = isGoogleCalendarBlock
      ? await deleteRemoteGoogleCalendarBlock(appointment.id, token)
      : await deleteRemoteAppointment(appointment.id, token);
    if (!result.success) {
      throw new Error(result.error || 'Não foi possível remover o bloqueio.');
    }

    if (appointment.recurrence?.seriesId) {
      const seriesId = appointment.recurrence.seriesId;
      setAppointments(prev => {
        const remaining = prev.filter(a => a.id !== appointment.id);
        return cancelRecurringSeries(remaining, seriesId, { fromDate: appointment.date });
      });
    } else {
      setAppointments(prev => prev.filter(a => a.id !== appointment.id));
    }
    if (isGoogleCalendarBlock && !options?.skipRefresh) {
      await refreshRemoteAppointments(true);
    }
  };

  const handleDeleteClient = async (client: ClientProfile) => {
    if (READ_ONLY_PREVIEW) { window.alert('Exclusão de clientes desativada na pré-visualização.'); return; }
    clientsSyncVersionRef.current += 1;
    const token = getStoredAdminSessionToken(adminSessionToken);
    const result = await deleteRemoteClient(client.id, token);
    if (!result.success && result.error) {
      console.warn('[Exclusão de cliente] Aviso:', result.error);
    }
    clientsSyncVersionRef.current += 1;
    setClients(prev => prev.filter(c => c.id !== client.id && normalizeClientPhoneKey(c.phone) !== normalizeClientPhoneKey(client.phone)));
  };

  const handleUpdateClient = async (updated: ClientProfile) => {
    if (READ_ONLY_PREVIEW) { throw new Error('Alterações de clientes desativadas na pré-visualização.'); }
    clientsSyncVersionRef.current += 1;
    const result = await saveRemoteClient(updated, adminSessionToken);
    if (!result.success) {
      throw new Error('Não foi possível salvar o perfil da cliente na planilha oficial. ' + (result.error || ''));
    }
    clientsSyncVersionRef.current += 1;
    const confirmedClient: ClientProfile = result.client ? { ...updated, ...result.client } : updated;
    const updatedPhoneKey = normalizeClientPhoneKey(confirmedClient.phone);
    setClients(prev => {
      let matched = false;
      const next = prev.map(c => {
        const sameId = c.id === confirmedClient.id || c.id === updated.id;
        const samePhone = Boolean(updatedPhoneKey && normalizeClientPhoneKey(c.phone) === updatedPhoneKey);
        if (sameId || samePhone) {
          matched = true;
          return confirmedClient;
        }
        return c;
      });
      return matched ? next : mergeClients([confirmedClient, ...next]);
    });
  };

  const handleOverviewAppointmentSave = async (
    updated: Appointment,
    options?: { editScope?: 'single' | 'series'; originalDate?: string; allowClientOverlap?: boolean }
  ) => {
    await handleUpdateAppointment(updated, options);
  };

  const handleOverviewAppointmentDelete = async (appointment: Appointment) => {
    if (READ_ONLY_PREVIEW) {
      window.alert('Exclusão desativada na pré-visualização. Nenhuma alteração foi feita na planilha oficial.');
      return;
    }
    try {
      await handleDeleteAppointment(appointment);
    } catch (err: any) {
      window.alert('Não foi possível excluir o agendamento: ' + (err.message || 'erro desconhecido.'));
    }
  };

  const handleManualBookingSave = async (newApt: Appointment) => {
    if (READ_ONLY_PREVIEW) { window.alert('Agendamentos manuais desativados na pré-visualização.'); return; }
    // Mark admin-created manual booking as already seen so it does not trigger the incoming-booking alarm.
    if (newApt.id) seenNotificationIdsRef.current.add(String(newApt.id));
    const savedProfId = resolveAppointmentProfessionalId(newApt);
    const savedDateIso = normalizeCanonicalAppointmentDate(String(newApt.date || ''));
    if (!isProfessionalRestricted) {
      setSelectedCalendarProfessionalId(savedProfId);
    }
    if (savedDateIso && /^\d{4}-\d{2}-\d{2}$/.test(savedDateIso)) {
      setSelectedCalendarDate(savedDateIso);
    }
    // 1. Atualiza lista local imediatamente expandindo a recorrência e evitando duplicações
    setAppointments(prev => {
      const merged = [newApt, ...prev.filter(a => a.id !== newApt.id)];
      return expandRecurringAppointments(merged);
    });

    // Client profiles are read from the official Clientes sheet after the booking is saved.

    // 3. Re-sincroniza imediatamente com a planilha oficial do Google Sheets (fonte da verdade)
    const shouldSyncGoogleCalendar = !isProfessionalRestricted && savedProfId === OWNER_PROFESSIONAL_ID;
    await refreshRemoteAppointments(shouldSyncGoogleCalendar);
    if (!isProfessionalRestricted) {
      const clientsResult = await fetchRemoteClients(adminSessionToken);
      if (clientsResult.success) setClients(mergeClients(clientsResult.clients));
    }

    if (newApt.whatsappStatus === 'enviado' || newApt.whatsappStatus === 'simulado') {
      setWaGlobalToast({
        message: `Confirmação de agendamento disparada via WhatsApp para ${newApt.clientName} (${newApt.clientPhone})!`,
        clientName: newApt.clientName,
        clientPhone: newApt.clientPhone,
        success: true
      });
      setTimeout(() => setWaGlobalToast(null), 6000);
    }
  };

  const handleNewClientSave = async (newClient: ClientProfile) => {
    clientsSyncVersionRef.current += 1;
    const result = await saveRemoteClient(newClient, adminSessionToken);
    if (!result.success) {
      window.alert('Não foi possível cadastrar a cliente na planilha oficial. ' + (result.error || ''));
      return;
    }
    clientsSyncVersionRef.current += 1;
    setClients(prev => mergeClients([newClient, ...prev]));
    setNewClientModalOpen(false);
  };

  const handleBlockConfirm = async (data: BlockScheduleData): Promise<{ success: boolean; error?: string }> => {
    const startDate = String(data.date || '').trim();
    const endDate = String(data.endDate || data.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) {
      return { success: false, error: 'Selecione um intervalo de datas válido.' };
    }

    const dates: string[] = [];
    const cursor = new Date(startDate + 'T12:00:00Z');
    const last = new Date(endDate + 'T12:00:00Z');
    while (cursor <= last) {
      dates.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      if (dates.length > 366) return { success: false, error: 'O intervalo não pode ultrapassar 366 dias.' };
    }

    const isAllDay = data.timeSpan === 'Dia Inteiro';
    const intervalMatch = String(data.timeSpan).match(/(\d{1,2}:\d{2})\s*(?:às|as|-)\s*(\d{1,2}:\d{2})/i);
    const targetProfId = data.professionalId || blockModalInitialProfessionalId || OWNER_PROFESSIONAL_ID;
    const targetProfName = resolveProfessionalName(targetProfId, professionals);
    const blocks = dates.map(date => {
      const id = `apt-block-${date.replace(/-/g, '')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const blockApt: Appointment = {
        id,
        clientName: isAllDay ? 'Dia Bloqueado' : 'Horário Bloqueado',
        clientPhone: '',
        serviceTitle: isAllDay ? `Bloqueio de Agenda — ${data.reason}` : `Bloqueio: ${data.reason}`,
        servicePrice: 'R$ 0,00',
        serviceDuration: data.timeSpan,
        professionalId: targetProfId,
        professionalName: targetProfName,
        date,
        time: isAllDay ? 'Dia Inteiro' : data.timeSpan,
        status: 'bloqueado',
        paymentMode: 'sinal_40',
        depositAmount: 0,
        depositStatus: 'liquidado',
        notes: data.notes || (isAllDay ? `${data.reason} — dia inteiro bloqueado pela administração` : `Bloqueado: ${data.reason}`),
        blockReason: data.reason
      };
      return {
        appointment: blockApt,
        schedule: {
          id,
          date,
          allDay: isAllDay,
          startTime: intervalMatch?.[1],
          endTime: intervalMatch?.[2],
          reason: data.reason,
          active: true,
          professionalId: targetProfId
        }
      };
    });

    const savedScheduleIds: string[] = [];
    const savedAppointmentIds: string[] = [];
    for (const item of blocks) {
      const saved = await saveRemoteScheduleBlock(item.schedule, adminSessionToken);
      if (!saved.success) {
        await Promise.all(savedScheduleIds.map(id => deleteRemoteScheduleBlock(id, adminSessionToken)));
        return { success: false, error: saved.error || `Não foi possível salvar o bloqueio de ${item.schedule.date}.` };
      }
      savedScheduleIds.push(item.schedule.id);
    }

    for (const item of blocks) {
      const result = await submitBlockSchedule(item.appointment, adminSessionToken);
      if (!result.success || !result.persisted) {
        await Promise.all(savedScheduleIds.map(id => deleteRemoteScheduleBlock(id, adminSessionToken)));
        await Promise.all(savedAppointmentIds.map(id => deleteRemoteAppointment(id, adminSessionToken)));
        return { success: false, error: result.error || `Não foi possível salvar o bloqueio de ${item.appointment.date} na agenda.` };
      }
      savedAppointmentIds.push(item.appointment.id);
    }

    savedAppointmentIds.forEach(id => seenNotificationIdsRef.current.add(String(id)));
    setAppointments(prev => [...blocks.map(item => item.appointment), ...prev.filter(a => !savedAppointmentIds.includes(a.id))]);
    await refreshRemoteAppointments();
    return { success: true };
  };

  const handleSaveEditedBlock = async (updatedBlock: Appointment) => {
    if (READ_ONLY_PREVIEW) throw new Error('Edição de bloqueios desativada na pré-visualização.');
    const parsedRange = parseBlockTimeRange(updatedBlock.time);
    const blockProfId = resolveAppointmentProfessionalId(updatedBlock);
    const scheduleBlockSaved = await saveRemoteScheduleBlock(
      {
        id: updatedBlock.id,
        date: updatedBlock.date,
        allDay: parsedRange.isAllDay,
        startTime: parsedRange.isAllDay ? undefined : parsedRange.startTime,
        endTime: parsedRange.isAllDay ? undefined : parsedRange.endTime,
        reason: updatedBlock.blockReason || 'Bloqueio pelo Painel',
        active: true,
        professionalId: blockProfId
      },
      adminSessionToken
    );
    if (!scheduleBlockSaved.success) {
      throw new Error(scheduleBlockSaved.error || 'Não foi possível atualizar o bloqueio na aba de disponibilidade.');
    }

    const aptUpdated = await updateRemoteAppointment(updatedBlock, adminSessionToken);
    if (!aptUpdated.success || !aptUpdated.persisted) {
      throw new Error(aptUpdated.error || 'Não foi possível atualizar o bloqueio na aba de agendamentos.');
    }

    setAppointments(prev => prev.map(a => (a.id === updatedBlock.id ? updatedBlock : a)));
    await refreshRemoteAppointments();
    fetchPublicAvailability()
      .then(res => {
        if (res.success) {
          if (Array.isArray(res.appointments)) setPublicAvailability(res.appointments);
          if (Array.isArray(res.blockedDates)) setPublicBlockedDates(res.blockedDates);
          if (res.blockedDatesByProfessional && typeof res.blockedDatesByProfessional === 'object') {
            setPublicBlockedDatesByProfessional(res.blockedDatesByProfessional);
          }
        }
      })
      .catch(() => {});
  };

  const pendingPixGroups = getPendingPixGroups(appointments, services, finishingAddons);
  const pendingPixCount = pendingPixGroups.length;
  const pendingPixClientNames = extractPendingPixClientNames(pendingPixGroups);

  if (publicAnamneseRoute) {
    return (
      <PublicAnamnesePage
        initialType={publicAnamneseRoute.type}
        initialName={publicAnamneseRoute.name}
        initialPhone={publicAnamneseRoute.phone}
        onGoToHome={() => {
          setPublicAnamneseRoute(null);
          if (typeof window !== 'undefined') {
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('anamnese');
              url.searchParams.delete('nome');
              url.searchParams.delete('telefone');
              window.history.replaceState({}, '', url.pathname + url.search);
            } catch {}
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FBF7F2] text-[#49382E] font-jakarta antialiased selection:bg-[#E8D3C7] selection:text-[#49382E]">
      {/* ========================================================
          PUBLIC CLIENT EXPERIENCE
      ======================================================== */}
      {appMode === 'public' && (
        <div className="w-full min-h-screen bg-[#FBF7F2] flex flex-col pb-20 sm:pb-12">
          {/* Public Header */}
          <HeaderPublic
            studioWhatsApp={String(whatsappConfig?.phone || '')}
            studioCityLabel={studioAddress.city ? [studioAddress.city, studioAddress.state].filter(Boolean).join(' • ') : ''}
            onOpenBooking={handleOpenBookingFromCta}
            onOpenMyBookings={() => setMyBookingsModalOpen(true)}
            onOpenAdmin={handleOpenAdminAccess}
            onOpenAbout={() => setAboutModalOpen(true)}
            onOpenFAQ={() => setFaqModalOpen(true)}
            onOpenServices={() => {
              const el = document.getElementById('catalogo-vitrine');
              el?.scrollIntoView({ behavior: 'smooth' });
            }}
          />

          {/* Main Public Content */}
          <main className="w-full pt-[168px] flex-1">
            {/* Hero Section with Official Gold Logo and Badges */}
            <HeroSection
              onStartBooking={handleOpenBookingFromCta}
              onOpenMyBookings={() => setMyBookingsModalOpen(true)}
              onViewServices={() => {
                const el = document.getElementById('catalogo-vitrine');
                el?.scrollIntoView({ behavior: 'smooth' });
              }}
            />

            {/* Vitrine de Procedimentos (Uses Dynamic Services) */}
            <ServiceCatalog
              services={services}
              onSelectService={handleSelectService}
              selectedServiceId={selectedService?.id}
              showSelectionPrompt={promptSelectService}
              catalogError={serviceCatalogError}
              catalogLoaded={serviceCatalogLoaded}
              professionals={publicSafeProfessionals}
              selectedProfessionalFilter={publicProfessionalFilter}
              onSelectProfessionalFilter={setPublicProfessionalFilter}
            />

            {/* Booking form is opened as a focused modal only after the client selects a service. */}
            {bookingModalOpen && selectedService && activeServices.some(s => s.id === selectedService.id) && publicAvailabilityLoaded && paymentConfigLoaded && paymentConfigConfigured && (
              <BookingWizard
                selectedService={activeServices.find(s => s.id === selectedService.id)!}
                onBookingConfirmed={handleBookingConfirmed}
                onClose={handleCloseBookingModal}
                timeSlots={timeSlots}
                blacklist={blacklist}
                studioAddress={studioAddress}
                studioWhatsApp={String(whatsappConfig?.phone || '')}
                paymentConfig={paymentConfig}
                services={activeServices}
                addons={finishingAddons}
                onSelectService={handleSelectService}
                appointments={publicAvailability}
                blockedDates={publicBlockedDates}
                blockedDatesByProfessional={publicBlockedDatesByProfessional}
                daySchedules={publicScheduleLoaded ? daySchedules : undefined}
                dateOverrides={publicScheduleLoaded ? dateScheduleOverrides : []}
                professionals={publicSafeProfessionals}
                initialProfessionalId={
                  selectedBookingProfessionalId ||
                  (publicProfessionalFilter !== 'all' ? publicProfessionalFilter : undefined)
                }
              />
            )}
            {bookingModalOpen && (!publicAvailabilityLoaded || !paymentConfigLoaded || !paymentConfigConfigured || activeServices.length === 0) && (
              <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#49382E]/60 p-4" role="dialog" aria-modal="true">
                <div className="w-full max-w-lg rounded-2xl border border-[#E8D9B5] bg-white p-6 text-center shadow-2xl">
                  <button type="button" onClick={handleCloseBookingModal} className="mb-4 ml-auto block rounded-full border border-[#E8D9B5] px-4 py-2 text-sm">Fechar</button>
                  {(!publicAvailabilityLoaded || !paymentConfigLoaded) ? (
                    <>
                      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#FBF2D5] text-[#9A7B20]">
                        <span className="material-symbols-outlined animate-spin text-2xl">progress_activity</span>
                      </div>
                      <h2 className="font-syne text-xl font-bold text-[#49382E]">Carregando agendamento</h2>
                      <p className="mt-2 text-sm text-[#786C63]">
                        {!publicAvailabilityLoaded
                          ? 'Conectando à agenda oficial e consultando os horários disponíveis…'
                          : 'Carregando as configurações oficiais de pagamento…'}
                      </p>
                      <p className="mt-2 text-xs text-[#786C63]">Isso pode levar alguns instantes. Por favor, aguarde.</p>
                    </>
                  ) : (
                    <>
                      <h2 className="font-syne text-xl font-bold text-[#49382E]">Agendamento temporariamente indisponível</h2>
                      <p className="mt-2 text-sm text-[#786C63]">
                        {!paymentConfigConfigured
                          ? 'Os dados oficiais de Pix ainda não foram cadastrados na planilha. Para evitar instruções de pagamento incorretas, não é possível continuar agora.'
                          : 'Não foi possível carregar o catálogo oficial de serviços. Nenhum serviço de demonstração será exibido. Tente novamente em instantes ou entre em contato com o espaço.'}
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Localização Nobre no Pontal da Cruz, São Sebastião SP */}
            <LocationSection studioAddress={studioAddress} />
          </main>

          {/* Public Footer */}
          <FooterPublic
            studioWhatsApp={String(whatsappConfig?.phone || '')}
            instagramUrl={String((whatsappConfig as WhatsAppConfig & { instagramUrl?: string }).instagramUrl || '')}
            onOpenAbout={() => setAboutModalOpen(true)}
            onOpenFAQ={() => setFaqModalOpen(true)}
            onOpenAdmin={handleOpenAdminAccess}
          />

          {/* ONLY ONE Floating Action Button on Public Website: Centered "Agendar" */}
          <div className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-40 pointer-events-auto">
            <button
              type="button"
              onClick={handleOpenBookingFromCta}
              className="flex items-center gap-2 px-6 py-3 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta font-bold text-xs sm:text-sm shadow-[0_10px_25px_-3px_rgba(212,175,55,0.45),0_4px_12px_rgba(73,56,46,0.15)] border border-[#E8D9B5] transition-all cursor-pointer transform active:scale-95 whitespace-nowrap min-h-[46px]"
              style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
              title="Agendar Horário no Espaço"
            >
              <span className="material-symbols-outlined text-[19px]">calendar_month</span>
              <span>Agendar</span>
            </button>
          </div>

          {/* Admin Login Modal (Password Protected) */}
          {adminLoginModalOpen && (
            <div className="fixed inset-0 z-50 bg-[#49382E]/60 backdrop-blur-md flex items-center justify-center p-4">
              <div className="bg-[#FFFFFF] p-6 sm:p-8 rounded-3xl max-w-md w-full border border-[#E8D9B5] shadow-2xl relative text-center animate-fadeIn">
                <button
                  type="button"
                  onClick={() => {
                    setAdminLoginModalOpen(false);
                    setAdminPasswordInput('');
                    setAdminLoginError(null);
                  }}
                  className="absolute top-4 right-4 w-10 h-10 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>

                <div className="w-16 h-16 rounded-2xl bg-[#FBF2D5] text-[#D4AF37] mx-auto flex items-center justify-center mb-4 border border-[#E8D9B5]">
                  <span className="material-symbols-outlined text-[32px]">admin_panel_settings</span>
                </div>

                <h3 className="font-syne text-xl sm:text-2xl text-[#49382E] font-bold">
                  Painel do Espaço
                </h3>
                <p className="font-jakarta text-xs text-[#786C63] mt-1 mb-5">
                  Escolha seu perfil de acesso. Profissionais da equipe acessam somente a própria agenda, sem ver o financeiro da Angélica.
                </p>

                <form onSubmit={handleAdminLogin} className="space-y-4 text-left font-jakarta text-xs">
                  <div>
                    <label className="block text-[#49382E] font-semibold mb-1.5">Perfil de Acesso</label>
                    <div className="grid grid-cols-1 gap-2">
                      {professionals.filter(p => p.isOwner || p.active !== false).map(prof => {
                        const isSelected = loginProfileId === prof.id;
                        return (
                          <button
                            key={prof.id}
                            type="button"
                            onClick={() => {
                              setLoginProfileId(prof.id);
                              setAdminLoginError(null);
                            }}
                            className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#FBF2D5] border-[#D4AF37] text-[#3C2F00] shadow-xs'
                                : 'bg-[#FDFBF9] border-[#E8D9B5] text-[#49382E] hover:bg-[#F7EFEA]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-7 h-7 rounded-full flex items-center justify-center text-white font-syne text-xs font-bold shrink-0"
                                style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                              >
                                {prof.name.charAt(0).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <span className="font-bold block truncate">{prof.name}</span>
                                <span className="text-[10px] text-[#786C63] block">
                                  {prof.isOwner
                                    ? 'Titular • Acesso Completo (Agenda + Financeiro)'
                                    : 'Profissional • Somente Própria Agenda (Sem Financeiro)'}
                                </span>
                              </div>
                            </div>
                            <span className="material-symbols-outlined text-[18px] text-[#D4AF37] shrink-0">
                              {isSelected ? 'radio_button_checked' : 'radio_button_unchecked'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[#49382E] font-semibold mb-1">
                      {loginProfileId === OWNER_PROFESSIONAL_ID
                        ? 'Senha Administrativa da Angélica'
                        : `Senha / PIN Individual (${resolveProfessionalName(loginProfileId, professionals)})`}
                    </label>
                    <input
                      type="password"
                      required
                      autoFocus
                      disabled={isVerifyingAdminLogin}
                      placeholder={loginProfileId === OWNER_PROFESSIONAL_ID ? 'Digite a senha oficial...' : 'Digite sua senha/PIN individual...'}
                      value={adminPasswordInput}
                      onChange={e => setAdminPasswordInput(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37] text-base sm:text-sm min-h-[44px] disabled:opacity-60"
                    />
                  </div>

                  {adminLoginError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-[11px] leading-relaxed">
                      {adminLoginError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isVerifyingAdminLogin}
                    className="w-full py-3.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-sm font-bold transition-all shadow-md cursor-pointer active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isVerifyingAdminLogin ? (
                      <>
                        <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                        <span>Verificando credencial...</span>
                      </>
                    ) : (
                      <span>Entrar no Painel do Espaço</span>
                    )}
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================
          ADMIN MASTER ARTIST EXPERIENCE
      ======================================================== */}
      {appMode === 'admin' && (
        <div className="w-full min-h-screen bg-[#FBF7F2] text-[#49382E] flex">
          {/* Admin Sidebar */}
          <AdminSidebar
            activeTab={adminTab}
            onSelectTab={(nextTab) => {
              if (canAccessTabForRole(nextTab, effectiveSessionRole, effectiveCanViewOwnSummary)) {
                setAdminTab(nextTab);
              }
            }}
            onSwitchToPublic={handleViewAsClient}
            onLogout={handleAdminLogout}
            isOpenMobile={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            pendingPixCount={isProfessionalRestricted ? 0 : pendingPixCount}
            pendingPixClientNames={isProfessionalRestricted ? [] : pendingPixClientNames}
            professionalsCount={professionals.length}
            maxProfessionals={MAX_PROFESSIONALS}
            sessionRole={effectiveSessionRole}
            sessionProfessional={activeSessionProfessional}
            canViewOwnSummary={effectiveCanViewOwnSummary}
            isPreviewSimulation={isPreviewSimulation}
            onExitPreviewSimulation={handleExitPreviewAsProfessional}
          />

          {/* Admin Main Body Container */}
          <div className="flex-1 xl:pl-72 flex flex-col min-w-0 min-h-screen">
            {/* Admin Header */}
            <AdminHeader
              onOpenManualBooking={() =>
                openManualBookingModal(
                  adminTab === 'agenda-bloqueios' ? { date: selectedCalendarDate } : undefined
                )
              }
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
              onSwitchToPublic={handleViewAsClient}
              searchQuery={adminSearch}
              onSearchChange={setAdminSearch}
              isProfessionalRestricted={isProfessionalRestricted}
              sessionProfessionalName={activeSessionProfessional?.name}
              sessionProfessionalAvatarColor={activeSessionProfessional?.avatarColor}
              sessionProfessionalPhotoUrl={activeSessionProfessional?.photoUrl}
              bellEnabled={bellEnabled}
              isAudioUnlocked={audioUnlocked}
              isBellRinging={newBookingAlerts.length > 0}
              browserNotificationPermission={browserNotifPermission}
              onToggleBellEnabled={handleToggleBellEnabled}
              onTestLoudBell={handleTestLoudBell}
              onEnableBrowserNotifications={handleEnableBrowserNotifications}
              onUnlockAudio={handleUnlockAudio}
            />

            {/* Persistent Pop-Up Bell Alert for Incoming Bookings (owner only) */}
            {!isProfessionalRestricted && (
              <NewBookingBellModal
                alerts={newBookingAlerts}
                isAudioBlocked={audioBlockedDuringAlert}
                isBellSoundEnabled={bellEnabled || newBookingAlerts.some(item => item.isTestPreview)}
                onUnlockAudio={handleUnlockAudio}
                onCloseAndSilence={handleCloseAndSilenceBell}
                onReviewPix={() => {
                  handleCloseAndSilenceBell();
                  setAdminTab('confirmacao-sinais-pix');
                }}
                onOpenCalendar={() => {
                  handleCloseAndSilenceBell();
                  setAdminTab('agenda-bloqueios');
                }}
              />
            )}

            {/* Admin Tab View Content */}
            <main className="flex-1 pt-24 px-4 sm:px-6 lg:px-8 pb-16">
              {/* Preview Simulation Banner when Angélica clicks "Ver painel como Angelina" */}
              {isPreviewSimulation && activeSessionProfessional && (
                <div className="mb-5 p-4 rounded-2xl bg-[#FBF2D5] border-2 border-[#D4AF37] shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="material-symbols-outlined text-[#9A7410] text-[22px] shrink-0 mt-0.5">visibility</span>
                    <div>
                      <strong className="font-syne text-sm text-[#3C2F00] block">
                        Pré-visualizando o painel restrito de {activeSessionProfessional.name}
                      </strong>
                      <p className="font-jakarta text-xs text-[#49382E] mt-0.5">
                        É exatamente isso que ela vê ao entrar: <strong>nenhum dado financeiro da Angélica</strong>, sem Sinais Pix, sem Clientes e sem Configurações.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleExitPreviewAsProfessional}
                    className="px-4 py-2 rounded-full bg-[#3C2F00] hover:bg-[#49382E] text-white font-jakarta text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    <span>Voltar para Painel da Angélica (Titular)</span>
                  </button>
                </div>
              )}

              {/* Monthly Asaas Pix Notice (Owner only — hidden for Angelina and other professionals) */}
              {!isProfessionalRestricted && !isPreviewPinSession && saasBillingStatus?.cycle?.showNotice && (
                <SaasMonthlyPixNotice
                  status={saasBillingStatus}
                  adminSessionToken={adminSessionToken}
                  isChecking={isCheckingSaasBilling}
                  onStatusUpdated={setSaasBillingStatus}
                  onRefreshStatus={refreshSaasBillingStatus}
                />
              )}

              {!(!isProfessionalRestricted && !isPreviewPinSession && saasBillingStatus?.cycle?.locked) && (
                <>
              {/* Sync Status Banner */}
              <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl bg-white border border-[#E8D9B5] shadow-sm">
                <div className="flex items-center gap-3">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    remoteAppointmentsError
                      ? 'bg-amber-100 text-amber-700 border border-amber-300'
                      : isLoadingRemoteAppointments
                      ? 'bg-[#FBF2D5] text-[#D4AF37] border border-[#E8D9B5]'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}>
                    <span className={`material-symbols-outlined text-[20px] ${isLoadingRemoteAppointments ? 'animate-spin' : ''}`}>
                      {remoteAppointmentsError ? 'cloud_off' : isLoadingRemoteAppointments ? 'sync' : 'cloud_done'}
                    </span>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-syne text-xs font-bold text-[#49382E]">
                        {remoteAppointmentsError
                          ? 'Falha ao conectar com Google Sheets'
                          : isLoadingRemoteAppointments
                          ? 'Sincronizando na Nuvem'
                          : isProfessionalRestricted
                          ? `Agenda Individual — ${activeSessionProfessional?.shortName || 'Profissional'}`
                          : 'Sincronizado na Nuvem'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        remoteAppointmentsError
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {visibleAdminAppointments.length} {visibleAdminAppointments.length === 1 ? 'agendamento' : 'agendamentos'}
                      </span>
                    </div>
                    {remoteAppointmentsError && (
                      <p className="font-jakarta text-[11px] text-[#786C63] mt-0.5">
                        Aviso: {remoteAppointmentsError}
                      </p>
                    )}
                  </div>
                </div>

                {!isPreviewPinSession && (
                  <div className="flex items-center gap-2 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => void refreshRemoteAppointments(!isProfessionalRestricted)}
                      disabled={isLoadingRemoteAppointments}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F7EFEA] hover:bg-[#E8D9B5] text-[#49382E] font-jakarta text-xs font-semibold border border-[#E8D9B5] transition-all cursor-pointer disabled:opacity-50"
                      title={isProfessionalRestricted ? 'Atualizar sua agenda' : 'Sincronizar Google Agenda e atualizar planilha'}
                    >
                      <span className={`material-symbols-outlined text-[16px] ${isLoadingRemoteAppointments ? 'animate-spin' : ''}`}>
                        refresh
                      </span>
                      <span>{isLoadingRemoteAppointments ? 'Sincronizando...' : 'Atualizar'}</span>
                    </button>
                  </div>
                )}
              </div>

              {!isProfessionalRestricted && adminTab === 'visao-geral' && (
                <OverviewTab
                  onOpenManualBooking={() => openManualBookingModal()}
                  onNavigateToTab={setAdminTab}
                  onOpenAgendaForDate={(dateIso, professionalId) => {
                    if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
                      setSelectedCalendarDate(dateIso);
                    }
                    if (professionalId) {
                      setSelectedCalendarProfessionalId(professionalId);
                    }
                    setAdminTab('agenda-bloqueios');
                  }}
                  onSelectAppointmentForReview={_name => {
                    setAdminTab('gestao-clientes');
                  }}
                  todayAppointments={appointments.filter(a => {
                    if (a.status === 'cancelado' || a.status === 'bloqueado') return false;
                    const value = String(a.date || '').trim();
                    const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                    const br = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
                    const dateKey = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : br ? `${br[3]}-${br[2]}-${br[1]}` : '';
                    const todayParts = new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
                    const todayValues = Object.fromEntries(todayParts.map(part => [part.type, part.value]));
                    const todayKey = `${todayValues.year}-${todayValues.month}-${todayValues.day}`;
                    return dateKey === todayKey;
                  })}
                  allAppointments={appointments}
                  services={services}
                  addons={finishingAddons}
                  professionals={professionals}
                  onSaveAppointment={handleOverviewAppointmentSave}
                  onSaveEditedBlock={handleSaveEditedBlock}
                  onDeleteAppointment={handleOverviewAppointmentDelete}
                />
              )}

              {adminTab === 'agenda-bloqueios' && (
                <CalendarTab
                  onOpenBlockModal={(date, startTime, endTime, professionalId) => {
                    setBlockModalInitialDate(date);
                    setBlockModalInitialStartTime(startTime);
                    setBlockModalInitialEndTime(endTime);
                    setBlockModalInitialProfessionalId(
                      isProfessionalRestricted
                        ? effectiveSessionProfessionalId
                        : (professionalId || selectedCalendarProfessionalId)
                    );
                    setBlockModalOpen(true);
                  }}
                  onOpenExtraEncaixeModal={(date) => openManualBookingModal({ date, encaixe: true })}
                  onOpenManualBookingForDate={(date, time, professionalId) =>
                    openManualBookingModal({
                      date,
                      time,
                      professionalId: isProfessionalRestricted
                        ? effectiveSessionProfessionalId
                        : (professionalId || selectedCalendarProfessionalId)
                    })
                  }
                  selectedDateKey={selectedCalendarDate}
                  onSelectedDateChange={(date) => setSelectedCalendarDate(date)}
                  professionals={professionals}
                  selectedProfessionalId={
                    isProfessionalRestricted ? effectiveSessionProfessionalId : selectedCalendarProfessionalId
                  }
                  onSelectedProfessionalChange={setSelectedCalendarProfessionalId}
                  restrictedToProfessionalId={
                    isProfessionalRestricted ? effectiveSessionProfessionalId : undefined
                  }
                  hideFinancialAmounts={isProfessionalRestricted && !effectiveCanViewOwnSummary}
                  onOpenScheduleSettings={isProfessionalRestricted ? undefined : () => setAdminTab('configuracoes')}
                  onOpenTeamManager={isProfessionalRestricted ? undefined : () => setAdminTab('equipe-profissionais')}
                  onSelectClientForDossier={_name => {
                    if (!isProfessionalRestricted) setAdminTab('gestao-clientes');
                  }}
                  appointments={visibleAdminAppointments}
                  timeSlots={timeSlots}
                  daySchedules={daySchedules}
                  dateOverrides={dateScheduleOverrides}
                  services={services}
                  addons={finishingAddons}
                  onUpdateAppointment={handleUpdateAppointment}
                  onSaveEditedBlock={handleSaveEditedBlock}
                  onDeleteAppointment={handleDeleteAppointment}
                  onSaveProfessionals={isProfessionalRestricted ? undefined : handleSaveProfessionals}
                  onSyncCalendar={isProfessionalRestricted ? undefined : () => void refreshRemoteAppointments(true)}
                  isSyncingCalendar={isLoadingRemoteAppointments}
                />
              )}

              {isProfessionalRestricted && effectiveCanViewOwnSummary && activeSessionProfessional && adminTab === 'meu-resumo' && (
                <ProfessionalSummaryTab
                  professional={activeSessionProfessional}
                  appointments={visibleAdminAppointments}
                  services={services}
                  addons={finishingAddons}
                />
              )}

              {!isProfessionalRestricted && adminTab === 'equipe-profissionais' && (
                <TeamTab
                  professionals={professionals}
                  services={services}
                  appointments={appointments}
                  adminSessionToken={adminSessionToken}
                  onSaveProfessionals={handleSaveProfessionals}
                  onOpenProfessionalCalendar={(professionalId) => {
                    setSelectedCalendarProfessionalId(professionalId);
                    setAdminTab('agenda-bloqueios');
                  }}
                  onPreviewAsProfessional={handleStartPreviewAsProfessional}
                  onOpenOwnerScheduleSettings={() => setAdminTab('configuracoes')}
                  onOpenCreateService={() => setAdminTab('financeiro-servicos')}
                />
              )}

              {!isProfessionalRestricted && adminTab === 'confirmacao-sinais-pix' && (
                <PixReconciliationTab
                  appointments={appointments}
                  services={services}
                  addons={finishingAddons}
                  onUpdateAppointment={handleUpdateAppointment}
                  onDeleteAppointment={handleDeleteAppointment}
                />
              )}

              {!isProfessionalRestricted && adminTab === 'gestao-clientes' && (
                <ClientsTab
                  clients={clients}
                  onOpenNewClientModal={() => setNewClientModalOpen(true)}
                  onBookNextForClient={_client => {
                    openManualBookingModal();
                  }}
                  onUpdateClient={handleUpdateClient}
                  onDeleteClient={handleDeleteClient}
                />
              )}

              {!isProfessionalRestricted && adminTab === 'financeiro-servicos' && (
                <FinancialTab
                  services={services}
                  addons={finishingAddons}
                  onUpdateService={handleUpdateService}
                  onAddService={handleAddService}
                  onDeleteService={handleDeleteService}
                  appointments={appointments}
                  adminSessionToken={adminSessionToken}
                  professionals={professionals}
                  onSaveProfessionals={handleSaveProfessionals}
                />
              )}

              {!isProfessionalRestricted && adminTab === 'configuracoes' && (
                <SettingsTab
                   readOnlyPreview={READ_ONLY_PREVIEW}
                   adminSessionToken={adminSessionToken}
                  timeSlots={timeSlots}
                  onUpdateTimeSlots={handleUpdateTimeSlots}
                  daySchedules={daySchedules}
                  onUpdateDaySchedules={handleUpdateDaySchedules}
                  dateScheduleOverrides={dateScheduleOverrides}
                  onUpdateDateScheduleOverrides={handleUpdateDateScheduleOverrides}
                  blacklist={blacklist}
                  onUpdateBlacklist={handleUpdateBlacklist}
                  studioAddress={studioAddress}
                  onUpdateStudioAddress={handleUpdateStudioAddress}
                  onUpdatePaymentConfig={handleUpdatePaymentConfig}
                  whatsappConfig={whatsappConfig}
                  onUpdateWhatsappConfig={handleUpdateWhatsappConfig}
                />
              )}
                </>
              )}
            </main>
          </div>
        </div>
      )}

      {/* Global Modals */}
      <AboutModal
        isOpen={appMode === 'public' && aboutModalOpen}
        onClose={() => {
          try { sessionStorage.setItem('angelica_about_modal_seen', '1'); } catch {}
          setAboutModalOpen(false);
        }}
        onBookNow={() => {
          try { sessionStorage.setItem('angelica_about_modal_seen', '1'); } catch {}
          setAboutModalOpen(false);
          handleOpenBookingFromCta();
        }}
      />

      <FAQModal
        isOpen={faqModalOpen}
        onClose={() => setFaqModalOpen(false)}
        onBookNow={() => {
          const el = document.getElementById('wizard-agendamento');
          el?.scrollIntoView({ behavior: 'smooth' });
        }}
      />

      <MyBookingsModal
        isOpen={myBookingsModalOpen}
        onClose={() => setMyBookingsModalOpen(false)}
        services={services}
        addons={finishingAddons}
        paymentConfig={paymentConfig}
        studioWhatsApp={String(whatsappConfig?.phone || '')}
      />

      {manualBookingModalOpen && (
        <ManualBookingModal
          key={manualBookingOpenCount}
          isOpen={manualBookingModalOpen}
          onClose={() => {
            setManualBookingModalOpen(false);
            setManualBookingEncaixeMode(false);
            setManualBookingInitialDate(undefined);
            setManualBookingInitialTime(undefined);
            setManualBookingInitialProfessionalId(undefined);
          }}
          onSaveAppointment={handleManualBookingSave}
          services={services}
          addons={finishingAddons}
          blacklist={blacklist}
          adminSessionToken={adminSessionToken}
          paymentConfig={paymentConfig}
          clients={isProfessionalRestricted ? [] : clients}
          appointments={visibleAdminAppointments}
          blockedDates={publicBlockedDates}
          daySchedules={daySchedules}
          dateOverrides={dateScheduleOverrides}
          initialDate={manualBookingInitialDate}
          initialTime={manualBookingInitialTime}
          isEncaixeMode={manualBookingEncaixeMode}
          professionals={professionals}
          initialProfessionalId={
            isProfessionalRestricted ? effectiveSessionProfessionalId : manualBookingInitialProfessionalId
          }
          lockedProfessionalId={isProfessionalRestricted ? effectiveSessionProfessionalId : undefined}
        />
      )}

      <BlockScheduleModal
        isOpen={blockModalOpen}
        onClose={() => {
          setBlockModalOpen(false);
          setBlockModalInitialStartTime(undefined);
          setBlockModalInitialEndTime(undefined);
          setBlockModalInitialProfessionalId(undefined);
        }}
        onConfirmBlock={handleBlockConfirm}
        initialDate={blockModalInitialDate}
        initialStartTime={blockModalInitialStartTime}
        initialEndTime={blockModalInitialEndTime}
        professionals={professionals}
        initialProfessionalId={
          isProfessionalRestricted ? effectiveSessionProfessionalId : blockModalInitialProfessionalId
        }
        lockedProfessionalId={isProfessionalRestricted ? effectiveSessionProfessionalId : undefined}
      />

      <NewClientModal
        isOpen={newClientModalOpen}
        onClose={() => setNewClientModalOpen(false)}
        onSaveClient={handleNewClientSave}
      />

      {/* WhatsApp Business Confirmation Notification Toast */}
      {waGlobalToast && (
        <div className="fixed bottom-6 right-6 z-50 max-w-sm w-full bg-[#FFFFFF] border border-[#E8D9B5] shadow-2xl rounded-2xl p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-[#25D366]/15 text-[#25D366] flex items-center justify-center shrink-0 border border-[#25D366]/30">
            <span className="material-symbols-outlined text-[20px]">
              {waGlobalToast.success ? 'mark_chat_read' : 'info'}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1 mb-0.5">
              <span className="font-syne text-xs font-bold text-[#49382E]">
                WhatsApp Business API
              </span>
              <button
                type="button"
                onClick={() => setWaGlobalToast(null)}
                className="text-[#786C63] hover:text-[#49382E] text-xs cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">close</span>
              </button>
            </div>
            <p className="font-jakarta text-[11px] text-[#786C63] leading-snug">
              {waGlobalToast.message}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-[10px] font-bold text-[#D4AF37]">
                {waGlobalToast.clientName} ({waGlobalToast.clientPhone})
              </span>
              {waGlobalToast.fallbackUrl && (
                <a
                  href={waGlobalToast.fallbackUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10px] text-[#25D366] font-bold hover:underline inline-flex items-center gap-0.5"
                >
                  <span>Abrir conversa</span>
                  <span className="material-symbols-outlined text-[10px]">open_in_new</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
