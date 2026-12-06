import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
} from 'react';
import axios from 'axios';
import { googleLogout } from '@react-oauth/google';

const API_URL = (process.env.REACT_APP_API_URL || '').replace(/\/+$/, '');
const REFRESH_PATH = '/api/auth/refresh';
const REFRESH_EARLY_MS = 60 * 1000;
const PRESYNC_COOLDOWN_MS = 10 * 60 * 1000;

const STORAGE_KEYS = {
  authToken: 'auth_token',
  accessToken: 'accessToken',
  refreshToken: 'refreshToken',
  user: 'user',
  lifelinesToken: 'lifelines_token',
  legacyLifelinesToken: 'rcm_lifelines_token',
  lifelinesBuyerId: 'lifelines_buyer_id',
  activeBuyerId: 'rcm_active_buyer_id',
  buyerId: 'rcm_buyer_id',
  presyncPrefix: 'll_presync_',
};

axios.defaults.withCredentials = true;

// Dedicated client without interceptors so refresh calls never recurse.
const refreshClient = axios.create({
  withCredentials: true,
  timeout: 15000,
});

// ---------------------------------------------------------------- helpers
const safeGetStorage = (storage, key) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const safeSetStorage = (storage, key, value) => {
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

const safeRemoveStorage = (storage, key) => {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
};

const getStoredToken = () =>
  safeGetStorage(localStorage, STORAGE_KEYS.authToken) ||
  safeGetStorage(localStorage, STORAGE_KEYS.accessToken);

const getStoredUser = () => {
  const raw = safeGetStorage(localStorage, STORAGE_KEYS.user);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    safeRemoveStorage(localStorage, STORAGE_KEYS.user);
    return null;
  }
};

const hasSession = () => Boolean(getStoredUser() || getStoredToken());

const storeToken = (token) => {
  if (!token) return;
  safeSetStorage(localStorage, STORAGE_KEYS.authToken, token);
  safeSetStorage(localStorage, STORAGE_KEYS.accessToken, token);
  window.dispatchEvent(new CustomEvent('auth:token', { detail: token }));
};

const clearSessionStorage = () => {
  [
    STORAGE_KEYS.authToken,
    STORAGE_KEYS.accessToken,
    STORAGE_KEYS.refreshToken,
    STORAGE_KEYS.user,
    STORAGE_KEYS.lifelinesToken,
    STORAGE_KEYS.legacyLifelinesToken,
    STORAGE_KEYS.lifelinesBuyerId,
  ].forEach((k) => safeRemoveStorage(localStorage, k));

  try {
    Object.keys(sessionStorage).forEach((k) => {
      if (k.startsWith(STORAGE_KEYS.presyncPrefix)) {
        safeRemoveStorage(sessionStorage, k);
      }
    });
  } catch {
    // Ignore sessionStorage errors
  }
};

let isEndingSession = false;

const endSession = ({ redirect = true } = {}) => {
  if (isEndingSession) return;
  isEndingSession = true;

  try {
    const hadSession = hasSession();
    clearSessionStorage();
    window.dispatchEvent(new Event('auth:logout'));

    if (
      redirect &&
      hadSession &&
      typeof window !== 'undefined' &&
      window.location.pathname !== '/login'
    ) {
      window.location.replace('/login');
    }
  } finally {
    setTimeout(() => {
      isEndingSession = false;
    }, 500);
  }
};

const msUntilExpiry = (token) => {
  if (!token || typeof token !== 'string') return Infinity;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return Infinity;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
    const { exp } = JSON.parse(atob(padded));
    return typeof exp === 'number' ? exp * 1000 - Date.now() : Infinity;
  } catch {
    return Infinity;
  }
};

const isAuthRejection = (err) => [401, 403].includes(err?.response?.status);

const isApiRequest = (url = '') =>
  !/^https?:\/\//i.test(url) || (Boolean(API_URL) && url.startsWith(API_URL));

const isAuthUrl = (url = '') => url.includes('/api/auth/');

