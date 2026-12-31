import type { Appointment, FinishingAddon, Service } from '../types.ts';
import { isOnOrAfterAccountingCutoff } from './financialSummaryService.ts';
import type { AppointmentComboGroup } from './appointmentComboService.ts';
import { groupAppointmentsIntoCombos } from './appointmentComboService.ts';
import { filterAppointmentsByProfessional } from './professionalService.ts';

/**
 * Filtra e agrupa todos os agendamentos com sinal Pix pendente a partir da data oficial
 * de corte contábil (01/12/2026), excluindo cancelados, bloqueios e testes.
 */
export function getPendingPixGroups(
  appointments: Appointment[] = [],
  services: Service[] = [],
  addons: FinishingAddon[] = [],
  professionalFilter: string = 'all'
): AppointmentComboGroup[] {
  const scoped =
    !professionalFilter || professionalFilter === 'all'
      ? appointments
      : filterAppointmentsByProfessional(appointments, professionalFilter);

  const pendingItems = scoped.filter(a => {
    if (!a) return false;
    if (a.status === 'cancelado' || a.status === 'bloqueado' || a.status === 'teste_sistema') {
      return false;
    }
    if (!isOnOrAfterAccountingCutoff(a.date)) return false;
    const isConfirmed = a.status === 'confirmado' || a.status === 'concluido' || a.depositStatus === 'liquidado';
    if (isConfirmed) return false;
    return a.status === 'pendente_pix' || a.depositStatus === 'pendente';
  });

  return groupAppointmentsIntoCombos(pendingItems, services, addons);
}

/**
 * Extrai a lista única (preservando ordem cronológica) de nomes de clientes com Pix pendente.
 */
export function extractPendingPixClientNames(groups: AppointmentComboGroup[] = []): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const group of groups) {
    const clean = String(group?.clientName || '').trim();
    if (!clean) continue;
    const key = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(clean);
  }
  return names;
}

/**
 * Formata resumo curto dos nomes das clientes com Pix pendente para badges, KPIs e barra lateral.
 * Ex.: ["Maria Silva"] => "Maria Silva"
 * Ex.: ["Maria Silva", "Ana Costa", "Carla Dias"] com maxVisible=2 => "Maria Silva, Ana Costa +1"
 */
export function formatPendingPixClientNamesSummary(
  names: string[] = [],
  maxVisible: number = 2
): string {
  const clean = names.map(n => String(n || '').trim()).filter(Boolean);
  if (clean.length === 0) return '';
  const limit = Math.max(1, maxVisible);
  if (clean.length <= limit) return clean.join(', ');
  const shown = clean.slice(0, limit).join(', ');
  const extra = clean.length - limit;
  return `${shown} +${extra}`;
}
