import type { LedgerEvent } from './types.ts';
export function getActiveEvents(events: readonly LedgerEvent[]): LedgerEvent[] {
  const reversedIds = new Set<string>();
  for (const event of events) {
    if (event.type === 'REVERSAL' && event.reversesEventId) {
      reversedIds.add(event.reversesEventId);
    }
  }
  return events.filter(
    (event) => event.type !== 'REVERSAL' && !reversedIds.has(event.id)
  );
}
