import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import {
  ShieldCheck, Activity, TreePine, Sparkles, RefreshCw, LogOut, Search, Phone,
  MessageCircle, X, ArrowUpRight, Info,
  Users, TrendingUp, UserCheck, Wallet, Lock, Eye, EyeOff, Crown, Award, Clock,
  MailCheck, Calendar
} from 'lucide-react';
import socketService from '../../services/socketService';
import * as lifelinesApi from '../../services/lifelinesApiClient';
import ActiveBuildersTab from './ActiveBuildersTab';
import ReportsTab from './ReportsTab';
import TeamTree from '../Lifelines/TeamTree';
import './LifelinesPage.css';

const {
  syncLifelines,
  logoutLifelines,
  getLifelinesOverview,
  getMemberFullProfile
} = lifelinesApi;

const ACTIVE_ID_KEY = 'rcm_active_buyer_id';
const COLORS = { green: '#16A34A', red: '#DC2626', slate: '#94A3B8', amber: '#F59E0B', mu: '#64748B' };
const MIN_LOADER_MS = 700;
const PULL_TRIGGER = 64;
const REFRESH_COOLDOWN_MS = 1500;
const OVERVIEW_CACHE_TTL_MS = 15000;

const numberFmt = new Intl.NumberFormat('en-IN');
const formatNumber = (v) => numberFmt.format(Number(v || 0));

const formatCompactIndian = (v, { compactFrom = 1e5 } = {}) => {
  const num = Number(v || 0);
  if (!Number.isFinite(num)) return '0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e7) {
    const cr = abs / 1e7;
    const str = cr >= 100
      ? numberFmt.format(Math.round(cr))
      : cr.toFixed(cr >= 10 ? 1 : 2).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
    return `${sign}${str} Cr`;
  }
  if (abs >= compactFrom && abs >= 1e5) {
    const lk = abs / 1e5;
    const str = lk.toFixed(lk >= 10 ? 1 : 2).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
    return `${sign}${str} L`;
  }
  return numberFmt.format(Math.round(num));
};

const nid = (n) => String(n?.buyer_id ?? n?.id ?? '');
const isTerminatedItem = (n) =>
  Number(n?.status ?? 1) === 0 || String(n?.statusLabel || '').toUpperCase() === 'TERMINATED';

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};

function getApiRoot() {
  const base = lifelinesApi.API_BASE || process.env.REACT_APP_API_URL || '';
  const cleanBase = String(base).replace(/\/+$/, '');
  if (!cleanBase) return '/api';
  if (cleanBase.endsWith('/api/lifelines')) return cleanBase.replace(/\/lifelines$/, '');
  return cleanBase.endsWith('/api') ? cleanBase : `${cleanBase}/api`;
}

function getLifelinesToken() {
  return (
    (typeof lifelinesApi.getLifelinesToken === 'function' ? lifelinesApi.getLifelinesToken() : '') ||
    store.get('lifelines_token') ||
    store.get('rcm_lifelines_token') ||
    store.get('token') ||
    ''
  );
}

