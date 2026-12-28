import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { Radius, Spacing } from '@/constants/Colors';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

interface ToastState {
  title: string;
  subtitle?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (toast: ToastState) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

/** #10 Emerald Check Snackbar — global floating feedback toast. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const isDark = useColorScheme() === 'dark';
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((next: ToastState) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast(next);
    timerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const toneColors = toast
    ? {
        success: {
          bg: isDark ? '#0B231B' : '#EBF8F4',
          border: '#10B981',
          accent: isDark ? '#34D399' : '#0B6B53',
          glyph: '✓',
        },
        error: {
          bg: isDark ? '#230D12' : '#FEECEC',
          border: '#F43F5E',
          accent: isDark ? '#FB7185' : '#B91C1C',
          glyph: '!',
        },
        warning: {
          bg: isDark ? '#241B0B' : '#FEF6E7',
          border: '#F59E0B',
          accent: isDark ? '#FBBF24' : '#B45309',
          glyph: '!',
        },
        info: {
          bg: isDark ? '#0E1B2E' : '#EFF6FF',
          border: '#3B82F6',
          accent: isDark ? '#60A5FA' : '#1D4ED8',
          glyph: 'i',
        },
      }[toast.tone]
    : null;

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && toneColors ? (
        <View pointerEvents="box-none" style={styles.overlay}>
          <Pressable
            onPress={() => setToast(null)}
            style={[
              styles.snackbar,
              {
                backgroundColor: toneColors.bg,
                borderColor: toneColors.border,
              },
            ]}>
            <View style={[styles.badge, { backgroundColor: toneColors.border }]}>
              <Text style={styles.badgeGlyph}>{toneColors.glyph}</Text>
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={[styles.title, { color: toneColors.accent }]}>
                {toast.title}
              </Text>
              {toast.subtitle ? (
                <Text
                  numberOfLines={2}
                  style={[styles.subtitle, { color: isDark ? '#D1D5DB' : '#374151' }]}>
                  {toast.subtitle}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.dismiss, { color: toneColors.accent }]}>OK</Text>
          </Pressable>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: Spacing.lg,
    right: Spacing.lg,
    bottom: 78,
    zIndex: 999,
  },
  snackbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 8,
  },
  badge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeGlyph: { color: '#052E1C', fontSize: 13, fontWeight: '900' },
  title: { fontSize: 14, fontWeight: '800' },
  subtitle: { fontSize: 12, lineHeight: 16 },
  dismiss: { fontSize: 12, fontWeight: '800', paddingHorizontal: 4 },
});
