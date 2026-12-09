import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  groupAppointmentsIntoCombos,
  buildRescheduledComboAppointments
} from '../../src/services/appointmentComboService.ts';
import {
  computeFinancialSummary,
  DEFAULT_FINANCIAL_PERIOD,
  OFFICIAL_ACCOUNTING_START_DATE
} from '../../src/services/financialSummaryService.ts';
import { computeNextUpcomingAppointmentCountdown } from '../../src/services/agendaAvailabilityService.ts';

const ROOT = process.cwd();

const DEPILACAO_SERVICES = [
  { id: 'depilacao-axilas', title: 'Axilas', category: 'depilacao', price: 20, priceFormatted: 'R$ 20,00', duration: '15min', specs: [], description: '', note: '', imageUrl: '' },
  { id: 'depilacao-perna-completa', title: 'Perna Completa', category: 'depilacao', price: 60, priceFormatted: 'R$ 60,00', duration: '45min', specs: [], description: '', note: '', imageUrl: '' },
  { id: 'depilacao-virilha-completa', title: 'Virilha Completa', category: 'depilacao', price: 70, priceFormatted: 'R$ 70,00', duration: '45min', specs: [], description: '', note: '', imageUrl: '' },
  { id: 'depilacao-barriga', title: 'Barriga', category: 'depilacao', price: 20, priceFormatted: 'R$ 20,00', duration: '30min', specs: [], description: '', note: '', imageUrl: '' }
];

const LAIS_MARTINS_APPOINTMENTS = [
  {
    id: 'apt-1796815324304',
    clientName: 'Lais MARTINS',
    clientPhone: '12991884584',
    clientEmail: 'laismmpp@gmail.com',
    serviceId: 'depilacao-axilas',
    serviceTitle: 'Axilas',
    servicePrice: 'R$ 20,00',
    totalPrice: 20,
    serviceDuration: '15 min',
    date: '24/12/2026',
    time: '07:00',
    status: 'pendente_pix',
    depositAmount: 20,
    depositStatus: 'pendente'
  },
  {
    id: 'apt-1796815815976',
    clientName: 'Lais MARTINS',
    clientPhone: '12991884584',
    clientEmail: 'laismmpp@gmail.com',
    serviceId: 'depilacao-perna-completa',
    serviceTitle: 'Perna Completa',
    servicePrice: 'R$ 60,00',
    totalPrice: 60,
    serviceDuration: '45 min',
    date: '24/12/2026',
    time: '07:15',
    status: 'pendente_pix',
    depositAmount: 60,
    depositStatus: 'pendente'
  },
  {
    id: 'apt-1796816053177',
    clientName: 'Lais MARTINS',
    clientPhone: '12991884584',
    clientEmail: 'laismmpp@gmail.com',
    serviceId: 'depilacao-virilha-completa',
    serviceTitle: 'Virilha Completa',
    servicePrice: 'R$ 70,00',
    totalPrice: 70,
    serviceDuration: '45 min',
    date: '24/12/2026',
    time: '08:00',
    status: 'pendente_pix',
    depositAmount: 70,
    depositStatus: 'pendente'
  },
  {
    id: 'apt-1796816436633',
    clientName: 'Lais MARTINS',
    clientPhone: '12991884584',
    clientEmail: 'laismmpp@gmail.com',
    serviceId: 'depilacao-barriga',
    serviceTitle: 'Barriga',
    servicePrice: 'R$ 20,00',
    totalPrice: 20,
    serviceDuration: '30 min',
    date: '24/12/2026',
    time: '08:45',
    status: 'pendente_pix',
    depositAmount: 20,
    depositStatus: 'pendente'
  }
];

test('Caso real Lais MARTINS (24/12/2026): agrupa 4 procedimentos consecutivos em 1 único combo com nome 1 vez, todos procedimentos e duração total 2h 15min', () => {
  const groups = groupAppointmentsIntoCombos(LAIS_MARTINS_APPOINTMENTS, DEPILACAO_SERVICES, []);
  assert.strictEqual(groups.length, 1);

  const combo = groups[0];
  assert.strictEqual(combo.isCombo, true);
  assert.strictEqual(combo.clientName, 'Lais MARTINS');
  assert.strictEqual(combo.procedureCount, 4);
  assert.strictEqual(combo.appointments.length, 4);
  assert.strictEqual(
    combo.combinedServiceTitle,
    'Axilas + Perna Completa + Virilha Completa + Barriga'
  );
  assert.strictEqual(combo.startTime, '07:00');
  assert.strictEqual(combo.endTime, '09:15');
  assert.strictEqual(combo.timeRangeLabel, '07:00 às 09:15');
  assert.strictEqual(combo.totalDurationMinutes, 135);
  assert.strictEqual(combo.totalDurationFormatted, '2h 15min');
  assert.strictEqual(combo.totalPrice, 170);
  assert.strictEqual(combo.totalPriceFormatted, 'R$ 170,00');
  assert.strictEqual(combo.totalDepositAmount, 170);
  assert.strictEqual(combo.totalDepositFormatted, 'R$ 170,00');
  assert.strictEqual(combo.remainingAmount, 0);
  assert.strictEqual(combo.paymentMode, 'pre_pagamento_100');

  // Mesmo antes de o catálogo carregar (services = []), usa serviceDuration oficial vindo do servidor
  const groupsWithoutCatalog = groupAppointmentsIntoCombos(LAIS_MARTINS_APPOINTMENTS, [], []);
  assert.strictEqual(groupsWithoutCatalog.length, 1);
  assert.strictEqual(groupsWithoutCatalog[0].totalDurationMinutes, 135);
  assert.strictEqual(groupsWithoutCatalog[0].totalDurationFormatted, '2h 15min');
  assert.strictEqual(groupsWithoutCatalog[0].timeRangeLabel, '07:00 às 09:15');
});