async function fetchLifelinesJson(path) {
  const token = getLifelinesToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['x-lifelines-token'] = token;
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${getApiRoot()}${path}`, {
    method: 'GET',
    headers,
    credentials: 'include',
    cache: 'no-store'
  });
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  if (!res.ok) {
    const err = new Error(body?.message || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return body;
}

async function callLiveCheck(buyerId) {
  if (!buyerId) return { pvChanged: false, deltaTriggered: false };
  const exportName = ['live', 'Check', 'Lifelines'].join('');
  const fn = lifelinesApi ? lifelinesApi[exportName] : null;
  if (typeof fn === 'function') {
    return fn(buyerId);
  }
  if (!getLifelinesToken()) {
    return { pvChanged: false, deltaTriggered: false };
  }
  return fetchLifelinesJson(`/lifelines/live-check/${encodeURIComponent(buyerId)}`);
}

async function fetchOverviewForMonth(buyerId, monthKey, isPastMonth) {
  if (!isPastMonth && typeof getLifelinesOverview === 'function') {
    return getLifelinesOverview(buyerId);
  }
  return fetchLifelinesJson(`/lifelines/overview/${encodeURIComponent(buyerId)}?monthKey=${encodeURIComponent(monthKey)}`);
}

async function fetchActivePurchasersForMonth(buyerId, monthKey) {
  return fetchLifelinesJson(
    `/lifelines/active-purchasers/${encodeURIComponent(buyerId)}?monthKey=${encodeURIComponent(monthKey)}`
  );
}

async function fetchMemberProfileForMonth(rootId, memberId, monthKey, isPastMonth) {
  if (!isPastMonth && typeof getMemberFullProfile === 'function') {
    return getMemberFullProfile(rootId, memberId);
  }
  return fetchLifelinesJson(
    `/lifelines/member/${encodeURIComponent(memberId)}?rootBuyerId=${encodeURIComponent(rootId)}&monthKey=${encodeURIComponent(monthKey)}`
  );
}

const getInitials = (v) => {
  const t = String(v || '').trim();
  if (!t) return 'TD';
  if (/^\d+$/.test(t)) return t.slice(0, 2);
  const p = t.split(/\s+/).filter(Boolean);
  return p.length === 1 ? p[0].slice(0, 2).toUpperCase() : (p[0][0] + p[1][0]).toUpperCase();
};
const formatJoinDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
const formatMonthKeyLabel = (mKey) => {
  const clean = String(mKey || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(clean)) return '';
  const y = Number(clean.slice(0, 4));
  const m = Number(clean.slice(4, 6)) - 1;
  return new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
};
const formatKyc = (s) => {
  if (s === null || s === undefined || s === '') return '—';
  if (s === 1 || s === 'A') return 'Active';
  if (s === 0 || s === 'T') return 'Terminated';
  return String(s);
};
const formatPersonLabel = (name, id) => {
  if (name && id) return `${name} (ID ${id})`;
  if (name) return String(name);
  if (id) return `ID ${id}`;
  return '';
};

const toWhatsappNumber = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 ? d : '';
};
const getActiveSocket = () => {
  if (typeof socketService?.on === 'function') return socketService;
  return socketService?.getSocket?.() || socketService?.socket || null;
};

// ---------------------------------------------------------------------------
// Shared Components
// ---------------------------------------------------------------------------
const Avatar = memo(function Avatar({ name, id, photoUrl, color, size = 56, fontSize = 16 }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photoUrl]);
  return (
    <div className="ll-av" style={{ width: size, height: size, border: `${size < 44 ? 2 : 3}px solid ${color}`, color }}>
      {photoUrl && !failed
        ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
        : <span style={{ fontSize }}>{getInitials(name || id)}</span>}
    </div>
  );
});

function MonthYearPicker({ selectedYear, setSelectedYear, selectedMonth, setSelectedMonth, years, compact = false }) {
  const h = compact ? 36 : 40;
  const fs = compact ? 12.5 : 13;
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
      <select
        className="ll-in"
        aria-label="Month"
        style={{ width: compact ? 104 : 124, height: h, fontSize: fs, padding: '0 8px', fontWeight: 700 }}
        value={selectedMonth}
        onChange={(e) => setSelectedMonth(e.target.value)}
      >
        {Array.from({ length: 12 }, (_, i) => {
          const m = String(i + 1).padStart(2, '0');
          return (
            <option key={m} value={m}>
              {new Date(2000, i, 1).toLocaleString('en-IN', { month: compact ? 'short' : 'long' })}
            </option>
          );
        })}
      </select>
      <select
        className="ll-in"
        aria-label="Year"
        style={{ width: compact ? 76 : 90, height: h, fontSize: fs, padding: '0 8px', fontWeight: 700 }}
        value={selectedYear}
        onChange={(e) => setSelectedYear(e.target.value)}
      >
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  );
}

const LOADER_STEPS = [
  'Connecting securely',
  'Reading your group structure',
  'Calculating PV for every member',
  'Preparing your dashboard'
];

function LiveLoader({ full = false, note }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(x + 1, LOADER_STEPS.length - 1)), 600);
    return () => clearInterval(t);
  }, []);
  return (
    <div className={`ll-ld${full ? ' full' : ''}`} role="status" aria-live="polite">
      <div className="ll-orb"><span /><span /><Crown size={28} /></div>
      <div className="ll-ldt">{LOADER_STEPS[i]}...</div>
      <div className="ll-ldb"><i /></div>
      <div className="ll-lds">{note || 'Fetching your latest live data'}</div>
      <div className="ll-skel" aria-hidden="true">{[0, 1, 2, 3].map((k) => <div key={k} className="ll-sk" />)}</div>
    </div>
  );
}

function HealthBar({ active, inactive, terminated }) {
  const sum = Math.max(1, active + inactive + terminated);
  const w = (x) => `${(x / sum) * 100}%`;
  return (
    <>
      <div className="ll-hb" role="img" aria-label={`${active} active, ${inactive} inactive, ${terminated} terminated`}>
        <i style={{ width: w(active), background: COLORS.green }} />
        <i style={{ width: w(inactive), background: COLORS.amber }} />
        <i style={{ width: w(terminated), background: COLORS.red }} />
      </div>
      <div className="ll-lg">
        <span><b style={{ background: COLORS.green }} />Active {formatNumber(active)}</span>
        <span><b style={{ background: COLORS.amber }} />Inactive (0 PV) {formatNumber(inactive)}</span>
        <span><b style={{ background: COLORS.red }} />Terminated {formatNumber(terminated)}</span>
      </div>
    </>
  );
}

function SyncPill({ buyerId, onComplete }) {
  const [t, setT] = useState(null);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);

  useEffect(() => {
    const socket = getActiveSocket();
    if (!socket || !buyerId) return undefined;
    let hideTimer;
    let flushTimer;
    let latest = null;
    const handle = (data) => {
      if (!data || String(data.buyerId) !== String(buyerId)) return;
      latest = data;
      if (data.isComplete) {
        clearTimeout(flushTimer); flushTimer = null;
        setT(data);
        if (onCompleteRef.current) onCompleteRef.current(data);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => setT(null), 2500);
        return;
      }
      if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; setT(latest); }, 500);
    };
    socket.on('LIFELINES_SYNC_PROGRESS', handle);
    return () => {
      clearTimeout(hideTimer); clearTimeout(flushTimer);
      if (socket.off) socket.off('LIFELINES_SYNC_PROGRESS', handle);
    };
  }, [buyerId]);

  if (!t) return null;
  const isError = t.status === 'error';
  const done = t.isComplete && !isError;
  const countVal = Number(t.totalParsed || t.count || 0);
  return (
    <div className="ll-sync-slim" role="status" aria-live="polite">
      <span
        className="ll-dot"
        style={{
          width: 7,
          height: 7,
          background: isError ? COLORS.red : COLORS.green,
          animation: t.isComplete ? 'none' : 'llPulse 1.2s infinite'
        }}
      />
      <span>
        {isError
          ? 'Sync interrupted'
          : done
            ? 'Group data updated'
            : `Updating group in background...${countVal > 0 ? ` (${formatNumber(countVal)})` : ''}`}
      </span>
    </div>
  );
}

function SetupPendingModal({ info, onClose }) {
  if (!info) return null;
  return (
    <div className="ll-modal-ov" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="ll-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="ll-modal-badge"><Clock size={24} /></div>
        <h3 style={{ margin: 0, fontFamily: 'var(--fd)', fontSize: 20 }}>Lifeline Setup In Progress (Within 24 Hours)</h3>
        <p style={{ margin: '8px 0 14px', fontSize: 13.5, color: COLORS.mu, lineHeight: 1.55 }}>
          {info.message || 'Your Lifeline setup is in progress and will be ready within 24 hours. We will notify you via email once completed.'}
        </p>

        <div className="ll-kv" style={{ marginBottom: 14 }}>
          <div className="k">Buyer ID & Status</div>
          <div className="v">ID {info.buyerId} • {info.status || 'PENDING_BUILD'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12, color: '#0369A1', fontWeight: 700 }}>
            <MailCheck size={15} />
            <span>Notification will be sent once your tree is ready.</span>
          </div>
        </div>

        <button type="button" className="ll-btn p" style={{ width: '100%' }} onClick={onClose}>
          <span>Got it</span>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Connect screen
// ---------------------------------------------------------------------------
function ConnectScreen({ canClose, onClose, loginId, setLoginId, password, setPassword, formError, isConnecting, onConnect, subtitle }) {
  const [showPass, setShowPass] = useState(false);
  return (
    <div className="lc" role="dialog" aria-modal="true" aria-labelledby="lc-title">
      {canClose && <button type="button" className="lc-x" aria-label="Close" onClick={onClose}><X size={18} /></button>}
      <div className="lc-card">
        <div className="lc-emblem"><ShieldCheck size={28} /></div>
        <h2 id="lc-title">{canClose ? 'Update your live data' : 'Connect your account'}</h2>
        <div className="tag">{subtitle || 'Sign in with your Buyer ID and password to sync your group, PV, and purchase data.'}</div>

        <div className="lc-field">
          <label htmlFor="ll-buyer">Buyer ID</label>
          <div className="lc-inw">
            <Users size={18} className="lead" />
            <input id="ll-buyer" className="lc-input" value={loginId} onChange={(e) => setLoginId(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric" maxLength={10} autoComplete="username" placeholder="Enter your Buyer ID" />
          </div>
        </div>
        <div className="lc-field">
          <label htmlFor="ll-pass">Password</label>
          <div className="lc-inw">
            <Lock size={18} className="lead" />
            <input id="ll-pass" className="lc-input" type={showPass ? 'text' : 'password'} value={password}
              onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Enter your password"
              onKeyDown={(e) => { if (e.key === 'Enter' && !isConnecting) onConnect(); }} />
            <button type="button" className="lc-eye" aria-label={showPass ? 'Hide password' : 'Show password'} onClick={() => setShowPass((s) => !s)}>
              {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        {formError && <div className="lc-error" role="alert">{formError}</div>}

        <button type="button" className="lc-cta" onClick={onConnect} disabled={isConnecting}>
          {isConnecting ? (<><span className="lc-spin" />Verifying...</>) : (<><Sparkles size={18} />{canClose ? 'Update my data' : 'Connect now'}</>)}
        </button>

        <div className="lc-trust">
          <div><Lock size={16} />Password never stored</div>
          <div><ShieldCheck size={16} />Secure connection</div>
          <div><Users size={16} />Private to you</div>
        </div>
        <div className="lc-note">Your password is used only to verify your session and is never saved.</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function LifelinesPage() {
  const [initialId] = useState(() => store.get(ACTIVE_ID_KEY) || store.get('rcm_buyer_id') || '');
  const nowD = new Date();
  const currentYearStr = String(nowD.getFullYear());
  const currentMonthStr = String(nowD.getMonth() + 1).padStart(2, '0');
  const currentMonthKey = `${currentYearStr}${currentMonthStr}`;

  const [activeBuyerId, setActiveBuyerId] = useState(initialId);
  const [loginId, setLoginId] = useState(initialId);
  const [password, setPassword] = useState('');
  const [showSyncModal, setShowSyncModal] = useState(!initialId);
  const [modalSubtitle, setModalSubtitle] = useState('');
  const [formError, setFormError] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [booting, setBooting] = useState(Boolean(initialId));
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeType, setNoticeType] = useState('error');
  const [setupPendingInfo, setSetupPendingInfo] = useState(null);

  const [overview, setOverview] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [treeRefreshToken, setTreeRefreshToken] = useState(0);

  const [selectedMember, setSelectedMember] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [joiningLegTab, setJoiningLegTab] = useState('all');
  const [historyMonthFilter, setHistoryMonthFilter] = useState('all');

  const [selectedYear, setSelectedYear] = useState(currentYearStr);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const monthKey = `${selectedYear}${selectedMonth}`;
  const isViewingPastMonth = monthKey !== currentMonthKey;

  const [purchasersOpen, setPurchasersOpen] = useState(false);
  const [purchasersLeg, setPurchasersLeg] = useState('all');
  const [purchasersSearch, setPurchasersSearch] = useState('');
  const [purchasersLoading, setPurchasersLoading] = useState(false);
  const [purchasersPayload, setPurchasersPayload] = useState({
    rootLegs: [],
    byLeg: {},
    data: [],
    totalActivePurchasers: 0,
    selfPurchased: false,
    selfPurchaser: null,
    hasSnapshotData: true
  });

  const [gate, setGate] = useState(Boolean(initialId));
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const apiRoot = useMemo(() => getApiRoot(), []);
  const sessionRef = useRef(0);
  const activeIdRef = useRef(activeBuyerId);
  const monthKeyRef = useRef(monthKey);
  const isPastMonthRef = useRef(isViewingPastMonth);
  const purchasersOpenRef = useRef(purchasersOpen);
  const purchasersReqRef = useRef(0);
  const overviewInflightRef = useRef(new Map());
  const overviewCacheRef = useRef(new Map());
  const loadedPurchasersKeyRef = useRef('');
  const lastCompleteRef = useRef(0);
  const lastRefreshAtRef = useRef(0);
  const profileInflightRef = useRef(new Set());
  const visitedRef = useRef({});
  const pullRef = useRef({ x: 0, y: 0, active: false, val: 0 });
  const refreshFnRef = useRef(null);
  const firstMonthEffectRef = useRef(true);

  useEffect(() => { activeIdRef.current = activeBuyerId; }, [activeBuyerId]);
  useEffect(() => { monthKeyRef.current = monthKey; isPastMonthRef.current = isViewingPastMonth; }, [monthKey, isViewingPastMonth]);
  useEffect(() => { purchasersOpenRef.current = purchasersOpen; }, [purchasersOpen]);

  const handleSessionExpired = useCallback(() => {
    const id = activeIdRef.current;
    if (id) setLoginId(id);
    setModalSubtitle('Your session expired. Sign in once to unlock fresh live data.');
    setShowSyncModal(true);
  }, []);

  const resetSessionState = useCallback(() => {
    sessionRef.current += 1;
    profileInflightRef.current.clear();
    overviewInflightRef.current.clear();
    overviewCacheRef.current.clear();
    visitedRef.current = {};
    loadedPurchasersKeyRef.current = '';
    setOverview(null);
    setPurchasersPayload({
      rootLegs: [],
      byLeg: {},
      data: [],
      totalActivePurchasers: 0,
      selfPurchased: false,
      selfPurchaser: null,
      hasSnapshotData: true
    });
    setPurchasersOpen(false);
    setSelectedMember(null);
    setDrawerOpen(false);
    setSyncing(false);
    setLoadError('');
    setActiveBuyerId('');
  }, []);

  const loadOverview = useCallback(async (id, mKey, isPast, sid, { force = false } = {}) => {
    const cacheKey = `${id}:${mKey}:${isPast ? 1 : 0}`;
    if (!force) {
      const cached = overviewCacheRef.current.get(cacheKey);
      if (cached && Date.now() - cached.at < OVERVIEW_CACHE_TTL_MS) {
        if (sid === sessionRef.current) {
          setOverview(cached.data);
          if (!isPast && cached.data?.crawl?.running) setSyncing(true);
        }
        return;
      }
      const existingPromise = overviewInflightRef.current.get(cacheKey);
      if (existingPromise) {
        await existingPromise;
        return;
      }
    }

    const reqPromise = (async () => {
      try {
        const json = await fetchOverviewForMonth(id, mKey, isPast);
        if (sid !== sessionRef.current) return;
        if (json?.success && json.data) {
          overviewCacheRef.current.set(cacheKey, { at: Date.now(), data: json.data });
          setOverview(json.data);
          if (!isPast && json.data?.crawl?.running) setSyncing(true);
        } else {
          setOverview(null);
        }
      } catch (e) {
        if (sid === sessionRef.current) {
          setOverview(null);
          if (e.status === 401) {
            handleSessionExpired();
          } else if (e.status !== 429) {
            setLoadError('Could not load your latest data. Pull down to try again.');
          }
        }
      } finally {
        if (overviewInflightRef.current.get(cacheKey) === reqPromise) {
          overviewInflightRef.current.delete(cacheKey);
        }
      }
    })();

    overviewInflightRef.current.set(cacheKey, reqPromise);
    await reqPromise;
  }, [handleSessionExpired]);

  const loadPurchasers = useCallback(async (id, mKey, sid, { force = false } = {}) => {
    const cacheKey = `${id}:${mKey}`;
    if (!force && loadedPurchasersKeyRef.current === cacheKey) return;
    const rid = ++purchasersReqRef.current;
    loadedPurchasersKeyRef.current = cacheKey;
    setPurchasersLoading(true);
    try {
      const json = await fetchActivePurchasersForMonth(id, mKey);
      if (sid !== sessionRef.current || rid !== purchasersReqRef.current) return;
      if (json?.success) {
        const cleanData = (Array.isArray(json.data) ? json.data : []).filter((p) => !isTerminatedItem(p));
        const cleanByLeg = {};
        if (json.byLeg && typeof json.byLeg === 'object') {
          Object.keys(json.byLeg).forEach((k) => {
            cleanByLeg[k] = (Array.isArray(json.byLeg[k]) ? json.byLeg[k] : []).filter((p) => !isTerminatedItem(p));
          });
        }
        setPurchasersPayload({
          rootLegs: Array.isArray(json.rootLegs) ? json.rootLegs : [],
          byLeg: cleanByLeg,
          data: cleanData,
          totalActivePurchasers: Number(json.totalActivePurchasers || 0),
          selfPurchased: Boolean(json.selfPurchased),
          selfPurchaser: json.selfPurchaser && !isTerminatedItem(json.selfPurchaser) ? json.selfPurchaser : null,
          hasSnapshotData: json.hasSnapshotData !== false
        });
      } else {
        setPurchasersPayload((prev) => ({ ...prev, rootLegs: [], byLeg: {}, data: [], totalActivePurchasers: 0 }));
      }
    } catch (e) {
      if (sid === sessionRef.current && rid === purchasersReqRef.current) {
        loadedPurchasersKeyRef.current = '';
        setPurchasersPayload((prev) => ({ ...prev, rootLegs: [], byLeg: {}, data: [] }));
        if (e.status === 401) handleSessionExpired();
      }
    } finally {
      if (sid === sessionRef.current && rid === purchasersReqRef.current) setPurchasersLoading(false);
    }
  }, [handleSessionExpired]);

  const openPurchasersModal = useCallback((initialLeg = 'all') => {
    setPurchasersLeg(initialLeg);
    setPurchasersSearch('');
    setPurchasersOpen(true);
    const id = activeIdRef.current;
    const mKey = monthKeyRef.current;
    if (id && !purchasersLoading) {
      loadPurchasers(id, mKey, sessionRef.current);
    }
  }, [loadPurchasers, purchasersLoading]);

  const verifyLiveOnVisit = useCallback(async (id, sid) => {
    try {
      const lc = await callLiveCheck(id);
      if (sid !== sessionRef.current) return { waitForSync: false };
      if (lc?.sessionExpired) {
        handleSessionExpired();
        return { waitForSync: false, sessionExpired: true };
      }
      if (lc?.pvChanged || lc?.deltaTriggered) {
        setSyncing(true);
        return { waitForSync: true };
      }
      return { waitForSync: false };
    } catch (e) {
      if (sid === sessionRef.current && e.status === 401) {
        handleSessionExpired();
        return { waitForSync: false, sessionExpired: true };
      }
      return { waitForSync: false };
    }
  }, [handleSessionExpired]);

  const loadAll = useCallback(async (id, { skipLiveCheck = false } = {}) => {
    if (!id) return;
    const sid = sessionRef.current;
    const mKey = monthKeyRef.current;
    const isPast = isPastMonthRef.current;
    setLoadError('');
    setBooting(true);
    loadedPurchasersKeyRef.current = '';
    overviewCacheRef.current.clear();

    try {
      if (!skipLiveCheck && !isPast) {
        const liveRes = await verifyLiveOnVisit(id, sid);
        if (sid !== sessionRef.current) return;
        if (liveRes?.sessionExpired) {
          setBooting(false);
          return;
        }
      }
      await loadOverview(id, mKey, isPast, sid, { force: true });
      if (sid !== sessionRef.current) return;
      if (purchasersOpenRef.current) {
        loadPurchasers(id, mKey, sid, { force: true });
      }
    } finally {
      if (sid === sessionRef.current) setBooting(false);
    }
  }, [loadOverview, loadPurchasers, verifyLiveOnVisit]);

  useEffect(() => {
    if (initialId) loadAll(initialId); else setShowSyncModal(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (firstMonthEffectRef.current) { firstMonthEffectRef.current = false; return; }
    const id = activeIdRef.current;
    if (!id) return;
    const sid = sessionRef.current;
    loadedPurchasersKeyRef.current = '';
    loadOverview(id, monthKey, isViewingPastMonth, sid);
    if (purchasersOpenRef.current) {
      loadPurchasers(id, monthKey, sid, { force: true });
    }
  }, [monthKey, isViewingPastMonth, loadOverview, loadPurchasers]);

  const handleSyncComplete = useCallback(() => {
    const now = Date.now();
    if (now - lastCompleteRef.current < 3000) return;
    lastCompleteRef.current = now;
    setSyncing(false);
    setTreeRefreshToken((t) => t + 1);
    if (activeIdRef.current) loadAll(activeIdRef.current, { skipLiveCheck: true });
  }, [loadAll]);

  useEffect(() => {
    const socket = getActiveSocket();
    if (!socket || !activeBuyerId) return undefined;
    const onNewJoining = (evt) => {
      if (!evt || String(evt.rootBuyerId) !== String(activeBuyerId)) return;
      setNoticeType('ok');
      setNotice(`New joining detected: ${evt.name || `ID ${evt.buyer_id}`} (ID ${evt.buyer_id})`);
      overviewCacheRef.current.clear();
      setTreeRefreshToken((t) => t + 1);
    };
    socket.on('tree:new-joining', onNewJoining);
    return () => {
      if (socket.off) socket.off('tree:new-joining', onNewJoining);
    };
  }, [activeBuyerId]);

  useEffect(() => {
    if (!drawerOpen && !purchasersOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setPurchasersOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, purchasersOpen]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!showSyncModal) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [showSyncModal]);

  useEffect(() => {
    if (!activeBuyerId || visitedRef.current[activeTab]) { setGate(false); return undefined; }
    setGate(true);
    const t = setTimeout(() => { visitedRef.current[activeTab] = true; setGate(false); }, MIN_LOADER_MS);
    return () => clearTimeout(t);
  }, [activeTab, activeBuyerId]);

  const doRefresh = useCallback(async () => {
    if (!activeIdRef.current || refreshing) return;
    const now = Date.now();
    if (now - lastRefreshAtRef.current < REFRESH_COOLDOWN_MS) return;
    lastRefreshAtRef.current = now;
    setRefreshing(true);
    try {
      setTreeRefreshToken((t) => t + 1);
      await loadAll(activeIdRef.current);
    } finally {
      setTimeout(() => setRefreshing(false), 500);
    }
  }, [loadAll, refreshing]);
  useEffect(() => { refreshFnRef.current = doRefresh; }, [doRefresh]);

  useEffect(() => {
    const p = pullRef.current;
    const onStart = (e) => {
      const blocked = window.scrollY > 0 || document.body.style.overflow === 'hidden' || e.target.closest?.('.ll-ov,.ll-tw,.tdt');
      p.active = !blocked;
      if (p.active) {
        p.x = e.touches[0].clientX;
        p.y = e.touches[0].clientY;
      }
    };
    const onMove = (e) => {
      if (!p.active) return;
      const dx = Math.abs(e.touches[0].clientX - p.x);
      const dy = e.touches[0].clientY - p.y;
      if (dx > Math.abs(dy)) {
        if (p.val) { p.val = 0; setPull(0); }
        return;
      }
      if (dy > 0 && window.scrollY <= 0) { p.val = Math.min(110, dy * 0.5); setPull(p.val); }
      else if (p.val) { p.val = 0; setPull(0); }
    };
    const onEnd = () => {
      if (!p.active) return;
      p.active = false;
      const trigger = p.val >= PULL_TRIGGER;
      p.val = 0; setPull(0);
      if (trigger) refreshFnRef.current?.();
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  const handleSyncConnect = async () => {
    if (isConnecting) return;
    const id = loginId.trim();
    if (!/^\d{6,10}$/.test(id)) { setFormError('Enter a valid Buyer ID (digits only).'); return; }
    if (!password) { setFormError('Enter your password.'); return; }
    setIsConnecting(true);
    setFormError('');
    try {
      const json = await syncLifelines(id, password);
      const token = json?.lifelinesToken || json?.token;
      if (!json?.success || !token) throw new Error(json?.message || 'Connection failed.');
      store.set('lifelines_token', token);

      if (json?.pendingBuild || json?.status === 'PENDING_BUILD') {
        store.set(ACTIVE_ID_KEY, id);
        store.set('rcm_buyer_id', id);
        setActiveBuyerId(id);
        activeIdRef.current = id;
        setPassword('');
        setModalSubtitle('');
        setShowSyncModal(false);
        setBooting(false);
        setSetupPendingInfo({
          buyerId: id,
          status: 'PENDING_BUILD',
          message: json?.message || 'Your Lifeline setup is in progress and will be ready within 24 hours. We will notify you via email once completed.'
        });
        return;
      }

      if (id !== activeIdRef.current) resetSessionState();
      store.set(ACTIVE_ID_KEY, id);
      store.set('rcm_buyer_id', id);
      setActiveBuyerId(id);
      activeIdRef.current = id;
      setSelectedYear(currentYearStr);
      setSelectedMonth(currentMonthStr);
      setPassword('');
      setModalSubtitle('');
      setShowSyncModal(false);
      setSyncing(true);
      setBooting(true);

      if (json?.macroData) {
        setOverview((prev) => ({
          ...(prev || {}),
          buyer_id: Number(id),
          name: json.macroData.name || prev?.name,
          total_pv: json.macroData.total_pv ?? prev?.total_pv ?? 0,
          self_pv: json.macroData.self_pv ?? prev?.self_pv ?? 0,
          synced: true,
          identity: {
            ...(prev?.identity || {}),
            ...(json.identity || {}),
            buyer_id: Number(id),
            name: json.macroData.name || prev?.identity?.name
          }
        }));
      }

      await loadAll(id, { skipLiveCheck: true });
    } catch (e) {
      setFormError(e.message || 'Unable to reach the server. Please try again.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    try { await logoutLifelines(); } catch (e) { /* best effort */ }
    ['rcm_active_buyer_id', 'rcm_buyer_id', 'lifelines_token', 'rcm_lifelines_token'].forEach(store.del);
    resetSessionState();
    setLoginId(''); setPassword(''); setFormError(''); setModalSubtitle('');
    setActiveTab('overview');
    setShowSyncModal(true);
  };

  const openMemberDetails = useCallback(async (node) => {
    const memberId = nid(node);
    if (!memberId || !activeIdRef.current) return;
    const inflightKey = `${memberId}:${monthKeyRef.current}`;
    if (profileInflightRef.current.has(inflightKey)) return;
    profileInflightRef.current.add(inflightKey);
    const sid = sessionRef.current;
    try {
      const json = await fetchMemberProfileForMonth(
        activeIdRef.current,
        memberId,
        monthKeyRef.current,
        isPastMonthRef.current
      );
      if (sid !== sessionRef.current) return;
      if (json?.success) {
        setJoiningLegTab('all');
        setHistoryMonthFilter('all');
        setSelectedMember({ ...node, ...(json.data || {}) });
        setDrawerOpen(true);
      }
    } catch (e) {
      if (e.status !== 401) {
        setNoticeType('error');
        setNotice(e.message || 'Could not open member profile.');
      }
    } finally {
      profileInflightRef.current.delete(inflightKey);
    }
  }, []);

  const resetToLiveMonth = useCallback(() => {
    setSelectedYear(currentYearStr);
    setSelectedMonth(currentMonthStr);
  }, [currentYearStr, currentMonthStr]);

  const ovData = overview || {};
  const totalNetworkPv = ovData.total_pv ?? ovData.totals?.totalPv ?? 0;
  const selfPurchasePv = ovData.self_pv ?? ovData.totals?.selfPv ?? 0;
  const totalTeamRepurchaseAmt = ovData.total_repurchase_amt ?? ovData.totals?.totalRepurchaseAmt ?? 0;
  const selfRepurchaseAmt = ovData.self_repurchase_amt ?? ovData.repurchase_amt ?? 0;
  const activeCount = Number(ovData.active_purchasers ?? ovData.totals?.activePurchasers ?? ovData.totals?.active ?? 0);
  const inactiveCount = Number(ovData.inactive_members ?? ovData.totals?.inactive ?? ovData.totals?.zeroPv ?? 0);
  const terminatedCount = Number(ovData.terminated_members ?? ovData.totals?.terminated ?? 0);
  const totalTeamCount = ovData.total_team ?? ovData.totals?.totalMembers ?? 0;
  const directLegs = useMemo(() => ovData.directLegs || ovData.legs || [], [ovData.directLegs, ovData.legs]);
  const rootIdentity = ovData.identity || {};
  const photoUrl = rootIdentity.photo_url || null;
  const crawlRunning = Boolean(!isViewingPastMonth && (syncing || ovData.crawl?.running));
  const showLoader = Boolean(activeBuyerId) && (gate || booting);
  const activePct = Math.round((activeCount / Math.max(1, activeCount + inactiveCount + terminatedCount)) * 100);

  const rootInfo = useMemo(() => ({
    name: rootIdentity.name || `Leader #${activeBuyerId}`,
    photo_url: photoUrl,
    max_pin: rootIdentity.max_pin || rootIdentity.highest_pin,
    curr_pin: rootIdentity.curr_pin,
    self_pv: selfPurchasePv,
    children_count: directLegs.length
  }), [activeBuyerId, rootIdentity.name, rootIdentity.max_pin, rootIdentity.highest_pin, rootIdentity.curr_pin, photoUrl, selfPurchasePv, directLegs.length]);

  const activePurchasersByLeg = useMemo(() => {
    if (Array.isArray(ovData.active_purchasers_by_leg) && ovData.active_purchasers_by_leg.length > 0) {
      return ovData.active_purchasers_by_leg;
    }
    return directLegs.map((l, i) => ({
      leg: l.leg || String.fromCharCode(65 + i),
      leg_type: `Leg ${l.leg || String.fromCharCode(65 + i)}`,
      head_id: l.head_id || l.buyer_id,
      head_name: l.head_name || l.name,
      active_purchasers: Number(l.active_purchasers ?? l.active_members ?? 0),
      pv: l.total_leg_subtree_pv ?? l.pv ?? 0
    }));
  }, [ovData.active_purchasers_by_leg, directLegs]);

  const displayedPurchasers = useMemo(() => {
    let base = [];
    if (purchasersLeg === 'all') {
      base = purchasersPayload.data || [];
    } else if (purchasersLeg === 'SELF') {
      base = purchasersPayload.selfPurchaser ? [purchasersPayload.selfPurchaser] : [];
    } else {
      base = Array.isArray(purchasersPayload.byLeg?.[purchasersLeg])
        ? purchasersPayload.byLeg[purchasersLeg]
        : [];
    }
    const q = purchasersSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) =>
      `${p.buyer_id} ${p.name || ''} ${p.district || ''} ${p.mobile_no || ''} ${p.leg_type || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [purchasersPayload, purchasersLeg, purchasersSearch]);

  const memberPhone = toWhatsappNumber(selectedMember?.mobile || selectedMember?.mobile_no);
  const memberJoinings = useMemo(
    () =>
      selectedMember?.this_month_joinings || {
        total: 0,
        legA: { count: 0, joinings: [] },
        legB: { count: 0, joinings: [] },
        byLeg: {},
        allJoinings: []
      },
    [selectedMember]
  );

  const memberLegsBreakdown = useMemo(() => {
    if (!selectedMember) return [];
    if (Array.isArray(selectedMember.legs) && selectedMember.legs.length > 0) {
      return selectedMember.legs;
    }
    const items = [];
    if (selectedMember.legA) items.push(selectedMember.legA);
    if (selectedMember.legB) items.push(selectedMember.legB);
    return items;
  }, [selectedMember]);

  const memberHistoryMonths = useMemo(() => {
    const list = [];
    const now = new Date();
    for (let i = 0; i < 6; i += 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      list.push({ key, label });
    }
    return list;
  }, []);

  const memberInfoCards = useMemo(() => {
    if (!selectedMember) return [];
    const sponsorVal = formatPersonLabel(selectedMember.sponsor_name, selectedMember.sponsor_id);
    const proposerVal = formatPersonLabel(selectedMember.proposer_name, selectedMember.proposer_id);
    const joinVal = formatJoinDate(selectedMember.join_date);
    const locationVal = [selectedMember.district, selectedMember.state].filter(Boolean).join(', ');
    const maxPinVal = selectedMember.max_pin || (selectedMember.highest_pin && selectedMember.highest_pin !== 'ASSOCIATE BUYER' ? selectedMember.highest_pin : '');
    const grpPvVal = selectedMember.total_group_pv ?? selectedMember.total_pv ?? 0;

    const cards = [
      { k: 'Self PV', v: `${formatNumber(selectedMember.self_pv)} PV` },
      { k: 'Group PV', v: `${formatNumber(grpPvVal)} PV` },
      { k: 'Self Purchase', v: `₹ ${formatNumber(selectedMember.repurchase_amt)}` },
      { k: 'Direct Referrals', v: formatNumber(selectedMember.children_count ?? selectedMember.direct_referrals ?? 0) }
    ];
    if (sponsorVal) cards.push({ k: 'Sponsor', v: sponsorVal, full: true });
    if (proposerVal) cards.push({ k: 'Proposer', v: proposerVal, full: true });
    if (selectedMember.curr_pin) cards.push({ k: 'Current Pin', v: selectedMember.curr_pin });
    if (maxPinVal) cards.push({ k: 'Highest Pin', v: maxPinVal });
    if (joinVal) cards.push({ k: 'Join Date', v: joinVal });
    if (locationVal) cards.push({ k: 'District / State', v: locationVal });
    return cards;
  }, [selectedMember]);

  const legTabs = useMemo(() => {
    const list = [{ id: 'all', label: `All (${formatNumber(memberJoinings.total || 0)})` }];
    const entries = Object.values(memberJoinings.byLeg || {});
    if (entries.length > 0) {
      entries.forEach((entry) => {
        const code = entry.leg_code || String(entry.leg_type || '').replace(/^leg\s*/i, '').trim();
        if (!code) return;
        list.push({
          id: code,
          label: `${entry.leg_type || `Leg ${code}`} (${formatNumber(entry.new_joinings_count || 0)})`
        });
      });
    } else {
      list.push({ id: 'A', label: `Leg A (${formatNumber(memberJoinings.legA?.count || 0)})` });
      list.push({ id: 'B', label: `Leg B (${formatNumber(memberJoinings.legB?.count || 0)})` });
    }
    return list;
  }, [memberJoinings]);

  const displayedJoinings = useMemo(() => {
    let baseList = memberJoinings.allJoinings || [];
    if (joiningLegTab === 'A' && memberJoinings.legA?.joinings) baseList = memberJoinings.legA.joinings;
    else if (joiningLegTab === 'B' && memberJoinings.legB?.joinings) baseList = memberJoinings.legB.joinings;
    else if (joiningLegTab !== 'all') {
      const byLegEntry = memberJoinings.byLeg?.[joiningLegTab];
      baseList = byLegEntry?.joinings || baseList.filter(
        (j) => String(j.leg_code || j.leg_type || '').toUpperCase().includes(String(joiningLegTab).toUpperCase())
      );
    }
    if (historyMonthFilter !== 'all') {
      baseList = baseList.filter((j) => {
        const dt = parseDateLooseClient(j.join_date);
        if (!dt) return false;
        const k = `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}`;
        return k === historyMonthFilter;
      });
    }
    return baseList;
  }, [joiningLegTab, historyMonthFilter, memberJoinings]);

  const years = useMemo(() => Array.from({ length: 5 }, (_, i) => String(new Date().getFullYear() - i)), []);

  const handleMonthChange = useCallback((nextKey) => {
    const clean = String(nextKey || '').replace(/\D/g, '');
    if (/^\d{6}$/.test(clean)) {
      setSelectedYear(clean.slice(0, 4));
      setSelectedMonth(clean.slice(4, 6));
    }
  }, []);

  return (
    <div className="ll">
      {(pull > 6 || refreshing) && (
        <div className="ll-ptr" style={{ transform: `translate(-50%, ${refreshing ? 18 : pull - 30}px)`, opacity: refreshing ? 1 : Math.min(1, pull / PULL_TRIGGER) }}>
          <RefreshCw size={18} className={refreshing ? 'spin' : ''} style={refreshing ? undefined : { transform: `rotate(${pull * 4}deg)` }} />
        </div>
      )}

      <div className="ll-wrap">
        {(loadError || notice) && (
          <div className={`ll-toast${notice && noticeType === 'ok' && !loadError ? ' ok' : ''}`}>
            <span>{notice || loadError}</span>
            <button type="button" aria-label="Dismiss" onClick={() => { setNotice(''); setLoadError(''); }} style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }}><X size={16} /></button>
          </div>
        )}

        {activeTab === 'overview' && (
          <header className="ll-card ll-head">
            <div className="ll-who">
              <Avatar name={rootIdentity.name} id={activeBuyerId} photoUrl={photoUrl} color="#D9B45A" size={54} fontSize={17} />
              <div style={{ minWidth: 0 }}>
                <div className="ll-eyebrow">
                  {crawlRunning ? (<><span className="ll-live" />Updating live</>) : (<><Crown size={13} />Your Group</>)}
                </div>
                <h1 className="ll-h1">{booting ? 'Loading...' : rootIdentity.name || (activeBuyerId ? `Leader #${activeBuyerId}` : 'Not connected')}</h1>
                {activeBuyerId && (
                  <div className="ll-sub">
                    <span className="ll-chip">ID {activeBuyerId}</span>
                    {rootIdentity.max_pin && <span className="ll-chip pin">Highest Pin: {rootIdentity.max_pin}</span>}
                    {rootIdentity.curr_pin && <span className="ll-chip">Current Pin: {rootIdentity.curr_pin}</span>}
                    {rootIdentity.kyc_status !== undefined && rootIdentity.kyc_status !== null && rootIdentity.kyc_status !== '' && (
                      <span className="ll-chip ok">KYC {formatKyc(rootIdentity.kyc_status)}</span>
                    )}
                    {rootIdentity.join_date && <span className="ll-chip">Joined {formatJoinDate(rootIdentity.join_date)}</span>}
                  </div>
                )}
              </div>
            </div>
            <div className="ll-acts">
              <button type="button" className="ll-btn gold" disabled={!activeBuyerId || isConnecting} title="Sign in again to fetch your latest live data"
                onClick={() => { setLoginId(activeBuyerId); setFormError(''); setModalSubtitle(''); setShowSyncModal(true); }}>
                <RefreshCw size={16} /><span>Update Live Data</span>
              </button>
              <button type="button" className="ll-btn d" onClick={handleDisconnect}>
                <LogOut size={16} /><span>Log out</span>
              </button>
            </div>
          </header>
        )}

        <nav className="ll-card ll-tabs" role="tablist">
          {[
            { key: 'overview', label: 'Overview', icon: <Activity size={16} /> },
            { key: 'tree', label: 'Your Group', icon: <TreePine size={16} /> },
            { key: 'builders', label: 'Active Builders', icon: <Award size={16} /> },
            { key: 'assistant', label: 'Reports', icon: <Sparkles size={16} /> }
          ].map((tab) => (
            <button key={tab.key} type="button" role="tab" aria-selected={activeTab === tab.key}
              className={`ll-tab${activeTab === tab.key ? ' on' : ''}`}
              onClick={() => {
                if (activeTab === tab.key) return;
                setActiveTab(tab.key);
              }}>
              {tab.icon}<span>{tab.label}</span>
            </button>
          ))}
        </nav>

        {isViewingPastMonth && activeTab !== 'tree' && (
          <div className="ll-histbar">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Calendar size={15} />
              Viewing Closed Month History: {formatMonthKeyLabel(monthKey)}
            </span>
            <button type="button" className="ll-btn p" style={{ height: 32, padding: '0 12px', fontSize: 12 }} onClick={resetToLiveMonth}>
              Back to Live ({formatMonthKeyLabel(currentMonthKey)})
            </button>
          </div>
        )}

        {showLoader && activeTab !== 'tree' && (
          <LiveLoader note={booting ? 'Fetching your latest live data' : 'Preparing this section'} />
        )}

        {activeTab === 'overview' && !showLoader && (
          <div>
            {(!overview || overview.synced === false) && (
              <div className="ll-card ll-empty" style={{ marginBottom: 14 }}>
                {activeBuyerId ? 'No data yet for this month. Tap "Update Live Data" or pick another month.' : 'Connect your account to see live metrics.'}
              </div>
            )}

            <div className="ll-note2">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 260px' }}>
                <Info size={16} style={{ flex: 'none' }} />
                <span>{isViewingPastMonth ? `Locked snapshot summary for ${formatMonthKeyLabel(monthKey)}.` : 'Live current-month PV and purchase metrics.'}</span>
              </div>
              <MonthYearPicker
                selectedYear={selectedYear}
                setSelectedYear={setSelectedYear}
                selectedMonth={selectedMonth}
                setSelectedMonth={setSelectedMonth}
                years={years}
                compact
              />
            </div>

            <div className="ll-stats">
              <div className="ll-card ll-stat dk" title={`${formatNumber(totalNetworkPv)} PV • ₹ ${formatNumber(totalTeamRepurchaseAmt)}`}>
                <div className="ico"><TrendingUp size={19} /></div>
                <div className="l">Total Group PV</div>
                <div className="v">{formatCompactIndian(totalNetworkPv, { compactFrom: 1e7 })}<small>PV</small></div>
                <div className="n">Combined PV of your entire group for {formatMonthKeyLabel(monthKey)}.</div>
                <div className="rs">≈ ₹ {formatCompactIndian(totalTeamRepurchaseAmt, { compactFrom: 1e7 })} total team purchase</div>
              </div>

              <div className="ll-card ll-stat">
                <div className="ico"><Wallet size={19} /></div>
                <div className="l">Your Self PV</div>
                <div className="v">{formatNumber(selfPurchasePv)}<small>PV</small></div>
                <div className="n">PV from your own personal purchases in {formatMonthKeyLabel(monthKey)}.</div>
                <div className="rs">₹ {formatNumber(selfRepurchaseAmt)} spent by you</div>
              </div>

              <div className="ll-card ll-stat">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div className="ico"><UserCheck size={19} /></div>
                  <button
                    type="button"
                    className="ll-btn"
                    style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                    onClick={() => openPurchasersModal('all')}
                  >
                    <span>View List</span><ArrowUpRight size={13} />
                  </button>
                </div>
                <div className="l">Active Purchasers</div>
                <div className="v" style={{ color: COLORS.green }}>{formatNumber(activeCount)}</div>
                <div className="n">Tap any leg below to see buyers in {formatMonthKeyLabel(monthKey)}.</div>

                <div className="ll-ap-pills">
                  {activePurchasersByLeg.map((lg) => (
                    <button
                      key={lg.leg}
                      type="button"
                      className="ll-ap-pill"
                      onClick={() => openPurchasersModal(lg.leg)}
                    >
                      Leg {lg.leg}: {formatNumber(lg.active_purchasers)}
                    </button>
                  ))}
                  {ovData.self_purchased && (
                    <button
                      type="button"
                      className="ll-ap-pill self"
                      onClick={() => openPurchasersModal('SELF')}
                    >
                      Self: 1
                    </button>
                  )}
                </div>

                <div className="split-row">
                  <span style={{ color: '#D97706' }}>Inactive {formatNumber(inactiveCount)}</span>
                  <span style={{ color: COLORS.red }}>Terminated {formatNumber(terminatedCount)}</span>
                </div>
              </div>

              <div className="ll-card ll-stat">
                <div className="ico"><Users size={19} /></div>
                <div className="l">Total Members</div>
                <div className="v">{formatNumber(totalTeamCount)}</div>
                <div className="n">{crawlRunning ? 'Your group is still updating live...' : 'Everyone across all your legs.'}</div>
              </div>
            </div>

            <div className="ll-card ll-sec">
              <div className="ll-sechd">
                <div>
                  <h3>Group health</h3>
                  <p>How your members are split between buying, idle and terminated.</p>
                </div>
                <span className="ll-chip g">{activePct}% active</span>
              </div>
              <HealthBar active={activeCount} inactive={inactiveCount} terminated={terminatedCount} />
            </div>

            <div className="ll-card ll-sec">
              <div className="ll-sechd">
                <div>
                  <h3>Your direct legs</h3>
                  <p>Total PV of each leg. Tap a leg to open it in Your Group.</p>
                </div>
                <button type="button" className="ll-btn" onClick={() => setActiveTab('tree')}>
                  <span>Open Your Group</span><ArrowUpRight size={15} />
                </button>
              </div>
              <div className="ll-legs">
                {directLegs.length > 0 ? directLegs.map((leg, i) => {
                  const letter = leg.leg || String.fromCharCode(65 + i);
                  const headId = leg.head_id || leg.buyer_id;
                  const legPv = leg.total_leg_subtree_pv ?? leg.pv ?? 0;
                  const legAmt = leg.total_leg_repurchase_amt ?? leg.repurchase_amt ?? 0;
                  return (
                    <button type="button" key={headId || i} className="ll-leg" onClick={() => setActiveTab('tree')}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 170px' }}>
                        <Avatar name={leg.head_name || leg.name} id={headId} photoUrl={leg.photo_url} color={COLORS.green} size={42} fontSize={14} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className="ll-chip t">Leg {letter}</span>
                            {leg.highest_pin && <span className="ll-chip g">{leg.highest_pin}</span>}
                          </div>
                          <div style={{ fontSize: 14.5, fontWeight: 800, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{leg.head_name || leg.name}</div>
                          <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 1 }}>
                            ID {headId} • {formatNumber(leg.active_purchasers ?? leg.active_members ?? 0)} buyers
                          </div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }} title={`${formatNumber(legPv)} PV • ₹ ${formatNumber(legAmt)}`}>
                        <div className="ll-pv">{formatCompactIndian(legPv, { compactFrom: 1e7 })}<small>PV</small></div>
                        <div className="ll-rs">₹ {formatCompactIndian(legAmt, { compactFrom: 1e7 })}</div>
                      </div>
                    </button>
                  );
                }) : <div className="ll-empty" style={{ gridColumn: '1 / -1' }}>No direct leg volume yet.</div>}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'builders' && !showLoader && (
          <ActiveBuildersTab
            buyerId={activeBuyerId}
            monthKey={monthKey}
            isViewingPastMonth={isViewingPastMonth}
            directLegs={directLegs}
            crawlRunning={crawlRunning}
            apiRoot={apiRoot}
            getToken={getLifelinesToken}
            formatNumber={formatNumber}
            formatCompactIndian={formatCompactIndian}
            formatMonthKeyLabel={formatMonthKeyLabel}
            Avatar={Avatar}
            MonthYearPicker={MonthYearPicker}
            selectedYear={selectedYear}
            setSelectedYear={setSelectedYear}
            selectedMonth={selectedMonth}
            setSelectedMonth={setSelectedMonth}
            years={years}
            colors={COLORS}
            onOpenProfile={openMemberDetails}
            onSessionExpired={handleSessionExpired}
          />
        )}

        {activeTab === 'assistant' && !showLoader && (
          <ReportsTab
            buyerId={activeBuyerId}
            monthKey={monthKey}
            setSelectedYear={setSelectedYear}
            setSelectedMonth={setSelectedMonth}
            directLegs={directLegs}
            totalNetworkPv={totalNetworkPv}
            totalTeamRepurchaseAmt={totalTeamRepurchaseAmt}
            activeCount={activeCount}
            crawlRunning={crawlRunning}
            apiRoot={apiRoot}
            getToken={getLifelinesToken}
            formatNumber={formatNumber}
            formatCompactIndian={formatCompactIndian}
            formatMonthKeyLabel={formatMonthKeyLabel}
            colors={COLORS}
            onOpenMember={openMemberDetails}
            onSessionExpired={handleSessionExpired}
          />
        )}

        {activeTab === 'tree' && activeBuyerId && TeamTree && (
          <TeamTree
            buyerId={String(activeBuyerId)}
            rootInfo={rootInfo}
            monthKey={monthKey}
            onMonthChange={handleMonthChange}
            crawlRunning={crawlRunning}
            refreshToken={treeRefreshToken}
            onClose={() => setActiveTab('overview')}
            onUnauthorized={handleSessionExpired}
          />
        )}
        {activeTab === 'tree' && !activeBuyerId && (
          <div className="ll-card ll-empty">Connect your account to open Your Group.</div>
        )}
      </div>

      {/* ACTIVE PURCHASERS DRAWER */}
      {purchasersOpen && (
        <div className="ll-ov" onClick={() => setPurchasersOpen(false)}>
          <div className="ll-dr" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 17, fontWeight: 800 }}>
                  Active Purchasers ({formatNumber(purchasersPayload.totalActivePurchasers || activeCount)})
                </div>
                <div style={{ fontSize: 12, color: COLORS.mu, marginTop: 2 }}>
                  {isViewingPastMonth ? `History: ${formatMonthKeyLabel(monthKey)}` : `Current Month: ${formatMonthKeyLabel(monthKey)}`}
                </div>
              </div>
              <button type="button" className="ll-btn ic" aria-label="Close" onClick={() => setPurchasersOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <div className="ll-legpills" style={{ flex: '1 1 200px' }}>
                <button
                  type="button"
                  className={`ll-legpill${purchasersLeg === 'all' ? ' on' : ''}`}
                  style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => setPurchasersLeg('all')}
                >
                  <span>All</span>
                  <span className="cnt">{formatNumber(purchasersPayload.totalActivePurchasers)}</span>
                </button>
                {(purchasersPayload.rootLegs || []).map((rl) => (
                  <button
                    key={rl.leg}
                    type="button"
                    className={`ll-legpill${purchasersLeg === rl.leg ? ' on' : ''}`}
                    style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() => setPurchasersLeg(rl.leg)}
                  >
                    <span>Leg {rl.leg}</span>
                    <span className="cnt">{formatNumber(rl.active_purchasers)}</span>
                  </button>
                ))}
                {purchasersPayload.selfPurchased && (
                  <button
                    type="button"
                    className={`ll-legpill${purchasersLeg === 'SELF' ? ' on' : ''}`}
                    style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                    onClick={() => setPurchasersLeg('SELF')}
                  >
                    <span>Self</span>
                    <span className="cnt">1</span>
                  </button>
                )}
              </div>
              <MonthYearPicker
                selectedYear={selectedYear}
                setSelectedYear={setSelectedYear}
                selectedMonth={selectedMonth}
                setSelectedMonth={setSelectedMonth}
                years={years}
                compact
              />
            </div>

            <div className="ll-bsearchwrap" style={{ marginBottom: 10 }}>
              <Search size={15} />
              <input
                type="search"
                className="ll-in"
                style={{ height: 40 }}
                value={purchasersSearch}
                onChange={(e) => setPurchasersSearch(e.target.value)}
                placeholder="Search purchaser by name, ID, mobile, or district..."
              />
            </div>

            {purchasersLoading ? (
              <div className="ll-empty">
                <div className="spin" style={{ display: 'inline-block', width: 22, height: 22, border: `3px solid ${COLORS.green}`, borderTopColor: 'transparent', borderRadius: '50%' }} />
                <div style={{ marginTop: 10 }}>Loading purchasers...</div>
              </div>
            ) : displayedPurchasers.length > 0 ? (
              <div className="ll-plist">
                {displayedPurchasers.map((p) => {
                  const wa = toWhatsappNumber(p.mobile_no);
                  const dial = String(p.mobile_no || '').replace(/\D/g, '');
                  return (
                    <div key={`${p.root_leg}-${p.buyer_id}`} className="ll-pitem">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 200px' }}>
                        <Avatar name={p.name} id={p.buyer_id} photoUrl={p.photo_url} color={COLORS.green} size={38} fontSize={12.5} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 13.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>
                              {p.name}
                            </span>
                            <span className="ll-chip t" style={{ padding: '2px 7px', fontSize: 10 }}>{p.leg_type}</span>
                          </div>
                          <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 2 }}>
                            ID {p.buyer_id}{p.district ? ` • ${p.district}` : ''}
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 800, color: COLORS.green, marginTop: 2 }}>
                            Self {formatNumber(p.self_pv)} PV
                            <span style={{ color: COLORS.mu, fontWeight: 600, marginLeft: 6 }}>
                              • ₹ {formatNumber(p.repurchase_amt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                        {dial.length >= 10 && (
                          <a className="ll-round" href={`tel:+${wa || dial}`} title="Call"><Phone size={14} /></a>
                        )}
                        {wa && (
                          <a
                            className="ll-round wa"
                            target="_blank"
                            rel="noreferrer"
                            title="WhatsApp"
                            href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${p.name}, sharing your team purchase update.`)}`}
                          >
                            <MessageCircle size={14} />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="ll-empty">
                No active purchasers found for this selection in {formatMonthKeyLabel(monthKey)}.
              </div>
            )}
          </div>
        </div>
      )}

      {/* MEMBER DRAWER */}
      {drawerOpen && selectedMember && (
        <div className="ll-ov" onClick={() => setDrawerOpen(false)}>
          <div className="ll-dr" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>Member profile & legs</div>
              <button type="button" className="ll-btn ic" aria-label="Close" onClick={() => setDrawerOpen(false)}><X size={18} /></button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginBottom: 14 }}>
              <Avatar name={selectedMember.name} id={selectedMember.buyer_id} photoUrl={selectedMember.photo_url}
                color={isTerminatedItem(selectedMember) ? COLORS.red : Number(selectedMember.self_pv) > 0 ? COLORS.green : COLORS.slate} size={68} fontSize={21} />
              <div style={{ fontSize: 18, fontWeight: 800, marginTop: 8 }}>{selectedMember.name}</div>
              <div style={{ fontSize: 12.5, color: COLORS.mu, marginTop: 2 }}>Buyer ID {selectedMember.buyer_id}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
                {selectedMember.leg_type && <span className="ll-chip t">{selectedMember.leg_type}</span>}
                <span className={`ll-chip ${isTerminatedItem(selectedMember) ? 'r' : 'g'}`}>
                  {isTerminatedItem(selectedMember) ? 'Terminated' : `KYC ${formatKyc(selectedMember.kyc_status)}`}
                </span>
                {isViewingPastMonth && <span className="ll-chip gold">{formatMonthKeyLabel(monthKey)}</span>}
              </div>
            </div>

            <div className="ll-grid2" style={{ marginBottom: 12 }}>
              {memberInfoCards.map((it) => (
                <div key={it.k} className={`ll-kv${it.full ? ' full' : ''}`}>
                  <div className="k">{it.k}</div>
                  <div className="v">{it.v}</div>
                </div>
              ))}
            </div>

            {memberLegsBreakdown.length > 0 && (
              <div className="ll-jbox" style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Legs Performance</div>
                <div className="ll-blegs">
                  {memberLegsBreakdown.map((lg, idx) => (
                    <div key={lg.head_id || lg.leg || idx} className="ll-bleg">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 800, color: '#0369A1' }}>{lg.leg_type || `Leg ${lg.leg || String.fromCharCode(65 + idx)}`}</span>
                        <span style={{ fontSize: 11, color: COLORS.mu }}>{formatNumber(lg.members || 0)} members</span>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800, marginTop: 3 }}>{formatCompactIndian(lg.pv || 0, { compactFrom: 1e7 })} PV</div>
                      <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 1 }}>
                        {lg.head_name ? `${lg.head_name} • ` : ''}₹ {formatCompactIndian(lg.repurchase_amt || 0, { compactFrom: 1e7 })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="ll-jbox" style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 13.5, fontWeight: 800 }}>New Joinings & History</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <select
                    aria-label="Joining month filter"
                    className="ll-in"
                    style={{ height: 30, padding: '0 8px', fontSize: 11.5, width: 'auto' }}
                    value={historyMonthFilter}
                    onChange={(e) => setHistoryMonthFilter(e.target.value)}
                  >
                    <option value="all">All Months</option>
                    {memberHistoryMonths.map((mh) => (
                      <option key={mh.key} value={mh.key}>{mh.label}</option>
                    ))}
                  </select>
                  <span className="ll-chip gold">{formatNumber(displayedJoinings.length)} Shown</span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                {legTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`ll-fchip${joiningLegTab === tab.id ? ' on' : ''}`}
                    style={{ padding: '5px 10px', fontSize: 11.5 }}
                    onClick={() => setJoiningLegTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {displayedJoinings.length > 0 ? (
                <div className="ll-jlist">
                  {displayedJoinings.map((j) => {
                    const sponsorText = formatPersonLabel(j.sponsor_name, j.sponsor_id);
                    const proposerText = formatPersonLabel(j.proposer_name, j.proposer_id);
                    const datePrefix = j.join_date_source === 'discovered' ? 'Detected' : 'Joined';
                    return (
                      <button
                        key={j.buyer_id}
                        type="button"
                        className="ll-jitem"
                        onClick={() => openMemberDetails(j)}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {j.name}
                          </div>
                          <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 2 }}>
                            ID {j.buyer_id}{j.join_date ? ` • ${datePrefix} ${formatJoinDate(j.join_date)}` : ''}
                            {j.mobile_no ? ` • ${j.mobile_no}` : ''}
                          </div>
                          <div style={{ fontSize: 10.5, color: COLORS.mu, marginTop: 2 }}>
                            Self: {formatNumber(j.self_pv || 0)} PV • ₹ {formatNumber(j.repurchase_amt || 0)}
                            {sponsorText ? ` • Sponsor: ${sponsorText}` : ''}
                            {proposerText ? ` • Proposer: ${proposerText}` : ''}
                          </div>
                        </div>
                        <span className="ll-chip t" style={{ fontSize: 10.5 }}>{j.leg_type || 'New'}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: COLORS.mu, marginTop: 10 }}>
                  No new joinings recorded for the selected leg/month filter.
                </div>
              )}
            </div>

            {memberPhone && (
              <div style={{ display: 'flex', gap: 10 }}>
                <a className="ll-btn" style={{ flex: 1 }} href={`tel:+${memberPhone}`}><Phone size={16} />Call</a>
                <a className="ll-btn p" style={{ flex: 1, background: COLORS.green, borderColor: COLORS.green }} target="_blank" rel="noreferrer"
                  href={`https://wa.me/${memberPhone}?text=${encodeURIComponent(`Hello ${selectedMember.name}, connecting regarding your business updates.`)}`}>
                  <MessageCircle size={16} />WhatsApp
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      <SetupPendingModal info={setupPendingInfo} onClose={() => setSetupPendingInfo(null)} />

      {showSyncModal && (
        <ConnectScreen
          canClose={Boolean(activeBuyerId)}
          onClose={() => setShowSyncModal(false)}
          loginId={loginId} setLoginId={setLoginId}
          password={password} setPassword={setPassword}
          formError={formError} isConnecting={isConnecting} onConnect={handleSyncConnect}
          subtitle={modalSubtitle}
        />
      )}

      {activeBuyerId && <SyncPill buyerId={activeBuyerId} onComplete={handleSyncComplete} />}
    </div>
  );
}

function parseDateLooseClient(val) {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  const s = String(val).trim();
  const m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m1) return new Date(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const m2 = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m2) return new Date(Number(m2[3]), Number(m2[2]) - 1, Number(m2[1]));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}