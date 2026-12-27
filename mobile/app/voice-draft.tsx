import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';
import { parseVoiceDraft } from '@/src/voice/parseVoiceDraft';

export default function VoiceDraftScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { people } = useLedger();

  const [transcript, setTranscript] = useState(
    'lent pachas hazaar to Ramesh at dedh percent monthly'
  );

  const draft = useMemo(
    () =>
      parseVoiceDraft(
        transcript,
        people.length > 0
          ? people.map((p) => ({ id: p.id, name: p.name }))
          : [{ id: 'sample-1', name: 'Ramesh Kumar' }]
      ),
    [transcript, people]
  );

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.heading, { color: palette.text }]}>
        Voice Draft Parser (Safe Preview)
      </Text>
      <Text style={[styles.meta, { color: palette.textMuted }]}>
        Type or dictate text below. Voice entries never auto-post — always verify digits, words, and splits before confirming.
      </Text>

      <TextInput
        value={transcript}
        onChangeText={setTranscript}
        multiline
        placeholder="e.g. got 11,000 from Ramesh 1,000 interest and 10,000 principal"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.label, { color: palette.textMuted }]}>INTENT</Text>
        <Text style={[styles.value, { color: palette.text }]}>{draft.intent}</Text>

        <Text style={[styles.label, { color: palette.textMuted }]}>PERSON</Text>
        <Text style={[styles.value, { color: palette.text }]}>
          {draft.matchedPerson
            ? `${draft.matchedPerson.name} (${Math.round(
                draft.matchedPerson.confidence * 100
              )}% match)`
            : 'Not matched'}
        </Text>

        <Text style={[styles.label, { color: palette.textMuted }]}>
          AMOUNT (DIGITS + WORDS)
        </Text>
        <Text style={[styles.bigValue, { color: palette.tint }]}>
          {draft.totalAmountPaise !== null
            ? formatINR(draft.totalAmountPaise)
            : '—'}
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          {draft.totalAmountWords ?? 'No amount detected'}
        </Text>

        <Text style={[styles.label, { color: palette.textMuted }]}>
          EXPLICIT SPLIT
        </Text>
        <Text style={[styles.meta, { color: palette.text }]}>
          Interest:{' '}
          {draft.interestAmountPaise !== null
            ? formatINR(draft.interestAmountPaise)
            : 'Not specified'}{' '}
          · Principal:{' '}
          {draft.principalAmountPaise !== null
            ? formatINR(draft.principalAmountPaise)
            : 'Not specified'}
        </Text>

        {draft.missingFields.length > 0 ? (
          <View
            style={[
              styles.warnBox,
              { backgroundColor: palette.borrowedBg, borderColor: palette.borrowed },
            ]}>
            <Text style={[styles.warnTitle, { color: palette.borrowed }]}>
              Needs Confirmation: {draft.missingFields.join(', ')}
            </Text>
          </View>
        ) : null}

        {draft.warnings.map((warning) => (
          <Text key={warning} style={[styles.meta, { color: palette.danger }]}>
            • {warning}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12 },
  heading: { fontSize: 20, fontWeight: '800' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    minHeight: 84,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 6 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.7, marginTop: 6 },
  value: { fontSize: 16, fontWeight: '700' },
  bigValue: { fontSize: 24, fontWeight: '800' },
  meta: { fontSize: 13, lineHeight: 19 },
  warnBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  warnTitle: { fontSize: 12, fontWeight: '700' },
});