test('Não agrupa horários separados (manhã vs tarde), clientes diferentes, status diferentes ou bloqueios', () => {
  const mixed = [
    // Mesma cliente de manhã (07:00) e à tarde (16:00) -> 2 registros distintos
    LAIS_MARTINS_APPOINTMENTS[0],
    { ...LAIS_MARTINS_APPOINTMENTS[1], id: 'apt-lais-tarde', time: '16:00' },
    // Outra cliente logo às 07:15 -> não agrupa com Lais
    {
      ...LAIS_MARTINS_APPOINTMENTS[1],
      id: 'apt-outra-cliente',
      clientName: 'Camila Souza',
      clientPhone: '12998887777',
      time: '07:15'
    },
    // Bloqueio no mesmo dia -> nunca agrupa
    {
      id: 'apt-block-1',
      clientName: 'Horário Bloqueado',
      clientPhone: '',
      serviceTitle: 'Bloqueio: Almoço',
      servicePrice: 'R$ 0,00',
      serviceDuration: '12:00 às 13:00',
      date: '24/12/2026',
      time: '12:00 às 13:00',
      status: 'bloqueado',
      depositAmount: 0,
      depositStatus: 'liquidado'
    }
  ];

  const groups = groupAppointmentsIntoCombos(mixed, DEPILACAO_SERVICES, []);
  assert.strictEqual(groups.length, 4);
  assert.ok(groups.every(g => !g.isCombo));

  // Status diferentes (confirmado vs pendente) não se misturam
  const mixedStatus = [
    { ...LAIS_MARTINS_APPOINTMENTS[0], status: 'confirmado', depositStatus: 'liquidado' },
    { ...LAIS_MARTINS_APPOINTMENTS[1], status: 'pendente_pix', depositStatus: 'pendente' }
  ];
  const statusGroups = groupAppointmentsIntoCombos(mixedStatus, DEPILACAO_SERVICES, []);
  assert.strictEqual(statusGroups.length, 2);
});

test('Reagendamento de combo recalcula os horários em cadeia preservando a duração de cada procedimento', () => {
  const [combo] = groupAppointmentsIntoCombos(LAIS_MARTINS_APPOINTMENTS, DEPILACAO_SERVICES, []);
  const rescheduled = buildRescheduledComboAppointments(combo, '26/12/2026', '10:00');
  assert.strictEqual(rescheduled.length, 4);
  assert.deepEqual(
    rescheduled.map(a => ({ id: a.id, date: a.date, time: a.time })),
    [
      { id: 'apt-1796815324304', date: '26/12/2026', time: '10:00' },
      { id: 'apt-1796815815976', date: '26/12/2026', time: '10:15' },
      { id: 'apt-1796816053177', date: '26/12/2026', time: '11:00' },
      { id: 'apt-1796816436633', date: '26/12/2026', time: '11:45' }
    ]
  );
});

test('Financeiro e contagem de próximo atendimento tratam o combo como 1 sessão com valor somado e horário final real', () => {
  const pendingSummary = computeFinancialSummary(
    LAIS_MARTINS_APPOINTMENTS,
    DEPILACAO_SERVICES,
    [],
    DEFAULT_FINANCIAL_PERIOD,
    OFFICIAL_ACCOUNTING_START_DATE
  );
  assert.strictEqual(pendingSummary.pendingCount, 1);
  assert.strictEqual(pendingSummary.pendingTotalRevenue, 170);
  assert.strictEqual(pendingSummary.pendingDepositsRevenue, 170);
  assert.strictEqual(pendingSummary.items.length, 1);
  assert.strictEqual(
    pendingSummary.items[0].appointment.serviceTitle,
    'Axilas + Perna Completa + Virilha Completa + Barriga'
  );

  const confirmedApts = LAIS_MARTINS_APPOINTMENTS.map(a => ({
    ...a,
    status: 'confirmado',
    depositStatus: 'liquidado'
  }));
  const confirmedSummary = computeFinancialSummary(
    confirmedApts,
    DEPILACAO_SERVICES,
    [],
    DEFAULT_FINANCIAL_PERIOD,
    OFFICIAL_ACCOUNTING_START_DATE
  );
  assert.strictEqual(confirmedSummary.confirmedCount, 1);
  assert.strictEqual(confirmedSummary.confirmedTotalRevenue, 170);
  assert.strictEqual(confirmedSummary.averageTicket, 170);

  const countdown = computeNextUpcomingAppointmentCountdown({
    appointments: LAIS_MARTINS_APPOINTMENTS,
    services: DEPILACAO_SERVICES,
    addons: [],
    now: new Date('2026-12-24T09:00:00Z') // 06:00 em São Paulo
  });
  assert.ok(countdown);
  assert.strictEqual(countdown.startTime, '07:00');
  assert.strictEqual(countdown.endTime, '09:15');
  assert.ok(countdown.detail.includes('Axilas + Perna Completa + Virilha Completa + Barriga'));
});

test('Wiring do painel administrativo usa groupAppointmentsIntoCombos em todas as telas principais', () => {
  const files = [
    path.join(ROOT, 'src', 'components', 'Admin', 'PixReconciliationTab.tsx'),
    path.join(ROOT, 'src', 'components', 'Admin', 'OverviewTab.tsx'),
    path.join(ROOT, 'src', 'components', 'Admin', 'OverviewCalendar.tsx'),
    path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'),
    path.join(ROOT, 'src', 'App.tsx')
  ];
  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.ok(
      src.includes('groupAppointmentsIntoCombos'),
      `${path.basename(filePath)} deve usar groupAppointmentsIntoCombos`
    );
  }
});
