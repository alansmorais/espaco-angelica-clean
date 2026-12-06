import type {
  AnamneseType,
  ClientProfile,
  DepilacaoAnamneseForm,
  GelAnamneseForm
} from '../types.ts';

export const PRODUCTION_SITE_BASE_URL = 'https://espacoangelica.alansmsolutions.com';

export const DEPILACAO_AREAS_OPTIONS = [
  'Axilas',
  'Virilha Completa',
  'Virilha Simples',
  'Pernas Inteiras',
  'Meia Perna',
  'Buço',
  'Rosto',
  'Braços',
  'Costas / Abdômen',
  'Glúteos'
];

export const GEL_PROCEDIMENTOS_OPTIONS = [
  'Alongamento em Fibra de Vidro / Gel',
  'Banho em Gel',
  'Manutenção de Alongamento / Gel',
  'Blindagem de Unhas Naturais',
  'Esmaltação em Gel'
];

export const GEL_CONDICAO_LAMINA_OPTIONS = [
  'Normal e saudável',
  'Fina e flexível',
  'Quebradiça / descamando',
  'Oleosa',
  'Ressecada',
  'Danificada por remoção anterior'
];

export function createEmptyGelAnamnese(client?: Partial<ClientProfile>): GelAnamneseForm {
  return {
    updatedAt: '',
    filledBy: 'admin',
    clientFullName: client?.name || '',
    clientPhone: client?.phone || '',
    clientEmail: client?.email || '',
    clientBirthDate: client?.birthDate || '',
    clientCpf: '',
    procedimentoInteresse: 'Alongamento em Fibra de Vidro / Gel',
    gestanteOuLactante: 'nao',
    diabetes: 'nao',
    roerUnhasOnicofagia: 'nao',
    alergiaProdutosQuimicos: 'nao',
    alergiaDetalhes: client?.allergies || '',
    micoseOuFungoAtual: 'nao',
    onicoliseOuDescolamento: client?.onycholysis && !/^n[aã]o|^ausente|^nenhum/i.test(client.onycholysis) ? 'sim' : 'nao',
    usaMedicamentosContinuos: 'nao',
    medicamentosDetalhes: '',
    sensibilidadeCabineUvLed: 'nao',
    jaFezAlongamentoAntes: 'nao',
    teveReacaoAnterior: '',
    condicaoLamina: client?.laminaType || 'Normal e saudável',
    observacoes: '',
    termoAceito: false,
    assinaturaDataUrl: undefined,
    assinadoEm: undefined
  };
}

export function createEmptyDepilacaoAnamnese(client?: Partial<ClientProfile>): DepilacaoAnamneseForm {
  return {
    updatedAt: '',
    filledBy: 'admin',
    clientFullName: client?.name || '',
    clientPhone: client?.phone || '',
    clientEmail: client?.email || '',
    clientBirthDate: client?.birthDate || '',
    clientCpf: '',
    areasDesejadas: [],
    gestanteOuLactante: 'nao',
    diabetes: 'nao',
    usaAcidosOuRetinoides: 'nao',
    acidosDetalhes: '',
    exposicaoSolarRecente: 'nao',
    alergiaCeraOuCosmeticos: 'nao',
    alergiaDetalhes: client?.allergies || '',
    varizesOuProblemasCirculatorios: 'nao',
    peleSensivelOuFoliculite: 'nao',
    feridasLesoesOuDermatite: 'nao',
    jaFezDepilacaoCeraAntes: 'nao',
    teveReacaoAnterior: '',
    observacoes: '',
    termoAceito: false,
    assinaturaDataUrl: undefined,
    assinadoEm: undefined
  };
}

export function getAnamneseTitle(type: AnamneseType): string {
  return type === 'gel'
    ? 'Ficha de Anamnese — Área em Gel (Alongamento, Banho e Blindagem)'
    : 'Ficha de Anamnese — Depilação';
}

export function getAnamneseShortTitle(type: AnamneseType): string {
  return type === 'gel' ? 'Área em Gel' : 'Depilação';
}

export function buildPublicAnamneseUrl(
  type: AnamneseType,
  client?: { name?: string; phone?: string },
  baseUrl?: string
): string {
  const origin = (
    baseUrl ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : PRODUCTION_SITE_BASE_URL)
  ).replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('anamnese', type);
  if (client?.name?.trim()) params.set('nome', client.name.trim());
  if (client?.phone?.trim()) params.set('telefone', client.phone.trim());
  return `${origin}/?${params.toString()}`;
}

