import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOfficialPreBookingWhatsAppMessage,
  buildOfficialWhatsAppUrl,
  OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE,
  buildAdminConfirmationWhatsAppMessage,
  formatBRL
} from '../../src/services/notificationTemplates.ts';

test('buildOfficialPreBookingWhatsAppMessage generates approved client booking template', () => {
  const msg = buildOfficialPreBookingWhatsAppMessage({
    clientName: 'Maria Silva',
    serviceTitle: 'Alongamento em Fibra Slim',
    servicePrice: 'R$ 160,00',
    date: '2026-11-20',
    time: '14:00',
    depositAmount: 64
  });

  const expected = [
    'Olá! Tudo bem?',
    '',
    'Meu nome é Maria Silva e acabei de realizar um agendamento pelo site do Espaço Angélica do Carmo Unhas',
    '',
    'Procedimento: Alongamento em Fibra Slim',
    'Data: 20/11/2026',
    'Horário: 14:00',
    '',
    'Observação: ',
    '',
    'Poderia me enviar a chave Pix para confirmar meu horário? Desde já, agradeço pela atenção!'
  ].join('\n');

  assert.strictEqual(msg, expected);
  assert.strictEqual(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(msg), false, 'Pre-booking confirmation message must not contain emojis');

  const msgWithNotes = buildOfficialPreBookingWhatsAppMessage({
    clientName: 'Maria Silva',
    serviceTitle: 'Alongamento em Fibra Slim',
    date: '20/11/2026',
    time: '14:00',
    depositAmount: 64,
    notes: 'Prefiro formato amendoado'
  });
  assert.ok(msgWithNotes.includes('Observação: Prefiro formato amendoado'));
  assert.ok(msgWithNotes.includes('Data: 20/11/2026'));
});

test('buildOfficialWhatsAppUrl creates properly encoded wa.me URL', () => {
  const url = buildOfficialWhatsAppUrl({
    clientName: 'Maria Silva',
    serviceTitle: 'Alongamento em Fibra Slim',
    servicePrice: 'R$ 160,00',
    date: '2026-11-20',
    time: '14:00',
    depositAmount: 64
  }, '(12) 97406-2241');

  assert.ok(url.startsWith('https://wa.me/5512974062241?text='));
  // Encoded line breaks in wa.me URL must be %0A
  assert.ok(url.includes('%0A'), 'URL should contain %0A for line breaks');
  assert.ok(!url.includes('%5Cn'), 'URL should not contain literal \\n encoded as %5Cn');
});

test('admin confirmation WhatsApp template matches exact approved message with real line breaks', () => {
  // Verify real newlines and no literal \n
  assert.strictEqual(OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE.includes('\\n'), false, 'Must not contain escaped \\n');
  assert.strictEqual(OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE.split('\n').length, 14, 'Must have 14 lines');

  const filled = buildAdminConfirmationWhatsAppMessage({
    clientName: 'Maria de Fátima',
    serviceTitle: 'Manicure e Pedicure Tradicional',
    date: '2026-12-08',
    time: '14:15',
    servicePrice: 'R$ 70,00',
    depositAmount: 28
  });

  const expected = [
    'Olá, Maria de Fátima!',
    '',
    'Seu agendamento está *confirmado!*',
    '',
    '*Data:* 08/12/2026',
    '*Horário:* 14:15',
    '*Procedimento:* Manicure e Pedicure Tradicional',
    '',
    '*Valor podendo surgir alterações caso necessite adicionais.*',
    '',
    'Até breve!',
    '',
    '*Espaço Angelica do Carmo*',
    '_Felicidade é fazer as unhas !_'
  ].join('\n');

  assert.strictEqual(filled, expected);
  assert.strictEqual(filled.includes('R$'), false, 'Confirmation message must not include price/value');
});

test('BookingWizard hides Pix key from public page, requests Pix key on WhatsApp, and puts confirm button in Step 6', () => {
  const wizardSource = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'BookingWizard.tsx'),
    'utf8'
  );
  assert.strictEqual(wizardSource.includes('Copiar Chave Pix'), false, 'Não deve exibir botão Copiar Chave Pix na página');
  assert.strictEqual(wizardSource.includes('Chave PIX:'), false, 'Não deve exibir chave Pix hardcoded no comprovante');
  assert.strictEqual(wizardSource.includes('paymentConfig.pixKey'), false, 'Não deve exibir nem referenciar paymentConfig.pixKey na página pública');
  assert.strictEqual(wizardSource.includes('Chave Pix oficial'), false, 'Não deve exibir chave Pix na Etapa 5');
  assert.strictEqual(wizardSource.includes('setShowAdditionalServices(true)'), false, 'Adicionais devem começar fechados');
  assert.ok(wizardSource.includes('Solicite a chave Pix pelo WhatsApp'), 'Etapa 5 deve orientar pedir a chave Pix no WhatsApp');
  assert.ok(wizardSource.includes('Pedir Chave Pix • Enviar Confirmação no WhatsApp Agora'), 'Botão do WhatsApp deve pedir a chave Pix');
  assert.ok(wizardSource.includes('role="alert"'), 'Erros de submissão devem ficar visíveis em qualquer etapa');
});
