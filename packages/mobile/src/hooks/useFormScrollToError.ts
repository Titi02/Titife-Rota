/**
 * Rota Mobile — Reusable Form Scroll-to-Error & Screen-Reader Announcement Hook
 *
 * Ensures submission and validation errors on scrollable forms are never hidden
 * above the current viewport, while announcing the error cleanly to screen readers.
 */

import React, { useCallback, useRef } from 'react';
import { AccessibilityInfo, ScrollView } from 'react-native';

export type ScrollViewRefInstance = React.ComponentRef<typeof ScrollView>;

export interface FormScrollToErrorHandle {
  scrollViewRef: React.RefObject<ScrollViewRefInstance | null>;
  registerFieldOffset: (fieldKey: string, y: number) => void;
  scrollToError: (options?: { fieldKey?: string; message?: string }) => void;
}

export function useFormScrollToError(): FormScrollToErrorHandle {
  const scrollViewRef = useRef<ScrollViewRefInstance | null>(null);
  const fieldOffsetsRef = useRef<Record<string, number>>({});

  const registerFieldOffset = useCallback((fieldKey: string, y: number) => {
    if (Number.isFinite(y)) {
      fieldOffsetsRef.current[fieldKey] = Math.max(0, y);
    }
  }, []);

  const scrollToError = useCallback(
    (options?: { fieldKey?: string; message?: string }) => {
      const targetY =
        options?.fieldKey && fieldOffsetsRef.current[options.fieldKey] !== undefined
          ? Math.max(0, fieldOffsetsRef.current[options.fieldKey] - 16)
          : 0;

      if (scrollViewRef.current && typeof scrollViewRef.current.scrollTo === 'function') {
        scrollViewRef.current.scrollTo({ y: targetY, animated: true });
      }

      if (
        options?.message &&
        typeof AccessibilityInfo?.announceForAccessibility === 'function'
      ) {
        AccessibilityInfo.announceForAccessibility(options.message);
      }
    },
    []
  );

  return {
    scrollViewRef,
    registerFieldOffset,
    scrollToError,
  };
}