// ---------------------------------------------------------------- refresh (single-flight, multi-tab safe)
let refreshPromise = null;

const runRefresh = async (staleToken) => {
  const current = getStoredToken();
  if (current && current !== staleToken && msUntilExpiry(current) > REFRESH_EARLY_MS) {
    return current;
  }

  const res = await refreshClient.post(`${API_URL}${REFRESH_PATH}`);
  const token = res?.data?.accessToken || res?.data?.token;
  if (!token) {
    throw new Error('Refresh response had no access token');
  }
  storeToken(token);
  return token;
};

export const refreshAccessToken = () => {
  if (!refreshPromise) {
    const stale = getStoredToken();
    const task =
      typeof navigator !== 'undefined' && navigator.locks?.request
        ? navigator.locks.request('platform-user-refresh', () => runRefresh(stale))
        : runRefresh(stale);

    refreshPromise = task.finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

const refreshIfNeeded = async () => {
  if (!getStoredUser()) return;
  const token = getStoredToken();
  if (token && msUntilExpiry(token) >= REFRESH_EARLY_MS) return;

  try {
    await refreshAccessToken();
  } catch (e) {
    if (isAuthRejection(e)) {
      endSession();
    }
  }
};

// ---------------------------------------------------------------- axios interceptors
let interceptorsInstalled = false;

const installAuthInterceptors = () => {
  if (interceptorsInstalled) return;
  interceptorsInstalled = true;

  axios.interceptors.request.use(
    async (config) => {
      const url = config.url || '';
      if (!isApiRequest(url) || isAuthUrl(url)) return config;

      let token = getStoredToken();
      if (token && msUntilExpiry(token) < REFRESH_EARLY_MS) {
        try {
          token = await refreshAccessToken();
        } catch (e) {
          if (isAuthRejection(e)) {
            endSession();
            return Promise.reject(e);
          }
          token = getStoredToken();
        }
      }

      if (token) {
        config.headers = config.headers || {};
        if (!config.headers.Authorization) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
      return config;
    },
    (error) => Promise.reject(error)
  );

  axios.interceptors.response.use(
    (response) => response,
    async (error) => {
      const original = error?.config;
      const status = error?.response?.status;

      if (
        status !== 401 ||
        !original ||
        original._retry ||
        !isApiRequest(original.url || '') ||
        isAuthUrl(original.url || '') ||
        !hasSession()
      ) {
        return Promise.reject(error);
      }

      original._retry = true;

      try {
        const token = await refreshAccessToken();
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${token}`;
        return axios(original);
      } catch (e) {
        if (isAuthRejection(e)) {
          endSession();
        }
        return Promise.reject(error);
      }
    }
  );
};

installAuthInterceptors();

// ---------------------------------------------------------------- context & provider
const AuthContext = createContext(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [accessToken, setAccessToken] = useState(() => getStoredToken() || null);
  const [user, setUser] = useState(() => getStoredUser());
  const [loading, setLoading] = useState(true);
  const profileFetchedRef = useRef(false);

  useEffect(() => {
    const onToken = (e) => {
      setAccessToken(e?.detail || getStoredToken() || null);
    };

    const onLogout = () => {
      profileFetchedRef.current = false;
      setAccessToken(null);
      setUser(null);
    };

    const onStorage = (e) => {
      if (e.key === STORAGE_KEYS.accessToken || e.key === STORAGE_KEYS.authToken) {
        setAccessToken(getStoredToken() || null);
      } else if (e.key === STORAGE_KEYS.user) {
        setUser(getStoredUser());
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshIfNeeded();
      }
    };

    window.addEventListener('auth:token', onToken);
    window.addEventListener('auth:logout', onLogout);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', refreshIfNeeded);

    const intervalId = window.setInterval(refreshIfNeeded, 60 * 1000);

    refreshIfNeeded().finally(() => {
      setLoading(false);
    });

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('auth:token', onToken);
      window.removeEventListener('auth:logout', onLogout);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', refreshIfNeeded);
    };
  }, []);

  // Silent background Lifelines pre-sync on session load (non-blocking)
  useEffect(() => {
    if (!accessToken || !user) return;

    try {
      const buyerId =
        safeGetStorage(localStorage, STORAGE_KEYS.activeBuyerId) ||
        safeGetStorage(localStorage, STORAGE_KEYS.buyerId) ||
        safeGetStorage(localStorage, STORAGE_KEYS.lifelinesBuyerId);

      const llToken =
        safeGetStorage(localStorage, STORAGE_KEYS.lifelinesToken) ||
        safeGetStorage(localStorage, STORAGE_KEYS.legacyLifelinesToken);

      if (!buyerId || !llToken) return;

      const presyncKey = `${STORAGE_KEYS.presyncPrefix}${buyerId}`;
      const lastRun = Number(safeGetStorage(sessionStorage, presyncKey) || 0);
      if (lastRun && Date.now() - lastRun < PRESYNC_COOLDOWN_MS) return;

      safeSetStorage(sessionStorage, presyncKey, String(Date.now()));

      const apiRoot = API_URL
        ? API_URL.endsWith('/api')
          ? API_URL
          : `${API_URL}/api`
        : '/api';

      fetch(`${apiRoot}/lifelines/live-check/${encodeURIComponent(buyerId)}`, {
        method: 'GET',
        headers: {
          'x-lifelines-token': llToken,
          Authorization: `Bearer ${llToken}`,
        },
        credentials: 'include',
        cache: 'no-store',
      }).catch(() => {});
    } catch {
      // Fail silently
    }
  }, [accessToken, user]);

  const fetchUserProfileData = useCallback(async (force = false) => {
    if (profileFetchedRef.current && !force) return;
    profileFetchedRef.current = true;

    try {
      const response = await axios.get(`${API_URL}/api/user/cart/user-data`);
      const payload = response?.data?.data || {};
      const { user_image, pin_data } = payload;
      if (!user_image && !pin_data) return;

      setUser((prevUser) => {
        if (!prevUser) return prevUser;
        const updatedUser = {
          ...prevUser,
          ...(user_image ? { user_image } : {}),
          ...(pin_data ? { pin_data } : {}),
        };
        safeSetStorage(localStorage, STORAGE_KEYS.user, JSON.stringify(updatedUser));
        return updatedUser;
      });
    } catch (error) {
      if (error?.response?.status && error.response.status !== 404) {
        console.warn('User profile enrichment skipped:', error.message);
      }
    }
  }, []);

  useEffect(() => {
    if (accessToken && user && !user.user_image && !profileFetchedRef.current) {
      fetchUserProfileData(false);
    }
  }, [accessToken, user, fetchUserProfileData]);

  const login = useCallback(
    (userData, newAccessToken) => {
      profileFetchedRef.current = false;
      const userWithApproval = {
        ...userData,
        isApproved: Boolean(userData?.isApproved),
      };

      if (newAccessToken) {
        safeSetStorage(localStorage, STORAGE_KEYS.authToken, newAccessToken);
        safeSetStorage(localStorage, STORAGE_KEYS.accessToken, newAccessToken);
      }
      safeSetStorage(localStorage, STORAGE_KEYS.user, JSON.stringify(userWithApproval));

      setAccessToken(newAccessToken || null);
      setUser(userWithApproval);
      fetchUserProfileData(true);
    },
    [fetchUserProfileData]
  );

  const logout = useCallback(async () => {
    profileFetchedRef.current = false;

    try {
      await axios.post(`${API_URL}/api/auth/logout`, {}, { withCredentials: true });
    } catch {
      // Best-effort logout call
    }

    clearSessionStorage();
    setAccessToken(null);
    setUser(null);

    try {
      googleLogout();
    } catch {
      // Best-effort Google sign-out
    }
  }, []);

  const value = {
    token: accessToken,
    accessToken,
    refreshToken: null,
    user,
    loading,
    login,
    logout,
    API_URL,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};