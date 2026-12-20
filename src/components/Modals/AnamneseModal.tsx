import React, { useEffect, useRef, useState } from 'react';
import {
  AnamneseType,
  ClientProfile,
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
import { FULL_NAME_REQUIRED_ERROR, hasFullNameWithSurname } from '../../services/notificationTemplates';
import { SignaturePad, SignaturePadHandle } from '../Shared/SignaturePad';

interface AnamneseModalProps {
  isOpen: boolean;
  type: AnamneseType;
  client: ClientProfile | null;
  onClose: () => void;
  onSave: (updatedClient: ClientProfile) => Promise<void> | void;
}

const YesNoToggle: React.FC<{
  label: string;
  value: 'sim' | 'nao';
  onChange: (val: 'sim' | 'nao') => void;
  alertIfYes?: boolean;
}> = ({ label, value, onChange, alertIfYes = false }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 border-b border-[#E8D9B5]/60">
    <span className="text-xs font-medium text-[#49382E]">{label}</span>
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => onChange('nao')}
        className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
          value === 'nao'
            ? 'bg-emerald-600 text-white border-emerald-600'
            : 'bg-white text-[#786C63] border-[#E8D9B5] hover:bg-[#F7EFEA]'
        }`}
      >
        Não
      </button>
      <button
        type="button"
        onClick={() => onChange('sim')}
        className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
          value === 'sim'
            ? alertIfYes
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37]'
            : 'bg-white text-[#786C63] border-[#E8D9B5] hover:bg-[#F7EFEA]'
        }`}
      >
        Sim
      </button>
    </div>
  </div>
);

