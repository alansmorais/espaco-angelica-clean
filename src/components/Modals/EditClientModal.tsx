import React, { useEffect, useRef, useState } from 'react';
import { ClientProfile } from '../../types';
import { FULL_NAME_REQUIRED_ERROR, hasFullNameWithSurname } from '../../services/notificationTemplates';

interface EditClientModalProps {
  isOpen: boolean;
  client: ClientProfile | null;
  onClose: () => void;
  onSave: (updatedClient: ClientProfile) => Promise<void> | void;
}

export const EditClientModal: React.FC<EditClientModalProps> = ({
  isOpen,
  client,
  onClose,
  onSave
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [tier, setTier] = useState<ClientProfile['tier']>('Frequente');
  const [laminaType, setLaminaType] = useState('');
  const [oiliness, setOiliness] = useState('');
  const [allergies, setAllergies] = useState('');
  const [onycholysis, setOnycholysis] = useState('');
  const [preferredShape, setPreferredShape] = useState('');
  const [preferredColor, setPreferredColor] = useState('');
  const [preparer, setPreparer] = useState('');
  const [baseGel, setBaseGel] = useState('');
  const [tensionPoint, setTensionPoint] = useState('');
  const [topCoat, setTopCoat] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [isBlacklisted, setIsBlacklisted] = useState(false);
  const [blacklistReason, setBlacklistReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedClientIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen || !client) {
      initializedClientIdRef.current = null;
      return;
    }
    if (initializedClientIdRef.current === client.id) {
      return;
    }
    initializedClientIdRef.current = client.id;
    setName(client.name || '');
    setPhone(client.phone || '');
    setEmail(client.email || '');
    setBirthDate(client.birthDate || '');
    setTier(client.tier || 'Frequente');
    setLaminaType(client.laminaType || '');
    setOiliness(client.oiliness || '');
    setAllergies(client.allergies || '');
    setOnycholysis(client.onycholysis || '');
    setPreferredShape(client.preferredShape || '');
    setPreferredColor(client.preferredColor || '');
    setPreparer(client.products?.preparer || '');
    setBaseGel(client.products?.baseGel || '');
    setTensionPoint(client.products?.tensionPoint || '');
    setTopCoat(client.products?.topCoat || '');
    setPrivateNotes(client.privateNotes || '');
    setIsBlacklisted(Boolean(client.isBlacklisted));
    setBlacklistReason(client.blacklistReason || '');
    setError(null);
    setIsSubmitting(false);
  }, [isOpen, client]);

  if (!isOpen || !client) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!hasFullNameWithSurname(cleanName)) {
      setError(FULL_NAME_REQUIRED_ERROR);
      return;
    }
    const cleanPhone = phone.trim();
    if (cleanPhone.replace(/\D/g, '').length < 8) {
      setError('Informe um WhatsApp/telefone válido com DDD.');
      return;
    }

    const initials = cleanName
      .split(/\s+/)
      .map(part => part[0] || '')
      .slice(0, 2)
      .join('')
      .toUpperCase();

    const mappedStatus: ClientProfile['status'] =
      tier === 'VIP Club'
        ? 'vip'
        : tier === 'Atrasada'
        ? 'atrasada'
        : tier === '1ª Sessão'
        ? 'nova'
        : 'frequente';

    const updatedClient: ClientProfile = {
      ...client,
      name: cleanName,
      initials,
      phone: cleanPhone,
      email: email.trim() || undefined,
      birthDate: birthDate.trim() || undefined,
      tier,
      status: mappedStatus,
      laminaType: laminaType.trim(),
      oiliness: oiliness.trim(),
      allergies: allergies.trim(),
      onycholysis: onycholysis.trim(),
      preferredShape: preferredShape.trim(),
      preferredColor: preferredColor.trim(),
      products: {
        preparer: preparer.trim(),
        baseGel: baseGel.trim(),
        tensionPoint: tensionPoint.trim(),
        topCoat: topCoat.trim()
      },
      privateNotes: privateNotes.trim(),
      isBlacklisted,
      blacklistReason: isBlacklisted ? blacklistReason.trim() : '',
      updatedManually: true
    };

    setIsSubmitting(true);
    setError(null);
    try {
      await onSave(updatedClient);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Não foi possível salvar os dados da cliente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#49382E]/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#FAF8F5] border border-[#E8D9B5] rounded-3xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5 text-[#49382E]">
        <div className="flex items-center justify-between pb-3 border-b border-[#E8D9B5]">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[#D4AF37] text-[24px]">manage_accounts</span>
            <div>
              <h3 className="font-syne text-xl font-bold text-[#49382E]">Editar Cadastro da Cliente</h3>
              <p className="font-jakarta text-xs text-[#786C63]">
                Atualize dados de contato, perfil técnico, produtos utilizados e observações privadas.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white border border-[#E8D9B5] flex items-center justify-center text-[#786C63] hover:text-[#49382E] cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-jakarta text-xs font-semibold">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 font-jakarta text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="block font-bold">
              Nome e Sobrenome *
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Ex.: Maria Silva"
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block font-bold">
              WhatsApp / Telefone *
              <input
                type="text"
                required
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="(12) 99999-9999"
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block font-bold">
              E-mail
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="cliente@exemplo.com"
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block font-bold">
              Data de Nascimento
              <input
                type="date"
                value={birthDate}
                onChange={e => setBirthDate(e.target.value)}
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block font-bold">
              Categoria / Fidelidade
              <select
                value={tier}
                onChange={e => setTier(e.target.value as ClientProfile['tier'])}
                className="mt-1 w-full px-3 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-semibold focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="1ª Sessão">1ª Sessão</option>
                <option value="Frequente">Frequente</option>
                <option value="VIP Club">VIP Club</option>
                <option value="Atrasada">Atrasada</option>
              </select>
            </label>
            <label className="block font-bold">
              Formato Preferido
              <input
                type="text"
                value={preferredShape}
                onChange={e => setPreferredShape(e.target.value)}
                placeholder="Ex.: Amendoado, Quadrado"
                className="mt-1 w-full px-3 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block font-bold">
              Cor / Estilo Preferido
              <input
                type="text"
                value={preferredColor}
                onChange={e => setPreferredColor(e.target.value)}
                placeholder="Ex.: Nude, Francesinha"
                className="mt-1 w-full px-3 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-[#E8D9B5] space-y-3">
            <h4 className="font-syne text-xs font-bold uppercase tracking-wider text-[#9A7410]">
              Perfil Técnico da Lâmina
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block font-semibold">
                Tipo de Lâmina
                <input
                  type="text"
                  value={laminaType}
                  onChange={e => setLaminaType(e.target.value)}
                  placeholder="Ex.: Fina e flexível"
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Oleosidade Natural
                <input
                  type="text"
                  value={oiliness}
                  onChange={e => setOiliness(e.target.value)}
                  placeholder="Ex.: Baixa, Média, Alta"
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Alergias Conhecidas
                <input
                  type="text"
                  value={allergies}
                  onChange={e => setAllergies(e.target.value)}
                  placeholder="Ex.: Nenhuma ou descreva"
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Histórico de Onicólise
                <input
                  type="text"
                  value={onycholysis}
                  onChange={e => setOnycholysis(e.target.value)}
                  placeholder="Ex.: Ausente / Leve"
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-[#E8D9B5] space-y-3">
            <h4 className="font-syne text-xs font-bold uppercase tracking-wider text-[#9A7410]">
              Produtos Utilizados (Fórmula Exclusiva)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block font-semibold">
                Preparador / Primer
                <input
                  type="text"
                  value={preparer}
                  onChange={e => setPreparer(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Capa Base / Base Gel
                <input
                  type="text"
                  value={baseGel}
                  onChange={e => setBaseGel(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Ponto de Tensão / Construtor
                <input
                  type="text"
                  value={tensionPoint}
                  onChange={e => setTensionPoint(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
              <label className="block font-semibold">
                Finalizador / Top Coat
                <input
                  type="text"
                  value={topCoat}
                  onChange={e => setTopCoat(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl bg-[#FDFBF9] border border-[#E8D9B5] font-normal"
                />
              </label>
            </div>
          </div>

          <label className="block font-bold">
            Notas Privadas (uso exclusivo da Angélica)
            <textarea
              rows={2}
              value={privateNotes}
              onChange={e => setPrivateNotes(e.target.value)}
              placeholder="Anotações particulares sobre preferências, pacotes ou histórico..."
              className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8D9B5] font-normal focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
            <label className="flex items-center gap-2 font-bold text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={isBlacklisted}
                onChange={e => setIsBlacklisted(e.target.checked)}
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>Exigir pré-pagamento 100% (lista de restrição)</span>
            </label>
            {isBlacklisted && (
              <input
                type="text"
                value={blacklistReason}
                onChange={e => setBlacklistReason(e.target.value)}
                placeholder="Motivo da exigência de 100% (ex.: falta sem aviso)"
                className="w-full px-3 py-2 rounded-lg bg-white border border-amber-300 text-xs"
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E8D9B5]">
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
              {isSubmitting ? 'Salvando...' : 'Salvar Cadastro'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
