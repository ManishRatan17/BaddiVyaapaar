import { SymbolView } from 'expo-symbols';
import { Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { Radius, Spacing } from '@/constants/Colors';
import { usePalette } from './usePalette';

/** #01 Minimal Center Card — used when a Loan or Person record cannot be found. */
export function NotFoundCard({
  title,
  description,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: {
  title: string;
  description: string;
  primaryLabel: string;
  onPrimary: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  const palette = usePalette();
  return (
    <View style={[styles.centerWrap, { backgroundColor: palette.background }]}>
      <View
        style={[
          styles.notFoundCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <View style={[styles.searchCircle, { backgroundColor: palette.surfaceSubtle }]}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            tintColor={palette.textSecondary}
            size={22}
          />
        </View>
        <Text style={[styles.notFoundTitle, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.notFoundDesc, { color: palette.textMuted }]}>
          {description}
        </Text>
        <View style={styles.notFoundBtns}>
          <Pressable
            onPress={onPrimary}
            style={[styles.nfPrimary, { backgroundColor: palette.text }]}>
            <Text style={[styles.nfPrimaryText, { color: palette.card }]}>
              {primaryLabel}
            </Text>
          </Pressable>
          {secondaryLabel && onSecondary ? (
            <Pressable
              onPress={onSecondary}
              style={[styles.nfSecondary, { borderColor: palette.borderStrong }]}>
              <Text style={[styles.nfSecondaryText, { color: palette.text }]}>
                {secondaryLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** #03 Locked Shield Modal — strictly blocks deleting a person with dues/active loans. */
export function LockedActionModal({
  visible,
  title,
  message,
  actionLabel = 'Got It',
  onClose,
}: {
  visible: boolean;
  title: string;
  message: string;
  actionLabel?: string;
  onClose: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const dangerAccent = isDark ? '#F43F5E' : '#DC2626';
  const dangerBg = isDark ? 'rgba(244, 63, 94, 0.14)' : '#FEECEC';
  const dangerBorder = isDark ? 'rgba(244, 63, 94, 0.4)' : '#FCA5A5';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.lockedCard,
            {
              backgroundColor: isDark ? '#141117' : palette.card,
              borderColor: dangerBorder,
            },
          ]}>
          <View style={[styles.lockCircle, { backgroundColor: dangerBg }]}>
            <SymbolView
              name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
              tintColor={dangerAccent}
              size={22}
            />
          </View>
          <Text style={[styles.lockedTitle, { color: palette.text }]}>{title}</Text>
          <Text style={[styles.lockedMessage, { color: palette.textMuted }]}>
            {message}
          </Text>
          <Pressable
            onPress={onClose}
            style={[styles.lockedBtn, { backgroundColor: dangerAccent }]}>
            <Text style={styles.lockedBtnText}>{actionLabel}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** #04 Ghost Pill Toast — compact inline notice with optional action pill (e.g. + Add Person). */
export function GhostPillNotice({
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  title: string;
  subtitle: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  return (
    <View
      style={[
        styles.ghostPill,
        {
          backgroundColor: isDark ? '#141920' : palette.card,
          borderColor: palette.border,
        },
      ]}>
      <View style={[styles.ghostIcon, { backgroundColor: palette.surfaceSubtle }]}>
        <SymbolView
          name={{ ios: 'person.slash', android: 'person_off', web: 'person_off' }}
          tintColor={palette.textMuted}
          size={16}
        />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.ghostTitle, { color: palette.text }]}>{title}</Text>
        <Text numberOfLines={1} style={[styles.ghostSub, { color: palette.textMuted }]}>
          {subtitle}
        </Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={[styles.ghostBtn, { backgroundColor: '#10B981' }]}>
          <Text style={styles.ghostBtnText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #09 Amber Soft Inline Strip / #18 Info Tip Callout */
export function InlineBanner({
  tone,
  title,
  message,
  actionLabel,
  onAction,
}: {
  tone: 'warning' | 'info' | 'danger' | 'success';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';

  const styleMap = {
    warning: {
      bg: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FEF6E7',
      border: isDark ? 'rgba(245, 158, 11, 0.45)' : '#F6D393',
      accent: isDark ? '#FBBF24' : '#B45309',
    },
    info: {
      bg: isDark ? 'rgba(59, 130, 246, 0.12)' : '#EFF6FF',
      border: isDark ? 'rgba(59, 130, 246, 0.4)' : '#BFDBFE',
      accent: isDark ? '#60A5FA' : '#1D4ED8',
    },
    danger: {
      bg: isDark ? 'rgba(244, 63, 94, 0.12)' : '#FEECEC',
      border: isDark ? 'rgba(244, 63, 94, 0.45)' : '#FCA5A5',
      accent: isDark ? '#FB7185' : '#B91C1C',
    },
    success: {
      bg: isDark ? 'rgba(16, 185, 129, 0.12)' : '#EBF8F4',
      border: isDark ? 'rgba(16, 185, 129, 0.45)' : '#A7F3D0',
      accent: isDark ? '#34D399' : '#0B6B53',
    },
  }[tone];

  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: styleMap.bg, borderColor: styleMap.border },
      ]}>
      <View style={[styles.bannerDot, { backgroundColor: styleMap.accent }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.bannerTitle, { color: styleMap.accent }]}>{title}</Text>
        <Text style={[styles.bannerMessage, { color: palette.textSecondary }]}>
          {message}
        </Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={[styles.bannerAction, { color: styleMap.accent }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #15 Validation Summary Box — displays multiple form errors cleanly in one card. */
export function ValidationSummary({ errors }: { errors: readonly string[] }) {
  const isDark = useColorScheme() === 'dark';
  if (errors.length === 0) return null;
  const fg = isDark ? '#FB7185' : '#B91C1C';
  const bg = isDark ? 'rgba(244, 63, 94, 0.1)' : '#FEECEC';
  const border = isDark ? 'rgba(244, 63, 94, 0.4)' : '#FCA5A5';

  return (
    <View style={[styles.validationBox, { backgroundColor: bg, borderColor: border }]}>
      <Text style={[styles.validationTitle, { color: fg }]}>
        Please fix {errors.length} {errors.length === 1 ? 'issue' : 'issues'}
      </Text>
      {errors.map((err, i) => (
        <Text key={`${i}-${err}`} style={[styles.validationItem, { color: fg }]}>
          • {err}
        </Text>
      ))}
    </View>
  );
}

/** #16 Payment Recorded Ticket — crisp inline confirmation with Share Receipt action. */
export function PaymentReceiptCard({
  amountText,
  subtitle,
  shareText,
  onDismiss,
}: {
  amountText: string;
  subtitle: string;
  shareText: string;
  onDismiss: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#34D399' : '#0B6B53';
  const bg = isDark ? 'rgba(16, 185, 129, 0.12)' : '#EBF8F4';
  const border = isDark ? 'rgba(16, 185, 129, 0.4)' : '#A7F3D0';

  return (
    <View style={[styles.receiptCard, { backgroundColor: bg, borderColor: border }]}>
      <View style={styles.receiptTop}>
        <Text style={[styles.receiptBadge, { color: accent }]}>✓ Payment Recorded</Text>
        <Text style={[styles.receiptAmount, { color: palette.text }]}>{amountText}</Text>
      </View>
      <View style={[styles.receiptDivider, { backgroundColor: border }]} />
      <View style={styles.receiptBottom}>
        <Text style={[styles.receiptSub, { color: palette.textSecondary }]}>
          {subtitle}
        </Text>
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <Pressable onPress={() => Share.share({ message: shareText })}>
            <Text style={[styles.receiptLink, { color: accent }]}>Share Receipt</Text>
          </Pressable>
          <Pressable onPress={onDismiss}>
            <Text style={[styles.receiptLink, { color: palette.textMuted }]}>Dismiss</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** #13 Search Zero-Match Card — clean empty state with active filter pill & Clear button. */
export function SearchZeroMatchCard({
  filterLabel,
  onClear,
}: {
  filterLabel: string;
  onClear: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  return (
    <View
      style={[
        styles.zeroCard,
        { backgroundColor: palette.card, borderColor: palette.border },
      ]}>
      <View style={[styles.filterPill, { backgroundColor: palette.surfaceSubtle }]}>
        <Text style={[styles.filterPillText, { color: palette.textSecondary }]}>
          Filter: {filterLabel}
        </Text>
      </View>
      <Text style={[styles.zeroTitle, { color: palette.text }]}>
        No Matching Results
      </Text>
      <Text style={[styles.zeroDesc, { color: palette.textMuted }]}>
        Try clearing filters or searching by a different name, UTR, or payment mode.
      </Text>
      <Pressable
        onPress={onClear}
        style={[
          styles.clearBtn,
          {
            backgroundColor: isDark ? 'rgba(59, 130, 246, 0.16)' : palette.infoBg,
            borderColor: palette.info,
          },
        ]}>
        <Text style={[styles.clearBtnText, { color: palette.info }]}>
          Clear Filters
        </Text>
      </Pressable>
    </View>
  );
}

/** #02 Danger Left-Border Strip — blocked/error card with inline action buttons. */
export function DangerLeftBorderCard({
  title,
  message,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: {
  title: string;
  message: string;
  primaryLabel?: string;
  onPrimary?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#F43F5E' : '#DC2626';
  const bg = isDark ? 'rgba(244, 63, 94, 0.08)' : '#FEF2F2';
  const border = isDark ? 'rgba(244, 63, 94, 0.28)' : '#FECACA';

  return (
    <View
      style={[
        styles.leftBorderCard,
        { backgroundColor: bg, borderColor: border, borderLeftColor: accent },
      ]}>
      <Text style={[styles.leftBorderTitle, { color: accent }]}>△ {title}</Text>
      <Text style={[styles.bannerMessage, { color: palette.textSecondary }]}>
        {message}
      </Text>
      {(primaryLabel && onPrimary) || (secondaryLabel && onSecondary) ? (
        <View style={styles.leftBorderActions}>
          {primaryLabel && onPrimary ? (
            <Pressable
              onPress={onPrimary}
              style={[styles.miniDangerBtn, { backgroundColor: accent }]}>
              <Text style={styles.miniDangerBtnText}>{primaryLabel}</Text>
            </Pressable>
          ) : null}
          {secondaryLabel && onSecondary ? (
            <Pressable onPress={onSecondary} style={styles.miniCancelBtn}>
              <Text style={[styles.miniCancelText, { color: palette.textMuted }]}>
                {secondaryLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** #05 Destructive Confirm Box — sleek replacement for OS Alert.alert confirmations. */
export function ConfirmDialogModal({
  visible,
  title,
  message,
  cancelLabel = 'Cancel',
  confirmLabel = 'Confirm',
  tone = 'danger',
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  message: string;
  cancelLabel?: string;
  confirmLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent =
    tone === 'danger'
      ? isDark
        ? '#F43F5E'
        : '#DC2626'
      : tone === 'warning'
        ? isDark
          ? '#FBBF24'
          : '#B45309'
        : '#10B981';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.modalBackdrop} onPress={onCancel}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.confirmCard,
            {
              backgroundColor: isDark ? '#141920' : palette.card,
              borderColor: isDark ? '#26303D' : palette.border,
            },
          ]}>
          <View style={styles.confirmHeader}>
            <View
              style={[
                styles.confirmIcon,
                {
                  backgroundColor:
                    tone === 'danger'
                      ? isDark
                        ? 'rgba(244,63,94,0.16)'
                        : '#FEECEC'
                      : isDark
                        ? 'rgba(245,158,11,0.16)'
                        : '#FEF6E7',
                },
              ]}>
              <Text style={{ color: accent, fontSize: 16, fontWeight: '800' }}>!</Text>
            </View>
            <Text style={[styles.confirmTitle, { color: palette.text }]}>{title}</Text>
          </View>
          <Text style={[styles.confirmMessage, { color: palette.textMuted }]}>
            {message}
          </Text>
          <View style={styles.confirmBtns}>
            <Pressable
              onPress={onCancel}
              style={[
                styles.confirmCancel,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
              ]}>
              <Text style={[styles.confirmCancelText, { color: palette.text }]}>
                {cancelLabel}
              </Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              style={[styles.confirmAction, { backgroundColor: accent }]}>
              <Text style={styles.confirmActionText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** #06 Top Accent Strip Banner */
export function TopAccentBanner({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#F43F5E' : '#DC2626';
  return (
    <View
      style={[
        styles.topAccentCard,
        {
          backgroundColor: isDark ? '#141920' : palette.card,
          borderColor: palette.border,
          borderTopColor: accent,
        },
      ]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.topAccentTitle, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>{message}</Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={[styles.topAccentBtn, { borderColor: accent }]}>
          <Text style={[styles.topAccentBtnText, { color: accent }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #07 Dashed Empty State */
export function DashedEmptyCard({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#34D399' : '#0B6B53';
  return (
    <View
      style={[
        styles.dashedCard,
        {
          backgroundColor: isDark ? 'rgba(20,25,32,0.7)' : palette.card,
          borderColor: isDark ? '#334155' : palette.borderStrong,
        },
      ]}>
      <Text style={{ fontSize: 20 }}>✦</Text>
      <Text style={[styles.zeroTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.zeroDesc, { color: palette.textMuted }]}>{description}</Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={[
            styles.dashedBtn,
            { backgroundColor: palette.tintSoft, borderColor: accent },
          ]}>
          <Text style={[styles.clearBtnText, { color: accent }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #08 Big 404 Code Badge Card */
export function ErrorCodeBadgeCard({
  code = '404',
  title,
  description,
  actionLabel,
  onAction,
}: {
  code?: string;
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#34D399' : '#0B6B53';
  return (
    <View style={[styles.centerWrap, { backgroundColor: palette.background }]}>
      <View
        style={[
          styles.codeCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.bigCode, { color: palette.textMuted }]}>{code}</Text>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[styles.zeroTitle, { color: palette.text }]}>{title}</Text>
          <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>
            {description}
          </Text>
          <Pressable onPress={onAction} style={{ marginTop: 4 }}>
            <Text style={{ color: accent, fontWeight: '700', fontSize: 13 }}>
              {actionLabel} →
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** #11 Offline / Retry Banner */
export function OfflineRetryBanner({
  title = 'Sync Failed — Offline',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const fg = isDark ? '#FB7185' : '#B91C1C';
  return (
    <View
      style={[
        styles.offlineCard,
        {
          backgroundColor: isDark ? '#141920' : palette.card,
          borderColor: palette.border,
        },
      ]}>
      <Text style={[styles.offlineEyebrow, { color: fg }]}>● Offline</Text>
      <Text style={[styles.topAccentTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>{message}</Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          style={[
            styles.retryBtn,
            { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong },
          ]}>
          <Text style={[styles.retryBtnText, { color: palette.text }]}>Retry Now</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #12 Restricted Access Card */
export function RestrictedCard({
  badge = 'ACCESS RESTRICTED',
  title,
  message,
  actionLabel,
  onAction,
}: {
  badge?: string;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#F43F5E' : '#DC2626';
  return (
    <View
      style={[
        styles.restrictedCard,
        {
          backgroundColor: isDark ? '#1A0F13' : '#FEF2F2',
          borderColor: isDark ? 'rgba(244,63,94,0.4)' : '#FECACA',
        },
      ]}>
      <Text style={[styles.offlineEyebrow, { color: accent }]}>{badge}</Text>
      <Text style={[styles.lockedTitle, { color: palette.text, textAlign: 'left' }]}>
        {title}
      </Text>
      <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>{message}</Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={[styles.topAccentBtn, { borderColor: accent, alignSelf: 'flex-start' }]}>
          <Text style={[styles.topAccentBtnText, { color: accent }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** #14 Session Timeout Bar */
export function SessionTimeoutBar({
  remainingText,
  progressPct,
  onStaySignedIn,
}: {
  remainingText: string;
  progressPct: number;
  onStaySignedIn: () => void;
}) {
  const isDark = useColorScheme() === 'dark';
  const amber = '#F59E0B';
  return (
    <View
      style={[
        styles.timeoutCard,
        {
          backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FEF6E7',
          borderColor: amber,
        },
      ]}>
      <View style={styles.receiptTop}>
        <Text style={[styles.bannerTitle, { color: amber }]}>Session Expiring Soon</Text>
        <Text style={[styles.timeoutCode, { color: amber }]}>{remainingText}</Text>
      </View>
      <View style={styles.timeoutTrack}>
        <View
          style={[
            styles.timeoutFill,
            { width: `${Math.max(0, Math.min(100, progressPct))}%`, backgroundColor: amber },
          ]}
        />
      </View>
      <Pressable onPress={onStaySignedIn} style={[styles.stayBtn, { backgroundColor: amber }]}>
        <Text style={styles.stayBtnText}>Stay Signed In</Text>
      </Pressable>
    </View>
  );
}

/** #17 Compact Bottom Sheet — Unsaved Changes confirmation. */
export function UnsavedChangesSheet({
  visible,
  message = 'You have unsaved changes. Leave without saving?',
  onDiscard,
  onKeepEditing,
}: {
  visible: boolean;
  message?: string;
  onDiscard: () => void;
  onKeepEditing: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const danger = isDark ? '#F43F5E' : '#DC2626';
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onKeepEditing}>
      <Pressable style={styles.sheetBackdrop} onPress={onKeepEditing}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.unsavedSheet,
            {
              backgroundColor: isDark ? '#141920' : palette.card,
              borderColor: palette.border,
            },
          ]}>
          <Text style={[styles.lockedTitle, { color: palette.text }]}>Unsaved Changes</Text>
          <Text style={[styles.lockedMessage, { color: palette.textMuted }]}>{message}</Text>
          <Pressable
            onPress={onDiscard}
            style={[
              styles.sheetDiscardBtn,
              { borderColor: danger, backgroundColor: isDark ? 'rgba(244,63,94,0.1)' : '#FEECEC' },
            ]}>
            <Text style={[styles.sheetDiscardText, { color: danger }]}>Discard</Text>
          </Pressable>
          <Pressable
            onPress={onKeepEditing}
            style={[styles.sheetKeepBtn, { backgroundColor: palette.surfaceSubtle }]}>
            <Text style={[styles.sheetKeepText, { color: palette.text }]}>Keep Editing</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** #19 System Error Reference Card */
export function ExportErrorCard({
  title,
  message,
  errorCode,
  onAction,
  actionLabel = 'Share Code',
}: {
  title: string;
  message: string;
  errorCode: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const fg = isDark ? '#FB7185' : '#B91C1C';
  return (
    <View
      style={[
        styles.offlineCard,
        { backgroundColor: isDark ? '#141920' : palette.card, borderColor: palette.border },
      ]}>
      <Text style={[styles.topAccentTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>{message}</Text>
      <View
        style={[
          styles.errorCodeRow,
          { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
        ]}>
        <Text style={[styles.errorCodeText, { color: fg }]}>{errorCode}</Text>
        <Pressable
          onPress={
            onAction ??
            (() => Share.share({ message: `${title} (${errorCode})` }))
          }>
          <Text style={[styles.receiptLink, { color: palette.textSecondary }]}>
            {actionLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** #20 Overdue Alert Banner */
export function OverdueAlertBanner({
  count,
  totalAmountText,
  onPress,
}: {
  count: number;
  totalAmountText: string;
  onPress?: () => void;
}) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const accent = isDark ? '#FB7185' : '#B91C1C';
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.overdueBanner,
        {
          backgroundColor: isDark ? 'rgba(244,63,94,0.12)' : '#FEF2F2',
          borderColor: isDark ? 'rgba(244,63,94,0.4)' : '#FCA5A5',
        },
      ]}>
      <View style={styles.receiptTop}>
        <Text style={[styles.offlineEyebrow, { color: accent }]}>URGENT</Text>
        <Text style={[styles.receiptAmount, { color: accent }]}>{totalAmountText}</Text>
      </View>
      <Text style={[styles.topAccentTitle, { color: palette.text }]}>
        {count} {count === 1 ? 'Loan Is' : 'Loans Are'} Overdue
      </Text>
      <Text style={[styles.bannerMessage, { color: palette.textMuted }]}>
        Tap to inspect and record repayment or follow up.
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  centerWrap: { flex: 1, justifyContent: 'center', padding: Spacing.xl },
  notFoundCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: Spacing.md,
  },
  searchCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFoundTitle: { fontSize: 18, fontWeight: '800' },
  notFoundDesc: { fontSize: 13, lineHeight: 19, textAlign: 'center', maxWidth: 260 },
  notFoundBtns: { flexDirection: 'row', gap: Spacing.sm, marginTop: 4 },
  nfPrimary: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: Radius.md,
  },
  nfPrimaryText: { fontSize: 13, fontWeight: '700' },
  nfSecondary: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  nfSecondaryText: { fontSize: 13, fontWeight: '600' },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  lockedCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: Spacing.md,
  },
  lockCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedTitle: { fontSize: 19, fontWeight: '800', textAlign: 'center' },
  lockedMessage: { fontSize: 13, lineHeight: 20, textAlign: 'center' },
  lockedBtn: {
    alignSelf: 'stretch',
    minHeight: 46,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  lockedBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },

  ghostPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: 10,
  },
  ghostIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostTitle: { fontSize: 13, fontWeight: '700' },
  ghostSub: { fontSize: 11 },
  ghostBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radius.pill,
  },
  ghostBtnText: { color: '#052E1C', fontSize: 12, fontWeight: '800' },

  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
  },
  bannerDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  bannerTitle: { fontSize: 13, fontWeight: '700' },
  bannerMessage: { fontSize: 12, lineHeight: 17 },
  bannerAction: { fontSize: 12, fontWeight: '800', marginLeft: 8, marginTop: 2 },

  validationBox: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 4,
  },
  validationTitle: { fontSize: 13, fontWeight: '800', marginBottom: 2 },
  validationItem: { fontSize: 12, lineHeight: 18, fontWeight: '500' },

  receiptCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 8,
  },
  receiptTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  receiptBadge: { fontSize: 13, fontWeight: '800' },
  receiptAmount: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  receiptDivider: { height: 1, opacity: 0.6 },
  receiptBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  receiptSub: { fontSize: 11, flex: 1 },
  receiptLink: { fontSize: 12, fontWeight: '700' },

  zeroCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: 10,
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.pill,
  },
  filterPillText: { fontSize: 11, fontWeight: '600' },
  zeroTitle: { fontSize: 17, fontWeight: '800' },
  zeroDesc: { fontSize: 13, lineHeight: 19, textAlign: 'center', maxWidth: 260 },
  clearBtn: {
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  clearBtnText: { fontSize: 13, fontWeight: '700' },

  // #02 Left Border Strip
  leftBorderCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderLeftWidth: 4,
    padding: Spacing.md,
    gap: 6,
  },
  leftBorderTitle: { fontSize: 14, fontWeight: '800' },
  leftBorderActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  miniDangerBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.sm },
  miniDangerBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  miniCancelBtn: { paddingHorizontal: 8, paddingVertical: 7 },
  miniCancelText: { fontSize: 12, fontWeight: '600' },

  // #05 Confirm Dialog
  confirmCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  confirmHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  confirmIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: { fontSize: 17, fontWeight: '800', flex: 1 },
  confirmMessage: { fontSize: 13, lineHeight: 19 },
  confirmBtns: { flexDirection: 'row', gap: Spacing.sm, marginTop: 4 },
  confirmCancel: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelText: { fontSize: 13, fontWeight: '700' },
  confirmAction: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmActionText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },

  // #06 Top Accent Strip
  topAccentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderTopWidth: 3,
    padding: Spacing.md,
  },
  topAccentTitle: { fontSize: 14, fontWeight: '700' },
  topAccentBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  topAccentBtnText: { fontSize: 12, fontWeight: '700' },

  // #07 Dashed Empty
  dashedCard: {
    borderRadius: Radius.xl,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: 8,
  },
  dashedBtn: {
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: Radius.md,
    borderWidth: 1,
  },

  // #08 404 Code Badge
  codeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.xl,
  },
  bigCode: { fontSize: 38, fontWeight: '900', opacity: 0.45, fontVariant: ['tabular-nums'] },

  // #11 Offline / #19 Export Error
  offlineCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 6,
  },
  offlineEyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  retryBtn: {
    marginTop: 4,
    minHeight: 40,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: { fontSize: 13, fontWeight: '700' },
  errorCodeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
  },
  errorCodeText: { fontSize: 12, fontWeight: '700' },

  // #12 Restricted
  restrictedCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: 8,
  },

  // #14 Session Timeout
  timeoutCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 8,
  },
  timeoutCode: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  timeoutTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(245,158,11,0.2)', overflow: 'hidden' },
  timeoutFill: { height: 5, borderRadius: 3 },
  stayBtn: {
    minHeight: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stayBtnText: { color: '#1F1300', fontSize: 13, fontWeight: '800' },

  // #17 Unsaved Sheet
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  unsavedSheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: 1,
    padding: Spacing.xl,
    paddingBottom: 28,
    gap: 10,
  },
  sheetDiscardBtn: {
    minHeight: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  sheetDiscardText: { fontSize: 14, fontWeight: '700' },
  sheetKeepBtn: {
    minHeight: 46,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetKeepText: { fontSize: 14, fontWeight: '700' },

  // #20 Overdue Alert Banner
  overdueBanner: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 4,
  },
});
