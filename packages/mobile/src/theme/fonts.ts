/**
 * Rota Design System, Font Asset Map & Hydration Hook
 * Authority: REDESIGN_HANDOFF.md section 4.3 (adds Plus Jakarta Sans 800)
 *
 * Uses direct per-weight subpath imports so Metro bundles ONLY the 7 active font
 * weights (~1.6 MB) instead of all 32 weights from the barrel entrypoints (~7.4 MB).
 */

import { useFonts } from 'expo-font';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';

export const ROTA_FONT_MAP = {
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_800ExtraBold,
} as const;

export function useRotaFonts(): {
  fontsLoaded: boolean;
  fontError: Error | null;
} {
  const [fontsLoaded, fontError] = useFonts(ROTA_FONT_MAP);
  return { fontsLoaded, fontError };
}

