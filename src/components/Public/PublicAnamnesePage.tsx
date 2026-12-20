import React, { useRef, useState } from 'react';
import {
  AnamneseType,
  DepilacaoAnamneseForm,
  GelAnamneseForm
} from '../../types';
import {
  createEmptyDepilacaoAnamnese,
  createEmptyGelAnamnese,
  DEPILACAO_AREAS_OPTIONS,
  GEL_CONDICAO_LAMINA_OPTIONS,
  GEL_PROCEDIMENTOS_OPTIONS,
  getAnamneseTitle,
  openPrintableAnamneseWindow
} from '../../services/anamneseService';
import { submitPublicAnamnese } from '../../services/emailNotificationService';
import { FULL_NAME_REQUIRED_ERROR, hasFullNameWithSurname } from '../../services/notificationTemplates';
import { SignaturePad, SignaturePadHandle } from '../Shared/SignaturePad';

interface PublicAnamnesePageProps {
  initialType: AnamneseType;
  initialName?: string;
  initialPhone?: string;
  onGoToHome: () => void;
}

const PublicYesNoRow: React.FC<{
  label: string;
  value: 'sim' | 'nao';
  onChange: (val: 'sim' | 'nao') => void;
}> = ({ label, value, onChange }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 border-b border-[#E8D9B5]/60">
    <span className="text-xs sm:text-sm font-medium text-[#49382E]">{label}</span>
    <div className="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={() => onChange('nao')}
        className={`px-4 py-1.5 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
          value === 'nao'
            ? 'bg-emerald-600 text-white border-emerald-600'
            : 'bg-white text-[#786C63] border-[#E8D9B5]'
        }`}
      >
        Não
      </button>
      <button
        type="button"
        onClick={() => onChange('sim')}
        className={`px-4 py-1.5 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
          value === 'sim'
            ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]'
            : 'bg-white text-[#786C63] border-[#E8D9B5]'
        }`}
      >
        Sim
      </button>
    </div>
  </div>
);

export const PublicAnamnesePage: React.FC<PublicAnamnesePageProps> = ({
  initialType,
  initialName = '',
  initialPhone = '',
  onGoToHome
}) => {
  const [type, setType] = useState<AnamneseType>(initialType);
  const [gelForm, setGelForm] = useState<GelAnamneseForm>(() =>
    createEmptyGelAnamnese({ name: initialName, phone: initialPhone })
  );
  const [depForm, setDepForm] = useState<DepilacaoAnamneseForm>(() =>
    createEmptyDepilacaoAnamnese({ name: initialName, phone: initialPhone })
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const signaturePadRef = useRef<SignaturePadHandle | null>(null);

  const activeForm = type === 'gel' ? gelForm : depForm;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!hasFullNameWithSurname(activeForm.clientFullName)) {
      setError(FULL_NAME_REQUIRED_ERROR);
      return;
    }
    if (activeForm.clientPhone.replace(/\D/g, '').length < 8) {
      setError('Informe seu telefone WhatsApp com DDD (mínimo 8 dígitos).');
      return;
    }
    if (!activeForm.termoAceito) {
      setError('Por favor, leia e concorde com o termo de veracidade e consentimento.');
      return;
    }
    const liveSignature = signaturePadRef.current?.getSignatureDataUrl() ?? activeForm.assinaturaDataUrl;
    if (!liveSignature) {
      setError('Por favor, assine no campo de assinatura digital antes de enviar.');
      return;
    }

    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const payloadForm = {
        ...activeForm,
        assinaturaDataUrl: liveSignature,
        filledBy: 'client' as const,
        updatedAt: nowIso,
        assinadoEm: activeForm.assinadoEm || nowIso
      };
      const res = await submitPublicAnamnese({
        anamneseType: type,
        clientName: activeForm.clientFullName.trim(),
        clientPhone: activeForm.clientPhone.trim(),
        form: payloadForm as unknown as Record<string, unknown>
      });
      if (!res.success || !res.saved) {
        setError(res.error || 'Não foi possível enviar sua ficha agora. Tente novamente.');
        return;
      }
      setSubmitted(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#49382E] py-6 sm:py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="rounded-3xl bg-white border border-[#E8D9B5] p-6 shadow-xs text-center space-y-2">
          <span className="inline-block font-jakarta text-[11px] uppercase tracking-widest font-bold text-[#D4AF37]">
            Espaço Angélica do Carmo • São Sebastião / SP
          </span>
          <h1 className="font-syne text-2xl sm:text-3xl font-bold text-[#49382E]">
            {getAnamneseTitle(type)}
          </h1>
          <p className="font-jakarta text-xs sm:text-sm text-[#786C63]">
            Preencha com atenção antes do seu atendimento. Suas respostas são confidenciais e ficam salvas com segurança no seu prontuário.
          </p>

          {!submitted && (
            <div className="pt-2 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setType('gel')}
                className={`px-4 py-2 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
                  type === 'gel'
                    ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]'
                    : 'bg-[#FDFBF9] text-[#786C63] border-[#E8D9B5]'
                }`}
              >
                Área em Gel (Alongamento / Banho)
              </button>
              <button
                type="button"
                onClick={() => setType('depilacao')}
                className={`px-4 py-2 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
                  type === 'depilacao'
                    ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]'
                    : 'bg-[#FDFBF9] text-[#786C63] border-[#E8D9B5]'
                }`}
              >
                Depilação
              </button>
            </div>
          )}
        </div>

        {submitted ? (
          <div className="rounded-3xl bg-white border border-[#D4AF37] p-8 text-center space-y-4 shadow-md">
            <div className="w-16 h-16 mx-auto rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
              <span className="material-symbols-outlined text-[36px]">check_circle</span>
            </div>
            <h2 className="font-syne text-2xl font-bold text-[#49382E]">
              Ficha enviada e assinada com sucesso!
            </h2>
            <p className="font-jakarta text-sm text-[#786C63] max-w-md mx-auto">
              Obrigada, <strong>{activeForm.clientFullName}</strong>! Sua {getAnamneseTitle(type)} já está salva no seu cadastro do Espaço Angélica do Carmo.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => openPrintableAnamneseWindow({ type, form: activeForm })}
                className="px-5 py-2.5 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] border border-[#E8D9B5] text-xs font-bold text-[#49382E] cursor-pointer inline-flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px] text-[#9A7410]">print</span>
                <span>Baixar / Imprimir Cópia PDF</span>
              </button>
              <button
                type="button"
                onClick={onGoToHome}
                className="px-5 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-xs font-bold text-[#3C2F00] cursor-pointer"
              >
                Ir para o site do Espaço
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5 font-jakarta">
            {error && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
                <span className="material-symbols-outlined text-red-600 text-[18px]">error</span>
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-3xl bg-white border border-[#E8D9B5] p-5 sm:p-6 space-y-4">
              <h2 className="font-syne text-base font-bold text-[#49382E]">1. Seus Dados</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <label className="block font-bold">
                  Nome e sobrenome *
                  <input
                    type="text"
                    required
                    value={activeForm.clientFullName}
                    onChange={e =>
                      type === 'gel'
                        ? setGelForm(p => ({ ...p, clientFullName: e.target.value }))
                        : setDepForm(p => ({ ...p, clientFullName: e.target.value }))
                    }
                    placeholder="Ex.: Maria Silva"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                  />
                </label>
                <label className="block font-bold">
                  WhatsApp com DDD *
                  <input
                    type="tel"
                    required
                    value={activeForm.clientPhone}
                    onChange={e =>
                      type === 'gel'
                        ? setGelForm(p => ({ ...p, clientPhone: e.target.value }))
                        : setDepForm(p => ({ ...p, clientPhone: e.target.value }))
                    }
                    placeholder="(12) 99999-9999"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                  />
                </label>
                <label className="block font-bold">
                  Data de nascimento
                  <input
                    type="date"
                    value={activeForm.clientBirthDate || ''}
                    onChange={e =>
                      type === 'gel'
                        ? setGelForm(p => ({ ...p, clientBirthDate: e.target.value }))
                        : setDepForm(p => ({ ...p, clientBirthDate: e.target.value }))
                    }
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                  />
                </label>
                <label className="block font-bold">
                  CPF (opcional)
                  <input
                    type="text"
                    value={activeForm.clientCpf || ''}
                    onChange={e =>
                      type === 'gel'
                        ? setGelForm(p => ({ ...p, clientCpf: e.target.value }))
                        : setDepForm(p => ({ ...p, clientCpf: e.target.value }))
                    }
                    placeholder="000.000.000-00"
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                  />
                </label>
              </div>
            </div>

            {type === 'gel' ? (
              <div className="rounded-3xl bg-white border border-[#E8D9B5] p-5 sm:p-6 space-y-4">
                <h2 className="font-syne text-base font-bold text-[#49382E]">2. Avaliação — Área em Gel</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="block font-bold">
                    Procedimento que deseja realizar
                    <select
                      value={gelForm.procedimentoInteresse}
                      onChange={e => setGelForm(p => ({ ...p, procedimentoInteresse: e.target.value }))}
                      className="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-semibold"
                    >
                      {GEL_PROCEDIMENTOS_OPTIONS.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block font-bold">
                    Como estão suas unhas hoje?
                    <select
                      value={gelForm.condicaoLamina}
                      onChange={e => setGelForm(p => ({ ...p, condicaoLamina: e.target.value }))}
                      className="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-semibold"
                    >
                      {GEL_CONDICAO_LAMINA_OPTIONS.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <PublicYesNoRow label="Está gestante ou lactante?" value={gelForm.gestanteOuLactante} onChange={v => setGelForm(p => ({ ...p, gestanteOuLactante: v }))} />
                  <PublicYesNoRow label="Possui diabetes ou dificuldade de cicatrização?" value={gelForm.diabetes} onChange={v => setGelForm(p => ({ ...p, diabetes: v }))} />
                  <PublicYesNoRow label="Tem hábito de roer unhas?" value={gelForm.roerUnhasOnicofagia} onChange={v => setGelForm(p => ({ ...p, roerUnhasOnicofagia: v }))} />
                  <PublicYesNoRow label="Possui alergia a géis, esmaltes, acrílico ou químicos?" value={gelForm.alergiaProdutosQuimicos} onChange={v => setGelForm(p => ({ ...p, alergiaProdutosQuimicos: v }))} />
                  {gelForm.alergiaProdutosQuimicos === 'sim' && (
                    <input
                      type="text"
                      value={gelForm.alergiaDetalhes}
                      onChange={e => setGelForm(p => ({ ...p, alergiaDetalhes: e.target.value }))}
                      placeholder="Conte quais produtos provocam alergia"
                      className="my-2 w-full px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                    />
                  )}
                  <PublicYesNoRow label="Possui micose, fungo ou infecção nas unhas atualmente?" value={gelForm.micoseOuFungoAtual} onChange={v => setGelForm(p => ({ ...p, micoseOuFungoAtual: v }))} />
                  <PublicYesNoRow label="Tem descolamento (onicólise) ou machucados nas unhas?" value={gelForm.onicoliseOuDescolamento} onChange={v => setGelForm(p => ({ ...p, onicoliseOuDescolamento: v }))} />
                  <PublicYesNoRow label="Usa algum medicamento contínuo?" value={gelForm.usaMedicamentosContinuos} onChange={v => setGelForm(p => ({ ...p, usaMedicamentosContinuos: v }))} />
                  {gelForm.usaMedicamentosContinuos === 'sim' && (
                    <input
                      type="text"
                      value={gelForm.medicamentosDetalhes}
                      onChange={e => setGelForm(p => ({ ...p, medicamentosDetalhes: e.target.value }))}
                      placeholder="Informe qual medicamento"
                      className="my-2 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-xs"
                    />
                  )}
                  <PublicYesNoRow label="Sente sensibilidade na cabine de luz UV/LED?" value={gelForm.sensibilidadeCabineUvLed} onChange={v => setGelForm(p => ({ ...p, sensibilidadeCabineUvLed: v }))} />
                  <PublicYesNoRow label="Já fez alongamento ou banho em gel antes?" value={gelForm.jaFezAlongamentoAntes} onChange={v => setGelForm(p => ({ ...p, jaFezAlongamentoAntes: v }))} />
                </div>
              </div>
            ) : (
              <div className="rounded-3xl bg-white border border-[#E8D9B5] p-5 sm:p-6 space-y-4">
                <h2 className="font-syne text-base font-bold text-[#49382E]">2. Avaliação — Depilação</h2>
                <div className="space-y-2">
                  <span className="block text-xs font-bold text-[#49382E]">Selecione as regiões desejadas:</span>
                  <div className="flex flex-wrap gap-2">
                    {DEPILACAO_AREAS_OPTIONS.map(area => {
                      const checked = depForm.areasDesejadas.includes(area);
                      return (
                        <button
                          key={area}
                          type="button"
                          onClick={() =>
                            setDepForm(p => ({
                              ...p,
                              areasDesejadas: checked
                                ? p.areasDesejadas.filter(a => a !== area)
                                : [...p.areasDesejadas, area]
                            }))
                          }
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                            checked
                              ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] font-bold'
                              : 'bg-[#FDFBF9] text-[#49382E] border-[#E8D9B5]'
                          }`}
                        >
                          {checked ? '✓ ' : ''}{area}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <PublicYesNoRow label="Está gestante ou lactante?" value={depForm.gestanteOuLactante} onChange={v => setDepForm(p => ({ ...p, gestanteOuLactante: v }))} />
                  <PublicYesNoRow label="Possui diabetes ou dificuldade de cicatrização?" value={depForm.diabetes} onChange={v => setDepForm(p => ({ ...p, diabetes: v }))} />
                  <PublicYesNoRow label="Usa ácidos, retinoides ou Roacutan (isotretinoína)?" value={depForm.usaAcidosOuRetinoides} onChange={v => setDepForm(p => ({ ...p, usaAcidosOuRetinoides: v }))} />
                  {depForm.usaAcidosOuRetinoides === 'sim' && (
                    <input
                      type="text"
                      value={depForm.acidosDetalhes}
                      onChange={e => setDepForm(p => ({ ...p, acidosDetalhes: e.target.value }))}
                      placeholder="Informe quais ácidos ou medicamentos utiliza"
                      className="my-2 w-full px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                    />
                  )}
                  <PublicYesNoRow label="Tomou sol intenso ou se bronzeou nas últimas 48h?" value={depForm.exposicaoSolarRecente} onChange={v => setDepForm(p => ({ ...p, exposicaoSolarRecente: v }))} />
                  <PublicYesNoRow label="Tem alergia a ceras, óleos ou cosméticos?" value={depForm.alergiaCeraOuCosmeticos} onChange={v => setDepForm(p => ({ ...p, alergiaCeraOuCosmeticos: v }))} />
                  {depForm.alergiaCeraOuCosmeticos === 'sim' && (
                    <input
                      type="text"
                      value={depForm.alergiaDetalhes}
                      onChange={e => setDepForm(p => ({ ...p, alergiaDetalhes: e.target.value }))}
                      placeholder="Quais produtos provocam alergia?"
                      className="my-2 w-full px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                    />
                  )}
                  <PublicYesNoRow label="Possui varizes ou problemas circulatórios?" value={depForm.varizesOuProblemasCirculatorios} onChange={v => setDepForm(p => ({ ...p, varizesOuProblemasCirculatorios: v }))} />
                  <PublicYesNoRow label="Tem pele muito sensível ou foliculite?" value={depForm.peleSensivelOuFoliculite} onChange={v => setDepForm(p => ({ ...p, peleSensivelOuFoliculite: v }))} />
                  <PublicYesNoRow label="Possui feridas, queimaduras ou dermatite no local?" value={depForm.feridasLesoesOuDermatite} onChange={v => setDepForm(p => ({ ...p, feridasLesoesOuDermatite: v }))} />
                  <PublicYesNoRow label="Já fez depilação com cera anteriormente?" value={depForm.jaFezDepilacaoCeraAntes} onChange={v => setDepForm(p => ({ ...p, jaFezDepilacaoCeraAntes: v }))} />
                </div>
              </div>
            )}

            <div className="rounded-3xl bg-white border border-[#E8D9B5] p-5 sm:p-6 space-y-4">
              <h2 className="font-syne text-base font-bold text-[#49382E]">3. Observações e Assinatura</h2>
              <label className="block text-xs font-bold">
                Algo mais que gostaria de informar? (opcional)
                <textarea
                  rows={2}
                  value={activeForm.observacoes}
                  onChange={e =>
                    type === 'gel'
                      ? setGelForm(p => ({ ...p, observacoes: e.target.value }))
                      : setDepForm(p => ({ ...p, observacoes: e.target.value }))
                  }
                  className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>

              <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FBF7F2] border border-[#E8D9B5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeForm.termoAceito}
                  onChange={e =>
                    type === 'gel'
                      ? setGelForm(p => ({ ...p, termoAceito: e.target.checked }))
                      : setDepForm(p => ({ ...p, termoAceito: e.target.checked }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[#D4AF37]"
                />
                <span className="text-xs text-[#49382E] leading-relaxed">
                  <strong>Declaração de Veracidade e Consentimento:</strong> Declaro que as informações preenchidas são verdadeiras e autorizo a realização do procedimento no Espaço Angélica do Carmo.
                </span>
              </label>

              <SignaturePad
                ref={signaturePadRef}
                value={activeForm.assinaturaDataUrl}
                onChange={sig =>
                  type === 'gel'
                    ? setGelForm(p => ({ ...p, assinaturaDataUrl: sig, assinadoEm: sig ? new Date().toISOString() : undefined }))
                    : setDepForm(p => ({ ...p, assinaturaDataUrl: sig, assinadoEm: sig ? new Date().toISOString() : undefined }))
                }
              />

              {error && (
                <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
                  <span className="material-symbols-outlined text-red-600 text-[18px]">error</span>
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold text-sm shadow-md cursor-pointer transition-all disabled:opacity-50"
              >
                {isSubmitting ? 'Enviando sua ficha...' : 'Confirmar e Enviar Ficha Assinada'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
