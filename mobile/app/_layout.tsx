import { useFonts } from 'expo-font';
import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import 'react-native-reanimated';

import { ToastProvider } from '@/components/ui';
import Colors from '@/constants/Colors';
import { LedgerProvider } from '@/src/state/LedgerContext';
import { SessionGate } from '@/src/auth/SessionGate';

const BaddiLightTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: Colors.light.tint,
    background: Colors.light.background,
    card: Colors.light.surface,
    text: Colors.light.text,
    border: Colors.light.border,
    notification: Colors.light.danger,
  },
};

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
  return (
    <SessionGate>
      <LedgerProvider>
        <ToastProvider>
          <ThemeProvider value={BaddiLightTheme}>
            <StatusBar style="dark" />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: Colors.light.surface },
                headerShadowVisible: false,
                headerTintColor: Colors.light.text,
                headerTitleStyle: {
                  color: Colors.light.text,
                  fontSize: 17,
                  fontWeight: '700',
                },
                contentStyle: { backgroundColor: Colors.light.background },
              }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="add-person" options={{ title: 'Add Person' }} />
              <Stack.Screen name="person/[id]" options={{ title: 'Person Detail' }} />
              <Stack.Screen name="add-loan" options={{ headerShown: false }} />
              <Stack.Screen name="record-payment" options={{ headerShown: false }} />
              <Stack.Screen name="loan/[id]" options={{ title: 'Loan Detail' }} />
              <Stack.Screen name="transactions" options={{ title: 'Transactions' }} />
              <Stack.Screen name="accounts" options={{ title: 'Balances' }} />
            </Stack>
          </ThemeProvider>
        </ToastProvider>
      </LedgerProvider>
    </SessionGate>
  );
}
