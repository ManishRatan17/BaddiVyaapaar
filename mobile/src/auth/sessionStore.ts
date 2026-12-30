/**
 * Pre-M5 authentication session contracts and storage abstraction.
 *
 * Ready to back with `expo-secure-store` once backend A14 (`/api/v1/auth/*`)
 * is implemented and the Lead freezes the auth contract (L04).
 * Never stores credentials in public environment variables or AsyncStorage.
 */

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthSession {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresAtUtc: string;
}

export type AuthStatus = 'loading' | 'signed_out' | 'signed_in';

export interface SessionStore {
  getSession(): Promise<AuthSession | null>;
  saveSession(session: AuthSession): Promise<void>;
  clearSession(): Promise<void>;
}

/**
 * In-memory session store for tests and non-persistent environments.
 */
export function createMemorySessionStore(): SessionStore {
  let current: AuthSession | null = null;
  return {
    async getSession() {
      return current;
    },
    async saveSession(session) {
      current = session;
    },
    async clearSession() {
      current = null;
    },
  };
}

/**
 * Returns true if the access token is expired or within `skewMs` of expiring.
 */
export function isSessionExpired(
  session: AuthSession | null,
  nowMs: number = Date.now(),
  skewMs: number = 30_000
): boolean {
  if (!session) return true;
  const expiresMs = Date.parse(session.expiresAtUtc);
  if (Number.isNaN(expiresMs)) return true;
  return nowMs + skewMs >= expiresMs;
}
