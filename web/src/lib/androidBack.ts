import type { NavTab } from '../components/AppShell';

export function androidBackDestination(tab: NavTab, depositView: string | null) {
  if (depositView !== null) return 'ledger';
  return tab === 'overview' ? 'exit' : 'overview';
}
