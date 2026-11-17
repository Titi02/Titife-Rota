/**
 * Rota Design System — Font Asset Map & Hydration Hook
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 5.1 & Section 5.3
 */

import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
} from '@expo-google-fonts/inter';

export const ROTA_FONT_MAP = {
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
} as const;

export function useRotaFonts(): {
  fontsLoaded: boolean;
  fontError: Error | null;
} {
  const [fontsLoaded, fontError] = useFonts(ROTA_FONT_MAP);
  return { fontsLoaded, fontError };
}

