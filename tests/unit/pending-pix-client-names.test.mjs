import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  extractPendingPixClientNames,
  formatPendingPixClientNamesSummary,
  getPendingPixGroups
} from '../../src/services/pendingPixSummaryService.ts';

const ROOT = process.cwd();

test('1. getPendingPixGroups respeita corte 01/12/2026, exclui confirmados/cancelados/bloqueios e filtra por profissional', () => {
  const appointments = [
    // Antigo (nov/2026) -> deve ficar fora
    {
      id: 'apt-nov-old',
      clientName: 'Larissa Olímpio',
      serviceTitle: 'Virilha Completa',
      date: '2026-11-06',
      time: '13:00',
      status: 'pendente_pix',
      depositAmount: 28,
      professionalId: 'angelica'
    },
    // Pendente futuro (Angélica) -> deve aparecer
    {
      id: 'apt-dec-ang',
      clientName: 'Maria Fernanda',
      serviceTitle: 'Alongamento em Fibra',
      date: '2027-01-05',
      time: '10:00',
      status: 'pendente_pix',
      depositAmount: 80,
      professionalId: 'angelica'
    },
    // Pendente futuro (Cibele) -> deve aparecer
    {
      id: 'apt-dec-cib',
      clientName: 'Camila Oliveira',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      date: '2027-01-06',
      time: '09:00',
      status: 'pendente_pix',
      depositAmount: 28,
      professionalId: 'prof-cibele-feria'
    },
    // Confirmado -> nunca aparece como pendente
    {
      id: 'apt-confirmed',
      clientName: 'Roberta Devides',
      serviceTitle: 'Pedicure Tradicional (Pé)',
      date: '2026-12-30',
      time: '09:00',
      status: 'confirmado',
      depositStatus: 'liquidado',
      depositAmount: 16,
      professionalId: 'angelica'
    },
    // Cancelado -> nunca aparece
    {
      id: 'apt-cancelled',
      clientName: 'Daniela Gomes',
      serviceTitle: 'Manicure e Pedicure Tradicional',
      date: '2026-12-30',
      time: '09:00',
      status: 'cancelado',
      depositAmount: 28,
      professionalId: 'prof-cibele-feria'
    }
  ];

  const allPending = getPendingPixGroups(appointments, [], [], 'all');
  assert.equal(allPending.length, 2);
  assert.deepEqual(extractPendingPixClientNames(allPending), ['Maria Fernanda', 'Camila Oliveira']);

  const cibeleOnly = getPendingPixGroups(appointments, [], [], 'prof-cibele-feria');
  assert.equal(cibeleOnly.length, 1);
  assert.deepEqual(extractPendingPixClientNames(cibeleOnly), ['Camila Oliveira']);

  assert.equal(formatPendingPixClientNamesSummary(['Maria Fernanda'], 2), 'Maria Fernanda');
  assert.equal(
    formatPendingPixClientNamesSummary(['Maria Fernanda', 'Camila Oliveira'], 2),
    'Maria Fernanda, Camila Oliveira'
  );
  assert.equal(
    formatPendingPixClientNamesSummary(['Maria Fernanda', 'Camila Oliveira', 'Ana Paula', 'Juliana Lima'], 2),
    'Maria Fernanda, Camila Oliveira +2'
  );
  assert.equal(formatPendingPixClientNamesSummary([], 2), '');
});

test('2. Wiring: nomes de clientes com Pix pendente são exibidos na Visão Geral, Menu Lateral, Agenda, Financeiro e Conciliação Pix', () => {
  const appSource = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  const sidebarSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'AdminSidebar.tsx'), 'utf8');
  const overviewSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'OverviewTab.tsx'), 'utf8');
  const calendarSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'CalendarTab.tsx'), 'utf8');
  const financialSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'FinancialTab.tsx'), 'utf8');
  const pixSource = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Admin', 'PixReconciliationTab.tsx'), 'utf8');

  assert.ok(appSource.includes('pendingPixClientNames={isProfessionalRestricted ? [] : pendingPixClientNames}'), 'App envia nomes pendentes ao AdminSidebar somente para a titular');
  assert.ok(sidebarSource.includes('pendingPixClientNames'), 'AdminSidebar exibe nomes das clientes com Pix pendente');
  assert.ok(overviewSource.includes('getPendingPixGroups(allAppointments'), 'OverviewTab lista todos os Pix pendentes >= 01/12/2026 com nome da cliente');
  assert.ok(overviewSource.includes('pendingPixNamesSummary'), 'KPI Sinais Pix Pendentes na Visão Geral exibe nome da cliente');
  assert.ok(calendarSource.includes('getPendingPixGroups(scopedAppointments'), 'CalendarTab respeita corte 01/12/2026 e exibe nomes clicáveis em Aguardando Pix');
  assert.ok(financialSource.includes('formatPendingPixClientNamesSummary'), 'FinancialTab exibe nomes das clientes no card Aguardando Conferência Pix');
  assert.ok(pixSource.includes('formatPendingPixClientNamesSummary'), 'PixReconciliationTab exibe nomes no resumo superior de Sinais Pendentes');
});
