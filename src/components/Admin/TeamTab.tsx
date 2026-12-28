import React, { useMemo, useState } from 'react';
import {
  Appointment,
  DateScheduleOverride,
  DayScheduleConfig,
  ProfessionalProfile,
  ScheduleInterval,
  Service
} from '../../types';
import {
  canAddAnotherProfessional,
  createDefaultDaySchedulesForProfessional,
  createNewProfessionalProfile,
  filterAppointmentsByProfessional,
  hasProfessionalAnyConfiguredAvailability,
  MAX_PROFESSIONALS,
  OWNER_PROFESSIONAL_ID
} from '../../services/professionalService';
import {
  appendNextScheduleInterval,
  formatDateOverrideIntervals,
  formatIsoDateWithWeekdayBR,
  getDayConfigIntervals,
  getUpcomingOpenDateOverrides,
  normalizeDateOverrides,
  validateDateOverrideDraft,
  validateIntervalsList
} from '../../services/scheduleOverrideService';
import { getTodaySaoPauloIso } from '../../services/manualBookingFormService';
import { sortByTitlePtBr } from '../../services/addonService';
import { uploadServicePhoto, listDrivePhotos, DrivePhoto } from '../../services/emailNotificationService';

const processAvatarImageFile = (
  file: File
): Promise<{ uploadFile: File; compactDataUrl: string }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const renderToSize = (maxSide: number, quality: number) => {
          let w = img.width;
          let h = img.height;
          if (w > maxSide || h > maxSide) {
            if (w > h) {
              h = Math.round((h * maxSide) / w);
              w = maxSide;
            } else {
              w = Math.round((w * maxSide) / h);
              h = maxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return { canvas, dataUrl: canvas.toDataURL('image/jpeg', quality) };
        };

        const high = renderToSize(600, 0.86);
        const compact = renderToSize(220, 0.78);
        const fallbackDataUrl = compact?.dataUrl || high?.dataUrl || String(e.target?.result || '');

        if (!high) {
          resolve({ uploadFile: file, compactDataUrl: fallbackDataUrl });
          return;
        }
        high.canvas.toBlob(
          blob => {
            if (blob) {
              const safeBase = file.name.replace(/\.[^.]+$/, '') || 'profissional-foto';
              resolve({
                uploadFile: new File([blob], `prof-${safeBase}.jpg`, {
                  type: 'image/jpeg',
                  lastModified: Date.now()
                }),
                compactDataUrl: fallbackDataUrl
              });
            } else {
              resolve({ uploadFile: file, compactDataUrl: fallbackDataUrl });
            }
          },
          'image/jpeg',
          0.86
        );
      };
      img.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      img.src = String(e.target?.result || '');
    };
    reader.onerror = () => reject(new Error('Falha ao carregar o arquivo de imagem.'));
    reader.readAsDataURL(file);
  });
};

interface TeamTabProps {
  professionals: ProfessionalProfile[];
  services: Service[];
  appointments: Appointment[];
  adminSessionToken?: string;
  onSaveProfessionals: (nextList: ProfessionalProfile[]) => Promise<{ success: boolean; localOnly?: boolean; error?: string }>;
  onOpenProfessionalCalendar: (professionalId: string) => void;
  onPreviewAsProfessional?: (professionalId: string) => void;
  onOpenOwnerScheduleSettings: () => void;
  onOpenCreateService: () => void;
}

