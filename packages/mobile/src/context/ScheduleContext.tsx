/**
 * Rota Mobile — Schedule Context & Workspace State Preservation
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 & Section 12.1
 *
 * Scoped to the active team workspace shell. Preserves calendar position,
 * selected date, active filter, and loaded shifts across tab transitions
 * without keeping inactive tab screens mounted in the DOM.
 */

import React, { createContext, useContext, useState, ReactNode } from 'react';
import { Shift, ScheduleFilter, ScheduleViewMode } from '../types/schedule';

export interface ScheduleContextType {
  viewMode: ScheduleViewMode;
  setViewMode: (mode: ScheduleViewMode) => void;
  anchorDate: Date;
  setAnchorDate: (date: Date) => void;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;
  filter: ScheduleFilter;
  setFilter: (filter: ScheduleFilter) => void;
  shifts: Shift[];
  setShifts: (shifts: Shift[]) => void;
  isPreviewMode: boolean;
  setIsPreviewMode: (preview: boolean) => void;
  lastLoadedKey: string | null;
  setLastLoadedKey: (key: string | null) => void;
  resetScheduleState: () => void;
}

const ScheduleContext = createContext<ScheduleContextType | undefined>(undefined);

export const ScheduleProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('week');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [isPreviewMode, setIsPreviewMode] = useState<boolean>(false);
  const [lastLoadedKey, setLastLoadedKey] = useState<string | null>(null);

  const resetScheduleState = () => {
    const now = new Date();
    setViewMode('week');
    setAnchorDate(now);
    setSelectedDate(now);
    setFilter('all');
    setShifts([]);
    setIsPreviewMode(false);
    setLastLoadedKey(null);
  };

  return (
    <ScheduleContext.Provider
      value={{
        viewMode,
        setViewMode,
        anchorDate,
        setAnchorDate,
        selectedDate,
        setSelectedDate,
        filter,
        setFilter,
        shifts,
        setShifts,
        isPreviewMode,
        setIsPreviewMode,
        lastLoadedKey,
        setLastLoadedKey,
        resetScheduleState,
      }}
    >
      {children}
    </ScheduleContext.Provider>
  );
};

export const useSchedule = (): ScheduleContextType => {
  const context = useContext(ScheduleContext);
  if (!context) {
    throw new Error('useSchedule must be used within a ScheduleProvider');
  }
  return context;
};
