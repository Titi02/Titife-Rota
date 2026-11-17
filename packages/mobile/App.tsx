/**
 * Rota Mobile — Main Application Entry Point
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useEffect } from 'react';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { useRotaFonts } from './src/theme/fonts';
import { appQueryClient } from './src/state/queryClient';
import { AppNavigator } from './src/navigation/AppNavigator';

// Keep native splash screen visible until custom fonts & session hydration settle (ROTA_DESIGN_SYSTEM.md §5.3)
SplashScreen.preventAutoHideAsync().catch(() => {});

const RotaAppRoot: React.FC = () => {
  const { isDark } = useTheme();
  const { isSessionRestoring } = useAuth();
  const { fontsLoaded, fontError } = useRotaFonts();

  const fontsReady = fontsLoaded || Boolean(fontError);
  const appReady = fontsReady && !isSessionRestoring;

  useEffect(() => {
    if (appReady) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [appReady]);

  if (!fontsReady) {
    return null;
  }

  return (
    <>
      <ExpoStatusBar style={isDark ? 'light' : 'dark'} />
      <AppNavigator />
    </>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={appQueryClient}>
        <ThemeProvider>
          <AuthProvider>
            <RotaAppRoot />
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
