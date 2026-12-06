import React, { useEffect, useState } from 'react';
import { Appointment } from '../../types';
import { normalizeCanonicalAppointmentDate } from '../../services/notificationTemplates';
import { parseBlockTimeRange } from '../../services/calendarBlockFormatting';

interface EditBlockModalProps {
  isOpen: boolean;
  block: Appointment | null;
  onClose: () => void;
  onSaveBlock: (updatedBlock: Appointment) => Promise<void>;
}

const REASON_OPTIONS = [
  'Folga / Descanso',
  'Férias',
  'Feriado',
  'Esterilização Autoclave',
  'Almoço Privativo',
  'Compromisso Pessoal'
];

function extractInitialReason(block: Appointment): string {
  if (block.blockReason && block.blockReason.trim()) return block.blockReason.trim();
  const title = String(block.serviceTitle || '').trim();
  const cleaned = title.replace(/^Bloqueio(?:\s+de\s+Agenda)?\s*[—:-]\s*/i, '').trim();
  return cleaned || 'Folga / Descanso';
}

export const EditBlockModal: React.FC<EditBlockModalProps> = ({
  isOpen,
  block,
  onClose,
  onSaveBlock
}) => {
  const [reason, setReason] = useState('Folga / Descanso');
  const [date, setDate] = useState('');
  const [isAllDay, setIsAllDay] = useState(true);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('19:30');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !block) return;
    setReason(extractInitialReason(block));
    setDate(normalizeCanonicalAppointmentDate(block.date) || block.date || '');
    const parsedRange = parseBlockTimeRange(block.time);
    setIsAllDay(parsedRange.isAllDay);
    setStartTime(parsedRange.startTime);
    setEndTime(parsedRange.endTime);
    setNotes(block.notes || '');
    setSubmitError(null);
    setIsSubmitting(false);
  }, [isOpen, block]);

  if (!isOpen || !block) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const canonicalDate = normalizeCanonicalAppointmentDate(date);
    if (!canonicalDate) {
      setSubmitError('Informe uma data válida para o bloqueio.');
      return;
    }

    if (!isAllDay) {
      const toMinutes = (value: string) => {
        const match = /^(\d{2}):(\d{2})$/.exec(value);
        return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
      };
      const s = toMinutes(startTime);
      const en = toMinutes(endTime);
      if (!Number.isFinite(s) || !Number.isFinite(en) || en <= s) {
        setSubmitError('O horário final do bloqueio deve ser posterior ao horário inicial.');
        return;
      }
    }

    const cleanReason = reason.trim() || 'Bloqueio pelo Painel';
    const timeSpan = isAllDay ? 'Dia Inteiro' : `${startTime} às ${endTime}`;
    const updatedBlock: Appointment = {
      ...block,
      clientName: isAllDay ? 'Dia Bloqueado' : 'Horário Bloqueado',
      serviceTitle: isAllDay ? `Bloqueio de Agenda — ${cleanReason}` : `Bloqueio: ${cleanReason}`,
      serviceDuration: timeSpan,
      date: canonicalDate,
      time: timeSpan,
      status: 'bloqueado',
      blockReason: cleanReason,
      notes: notes.trim() || (isAllDay ? `${cleanReason} — dia inteiro bloqueado pela administração` : `Bloqueado: ${cleanReason}`)
    };

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSaveBlock(updatedBlock);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Não foi possível atualizar o bloqueio na planilha oficial.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#49382E]/50 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#FFFFFF] p-6 sm:p-7 rounded-3xl max-w-lg w-full border border-[#E8D9B5] shadow-2xl relative flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-2 border-b border-[#E8D9B5]">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[#D4AF37] text-[22px]">edit_calendar</span>
            <h3 className="font-syne text-lg text-[#49382E] font-bold">Editar Horário Bloqueado</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F7EFEA] border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <p className="font-jakarta text-xs text-[#786C63]">
          Altere a data, o intervalo ou o motivo deste bloqueio criado no painel. A disponibilidade pública será atualizada automaticamente.
        </p>

        {submitError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-red-600 text-[18px]">error</span>
            <span>{submitError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 font-jakarta text-xs">
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] uppercase text-[#786C63] font-bold">Motivo do Bloqueio</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {REASON_OPTIONS.map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setReason(opt)}
                  className={`py-2 px-2.5 rounded-xl font-bold text-[11px] transition-all cursor-pointer text-center border ${
                    reason === opt
                      ? 'bg-[#FBF2D5] text-[#3C2F00] border-[#D4AF37]'
                      : 'bg-[#FDFBF9] text-[#786C63] border-[#E8D9B5] hover:bg-[#F7EFEA]'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Ou digite um motivo personalizado"
              className="mt-1 bg-[#FDFBF9] text-[#49382E] px-3 py-2 rounded-xl border border-[#E8D9B5] focus:border-[#D4AF37] outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] uppercase text-[#786C63] font-bold">Data do Bloqueio *</label>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                required
                className="bg-[#FDFBF9] text-[#49382E] px-3 py-2.5 rounded-xl border border-[#E8D9B5] outline-none focus:border-[#D4AF37] font-semibold"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] uppercase text-[#786C63] font-bold">Tipo de Bloqueio</label>
              <button
                type="button"
                onClick={() => setIsAllDay(prev => !prev)}
                className={`py-2.5 px-3 rounded-xl border text-center font-bold text-xs transition-all cursor-pointer ${
                  isAllDay
                    ? 'bg-[#FBF2D5] text-[#3C2F00] border-[#D4AF37]'
                    : 'bg-[#FDFBF9] text-[#786C63] border-[#E8D9B5]'
                }`}
              >
                {isAllDay ? '✓ Dia Inteiro' : 'Horário Específico'}
              </button>
            </div>
          </div>

          {!isAllDay && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] uppercase text-[#786C63] font-bold">Horário de Início e Fim</label>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  step={900}
                  value={startTime}
                  onChange={e => setStartTime(e.target.value)}
                  className="w-1/2 bg-[#FDFBF9] text-[#49382E] px-2 py-2.5 rounded-xl text-center border border-[#E8D9B5] focus:border-[#D4AF37] outline-none"
                />
                <span className="text-[#786C63]">às</span>
                <input
                  type="time"
                  step={900}
                  value={endTime}
                  onChange={e => setEndTime(e.target.value)}
                  className="w-1/2 bg-[#FDFBF9] text-[#49382E] px-2 py-2.5 rounded-xl text-center border border-[#E8D9B5] focus:border-[#D4AF37] outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label className="text-[10px] uppercase text-[#786C63] font-bold">Observações</label>
            <input
              type="text"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Detalhes do bloqueio (opcional)"
              className="bg-[#FDFBF9] text-[#49382E] px-3 py-2.5 rounded-xl border border-[#E8D9B5] focus:border-[#D4AF37] outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E8D9B5]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-full bg-[#D4AF37] text-[#3C2F00] font-bold hover:bg-[#E5C158] shadow-md cursor-pointer transition-all disabled:opacity-50 flex items-center gap-1.5"
            >
              {isSubmitting ? (
                <>
                  <span className="material-symbols-outlined text-[16px] animate-spin">sync</span>
                  <span>Salvando...</span>
                </>
              ) : (
                <span>Salvar Alterações</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
