import { amountToWordsINR, percentToRatePpm, rupeesToPaise } from '../domain/money.ts';
import type { Paise, RatePeriod, RatePpm } from '../domain/types.ts';
import type {
  MatchedPerson,
  ParsedVoiceDraft,
  PersonCandidate,
  VoiceIntent,
} from './types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  ek: 1,
  one: 1,
  do: 2,
  two: 2,
  teen: 3,
  three: 3,
  char: 4,
  chaar: 4,
  four: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  chhe: 6,
  che: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
  gyarah: 11,
  eleven: 11,
  barah: 12,
  twelve: 12,
  terah: 13,
  thirteen: 13,
  chaudah: 14,
  fourteen: 14,
  pandra: 15,
  pandrah: 15,
  fifteen: 15,
  solah: 16,
  sixteen: 16,
  satrah: 17,
  seventeen: 17,
  atharah: 18,
  eighteen: 18,
  unnis: 19,
  nineteen: 19,
  bees: 20,
  twenty: 20,
  pachees: 25,
  pacchis: 25,
  tees: 30,
  thirty: 30,
  chalis: 40,
  chaalis: 40,
  forty: 40,
  pachas: 50,
  pachaas: 50,
  fifty: 50,
  saath: 60,
  sixty: 60,
  sattar: 70,
  seventy: 70,
  assi: 80,
  eighty: 80,
  nabbe: 90,
  ninety: 90,
  aadha: 0.5,
  half: 0.5,
  dedh: 1.5,
  dhai: 2.5,
  dhaai: 2.5,
};

const MULTIPLIERS: Record<string, number> = {
  sau: 100,
  hundred: 100,
  hazaar: 1_000,
  hazar: 1_000,
  thousand: 1_000,
  k: 1_000,
  lakh: 100_000,
  lac: 100_000,
  lakhs: 100_000,
  crore: 10_000_000,
  crores: 10_000_000,
  cr: 10_000_000,
};

function decimalToPaise(val: number): Paise {
  // Convert safely via fixed 2-decimal string so rupeesToPaise keeps exact integer logic.
  return rupeesToPaise(val.toFixed(2));
}

function detectIntent(normalized: string): VoiceIntent {
  // Order matters: check repayment keywords before generic loan keywords.
  if (
    /\b(received|got|collected|wapas\s+mila|wapas\s+mile|aaya|aaye)\b/.test(normalized)
  ) {
    return 'REPAYMENT_RECEIVED';
  }
  if (
    /\b(paid|repaid|returned|wapas\s+diya|wapas\s+diye|chuka\s+diya|bheja)\b/.test(normalized)
  ) {
    return 'REPAYMENT_PAID';
  }
  if (/\b(borrowed|took|taken|liya|liye|udhar\s+liya|udhaar\s+liya)\b/.test(normalized)) {
    return 'BORROWED_DISBURSEMENT';
  }
  if (/\b(lent|gave|given|diya|diye|udhar\s+diya|udhaar\s+diya)\b/.test(normalized)) {
    return 'LENT_DISBURSEMENT';
  }
  return 'UNKNOWN';
}

function parseRate(normalized: string): { ratePpm: RatePpm | null; ratePeriod: RatePeriod | null } {
  // Match numeric rate: "2%", "1.5 percent", "18 % per annum"
  const numRateMatch = /(\d+(?:\.\d{1,4})?)\s*(?:%|(?:percent|per\s+cent)\b)/.exec(normalized);
  let ratePpm: RatePpm | null = null;

  if (numRateMatch) {
    ratePpm = percentToRatePpm(numRateMatch[1]);
  } else {
    // Match Hindi/English word rates: "dedh percent", "do percent", "dhai percent"
    const wordRateMatch = /\b([a-z]+)\s*(?:%|(?:percent|per\s+cent)\b)/.exec(normalized);
    if (wordRateMatch && wordRateMatch[1] in NUMBER_WORDS) {
      ratePpm = percentToRatePpm(String(NUMBER_WORDS[wordRateMatch[1]]));
    }
  }

  let ratePeriod: RatePeriod | null = null;
  if (/\b(month|monthly|mahine|mahina|per\s+month|p\.m\.)\b/.test(normalized)) {
    ratePeriod = 'MONTHLY';
  } else if (/\b(year|yearly|annual|annum|saal|saalana|per\s+year|p\.a\.)\b/.test(normalized)) {
    ratePeriod = 'ANNUAL';
  }

  return { ratePpm, ratePeriod };
}

function parseNumericAmountToken(segment: string): Paise | null {
  // 1. Numeric with optional multiplier: "1.5 lakh", "25k", "50,000", "₹11,000.50"
  const scaledMatch = /₹?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(k|thousand|hazaar|hazar|lakh|lakhs|lac|crore|crores|cr|hundred|sau)?\b/i.exec(
    segment
  );
  if (scaledMatch) {
    const rawNum = scaledMatch[1].replace(/,/g, '');
    const multKey = scaledMatch[2]?.toLowerCase();
    if (!multKey) {
      return rupeesToPaise(rawNum);
    }
    const mult = MULTIPLIERS[multKey];
    if (mult) {
      return decimalToPaise(Number(rawNum) * mult);
    }
  }

  // 2. Spoken English/Hinglish word + multiplier: "pachas hazaar", "dedh lakh", "fifty thousand"
  const tokens = segment
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let current = 0;
  let total = 0;
  let foundAny = false;

  for (const token of tokens) {
    if (token in NUMBER_WORDS) {
      current += NUMBER_WORDS[token];
      foundAny = true;
    } else if (token in MULTIPLIERS) {
      const mult = MULTIPLIERS[token];
      const base = current === 0 ? 1 : current;
      if (mult === 100) {
        current = base * mult;
      } else {
        total += base * mult;
        current = 0;
      }
      foundAny = true;
    } else if (foundAny) {
      break;
    }
  }

  if (!foundAny) return null;
  return decimalToPaise(total + current);
}

