import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';

export const STORAGE_KEY = 'krikbuzz.auth';

const AuthContext = createContext(null);

function readStored() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return saved?.token ? saved : null;
  } catch {
    return null;
  }
}

/**
 * Keeps { token, user } in React state (memory) and mirrors it to localStorage so a reload
 * stays logged in. On start a stored token is checked against /api/me and dropped if rejected.
 */
export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(readStored);

  const save = useCallback((next) => {
    setAuth(next);
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  }, []);

  const token = auth?.token;
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    api('/api/me', { token, signal: controller.signal })
      .then(({ user }) => save({ token, user }))
      .catch((err) => {
        if (err.status === 401) save(null); // expired or revoked; network errors keep the session
      });
    return () => controller.abort();
  }, [token, save]);

  const login = useCallback(
    async (email, password) => {
      const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
      save({ token: data.token, user: data.user });
      return data.user;
    },
    [save],
  );

  const signup = useCallback(
    async ({ name, email, password }) => {
      const data = await api('/api/auth/signup', {
        method: 'POST',
        body: { ...(name.trim() && { name: name.trim() }), email, password },
      });
      save({ token: data.token, user: data.user });
      return data.user;
    },
    [save],
  );

  const logout = useCallback(() => save(null), [save]);

  const value = useMemo(
    () => ({
      token: auth?.token ?? null,
      user: auth?.user ?? null,
      isAuthenticated: Boolean(auth?.token),
      login,
      signup,
      logout,
    }),
    [auth, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
