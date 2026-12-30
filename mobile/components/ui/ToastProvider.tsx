import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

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

const TONE_PALETTE: Record<
  ToastTone,
  { bg: string; border: string; accent: string; badgeBg: string; glyph: string }
> = {
  success: {
    bg: '#E7F5F0',
    border: '#0B6B53',
    accent: '#0B6B53',
    badgeBg: '#0B6B53',
    glyph: '✓',
  },
  error: {
    bg: '#FEECEC',
    border: '#BE123C',
    accent: '#BE123C',
    badgeBg: '#BE123C',
    glyph: '!',
  },
  warning: {
    bg: '#FEF3E2',
    border: '#B45309',
    accent: '#B45309',
    badgeBg: '#B45309',
    glyph: '!',
  },
  info: {
    bg: '#EFF6FF',
    border: '#1D4ED8',
    accent: '#1D4ED8',
    badgeBg: '#1D4ED8',
    glyph: 'i',
  },
};

/** Global keyboard-aware floating feedback toast (success, error, warning, info). */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((next: ToastState) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast(next);
    const durationMs = next.tone === 'error' || next.tone === 'warning' ? 4200 : 3200;
    timerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const toneColors = toast ? TONE_PALETTE[toast.tone] : null;
  const bottomOffset = keyboardHeight > 0 ? keyboardHeight + Spacing.md : 78;

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && toneColors ? (
        <View
          pointerEvents="box-none"
          style={[styles.overlay, { bottom: bottomOffset }]}>
          <Pressable
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            accessibilityLabel={`${toast.title}${toast.subtitle ? `. ${toast.subtitle}` : ''}`}
            onPress={() => setToast(null)}
            style={[
              styles.snackbar,
              {
                backgroundColor: toneColors.bg,
                borderColor: toneColors.border,
              },
            ]}>
            <View style={[styles.badge, { backgroundColor: toneColors.badgeBg }]}>
              <Text style={styles.badgeGlyph}>{toneColors.glyph}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.title, { color: toneColors.accent }]}>
                {toast.title}
              </Text>
              {toast.subtitle ? (
                <Text
                  numberOfLines={3}
                  style={styles.subtitle}>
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
    zIndex: 9999,
    elevation: 16,
  },
  snackbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#141517',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 16,
  },
  badge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeGlyph: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  title: { fontSize: 14, fontWeight: '800' },
  subtitle: { fontSize: 12, lineHeight: 16, color: '#3F444D' },
  dismiss: { fontSize: 12, fontWeight: '800', paddingHorizontal: 4 },
});
