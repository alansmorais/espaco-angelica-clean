import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  formatBookingDateBR,
  mergeClientLookupAppointments
} from '../../src/services/clientBookingLookupService.ts';
import {
  OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE,
  buildAdminConfirmationWhatsAppMessage
} from '../../src/services/notificationTemplates.ts';

const ROOT = process.cwd();

function loadAppsScriptSandbox(sheetRows = []) {
  const code = fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8');
  const fakeSheet = {
    getDataRange: () => ({ getValues: () => sheetRows })
  };
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    isFinite,
    isNaN,
    parseInt,
    parseFloat,
    encodeURIComponent,
    STUDIO_TIMEZONE: 'America/Sao_Paulo',
    Utilities: {
      formatDate: (date, _tz, pattern) => {
        const d = new Date(date);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        if (pattern === 'yyyy-MM-dd') return `${yyyy}-${mm}-${dd}`;
        return `${dd}/${mm}/${yyyy}`;
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null })
    },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: () => fakeSheet
      })
    },
    Logger: { log: () => {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  sandbox.getOfficialSheet = () => fakeSheet;
  sandbox.getAppSettingsData = () => ({ settings: {} });
  sandbox.getServiceDurationMinutes = (serviceId) => {
    if (serviceId === 'depilacao-axilas') return 15;
    if (serviceId === 'depilacao-perna-completa') return 45;
    return 60;
  };
  return sandbox;
}

test('Code.gs buildWhatsAppConfirmationText gera exatamente o novo modelo aprovado sem valor e com aviso de adicionais', () => {
  const sandbox = loadAppsScriptSandbox([]);
  const backendMsg = sandbox.buildWhatsAppConfirmationText({
    clientName: 'Maria de Fátima',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-08',
    time: '14:15',
    servicePrice: 'R$ 70,00',
    depositAmount: 28
  });

  const frontendMsg = buildAdminConfirmationWhatsAppMessage({
    clientName: 'Maria de Fátima',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-08',
    time: '14:15',
    servicePrice: 'R$ 70,00',
    depositAmount: 28
  });

  assert.strictEqual(backendMsg, frontendMsg);
  assert.ok(backendMsg.includes('Seu agendamento está *confirmado!*'));
  assert.ok(backendMsg.includes('*Valor podendo surgir alterações caso necessite adicionais.*'));
  assert.ok(backendMsg.includes('*Espaço Angelica do Carmo*'));
  assert.ok(backendMsg.includes('_Felicidade é fazer as unhas !_'));
  assert.strictEqual(backendMsg.includes('R$'), false);
  assert.strictEqual(OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE.includes('{valor}'), false);
});

test('Code.gs lookupPublicAppointmentsByPhone retorna apenas agendamentos futuros da cliente e protege dados de terceiros', () => {
  const futureDate = '2099-12-24';
  const pastDate = '2020-01-10';
  const rows = [
    ['Timestamp', 'Nome', 'WhatsApp', 'Email', 'Procedimento', 'Data', 'Horario', 'Sinal', 'Status', 'ID', 'Notas', 'Local', 'End', 'AddIds', 'Custom', 'ServiceId'],
    ['2026-12-09', 'Lais MARTINS', '12991884584', 'lais@x.com', 'Axilas', futureDate, '07:00', 20, 'pendente_pix', 'apt-lais-1', 'Nota privada', 'salon', '', '[]', '', 'depilacao-axilas'],
    ['2026-12-09', 'Lais MARTINS', '(12) 99188-4584', 'lais@x.com', 'Perna Completa', futureDate, '07:15', 60, 'pendente_pix', 'apt-lais-2', '', 'salon', '', '[]', '', 'depilacao-perna-completa'],
    ['2026-12-09', 'Lais MARTINS', '12991884584', 'lais@x.com', 'Axilas', pastDate, '08:00', 20, 'concluido', 'apt-lais-old', '', 'salon', '', '[]', '', 'depilacao-axilas'],
    ['2026-12-09', 'Lais MARTINS', '12991884584', 'lais@x.com', 'Barriga', futureDate, '09:00', 20, 'cancelado', 'apt-lais-cancel', '', 'salon', '', '[]', '', 'depilacao-barriga'],
    ['2026-12-09', 'Outra Cliente', '12990001111', 'outra@x.com', 'Manicure', futureDate, '10:00', 40, 'confirmado', 'apt-outra-1', '', 'salon', '', '[]', '', 'manicure-tradicional']
  ];

  const sandbox = loadAppsScriptSandbox(rows);
  const res = sandbox.lookupPublicAppointmentsByPhone('(12) 99188-4584');

  assert.strictEqual(res.status, 'success');
  assert.strictEqual(res.found, true);
  assert.strictEqual(res.clientName, 'Lais MARTINS');
  assert.strictEqual(res.appointments.length, 2);
  assert.strictEqual(res.appointments[0].id, 'apt-lais-1');
  assert.strictEqual(res.appointments[0].date, '24/12/2099');
  assert.strictEqual(res.appointments[0].serviceDuration, '15 min');
  assert.strictEqual(res.appointments[1].id, 'apt-lais-2');
  assert.strictEqual(res.appointments[1].serviceDuration, '45 min');
  // Never exposes private notes or other clients' records
  assert.strictEqual(res.appointments[0].notes, undefined);
  assert.strictEqual(res.appointments.some(a => a.id === 'apt-outra-1'), false);
  assert.strictEqual(res.appointments.some(a => a.id === 'apt-lais-cancel'), false);
  assert.strictEqual(res.appointments.some(a => a.id === 'apt-lais-old'), false);

  const invalid = sandbox.lookupPublicAppointmentsByPhone('123');
  assert.strictEqual(invalid.status, 'error');
});

test('clientBookingLookupService formata data BR e mescla recibos locais sem duplicar registros da planilha', () => {
  assert.strictEqual(formatBookingDateBR('2026-12-24'), '24/12/2026');
  assert.strictEqual(formatBookingDateBR('24/12/2026'), '24/12/2026');

  const merged = mergeClientLookupAppointments(
    [
      { id: 'apt-1', clientName: 'Lais MARTINS', clientPhone: '12991884584', serviceTitle: 'Axilas', servicePrice: 'R$ 20,00', serviceDuration: '15 min', date: '24/12/2026', time: '07:00', status: 'confirmado', depositAmount: 20, depositStatus: 'liquidado' }
    ],
    [
      { id: 'apt-1', clientName: 'Lais MARTINS', clientPhone: '12991884584', serviceTitle: 'Axilas', servicePrice: 'R$ 20,00', serviceDuration: '15 min', date: '2026-12-24', time: '07:00', status: 'pendente_pix', depositAmount: 20, depositStatus: 'pendente' },
      { id: 'apt-2', clientName: 'Lais MARTINS', clientPhone: '12991884584', serviceTitle: 'Barriga', servicePrice: 'R$ 20,00', serviceDuration: '30 min', date: '2026-12-24', time: '08:45', status: 'pendente_pix', depositAmount: 20, depositStatus: 'pendente' }
    ]
  );

  assert.strictEqual(merged.length, 2);
  // Remote confirmed status wins over stale local pending receipt for apt-1
  assert.strictEqual(merged[0].id, 'apt-1');
  assert.strictEqual(merged[0].status, 'confirmado');
  assert.strictEqual(merged[1].id, 'apt-2');
});

test('Wiring de comprovante pós-agendamento, destaque WhatsApp e consulta Meus Agendamentos', () => {
  const wizardSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'BookingWizard.tsx'), 'utf8');
  assert.ok(wizardSrc.includes('Agendamento Registrado no Sistema'));
  assert.ok(wizardSrc.includes('Protocolo:'));
  assert.ok(wizardSrc.includes('Último passo para confirmar sua vaga'));
  assert.ok(wizardSrc.includes('Enviar Confirmação no WhatsApp Agora'));
  assert.ok(wizardSrc.includes('saveLocalClientBookingReceipt'));

  const headerSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'HeaderPublic.tsx'), 'utf8');
  assert.ok(headerSrc.includes('Meus Agendamentos'));

  const heroSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'HeroSection.tsx'), 'utf8');
  assert.ok(heroSrc.includes('Consultar meu agendamento'));

  const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.ok(appSrc.includes('MyBookingsModal'));
});
