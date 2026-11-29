import React from 'react';

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBookNow: () => void;
}

const ANGELICA_PHOTO = 'https://raw.githubusercontent.com/alansmorais/espaco-angelica-clean/refs/heads/main/src/IMG-20261123-WA0048.jpg';

export const AboutModal: React.FC<AboutModalProps> = ({
  isOpen,
  onClose,
  onBookNow
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[90] bg-[#49382E]/60 backdrop-blur-md flex items-center justify-center p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="angelica-welcome-title"
        className="relative w-full max-w-md max-h-[92vh] overflow-y-auto rounded-[2rem] border border-[#E8D9B5] bg-[#FFFEFC] px-6 py-8 sm:px-9 sm:py-9 text-center shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar apresentação"
          className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full border border-[#E8D9B5] bg-[#F7EFEA] text-[#786C63] transition-colors hover:text-[#49382E]"
        >
          <span className="material-symbols-outlined text-[20px]">close</span>
        </button>

        <div className="mx-auto mb-5 h-32 w-32 overflow-hidden rounded-full border-[3px] border-[#D4AF37] bg-[#F7EFEA] p-1 shadow-lg sm:h-36 sm:w-36">
          <img
            src={ANGELICA_PHOTO}
            alt="Angélica do Carmo"
            referrerPolicy="no-referrer"
            className="h-full w-full rounded-full object-cover object-center"
          />
        </div>

        <p className="mb-2 font-jakarta text-[10px] font-bold uppercase tracking-[0.24em] text-[#B18B2D]">
          Seja bem-vinda ao Espaço
        </p>
        <h2 id="angelica-welcome-title" className="font-syne text-2xl font-bold text-[#49382E] sm:text-3xl">
          Angélica do Carmo
        </h2>
        <p className="mt-2 font-jakarta text-xs font-semibold uppercase tracking-[0.16em] text-[#A58B70]">
          Manicure • Pedicure • Nail Designer
        </p>

        <div className="mx-auto mt-6 max-w-sm space-y-3 text-left font-jakarta text-sm leading-relaxed text-[#786C63]">
          <p>
            Sou Angélica do Carmo, manicure e pedicure há mais de 12 anos e Nail Designer desde 2017, especialista em alongamentos de unhas na fibra com naturalidade.
          </p>
          <p>
            Meu propósito é unir beleza, delicadeza e qualidade, proporcionando momentos especiais de cuidado, autoestima e bem-estar. Cada atendimento é pensado com carinho para valorizar sua beleza e tornar sua experiência única.
          </p>
        </div>

        <p className="mt-5 font-syne text-sm font-semibold text-[#A88732]">
          Angélica do Carmo. Felicidade é fazer as unhas. ✨
        </p>

        <div className="mt-7 space-y-3">
          <button
            type="button"
            onClick={onBookNow}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-[#D4AF37] bg-[#D4AF37] px-6 py-3 font-jakarta text-sm font-bold text-[#3C2F00] shadow-md transition-all hover:bg-[#E5C158] active:scale-[0.98]"
          >
            <span className="material-symbols-outlined text-[19px]">calendar_month</span>
            Agendar horário
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 font-jakarta text-xs font-medium text-[#9A8878] transition-colors hover:text-[#49382E]"
          >
            Continuar conhecendo o Espaço
          </button>
        </div>
      </section>
    </div>
  );
};
