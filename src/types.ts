export type ServiceCategory =
  | 'alongamento'
  | 'manutencao'
  | 'esmaltacao'
  | 'banho-gel'
  | 'blindagem'
  | 'tradicional'
  | 'nailart'
  | 'spa'
  | 'domicilio'
  | 'depilacao'
  | (string & {});

export type AddonEligibleGroup = 'alongamento' | 'gel';

export interface FinishingAddon {
  id: string;
  title: string;
  price: number;
  priceFormatted: string;
  durationMinutes: number;
  active: boolean;
  eligibleGroups: AddonEligibleGroup[];
  legacyIds?: string[];
}

export interface Service {
  id: string;
  title: string;
  category: ServiceCategory;
  price: number;
  priceFormatted: string;
  duration: string;
  badge?: string;
  badgeType?: 'primary' | 'secondary' | 'neutral';
  specs: string[];
  description: string;
  note: string;
  imageUrl: string;
  active?: boolean;
}

export type SlotStatus = 'concluido' | 'em_andamento' | 'bloqueado' | 'pendente_pix' | 'confirmado' | 'disponivel' | 'cancelado' | 'teste_sistema';

export interface RecurrenceConfig {
  frequencyDays: number; // e.g. 7, 14, 30
  frequencyLabel: string; // e.g. "Semanal (a cada semana)"
  recurrenceType?: 'weekly' | 'biweekly' | 'monthly';
  totalSessions: number; // e.g. 2, 3, 4
  seriesId: string;
  currentSession: number;
  upcomingDates?: string[];
  isPaused?: boolean;
  isCancelled?: boolean;
}

export interface Appointment {
  id: string;
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
  clientBirthDate?: string;
  paymentMethod?: 'debito' | 'credito' | 'pix' | 'permuta' | 'pacote_mensal' | 'outro';
  clientInstagram?: string;
  nailCondition?: string;
  notes?: string;
  serviceId?: string;
  additionalServiceIds?: string[];
  customRequest?: string;
  appointmentLocation?: 'salon' | 'home';
  homeAddress?: string;
  serviceTitle: string;
  servicePrice: string;
  totalPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  customTotalPrice?: number;
  serviceDuration: string;
  date: string; // e.g. "Quinta, 14 Nov" or ISO
  time: string; // e.g. "11:30"
  status: SlotStatus;
  depositAmount: number;
  depositStatus: 'liquidado' | 'pendente' | 'estornado' | 'retido' | 'recusado' | 'teste_sistema';
  paymentMode?: 'sinal_40' | 'pre_pagamento_100';
  isVip?: boolean;
  vipTag?: string;
  isAutoclave?: boolean;
  blockReason?: string;
  receiptFile?: string;
  receiptFileName?: string;
  e2eCode?: string;
  clientInitials?: string;
  recurrence?: RecurrenceConfig;
  requiresFullPrepayment?: boolean;
  isBlacklisted?: boolean;
  whatsappStatus?: 'enviado' | 'pendente' | 'falha' | 'simulado';
  whatsappSentAt?: string;
  whatsappLastMessage?: string;
  gmailStatus?: 'enviado' | 'pendente' | 'falha' | 'simulado';
  gmailSentAt?: string;
  calendarEventId?: string;
  professionalId?: string;
  professionalName?: string;
}

export type AdminSessionRole = 'owner' | 'professional';

export interface AdminSessionMeta {
  role: AdminSessionRole;
  professionalId: string;
  professionalName?: string;
  canViewOwnSummary?: boolean;
}

