import React, { useState } from 'react';
import { Service, ProfessionalProfile } from '../types';
import { getServiceDisplayTitle, isServiceInCategory } from '../services/catalogService';
import {
  doesProfessionalPerformService,
  getProfessionalsForService,
  getProfessionalShortName
} from '../services/professionalService';

export { getServiceDisplayTitle, isServiceInCategory };

interface ServiceCatalogProps {
  services?: Service[];
  onSelectService: (service: Service, preferredProfessionalId?: string) => void;
  selectedServiceId?: string;
  showSelectionPrompt?: boolean;
  catalogError?: string | null;
  catalogLoaded?: boolean;
  professionals?: ProfessionalProfile[];
  selectedProfessionalFilter?: string;
  onSelectProfessionalFilter?: (profId: string) => void;
}

export const ServiceCatalog: React.FC<ServiceCatalogProps> = ({
  services = [],
  onSelectService,
  selectedServiceId,
  showSelectionPrompt = false,
  catalogError = null,
  catalogLoaded = true,
  professionals = [],
  selectedProfessionalFilter,
  onSelectProfessionalFilter
}) => {
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [localProfFilter, setLocalProfFilter] = useState<string>('all');
  const [selectedPriceMenu, setSelectedPriceMenu] = useState<'fibra' | 'banho-gel'>('fibra');
  const [previewPhoto, setPreviewPhoto] = useState<{ title: string; url: string } | null>(null);

  const activeProfessionals = professionals.filter(p => p.active !== false);
  const showProfessionalFilter = activeProfessionals.length >= 2;
  const effectiveProfFilter = selectedProfessionalFilter ?? localProfFilter;
  const handleSelectProfFilter = (profId: string) => {
    setLocalProfFilter(profId);
    onSelectProfessionalFilter?.(profId);
  };
  const selectedProfObj = effectiveProfFilter !== 'all'
    ? activeProfessionals.find(p => p.id === effectiveProfFilter) || null
    : null;

  // Only display active services on public catalog
  const activeServices = services.filter(s =>
    s.active !== false && !/nail\s*art|nailart/i.test(String(s.title || ''))
  );

  const servicesByProfessional = selectedProfObj
    ? activeServices.filter(s => doesProfessionalPerformService(selectedProfObj, s.id))
    : activeServices;

  const filteredServices = activeCategory === 'all'
    ? servicesByProfessional
    : servicesByProfessional.filter(s => isServiceInCategory(s, activeCategory));

  return (
    <section className="relative w-full px-4 sm:px-8 lg:px-12 py-12 sm:py-16 bg-[#FBF7F2]" id="catalogo-vitrine">
      <div className="max-w-6xl mx-auto">
        {/* Header & Filter */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8 sm:mb-12">
          <div>
            <div className="flex items-center gap-1.5 text-[#D4AF37] mb-1">
              <span className="font-jakarta text-[11px] uppercase tracking-widest font-bold">
                Menu de Experiências &amp; Fotografia Real
              </span>
            </div>
            <h2 className="font-syne text-2xl sm:text-3xl md:text-4xl text-[#49382E] font-bold">
              Vitrine de Procedimentos
            </h2>
            <p className="font-jakarta text-xs sm:text-sm text-[#786C63] max-w-xl mt-2 leading-relaxed">
              Fotos reais dos procedimentos executados no Espaço. Selecione o serviço ideal para a saúde e beleza das suas mãos. Todas as sessões incluem cutilagem combinada e acabamento autoral de alta precisão.
            </p>
          </div>

          {/* Dynamic Filter Chips - Smooth horizontal scroll on mobile, wrap on tablet/desktop */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 bg-[#FFFFFF] p-2 rounded-2xl border border-[#E8D9B5] w-full lg:w-auto lg:max-w-[560px] self-stretch shadow-xs">
            {[
              { id: 'all', label: `Todos (${activeServices.length})` },
              { id: 'gel', label: 'Procedimentos em gel' },
              { id: 'manicure', label: 'Manicure' },
              { id: 'pedicure', label: 'Pedicure' },
              { id: 'alongamento', label: 'Alongamento' },
              { id: 'depilacao', label: 'Depilação' },
              { id: 'spa', label: 'Spa & Cuidados' }
            ].map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`flex-1 min-w-[112px] px-3 py-2.5 rounded-full font-jakarta text-[11px] sm:text-[12px] font-semibold transition-all cursor-pointer whitespace-normal text-center leading-tight min-h-[44px] flex items-center justify-center active:scale-95 ${
                  activeCategory === cat.id
                    ? 'bg-[#D4AF37] text-[#3C2F00] shadow-xs font-bold'
                    : 'text-[#786C63] hover:text-[#49382E]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>


        {/* Professional Filter Bar (shown when 2+ professionals are active) */}
        {showProfessionalFilter && (
          <div className="mb-6 p-3 sm:p-4 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[#D4AF37] text-[20px]">groups</span>
              <div>
                <span className="block font-jakarta text-[11px] font-bold uppercase tracking-wider text-[#49382E]">
                  Escolha a Profissional
                </span>
                <span className="block font-jakarta text-[11px] text-[#786C63]">
                  Filtre os procedimentos por especialista ou veja todos os atendimentos do Espaço.
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSelectProfFilter('all')}
                className={`px-3.5 py-2 rounded-full font-jakarta text-xs font-semibold transition-all cursor-pointer min-h-[38px] ${
                  effectiveProfFilter === 'all'
                    ? 'bg-[#49382E] text-[#FBF7F2] shadow-xs font-bold'
                    : 'bg-[#F7EFEA] text-[#49382E] hover:bg-[#EFE2D8] border border-[#E8D9B5]'
                }`}
              >
                Todas ({activeServices.length})
              </button>
              {activeProfessionals.map(prof => {
                const count = activeServices.filter(s => doesProfessionalPerformService(prof, s.id)).length;
                const isSelectedProf = effectiveProfFilter === prof.id;
                return (
                  <button
                    key={prof.id}
                    type="button"
                    onClick={() => handleSelectProfFilter(prof.id)}
                    className={`px-3.5 py-2 rounded-full font-jakarta text-xs font-semibold transition-all cursor-pointer min-h-[38px] flex items-center gap-2 ${
                      isSelectedProf
                        ? 'bg-[#D4AF37] text-[#3C2F00] shadow-xs font-bold ring-2 ring-[#D4AF37]/30'
                        : 'bg-[#FFFFFF] text-[#49382E] hover:border-[#D4AF37] border border-[#E8D9B5]'
                    }`}
                  >
                    {prof.photoUrl ? (
                      <img
                        src={prof.photoUrl}
                        alt={prof.name}
                        referrerPolicy="no-referrer"
                        className="w-5 h-5 rounded-full object-cover shrink-0 border border-white/80"
                      />
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                      />
                    )}
                    <span>{getProfessionalShortName(prof)}</span>
                    <span className="text-[10px] opacity-80">({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Selection Prompt Banner when user clicks "Agendar" before picking a procedure */}
        {showSelectionPrompt && !selectedServiceId && filteredServices.length > 0 && (
          <div
            role="status"
            className="mb-6 p-4 rounded-2xl bg-[#FBF2D5] border border-[#D4AF37] text-[#3C2F00] font-jakarta text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-xs"
          >
            <span className="material-symbols-outlined text-[20px] text-[#B89223]">touch_app</span>
            <span>Escolha abaixo o procedimento desejado e clique em &ldquo;Selecionar &amp; Agendar&rdquo;.</span>
          </div>
        )}

        {/* Empty State */}
        {filteredServices.length === 0 && (
          <div className="p-8 sm:p-12 rounded-2xl bg-[#FFFFFF] border border-[#E8D9B5] text-center max-w-lg mx-auto shadow-sm">
            <span className="material-symbols-outlined text-[#D4AF37] text-[40px] mb-2 block">
              palette
            </span>
            <h3 className="font-syne text-lg text-[#49382E] font-bold mb-1">
              {catalogError
                ? 'Não foi possível carregar os serviços'
                : !catalogLoaded
                  ? 'A carregar os serviços oficiais…'
                  : activeCategory !== 'all'
                    ? 'Nenhum procedimento ativo nesta categoria'
                    : 'Nenhum serviço disponível neste momento'}
            </h3>
            <p className="font-jakarta text-xs text-[#786C63] leading-relaxed mb-4">
              {catalogError
                ? 'O catálogo oficial não respondeu corretamente. Os serviços e preços não serão substituídos por dados de demonstração. Tente atualizar a página mais tarde.'
                : !catalogLoaded
                  ? 'Estamos a consultar o catálogo oficial do Espaço.'
                  : 'Não há procedimentos ativos para apresentar nesta categoria.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                handleSelectProfFilter('all');
              }}
              className="px-4 py-2 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-jakarta text-xs font-bold transition-all cursor-pointer"
            >
              Ver Todos os Procedimentos Disponíveis
            </button>
          </div>
        )}

        {/* Service Cards Grid */}
        {filteredServices.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredServices.map(service => {
              const isSelected = Boolean(selectedServiceId && selectedServiceId === service.id);
              const displayTitle = getServiceDisplayTitle(service);
              const eligibleProfs = showProfessionalFilter
                ? getProfessionalsForService(activeProfessionals, service.id)
                : [];

              return (
                <div
                  key={service.id}
                  className={`group relative rounded-2xl bg-[#FFFFFF] transition-all duration-300 flex flex-col justify-between overflow-hidden shadow-md hover:shadow-xl border ${
                    isSelected
                      ? 'border-[#D4AF37] ring-2 ring-[#D4AF37]/40 bg-[#FDFBF8]'
                      : 'border-[#E8D9B5] hover:border-[#D4AF37]/50'
                  }`}
                >
                  {/* Image & Badges */}
                  <div
                    className="relative h-52 sm:h-56 w-full overflow-hidden bg-[#F7EFEA] cursor-pointer"
                    onClick={() => { if (service.imageUrl) setPreviewPhoto({ title: displayTitle, url: service.imageUrl }); }}
                    title="Clique para ampliar a foto do serviço"
                  >
                    {service.imageUrl ? (
                      <img
                        src={service.imageUrl}
                        alt={displayTitle}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#A89A8C]">
                        <span className="material-symbols-outlined text-4xl">image</span>
                        <span className="text-xs">Foto ainda não cadastrada</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent" />

                    {/* Zoom indicator */}
                    <div className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/80 backdrop-blur-md flex items-center justify-center text-[#49382E] group-hover:text-[#D4AF37] opacity-0 group-hover:opacity-100 transition-opacity shadow-xs">
                      <span className="material-symbols-outlined text-[18px]">zoom_in</span>
                    </div>

                    {service.badge && (
                      <span
                        className={`absolute top-3 left-3 px-3 py-1 rounded-full font-jakarta text-[11px] font-bold shadow-xs ${
                          service.badgeType === 'primary'
                            ? 'bg-[#D4AF37] text-[#3C2F00]'
                            : service.badgeType === 'secondary'
                            ? 'bg-[#E8D3C7] text-[#49382E]'
                            : 'bg-[#FFFFFF] text-[#49382E] border border-[#E8D9B5]'
                        }`}
                      >
                        {service.badge}
                      </span>
                    )}
                  </div>

                  {/* Body Content */}
                  <div className="p-5 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-3 mb-2">
                        <h3 className="font-syne text-lg sm:text-xl text-[#49382E] font-bold group-hover:text-[#D4AF37] transition-colors leading-snug">
                          {displayTitle}
                        </h3>
                      </div>

                      <p className="font-jakarta text-xs sm:text-[13px] text-[#786C63] leading-relaxed mb-4">
                        {service.description}
                      </p>

                      {/* Eligible Professionals Pills */}
                      {showProfessionalFilter && eligibleProfs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mb-3">
                          <span className="text-[10px] font-jakarta font-semibold uppercase tracking-wider text-[#786C63]">
                            Com:
                          </span>
                          {eligibleProfs.map(prof => (
                            <span
                              key={prof.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FDFBF9] border border-[#E8D9B5] text-[#49382E] font-jakarta text-[10px] font-semibold"
                            >
                              {prof.photoUrl ? (
                                <img
                                  src={prof.photoUrl}
                                  alt={prof.name}
                                  referrerPolicy="no-referrer"
                                  className="w-3.5 h-3.5 rounded-full object-cover shrink-0"
                                />
                              ) : (
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: prof.avatarColor || '#D4AF37' }}
                                />
                              )}
                              {getProfessionalShortName(prof)}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Specs Tags */}
                      {service.specs && service.specs.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mb-4">
                          {service.specs.map((spec, idx) => (
                            <span
                              key={idx}
                              className="px-2.5 py-1 rounded-lg bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-jakarta text-[10px] sm:text-[11px] flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-[12px] text-[#D4AF37]">
                                check
                              </span>
                              {spec}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Price, Note & Select Button */}
                    <div className="pt-4 border-t border-[#E8D9B5] flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-[10px] font-jakarta uppercase tracking-wider text-[#786C63] block font-semibold">
                            Investimento
                          </span>
                          <span className="font-syne text-xl text-[#49382E] font-bold">
                            {service.priceFormatted}
                          </span>
                        </div>

                        <div className="text-right">
                          <span className="text-[10px] font-jakarta uppercase tracking-wider text-[#786C63] block font-semibold">
                            Duração
                          </span>
                          <span className="font-jakarta text-xs text-[#49382E] font-medium flex items-center justify-end gap-1">
                            <span className="material-symbols-outlined text-[14px] text-[#D4AF37]">
                              schedule
                            </span>
                            {service.duration}
                          </span>
                        </div>
                      </div>

                      {service.note && (
                        <div className="text-[11px] font-jakarta text-[#786C63] italic">
                          * {service.note}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          onSelectService(
                            { ...service, title: displayTitle },
                            effectiveProfFilter !== 'all' ? effectiveProfFilter : undefined
                          )
                        }
                        className={`w-full py-3 rounded-full font-jakarta text-xs sm:text-[13px] font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs min-h-[46px] active:scale-[0.98] ${
                          isSelected
                            ? 'bg-[#D4AF37] text-[#3C2F00] shadow-md ring-2 ring-[#D4AF37]/50'
                            : 'bg-[#F7EFEA] hover:bg-[#D4AF37] text-[#49382E] hover:text-[#3C2F00] border border-[#E8D9B5]'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          {isSelected ? 'check_circle' : 'calendar_add_on'}
                        </span>
                        <span>{isSelected ? 'Procedimento Selecionado' : 'Selecionar & Agendar'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Expanded Photo Lightbox Modal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-[#49382E]/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="relative max-w-3xl w-full rounded-2xl overflow-hidden bg-[#FFFFFF] border border-[#E8D9B5] shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative aspect-video w-full bg-[#2A231F] flex items-center justify-center">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="w-full h-full object-contain"
              />
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="absolute top-4 right-4 w-9 h-9 rounded-full bg-black/60 hover:bg-black text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <div className="p-4 flex items-center justify-between bg-[#F7EFEA] border-t border-[#E8D9B5]">
              <div>
                <span className="font-jakarta text-[10px] uppercase text-[#D4AF37] tracking-widest font-bold">
                  Foto em Alta Definição do Procedimento
                </span>
                <h4 className="font-syne text-base text-[#49382E] font-bold">{previewPhoto.title}</h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="px-4 py-2 rounded-full bg-[#FFFFFF] text-[#49382E] hover:text-[#D4AF37] border border-[#E8D9B5] font-jakarta text-xs font-semibold cursor-pointer shadow-xs"
              >
                Fechar Foto
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
