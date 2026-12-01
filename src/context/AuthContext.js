import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { googleLogout } from '@react-oauth/google';

// API URL ko Environment Variable se lein (fallback to same-origin if unset)
const API_URL = (process.env.REACT_APP_API_URL || '').replace(/\/+$/, '');
const REFRESH_PATH = '/api/auth/refresh';
const REFRESH_EARLY_MS = 60 * 1000; // refresh when < 60s of life is left

// Configure global axios settings
axios.defaults.withCredentials = true;

// Plain instance without interceptors: the refresh call can never loop into itself.
const refreshClient = axios.create({ withCredentials: true, timeout: 15000 });

// ---------------------------------------------------------------- helpers
const getStoredToken = () =>
  localStorage.getItem('auth_token') || localStorage.getItem('accessToken');

const hasSession = () => !!(localStorage.getItem('user') || getStoredToken());

const storeToken = (token) => {
  localStorage.setItem('auth_token', token);
  localStorage.setItem('accessToken', token);
  window.dispatchEvent(new CustomEvent('auth:token', { detail: token }));
};

// Single place that ends a session (only called when the server really rejected the refresh token).
const endSession = () => {
  const hadSession = hasSession();
  ['auth_token', 'accessToken', 'refreshToken', 'user', 'lifelines_token', 'rcm_lifelines_token', 'lifelines_buyer_id'].forEach((k) =>
    localStorage.removeItem(k)
  );
  window.dispatchEvent(new Event('auth:logout'));
  if (hadSession && window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
};

const msUntilExpiry = (token) => {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(b64));
    return exp ? exp * 1000 - Date.now() : Infinity;
  } catch (e) {
    return Infinity;
  }
};

// Only a real "refresh token rejected" answer may log the user out.
const isAuthRejection = (err) => [401, 403].includes(err?.response?.status);

// Never send our token to (or react to 401s from) third-party domains.
const isApiRequest = (url = '') =>
  !/^https?:\/\//i.test(url) || (!!API_URL && url.startsWith(API_URL));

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
  if (!token) throw new Error('Refresh response had no access token');
  storeToken(token);
  return token;
};

export const refreshAccessToken = () => {
  if (!refreshPromise) {
    const stale = getStoredToken();
    const task =
      typeof navigator !== 'undefined' && navigator.locks?.request
        ? navigator.locks.request('rcm-user-refresh', () => runRefresh(stale))
        : runRefresh(stale);
    refreshPromise = task.finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

const refreshIfNeeded = async () => {
  if (!localStorage.getItem('user')) return;
  const token = getStoredToken();
  if (token && msUntilExpiry(token) >= REFRESH_EARLY_MS) return;
  try {
    await refreshAccessToken();
  } catch (e) {
    if (isAuthRejection(e)) endSession();
  }
};

// ---------------------------------------------------------------- request: attach token, refresh early if needed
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
          throw e;
        }
        token = getStoredToken();
      }
    }

    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ---------------------------------------------------------------- response: on 401 refresh once, retry once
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
      if (isAuthRejection(e)) endSession();
      return Promise.reject(error);
    }
  }
);

// ---------------------------------------------------------------- keep idle / background tabs fresh
if (typeof window !== 'undefined') {
  setInterval(refreshIfNeeded, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshIfNeeded();
  });
  window.addEventListener('online', refreshIfNeeded);
}

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [accessToken, setAccessToken] = useState(localStorage.getItem('accessToken') || null);
  const [user, setUser] = useState(() => {
    try {
      const stored = localStorage.getItem('user');
      return stored ? JSON.parse(stored) : null;
    } catch (err) {
      localStorage.removeItem('user');
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const profileFetchedRef = useRef(false);

  useEffect(() => {
    const onToken = (e) => setAccessToken(e.detail || null);
    const onLogout = () => {
      profileFetchedRef.current = false;
      setAccessToken(null);
      setUser(null);
    };
    window.addEventListener('auth:token', onToken);
    window.addEventListener('auth:logout', onLogout);
    return () => {
      window.removeEventListener('auth:token', onToken);
      window.removeEventListener('auth:logout', onLogout);
    };
  }, []);

  useEffect(() => {
    refreshIfNeeded();
  }, []);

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
        localStorage.setItem('user', JSON.stringify(updatedUser));
        return updatedUser;
      });
    } catch (error) {
      // Optional profile enrichment endpoint may return 404 when unused; fail silently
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

  const login = (userData, newAccessToken) => {
    profileFetchedRef.current = false;
    const userWithApproval = { ...userData, isApproved: userData.isApproved || false };
    localStorage.setItem('auth_token', newAccessToken);
    localStorage.setItem('accessToken', newAccessToken);
    localStorage.setItem('user', JSON.stringify(userWithApproval));
    setAccessToken(newAccessToken);
    setUser(userWithApproval);
    fetchUserProfileData(true);
  };

  const logout = async () => {
    profileFetchedRef.current = false;
    try {
      await axios.post(`${API_URL}/api/auth/logout`, {}, { withCredentials: true });
    } catch (e) {
      // Best-effort logout call
    }

    ['auth_token', 'accessToken', 'refreshToken', 'user', 'lifelines_token', 'rcm_lifelines_token', 'lifelines_buyer_id'].forEach((k) =>
      localStorage.removeItem(k)
    );
    setAccessToken(null);
    setUser(null);

    try {
      googleLogout();
    } catch (e) {
      // Best-effort Google sign-out
    }
  };

  useEffect(() => {
    setLoading(false);
  }, [accessToken]);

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

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};