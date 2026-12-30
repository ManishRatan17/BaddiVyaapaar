import { z } from 'zod';

// A test token maps to exactly one provisioned user. Never accept an owner header.
// When enabled this replaces the default bearer token, including on a failed lookup.
export function developmentIdentity(env: NodeJS.ProcessEnv) {
  if (env.ENABLE_DEV_IDENTITIES !== 'true') return undefined;
  if (env.NODE_ENV !== 'development') throw new Error('Test identities require development mode');
  const tokens = new Map<string, string>();
  try {
    const users = z
      .array(
        z
          .object({
            ownerId: z.string().trim().min(1).max(160),
            token: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
          })
          .strict(),
      )
      .min(2)
      .parse(JSON.parse(env.DEV_IDENTITIES ?? ''));
    for (const { ownerId, token } of users) {
      if (tokens.has(token) || token === env.SYNC_API_TOKEN) throw new Error();
      tokens.set(token, ownerId);
    }
    if (new Set(tokens.values()).size !== users.length) throw new Error();
  } catch {
    throw new Error('Configure distinct development owners and secrets in DEV_IDENTITIES');
  }
  return (header?: string) =>
    header?.startsWith('Bearer ') ? (tokens.get(header.slice(7)) ?? null) : null;
}