export function buildAnamneseWhatsAppLink(
  type: AnamneseType,
  client: { name?: string; phone?: string },
  baseUrl?: string
): string {
  const link = buildPublicAnamneseUrl(type, client, baseUrl);
  const firstName = String(client.name || '').trim().split(/\s+/)[0] || 'cliente';
  const label = type === 'gel'
    ? 'Alongamento / Área em Gel'
    : 'Depilação';
  const message = [
    `Olá, ${firstName}! 💕`,
    '',
    `Para agilizar e deixar o seu atendimento ainda mais seguro no Espaço Angélica do Carmo, por favor preencha e assine sua *Ficha de Anamnese (${label})* pelo link abaixo:`,
    '',
    link,
    '',
    'Leva menos de 2 minutinhos! Qualquer dúvida estou à disposição. ✨'
  ].join('\n');

  const digits = String(client.phone || '').replace(/\D/g, '');
  const cleanPhone = digits ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIsoToBr(iso?: string): string {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return raw;
}

function renderYesNoRow(label: string, value: 'sim' | 'nao' | undefined, blank: boolean, detail?: string): string {
  const simChecked = !blank && value === 'sim';
  const naoChecked = !blank && value === 'nao';
  const detailHtml = detail
    ? `<div class="detail">Detalhes: ${escapeHtml(detail)}</div>`
    : blank
    ? `<div class="detail-line">Qual / Detalhes: _______________________________________________</div>`
    : '';
  return `
    <tr>
      <td class="q-label">${escapeHtml(label)}${detailHtml}</td>
      <td class="q-opt"><span class="box">${simChecked ? '✓' : ''}</span> Sim</td>
      <td class="q-opt"><span class="box">${naoChecked ? '✓' : ''}</span> Não</td>
    </tr>
  `;
}

/**
 * Gera documento HTML A4 limpo, pronto para impressão ou "Salvar como PDF",
 * suportando tanto a ficha já preenchida/assinada quanto o modelo em branco para assinatura presencial.
 */
export function buildPrintableAnamneseHtml(params: {
  type: AnamneseType;
  form?: GelAnamneseForm | DepilacaoAnamneseForm | null;
  client?: Partial<ClientProfile>;
  blankTemplate?: boolean;
}): string {
  const { type, form, client, blankTemplate = false } = params;
  const isBlank = blankTemplate || !form;
  const title = getAnamneseTitle(type);

  const clientName = isBlank ? (client?.name || '') : (form?.clientFullName || client?.name || '');
  const clientPhone = isBlank ? (client?.phone || '') : (form?.clientPhone || client?.phone || '');
  const clientBirth = isBlank ? (client?.birthDate || '') : (form?.clientBirthDate || client?.birthDate || '');
  const clientCpf = isBlank ? '' : (form?.clientCpf || '');

  const questionsHtml = type === 'gel'
    ? (() => {
        const g = form as GelAnamneseForm | undefined;
        return [
          renderYesNoRow('Está gestante ou lactante?', g?.gestanteOuLactante, isBlank),
          renderYesNoRow('Possui diabetes ou problemas de cicatrização?', g?.diabetes, isBlank),
          renderYesNoRow('Tem hábito de roer unhas (onicofagia)?', g?.roerUnhasOnicofagia, isBlank),
          renderYesNoRow('Possui alergia a esmaltes, géis, acrílico ou produtos químicos?', g?.alergiaProdutosQuimicos, isBlank, !isBlank && g?.alergiaDetalhes ? g.alergiaDetalhes : undefined),
          renderYesNoRow('Possui micose, fungo ou infecção nas unhas atualmente?', g?.micoseOuFungoAtual, isBlank),
          renderYesNoRow('Apresenta onicólise (descolamento da unha) ou lesões na lâmina?', g?.onicoliseOuDescolamento, isBlank),
          renderYesNoRow('Faz uso de medicamentos contínuos ou tratamento dermatológico?', g?.usaMedicamentosContinuos, isBlank, !isBlank && g?.medicamentosDetalhes ? g.medicamentosDetalhes : undefined),
          renderYesNoRow('Possui sensibilidade à luz da cabine UV/LED?', g?.sensibilidadeCabineUvLed, isBlank),
          renderYesNoRow('Já realizou alongamento ou procedimento em gel anteriormente?', g?.jaFezAlongamentoAntes, isBlank, !isBlank && g?.teveReacaoAnterior ? g.teveReacaoAnterior : undefined)
        ].join('');
      })()
    : (() => {
        const d = form as DepilacaoAnamneseForm | undefined;
        return [
          renderYesNoRow('Está gestante ou lactante?', d?.gestanteOuLactante, isBlank),
          renderYesNoRow('Possui diabetes ou problemas de cicatrização?', d?.diabetes, isBlank),
          renderYesNoRow('Usa ácidos faciais/corporais, retinoides ou Roacutan (isotretinoína)?', d?.usaAcidosOuRetinoides, isBlank, !isBlank && d?.acidosDetalhes ? d.acidosDetalhes : undefined),
          renderYesNoRow('Teve exposição solar intensa ou bronzeamento nas últimas 48h?', d?.exposicaoSolarRecente, isBlank),
          renderYesNoRow('Possui alergia a ceras depilatórias, óleos ou cosméticos?', d?.alergiaCeraOuCosmeticos, isBlank, !isBlank && d?.alergiaDetalhes ? d.alergiaDetalhes : undefined),
          renderYesNoRow('Possui varizes, trombose ou problemas circulatórios na região?', d?.varizesOuProblemasCirculatorios, isBlank),
          renderYesNoRow('Tem pele muito sensível, foliculite ou tendência a manchas?', d?.peleSensivelOuFoliculite, isBlank),
          renderYesNoRow('Possui feridas abertas, queimaduras, verrugas ou dermatite no local?', d?.feridasLesoesOuDermatite, isBlank),
          renderYesNoRow('Já fez depilação com cera anteriormente?', d?.jaFezDepilacaoCeraAntes, isBlank, !isBlank && d?.teveReacaoAnterior ? d.teveReacaoAnterior : undefined)
        ].join('');
      })();

  const specificBlockHtml = type === 'gel'
    ? (() => {
        const g = form as GelAnamneseForm | undefined;
        return `
          <div class="section-box">
            <div class="row-2">
              <div><strong>Procedimento Principal:</strong> ${!isBlank && g?.procedimentoInteresse ? escapeHtml(g.procedimentoInteresse) : '____________________________________'}</div>
              <div><strong>Condição da Lâmina:</strong> ${!isBlank && g?.condicaoLamina ? escapeHtml(g.condicaoLamina) : '____________________________________'}</div>
            </div>
          </div>
        `;
      })()
    : (() => {
        const d = form as DepilacaoAnamneseForm | undefined;
        const selected = new Set(!isBlank && Array.isArray(d?.areasDesejadas) ? d!.areasDesejadas : []);
        const areasChips = DEPILACAO_AREAS_OPTIONS.map(area =>
          `<span class="area-item"><span class="box">${selected.has(area) ? '✓' : ''}</span> ${escapeHtml(area)}</span>`
        ).join('');
        return `
          <div class="section-box">
            <div style="margin-bottom:6px;"><strong>Áreas para Depilação:</strong></div>
            <div class="areas-grid">${areasChips}</div>
          </div>
        `;
      })();

  const obsText = !isBlank && form?.observacoes ? escapeHtml(form.observacoes) : '';
  const signedDate = !isBlank && (form?.assinadoEm || form?.updatedAt)
    ? formatIsoToBr(form.assinadoEm || form.updatedAt)
    : '____ / ____ / ________';
  const signatureImg = !isBlank && form?.assinaturaDataUrl
    ? `<img src="${escapeHtml(form.assinaturaDataUrl)}" alt="Assinatura da cliente" class="sig-img" />`
    : '<div class="sig-blank"></div>';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} — Espaço Angélica do Carmo</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #3D2E25; margin: 0; padding: 16px; background: #fff; font-size: 12px; line-height: 1.4; }
    .header { border-bottom: 2px solid #D4AF37; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
    .brand { font-size: 18px; font-weight: 700; color: #49382E; letter-spacing: 0.4px; }
    .sub { font-size: 11px; color: #786C63; }
    .doc-title { font-size: 14px; font-weight: 700; color: #9A7410; text-transform: uppercase; text-align: right; }
    .section-box { border: 1px solid #E5D6B3; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; background: #FFFDF9; }
    .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #9A7410; margin-bottom: 8px; }
    .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
    .field { margin-bottom: 4px; }
    .field strong { color: #49382E; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    td { border-bottom: 1px solid #EFE4CA; padding: 6px 6px; vertical-align: top; }
    .q-label { width: 76%; }
    .q-opt { width: 12%; white-space: nowrap; text-align: left; }
    .box { display: inline-flex; width: 13px; height: 13px; border: 1.2px solid #49382E; border-radius: 2px; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; margin-right: 4px; vertical-align: middle; }
    .detail { font-size: 11px; color: #6B5B50; margin-top: 2px; }
    .detail-line { font-size: 10px; color: #8A7A6E; margin-top: 3px; }
    .areas-grid { display: flex; flex-wrap: wrap; gap: 6px 14px; }
    .area-item { display: inline-flex; align-items: center; font-size: 11px; }
    .obs-box { min-height: 44px; border: 1px solid #E5D6B3; border-radius: 6px; padding: 8px; background: #fff; margin-top: 4px; white-space: pre-wrap; }
    .consent { font-size: 11px; color: #5C4B40; background: #FAF5EB; border: 1px solid #E8D9B5; border-radius: 8px; padding: 10px 12px; margin-bottom: 18px; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 12px; align-items: end; }
    .sig-col { text-align: center; }
    .sig-img { max-height: 68px; max-width: 240px; display: block; margin: 0 auto 4px; }
    .sig-blank { height: 56px; }
    .sig-line { border-top: 1px solid #49382E; padding-top: 4px; font-size: 11px; color: #49382E; }
    .print-bar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px; }
    .btn-print { background: #D4AF37; color: #3C2F00; border: none; border-radius: 999px; padding: 8px 18px; font-weight: 700; cursor: pointer; font-size: 12px; }
    @media print { .print-bar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="btn-print" onclick="window.print()">Imprimir / Salvar PDF</button>
  </div>
  <div class="header">
    <div>
      <div class="brand">Espaço Angélica do Carmo</div>
      <div class="sub">Manicure • Nail Designer • Depilação — São Sebastião / SP</div>
    </div>
    <div class="doc-title">${escapeHtml(title)}</div>
  </div>

  <div class="section-box">
    <div class="section-title">Dados da Cliente</div>
    <div class="row-2">
      <div class="field"><strong>Nome Completo:</strong> ${clientName ? escapeHtml(clientName) : '______________________________________'}</div>
      <div class="field"><strong>WhatsApp / Telefone:</strong> ${clientPhone ? escapeHtml(clientPhone) : '___________________________'}</div>
      <div class="field"><strong>Data de Nascimento:</strong> ${clientBirth ? escapeHtml(formatIsoToBr(clientBirth)) : '____ / ____ / ________'}</div>
      <div class="field"><strong>CPF (opcional):</strong> ${clientCpf ? escapeHtml(clientCpf) : '___________________________'}</div>
    </div>
  </div>

  ${specificBlockHtml}

  <div class="section-title" style="margin-bottom:4px;">Avaliação Clínica e Contraindicações</div>
  <table>
    <tbody>
      ${questionsHtml}
    </tbody>
  </table>

  <div class="section-box">
    <div class="section-title" style="margin-bottom:2px;">Observações Adicionais / Histórico</div>
    <div class="obs-box">${obsText}</div>
  </div>

  <div class="consent">
    <strong>Termo de Veracidade e Consentimento:</strong> Declaro que todas as informações prestadas nesta ficha de anamnese são verdadeiras e completas, assumindo responsabilidade por eventuais omissões. Autorizo a realização do procedimento estético escolhido no Espaço Angélica do Carmo, estando ciente dos cuidados pré e pós-procedimento recomendados pela profissional.
  </div>

  <div class="signatures">
    <div class="sig-col">
      ${signatureImg}
      <div class="sig-line"><strong>Assinatura da Cliente</strong><br/>Data: ${escapeHtml(signedDate)}</div>
    </div>
    <div class="sig-col">
      <div class="sig-blank"></div>
      <div class="sig-line"><strong>Angélica do Carmo — Profissional Responsável</strong><br/>Espaço Angélica do Carmo</div>
    </div>
  </div>
</body>
</html>`;
}

export function openPrintableAnamneseWindow(params: {
  type: AnamneseType;
  form?: GelAnamneseForm | DepilacaoAnamneseForm | null;
  client?: Partial<ClientProfile>;
  blankTemplate?: boolean;
}): boolean {
  if (typeof window === 'undefined') return false;
  const html = buildPrintableAnamneseHtml(params);
  const popup = window.open('', '_blank', 'width=900,height=1050');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  return true;
}
