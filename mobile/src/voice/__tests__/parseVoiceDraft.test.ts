import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { percentToRatePpm, rupeesToPaise } from '../../domain/money.ts';
import { parseVoiceDraft } from '../parseVoiceDraft.ts';

const PEOPLE = [
  { id: 'p-1', name: 'Ramesh Kumar' },
  { id: 'p-2', name: 'Suresh Verma' },
  { id: 'p-3', name: 'Anita Sharma' },
];

describe('voice draft parser (English & Hinglish safety-first)', () => {
  it('parses Hinglish lent loan with spoken number and rate', () => {
    const draft = parseVoiceDraft(
      'lent pachas hazaar to Ramesh at dedh percent monthly',
      PEOPLE
    );

    assert.equal(draft.requiresConfirmation, true);
    assert.equal(draft.intent, 'LENT_DISBURSEMENT');
    assert.equal(draft.matchedPerson?.id, 'p-1');
    assert.equal(draft.totalAmountPaise, rupeesToPaise('50000'));
    assert.equal(draft.totalAmountWords, 'Fifty Thousand Rupees');
    assert.equal(draft.ratePpm, percentToRatePpm('1.5'));
    assert.equal(draft.ratePeriod, 'MONTHLY');
    assert.deepEqual(draft.missingFields, []);
  });

  it('parses repayment with explicit principal & interest split', () => {
    const draft = parseVoiceDraft(
      'received 11,000 from Ramesh 1,000 interest and 10,000 principal',
      PEOPLE
    );

    assert.equal(draft.intent, 'REPAYMENT_RECEIVED');
    assert.equal(draft.totalAmountPaise, rupeesToPaise('11000'));
    assert.equal(draft.interestAmountPaise, rupeesToPaise('1000'));
    assert.equal(draft.principalAmountPaise, rupeesToPaise('10000'));
    assert.deepEqual(draft.missingFields, []);
  });

  it('never guesses principal vs interest split when omitted', () => {
    const draft = parseVoiceDraft('got 11,000 from Ramesh', PEOPLE);

    assert.equal(draft.intent, 'REPAYMENT_RECEIVED');
    assert.equal(draft.totalAmountPaise, rupeesToPaise('11000'));
    assert.equal(draft.interestAmountPaise, null);
    assert.equal(draft.principalAmountPaise, null);
    assert.ok(draft.missingFields.includes('allocationSplit'));
  });

  it('fuzzy-matches slightly misspelled contact names and adds a warning', () => {
    const draft = parseVoiceDraft('borrowed 2 lakh from Sures at 18% annual', PEOPLE);

    assert.equal(draft.intent, 'BORROWED_DISBURSEMENT');
    assert.equal(draft.matchedPerson?.id, 'p-2');
    assert.equal(draft.totalAmountPaise, rupeesToPaise('200000'));
    assert.equal(draft.ratePpm, percentToRatePpm('18'));
    assert.equal(draft.ratePeriod, 'ANNUAL');
    assert.ok(draft.warnings.some((w) => w.includes('Fuzzy contact match')));
  });

  it('flags missing fields cleanly when transcript is vague', () => {
    const draft = parseVoiceDraft('hello testing microphone', PEOPLE);

    assert.equal(draft.intent, 'UNKNOWN');
    assert.equal(draft.matchedPerson, null);
    assert.equal(draft.totalAmountPaise, null);
    assert.ok(draft.missingFields.includes('intent'));
    assert.ok(draft.missingFields.includes('person'));
    assert.ok(draft.missingFields.includes('amount'));
  });
});
