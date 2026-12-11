import type { NavTab } from '../components/AppShell';

export function androidBackDestination(tab: NavTab, depositView: string | null, adminOpen = false) {
  if (tab === 'settings' && adminOpen) return 'settings';
  if (depositView !== null) return 'ledger';
  return tab === 'overview' ? 'exit' : 'overview';
}