/** Remove percentage expressions so rate numbers (e.g. "2%") are not mistaken for rupee amounts. */
function stripRateExpressions(normalized: string): string {
  return normalized
    .replace(/\b\d+(?:\.\d{1,4})?\s*(?:%|(?:percent|per\s+cent)\b)/g, ' ')
    .replace(/\b[a-z]+\s*(?:%|(?:percent|per\s+cent)\b)/g, ' ');
}

function parseExplicitSplit(
  stripped: string
): { interestAmountPaise: Paise | null; principalAmountPaise: Paise | null } {
  const interestMatch =
    /(?:interest|byaj|byaaj)\s+(?:of\s+)?(₹?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k|hazaar|hazar|lakh|lac|thousand)?)/.exec(
      stripped
    ) ??
    /(₹?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k|hazaar|hazar|lakh|lac|thousand)?)\s+(?:interest|byaj|byaaj)\b/.exec(
      stripped
    );

  const principalMatch =
    /(?:principal|mool|mool\s*dhan)\s+(?:of\s+)?(₹?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k|hazaar|hazar|lakh|lac|thousand)?)/.exec(
      stripped
    ) ??
    /(₹?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k|hazaar|hazar|lakh|lac|thousand)?)\s+(?:principal|mool)\b/.exec(
      stripped
    );

  return {
    interestAmountPaise: interestMatch ? parseNumericAmountToken(interestMatch[1]) : null,
    principalAmountPaise: principalMatch ? parseNumericAmountToken(principalMatch[1]) : null,
  };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0)
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function fuzzyMatchPerson(
  transcript: string,
  people: readonly PersonCandidate[]
): MatchedPerson | null {
  if (people.length === 0) return null;
  const lower = transcript.toLowerCase();
  const words = lower.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);

  let best: MatchedPerson | null = null;

  for (const person of people) {
    const fullLower = person.name.toLowerCase().trim();
    if (!fullLower) continue;

    // 1. Exact full-name substring match
    if (lower.includes(fullLower)) {
      const candidate: MatchedPerson = { id: person.id, name: person.name, confidence: 1 };
      if (!best || candidate.confidence > best.confidence) best = candidate;
      continue;
    }

    // 2. First-name exact match
    const firstName = fullLower.split(/\s+/)[0];
    if (words.includes(firstName)) {
      const candidate: MatchedPerson = { id: person.id, name: person.name, confidence: 0.9 };
      if (!best || candidate.confidence > best.confidence) best = candidate;
      continue;
    }

    // 3. Fuzzy token match against first name (handles STT spelling slips like "Rames" / "Romesh")
    for (const word of words) {
      if (word.length < 3 || firstName.length < 3) continue;
      const dist = levenshtein(word, firstName);
      const maxLen = Math.max(word.length, firstName.length);
      const similarity = 1 - dist / maxLen;
      if (similarity >= 0.72) {
        const candidate: MatchedPerson = {
          id: person.id,
          name: person.name,
          confidence: Number(similarity.toFixed(2)),
        };
        if (!best || candidate.confidence > best.confidence) best = candidate;
      }
    }
  }

  return best;
}

/**
 * Strictly parse an English or Hinglish speech transcript into a structured draft.
 * NEVER auto-posts transactions and NEVER guesses principal vs. interest splits.
 */
export function parseVoiceDraft(
  rawTranscript: string,
  people: readonly PersonCandidate[]
): ParsedVoiceDraft {
  const normalized = rawTranscript.toLowerCase().trim();
  const intent = detectIntent(normalized);
  const { ratePpm, ratePeriod } = parseRate(normalized);
  const stripped = stripRateExpressions(normalized);

  const { interestAmountPaise, principalAmountPaise } = parseExplicitSplit(stripped);
  const totalAmountPaise = parseNumericAmountToken(stripped);
  const matchedPerson = fuzzyMatchPerson(rawTranscript, people);

  const missingFields: string[] = [];
  const warnings: string[] = [];

  if (intent === 'UNKNOWN') {
    missingFields.push('intent');
    warnings.push('Could not determine if this is lent, borrowed, received, or paid.');
  }
  if (!matchedPerson) {
    missingFields.push('person');
  } else if (matchedPerson.confidence < 0.9) {
    warnings.push(
      `Fuzzy contact match: "${matchedPerson.name}" (${Math.round(
        matchedPerson.confidence * 100
      )}% confidence). Please verify.`
    );
  }
  if (totalAmountPaise === null) {
    missingFields.push('amount');
  }

  // Never guess repayment split if user did not specify it!
  if (
    (intent === 'REPAYMENT_RECEIVED' || intent === 'REPAYMENT_PAID') &&
    interestAmountPaise === null &&
    principalAmountPaise === null
  ) {
    missingFields.push('allocationSplit');
    warnings.push('Principal vs. interest split was not specified. Please confirm before posting.');
  }

  // Warn if a rate was given without a monthly/annual period.
  if (ratePpm !== null && ratePeriod === null) {
    missingFields.push('ratePeriod');
    warnings.push('Rate period (monthly or annual) was not specified.');
  }

  return {
    rawTranscript,
    intent,
    matchedPerson,
    totalAmountPaise,
    totalAmountWords: totalAmountPaise !== null ? amountToWordsINR(totalAmountPaise) : null,
    interestAmountPaise,
    principalAmountPaise,
    ratePpm,
    ratePeriod,
    requiresConfirmation: true,
    missingFields,
    warnings,
  };
}
