import type { Paise, RatePeriod, RatePpm } from '../domain/types.ts';

export type VoiceIntent =
  | 'LENT_DISBURSEMENT'
  | 'BORROWED_DISBURSEMENT'
  | 'REPAYMENT_RECEIVED'
  | 'REPAYMENT_PAID'
  | 'UNKNOWN';

export interface PersonCandidate {
  id: string;
  name: string;
}

export interface MatchedPerson {
  id: string;
  name: string;
  /** 0.0 (no match) to 1.0 (exact match). */
  confidence: number;
}

export interface ParsedVoiceDraft {
  rawTranscript: string;
  intent: VoiceIntent;
  matchedPerson: MatchedPerson | null;
  totalAmountPaise: Paise | null;
  /** Human-readable Indian English words for mandatory confirmation UI. */
  totalAmountWords: string | null;
  /** Explicit split only — NEVER guessed if user didn't state it. */
  interestAmountPaise: Paise | null;
  principalAmountPaise: Paise | null;
  ratePpm: RatePpm | null;
  ratePeriod: RatePeriod | null;
  /** Always true: voice entries must never auto-post without user confirmation. */
  requiresConfirmation: true;
  /** Fields the user must fill or confirm before posting. */
  missingFields: string[];
  /** Non-blocking warnings (e.g. fuzzy name match, ambiguous split). */
  warnings: string[];
}
