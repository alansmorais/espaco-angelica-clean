import React, { useState, useEffect, useRef } from 'react';
import { Appointment, Service, FinishingAddon, SlotStatus, ProfessionalProfile } from '../../types';
import {
  OWNER_PROFESSIONAL_ID,
  getDefaultProfessionals,
  resolveAppointmentProfessionalId,
  resolveProfessionalName
} from '../../services/professionalService';
import {
  calculateProcedureDuration,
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
  formatBRL,
  normalizeCanonicalAppointmentDate,
  normalizeCanonicalAppointmentTime,
  hasFullNameWithSurname,
  FULL_NAME_REQUIRED_ERROR
} from '../../services/notificationTemplates';
import { parseCurrencyNumber } from '../../services/appointmentPriceService';

export interface EditAppointmentSaveOptions {
  editScope?: 'single' | 'series';
  originalDate?: string;
  allowClientOverlap?: boolean;
}

interface EditAppointmentModalProps {
  isOpen: boolean;
  appointment: Appointment | null;
  onClose: () => void;
  onSave: (updated: Appointment, options?: EditAppointmentSaveOptions) => Promise<void>;
  services?: Service[];
  addons?: FinishingAddon[];
  professionals?: ProfessionalProfile[];
  lockedProfessionalId?: string;
}

