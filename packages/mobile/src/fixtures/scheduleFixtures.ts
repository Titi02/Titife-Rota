/**
 * Rota Mobile — Development-Only Preview Fixtures
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4
 * Invariant: Never enabled or bundled into production. Explicitly marked isFixture: true.
 */

import { Shift } from '../types/schedule';
import { formatDateKey } from '../utils/dateUtils';

// Global React Native __DEV__ flag declaration for TypeScript
declare const __DEV__: boolean;

/**
 * Returns development preview shifts anchored around the provided Monday date.
 * Strictly disabled in production builds.
 */
export function getDevPreviewShifts(
  mondayDate: Date,
  teamId: string,
  currentUserId: string = 'dev-user-1'
): Shift[] {
  // Production security invariant: return empty list if not running in development
  if (typeof __DEV__ !== 'undefined' && !__DEV__) {
    return [];
  }

  const makeIso = (dayOffset: number, startHour: number, endHour: number, endNextDay = false): { start: string; end: string } => {
    const start = new Date(
      mondayDate.getFullYear(),
      mondayDate.getMonth(),
      mondayDate.getDate() + dayOffset,
      startHour,
      0,
      0,
      0
    );
    const end = new Date(
      mondayDate.getFullYear(),
      mondayDate.getMonth(),
      mondayDate.getDate() + dayOffset + (endNextDay ? 1 : 0),
      endHour,
      0,
      0,
      0
    );
    return {
      start: start.toISOString(),
      end: end.toISOString(),
    };
  };

  const mon = makeIso(0, 8, 16);
  const monEve = makeIso(0, 16, 0, true);
  const tue = makeIso(1, 10, 18);
  const wed = makeIso(2, 12, 20);
  const thu = makeIso(3, 14, 22);
  const fri = makeIso(4, 17, 1, true);
  const sat = makeIso(5, 9, 15);

  return [
    {
      id: 'fix-shift-01',
      teamId,
      assigneeUserId: currentUserId,
      assigneeName: 'Alex Mercer (You)',
      role: 'STAFF',
      startsAt: mon.start,
      endsAt: mon.end,
      title: 'Morning Floor Service',
      notes: 'Station: Section A. Opening checklist and setup required before 08:30.',
      station: 'Dining Floor',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-02',
      teamId,
      assigneeUserId: 'dev-user-2',
      assigneeName: 'Amara Okafor',
      role: 'STAFF',
      startsAt: monEve.start,
      endsAt: monEve.end,
      title: 'Closing Bar Shift',
      notes: 'Station: Main Bar. Stock bottles and complete register reconciliation.',
      station: 'Main Bar',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-03',
      teamId,
      assigneeUserId: 'dev-user-3',
      assigneeName: 'David Chen',
      role: 'MANAGER',
      startsAt: tue.start,
      endsAt: tue.end,
      title: 'Day Supervisory Shift',
      notes: 'Mid-day shift handoff and weekly inventory count review.',
      station: 'Management',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-04',
      teamId,
      assigneeUserId: currentUserId,
      assigneeName: 'Alex Mercer (You)',
      role: 'STAFF',
      startsAt: wed.start,
      endsAt: wed.end,
      title: 'Mid-Day Service',
      notes: 'Cover patio tables 12 through 18 during lunch rush.',
      station: 'Patio Station',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-05',
      teamId,
      assigneeUserId: 'dev-user-4',
      assigneeName: 'Sarah Jenkins',
      role: 'STAFF',
      startsAt: thu.start,
      endsAt: thu.end,
      title: 'Dinner Prep & Service',
      notes: 'Assist expediter with order flow during dinner peak.',
      station: 'Kitchen Line',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-06',
      teamId,
      assigneeUserId: currentUserId,
      assigneeName: 'Alex Mercer (You)',
      role: 'STAFF',
      startsAt: fri.start,
      endsAt: fri.end,
      title: 'Friday Late Rush',
      notes: 'Lead evening closing team and lock doors at 01:00.',
      station: 'Dining Floor',
      version: 1,
      isFixture: true,
    },
    {
      id: 'fix-shift-07',
      teamId,
      assigneeUserId: 'dev-user-5',
      assigneeName: 'Marcus Vance',
      role: 'STAFF',
      startsAt: sat.start,
      endsAt: sat.end,
      title: 'Weekend Brunch Line',
      notes: 'High-volume brunch prep starting promptly at 09:00.',
      station: 'Brunch Station',
      version: 1,
      isFixture: true,
    },
  ];
}