export const AnamneseModal: React.FC<AnamneseModalProps> = ({
  isOpen,
  type,
  client,
  onClose,
  onSave
}) => {
  const [gelForm, setGelForm] = useState<GelAnamneseForm>(() => createEmptyGelAnamnese());
  const [depForm, setDepForm] = useState<DepilacaoAnamneseForm>(() => createEmptyDepilacaoAnamnese());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedSummary, setSavedSummary] = useState<{
    clientName: string;
    observacoes: string;
    assinaturaDataUrl?: string;
    savedForm: GelAnamneseForm | DepilacaoAnamneseForm;
    updatedClient: ClientProfile;
  } | null>(null);
  const initializedSessionKeyRef = useRef<string | null>(null);
  const signaturePadRef = useRef<SignaturePadHandle | null>(null);

  useEffect(() => {
    if (!isOpen || !client) {
      initializedSessionKeyRef.current = null;
      setSavedSummary(null);
      return;
    }
    const sessionKey = `${client.id}::${type}`;
    if (initializedSessionKeyRef.current === sessionKey) {
      // Never wipe in-progress form edits, notes, or client signature when the
      // 30-second background client sync creates a new `client` object reference.
      return;
    }
    initializedSessionKeyRef.current = sessionKey;
    setSavedSummary(null);
    if (type === 'gel') {
      setGelForm(
        client.anamnese?.gel
          ? { ...createEmptyGelAnamnese(client), ...client.anamnese.gel }
          : createEmptyGelAnamnese(client)
      );
    } else {
      setDepForm(
        client.anamnese?.depilacao
          ? { ...createEmptyDepilacaoAnamnese(client), ...client.anamnese.depilacao }
          : createEmptyDepilacaoAnamnese(client)
      );
    }
    setError(null);
    setIsSubmitting(false);
  }, [isOpen, type, client]);

  if (!isOpen || !client) return null;

  const activeForm = type === 'gel' ? gelForm : depForm;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasFullNameWithSurname(activeForm.clientFullName)) {
      setError(FULL_NAME_REQUIRED_ERROR);
      return;
    }
    if (!activeForm.termoAceito) {
      setError('Marque a caixa de ciência e veracidade do termo antes de salvar.');
      return;
    }

    const nowIso = new Date().toISOString();
    const resolvedName = client.name?.trim() || activeForm.clientFullName.trim();
    const resolvedPhone = client.phone?.trim() || activeForm.clientPhone.trim();
    const liveSignature = signaturePadRef.current?.getSignatureDataUrl() ?? activeForm.assinaturaDataUrl;
    const savedGelRecord: GelAnamneseForm = {
      ...gelForm,
      assinaturaDataUrl: liveSignature,
      updatedAt: nowIso,
      assinadoEm: liveSignature ? (gelForm.assinadoEm || nowIso) : undefined
    };
    const savedDepRecord: DepilacaoAnamneseForm = {
      ...depForm,
      assinaturaDataUrl: liveSignature,
      updatedAt: nowIso,
      assinadoEm: liveSignature ? (depForm.assinadoEm || nowIso) : undefined
    };
    const savedFormRecord = type === 'gel' ? savedGelRecord : savedDepRecord;
    const updatedClient: ClientProfile = {
      ...client,
      name: resolvedName,
      phone: resolvedPhone,
      anamnese: {
        ...(client.anamnese || {}),
        ...(type === 'gel'
          ? { gel: savedGelRecord }
          : { depilacao: savedDepRecord })
      }
    };

    setIsSubmitting(true);
    setError(null);
    try {
      await onSave(updatedClient);
      if (type === 'gel') setGelForm(savedGelRecord);
      else setDepForm(savedDepRecord);
      setSavedSummary({
        clientName: resolvedName,
        observacoes: savedFormRecord.observacoes || '',
        assinaturaDataUrl: liveSignature,
        savedForm: savedFormRecord,
        updatedClient
      });
    } catch (err: any) {
      setError(err?.message || 'Não foi possível salvar a ficha de anamnese.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#49382E]/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-[#FAF8F5] border border-[#E8D9B5] rounded-3xl max-w-2xl w-full p-5 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5 text-[#49382E]">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E8D9B5]">
          <div>
            <span className="font-jakarta text-[10px] uppercase tracking-widest font-bold text-[#D4AF37]">
              Avaliação Clínica • Espaço Angélica do Carmo
            </span>
            <h3 className="font-syne text-lg sm:text-xl font-bold text-[#49382E] mt-0.5">
              {getAnamneseTitle(type)}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openPrintableAnamneseWindow({ type, form: activeForm, client })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white border border-[#E8D9B5] text-xs font-bold text-[#49382E] hover:border-[#D4AF37] cursor-pointer"
              title="Imprimir ou salvar em PDF"
            >
              <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">print</span>
              <span className="hidden sm:inline">Imprimir / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-white border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs font-semibold">
            {error}
          </div>
        )}

        {savedSummary ? (
          <div className="p-5 sm:p-6 rounded-2xl bg-white border-2 border-emerald-300 space-y-4 font-jakarta text-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[24px]">check_circle</span>
              </div>
              <div>
                <h4 className="font-syne text-base font-bold text-emerald-950">
                  Ficha salva na nuvem com sucesso!
                </h4>
                <p className="text-[#49382E] mt-1 leading-relaxed">
                  A ficha de <strong>{type === 'gel' ? 'Área em Gel' : 'Depilação'}</strong> de{' '}
                  <strong>{savedSummary.clientName}</strong> foi gravada permanentemente em:
                </p>
                <ul className="mt-1.5 space-y-1 text-[11px] text-[#6B5B4E] list-disc list-inside">
                  <li><strong>No painel:</strong> Gestão de Clientes → <strong>{savedSummary.clientName}</strong> → Fichas de Anamnese → <em>Ver / Editar</em></li>
                  <li><strong>Na planilha oficial:</strong> abas <em>Perfis de Clientes</em> e <em>Fichas de Anamnese</em></li>
                </ul>
              </div>
            </div>

            {savedSummary.observacoes && (
              <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]">
                <span className="block text-[10px] uppercase tracking-wider font-bold text-[#9A7410] mb-1">
                  Observações Adicionais Salvas
                </span>
                <p className="text-xs text-[#49382E] whitespace-pre-wrap">{savedSummary.observacoes}</p>
              </div>
            )}

            {savedSummary.assinaturaDataUrl && (
              <div className="p-3 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5]">
                <span className="block text-[10px] uppercase tracking-wider font-bold text-[#9A7410] mb-1.5">
                  Assinatura Digital Salva ✓
                </span>
                <img
                  src={savedSummary.assinaturaDataUrl}
                  alt="Assinatura salva da cliente"
                  className="max-h-24 w-auto rounded-lg border border-[#E8D9B5] bg-white p-1"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#E8D9B5]">
              <button
                type="button"
                onClick={() => openPrintableAnamneseWindow({ type, form: savedSummary.savedForm, client: savedSummary.updatedClient })}
                className="px-4 py-2 rounded-full bg-white hover:bg-[#F7EFEA] border border-[#E8D9B5] text-[#49382E] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">print</span>
                <span>Imprimir / Salvar PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavedSummary(null);
                  onClose();
                }}
                className="px-6 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold shadow-sm cursor-pointer"
              >
                Concluir e voltar à cliente
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSave} className="space-y-4 font-jakarta text-xs">
          {/* Dados Básicos */}
          <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block font-bold">
              Nome Completo *
              <input
                type="text"
                required
                value={activeForm.clientFullName}
                onChange={e =>
                  type === 'gel'
                    ? setGelForm(prev => ({ ...prev, clientFullName: e.target.value }))
                    : setDepForm(prev => ({ ...prev, clientFullName: e.target.value }))
                }
                className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
              />
            </label>
            <label className="block font-bold">
              WhatsApp / Telefone *
              <input
                type="text"
                required
                value={activeForm.clientPhone}
                onChange={e =>
                  type === 'gel'
                    ? setGelForm(prev => ({ ...prev, clientPhone: e.target.value }))
                    : setDepForm(prev => ({ ...prev, clientPhone: e.target.value }))
                }
                className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
              />
            </label>
            <label className="block font-bold">
              Data de Nascimento
              <input
                type="date"
                value={activeForm.clientBirthDate || ''}
                onChange={e =>
                  type === 'gel'
                    ? setGelForm(prev => ({ ...prev, clientBirthDate: e.target.value }))
                    : setDepForm(prev => ({ ...prev, clientBirthDate: e.target.value }))
                }
                className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
              />
            </label>
            <label className="block font-bold">
              CPF (opcional)
              <input
                type="text"
                value={activeForm.clientCpf || ''}
                onChange={e =>
                  type === 'gel'
                    ? setGelForm(prev => ({ ...prev, clientCpf: e.target.value }))
                    : setDepForm(prev => ({ ...prev, clientCpf: e.target.value }))
                }
                placeholder="000.000.000-00"
                className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
              />
            </label>
          </div>

          {type === 'gel' ? (
            <>
              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block font-bold">
                  Procedimento na Área em Gel
                  <select
                    value={gelForm.procedimentoInteresse}
                    onChange={e => setGelForm(prev => ({ ...prev, procedimentoInteresse: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-semibold"
                  >
                    {GEL_PROCEDIMENTOS_OPTIONS.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </label>
                <label className="block font-bold">
                  Condição Atual da Lâmina
                  <select
                    value={gelForm.condicaoLamina}
                    onChange={e => setGelForm(prev => ({ ...prev, condicaoLamina: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-semibold"
                  >
                    {GEL_CONDICAO_LAMINA_OPTIONS.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5]">
                <h4 className="font-syne text-xs font-bold uppercase tracking-wider text-[#9A7410] mb-2">
                  Questionário Clínico — Área em Gel
                </h4>
                <YesNoToggle label="Está gestante ou lactante?" value={gelForm.gestanteOuLactante} onChange={v => setGelForm(p => ({ ...p, gestanteOuLactante: v }))} alertIfYes />
                <YesNoToggle label="Possui diabetes ou alteração de cicatrização?" value={gelForm.diabetes} onChange={v => setGelForm(p => ({ ...p, diabetes: v }))} alertIfYes />
                <YesNoToggle label="Tem hábito de roer unhas (onicofagia)?" value={gelForm.roerUnhasOnicofagia} onChange={v => setGelForm(p => ({ ...p, roerUnhasOnicofagia: v }))} />
                <YesNoToggle label="Possui alergia a géis, esmaltes, acrílico ou produtos químicos?" value={gelForm.alergiaProdutosQuimicos} onChange={v => setGelForm(p => ({ ...p, alergiaProdutosQuimicos: v }))} alertIfYes />
                {gelForm.alergiaProdutosQuimicos === 'sim' && (
                  <input
                    type="text"
                    value={gelForm.alergiaDetalhes}
                    onChange={e => setGelForm(p => ({ ...p, alergiaDetalhes: e.target.value }))}
                    placeholder="Quais substâncias ou produtos provocam alergia?"
                    className="my-2 w-full px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                  />
                )}
                <YesNoToggle label="Possui micose, fungo ou infecção nas unhas atualmente?" value={gelForm.micoseOuFungoAtual} onChange={v => setGelForm(p => ({ ...p, micoseOuFungoAtual: v }))} alertIfYes />
                <YesNoToggle label="Apresenta onicólise (descolamento da unha) ou lesões?" value={gelForm.onicoliseOuDescolamento} onChange={v => setGelForm(p => ({ ...p, onicoliseOuDescolamento: v }))} alertIfYes />
                <YesNoToggle label="Usa medicamentos contínuos ou tratamento dermatológico?" value={gelForm.usaMedicamentosContinuos} onChange={v => setGelForm(p => ({ ...p, usaMedicamentosContinuos: v }))} />
                {gelForm.usaMedicamentosContinuos === 'sim' && (
                  <input
                    type="text"
                    value={gelForm.medicamentosDetalhes}
                    onChange={e => setGelForm(p => ({ ...p, medicamentosDetalhes: e.target.value }))}
                    placeholder="Informe quais medicamentos utiliza"
                    className="my-2 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-xs"
                  />
                )}
                <YesNoToggle label="Possui sensibilidade à luz da cabine UV/LED?" value={gelForm.sensibilidadeCabineUvLed} onChange={v => setGelForm(p => ({ ...p, sensibilidadeCabineUvLed: v }))} alertIfYes />
                <YesNoToggle label="Já realizou alongamento / gel anteriormente?" value={gelForm.jaFezAlongamentoAntes} onChange={v => setGelForm(p => ({ ...p, jaFezAlongamentoAntes: v }))} />
                {gelForm.jaFezAlongamentoAntes === 'sim' && (
                  <input
                    type="text"
                    value={gelForm.teveReacaoAnterior}
                    onChange={e => setGelForm(p => ({ ...p, teveReacaoAnterior: e.target.value }))}
                    placeholder="Teve alguma reação ou descolamento? (opcional)"
                    className="mt-2 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-xs"
                  />
                )}
              </div>
            </>
          ) : (
            <>
              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5] space-y-2">
                <h4 className="font-syne text-xs font-bold uppercase tracking-wider text-[#9A7410]">
                  Áreas Desejadas para Depilação
                </h4>
                <div className="flex flex-wrap gap-2">
                  {DEPILACAO_AREAS_OPTIONS.map(area => {
                    const checked = depForm.areasDesejadas.includes(area);
                    return (
                      <button
                        key={area}
                        type="button"
                        onClick={() =>
                          setDepForm(prev => ({
                            ...prev,
                            areasDesejadas: checked
                              ? prev.areasDesejadas.filter(a => a !== area)
                              : [...prev.areasDesejadas, area]
                          }))
                        }
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#D4AF37] text-[#3C2F00] border-[#D4AF37] font-bold'
                            : 'bg-[#FDFBF9] text-[#49382E] border-[#E8D9B5] hover:bg-[#F7EFEA]'
                        }`}
                      >
                        {checked ? '✓ ' : ''}{area}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white border border-[#E8D9B5]">
                <h4 className="font-syne text-xs font-bold uppercase tracking-wider text-[#9A7410] mb-2">
                  Questionário Clínico — Depilação
                </h4>
                <YesNoToggle label="Está gestante ou lactante?" value={depForm.gestanteOuLactante} onChange={v => setDepForm(p => ({ ...p, gestanteOuLactante: v }))} alertIfYes />
                <YesNoToggle label="Possui diabetes ou problemas de cicatrização?" value={depForm.diabetes} onChange={v => setDepForm(p => ({ ...p, diabetes: v }))} alertIfYes />
                <YesNoToggle label="Usa ácidos, retinoides ou Roacutan (isotretinoína)?" value={depForm.usaAcidosOuRetinoides} onChange={v => setDepForm(p => ({ ...p, usaAcidosOuRetinoides: v }))} alertIfYes />
                {depForm.usaAcidosOuRetinoides === 'sim' && (
                  <input
                    type="text"
                    value={depForm.acidosDetalhes}
                    onChange={e => setDepForm(p => ({ ...p, acidosDetalhes: e.target.value }))}
                    placeholder="Quais ácidos/medicamentos e há quanto tempo?"
                    className="my-2 w-full px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                  />
                )}
                <YesNoToggle label="Teve exposição solar intensa ou bronzeamento nas últimas 48h?" value={depForm.exposicaoSolarRecente} onChange={v => setDepForm(p => ({ ...p, exposicaoSolarRecente: v }))} alertIfYes />
                <YesNoToggle label="Possui alergia a ceras depilatórias, óleos ou cosméticos?" value={depForm.alergiaCeraOuCosmeticos} onChange={v => setDepForm(p => ({ ...p, alergiaCeraOuCosmeticos: v }))} alertIfYes />
                {depForm.alergiaCeraOuCosmeticos === 'sim' && (
                  <input
                    type="text"
                    value={depForm.alergiaDetalhes}
                    onChange={e => setDepForm(p => ({ ...p, alergiaDetalhes: e.target.value }))}
                    placeholder="Informe quais ceras ou cosméticos causam reação"
                    className="my-2 w-full px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs"
                  />
                )}
                <YesNoToggle label="Possui varizes, trombose ou problemas circulatórios?" value={depForm.varizesOuProblemasCirculatorios} onChange={v => setDepForm(p => ({ ...p, varizesOuProblemasCirculatorios: v }))} alertIfYes />
                <YesNoToggle label="Possui pele muito sensível, foliculite ou tendência a manchas?" value={depForm.peleSensivelOuFoliculite} onChange={v => setDepForm(p => ({ ...p, peleSensivelOuFoliculite: v }))} />
                <YesNoToggle label="Possui feridas abertas, queimaduras, verrugas ou dermatite no local?" value={depForm.feridasLesoesOuDermatite} onChange={v => setDepForm(p => ({ ...p, feridasLesoesOuDermatite: v }))} alertIfYes />
                <YesNoToggle label="Já fez depilação com cera anteriormente?" value={depForm.jaFezDepilacaoCeraAntes} onChange={v => setDepForm(p => ({ ...p, jaFezDepilacaoCeraAntes: v }))} />
                {depForm.jaFezDepilacaoCeraAntes === 'sim' && (
                  <input
                    type="text"
                    value={depForm.teveReacaoAnterior}
                    onChange={e => setDepForm(p => ({ ...p, teveReacaoAnterior: e.target.value }))}
                    placeholder="Teve alguma reação anterior? (opcional)"
                    className="mt-2 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] text-xs"
                  />
                )}
              </div>
            </>
          )}

          <label className="block font-bold">
            Observações Adicionais
            <textarea
              rows={2}
              value={activeForm.observacoes}
              onChange={e =>
                type === 'gel'
                  ? setGelForm(p => ({ ...p, observacoes: e.target.value }))
                  : setDepForm(p => ({ ...p, observacoes: e.target.value }))
              }
              placeholder="Anotações extras da avaliação ou cuidados específicos..."
              className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal"
            />
          </label>

          <div className="p-4 rounded-2xl bg-[#FBF7F2] border border-[#E8D9B5] space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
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
              <span className="text-[11px] text-[#49382E] leading-relaxed">
                <strong>Termo de Veracidade e Consentimento:</strong> Declaro que todas as informações preenchidas acima são verdadeiras e autorizo a realização do procedimento no Espaço Angélica do Carmo, ciente das orientações de cuidados pré e pós-atendimento.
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
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs font-semibold">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#E8D9B5]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-full bg-[#F7EFEA] hover:bg-[#E8D3C7] text-[#49382E] font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-full bg-[#D4AF37] hover:bg-[#E5C158] text-[#3C2F00] font-bold shadow-sm cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Salvando ficha...' : 'Salvar Ficha de Anamnese'}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
