import React, { useState, useRef, useEffect } from 'react';
import { BRAND_ASSETS } from '../../data/mockData';

interface AdminHeaderProps {
  onOpenManualBooking: () => void;
  onOpenMobileSidebar: () => void;
  onSwitchToPublic: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isProfessionalRestricted?: boolean;
  sessionProfessionalName?: string;
  sessionProfessionalAvatarColor?: string;
  sessionProfessionalPhotoUrl?: string;
  bellEnabled?: boolean;
  isAudioUnlocked?: boolean;
  isBellRinging?: boolean;
  browserNotificationPermission?: NotificationPermission | 'unsupported';
  onToggleBellEnabled?: () => void;
  onTestLoudBell?: () => void;
  onEnableBrowserNotifications?: () => void;
  onUnlockAudio?: () => void;
}

export const AdminHeader: React.FC<AdminHeaderProps> = ({
  onOpenManualBooking,
  onOpenMobileSidebar,
  onSwitchToPublic,
  searchQuery,
  onSearchChange,
  isProfessionalRestricted = false,
  sessionProfessionalName,
  sessionProfessionalAvatarColor,
  sessionProfessionalPhotoUrl,
  bellEnabled = true,
  isAudioUnlocked = false,
  isBellRinging = false,
  browserNotificationPermission = 'default',
  onToggleBellEnabled,
  onTestLoudBell,
  onEnableBrowserNotifications,
  onUnlockAudio
}) => {
  const [bellMenuOpen, setBellMenuOpen] = useState(false);
  const bellMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bellMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (bellMenuRef.current && !bellMenuRef.current.contains(event.target as Node)) {
        setBellMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [bellMenuOpen]);

  return (
    <header className="fixed top-0 left-0 xl:left-72 right-0 h-20 bg-[#FFFFFF]/90 backdrop-blur-xl z-40 border-b border-[#E8D9B5] shadow-[0_1px_8px_rgba(73,56,46,0.06)]">
      <div className="w-full h-full px-4 sm:px-8 flex items-center justify-between gap-4">
        {/* Left: Mobile Menu Trigger + Logo */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="xl:hidden w-10 h-10 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] flex items-center justify-center text-[#49382E] hover:text-[#D4AF37] transition-colors shadow-xs"
          >
            <span className="material-symbols-outlined text-[22px]">menu</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="p-1 rounded-lg bg-[#0B0A0A] border border-[#E8D9B5] inline-flex shadow-xs">
              <img
                alt="Logo Espaço Angelica do Carmo"
                className="h-6 w-auto object-contain"
                src={BRAND_ASSETS.logoGold}
              />
            </div>
            <span className="font-syne text-base sm:text-lg text-[#49382E] tracking-tight hidden sm:inline-block font-semibold">
              Espaço Angelica do Carmo
            </span>
          </div>
        </div>

        {/* Center: Search input */}
        <div className="hidden md:flex items-center flex-1 max-w-xs lg:max-w-md mx-4">
          <div className="relative w-full">
            <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[#786C63] text-[18px]">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={e => onSearchChange(e.target.value)}
              placeholder="Buscar cliente, serviço, data..."
              className="w-full bg-[#FDFBF9] text-[#49382E] placeholder-[#786C63] font-jakarta text-xs rounded-full pl-10 pr-4 py-2 border border-[#E8D9B5] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
        </div>

        {/* Right Action buttons */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* New Manual Booking Button */}
          <button
            type="button"
            onClick={onOpenManualBooking}
            className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-[#D4AF37] text-[#3C2F00] font-jakarta text-xs sm:text-[13px] font-bold tracking-wider shadow-[0_4px_16px_rgba(212,175,55,0.3)] hover:bg-[#E5C158] transition-all cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">add_circle</span>
            <span className="hidden sm:inline">
              {isProfessionalRestricted && sessionProfessionalName
                ? `Novo Agendamento (${sessionProfessionalName.split(' ')[0]})`
                : 'Novo Agendamento Manual'}
            </span>
            <span className="sm:hidden">Agendar</span>
          </button>

          {/* Quick Client View Toggle */}
          <button
            type="button"
            onClick={onSwitchToPublic}
            title="Ver site como cliente"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#FFFFFF] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#D4AF37] hover:bg-[#F7EFEA] transition-colors cursor-pointer shadow-xs"
          >
            <span className="material-symbols-outlined text-[20px]">storefront</span>
          </button>

          {/* Bell Notification Controls (Owner only) */}
          {!isProfessionalRestricted && <div className="relative" ref={bellMenuRef}>
            <button
              type="button"
              onClick={() => {
                onUnlockAudio?.();
                setBellMenuOpen(prev => !prev);
              }}
              aria-expanded={bellMenuOpen}
              title={bellEnabled ? 'Campainha de Novos Agendamentos (Ativa)' : 'Campainha de Novos Agendamentos (Silenciada)'}
              className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer shadow-xs ${
                isBellRinging
                  ? 'bg-[#D4AF37] border-[#3C2F00] text-[#3C2F00]'
                  : bellEnabled
                  ? 'bg-[#FFFFFF] border-[#E8D9B5] text-[#49382E] hover:text-[#D4AF37] hover:bg-[#F7EFEA]'
                  : 'bg-[#F7EFEA] border-[#E8D9B5] text-[#A39A90] hover:text-[#49382E]'
              }`}
            >
              <span className={`material-symbols-outlined text-[20px] ${isBellRinging ? 'animate-bell-ring' : ''}`}>
                {bellEnabled ? 'notifications_active' : 'notifications_off'}
              </span>
              {bellEnabled && (
                <span
                  className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-white ${
                    isBellRinging
                      ? 'bg-red-500 animate-ping'
                      : isAudioUnlocked
                      ? 'bg-emerald-500'
                      : 'bg-amber-400 animate-pulse'
                  }`}
                />
              )}
            </button>

            {bellMenuOpen && (
              <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white border border-[#E8D9B5] shadow-2xl p-4 z-50 space-y-3 text-left font-jakarta">
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E8D9B5]/70">
                  <div>
                    <p className="font-syne text-xs font-bold text-[#49382E]">
                      Campainha de Agendamentos
                    </p>
                    <p className="text-[11px] text-[#786C63] mt-0.5">
                      Toca alto em pop-up até você fechar quando chega um novo agendamento.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#49382E]">
                    Alerta sonoro alto
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleBellEnabled?.()}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                      bellEnabled
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-[#F7EFEA] text-[#786C63] border-[#E8D9B5]'
                    }`}
                  >
                    {bellEnabled ? 'Ativado' : 'Desativado'}
                  </button>
                </div>

                <div className="text-[11px] px-2.5 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${isAudioUnlocked ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                  <span className="text-[#49382E]">
                    {isAudioUnlocked
                      ? 'Som liberado neste navegador.'
                      : 'Áudio será liberado ao clicar em Testar.'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setBellMenuOpen(false);
                    onTestLoudBell?.();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                >
                  <span className="material-symbols-outlined text-[17px]">volume_up</span>
                  <span>Testar Campainha Alta</span>
                </button>

                {browserNotificationPermission !== 'unsupported' && browserNotificationPermission !== 'granted' && (
                  <button
                    type="button"
                    onClick={() => onEnableBrowserNotifications?.()}
                    className="w-full py-2 px-3 rounded-xl bg-[#FDFBF9] hover:bg-[#FBF2D5] text-[#49382E] border border-[#E8D9B5] text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">desktop_windows</span>
                    <span>
                      {browserNotificationPermission === 'denied'
                        ? 'Notificações bloqueadas no navegador'
                        : 'Ativar alertas em outras abas'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>}

          {/* User Avatar */}
          {isProfessionalRestricted && sessionProfessionalPhotoUrl ? (
            <img
              src={sessionProfessionalPhotoUrl}
              alt={sessionProfessionalName || 'Profissional'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover border border-[#E8D9B5] shrink-0 shadow-xs"
            />
          ) : (
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 shadow-xs"
              style={{
                backgroundColor: isProfessionalRestricted
                  ? sessionProfessionalAvatarColor || '#B76E79'
                  : '#D4AF37',
                color: isProfessionalRestricted ? '#FFFFFF' : '#3C2F00'
              }}
            >
              <span>
                {isProfessionalRestricted
                  ? (sessionProfessionalName || 'P').charAt(0).toUpperCase()
                  : 'A'}
              </span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
