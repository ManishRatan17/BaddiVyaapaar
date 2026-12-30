import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import 'react-native-reanimated';

import { ToastProvider } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import { LedgerProvider } from '@/src/state/LedgerContext';
import { SessionGate } from '@/src/auth/SessionGate';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  anchor: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return <RootLayoutNav />;
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();

  return (
    <SessionGate>
      <LedgerProvider>
        <ToastProvider>
          <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
            <Stack>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="add-person" options={{ title: 'Add Person' }} />
              <Stack.Screen name="person/[id]" options={{ title: 'Person Detail' }} />
              <Stack.Screen name="add-loan" options={{ headerShown: false }} />
              <Stack.Screen name="voice-draft" options={{ title: 'Voice Entry (Draft)' }} />
              <Stack.Screen name="loan/[id]" options={{ title: 'Loan Detail' }} />
              <Stack.Screen name="transactions" options={{ title: 'Transaction Log' }} />
              <Stack.Screen name="accounts" options={{ title: 'Accounts & Balances' }} />
            </Stack>
          </ThemeProvider>
        </ToastProvider>
      </LedgerProvider>
    </SessionGate>
  );
}
