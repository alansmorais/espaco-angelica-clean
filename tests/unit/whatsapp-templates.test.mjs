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
  assert.strictEqual(OFFICIAL_ADMIN_CONFIRMATION_WHATSAPP_TEMPLATE.split('\n').length, 12, 'Must have 12 lines');

  const filled = buildAdminConfirmationWhatsAppMessage({
    clientName: 'Ana Santos',
    serviceTitle: 'Blindagem em Gel',
    date: '2026-11-22',
    time: '10:30'
  });

  const expected = [
    'Olá, Ana Santos! 💕',
    '',
    'Seu agendamento está confirmado!',
    '',
    '📅 Data: 22/11/2026',
    '⏰ Horário: 10:30',
    '💅 Procedimento: Blindagem em Gel',
    '',
    'Até breve! ✨',
    '',
    'Espaço Angelica do Carmo',
    'Felicidade é fazer as unhas. 💖'
  ].join('\n');

  assert.strictEqual(filled, expected);
});

test('BookingWizard hides Pix key from public page, requests Pix key on WhatsApp, and puts confirm button in Step 6', () => {
  const wizardSource = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'BookingWizard.tsx'),
    'utf8'
  );
  assert.strictEqual(wizardSource.includes('Copiar Chave Pix'), false);
  assert.strictEqual(wizardSource.includes('Chave PIX:'), false);
  assert.strictEqual(wizardSource.includes('paymentConfig.pixKey'), false);
  assert.strictEqual(wizardSource.includes('Chave Pix oficial'), false);
  assert.ok(wizardSource.includes('Solicite a chave Pix pelo WhatsApp'));
  assert.ok(wizardSource.includes('Pedir Chave Pix pelo WhatsApp'));
  assert.ok(wizardSource.includes('role="alert"'));
});
