import React from 'react';
import { NewBookingAlertItem } from '../../services/bookingAlertService';
import { formatBRL } from '../../services/notificationTemplates';

interface NewBookingBellModalProps {
  alerts: NewBookingAlertItem[];
  isAudioBlocked: boolean;
  isBellSoundEnabled: boolean;
  onUnlockAudio: () => void;
  onCloseAndSilence: () => void;
  onReviewPix: () => void;
  onOpenCalendar: () => void;
}

export const NewBookingBellModal: React.FC<NewBookingBellModalProps> = ({
  alerts,
  isAudioBlocked,
  isBellSoundEnabled,
  onUnlockAudio,
  onCloseAndSilence,
  onReviewPix,
  onOpenCalendar
}) => {
  if (!alerts.length) return null;

  const isMultiple = alerts.length > 1;
  const isPreviewOnly = alerts.every(item => item.isTestPreview);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="new-booking-bell-title"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-lg rounded-3xl bg-[#FAF8F5] border-4 border-[#D4AF37] shadow-[0_24px_80px_rgba(0,0,0,0.45)] overflow-hidden text-[#49382E]">
        {/* Top Glowing Alert Header */}
        <div className="relative bg-gradient-to-r from-[#3C2F00] via-[#574500] to-[#3C2F00] px-6 pt-6 pb-5 text-center text-[#FFF8E7]">
          <button
            type="button"
            onClick={onCloseAndSilence}
            aria-label="Fechar alerta e silenciar campainha"
            title="Fechar e silenciar campainha"
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-[#FFF8E7] flex items-center justify-center transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>

          {/* Animated Ringing Bell Emblem */}
          <div className="relative mx-auto mb-3 w-20 h-20 flex items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-[#D4AF37]/45 animate-ping" />
            <span className="absolute inset-2 rounded-full bg-[#D4AF37]/30 animate-pulse" />
            <div className="relative w-16 h-16 rounded-full bg-[#D4AF37] text-[#3C2F00] shadow-lg flex items-center justify-center border-2 border-[#FFF8E7]">
              <span className="material-symbols-outlined text-[38px] animate-bell-ring">
                notifications_active
              </span>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/60 font-jakarta text-[11px] font-bold uppercase tracking-widest text-[#FFE088] mb-2">
            <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
            {isPreviewOnly
              ? 'Teste da Campainha do Painel'
              : 'Campainha Ativa — Feche para Silenciar'}
          </span>

          <h2
            id="new-booking-bell-title"
            className="font-syne text-2xl sm:text-3xl font-extrabold tracking-tight text-white"
          >
            {isMultiple
              ? `${alerts.length} Novos Agendamentos!`
              : 'Novo Agendamento!'}
          </h2>
          <p className="font-jakarta text-xs text-[#FBF2D5]/90 mt-1">
            {isBellSoundEnabled
              ? 'A campainha continuará tocando até você fechar este aviso.'
              : 'Som da campainha está desativado nas configurações do sino.'}
          </p>
        </div>

        {/* Autoplay unblock prompt if the browser hasn't received a click yet */}
        {isBellSoundEnabled && isAudioBlocked && (
          <div className="px-6 pt-4">
            <button
              type="button"
              onClick={onUnlockAudio}
              className="w-full py-2.5 px-4 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-400 text-amber-950 font-jakarta text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">volume_up</span>
              <span>O navegador pausou o áudio — clique aqui para tocar a campainha alta</span>
            </button>
          </div>
        )}

        {/* Incoming Booking Cards */}
        <div className="px-6 py-5 space-y-3 max-h-[46vh] overflow-y-auto">
          {alerts.map(item => (
            <div
              key={item.id}
              className="p-4 rounded-2xl bg-white border-2 border-[#E8D9B5] shadow-xs space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-syne text-base font-bold text-[#49382E] leading-tight">
                    {item.clientName}
                  </p>
                  {item.clientPhone && (
                    <p className="font-jakarta text-[11px] text-[#786C63] mt-0.5">
                      WhatsApp: {item.clientPhone}
                    </p>
                  )}
                </div>
                <span className="px-2.5 py-1 rounded-full bg-[#FBF2D5] border border-[#D4AF37]/60 font-jakarta text-[11px] font-bold text-[#3C2F00] shrink-0">
                  Sinal Pix: R$ {formatBRL(item.depositAmount)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-jakarta text-[#49382E]">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] font-semibold">
                  <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">spa</span>
                  <span>{item.serviceTitle}</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FDFBF9] border border-[#E8D9B5] font-bold">
                  <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">event</span>
                  <span>{item.date} às {item.time}</span>
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Footer Actions — every button explicitly silences and closes the alarm */}
        <div className="px-6 pb-6 pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          {!isPreviewOnly && (
            <>
              <button
                type="button"
                onClick={onReviewPix}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold shadow-md cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">fact_check</span>
                <span>Conferir no Extrato Pix</span>
              </button>
              <button
                type="button"
                onClick={onOpenCalendar}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-full bg-white hover:bg-[#F7EFEA] text-[#49382E] border border-[#E8D9B5] font-jakarta text-xs font-bold cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">calendar_month</span>
                <span>Ver Agenda</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onCloseAndSilence}
            className={`${isPreviewOnly ? 'w-full' : ''} inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-full bg-[#49382E] hover:bg-[#362921] text-white font-jakarta text-xs font-bold shadow-md cursor-pointer transition-colors`}
          >
            <span className="material-symbols-outlined text-[18px]">notifications_off</span>
            <span>Fechar e Silenciar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
