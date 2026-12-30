import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createMemorySessionStore, type SessionStore, type AuthUser } from './sessionStore';
import { createSessionClient } from './sessionClient';

export const apiBase = (process.env.EXPO_PUBLIC_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
const key = 'baddi.auth.v1';
const store: SessionStore =
  Platform.OS === 'web'
    ? createMemorySessionStore()
    : {
        async getSession() {
          const raw = await SecureStore.getItemAsync(key);
          if (!raw) return null;
          const saved = JSON.parse(raw);
          return saved.origin === apiBase ? saved.session : null;
        },
        async saveSession(session) {
          await SecureStore.setItemAsync(key, JSON.stringify({ origin: apiBase, session }), {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          });
        },
        async clearSession() {
          await SecureStore.deleteItemAsync(key);
        },
      };
const Context = createContext<{
  user: AuthUser;
  getToken: (rejected?: string) => Promise<string>;
  logout: () => Promise<void>;
} | null>(null);
export function useSession() {
  const session = useContext(Context);
  if (!session) throw Error('Sign-in required');
  return session;
}
export function SessionGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>();
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const client = useMemo(() => createSessionClient(apiBase, store, setUser), []);
  const secure = apiBase.startsWith('https://') || (__DEV__ && apiBase.startsWith('http://'));
  useEffect(() => {
    if (!secure) {
      setUser(null);
      return;
    }
    client.restore().catch(() => {
      setUser(null);
      setMessage('Could not restore the session. Sign in again.');
    });
  }, [client, secure]);
  const session = useMemo(
    () =>
      user
        ? {
            user,
            getToken: (rejected?: string) => client.token(user.id, rejected),
            logout: async () => {
              setBusy(true);
              setMessage('');
              setCreating(false);
              try {
                await client.logout();
              } catch {
                setMessage(
                  'Signed out on this device. Server revocation could not be confirmed.',
                );
              } finally {
                setBusy(false);
              }
            },
          }
        : null,
    [user, client],
  );
  if (user === undefined)
    return (
      <View style={styles.page}>
        <ActivityIndicator size="large" />
      </View>
    );
  if (session)
    return (
      <Context.Provider key={session.user.id} value={session}>
        {children}
      </Context.Provider>
    );
  const submit = async () => {
    if (!secure || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await client.enter(creating ? 'register' : 'login', email, password);
      setPassword('');
      setEmail('');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <View style={styles.card}>
          <Text style={styles.brand}>BaddiVyaapaar</Text>
          <Text style={styles.title}>
            {creating ? 'Create your account' : 'Sign in to your ledger'}
          </Text>
          <Text style={styles.label}>Email address</Text>
          <TextInput
            style={styles.field}
            autoComplete="email"
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            accessibilityLabel="Email address"
          />
          <Text style={styles.label}>Password · 12–256 characters</Text>
          <TextInput
            style={styles.field}
            secureTextEntry
            autoComplete={creating ? 'new-password' : 'current-password'}
            value={password}
            onChangeText={setPassword}
            accessibilityLabel="Password"
            onSubmitEditing={submit}
          />
          {!secure || message ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {secure ? message : 'Configure a secure API address before signing in.'}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={!secure || busy}
            style={styles.button}
            onPress={submit}
          >
            {busy ? (
              <ActivityIndicator color="white" />
            ) : (
              <Text style={styles.buttonText}>{creating ? 'Create account' : 'Sign in'}</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              setCreating(!creating);
              setMessage('');
              setPassword('');
            }}
          >
            <Text style={styles.link}>
              {creating ? 'Already registered? Sign in' : 'New here? Create an account'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', backgroundColor: '#eff6f4', padding: 22 },
  card: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 460,
    padding: 24,
    backgroundColor: 'white',
    borderRadius: 22,
  },
  brand: { fontWeight: '800', fontSize: 17, color: '#046851', marginBottom: 24 },
  title: { fontSize: 26, fontWeight: '700', color: '#132f2c', marginBottom: 10 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 18, color: '#374e4c' },
  field: {
    borderWidth: 1,
    borderColor: '#98b4af',
    padding: 12,
    borderRadius: 10,
    color: '#132f2c',
    fontSize: 16,
    marginTop: 7,
  },
  error: { color: '#a61f29', marginTop: 12 },
  button: { backgroundColor: '#046851', padding: 16, borderRadius: 12, marginTop: 22 },
  buttonText: { color: 'white', textAlign: 'center', fontWeight: '700', fontSize: 16 },
  link: {
    textAlign: 'center',
    color: '#046851',
    paddingTop: 22,
    paddingBottom: 8,
    fontWeight: '600',
  },
});
