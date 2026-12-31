/**
 * @file lifelinesApiClient.js
 * @description API client for Lifelines backend. Auto-injects x-lifelines-token if available.
 */

const rawApi = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';
const API_BASE = rawApi.endsWith('/api') ? rawApi : `${rawApi.replace(/\/+$/, '')}/api`;

const TOKEN_KEY = 'lifelines_token';
const ALT_TOKEN_KEY = 'rcm_lifelines_token';

const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) || localStorage.getItem(ALT_TOKEN_KEY) || null;
  } catch {
    return null;
  }
};

const inflightGets = new Map();

const setToken = (token) => {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(ALT_TOKEN_KEY, token);
    }
  } catch {}
  inflightGets.clear();
};

const clearToken = () => {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ALT_TOKEN_KEY);
  } catch {}
};

const getLifelinesToken = getToken;
const setLifelinesToken = setToken;
const clearLifelinesToken = clearToken;

function createLifelinesApi(baseUrl = API_BASE, { onUnauthorized } = {}) {
  const base = baseUrl.replace(/\/+$/, '');
  const prefix = base.endsWith('/lifelines') ? base : `${base}/lifelines`;

  async function request(path, options = {}) {
    const token = getToken();
    const method = (options.method || 'GET').toUpperCase();
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    if (token) {
      headers['x-lifelines-token'] = token;
      headers.Authorization = `Bearer ${token}`;
    }

    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${prefix}${cleanPath}`;
    const dedupeKey = method === 'GET' ? `${url}::${token || ''}` : null;

    if (dedupeKey && inflightGets.has(dedupeKey)) {
      return inflightGets.get(dedupeKey);
    }

    const exec = (async () => {
      try {
        const response = await fetch(url, {
          ...options,
          method,
          headers
        });

        const isJson = response.headers.get('content-type')?.includes('application/json');
        const data = isJson ? await response.json() : await response.text();

        if (!response.ok) {
          if (response.status === 401) {
            const currentToken = getToken();
            if ((token || '') === (currentToken || '')) {
              clearToken();
              if (typeof onUnauthorized === 'function') {
                onUnauthorized();
              }
            }
          }
          const err = new Error(data?.message || response.statusText || 'Request failed');
          err.status = response.status;
          err.data = data;
          throw err;
        }

        return data;
      } catch (error) {
        const currentToken = getToken();
        if (error?.status === 401 && (token || '') === (currentToken || '') && typeof onUnauthorized === 'function') {
          onUnauthorized();
        }
        throw error;
      } finally {
        if (dedupeKey && inflightGets.get(dedupeKey) === exec) {
          inflightGets.delete(dedupeKey);
        }
      }
    })();

    if (dedupeKey) {
      inflightGets.set(dedupeKey, exec);
    }

    return exec;
  }

  return {
    get: (path, options = {}) => request(path, { method: 'GET', ...options }),
    post: (path, body, options = {}) =>
      request(path, {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...options
      }),
    put: (path, body, options = {}) =>
      request(path, {
        method: 'PUT',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...options
      }),
    delete: (path, options = {}) => request(path, { method: 'DELETE', ...options })
  };
}

const defaultApi = createLifelinesApi();

const syncLifelines = async (buyerId, password) => {
  let pushToken = '';
  try { pushToken = String(localStorage.getItem('rcm_push_token') || '').trim(); } catch {}
  const response = await defaultApi.post('/sync', {
    buyerId,
    password,
    ...(pushToken.length >= 20 && pushToken.length <= 512 ? { fcmToken: pushToken, platform: 'WEB' } : {})
  });
  const token = response?.lifelinesToken || response?.token;
  if (response?.success && token) {
    setToken(token);
  }
  return response;
};

const clearLifelinesStorage = () => {
  clearToken();
  inflightGets.clear();
  try {
    ['rcm_active_buyer_id', 'rcm_buyer_id', TOKEN_KEY, ALT_TOKEN_KEY].forEach((k) => {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    });
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('rcm_ov_snap_') || k.startsWith('lifelines_'))) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {}
};

const logoutLifelines = async (payload = {}) => {
  let pushToken = '';
  try { pushToken = String(localStorage.getItem('rcm_push_token') || '').trim(); } catch {}
  const body = {
    ...(payload || {}),
    ...(pushToken.length >= 20 && pushToken.length <= 512 ? { fcmToken: pushToken } : {})
  };
  try {
    return await defaultApi.post('/logout', body);
  } finally {
    clearLifelinesStorage();
    try { localStorage.removeItem('rcm_push_bound_state'); } catch {}
  }
};

const getLifelinesOverview = (buyerId, monthKey, opts) => {
  const isOptsObj = monthKey && typeof monthKey === 'object';
  const resolvedMonth = isOptsObj ? '' : String(monthKey || '').trim();
  const resolvedOpts = isOptsObj ? monthKey : opts;
  const qs = resolvedMonth ? `?monthKey=${encodeURIComponent(resolvedMonth)}` : '';
  return defaultApi.get(`/overview/${buyerId}${qs}`, resolvedOpts);
};

const getActivePurchasers = (buyerId, { monthKey, leg, page = 1, limit = 5000 } = {}, opts) => {
  const parts = [];
  if (monthKey) parts.push(`monthKey=${encodeURIComponent(monthKey)}`);
  if (leg) parts.push(`leg=${encodeURIComponent(leg)}`);
  if (page) parts.push(`page=${encodeURIComponent(page)}`);
  if (limit) parts.push(`limit=${encodeURIComponent(limit)}`);
  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';
  return defaultApi.get(`/active-purchasers/${buyerId}${qs}`, opts);
};

const getActiveBuilders = (buyerId, { monthKey, leg, page = 1, limit = 5000 } = {}, opts) => {
  const parts = [];
  if (monthKey) parts.push(`monthKey=${encodeURIComponent(monthKey)}`);
  if (leg) parts.push(`leg=${encodeURIComponent(leg)}`);
  if (page) parts.push(`page=${encodeURIComponent(page)}`);
  if (limit) parts.push(`limit=${encodeURIComponent(limit)}`);
  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';
  return defaultApi.get(`/active-builders/${buyerId}${qs}`, opts);
};

const getNewJoinings = (buyerId, { months = 3, monthKey, limit } = {}, opts) => {
  const parts = [];
  if (months !== undefined) parts.push(`months=${months}`);
  if (monthKey) parts.push(`monthKey=${encodeURIComponent(monthKey)}`);
  if (limit) parts.push(`limit=${limit}`);
  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';
  return defaultApi.get(`/new-joinings/${buyerId}${qs}`, opts);
};

const getTreeChildren = (buyerId, parentId) =>
  defaultApi.get(`/tree-children?buyerId=${buyerId}&parentId=${parentId}`);
const getMemberFullProfile = (buyerId, memberId) =>
  defaultApi.get(`/member/${memberId}?rootBuyerId=${buyerId}`);
const getAssistantQuery = (buyerId, query, monthKey) =>
  defaultApi.get(
    `/assistant-query?buyerId=${buyerId}&q=${encodeURIComponent(query || 'all')}${monthKey ? `&monthKey=${monthKey}` : ''}`
  );
const getSyncStatus = (buyerId) => defaultApi.get(`/status/${buyerId}`);
const searchLifelines = (rootBuyerId, searchQuery, limit = 20) =>
  defaultApi.get(`/search?rootBuyerId=${rootBuyerId}&q=${encodeURIComponent(searchQuery)}&limit=${limit}`);
const updateCustomPhoto = (buyerId, customPhotoUrl) =>
  defaultApi.post('/photo', { buyerId, custom_photo_url: customPhotoUrl });

export {
  createLifelinesApi,
  getLifelinesToken,
  setLifelinesToken,
  clearLifelinesToken,
  clearLifelinesStorage,
  getToken,
  setToken,
  clearToken,
  syncLifelines,
  logoutLifelines,
  getLifelinesOverview,
  getActivePurchasers,
  getActiveBuilders,
  getNewJoinings,
  getTreeChildren,
  getMemberFullProfile,
  getAssistantQuery,
  getSyncStatus,
  searchLifelines,
  updateCustomPhoto,
  API_BASE
};

export default defaultApi;