export const EditAppointmentModal: React.FC<EditAppointmentModalProps> = ({
  isOpen,
  appointment,
  onClose,
  onSave,
  services = [],
  addons = [],
  professionals,
  lockedProfessionalId
}) => {
  const effectiveProfessionals = professionals && professionals.length > 0 ? professionals : getDefaultProfessionals();
  const [professionalId, setProfessionalId] = useState<string>(OWNER_PROFESSIONAL_ID);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [serviceTitle, setServiceTitle] = useState('');
  const [additionalServiceIds, setAdditionalServiceIds] = useState<string[]>([]);
  const [customRequest, setCustomRequest] = useState('');
  const [appointmentLocation, setAppointmentLocation] = useState<'salon' | 'home'>('salon');
  const [homeAddress, setHomeAddress] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [status, setStatus] = useState<SlotStatus>('pendente_pix');
  const [notes, setNotes] = useState('');
  const [discountInput, setDiscountInput] = useState('');
  const [customTotalInput, setCustomTotalInput] = useState('');
  const [editScope, setEditScope] = useState<'single' | 'series'>('single');
  const [additionalSearchQuery, setAdditionalSearchQuery] = useState('');
  const [cancelWholeSeries, setCancelWholeSeries] = useState(false);
  const [pendingOverlapMessage, setPendingOverlapMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const initializedKeyRef = useRef<string | null>(null);

  const initialClientNameTrimmed = String(appointment?.clientName || '').trim();
  const initialClientPhoneTrimmed = String(appointment?.clientPhone || '').trim();

  useEffect(() => {
    if (!isOpen || !appointment) {
      initializedKeyRef.current = null;
      setSelectedServiceId('');
      setServiceTitle('');
      setAdditionalServiceIds([]);
      setAdditionalSearchQuery('');
      setDiscountInput('');
      setCustomTotalInput('');
      setEditScope('single');
      setCancelWholeSeries(false);
      setPendingOverlapMessage(null);
      setSubmitError(null);
      setIsSubmitting(false);
      return;
    }

    const catalogStateKey = services.length > 0 ? 'ready' : 'loading';
    const sessionKey = `${appointment.id}::${catalogStateKey}`;
    if (initializedKeyRef.current === sessionKey) {
      return;
    }
    initializedKeyRef.current = sessionKey;

    setProfessionalId(lockedProfessionalId || resolveAppointmentProfessionalId(appointment));
    setClientName(appointment.clientName || '');
    setClientPhone(appointment.clientPhone || '');
    setClientEmail(appointment.clientEmail || '');

    const initialTitle = (appointment.serviceTitle || '').trim();
    const firstSegment = initialTitle.split(/\s*\+\s*/)[0]?.trim() || initialTitle;
    const rawServiceIdLower = String(appointment.serviceId || '').trim().toLowerCase();
    const matchedInitial =
      (rawServiceIdLower ? services.find(s => s.id.trim().toLowerCase() === rawServiceIdLower) : undefined) ||
      services.find(s => s.title.trim().toLowerCase() === initialTitle.toLowerCase()) ||
      services.find(s => s.title.trim().toLowerCase() === firstSegment.toLowerCase());

    if (matchedInitial) {
      setSelectedServiceId(matchedInitial.id);
      setServiceTitle(matchedInitial.title);
    } else {
      setSelectedServiceId('__custom__');
      setServiceTitle(initialTitle);
    }

    setAdditionalServiceIds(
      normalizeAdditionalServiceIds(
        appointment.additionalServiceIds || [],
        matchedInitial?.id || appointment.serviceId,
        addons,
        { allowRepeatedCatalogServices: true }
      )
    );
    setCustomRequest(appointment.customRequest || '');
    setAppointmentLocation(appointment.appointmentLocation || 'salon');
    setHomeAddress(appointment.homeAddress || '');
    setDate(appointment.date || '');
    setTime(appointment.time || '');
    setStatus(appointment.status || 'pendente_pix');
    setNotes(appointment.notes || '');
    setDiscountInput(
      appointment.discountAmount && appointment.discountAmount > 0
        ? appointment.discountAmount.toFixed(2).replace('.', ',')
        : ''
    );
    setCustomTotalInput(
      appointment.customTotalPrice && appointment.customTotalPrice > 0
        ? appointment.customTotalPrice.toFixed(2).replace('.', ',')
        : ''
    );
    setEditScope('single');
    setAdditionalSearchQuery('');
    setCancelWholeSeries(false);
    setPendingOverlapMessage(null);
    setSubmitError(null);
    setIsSubmitting(false);
  }, [appointment, isOpen, services, addons, lockedProfessionalId]);

  useEffect(() => {
    if (submitError) {
      if (errorBannerRef.current?.scrollIntoView) {
        errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (modalScrollRef.current) {
        modalScrollRef.current.scrollTop = 0;
      }
    }
  }, [submitError]);

  if (!isOpen || !appointment) return null;

  const handleServiceSelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setSelectedServiceId(val);
    const found = services.find(s => s.id === val);
    if (found) {
      setServiceTitle(found.title);
      const nextEligibleFinishingIds = new Set(
        getEligibleFinishingAddons(found, addons).map(a => a.id.toLowerCase())
      );
      const allFinishingIds = new Set(addons.map(a => a.id.toLowerCase()));
      setAdditionalServiceIds(current =>
        current.filter(id => {
          const lower = String(id || '').trim().toLowerCase();
          if (allFinishingIds.has(lower) && !nextEligibleFinishingIds.has(lower)) {
            return false;
          }
          return true;
        })
      );
    }
  };

  const removeAdditionalAtIndex = (indexToRemove: number) => {
    setAdditionalServiceIds(current => current.filter((_, idx) => idx !== indexToRemove));
  };

  const submitChanges = async (allowClientOverlap: boolean) => {
    if (!clientName.trim()) {
      setSubmitError('O nome da cliente é obrigatório.');
      return;
    }
    const nameWasAlreadySingleWord =
      Boolean(initialClientNameTrimmed) &&
      !hasFullNameWithSurname(initialClientNameTrimmed) &&
      clientName.trim().toLowerCase() === initialClientNameTrimmed.toLowerCase();
    if (status !== 'bloqueado' && !nameWasAlreadySingleWord && !hasFullNameWithSurname(clientName)) {
      setSubmitError(FULL_NAME_REQUIRED_ERROR);
      return;
    }
    if (!clientPhone.trim() && Boolean(initialClientPhoneTrimmed)) {
      setSubmitError('O telefone/WhatsApp é obrigatório.');
      return;
    }
    if (!date.trim()) {
      setSubmitError('A data do agendamento é obrigatória.');
      return;
    }
    if (!time.trim()) {
      setSubmitError('O horário do agendamento é obrigatório.');
      return;
    }
    const canonicalDate = normalizeCanonicalAppointmentDate(date);
    if (!canonicalDate) {
      setSubmitError('Data inválida. Use o formato DD/MM/AAAA ou AAAA-MM-DD (ex.: 01/12/2026).');
      return;
    }
    const canonicalTime = status === 'bloqueado' ? time.trim() : normalizeCanonicalAppointmentTime(time);
    if (status !== 'bloqueado' && !canonicalTime) {
      setSubmitError('Horário inválido. Use o formato HH:mm (ex.: 13:30).');
      return;
    }
    if (appointmentLocation === 'home' && homeAddress.trim().length < 8) {
      setSubmitError('Informe o endereço completo para atendimento em domicílio.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setPendingOverlapMessage(null);

    // Encontra o procedimento escolhido atualmente (sem retroceder para o ID antigo)
    const matchedService = (selectedServiceId !== '__custom__' ? services.find(s => s.id === selectedServiceId) : undefined) ||
      services.find(s => s.title.trim().toLowerCase() === serviceTitle.trim().toLowerCase());

    const chosenTitle = matchedService ? matchedService.title : serviceTitle.trim();
    const normalizedAdditionalIds = normalizeAdditionalServiceIds(
      additionalServiceIds,
      matchedService?.id,
      addons,
      { allowRepeatedCatalogServices: true }
    );
    const eligibleFinishingAddons = getEligibleFinishingAddons(matchedService, addons);
    const selectedFinishingAddons = eligibleFinishingAddons.filter(addon => normalizedAdditionalIds.includes(addon.id));
    const catalogServiceById = new Map(services.map(service => [service.id.toLowerCase(), service]));
    const additionalCatalogServices = normalizedAdditionalIds
      .map(id => catalogServiceById.get(id.toLowerCase()))
      .filter((service): service is Service => Boolean(service));
    const canonicalOrderedAdditionalIds = [
      ...selectedFinishingAddons.map(addon => addon.id),
      ...additionalCatalogServices.map(service => service.id)
    ];
    const catalogCombinedPrice = matchedService
      ? Math.round((
          matchedService.price +
          selectedFinishingAddons.reduce((sum, addon) => sum + addon.price, 0) +
          additionalCatalogServices.reduce((sum, service) => sum + service.price, 0)
        ) * 100) / 100
      : undefined;

    const parsedEditCustomTotal = customTotalInput.trim() ? parseCurrencyNumber(customTotalInput) : null;
    const parsedEditDiscount = discountInput.trim() ? parseCurrencyNumber(discountInput) : null;
    if (customTotalInput.trim() && (parsedEditCustomTotal === null || parsedEditCustomTotal <= 0)) {
      setSubmitError('Informe um valor final de pacote válido maior que zero.');
      setIsSubmitting(false);
      return;
    }
    if (
      discountInput.trim() &&
      !customTotalInput.trim() &&
      (parsedEditDiscount === null || parsedEditDiscount < 0 || (catalogCombinedPrice !== undefined && parsedEditDiscount >= catalogCombinedPrice))
    ) {
      setSubmitError('O desconto deve ser menor que o valor total dos procedimentos.');
      setIsSubmitting(false);
      return;
    }

    const effectiveCombinedPrice =
      parsedEditCustomTotal !== null && parsedEditCustomTotal > 0
        ? Math.round(parsedEditCustomTotal * 100) / 100
        : parsedEditDiscount !== null && parsedEditDiscount > 0 && catalogCombinedPrice !== undefined
        ? Math.max(0.01, Math.round((catalogCombinedPrice - parsedEditDiscount) * 100) / 100)
        : catalogCombinedPrice;

    const effectiveDiscountAmount =
      catalogCombinedPrice !== undefined && effectiveCombinedPrice !== undefined && catalogCombinedPrice > effectiveCombinedPrice
        ? Math.round((catalogCombinedPrice - effectiveCombinedPrice) * 100) / 100
        : (parsedEditDiscount !== null && parsedEditDiscount > 0 ? Math.round(parsedEditDiscount * 100) / 100 : 0);

    const hasCustomPricing = Boolean(
      (parsedEditCustomTotal !== null && parsedEditCustomTotal > 0) ||
      effectiveDiscountAmount > 0.009
    );
    const combinedPrice = effectiveCombinedPrice;
    // Official duration sums main procedure + catalog additional services (including repeats) + 30 min per finishing add-on.
    const procedureDuration = matchedService
      ? calculateProcedureDuration(matchedService, additionalCatalogServices, selectedFinishingAddons)
      : null;
    if (matchedService && (!procedureDuration || !procedureDuration.isValid)) {
      setSubmitError(procedureDuration?.error || OFFICIAL_DURATION_MISSING_ERROR);
      setIsSubmitting(false);
      return;
    }

    const fullTitle = [
      chosenTitle,
      ...selectedFinishingAddons.map(addon => addon.title),
      ...additionalCatalogServices.map(service => service.title)
    ].filter(Boolean).join(' + ');

    const effectiveScope: 'single' | 'series' =
      status === 'cancelado'
        ? (cancelWholeSeries ? 'series' : 'single')
        : editScope;

    const updatedApt: Appointment = {
      ...appointment,
      professionalId,
      professionalName: resolveProfessionalName(professionalId, effectiveProfessionals),
      clientName: clientName.trim(),
      clientPhone: clientPhone.trim(),
      clientEmail: clientEmail.trim() || undefined,
      serviceTitle: fullTitle,
      serviceId: matchedService ? matchedService.id : (selectedServiceId !== '__custom__' ? selectedServiceId : undefined),
      ...(matchedService && {
        servicePrice: combinedPrice === undefined ? matchedService.priceFormatted : `R$ ${combinedPrice.toFixed(2).replace('.', ',')}`,
        totalPrice: combinedPrice,
        serviceDuration: procedureDuration?.formatted || matchedService.duration
      }),
      ...(hasCustomPricing
        ? {
            originalPrice: catalogCombinedPrice ?? appointment.originalPrice,
            discountAmount: effectiveDiscountAmount,
            customTotalPrice: combinedPrice,
            totalPrice: combinedPrice,
            servicePrice: combinedPrice !== undefined ? `R$ ${combinedPrice.toFixed(2).replace('.', ',')}` : appointment.servicePrice
          }
        : {
            originalPrice: undefined,
            discountAmount: 0,
            customTotalPrice: undefined
          }),
      additionalServiceIds: canonicalOrderedAdditionalIds,
      customRequest: customRequest.trim() || undefined,
      appointmentLocation,
      homeAddress: appointmentLocation === 'home' ? homeAddress.trim() : undefined,
      date: canonicalDate,
      time: canonicalTime,
      status,
      notes: notes.trim() || undefined,
      recurrence: appointment.recurrence
        ? {
            ...appointment.recurrence,
            isCancelled: status === 'cancelado' && cancelWholeSeries ? true : appointment.recurrence.isCancelled
          }
        : undefined
    };

    try {
      await onSave(updatedApt, {
        editScope: effectiveScope,
        originalDate: appointment.date,
        allowClientOverlap
      });
      onClose();
    } catch (err: any) {
      if (err?.clientOverlap || err?.code === 'CLIENT_OVERLAP') {
        setPendingOverlapMessage(
          err?.message || 'Já existe outra cliente agendada nesse horário. Deseja confirmar a remarcação mesmo assim?'
        );
      } else {
        setSubmitError(err?.message || 'Erro ao persistir alterações na planilha oficial.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitChanges(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        ref={modalScrollRef}
        className="w-full max-w-lg bg-[#FAF8F5] border border-[#E8D9B5] rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5 text-[#49382E] relative max-h-[90vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 text-[#786C63] hover:text-[#49382E] p-1.5 rounded-full hover:bg-[#F3ECE4] transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-xl">close</span>
        </button>

        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#D4AF37]">
            <span className="material-symbols-outlined text-[20px]">edit_calendar</span>
            <span className="font-jakarta text-[11px] uppercase tracking-wider font-bold">
              Gestão da Reserva
            </span>
          </div>
          <h2 className="font-syne text-xl sm:text-2xl font-bold text-[#49382E]">
            Editar Agendamento
          </h2>
          <p className="font-jakarta text-xs text-[#786C63]">
            Altere os dados da cliente ou do procedimento. As mudanças serão persistidas na planilha oficial.
          </p>
        </div>

        {submitError && (
          <div
            ref={errorBannerRef}
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs flex items-start gap-2 shadow-xs"
          >
            <span className="material-symbols-outlined text-[18px] text-red-600 shrink-0">error</span>
            <div className="flex-1">
              <strong>Erro ao salvar:</strong> {submitError}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 font-jakarta text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[#49382E] font-bold mb-1">Nome da Cliente *</label>
              <input
                type="text"
                required
                value={clientName}
                onChange={e => setClientName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                placeholder="Nome completo"
              />
            </div>

            <div>
              <label className="block text-[#49382E] font-bold mb-1">WhatsApp / Telefone{initialClientPhoneTrimmed ? ' *' : ''}</label>
              <input
                type="text"
                required={Boolean(initialClientPhoneTrimmed)}
                value={clientPhone}
                onChange={e => setClientPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                placeholder="(12) 99999-9999"
              />
            </div>
          </div>

          <div>
            <label className="block text-[#49382E] font-bold mb-1">E-mail da Cliente</label>
            <input
              type="email"
              value={clientEmail}
              onChange={e => setClientEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
              placeholder="cliente@exemplo.com (opcional)"
            />
          </div>

          {effectiveProfessionals.length >= 2 && (
            <div>
              <label className="block text-[#49382E] font-bold mb-1">Profissional / Calendário</label>
              <select
                value={lockedProfessionalId || professionalId}
                onChange={e => { if (!lockedProfessionalId) setProfessionalId(e.target.value); }}
                disabled={Boolean(lockedProfessionalId || appointment.calendarEventId)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37] font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {effectiveProfessionals.map(prof => (
                  <option key={prof.id} value={prof.id}>
                    {prof.name}{prof.isOwner ? ' (Calendário Oficial)' : ''}
                  </option>
                ))}
              </select>
              {Boolean(appointment.calendarEventId) && (
                <span className="mt-1 block text-[10px] text-[#786C63]">
                  Evento já sincronizado no Google Agenda oficial da Angélica (permanece no calendário oficial).
                </span>
              )}
            </div>
          )}

          <div>
            <label className="block text-[#49382E] font-bold mb-1">Procedimento Principal *</label>
            <div className="space-y-1.5">
              <select
                value={selectedServiceId}
                onChange={handleServiceSelectChange}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37] font-semibold"
              >
                {services.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.priceFormatted})
                  </option>
                ))}
                {selectedServiceId === '__custom__' && (
                  <option value="__custom__">{serviceTitle || 'Personalizado'}</option>
                )}
              </select>
            </div>
            {(() => {
              const currentMain = services.find(s => s.id === selectedServiceId) || null;
              const finishingById = new Map(addons.map(a => [a.id.toLowerCase(), a]));
              const serviceById = new Map(services.map(s => [s.id.toLowerCase(), s]));
              const selectedFinishingForSummary: FinishingAddon[] = [];
              const selectedCatalogForSummary: Service[] = [];
              const selectedAdditionalEntries = additionalServiceIds.map((rawId, idx) => {
                const lower = String(rawId || '').trim().toLowerCase();
                const fa = finishingById.get(lower);
                if (fa) {
                  selectedFinishingForSummary.push(fa);
                  return {
                    idx,
                    id: rawId,
                    title: fa.title,
                    meta: `+${fa.durationMinutes || 30} min • ${fa.priceFormatted}`,
                    inactive: false
                  };
                }
                const sv = serviceById.get(lower);
                if (sv) {
                  selectedCatalogForSummary.push(sv);
                  return {
                    idx,
                    id: rawId,
                    title: sv.title,
                    meta: `${sv.duration ? `${sv.duration} • ` : ''}${sv.priceFormatted}`,
                    inactive: sv.active === false
                  };
                }
                return {
                  idx,
                  id: rawId,
                  title: rawId,
                  meta: 'Adicional legado',
                  inactive: true
                };
              });
              const liveDuration = currentMain
                ? calculateProcedureDuration(currentMain, selectedCatalogForSummary, selectedFinishingForSummary)
                : null;
              const liveBasePrice = currentMain
                ? Math.round((
                    currentMain.price +
                    selectedFinishingForSummary.reduce((sum, item) => sum + item.price, 0) +
                    selectedCatalogForSummary.reduce((sum, item) => sum + item.price, 0)
                  ) * 100) / 100
                : null;
              return (
                <div className="mt-2 rounded-xl border border-[#E8D9B5] bg-[#FDFBF9] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#49382E]">
                      Resumo neste agendamento: {1 + selectedAdditionalEntries.length}{' '}
                      {selectedAdditionalEntries.length === 0 ? 'procedimento' : 'procedimentos'}
                    </span>
                    <span className="font-bold text-[#9A7410]">
                      {liveDuration?.isValid && liveDuration.formatted ? `Duração: ${liveDuration.formatted}` : ''}
                      {liveDuration?.isValid && liveDuration.formatted && liveBasePrice !== null ? ' • ' : ''}
                      {liveBasePrice !== null ? `R$ ${formatBRL(liveBasePrice)}` : ''}
                    </span>
                  </div>
                  {selectedAdditionalEntries.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase tracking-wider font-bold text-[#786C63]">
                          Adicionais incluídos (clique no X para tirar):
                        </span>
                        <button
                          type="button"
                          onClick={() => setAdditionalServiceIds([])}
                          className="text-[11px] font-bold text-red-700 hover:text-red-900 underline cursor-pointer"
                        >
                          Remover todos os adicionais
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedAdditionalEntries.map(entry => (
                          <span
                            key={`${entry.id}-${entry.idx}`}
                            className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#D4AF37]/70 px-2.5 py-1 text-[11px] text-[#49382E]"
                          >
                            <span className="font-semibold">
                              + {entry.title}
                              {entry.inactive ? ' (inativo)' : ''}
                            </span>
                            <button
                              type="button"
                              aria-label={`Remover adicional ${entry.title}`}
                              onClick={() => removeAdditionalAtIndex(entry.idx)}
                              className="w-4 h-4 rounded-full bg-red-100 hover:bg-red-200 text-red-800 font-bold flex items-center justify-center leading-none cursor-pointer"
                              title={`Remover ${entry.title}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#786C63]">
                      Somente o procedimento principal selecionado acima (sem adicionais extras).
                    </p>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[#49382E] font-bold mb-1">Data *</label>
              <input
                type="text"
                required
                value={date}
                onChange={e => setDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                placeholder="Ex: Qua, 13 Nov ou 13/11/2024"
              />
            </div>

            <div>
              <label className="block text-[#49382E] font-bold mb-1">Horário *</label>
              <input
                type="text"
                required
                value={time}
                onChange={e => setTime(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                placeholder="Ex: 09:00 ou 14:30"
              />
            </div>
          </div>

          <div>
            <label className="block text-[#49382E] font-bold mb-1">Status do Agendamento</label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value as SlotStatus)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37] font-semibold"
            >
              <option value="pendente_pix">Pendente Pix (Aguardando comprovante)</option>
              <option value="confirmado">Confirmado (Sinal ou Total Liquidado)</option>
              <option value="concluido">Concluído (Atendimento realizado)</option>
              <option value="cancelado">Cancelado</option>
            </select>
          </div>

          {/* Gerenciamento de Série Recorrente */}
          {appointment.recurrence && (
            <div className="p-3.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#49382E] flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[#D4AF37] text-[16px]">update</span>
                  Série Recorrente: {appointment.recurrence.frequencyLabel || 'Configurada'}
                </span>
                <span className="text-[10px] bg-[#E8D9B5]/40 text-[#49382E] font-bold px-2 py-0.5 rounded-full">
                  Sessão {appointment.recurrence.currentSession || 1} de {appointment.recurrence.totalSessions || 2}
                </span>
              </div>

              {status === 'cancelado' ? (
                <label className="flex items-center gap-2 pt-1 text-[#49382E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cancelWholeSeries}
                    onChange={e => setCancelWholeSeries(e.target.checked)}
                    className="w-4 h-4 rounded text-[#D4AF37] focus:ring-[#D4AF37]"
                  />
                  <span>Cancelar toda a série recorrente futura sem afetar agendamentos passados</span>
                </label>
              ) : (
                <div className="space-y-2 pt-1">
                  <label className="flex items-start gap-2 text-[#49382E] cursor-pointer">
                    <input
                      type="radio"
                      name="recurringEditScope"
                      checked={editScope === 'single'}
                      onChange={() => setEditScope('single')}
                      className="mt-0.5 accent-[#D4AF37]"
                    />
                    <span>
                      <strong className="block">Alterar somente esta sessão</strong>
                      <span className="text-[11px] text-[#786C63]">
                        Permite mudar a data e o horário só desta ocorrência (ex.: antecipar do dia 25 para o dia 23) sem alterar as demais sessões.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-[#49382E] cursor-pointer">
                    <input
                      type="radio"
                      name="recurringEditScope"
                      checked={editScope === 'series'}
                      onChange={() => setEditScope('series')}
                      className="mt-0.5 accent-[#D4AF37]"
                    />
                    <span>
                      <strong className="block">Alterar horário e procedimento de toda a série futura</strong>
                      <span className="text-[11px] text-[#786C63]">
                        Aplica o novo horário e procedimento a todas as próximas ocorrências mantendo a data de cada uma.
                      </span>
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-[#E8D9B5] p-3 space-y-3">
            <label className="block text-[#49382E] font-bold mb-1">Serviços adicionais (ordem alfabética A–Z)</label>
            <div className="relative">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-[#9A7410]">
                search
              </span>
              <input
                type="text"
                value={additionalSearchQuery}
                onChange={e => setAdditionalSearchQuery(e.target.value)}
                placeholder="Pesquisar adicional ou procedimento..."
                aria-label="Pesquisar adicional ou procedimento"
                className="w-full rounded-full border border-[#D4AF37] bg-[#FDFBF9] pl-9 pr-9 py-1.5 text-xs text-[#49382E] placeholder-[#786C63] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/30"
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
            {(() => {
              const currentMain = services.find(s => s.id === selectedServiceId);
              const currentFinishingAddons = getEligibleFinishingAddons(currentMain, addons).filter(addon =>
                matchesAddonSearch(addon.title, additionalSearchQuery)
              );
              const sortedCatalog = sortByTitlePtBr(services.filter(service => service.active !== false)).filter(service =>
                matchesAddonSearch(service.title, additionalSearchQuery)
              );
              return (
                <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                  {currentFinishingAddons.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7410]">
                        Acabamentos e Decorações (+30 min cada)
                      </div>
                      {currentFinishingAddons.map(addon => (
                        <label key={addon.id} className="flex items-center gap-2 py-1 border-b border-[#E8D9B5]/60 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={additionalServiceIds.includes(addon.id)}
                            onChange={e =>
                              setAdditionalServiceIds(current =>
                                e.target.checked
                                  ? normalizeAdditionalServiceIds([...current, addon.id], selectedServiceId, addons, { allowRepeatedCatalogServices: true })
                                  : current.filter(id => id !== addon.id)
                              )
                            }
                          />
                          <span className="flex-1">
                            {addon.title}{' '}
                            <span className="text-[10px] text-[#786C63]">(+{addon.durationMinutes || 30} min)</span>
                          </span>
                          <span className="font-semibold">{addon.priceFormatted}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {sortedCatalog.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A7410]">
                        Todos os Procedimentos (pode repetir o principal)
                      </div>
                      {sortedCatalog.map(service => {
                        const qty = countAdditionalServiceOccurrences(additionalServiceIds, service.id);
                        const isSameAsMain = service.id === selectedServiceId;
                        return (
                          <div key={service.id} className="flex items-center gap-2 py-1 border-b border-[#E8D9B5]/60">
                            <span className="flex-1 min-w-0">
                              <span className="block truncate font-medium text-[#49382E]">
                                {service.title}
                                {isSameAsMain && (
                                  <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-[#FBF2D5] text-[#9A7410] border border-[#E8D9B5]">
                                    +1 igual ao principal
                                  </span>
                                )}
                              </span>
                              <span className="block text-[10px] text-[#786C63]">
                                {service.duration ? `${service.duration} • ` : ''}{service.priceFormatted}
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Remover ${service.title}`}
                                disabled={qty === 0}
                                onClick={() => setAdditionalServiceIds(current => decrementAdditionalServiceId(current, service.id))}
                                className="w-6 h-6 rounded-full border border-[#E8D9B5] bg-white text-[#49382E] font-bold flex items-center justify-center disabled:opacity-35 cursor-pointer"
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
                                      selectedServiceId,
                                      addons,
                                      { allowRepeatedCatalogServices: true }
                                    )
                                  )
                                }
                                className="w-6 h-6 rounded-full border border-[#D4AF37] bg-[#FBF2D5] text-[#3C2F00] font-bold flex items-center justify-center cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {currentFinishingAddons.length === 0 && sortedCatalog.length === 0 && (
                    <p className="text-xs text-[#786C63] py-3 text-center">
                      Nenhum procedimento encontrado para &quot;{additionalSearchQuery.trim()}&quot;.
                    </p>
                  )}
                </div>
              );
            })()}
            <label className="block text-[#49382E] font-bold">Pedido personalizado (preço sujeito à confirmação)
              <textarea value={customRequest} onChange={e => setCustomRequest(e.target.value)} rows={2}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-[#E8D9B5]" />
            </label>
            <label className="block text-[#49382E] font-bold">Local do atendimento</label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2"><input type="radio" name="editLocation" checked={appointmentLocation === 'salon'} onChange={() => setAppointmentLocation('salon')} /> Espaço</label>
              <label className="flex items-center gap-2"><input type="radio" name="editLocation" checked={appointmentLocation === 'home'} onChange={() => setAppointmentLocation('home')} /> Domicílio</label>
            </div>
            {appointmentLocation === 'home' && <label className="block text-[#49382E] font-bold">Endereço completo *
              <textarea required value={homeAddress} onChange={e => setHomeAddress(e.target.value)} rows={2}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-[#E8D9B5]" />
            </label>}
          </div>

          {/* Desconto / Valor do Pacote */}
          {(() => {
            const currentMain = services.find(s => s.id === selectedServiceId);
            const catalogById = new Map(services.map(s => [s.id.toLowerCase(), s]));
            const finishingById = new Map(addons.map(a => [a.id.toLowerCase(), a]));
            let baseSum = currentMain?.price || 0;
            for (const aid of additionalServiceIds) {
              const lower = aid.toLowerCase();
              const fa = finishingById.get(lower);
              if (fa) { baseSum += fa.price; continue; }
              const sv = catalogById.get(lower);
              if (sv) baseSum += sv.price;
            }
            baseSum = Math.round(baseSum * 100) / 100;
            const previewCustom = customTotalInput.trim() ? parseCurrencyNumber(customTotalInput) : null;
            const previewDisc = discountInput.trim() ? parseCurrencyNumber(discountInput) : null;
            const previewFinal =
              previewCustom !== null && previewCustom > 0
                ? previewCustom
                : previewDisc !== null && previewDisc > 0 && baseSum > previewDisc
                ? Math.round((baseSum - previewDisc) * 100) / 100
                : baseSum;
            return (
              <div className="rounded-xl border border-[#E8D9B5] bg-[#FFFFFF] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[#49382E] font-bold flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">sell</span>
                    Desconto / Valor do Pacote
                  </span>
                  <div className="flex items-center gap-2">
                    {baseSum > 0 && (
                      <span className="text-[11px] font-bold text-[#9A7410]">
                        Total final: R$ {formatBRL(previewFinal)}
                      </span>
                    )}
                    {(discountInput || customTotalInput) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDiscountInput('');
                          setCustomTotalInput('');
                        }}
                        className="text-[11px] text-[#786C63] hover:text-[#49382E] underline cursor-pointer"
                      >
                        Remover ajuste
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#786C63] font-semibold mb-1">Desconto (R$)</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={discountInput}
                      onChange={e => {
                        const raw = e.target.value;
                        setDiscountInput(raw);
                        const num = parseCurrencyNumber(raw);
                        if (num !== null && num > 0 && baseSum > num) {
                          setCustomTotalInput((baseSum - num).toFixed(2).replace('.', ','));
                        } else if (!raw.trim()) {
                          setCustomTotalInput('');
                        }
                      }}
                      placeholder="Ex.: 20,00"
                      className="w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#786C63] font-semibold mb-1">Valor Final / Pacote (R$)</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={customTotalInput}
                      onChange={e => {
                        const raw = e.target.value;
                        setCustomTotalInput(raw);
                        const num = parseCurrencyNumber(raw);
                        if (num !== null && num > 0 && baseSum > num) {
                          setDiscountInput((baseSum - num).toFixed(2).replace('.', ','));
                        } else {
                          setDiscountInput('');
                        }
                      }}
                      placeholder={baseSum > 0 ? `Tabela: ${formatBRL(baseSum)}` : 'Ex.: 200,00'}
                      className="w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          <div>
            <label className="block text-[#49382E] font-bold mb-1">Observações Internas</label>
            <textarea
              rows={2}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#FFFFFF] border border-[#E8D9B5] text-[#49382E] outline-none focus:border-[#D4AF37]"
              placeholder="Anotações para a Angélica sobre este atendimento..."
            />
          </div>

          {pendingOverlapMessage && (
            <div role="alert" className="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[20px] text-amber-600 shrink-0">warning</span>
                <div>
                  <strong className="block font-bold">Conflito com outra cliente agendada</strong>
                  <p className="mt-0.5 text-amber-900">{pendingOverlapMessage}</p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingOverlapMessage(null)}
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 rounded-full bg-white border border-amber-300 text-amber-950 font-semibold cursor-pointer"
                >
                  Alterar Horário
                </button>
                <button
                  type="button"
                  onClick={() => void submitChanges(true)}
                  disabled={isSubmitting}
                  className="px-4 py-1.5 rounded-full bg-amber-500 hover:bg-amber-600 text-white font-bold cursor-pointer"
                >
                  Confirmar Remarcação Mesmo Assim
                </button>
              </div>
            </div>
          )}

          {submitError && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px] text-red-600 shrink-0">error</span>
              <div className="flex-1">
                <strong>Não foi possível salvar:</strong> {submitError}
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl border border-[#E8D9B5] hover:bg-[#F3ECE4] text-[#49382E] font-bold transition-all cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                  <span>Salvando na Planilha...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[18px]">check</span>
                  <span>Salvar Alterações</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
