/**
 * Rota UI Component, SegmentedTabsLink
 * The Day / Week / Month control on Schedule. It switches ScheduleContext.viewMode in place;
 * there are no separate routes (REDESIGN_HANDOFF.md section 6). Visually the SegmentedControl.
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference Schedule, ScheduleWeek, ScheduleMonth
 */

import React from 'react';
import { ViewStyle } from 'react-native';
import { ScheduleViewMode } from '../../types/schedule';
import { strings } from '../../strings/en';
import { SegmentedControl } from './SegmentedControl';

export interface SegmentedTabsLinkProps {
  value: ScheduleViewMode;
  onChange: (mode: ScheduleViewMode) => void;
  style?: ViewStyle;
}

const OPTIONS: Array<{ value: ScheduleViewMode; label: string }> = [
  { value: 'day', label: strings.ui.viewDay },
  { value: 'week', label: strings.ui.viewWeek },
  { value: 'month', label: strings.ui.viewMonth },
];

export const SegmentedTabsLink: React.FC<SegmentedTabsLinkProps> = ({ value, onChange, style }) => (
  <SegmentedControl
    options={OPTIONS}
    value={value}
    onChange={onChange}
    accessibilityLabel={strings.ui.scheduleViewLabel}
    style={style}
  />
);
