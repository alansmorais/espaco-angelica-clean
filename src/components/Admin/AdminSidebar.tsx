import React, { useState } from 'react';
import { BRAND_ASSETS } from '../../data/mockData';
import { AdminSessionRole, ProfessionalProfile } from '../../types';
import { canAccessTabForRole } from '../../services/professionalService';
import { formatPendingPixClientNamesSummary } from '../../services/pendingPixSummaryService';

export type AdminTab =
  | 'visao-geral'
  | 'agenda-bloqueios'
  | 'meu-resumo'
  | 'equipe-profissionais'
  | 'confirmacao-sinais-pix'
  | 'gestao-clientes'
  | 'financeiro-servicos'
  | 'configuracoes';

interface AdminSidebarProps {
  activeTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  onSwitchToPublic: () => void;
  onLogout?: () => void;
  pendingPixCount?: number;
  pendingPixClientNames?: string[];
  professionalsCount?: number;
  maxProfessionals?: number;
  sessionRole?: AdminSessionRole;
  sessionProfessional?: ProfessionalProfile | null;
  canViewOwnSummary?: boolean;
  isPreviewSimulation?: boolean;
  onExitPreviewSimulation?: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export const AdminSidebar: React.FC<AdminSidebarProps> = ({
  activeTab,
  onSelectTab,
  onSwitchToPublic,
  onLogout,
  pendingPixCount = 0,
  pendingPixClientNames = [],
  professionalsCount = 2,
  maxProfessionals = 3,
  sessionRole = 'owner',
  sessionProfessional = null,
  canViewOwnSummary = false,
  isPreviewSimulation = false,
  onExitPreviewSimulation,
  isOpenMobile,
  onCloseMobile
}) => {
  const [studioOpen, setStudioOpen] = useState(true);
  const isProfessionalMode = sessionRole === 'professional';

  const pendingPixNamesSummary =
    pendingPixCount > 0 ? formatPendingPixClientNamesSummary(pendingPixClientNames, 2) : '';

  const allNavItems: { id: AdminTab; label: string; icon: string; badge?: string; badgeColor?: string; subtitle?: string }[] = isProfessionalMode
    ? [
        { id: 'agenda-bloqueios', label: 'Minha Agenda & Bloqueios', icon: 'calendar_today' },
        ...(canViewOwnSummary
          ? [{ id: 'meu-resumo' as AdminTab, label: 'Meu Resumo', icon: 'assessment' }]
          : [])
      ]
    : [
        { id: 'visao-geral', label: 'Visão Geral', icon: 'grid_view' },
        { id: 'agenda-bloqueios', label: 'Agenda & Bloqueios', icon: 'calendar_today' },
        {
          id: 'equipe-profissionais',
          label: 'Equipe & Profissionais',
          icon: 'badge',
          badge: `${professionalsCount}/${maxProfessionals}`,
          badgeColor: 'bg-[#FBF2D5] text-[#3C2F00] border border-[#D4AF37]/50'
        },
        {
          id: 'confirmacao-sinais-pix',
          label: 'Confirmação Sinais Pix',
          icon: 'payments',
          badge: pendingPixCount > 0 ? `${pendingPixCount} Pendente${pendingPixCount > 1 ? 's' : ''}` : undefined,
          badgeColor: 'bg-[#93000a] text-[#ffdad6]',
          subtitle: pendingPixNamesSummary || undefined
        },
        {
          id: 'gestao-clientes',
          label: 'Gestão de Clientes',
          icon: 'group'
        },
        { id: 'financeiro-servicos', label: 'Financeiro & Serviços', icon: 'diamond' },
        { id: 'configuracoes', label: 'Horários & Configurações', icon: 'tune' }
      ];

  const navItems = allNavItems.filter(item =>
    canAccessTabForRole(item.id, sessionRole, canViewOwnSummary)
  );

  return (
    <>
      {/* Mobile backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm xl:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed left-0 top-0 h-full w-72 bg-[#FFFFFF]/95 backdrop-blur-2xl z-50 flex flex-col justify-between border-r border-[#E8D9B5] shadow-[0_12px_32px_-4px_rgba(212,175,55,0.06)] transition-transform duration-300 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full xl:translate-x-0'
        }`}
      >
        <div className="flex flex-col">
          {/* Header Brand */}
          <div className="h-20 flex items-center justify-between px-6 border-b border-[#E8D9B5]">
            <div className="flex items-center gap-3">
              <div className="p-1 rounded-lg bg-[#0B0A0A] border border-[#E8D9B5] inline-flex shadow-xs">
                <img
                  alt="Angelica do Carmo Logo"
                  className="h-7 w-auto object-contain"
                  src={BRAND_ASSETS.logoGold}
                />
              </div>
              <div className="flex flex-col">
                <span className="font-syne text-[17px] text-[#49382E] tracking-tight leading-none font-semibold">
                  Angelica do Carmo
                </span>
                <span className="font-jakarta text-[10px] uppercase tracking-widest text-[#D4AF37] font-bold mt-1">
                  Espaço Angie
                </span>
              </div>
            </div>

            <button
              onClick={onCloseMobile}
              className="xl:hidden w-8 h-8 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E]"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>

          {/* Studio Live Status Widget or Professional Privacy Badge */}
          <div className="px-4 py-3">
            {isProfessionalMode ? (
              <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 shadow-xs space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-800">
                  <span className="material-symbols-outlined text-[16px]">verified_user</span>
                  <span className="font-jakarta text-[10px] uppercase tracking-wider font-bold">
                    Acesso Profissional Restrito
                  </span>
                </div>
                <p className="font-jakarta text-[11px] text-emerald-900/90 leading-snug">
                  Somente sua agenda individual. Dados financeiros e clientes da Angélica ficam protegidos.
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-[#FDFBF9] flex items-center justify-between border border-[#E8D9B5] shadow-xs">
                <div className="flex items-center gap-3">
                  <span className="relative flex h-2.5 w-2.5">
                    {studioOpen && (
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#D4AF37] opacity-75" />
                    )}
                    <span
                      className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                        studioOpen ? 'bg-[#D4AF37]' : 'bg-[#786C63]'
                      }`}
                    />
                  </span>
                  <div className="flex flex-col">
                    <span className="font-jakarta text-[10px] uppercase text-[#786C63] leading-none font-bold">
                      Status
                    </span>
                    <span className="font-jakarta text-xs text-[#49382E] mt-1 font-semibold">
                      {studioOpen ? 'Espaço Aberto' : 'Espaço Fechado'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setStudioOpen(!studioOpen)}
                  title="Alterar status de funcionamento"
                  className="h-7 w-7 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#D4AF37] hover:bg-[#F7EFEA] transition-colors cursor-pointer shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">more_vert</span>
                </button>
              </div>
            )}
          </div>

          {/* Navigation Items */}
          <nav className="flex flex-col gap-1.5 px-4 mt-2">
            {navItems.map(item => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    onCloseMobile();
                  }}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl font-jakarta text-xs font-semibold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#FBF2D5] text-[#3C2F00] font-bold shadow-xs border border-[#E8D9B5]'
                      : 'text-[#786C63] hover:bg-[#F7EFEA] hover:text-[#49382E]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`material-symbols-outlined text-[20px] shrink-0 ${isActive ? 'text-[#D4AF37]' : 'text-[#786C63]'}`}>
                      {item.icon}
                    </span>
                    <div className="flex flex-col text-left min-w-0">
                      <span className="truncate">{item.label}</span>
                      {item.subtitle && (
                        <span
                          className="text-[10px] font-medium text-[#93000a] truncate mt-0.5"
                          title={`Pix pendente: ${pendingPixClientNames.join(', ')}`}
                        >
                          {item.subtitle}
                        </span>
                      )}
                    </div>
                  </div>

                  {item.badge && (
                    <span
                      className={`px-2 py-0.5 rounded-full font-jakarta text-[10px] font-bold ${
                        item.badgeColor || 'bg-[#BA1A1A] text-white'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Profile & Client Switcher */}
        <div className="p-4 flex flex-col gap-2.5 border-t border-[#E8D9B5]">
          {isPreviewSimulation && onExitPreviewSimulation && (
            <button
              type="button"
              onClick={() => {
                onExitPreviewSimulation();
                onCloseMobile();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold shadow-xs transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Voltar para Painel da Angélica</span>
            </button>
          )}

          {/* Switch to Client View (keeps saved admin session active) */}
          <button
            type="button"
            onClick={onSwitchToPublic}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-[#FFFFFF] hover:bg-[#F7EFEA] text-[#49382E] font-jakarta text-xs font-semibold border border-[#E8D9B5] transition-all cursor-pointer shadow-xs"
          >
            <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">visibility</span>
            <span>Ver como Cliente</span>
          </button>

          {onLogout && !isPreviewSimulation && (
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-red-50/70 hover:bg-red-100/80 text-red-700 font-jakarta text-xs font-semibold border border-red-200/80 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">logout</span>
              <span>Sair da Conta</span>
            </button>
          )}

          {/* Active User Profile card */}
          <div className="p-3 rounded-2xl bg-[#FDFBF9] flex items-center gap-3 border border-[#E8D9B5] shadow-xs">
            {isProfessionalMode && sessionProfessional?.photoUrl ? (
              <img
                src={sessionProfessional.photoUrl}
                alt={sessionProfessional.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-[#E8D9B5] shrink-0"
              />
            ) : (
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center font-syne text-sm font-bold shadow-xs shrink-0"
                style={{
                  backgroundColor: isProfessionalMode
                    ? sessionProfessional?.avatarColor || '#B76E79'
                    : '#D4AF37',
                  color: isProfessionalMode ? '#FFFFFF' : '#3C2F00'
                }}
              >
                {isProfessionalMode
                  ? (sessionProfessional?.name || 'P').charAt(0).toUpperCase()
                  : 'A'}
              </div>
            )}
            <div className="flex flex-col min-w-0">
              <span className="font-jakarta text-xs text-[#49382E] truncate font-semibold">
                {isProfessionalMode ? sessionProfessional?.name || 'Profissional' : 'Angelica do Carmo'}
              </span>
              <span className="font-jakarta text-[10px] text-[#D4AF37] uppercase tracking-wider font-bold">
                {isProfessionalMode ? 'Agenda Individual' : 'Master Artist • Titular'}
              </span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
