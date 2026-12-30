import { isSessionExpired, type AuthSession, type SessionStore } from './sessionStore.ts';

export function createSessionClient(
  base: string,
  store: SessionStore,
  changed: (user: AuthSession['user'] | null) => void,
  fetchFn = fetch,
) {
  let current: AuthSession | null = null;
  let pending: Promise<string> | undefined;
  let generation = 0;
  // Serialize secure writes so a refresh finishing during logout cannot restore the session.
  let writes = Promise.resolve();
  function persist(session: AuthSession | null) {
    const operation = writes.then(() =>
      session ? store.saveSession(session) : store.clearSession(),
    );
    writes = operation.catch(() => {});
    return operation;
  }
  const url = base.replace(/\/+$/, '');
  async function request(path: string, body: object) {
    if (!url) throw Error('Configure the API address to sign in.');
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), 15000);
    let response: Response;
    try {
      response = await fetchFn(url + '/api/v1/auth/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: control.signal,
      });
    } catch {
      throw Error('Cannot reach the server. Check your connection.');
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 401) throw new Rejected('Invalid email, password or session.');
    if (response.status === 409)
      throw Error('This email is already registered. Sign in instead.');
    if (response.status === 429) throw Error('Too many attempts. Please wait a minute.');
    if (response.status === 400)
      throw Error('Use a valid email and a password of 12–256 characters.');
    if (!response.ok) throw Error('The service is temporarily unavailable.');
    if (path === 'logout') return;
    const session = (await response.json()) as AuthSession;
    if (!valid(session)) throw Error('Invalid server session.');
    return session;
  }

  function valid(session: AuthSession | null): session is AuthSession {
    return (
      !!session &&
      /^[0-9a-f-]{36}$/.test(session.user?.id) &&
      !!session.accessToken &&
      !!session.refreshToken
    );
  }
  async function clear() {
    current = null;
    generation++;
    pending = undefined;
    changed(null);
    await persist(null);
  }
  return {
    async restore() {
      const g = generation;
      const saved = await store.getSession();
      if (g !== generation) return;
      current = valid(saved) ? saved : null;
      changed(current?.user ?? null);
    },
    async enter(mode: 'login' | 'register', email: string, password: string) {
      const session = await request(mode, { email: email.trim(), password });
      if (!session) throw Error('Missing session.');
      await persist(session);
      current = session;
      generation++;
      changed(session.user);
    },
    async token(owner: string, rejected?: string) {
      const before = current;
      if (!before || before.user.id !== owner) throw Error('Please sign in again.');
      if (rejected !== before.accessToken && !isSessionExpired(before))
        return before.accessToken;
      if (pending) return pending;
      const g = generation;
      pending = (async () => {
        try {
          const session = await request('refresh', { refreshToken: before.refreshToken });
          if (!session || session.user.id !== owner || g !== generation)
            throw Error('Session changed.');
          await persist(session);
          if (g !== generation) throw Error('Session changed.');
          current = session;
          return session.accessToken;
        } catch (e) {
          if (e instanceof Rejected && g === generation) await clear();
          throw e;
        } finally {
          if (g === generation) pending = undefined;
        }
      })();
      return pending;
    },
    async logout() {
      const token = current?.refreshToken;
      await clear();
      if (token) await request('logout', { refreshToken: token });
    },
  };
}
class Rejected extends Error {}