export interface ProfessionalProfile {
  id: string;
  name: string;
  shortName: string;
  role: string;
  bio?: string;
  avatarColor: string;
  photoUrl?: string;
  isOwner?: boolean;
  active: boolean;
  /** true = realiza todos os procedimentos ativos do catálogo; false = apenas os listados em serviceIds */
  allServices: boolean;
  serviceIds: string[];
  /** Horário semanal e exceções individuais (para profissionais além da Angélica; Angélica usa o Horário Geral oficial). */
  daySchedules?: DayScheduleConfig[];
  dateOverrides?: DateScheduleOverride[];
  /** Opcional para futura sincronização com Google Agenda próprio da profissional. */
  googleCalendarId?: string;
  /** Senha/PIN individual configurada pela titular (nunca exposta em endpoints públicos). */
  accessPin?: string;
  /** Indica se a profissional já possui senha individual salva no servidor. */
  hasAccessPin?: boolean;
  /** false (padrão) = vê apenas a própria agenda e bloqueios, sem nenhum dado financeiro; true = libera aba Meu Resumo somente com os próprios atendimentos. */
  canViewOwnSummary?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PaymentConfig {
  pixKey: string;
  pixBeneficiary: string;
  depositAmount: number;
}

export interface WhatsAppConfig {
  autoSendOnConfirm: boolean;
  customTemplate?: string;
  /** Public business contact loaded from the official WHATSAPP_CONFIG sheet setting. */
  phone?: string;
  instagramUrl?: string;
}

export interface WhatsAppLogItem {
  id: string;
  recipientPhone: string;
  recipientName: string;
  appointmentId?: string;
  serviceTitle?: string;
  dateTime?: string;
  status: 'sent' | 'simulated' | 'failed';
  timestamp: string;
  messageText: string;
  error?: string;
}

export interface ClientProfile {
  id: string;
  name: string;
  initials: string;
  phone: string;
  tier: 'VIP Club' | 'Frequente' | 'Atrasada' | '1ª Sessão';
  status: 'em_dia' | 'atrasada' | 'frequente' | 'nova' | 'vip';
  lastVisit: string;
  lastService: string;
  nextMaintenanceDays: number;
  daysRemainingOrOverdue: string;
  isOverdue: boolean;
  ltv: number;
  ltvFormatted: string;
  laminaType: string;
  oiliness: string;
  allergies: string;
  onycholysis: string;
  preferredShape: string;
  preferredColor: string;
  products: {
    preparer: string;
    baseGel: string;
    tensionPoint: string;
    topCoat: string;
  };
  privateNotes: string;
  photos?: {
    before?: string;
    after?: string;
  };
  isBlacklisted?: boolean;
  blacklistReason?: string;
  email?: string;
  birthDate?: string;
  updatedManually?: boolean;
  anamnese?: ClientAnamneseRecords;
}

export type AnamneseType = 'gel' | 'depilacao';

export interface GelAnamneseForm {
  updatedAt: string;
  filledBy: 'admin' | 'client';
  clientFullName: string;
  clientPhone: string;
  clientEmail?: string;
  clientBirthDate?: string;
  clientCpf?: string;
  procedimentoInteresse: string;
  gestanteOuLactante: 'nao' | 'sim';
  diabetes: 'nao' | 'sim';
  roerUnhasOnicofagia: 'nao' | 'sim';
  alergiaProdutosQuimicos: 'nao' | 'sim';
  alergiaDetalhes: string;
  micoseOuFungoAtual: 'nao' | 'sim';
  onicoliseOuDescolamento: 'nao' | 'sim';
  usaMedicamentosContinuos: 'nao' | 'sim';
  medicamentosDetalhes: string;
  sensibilidadeCabineUvLed: 'nao' | 'sim';
  jaFezAlongamentoAntes: 'nao' | 'sim';
  teveReacaoAnterior: string;
  condicaoLamina: string;
  observacoes: string;
  termoAceito: boolean;
  assinaturaDataUrl?: string;
  assinadoEm?: string;
}

export interface DepilacaoAnamneseForm {
  updatedAt: string;
  filledBy: 'admin' | 'client';
  clientFullName: string;
  clientPhone: string;
  clientEmail?: string;
  clientBirthDate?: string;
  clientCpf?: string;
  areasDesejadas: string[];
  gestanteOuLactante: 'nao' | 'sim';
  diabetes: 'nao' | 'sim';
  usaAcidosOuRetinoides: 'nao' | 'sim';
  acidosDetalhes: string;
  exposicaoSolarRecente: 'nao' | 'sim';
  alergiaCeraOuCosmeticos: 'nao' | 'sim';
  alergiaDetalhes: string;
  varizesOuProblemasCirculatorios: 'nao' | 'sim';
  peleSensivelOuFoliculite: 'nao' | 'sim';
  feridasLesoesOuDermatite: 'nao' | 'sim';
  jaFezDepilacaoCeraAntes: 'nao' | 'sim';
  teveReacaoAnterior: string;
  observacoes: string;
  termoAceito: boolean;
  assinaturaDataUrl?: string;
  assinadoEm?: string;
}

export interface ClientAnamneseRecords {
  gel?: GelAnamneseForm;
  depilacao?: DepilacaoAnamneseForm;
}

export interface PixPendingVerification {
  id: string;
  clientName: string;
  clientInitials: string;
  serviceName: string;
  date: string;
  time: string;
  amount: number;
  paymentMode?: 'sinal_40' | 'pre_pagamento_100';
  sentAgoMinutes: number;
  expiresInMinutes: number;
  refCode: string;
  pagadorName: string;
  pagadorCpf: string;
  pagadorBank: string;
  favorecidoName: string;
  chavePix: string;
  e2eCode: string;
  transactionTime: string;
  bankMatchStatus: '100% OK' | 'Exato';
  receiptPdfName: string;
  warning?: string;
  status: 'comprovante_pronto' | 'aguardando_pix' | 'alerta_expiracao';
}

export interface PixHistoryItem {
  id: string;
  dateTime: string;
  appointmentDate: string;
  clientName: string;
  clientInitial: string;
  procedure: string;
  amount: number;
  amountFormatted: string;
  e2eDoc: string;
  status: 'Confirmado' | 'Estornado (>24h)' | 'Retido (No-Show)';
  statusType: 'success' | 'neutral' | 'error';
  paymentMode?: 'sinal_40' | 'pre_pagamento_100';
}

export interface TimeSlotConfig {
  id: string;
  time: string; // e.g. "09:00"
  status: 'disponivel' | 'bloqueado' | 'autoclave' | 'almoco';
  note?: string;
  active: boolean;
}

export interface ScheduleInterval {
  openTime: string; // e.g. "07:00"
  closeTime: string; // e.g. "10:40"
}

export interface DateScheduleOverride {
  date: string; // ISO "YYYY-MM-DD", e.g. "2026-12-24"
  isOpen: boolean;
  intervals: ScheduleInterval[];
  label?: string;
}

export interface DayScheduleConfig {
  dayKey: string; // e.g. "ter", "qua", "qui", "sex", "sab", "dom", "seg"
  dayLabel: string;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  intervals?: ScheduleInterval[]; // Optional multi-shift schedule (e.g. morning + afternoon)
}

export interface BlacklistEntry {
  id: string;
  phone: string; // formatted or digits
  clientName: string;
  reason: string;
  addedDate: string;
  active: boolean;
  requires100Percent: boolean;
}

export interface StudioAddressConfig {
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
  fullAddress: string;
  mapsUrl: string;
  wazeUrl: string;
}
