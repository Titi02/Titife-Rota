import { strings } from '../strings/en';

export type TabIdentifier = 'schedule' | 'activity' | 'swaps' | 'team' | 'settings';

export interface TabItem {
  id: TabIdentifier;
  label: string;
  iconSymbol: string;
  badgeCount?: number;
}

export const TABS: TabItem[] = [
  { id: 'schedule', label: strings.tabs.schedule, iconSymbol: 'calendar' },
  { id: 'activity', label: strings.tabs.activity, iconSymbol: 'activity' },
  { id: 'swaps', label: strings.tabs.swaps, iconSymbol: 'swaps' },
  { id: 'team', label: strings.tabs.team, iconSymbol: 'users' },
  { id: 'settings', label: strings.tabs.settings, iconSymbol: 'settings' },
];