export const TeamTab: React.FC<TeamTabProps> = ({
  professionals,
  services,
  appointments,
  adminSessionToken,
  onSaveProfessionals,
  onOpenProfessionalCalendar,
  onPreviewAsProfessional,
  onOpenOwnerScheduleSettings,
  onOpenCreateService
}) => {
  const [editingProf, setEditingProf] = useState<ProfessionalProfile | null>(null);
  const [editingOwnerPhotoProf, setEditingOwnerPhotoProf] = useState<ProfessionalProfile | null>(null);
  const [isAddingNew, setIsAddingNew] = useState(false);

  // Form states for add/edit
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('Profissional do Espaço');
  const [formBio, setFormBio] = useState('');
  const [formPhotoUrl, setFormPhotoUrl] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formAllServices, setFormAllServices] = useState(false);
  const [formServiceIds, setFormServiceIds] = useState<string[]>([]);
  const [formDaySchedules, setFormDaySchedules] = useState<DayScheduleConfig[]>(() =>
    createDefaultDaySchedulesForProfessional()
  );
  const [formDateOverrides, setFormDateOverrides] = useState<DateScheduleOverride[]>([]);
  const [overrideDate, setOverrideDate] = useState('');
  const [overrideIsOpen, setOverrideIsOpen] = useState(true);
  const [overrideLabel, setOverrideLabel] = useState('');
  const [overrideIntervals, setOverrideIntervals] = useState<ScheduleInterval[]>([
    { openTime: '14:00', closeTime: '18:00' }
  ]);
  const [editingOverrideDate, setEditingOverrideDate] = useState<string | null>(null);
  const [overrideFormError, setOverrideFormError] = useState<string | null>(null);
  const [formGoogleCalendarId, setFormGoogleCalendarId] = useState('');
  const [formAccessPin, setFormAccessPin] = useState('');
  const [formCanViewOwnSummary, setFormCanViewOwnSummary] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');

  // Photo upload & Drive picker states
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isDrivePickerOpen, setIsDrivePickerOpen] = useState(false);
  const [drivePhotos, setDrivePhotos] = useState<DrivePhoto[]>([]);
  const [isLoadingDrivePhotos, setIsLoadingDrivePhotos] = useState(false);
  const [drivePhotoError, setDrivePhotoError] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'info' | 'error' } | null>(null);

  const activeCatalogServices = useMemo(
    () => sortByTitlePtBr(services.filter(s => s.active !== false)),
    [services]
  );

  const filteredModalServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return activeCatalogServices;
    return activeCatalogServices.filter(
      s => s.title.toLowerCase().includes(q) || String(s.category || '').toLowerCase().includes(q)
    );
  }, [activeCatalogServices, serviceSearch]);

  const showNotice = (text: string, tone: 'success' | 'info' | 'error' = 'success') => {
    setNotice({ text, tone });
    setTimeout(() => setNotice(null), 5000);
  };

  const openAddModal = () => {
    if (!canAddAnotherProfessional(professionals)) {
      showNotice(`Limite máximo de ${MAX_PROFESSIONALS} profissionais (incluindo a Angélica) atingido.`, 'info');
      return;
    }
    setIsAddingNew(true);
    setEditingProf(null);
    setEditingOwnerPhotoProf(null);
    setFormName('');
    setFormRole('Profissional do Espaço');
    setFormBio('');
    setFormPhotoUrl('');
    setFormActive(true);
    setFormAllServices(false);
    setFormServiceIds([]);
    setFormDaySchedules(createDefaultDaySchedulesForProfessional());
    setFormDateOverrides([]);
    setOverrideDate(getTodaySaoPauloIso());
    setOverrideIsOpen(true);
    setOverrideLabel('');
    setOverrideIntervals([{ openTime: '14:00', closeTime: '18:00' }]);
    setEditingOverrideDate(null);
    setOverrideFormError(null);
    setFormGoogleCalendarId('');
    setFormAccessPin('');
    setFormCanViewOwnSummary(false);
    setServiceSearch('');
    setFormError(null);
  };

  const openEditModal = (prof: ProfessionalProfile) => {
    if (prof.isOwner || prof.id === OWNER_PROFESSIONAL_ID) {
      setIsAddingNew(false);
      setEditingProf(null);
      setEditingOwnerPhotoProf(prof);
      setFormPhotoUrl(prof.photoUrl || '');
      setFormError(null);
      return;
    }
    setIsAddingNew(false);
    setEditingOwnerPhotoProf(null);
    setEditingProf(prof);
    setFormName(prof.name);
    setFormRole(prof.role || 'Profissional do Espaço');
    setFormBio(prof.bio || '');
    setFormPhotoUrl(prof.photoUrl || '');
    setFormActive(prof.active !== false);
    setFormAllServices(prof.allServices === true);
    setFormServiceIds(Array.isArray(prof.serviceIds) ? prof.serviceIds : []);
    setFormDaySchedules(
      prof.daySchedules && prof.daySchedules.length > 0
        ? JSON.parse(JSON.stringify(prof.daySchedules)).map((day: DayScheduleConfig) => {
            if (!day.isOpen) return { ...day, isOpen: false, intervals: [] };
            const normalizedShifts = getDayConfigIntervals(day);
            const fallbackShift = { openTime: day.openTime || '09:00', closeTime: day.closeTime || '19:00' };
            const shifts = normalizedShifts.length > 0 ? normalizedShifts : [fallbackShift];
            return {
              ...day,
              isOpen: true,
              openTime: shifts[0].openTime,
              closeTime: shifts[shifts.length - 1].closeTime,
              intervals: shifts
            };
          })
        : createDefaultDaySchedulesForProfessional()
    );
    setFormDateOverrides(normalizeDateOverrides(prof.dateOverrides));
    setOverrideDate(getTodaySaoPauloIso());
    setOverrideIsOpen(true);
    setOverrideLabel('');
    setOverrideIntervals([{ openTime: '14:00', closeTime: '18:00' }]);
    setEditingOverrideDate(null);
    setOverrideFormError(null);
    setFormGoogleCalendarId(prof.googleCalendarId || '');
    setFormAccessPin(prof.accessPin || '');
    setFormCanViewOwnSummary(prof.canViewOwnSummary === true);
    setServiceSearch('');
    setFormError(null);
  };

  const closeModal = () => {
    if (isSaving || isUploadingPhoto) return;
    setIsAddingNew(false);
    setEditingProf(null);
    setEditingOwnerPhotoProf(null);
    setIsDrivePickerOpen(false);
    setFormError(null);
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setFormError('A foto deve ter no máximo 8MB.');
      e.target.value = '';
      return;
    }
    try {
      setIsUploadingPhoto(true);
      setFormError(null);
      const { uploadFile, compactDataUrl } = await processAvatarImageFile(file);
      const uploadRes = await uploadServicePhoto(uploadFile, adminSessionToken);
      if (uploadRes.success && uploadRes.url) {
        setFormPhotoUrl(uploadRes.url);
        showNotice('Foto enviada para o Google Drive! Clique em salvar para aplicar.', 'success');
      } else {
        // Fallback compacto garante que a foto funcione imediatamente mesmo sem permissão no Drive
        setFormPhotoUrl(compactDataUrl);
        showNotice('Foto preparada em modo compacto! Clique em salvar para aplicar no perfil.', 'info');
      }
    } catch (err: any) {
      setFormError(err?.message || 'Não foi possível processar a imagem selecionada.');
    } finally {
      setIsUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleOpenDrivePicker = async () => {
    setIsDrivePickerOpen(true);
    setIsLoadingDrivePhotos(true);
    setDrivePhotoError(null);
    try {
      const result = await listDrivePhotos(adminSessionToken);
      if (result.success) setDrivePhotos(result.photos || []);
      else setDrivePhotoError(result.error || 'Não foi possível carregar as fotos do Google Drive.');
    } catch (err: any) {
      setDrivePhotoError(err?.message || 'Erro ao consultar pasta do Google Drive.');
    } finally {
      setIsLoadingDrivePhotos(false);
    }
  };

  const handleSaveOwnerPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOwnerPhotoProf) return;
    setIsSaving(true);
    setFormError(null);
    try {
      const nextList = professionals.map(p =>
        p.id === editingOwnerPhotoProf.id
          ? {
              ...p,
              photoUrl: formPhotoUrl.trim() || undefined,
              updatedAt: new Date().toISOString()
            }
          : p
      );
      const res = await onSaveProfessionals(nextList);
      if (!res.success) {
        setFormError(res.error || 'Não foi possível salvar a foto.');
        return;
      }
      showNotice(
        res.localOnly
          ? 'Foto da Angélica atualizada no modo preview!'
          : 'Foto da Angélica atualizada com sucesso!',
        res.localOnly ? 'info' : 'success'
      );
      setEditingOwnerPhotoProf(null);
    } finally {
      setIsSaving(false);
    }
  };

  const toggleServiceId = (serviceId: string) => {
    setFormServiceIds(prev =>
      prev.includes(serviceId) ? prev.filter(id => id !== serviceId) : [...prev, serviceId]
    );
  };

  const toggleDayOpen = (dayKey: string, isOpen: boolean) => {
    setFormDaySchedules(prev =>
      prev.map(day => {
        if (day.dayKey !== dayKey) return day;
        if (!isOpen) {
          return { ...day, isOpen: false, intervals: [] };
        }
        const openTime = day.openTime || '09:00';
        const closeTime = day.closeTime || '19:00';
        const existingShifts = getDayConfigIntervals({ ...day, isOpen: true });
        const shifts = existingShifts.length > 0 ? existingShifts : [{ openTime, closeTime }];
        return {
          ...day,
          isOpen: true,
          openTime: shifts[0].openTime,
          closeTime: shifts[shifts.length - 1].closeTime,
          intervals: shifts
        };
      })
    );
  };

  const updateDayShift = (
    dayKey: string,
    shiftIndex: number,
    field: 'openTime' | 'closeTime',
    value: string
  ) => {
    setFormDaySchedules(prev =>
      prev.map(day => {
        if (day.dayKey !== dayKey) return day;
        const currentShifts =
          Array.isArray(day.intervals) && day.intervals.length > 0
            ? day.intervals.map(item => ({ ...item }))
            : [{ openTime: day.openTime || '09:00', closeTime: day.closeTime || '19:00' }];
        if (!currentShifts[shiftIndex]) return day;
        currentShifts[shiftIndex][field] = value;
        return {
          ...day,
          isOpen: true,
          openTime: currentShifts[0].openTime,
          closeTime: currentShifts[currentShifts.length - 1].closeTime,
          intervals: currentShifts
        };
      })
    );
  };

  const addDayShift = (dayKey: string) => {
    setFormDaySchedules(prev =>
      prev.map(day => {
        if (day.dayKey !== dayKey) return day;
        const currentShifts =
          Array.isArray(day.intervals) && day.intervals.length > 0
            ? day.intervals
            : [{ openTime: day.openTime || '09:00', closeTime: day.closeTime || '19:00' }];
        const nextShifts = appendNextScheduleInterval(currentShifts);
        return {
          ...day,
          isOpen: true,
          openTime: nextShifts[0].openTime,
          closeTime: nextShifts[nextShifts.length - 1].closeTime,
          intervals: nextShifts
        };
      })
    );
  };

  const removeDayShift = (dayKey: string, shiftIndex: number) => {
    setFormDaySchedules(prev =>
      prev.map(day => {
        if (day.dayKey !== dayKey) return day;
        const currentShifts = Array.isArray(day.intervals)
          ? day.intervals.filter((_, idx) => idx !== shiftIndex)
          : [];
        if (currentShifts.length === 0) return day;
        return {
          ...day,
          openTime: currentShifts[0].openTime,
          closeTime: currentShifts[currentShifts.length - 1].closeTime,
          intervals: currentShifts
        };
      })
    );
  };

  const closeAllWeeklyDaysForManualControl = () => {
    setFormDaySchedules(prev => prev.map(day => ({ ...day, isOpen: false, intervals: [] })));
  };

  const resetOverrideDraft = () => {
    setOverrideDate(getTodaySaoPauloIso());
    setOverrideIsOpen(true);
    setOverrideLabel('');
    setOverrideIntervals([{ openTime: '14:00', closeTime: '18:00' }]);
    setEditingOverrideDate(null);
    setOverrideFormError(null);
  };

  const handleApplyDateOverride = () => {
    setOverrideFormError(null);
    const validation = validateDateOverrideDraft({
      date: overrideDate,
      isOpen: overrideIsOpen,
      intervals: overrideIsOpen ? overrideIntervals : [],
      label: overrideLabel
    });
    if (!validation.valid || !validation.normalized) {
      setOverrideFormError(validation.error || 'Verifique a data e os horários do turno.');
      return;
    }
    const entry = validation.normalized;
    setFormDateOverrides(prev =>
      normalizeDateOverrides([
        ...prev.filter(item => item.date !== entry.date && item.date !== editingOverrideDate),
        entry
      ])
    );
    resetOverrideDraft();
  };

  const handleEditFormDateOverride = (entry: DateScheduleOverride) => {
    setOverrideDate(entry.date);
    setOverrideIsOpen(entry.isOpen);
    setOverrideLabel(entry.label || '');
    setOverrideIntervals(
      entry.isOpen && entry.intervals.length > 0
        ? entry.intervals.map(item => ({ ...item }))
        : [{ openTime: '14:00', closeTime: '18:00' }]
    );
    setEditingOverrideDate(entry.date);
    setOverrideFormError(null);
  };

  const handleDeleteFormDateOverride = (targetDate: string) => {
    setFormDateOverrides(prev => prev.filter(item => item.date !== targetDate));
    if (editingOverrideDate === targetDate) {
      resetOverrideDraft();
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formAllServices && formServiceIds.length === 0) {
      setFormError('Selecione pelo menos 1 procedimento que esta profissional realiza, ou marque "Atende todos os procedimentos".');
      return;
    }

    const validatedDaySchedules: DayScheduleConfig[] = [];
    for (const day of formDaySchedules) {
      if (!day.isOpen) {
        validatedDaySchedules.push({ ...day, isOpen: false, intervals: [] });
        continue;
      }
      const rawShifts =
        Array.isArray(day.intervals) && day.intervals.length > 0
          ? day.intervals
          : [{ openTime: day.openTime, closeTime: day.closeTime }];
      const check = validateIntervalsList(rawShifts, day.dayLabel);
      if (!check.valid || !check.normalized) {
        setFormError(check.error || `Horários inválidos em ${day.dayLabel}.`);
        return;
      }
      validatedDaySchedules.push({
        ...day,
        isOpen: true,
        openTime: check.normalized[0].openTime,
        closeTime: check.normalized[check.normalized.length - 1].closeTime,
        intervals: check.normalized
      });
    }

    const normalizedOverrides = normalizeDateOverrides(formDateOverrides);

    let nextList: ProfessionalProfile[];
    if (isAddingNew) {
      const created = createNewProfessionalProfile(
        {
          name: formName,
          role: formRole,
          bio: formBio,
          photoUrl: formPhotoUrl,
          allServices: formAllServices,
          serviceIds: formServiceIds,
          daySchedules: validatedDaySchedules,
          dateOverrides: normalizedOverrides,
          googleCalendarId: formGoogleCalendarId,
          accessPin: formAccessPin.trim() || undefined,
          canViewOwnSummary: formCanViewOwnSummary
        },
        professionals
      );
      if (!created.ok) {
        setFormError(created.error);
        return;
      }
      nextList = [...professionals, { ...created.profile, active: formActive }];
    } else if (editingProf) {
      const cleanName = formName.trim();
      if (cleanName.length < 2) {
        setFormError('Informe o nome da profissional (mínimo 2 caracteres).');
        return;
      }
      const updatedProfile: ProfessionalProfile = {
        ...editingProf,
        name: cleanName,
        shortName: cleanName.split(/\s+/)[0] || cleanName,
        role: formRole.trim() || 'Profissional do Espaço',
        bio: formBio.trim(),
        photoUrl: formPhotoUrl.trim() || undefined,
        active: formActive,
        allServices: formAllServices,
        serviceIds: formAllServices ? [] : formServiceIds,
        daySchedules: validatedDaySchedules,
        dateOverrides: normalizedOverrides,
        googleCalendarId: formGoogleCalendarId.trim() || undefined,
        accessPin: formAccessPin.trim() || undefined,
        hasAccessPin: Boolean(formAccessPin.trim()) || editingProf.hasAccessPin === true,
        canViewOwnSummary: formCanViewOwnSummary,
        updatedAt: new Date().toISOString()
      };
      nextList = professionals.map(p => (p.id === editingProf.id ? updatedProfile : p));
    } else {
      return;
    }

    setIsSaving(true);
    try {
      const res = await onSaveProfessionals(nextList);
      if (!res.success) {
        setFormError(res.error || 'Não foi possível salvar a equipe.');
        return;
      }
      showNotice(
        res.localOnly
          ? `${isAddingNew ? 'Profissional adicionada' : 'Profissional atualizada'} no modo preview! O calendário individual já está ativo.`
          : `${isAddingNew ? 'Profissional adicionada' : 'Profissional atualizada'} e salva na planilha oficial! O calendário individual já está pronto.`,
        res.localOnly ? 'info' : 'success'
      );
      setIsAddingNew(false);
      setEditingProf(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (prof: ProfessionalProfile) => {
    if (prof.isOwner) return;
    const nextList = professionals.map(p =>
      p.id === prof.id ? { ...p, active: !p.active, updatedAt: new Date().toISOString() } : p
    );
    const res = await onSaveProfessionals(nextList);
    if (res.success) {
      showNotice(
        `${prof.name} ${!prof.active ? 'ativada no agendamento online' : 'pausada temporariamente'}.`,
        res.localOnly ? 'info' : 'success'
      );
    } else {
      showNotice(res.error || 'Não foi possível alterar o status da profissional.', 'error');
    }
  };

  const handleRemoveProfessional = async (prof: ProfessionalProfile) => {
    if (prof.isOwner || prof.id === OWNER_PROFESSIONAL_ID) return;
    if (!window.confirm(`Deseja remover ${prof.name} da lista de profissionais ativas? Os agendamentos históricos já gravados na planilha não serão apagados.`)) {
      return;
    }
    const nextList = professionals.filter(p => p.id !== prof.id);
    const res = await onSaveProfessionals(nextList);
    if (res.success) {
      showNotice(`${prof.name} removida da equipe. A vaga foi liberada.`, 'info');
    } else {
      showNotice(res.error || 'Não foi possível remover a profissional.', 'error');
    }
  };

  const remainingSlots = Math.max(0, MAX_PROFESSIONALS - professionals.length);

  return (
    <div className="flex flex-col gap-6 text-[#49382E]">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-5 lg:p-6 rounded-2xl border border-[#E8D9B5] shadow-xs">
        <div>
          <div className="flex items-center gap-1.5 text-[#D4AF37] mb-1">
            <span className="material-symbols-outlined text-[18px]">badge</span>
            <span className="font-jakarta text-[11px] uppercase tracking-widest font-bold">
              Multi-Profissionais • Até {MAX_PROFESSIONALS} Calendários Individuais
            </span>
          </div>
          <h1 className="font-syne text-2xl sm:text-3xl font-bold text-[#49382E]">
            Equipe &amp; Profissionais
          </h1>
          <p className="font-jakarta text-xs sm:text-sm text-[#786C63] mt-1 max-w-2xl">
            Gerencie as profissionais do Espaço Angélica do Carmo. O calendário oficial e o Google Agenda da Angélica permanecem 100% intocados, enquanto cada profissional adicional ganha automaticamente seu próprio calendário, procedimentos e horários.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="px-3.5 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-jakarta text-xs font-bold text-[#49382E]">
            {professionals.length} de {MAX_PROFESSIONALS} profissionais
          </div>
          <button
            type="button"
            onClick={onOpenCreateService}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] border border-[#E8D9B5] font-jakarta text-xs font-bold cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px] text-[#9A7410]">diamond</span>
            <span>Criar / Editar Procedimentos</span>
          </button>
          <button
            type="button"
            disabled={!canAddAnotherProfessional(professionals)}
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] disabled:bg-[#E8D9B5] disabled:text-[#786C63] disabled:cursor-not-allowed text-[#3C2F00] font-jakarta text-xs font-bold shadow-sm cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[17px]">person_add</span>
            <span>
              {remainingSlots > 0
                ? `+ Adicionar Profissional (${remainingSlots} vaga)`
                : `Limite de ${MAX_PROFESSIONALS} atingido`}
            </span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-xl font-jakarta text-xs font-bold flex items-center justify-between shadow-xs ${
            notice.tone === 'error'
              ? 'bg-red-100 text-red-800 border border-red-300'
              : notice.tone === 'info'
              ? 'bg-[#FBF2D5] text-[#3C2F00] border border-[#D4AF37]'
              : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      )}

      {/* Professionals Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {professionals.map(prof => {
          const isOwner = Boolean(prof.isOwner || prof.id === OWNER_PROFESSIONAL_ID);
          const profAppointments = filterAppointmentsByProfessional(appointments, prof.id).filter(
            a => a.status !== 'cancelado' && a.status !== 'bloqueado' && a.status !== 'teste_sistema'
          );
          const enabledServicesCount = prof.allServices
            ? activeCatalogServices.length
            : (prof.serviceIds || []).filter(id => activeCatalogServices.some(s => s.id === id)).length;
          const openDays = (prof.daySchedules || []).filter(d => d.isOpen && getDayConfigIntervals(d).length > 0);
          const todayIso = getTodaySaoPauloIso();
          const upcomingManualDates = getUpcomingOpenDateOverrides(prof.dateOverrides, todayIso);
          const missingPublicHours =
            !isOwner && prof.active !== false && !hasProfessionalAnyConfiguredAvailability(prof, todayIso);

          return (
            <div
              key={prof.id}
              className={`rounded-2xl bg-white border p-5 shadow-xs flex flex-col justify-between gap-4 ${
                isOwner
                  ? 'border-[#D4AF37] ring-1 ring-[#D4AF37]/30'
                  : prof.active
                  ? 'border-[#E8D9B5]'
                  : 'border-[#E8D9B5] opacity-75'
              }`}
            >
              <div className="space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {prof.photoUrl ? (
                      <img
                        src={prof.photoUrl}
                        alt={prof.name}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-2xl object-cover border border-[#E8D9B5] shadow-xs shrink-0 bg-[#F7EFEA]"
                      />
                    ) : (
                      <div
                        className="w-12 h-12 rounded-2xl flex items-center justify-center font-syne text-lg font-bold text-white shadow-xs shrink-0"
                        style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                      >
                        {prof.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="font-syne text-base font-bold text-[#49382E] truncate">{prof.name}</h3>
                      <p className="font-jakarta text-[11px] text-[#786C63] truncate">{prof.role}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-jakarta text-[10px] font-bold shrink-0 ${
                      isOwner
                        ? 'bg-[#FBF2D5] text-[#3C2F00] border border-[#D4AF37]'
                        : prof.active
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-gray-100 text-gray-600 border border-gray-200'
                    }`}
                  >
                    {isOwner ? 'Oficial • Original' : prof.active ? 'Ativa no Site' : 'Pausada'}
                  </span>
                </div>

                {prof.bio && (
                  <p className="font-jakarta text-xs text-[#786C63] leading-relaxed">{prof.bio}</p>
                )}

                <div className="rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] p-3 space-y-2 font-jakarta text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#786C63]">Calendário:</span>
                    <strong className="text-[#49382E]">
                      {isOwner ? 'Oficial + Google Agenda' : 'Calendário Individual'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#786C63]">Procedimentos:</span>
                    <strong className="text-[#49382E]">
                      {prof.allServices
                        ? `Todos (${activeCatalogServices.length})`
                        : `${enabledServicesCount} selecionado(s)`}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#786C63]">Expediente:</span>
                    <strong className={`text-right ${missingPublicHours ? 'text-amber-800' : 'text-[#49382E]'}`}>
                      {isOwner
                        ? 'Horário Geral Oficial'
                        : openDays.length > 0 && upcomingManualDates.length > 0
                        ? `${openDays.length} dia(s)/sem + ${upcomingManualDates.length} data(s) manual(is)`
                        : openDays.length > 0
                        ? `${openDays.length} dia(s)/sem`
                        : upcomingManualDates.length > 0
                        ? `Manual: ${upcomingManualDates.length} data(s) liberada(s)`
                        : 'Sem horários liberados'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#786C63]">Atendimentos na grade:</span>
                    <strong className="text-[#9A7410]">{profAppointments.length}</strong>
                  </div>
                  {!isOwner && (
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#F0E6D7]">
                      <span className="text-[#786C63]">Privacidade:</span>
                      <strong className="text-emerald-800 text-[11px] text-right">
                        {prof.canViewOwnSummary
                          ? 'Agenda + Próprio Resumo'
                          : 'Só Agenda (Sem Financeiro)'}
                        {(prof.hasAccessPin || prof.accessPin) ? ' • Senha OK' : ''}
                      </strong>
                    </div>
                  )}
                </div>

                {missingPublicHours && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-jakarta text-[11px] leading-relaxed flex items-start gap-2">
                    <span className="material-symbols-outlined text-[17px] text-amber-700 shrink-0 mt-0.5">warning</span>
                    <span>
                      <strong>Nenhum horário liberado para clientes:</strong> todos os dias da semana estão fechados e não há datas específicas abertas. Clique em <strong>Configurar</strong> ou abra o calendário dela para liberar datas/horários manuais.
                    </span>
                  </div>
                )}

                {!isOwner && !prof.allServices && (prof.serviceIds || []).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {activeCatalogServices
                      .filter(s => prof.serviceIds.includes(s.id))
                      .slice(0, 5)
                      .map(s => (
                        <span
                          key={s.id}
                          className="px-2 py-0.5 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] font-jakarta text-[10px] font-semibold text-[#49382E]"
                        >
                          {s.title}
                        </span>
                      ))}
                    {enabledServicesCount > 5 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FBF2D5] text-[10px] font-bold text-[#3C2F00]">
                        +{enabledServicesCount - 5} mais
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#E8D9B5] flex flex-col gap-2 font-jakarta text-xs">
                <button
                  type="button"
                  onClick={() => onOpenProfessionalCalendar(prof.id)}
                  className="w-full py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]">calendar_month</span>
                  <span>Abrir Calendário de {prof.shortName}</span>
                </button>

                {isOwner ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(prof)}
                      className="w-full py-2 rounded-xl bg-white hover:bg-[#FBF2D5] text-[#49382E] font-bold border border-[#D4AF37] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px] text-[#9A7410]">photo_camera</span>
                      <span>{prof.photoUrl ? 'Alterar Foto de Perfil' : 'Adicionar Foto de Perfil'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenOwnerScheduleSettings}
                      className="w-full py-2 rounded-xl bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold border border-[#E8D9B5] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px] text-[#9A7410]">schedule</span>
                      <span>Horário Geral da Angélica (Intocado)</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {onPreviewAsProfessional && (
                      <button
                        type="button"
                        onClick={() => onPreviewAsProfessional(prof.id)}
                        className="w-full py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-bold border border-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px] text-emerald-700">visibility</span>
                        <span>Ver painel como {prof.shortName} (Prévia Restrita)</span>
                      </button>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(prof)}
                        className="py-2 rounded-xl bg-white hover:bg-[#FBF2D5] text-[#49382E] font-bold border border-[#D4AF37] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px] text-[#9A7410]">edit</span>
                        <span>Configurar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(prof)}
                        className="py-2 rounded-xl bg-[#FDFBF9] hover:bg-[#F7EFEA] text-[#49382E] font-semibold border border-[#E8D9B5] cursor-pointer"
                      >
                        {prof.active ? 'Pausar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveProfessional(prof)}
                        className="col-span-2 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 font-semibold border border-red-200 text-[11px] cursor-pointer"
                      >
                        Remover Profissional
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Open Slot Card when < MAX_PROFESSIONALS */}
        {canAddAnotherProfessional(professionals) && (
          <button
            type="button"
            onClick={openAddModal}
            className="rounded-2xl border-2 border-dashed border-[#D4AF37]/70 bg-[#FDFBF9] hover:bg-[#FBF2D5]/50 p-6 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors min-h-[260px]"
          >
            <div className="w-14 h-14 rounded-full bg-[#FBF2D5] border border-[#D4AF37] flex items-center justify-center text-[#9A7410]">
              <span className="material-symbols-outlined text-[28px]">person_add</span>
            </div>
            <div>
              <h3 className="font-syne text-base font-bold text-[#49382E]">
                Adicionar Profissional ({professionals.length + 1} de {MAX_PROFESSIONALS})
              </h3>
              <p className="font-jakarta text-xs text-[#786C63] mt-1 max-w-xs">
                Crie um novo perfil com procedimentos e horários próprios. O calendário individual é gerado automaticamente.
              </p>
            </div>
          </button>
        )}
      </div>

      {/* Add / Edit Modal */}
      {(isAddingNew || editingProf) && (
        <div className="fixed inset-0 z-50 bg-[#49382E]/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-[#FAF8F5] border border-[#E8D9B5] rounded-3xl max-w-2xl w-full p-5 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E8D9B5]">
              <div>
                <span className="font-jakarta text-[10px] uppercase tracking-widest font-bold text-[#D4AF37]">
                  {isAddingNew ? 'Nova Profissional • Calendário Automático' : 'Configuração Individual'}
                </span>
                <h3 className="font-syne text-xl font-bold text-[#49382E]">
                  {isAddingNew ? 'Adicionar Profissional à Equipe' : `Configurar ${editingProf?.name}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-full bg-white border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs font-semibold">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveForm} className="space-y-5 font-jakarta text-xs">
              {/* Foto da Profissional */}
              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] space-y-3">
                <span className="block font-bold text-[#49382E]">Foto da Profissional (exibida para a cliente)</span>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  <div className="w-16 h-16 rounded-full overflow-hidden bg-[#F7EFEA] border-2 border-[#E8D9B5] shrink-0 relative flex items-center justify-center">
                    {formPhotoUrl ? (
                      <img
                        src={formPhotoUrl}
                        alt="Pré-visualização da profissional"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="material-symbols-outlined text-3xl text-[#A89A8C]">account_circle</span>
                    )}
                    {isUploadingPhoto && (
                      <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                        <span className="material-symbols-outlined text-white text-[20px] animate-spin">progress_activity</span>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 w-full space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className={`px-3 py-1.5 rounded-lg bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold inline-flex items-center gap-1.5 border border-[#E8D9B5] transition-colors ${isUploadingPhoto ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                        <span className={`material-symbols-outlined text-[15px] text-[#D4AF37] ${isUploadingPhoto ? 'animate-spin' : ''}`}>
                          {isUploadingPhoto ? 'progress_activity' : 'upload'}
                        </span>
                        <span>{isUploadingPhoto ? 'Enviando foto...' : 'Carregar do celular / PC'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handlePhotoFileChange}
                          disabled={isUploadingPhoto}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleOpenDrivePicker}
                        disabled={isUploadingPhoto}
                        className="px-3 py-1.5 rounded-lg bg-[#FBF2D5] hover:bg-[#F3E4A8] text-[#49382E] font-semibold inline-flex items-center gap-1.5 border border-[#E8D9B5] cursor-pointer disabled:opacity-60"
                      >
                        <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">add_to_drive</span>
                        <span>Escolher do Drive</span>
                      </button>
                      {formPhotoUrl && (
                        <button
                          type="button"
                          onClick={() => setFormPhotoUrl('')}
                          className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold border border-red-200 cursor-pointer"
                        >
                          Remover foto
                        </button>
                      )}
                    </div>
                    <input
                      type="url"
                      value={formPhotoUrl.startsWith('data:') ? '' : formPhotoUrl}
                      onChange={e => setFormPhotoUrl(e.target.value)}
                      placeholder="Ou cole o link HTTPS da foto (opcional)"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block font-bold">
                  Nome da Profissional *
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={e => setFormName(e.target.value)}
                    placeholder="Ex.: Angelina ou Camila Silva"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
                  />
                </label>
                <label className="block font-bold">
                  Especialidade / Título
                  <input
                    type="text"
                    value={formRole}
                    onChange={e => setFormRole(e.target.value)}
                    placeholder="Ex.: Manicure, Pedicure e Depilação"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
                  />
                </label>
              </div>

              <label className="block font-bold">
                Descrição curta (exibida para a cliente ao escolher)
                <input
                  type="text"
                  value={formBio}
                  onChange={e => setFormBio(e.target.value)}
                  placeholder="Ex.: Atendimento especializado com agenda individual."
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
                />
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-white border border-[#E8D9B5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={e => setFormActive(e.target.checked)}
                  className="w-4 h-4 accent-[#D4AF37]"
                />
                <span className="font-bold text-[#49382E]">
                  Profissional ativa e disponível para escolha das clientes no site
                </span>
              </label>

              {/* Procedimentos que a profissional realiza */}
              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-syne text-sm font-bold text-[#49382E]">
                      Procedimentos que ela realiza
                    </h4>
                    <p className="text-[11px] text-[#786C63]">
                      Marque exatamente quais serviços do catálogo estarão disponíveis na agenda dela.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeModal();
                      onOpenCreateService();
                    }}
                    className="text-[11px] font-bold text-[#9A7410] hover:underline cursor-pointer"
                  >
                    + Criar novo procedimento
                  </button>
                </div>

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#FBF7F2] border border-[#E8D9B5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formAllServices}
                    onChange={e => setFormAllServices(e.target.checked)}
                    className="w-4 h-4 accent-[#D4AF37]"
                  />
                  <span className="font-bold text-[#49382E]">
                    Atende todos os procedimentos ativos do catálogo ({activeCatalogServices.length})
                  </span>
                </label>

                {!formAllServices && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={serviceSearch}
                        onChange={e => setServiceSearch(e.target.value)}
                        placeholder="Filtrar procedimentos por nome ou categoria..."
                        className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] text-xs outline-none focus:border-[#D4AF37]"
                      />
                      <button
                        type="button"
                        onClick={() => setFormServiceIds(activeCatalogServices.map(s => s.id))}
                        className="px-2.5 py-1.5 rounded-lg bg-[#F7EFEA] border border-[#E8D9B5] text-[11px] font-semibold cursor-pointer"
                      >
                        Marcar todos
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormServiceIds([])}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E8D9B5] text-[11px] font-semibold cursor-pointer"
                      >
                        Limpar
                      </button>
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-[#F0E6D7] border border-[#E8D9B5] rounded-xl px-3">
                      {filteredModalServices.map(svc => {
                        const checked = formServiceIds.includes(svc.id);
                        return (
                          <label key={svc.id} className="flex items-center justify-between gap-2 py-2 cursor-pointer">
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleServiceId(svc.id)}
                                className="w-4 h-4 accent-[#D4AF37] shrink-0"
                              />
                              <span className="truncate font-semibold text-[#49382E]">{svc.title}</span>
                            </span>
                            <span className="text-[11px] text-[#786C63] shrink-0">
                              {svc.duration} • {svc.priceFormatted}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#9A7410] font-semibold">
                      {formServiceIds.length} procedimento(s) marcado(s) para esta profissional.
                    </p>
                  </div>
                )}
              </div>

              {/* Horários Semanais Individuais */}
              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="font-syne text-sm font-bold text-[#49382E]">
                      Horários Semanais Individuais (Fixos)
                    </h4>
                    <p className="text-[11px] text-[#786C63]">
                      Totalmente independentes do Horário Geral da Angélica. Para profissionais com agenda reduzida controlada manualmente, deixe todos fechados e libere apenas as datas exatas na seção abaixo.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeAllWeeklyDaysForManualControl}
                    className="px-3 py-1.5 rounded-lg bg-[#F7EFEA] hover:bg-[#E8D3C7] border border-[#E8D9B5] text-[11px] font-bold text-[#49382E] cursor-pointer shrink-0"
                  >
                    Fechar todos (só controle manual)
                  </button>
                </div>

                <div className="space-y-2">
                  {formDaySchedules.map(day => {
                    const shifts =
                      Array.isArray(day.intervals) && day.intervals.length > 0
                        ? day.intervals
                        : [{ openTime: day.openTime || '09:00', closeTime: day.closeTime || '19:00' }];
                    return (
                      <div
                        key={day.dayKey}
                        className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 p-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]"
                      >
                        <label className="flex items-center gap-2 min-w-[130px] pt-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={day.isOpen}
                            onChange={e => toggleDayOpen(day.dayKey, e.target.checked)}
                            className="w-4 h-4 accent-[#D4AF37]"
                          />
                          <span className={`font-bold ${day.isOpen ? 'text-[#49382E]' : 'text-[#A39A90]'}`}>
                            {day.dayLabel}
                          </span>
                        </label>
                        {day.isOpen ? (
                          <div className="flex flex-col items-end gap-1.5">
                            {shifts.map((shift, shiftIndex) => (
                              <div key={`${day.dayKey}-shift-${shiftIndex}`} className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="time"
                                  value={shift.openTime}
                                  onChange={e => updateDayShift(day.dayKey, shiftIndex, 'openTime', e.target.value)}
                                  className="px-2.5 py-1 rounded-lg bg-white border border-[#E8D9B5] font-semibold"
                                />
                                <span className="text-[#786C63]">às</span>
                                <input
                                  type="time"
                                  value={shift.closeTime}
                                  onChange={e => updateDayShift(day.dayKey, shiftIndex, 'closeTime', e.target.value)}
                                  className="px-2.5 py-1 rounded-lg bg-white border border-[#E8D9B5] font-semibold"
                                />
                                {shifts.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => removeDayShift(day.dayKey, shiftIndex)}
                                    title="Remover turno"
                                    className="px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[10px] font-bold cursor-pointer"
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() => addDayShift(day.dayKey)}
                              className="text-[11px] font-bold text-[#9A7410] hover:text-[#49382E] cursor-pointer"
                            >
                              + Adicionar 2º turno
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#A39A90] font-semibold pt-1">Folga / Fechado</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Datas Específicas / Controle Manual (Horários Reduzidos) */}
              <div className="p-4 rounded-2xl bg-white border border-[#D4AF37]/70 space-y-3">
                <div className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[20px] text-[#D4AF37] shrink-0 mt-0.5">event_available</span>
                  <div>
                    <h4 className="font-syne text-sm font-bold text-[#49382E]">
                      Datas Específicas / Controle Manual (Horários Reduzidos)
                    </h4>
                    <p className="text-[11px] text-[#786C63] leading-relaxed">
                      Ideal quando a profissional tem horários reduzidos ou variáveis: mesmo com todos os dias fixos da semana fechados acima, <strong>toda data liberada aqui aparece imediatamente para as clientes no site</strong> (com 1 ou mais turnos). Também permite fechar uma data específica.
                    </p>
                  </div>
                </div>

                {formActive &&
                  formDaySchedules.every(d => !d.isOpen) &&
                  getUpcomingOpenDateOverrides(formDateOverrides, getTodaySaoPauloIso()).length === 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] leading-relaxed">
                      <strong>Atenção:</strong> todos os dias fixos da semana estão fechados e nenhuma data específica futura foi liberada abaixo. Adicione pelo menos 1 data abaixo (ou abra algum dia fixo) para que as clientes vejam horários disponíveis no site.
                    </div>
                  )}

                <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block font-bold text-[#49382E]">
                      Data específica
                      <input
                        type="date"
                        value={overrideDate}
                        onChange={e => setOverrideDate(e.target.value)}
                        className="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-[#E8D9B5] font-semibold focus:outline-none focus:border-[#D4AF37]"
                      />
                    </label>
                    <label className="block font-bold text-[#49382E]">
                      Rótulo / observação (opcional)
                      <input
                        type="text"
                        value={overrideLabel}
                        onChange={e => setOverrideLabel(e.target.value)}
                        placeholder="Ex.: Horário reduzido / Plantão tarde"
                        className="mt-1 w-full px-3 py-2 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                      <input
                        type="radio"
                        name="prof-override-mode"
                        checked={overrideIsOpen}
                        onChange={() => setOverrideIsOpen(true)}
                        className="accent-[#D4AF37]"
                      />
                      <span>Liberar atendimento nesta data</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                      <input
                        type="radio"
                        name="prof-override-mode"
                        checked={!overrideIsOpen}
                        onChange={() => setOverrideIsOpen(false)}
                        className="accent-[#D4AF37]"
                      />
                      <span>Fechar esta data (Folga)</span>
                    </label>
                  </div>

                  {overrideIsOpen && (
                    <div className="space-y-2">
                      <span className="block font-bold text-[#49382E]">Turnos liberados nesta data:</span>
                      {overrideIntervals.map((interval, idx) => (
                        <div key={`ov-shift-${idx}`} className="flex flex-wrap items-center gap-2">
                          <input
                            type="time"
                            value={interval.openTime}
                            onChange={e =>
                              setOverrideIntervals(curr =>
                                curr.map((item, i) => (i === idx ? { ...item, openTime: e.target.value } : item))
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E8D9B5] font-semibold"
                          />
                          <span className="text-[#786C63]">às</span>
                          <input
                            type="time"
                            value={interval.closeTime}
                            onChange={e =>
                              setOverrideIntervals(curr =>
                                curr.map((item, i) => (i === idx ? { ...item, closeTime: e.target.value } : item))
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E8D9B5] font-semibold"
                          />
                          {overrideIntervals.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setOverrideIntervals(curr => curr.filter((_, i) => i !== idx))
                              }
                              className="px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold cursor-pointer"
                            >
                              Remover
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setOverrideIntervals(curr => appendNextScheduleInterval(curr))}
                        className="text-[11px] font-bold text-[#9A7410] hover:text-[#49382E] cursor-pointer"
                      >
                        + Adicionar outro turno nesta data
                      </button>
                    </div>
                  )}

                  {overrideFormError && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px] font-semibold">
                      {overrideFormError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleApplyDateOverride}
                      className="px-4 py-2 rounded-full bg-[#49382E] hover:bg-[#3C2F00] text-white font-bold text-xs cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[15px]">add_circle</span>
                      <span>{editingOverrideDate ? 'Atualizar data na lista' : 'Adicionar data liberada / exceção'}</span>
                    </button>
                    {editingOverrideDate && (
                      <button
                        type="button"
                        onClick={resetOverrideDraft}
                        className="px-3 py-2 rounded-full bg-white border border-[#E8D9B5] text-[#786C63] font-semibold text-xs cursor-pointer"
                      >
                        Cancelar edição da data
                      </button>
                    )}
                  </div>
                </div>

                {formDateOverrides.length > 0 ? (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-bold text-[#49382E]">
                      Datas configuradas ({formDateOverrides.length}) — clique em &ldquo;Salvar Configurações&rdquo; abaixo para gravar na planilha:
                    </span>
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {formDateOverrides.map(entry => (
                        <div
                          key={entry.date}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                            entry.isOpen
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                              : 'bg-red-50/70 border-red-200 text-red-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <strong className="font-bold">{formatIsoDateWithWeekdayBR(entry.date)}</strong>
                            {' • '}
                            {entry.isOpen ? (
                              <span>{formatDateOverrideIntervals(entry.intervals)}</span>
                            ) : (
                              <span className="font-semibold">Fechado / Folga</span>
                            )}
                            {entry.label && <span className="text-[#786C63]"> — {entry.label}</span>}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditFormDateOverride(entry)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-[#E8D9B5] text-[#49382E] text-[11px] font-bold cursor-pointer"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFormDateOverride(entry.date)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 text-[11px] font-bold cursor-pointer"
                            >
                              Remover
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#786C63] italic">
                    Nenhuma data específica adicionada ainda. Você também pode liberar datas direto na aba &ldquo;Agenda e Bloqueios&rdquo; no calendário da profissional.
                  </p>
                )}
              </div>

              {/* Acesso Individual & Privacidade Financeira */}
              <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                <div className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[18px] text-emerald-700 shrink-0 mt-0.5">shield_lock</span>
                  <div>
                    <h4 className="font-syne text-sm font-bold text-emerald-950">
                      Acesso Individual &amp; Privacidade Financeira
                    </h4>
                    <p className="text-[11px] text-emerald-900/90 leading-relaxed">
                      Esta profissional <strong>nunca</strong> verá o financeiro da Angélica, conciliação de Sinais Pix, cadastro geral de clientes ou configurações do espaço.
                    </p>
                  </div>
                </div>

                <label className="block font-bold text-[#49382E]">
                  Senha / PIN individual de acesso ao painel (opcional)
                  <input
                    type="text"
                    value={formAccessPin}
                    onChange={e => setFormAccessPin(e.target.value)}
                    placeholder="Ex.: 1234 ou angelina2026 (para ela acessar somente a própria agenda)"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-emerald-200 font-normal focus:outline-none focus:border-emerald-500"
                  />
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formCanViewOwnSummary}
                    onChange={e => setFormCanViewOwnSummary(e.target.checked)}
                    className="w-4 h-4 accent-emerald-700 mt-0.5 shrink-0"
                  />
                  <div>
                    <span className="font-bold text-[#49382E] block">
                      Permitir ver a aba &quot;Meu Resumo&quot; apenas dos próprios atendimentos
                    </span>
                    <span className="text-[11px] text-[#786C63] block mt-0.5">
                      Desmarcado (recomendado): ela vê <strong>somente a própria agenda e bloqueios</strong>, sem nenhum valor financeiro. Marcado: vê também um resumo exclusivo apenas dos atendimentos dela.
                    </span>
                  </div>
                </label>
              </div>

              {/* Opcional: Google Calendar ID próprio no futuro */}
              <label className="block font-bold">
                Google Calendar ID individual (opcional — deixe em branco para usar apenas o calendário do painel)
                <input
                  type="text"
                  value={formGoogleCalendarId}
                  onChange={e => setFormGoogleCalendarId(e.target.value)}
                  placeholder="Opcional: email@gmail.com (não altera o Google Agenda oficial da Angélica)"
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
                />
              </label>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E8D9B5]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={closeModal}
                  className="px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isUploadingPhoto}
                  className="px-6 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSaving
                    ? 'Salvando...'
                    : isAddingNew
                    ? 'Adicionar e Criar Calendário'
                    : 'Salvar Configurações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Owner (Angélica) Profile Photo Modal — keeps official calendar & schedule 100% untouched */}
      {editingOwnerPhotoProf && (
        <div className="fixed inset-0 z-50 bg-[#49382E]/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-[#FAF8F5] border border-[#E8D9B5] rounded-3xl max-w-lg w-full p-5 sm:p-7 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E8D9B5]">
              <div>
                <span className="font-jakarta text-[10px] uppercase tracking-widest font-bold text-[#D4AF37]">
                  Foto de Perfil • Titular
                </span>
                <h3 className="font-syne text-xl font-bold text-[#49382E]">
                  Foto da {editingOwnerPhotoProf.name}
                </h3>
                <p className="font-jakarta text-[11px] text-[#786C63] mt-0.5">
                  Apenas a foto de exibição no agendamento é alterada. Sua agenda oficial e Google Agenda continuam 100% intocados.
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-full bg-white border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs font-semibold">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveOwnerPhoto} className="space-y-4 font-jakarta text-xs">
              <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-white border border-[#E8D9B5]">
                <div className="w-20 h-20 rounded-full overflow-hidden bg-[#F7EFEA] border-2 border-[#D4AF37] shrink-0 relative flex items-center justify-center">
                  {formPhotoUrl ? (
                    <img
                      src={formPhotoUrl}
                      alt={editingOwnerPhotoProf.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span
                      className="w-full h-full flex items-center justify-center text-white font-syne text-2xl font-bold"
                      style={{ backgroundColor: editingOwnerPhotoProf.avatarColor || '#D4AF37' }}
                    >
                      {editingOwnerPhotoProf.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  {isUploadingPhoto && (
                    <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                      <span className="material-symbols-outlined text-white text-[20px] animate-spin">progress_activity</span>
                    </div>
                  )}
                </div>
                <div className="flex-1 w-full space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className={`px-3 py-1.5 rounded-lg bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold inline-flex items-center gap-1.5 border border-[#E8D9B5] ${isUploadingPhoto ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                      <span className={`material-symbols-outlined text-[15px] text-[#D4AF37] ${isUploadingPhoto ? 'animate-spin' : ''}`}>
                        {isUploadingPhoto ? 'progress_activity' : 'upload'}
                      </span>
                      <span>{isUploadingPhoto ? 'Enviando...' : 'Carregar do celular / PC'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoFileChange}
                        disabled={isUploadingPhoto}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleOpenDrivePicker}
                      disabled={isUploadingPhoto}
                      className="px-3 py-1.5 rounded-lg bg-[#FBF2D5] hover:bg-[#F3E4A8] text-[#49382E] font-semibold inline-flex items-center gap-1.5 border border-[#E8D9B5] cursor-pointer disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">add_to_drive</span>
                      <span>Escolher do Drive</span>
                    </button>
                    {formPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => setFormPhotoUrl('')}
                        className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold border border-red-200 cursor-pointer"
                      >
                        Remover foto
                      </button>
                    )}
                  </div>
                  <input
                    type="url"
                    value={formPhotoUrl.startsWith('data:') ? '' : formPhotoUrl}
                    onChange={e => setFormPhotoUrl(e.target.value)}
                    placeholder="Ou cole o link HTTPS da foto (opcional)"
                    className="w-full px-3 py-1.5 rounded-lg bg-[#FDFBF9] text-[#49382E] border border-[#E8D9B5] outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E8D9B5]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={closeModal}
                  className="px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isUploadingPhoto}
                  className="px-6 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? 'Salvando...' : 'Salvar Foto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Google Drive Photo Picker Modal */}
      {isDrivePickerOpen && (
        <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Escolher foto do Google Drive">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-hidden rounded-2xl bg-white border border-[#E8D9B5] shadow-2xl flex flex-col">
            <div className="p-4 border-b border-[#E8D9B5] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-syne text-lg font-bold text-[#49382E]">Escolher Foto do Google Drive</h3>
                <p className="font-jakarta text-xs text-[#786C63]">Selecione uma foto da pasta oficial do Espaço</p>
              </div>
              <button type="button" onClick={() => setIsDrivePickerOpen(false)} className="rounded-lg p-2 hover:bg-[#F7EFEA] cursor-pointer" aria-label="Fechar seletor">✕</button>
            </div>
            <div className="p-4 overflow-y-auto">
              {isLoadingDrivePhotos && <p className="text-sm text-[#786C63]">Carregando fotografias...</p>}
              {drivePhotoError && <p className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{drivePhotoError}</p>}
              {!isLoadingDrivePhotos && !drivePhotoError && drivePhotos.length === 0 && (
                <p className="text-sm text-[#786C63]">Nenhuma foto encontrada na pasta oficial.</p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {drivePhotos.map(photo => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => {
                      setFormPhotoUrl(photo.url);
                      setIsDrivePickerOpen(false);
                    }}
                    className="text-left rounded-xl overflow-hidden border border-[#E8D9B5] hover:border-[#D4AF37] hover:ring-2 hover:ring-[#D4AF37]/40 cursor-pointer"
                  >
                    <img
                      src={photo.thumbnailUrl || photo.url}
                      alt={photo.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full aspect-square object-cover bg-[#F7EFEA]"
                    />
                    <span className="block p-2 text-[11px] text-[#49382E] truncate" title={photo.name}>
                      {photo.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
