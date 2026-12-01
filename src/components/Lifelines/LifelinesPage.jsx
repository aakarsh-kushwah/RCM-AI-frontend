import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import {
  ShieldCheck, Activity, TreePine, Sparkles, RefreshCw, LogOut, Search, Phone,
  MessageCircle, X, ArrowUpRight, ArrowLeft, ChevronsUp, ChevronUp, Info,
  Users, TrendingUp, UserCheck, Wallet, Lock, Eye, EyeOff, Crown, Award, Clock,
  MailCheck, ChevronLeft, ChevronRight, Calendar
} from 'lucide-react';
import socketService from '../../services/socketService';
import * as lifelinesApi from '../../services/lifelinesApiClient';
import './LifelinesPage.css';

const {
  syncLifelines,
  logoutLifelines,
  getLifelinesOverview,
  getTreeChildren,
  getMemberFullProfile,
  getAssistantQuery,
  searchLifelines
} = lifelinesApi;

const ACTIVE_ID_KEY = 'rcm_active_buyer_id';
const COLORS = { green: '#16A34A', red: '#DC2626', slate: '#94A3B8', amber: '#F59E0B', mu: '#64748B' };
const TREE_PAGE = 40;
const CAP = 4;
const MAX_DEPTH = 6;
const REPORT_BATCH = 25;
const MAX_PARALLEL = 4;
const MIN_LOADER_MS = 700;
const PULL_TRIGGER = 64;

// ---------------------------------------------------------------------------
// Helpers & Resilient Month-Aware API Fetchers
// ---------------------------------------------------------------------------
const numberFmt = new Intl.NumberFormat('en-IN');
const formatNumber = (v) => numberFmt.format(Number(v || 0));

// Smart Indian compact formatter: safely displays up to 500 Cr+ without breaking UI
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

async function fetchActiveBuildersForMonth(buyerId, monthKey) {
  return fetchLifelinesJson(
    `/lifelines/active-builders/${encodeURIComponent(buyerId)}?monthKey=${encodeURIComponent(monthKey)}`
  );
}

async function fetchActivePurchasersForMonth(buyerId, monthKey) {
  return fetchLifelinesJson(
    `/lifelines/active-purchasers/${encodeURIComponent(buyerId)}?monthKey=${encodeURIComponent(monthKey)}`
  );
}

async function fetchChildrenForMonth(rootId, parentId, monthKey, isPastMonth) {
  if (!isPastMonth && typeof getTreeChildren === 'function') {
    return getTreeChildren(rootId, parentId);
  }
  return fetchLifelinesJson(
    `/lifelines/tree-children?buyerId=${encodeURIComponent(rootId)}&parentId=${encodeURIComponent(parentId)}&monthKey=${encodeURIComponent(monthKey)}`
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

async function searchLifelinesForMonth(rootId, query, monthKey, isPastMonth) {
  if (!isPastMonth && typeof searchLifelines === 'function') {
    return searchLifelines(rootId, query);
  }
  return fetchLifelinesJson(
    `/lifelines/search?rootBuyerId=${encodeURIComponent(rootId)}&q=${encodeURIComponent(query)}&monthKey=${encodeURIComponent(monthKey)}`
  );
}

const getInitials = (v) => {
  const t = String(v || '').trim();
  if (!t) return 'RC';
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

// ---- Report helpers ----
const getRowSelectedPv = (row, m) => Number(row?.monthly_pv?.[m] ?? row?.current_month_pv ?? 0);
const getRowSelectedAmt = (row, m) => Number(row?.monthly_purchase_amt?.[m] ?? row?.repurchase_amt ?? 0);
const matchesLeg = (row, letter) =>
  String(row?.leg_type || '').replace(/^leg\s*/i, '').trim().toUpperCase() === String(letter).toUpperCase();

// Strict Tree Color Rule: Red = Terminated, Green = Self PV > 0, Grey = Self PV 0
const getRing = (n) => {
  if (Number(n?.status ?? 1) === 0) return { color: COLORS.red, label: 'Terminated', state: 'terminated' };
  const selfPv = Number(n?.self_pv ?? n?.current_pv ?? 0);
  if (selfPv > 0) return { color: COLORS.green, label: 'Purchased', state: 'purchased' };
  return { color: COLORS.slate, label: '0 PV', state: 'zero' };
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
const makeLimiter = (max) => {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active += 1;
    const { fn, res, rej } = queue.shift();
    fn().then(res, rej).finally(() => { active -= 1; next(); });
  };
  return (fn) => new Promise((res, rej) => { queue.push({ fn, res, rej }); next(); });
};
const limitTreeCalls = makeLimiter(MAX_PARALLEL);

// ---------------------------------------------------------------------------
// Small shared components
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
  'Connecting securely to RCM',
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
      <div className="ll-lds">{note || 'Fetching your latest live data from RCM'}</div>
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
        hideTimer = setTimeout(() => setT(null), data.status === 'error' ? 6000 : 4000);
        return;
      }
      if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; setT(latest); }, 400);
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
  return (
    <div className="ll-pill" style={{ borderColor: isError ? '#FECACA' : '#BBF7D0' }}>
      <div className="ll-dot" style={{ background: isError ? COLORS.red : COLORS.green, animation: t.isComplete ? 'none' : 'llPulse 1.2s infinite' }} />
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 800 }}>
          {isError ? (t.message || 'Update failed')
            : done ? `Update complete: ${formatNumber(t.totalParsed || t.count)} members`
              : `Updating your group: ${formatNumber(t.totalParsed || t.count)} members found`}
        </div>
        {!isError && (
          <div style={{ fontSize: 12, color: COLORS.mu, marginTop: 2 }}>
            {done ? 'Latest PV, purchases, and new joinings synced.' : 'Syncing live billing & new joinings from RCM...'}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 24-Hour Setup Popup (When first-time user tree is queued in PENDING_BUILD)
// ---------------------------------------------------------------------------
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
// Group (tree) pieces — Strict Self PV Only + Red/Green/Grey Box
// ---------------------------------------------------------------------------
const getStatus = (n) => {
  const ring = getRing(n);
  if (ring.state === 'terminated') {
    return { ...ring, cls: 'r', boxCls: 't', tag: 'Terminated', selfPv: 0 };
  }
  const selfPv = Number(n?.self_pv ?? n?.current_pv ?? 0);
  if (selfPv > 0) {
    return { ...ring, cls: 'g', boxCls: 'g', tag: `Self ${formatNumber(selfPv)} PV`, selfPv };
  }
  return { ...ring, cls: '', boxCls: 'z', tag: 'Self 0 PV', selfPv: 0 };
};

const Branch = ({ index, count }) => (
  <>
    {count > 1 && <div className={`ll-hl${index === 0 ? ' f' : ''}${index === count - 1 ? ' l' : ''}`} />}
    <div className="ll-st" />
  </>
);

function buildPlan(focus, getKids, availW, slot, visible, crawl) {
  const need = [];
  let level = [focus];
  let maxLevel = 0;
  let widest = 1;
  for (let d = 1; d <= MAX_DEPTH; d += 1) {
    const cap = d === 1 ? visible : CAP;
    const next = [];
    let slots = 0;
    let unknown = false;
    for (let i = 0; i < level.length; i += 1) {
      const n = level[i];
      const id = nid(n);
      const kids = getKids(id);
      if (kids === undefined) {
        if (d === 1 || n.has_children || Number(n.children_count) > 0 || crawl) { need.push(id); unknown = true; }
      } else {
        const take = Math.min(kids.length, cap);
        for (let j = 0; j < take; j += 1) next.push(kids[j]);
        slots += take + (d > 1 && kids.length > cap ? 1 : 0);
      }
    }
    if (d > 2 && unknown) break;
    if (slots === 0) break;
    if (d > 2 && slots * slot > availW) break;
    maxLevel = d;
    widest = Math.max(widest, slots);
    level = next;
  }
  return { maxLevel, widest, need };
}

function Subtree({ node, chain, index, count, level, plan, getKids, onPick }) {
  const id = nid(node);
  const st = getStatus(node);
  const showKids = level + 1 <= plan.maxLevel;
  const kids = showKids ? getKids(id) : undefined;
  const shown = kids ? kids.slice(0, CAP) : [];
  const extra = kids ? kids.length - shown.length : 0;
  const kc = kids ? kids.length : Number(node.children_count ?? node.direct_referrals ?? 0);
  const slots = shown.length + (extra > 0 ? 1 : 0);

  return (
    <div className="ll-col">
      <Branch index={index} count={count} />
      <div className={`ll-node ${st.boxCls}`} style={{ '--fc': st.color }} role="button" tabIndex={0}
        onClick={() => onPick(chain)} onKeyDown={(e) => { if (e.key === 'Enter') onPick(chain); }}>
        <Avatar name={node.name} id={id} photoUrl={node.photo_url} color={st.color} size={32} fontSize={10.5} />
        <div className="nm" title={node.name || `#${id}`}>{node.name || `#${id}`}</div>
        <div className="id">ID {id}</div>
        <span className={`ll-tag ${st.cls}`} title={st.tag}>{st.tag}</span>
        <span className="ll-kidhint">Direct: {formatNumber(kc)}</span>
      </div>
      {slots > 0 && (
        <>
          <div className="ll-vline" style={{ '--h': '12px' }} />
          <div className="ll-row">
            {shown.map((k, i) => (
              <Subtree key={nid(k)} node={k} chain={chain.concat(k)} index={i} count={slots}
                level={level + 1} plan={plan} getKids={getKids} onPick={onPick} />
            ))}
            {extra > 0 && (
              <div className="ll-col">
                <Branch index={shown.length} count={slots} />
                <button type="button" className="ll-more" onClick={() => onPick(chain)} aria-label={`${extra} more`}>+{extra}</button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function DepthRail({ trail, idx, onChange }) {
  const trackRef = useRef(null);
  const draggingRef = useRef(false);
  const [drag, setDrag] = useState(null);
  const n = trail.length;
  const ratio = drag !== null ? drag : (n > 1 ? idx / (n - 1) : 0);

  const pick = useCallback((clientY) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    setDrag(x);
    onChange(Math.round(x * (n - 1)));
  }, [n, onChange]);
  const stop = useCallback(() => { draggingRef.current = false; setDrag(null); }, []);

  return (
    <div className="ll-rail" aria-label="Group depth"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); draggingRef.current = true; pick(e.clientY); }}
      onPointerMove={(e) => { if (draggingRef.current) pick(e.clientY); }}
      onPointerUp={stop} onPointerCancel={stop}>
      <div className="ll-rtrack" ref={trackRef}>
        <div className="ll-rfill" style={{ height: `${ratio * 100}%` }} />
        {n <= 30 && trail.map((t, i) => (
          <div key={nid(t) + i} className={`ll-tick${i <= idx ? ' on' : ''}`} style={{ top: `${n > 1 ? (i / (n - 1)) * 100 : 0}%` }} />
        ))}
        <div className={`ll-thumb${drag === null ? ' s' : ''}`} style={{ top: `${ratio * 100}%` }} />
        {drag !== null && (
          <div className="ll-bubble" style={{ top: `${ratio * 100}%` }}>
            L{idx} • {trail[idx]?.name || nid(trail[idx])}
          </div>
        )}
      </div>
    </div>
  );
}

function TreeScreen({
  trail, idx, setIdx, onPush, getKids, ensureKids, retry, isLoading, isFailed,
  crawlRunning, onClose, onProfile, search, setSearch, results, searching, onPickResult,
  scopedTreeRoot, onResetScopedTree, selectedYear, setSelectedYear, selectedMonth, setSelectedMonth,
  years, isViewingPastMonth, monthKey
}) {
  const focus = trail[idx];
  const fid = nid(focus);
  const kids = getKids(fid);
  const [visible, setVisible] = useState(TREE_PAGE);
  const [searchFocus, setSearchFocus] = useState(false);
  const [winW, setWinW] = useState(() => window.innerWidth);
  const stageRef = useRef(null);
  const crumbsRef = useRef(null);
  const dirRef = useRef('');
  const lastRef = useRef({ fid, idx });

  if (lastRef.current.fid !== fid) {
    dirRef.current = idx > lastRef.current.idx ? 'grow' : 'shrink';
    lastRef.current = { fid, idx };
  }

  useEffect(() => {
    const f = () => setWinW(window.innerWidth);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);

  useEffect(() => {
    setVisible(TREE_PAGE);
    if (stageRef.current) stageRef.current.scrollTo(0, 0);
  }, [fid, monthKey]);

  const slot = winW < 761 ? 106 : 128;
  const upW = winW < 761 ? 184 : 198;
  const availW = winW - 68;
  const plan = buildPlan(focus, getKids, availW, slot, visible, crawlRunning);
  const needKey = plan.need.join(',');

  useEffect(() => {
    if (needKey) needKey.split(',').forEach((id) => ensureKids(id));
  }, [needKey, ensureKids, monthKey]);

  useEffect(() => {
    const active = crumbsRef.current?.querySelector('[data-active="1"]');
    if (active?.scrollIntoView) active.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [idx, trail.length]);

  const onPick = useCallback((chain) => onPush(chain), [onPush]);

  const st = getStatus(focus);
  const shownKids = kids ? kids.slice(0, visible) : [];
  const leftMode = plan.widest * slot > availW;
  const ancestors = trail.slice(Math.max(0, idx - 2), idx);
  const hiddenAbove = Math.max(0, idx - 2);
  const directRefCount = kids ? kids.length : Number(focus.children_count ?? focus.direct_referrals ?? 0);

  return (
    <div className="ll-tree" style={{ '--slot': `${slot}px`, '--upw': `${upW}px` }}>
      <div className="ll-tbar">
        <button type="button" className="ll-btn ic" onClick={onClose} aria-label="Back"><ArrowLeft size={18} /></button>
        <h2>{scopedTreeRoot ? `${scopedTreeRoot.name || `ID ${nid(scopedTreeRoot)}`}` : 'Your Group'}</h2>
        {scopedTreeRoot && (
          <button type="button" className="ll-btn" style={{ height: 34, padding: '0 10px', fontSize: 12 }} onClick={onResetScopedTree}>
            <span>Full Group</span>
          </button>
        )}
        <div className="ll-tmonth">
          <MonthYearPicker
            selectedYear={selectedYear}
            setSelectedYear={setSelectedYear}
            selectedMonth={selectedMonth}
            setSelectedMonth={setSelectedMonth}
            years={years}
            compact
          />
        </div>
        <div className="ll-sbox">
          <Search size={15} />
          <input className="ll-in" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, ID or mobile..."
            onFocus={() => setSearchFocus(true)} onBlur={() => setTimeout(() => setSearchFocus(false), 180)} />
          {searchFocus && search.trim().length >= 1 && (
            <div className="ll-sres" onPointerDown={(e) => e.preventDefault()}>
              {searching && <div style={{ padding: 12, fontSize: 12, color: COLORS.mu }}>Searching...</div>}
              {!searching && results.length === 0 && <div style={{ padding: 12, fontSize: 12, color: COLORS.mu }}>No members found.</div>}
              {results.map((r) => {
                const isTerm = Number(r.status ?? 1) === 0;
                const rSelfPv = Number(r.self_pv ?? r.current_pv ?? 0);
                return (
                  <div key={nid(r)} className="it" onClick={() => onPickResult(r)}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {r.name || `Associate #${nid(r)}`}
                      </div>
                      {r.leg_type && <span className="ll-chip t" style={{ padding: '2px 8px', fontSize: 10 }}>{r.leg_type}</span>}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 3, fontSize: 11, color: COLORS.mu }}>
                      <span>ID {nid(r)}</span>
                      <span>•</span>
                      <span style={{ color: isTerm ? COLORS.red : rSelfPv > 0 ? COLORS.green : COLORS.mu, fontWeight: 700 }}>
                        {isTerm ? 'Terminated' : `Self ${formatNumber(rSelfPv)} PV`}
                      </span>
                      <span>• Direct: {formatNumber(r.children_count ?? r.direct_referrals ?? 0)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="ll-tlegend">
        <span><i style={{ background: COLORS.green }} />Purchased (Self PV &gt; 0)</span>
        <span><i style={{ background: COLORS.slate }} />0 PV (No Purchase)</span>
        <span><i style={{ background: COLORS.red }} />Terminated</span>
      </div>

      <div className="ll-crumbbar">
        <button type="button" className="ll-btn" style={{ height: 32, padding: '0 10px' }} disabled={idx === 0} onClick={() => setIdx(idx - 1)}>
          <ChevronUp size={15} /><span>Back</span>
        </button>
        <button type="button" className="ll-btn" style={{ height: 32, padding: '0 10px' }} disabled={idx === 0} onClick={() => setIdx(0)}>
          <ChevronsUp size={15} /><span>Top</span>
        </button>
        {isViewingPastMonth && (
          <span className="ll-chip gold" style={{ padding: '4px 9px', fontSize: 11 }}>
            History: {formatMonthKeyLabel(monthKey)}
          </span>
        )}
        <div className="ll-crumbs" ref={crumbsRef}>
          {trail.map((t, i) => (
            <React.Fragment key={nid(t) + i}>
              {i > 0 && <span className="ll-sep">›</span>}
              <button type="button" data-active={i === idx ? '1' : '0'}
                className={`ll-crumb${i === idx ? ' on' : ''}${i > idx ? ' fw' : ''}`} onClick={() => setIdx(i)}>
                {i === 0 ? (scopedTreeRoot ? (t.name || nid(t)) : 'You') : (t.name || nid(t))}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className="ll-stage" ref={stageRef}>
        <div className={`ll-inner ${leftMode ? 'left' : ''} ${dirRef.current}`} key={`${fid}-${monthKey}`}>
          <div className="ll-up">
            {hiddenAbove > 0 && (
              <>
                <button type="button" className="ll-more" onClick={() => setIdx(Math.max(0, idx - 3))}>+{hiddenAbove} above</button>
                <div className="ll-vline" style={{ '--h': '8px' }} />
              </>
            )}
            {ancestors.map((a, i) => {
              const as = getStatus(a);
              const pos = idx - ancestors.length + i;
              return (
                <React.Fragment key={nid(a) + pos}>
                  <button type="button" className={`ll-apill ${as.boxCls}`} style={{ '--fc': as.color }} onClick={() => setIdx(pos)}>
                    <Avatar name={a.name} id={nid(a)} photoUrl={a.photo_url} color={as.color} size={22} fontSize={8} />
                    <span className="n">{pos === 0 && !scopedTreeRoot ? 'You' : (a.name || nid(a))}</span>
                  </button>
                  <div className="ll-vline" style={{ '--h': '10px' }} />
                </React.Fragment>
              );
            })}

            <div className={`ll-fcard ${st.boxCls}`} style={{ '--fc': st.color }}>
              <button type="button" className="inf" aria-label="View profile" onClick={() => onProfile(focus)}><Info size={13} /></button>
              <Avatar name={focus.name} id={fid} photoUrl={focus.photo_url} color={st.color} size={40} fontSize={13} />
              <div className="nm">{focus.name || `Associate #${fid}`}{idx === 0 && !scopedTreeRoot ? ' (You)' : ''}</div>
              <div className="id">ID {fid}{focus.max_pin ? ` • ${focus.max_pin}` : ''}</div>
              <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                <span className={`ll-tag ${st.cls}`} style={{ marginTop: 0 }}>{st.tag}</span>
                <span className="ll-tag" style={{ marginTop: 0, background: '#E0F2FE', color: '#0369A1' }}>
                  {formatNumber(directRefCount)} direct
                </span>
              </div>
            </div>
            {kids && kids.length > 0 && <div className="ll-vline" style={{ '--h': '18px' }} />}
          </div>

          {!kids && isLoading(fid) && <div style={{ padding: 24, color: COLORS.mu, fontSize: 13 }}>Loading downline...</div>}
          {!kids && !isLoading(fid) && isFailed(fid) && (
            <div style={{ padding: 20, textAlign: 'center' }}>
              <div style={{ color: '#B91C1C', fontSize: 13, marginBottom: 10 }}>Could not load this downline.</div>
              <button type="button" className="ll-btn p" onClick={() => retry(fid)}>Try again</button>
            </div>
          )}
          {kids && kids.length === 0 && (
            <div style={{ marginTop: 14, border: '1px dashed #CBD5E1', borderRadius: 12, padding: '10px 16px', fontSize: 13, color: COLORS.mu }}>
              {crawlRunning ? 'Your group is still updating...' : 'No downline enrolled yet'}
            </div>
          )}

          {shownKids.length > 0 && (
            <div className="ll-row">
              {leftMode && upW / 2 > slot / 2 && (
                <div className="ll-spine" style={{ left: slot / 2, width: upW / 2 - slot / 2 }} />
              )}
              {shownKids.map((k, i) => (
                <Subtree key={nid(k)} node={k} chain={[k]} index={i} count={shownKids.length}
                  level={1} plan={plan} getKids={getKids} onPick={onPick} />
              ))}
            </div>
          )}

          {kids && kids.length > visible && (
            <button type="button" className="ll-btn" style={{ marginTop: 16 }} onClick={() => setVisible((v) => v + TREE_PAGE)}>
              Show more ({formatNumber(kids.length - visible)} left)
            </button>
          )}
        </div>
      </div>

      {trail.length > 1 && <DepthRail trail={trail} idx={idx} onChange={setIdx} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compact Report Row (Shows Selected Month PV & Amount Only — No Previous Months Clutter)
// ---------------------------------------------------------------------------
const ReportRow = memo(function ReportRow({ row, pv, amt, rank, onOpen }) {
  return (
    <div
      className="rp-row"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(row)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(row); }}
    >
      <div className="rp-who">
        <div className="rp-rank">{rank}</div>
        <div style={{ minWidth: 0 }}>
          <div className="rp-nm" title={row.name}>{row.name || `Associate #${row.buyer_id}`}</div>
          <div className="rp-meta">
            <span>ID {row.buyer_id}</span>
            {row.leg_type && <span className="lg">{row.leg_type}</span>}
            {row.district && <span className="dist">{row.district}</span>}
          </div>
        </div>
      </div>

      <div className="rp-main" title={`${formatNumber(pv)} PV • ₹ ${formatNumber(amt)}`}>
        <div className="pv">{formatCompactIndian(pv, { compactFrom: 1e7 })}<small>PV</small></div>
        <div className="amt">₹ {formatCompactIndian(amt, { compactFrom: 1e7 })}</div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Connect screen (dedicated Login/Password modal page)
// ---------------------------------------------------------------------------
function ConnectScreen({ canClose, onClose, loginId, setLoginId, password, setPassword, formError, isConnecting, onConnect, subtitle }) {
  const [showPass, setShowPass] = useState(false);
  return (
    <div className="lc" role="dialog" aria-modal="true" aria-labelledby="lc-title">
      {canClose && <button type="button" className="lc-x" aria-label="Close" onClick={onClose}><X size={18} /></button>}
      <div className="lc-card">
        <div className="lc-emblem"><ShieldCheck size={28} /></div>
        <h2 id="lc-title">{canClose ? 'Update your live data' : 'Connect your RCM account'}</h2>
        <div className="tag">{subtitle || 'Sign in with your RCM credentials to see your complete group, PV and purchases, straight from RCM.'}</div>

        <div className="lc-field">
          <label htmlFor="ll-buyer">RCM Buyer ID</label>
          <div className="lc-inw">
            <Users size={18} className="lead" />
            <input id="ll-buyer" className="lc-input" value={loginId} onChange={(e) => setLoginId(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric" maxLength={10} autoComplete="username" placeholder="Enter your Buyer ID" />
          </div>
        </div>
        <div className="lc-field">
          <label htmlFor="ll-pass">RCM Password</label>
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
        <div className="lc-note">Your password is used only to sign in to RCM and is never saved.</div>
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
  const [liveBanner, setLiveBanner] = useState('');
  const [booting, setBooting] = useState(Boolean(initialId));
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeType, setNoticeType] = useState('error');
  const [setupPendingInfo, setSetupPendingInfo] = useState(null);

  const [overview, setOverview] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');

  // Tree navigation + isolated member tree root
  const [nav, setNav] = useState({ path: [], idx: 0 });
  const [scopedTreeRoot, setScopedTreeRoot] = useState(null);
  const [treeReturnTab, setTreeReturnTab] = useState('overview');
  const [, setVer] = useState(0);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Member Drawer
  const [selectedMember, setSelectedMember] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [joiningLegTab, setJoiningLegTab] = useState('all');
  const [historyMonthFilter, setHistoryMonthFilter] = useState('all');

  // Shared Month & Year state (synced across Overview, Tree, Active Builders, Reports, Purchasers)
  const [selectedYear, setSelectedYear] = useState(currentYearStr);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const monthKey = `${selectedYear}${selectedMonth}`;
  const isViewingPastMonth = monthKey !== currentMonthKey;

  // Active Builders state
  const [buildersPayload, setBuildersPayload] = useState({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
  const [loadingBuilders, setLoadingBuilders] = useState(false);
  const [activeBuilderLeg, setActiveBuilderLeg] = useState('A');
  const [builderSearch, setBuilderSearch] = useState('');
  const builderSwipeRef = useRef({ x: 0, y: 0, active: false });
  const legPillsRef = useRef(null);

  // Active Purchasers Drawer state (Total + Leg-wise Count & List)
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

  // Reports state (Infinite scroll + Swipeable 12-month strip)
  const [assistantQuery, setAssistantQuery] = useState('');
  const [reportInput, setReportInput] = useState('');
  const [matrixData, setMatrixData] = useState([]);
  const [matrixMonths, setMatrixMonths] = useState([]);
  const [loadingAssistant, setLoadingAssistant] = useState(false);
  const [selectedLegFilter, setSelectedLegFilter] = useState('all');
  const [visibleReportCount, setVisibleReportCount] = useState(REPORT_BATCH);
  const reportSwipeRef = useRef({ x: 0, y: 0, active: false });
  const reportMonthTrackRef = useRef(null);
  const reportSentinelRef = useRef(null);

  const [gate, setGate] = useState(Boolean(initialId));
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const sessionRef = useRef(0);
  const activeIdRef = useRef(activeBuyerId);
  const activeTabRef = useRef(activeTab);
  const monthKeyRef = useRef(monthKey);
  const isPastMonthRef = useRef(isViewingPastMonth);
  const scopedTreeRootRef = useRef(scopedTreeRoot);
  const purchasersOpenRef = useRef(purchasersOpen);
  const assistantQueryRef = useRef('');
  const assistReqRef = useRef(0);
  const buildersReqRef = useRef(0);
  const purchasersReqRef = useRef(0);
  const loadedBuildersKeyRef = useRef('');
  const loadedPurchasersKeyRef = useRef('');
  const loadedAssistantKeyRef = useRef('');
  const lastCompleteRef = useRef(0);
  const syncCompleteRef = useRef(null);
  const kidsRef = useRef(new Map());
  const inflightRef = useRef(new Map());
  const failedRef = useRef(new Set());
  const bumpTimerRef = useRef(null);
  const visitedRef = useRef({});
  const pullRef = useRef({ x: 0, y: 0, active: false, val: 0 });
  const refreshFnRef = useRef(null);
  const firstMonthEffectRef = useRef(true);
  const firstQueryEffectRef = useRef(true);

  useEffect(() => { activeIdRef.current = activeBuyerId; }, [activeBuyerId]);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);
  useEffect(() => { monthKeyRef.current = monthKey; isPastMonthRef.current = isViewingPastMonth; }, [monthKey, isViewingPastMonth]);
  useEffect(() => { scopedTreeRootRef.current = scopedTreeRoot; }, [scopedTreeRoot]);
  useEffect(() => { purchasersOpenRef.current = purchasersOpen; }, [purchasersOpen]);
  useEffect(() => { assistantQueryRef.current = assistantQuery; }, [assistantQuery]);

  const scheduleRender = useCallback(() => {
    if (bumpTimerRef.current) return;
    bumpTimerRef.current = setTimeout(() => { bumpTimerRef.current = null; setVer((v) => v + 1); }, 60);
  }, []);
  useEffect(() => () => clearTimeout(bumpTimerRef.current), []);

  const getKids = useCallback((id) => kidsRef.current.get(String(id)), []);
  const isLoading = useCallback((id) => inflightRef.current.has(String(id)), []);
  const isFailed = useCallback((id) => failedRef.current.has(String(id)), []);

  const ensureKids = useCallback((parentId) => {
    const pid = String(parentId);
    if (!pid || !activeIdRef.current) return Promise.resolve(null);
    if (kidsRef.current.has(pid)) return Promise.resolve(kidsRef.current.get(pid));
    if (inflightRef.current.has(pid)) return inflightRef.current.get(pid);
    const sid = sessionRef.current;
    const reqMonthKey = monthKeyRef.current;
    const reqIsPast = isPastMonthRef.current;
    failedRef.current.delete(pid);
    const p = limitTreeCalls(() => fetchChildrenForMonth(activeIdRef.current, pid, reqMonthKey, reqIsPast))
      .then((json) => {
        if (sid !== sessionRef.current || reqMonthKey !== monthKeyRef.current) return null;
        if (json?.success && Array.isArray(json.data)) { kidsRef.current.set(pid, json.data); return json.data; }
        failedRef.current.add(pid);
        return null;
      })
      .catch(() => { if (sid === sessionRef.current) failedRef.current.add(pid); return null; })
      .finally(() => {
        inflightRef.current.delete(pid);
        if (sid === sessionRef.current) scheduleRender();
      });
    inflightRef.current.set(pid, p);
    scheduleRender();
    return p;
  }, [scheduleRender]);

  const retryKids = useCallback((id) => { failedRef.current.delete(String(id)); ensureKids(id); }, [ensureKids]);

  const clearTreeCache = useCallback(() => {
    kidsRef.current = new Map();
    inflightRef.current = new Map();
    failedRef.current = new Set();
    scheduleRender();
  }, [scheduleRender]);

  const resetSessionState = useCallback(() => {
    sessionRef.current += 1;
    visitedRef.current = {};
    loadedBuildersKeyRef.current = '';
    loadedPurchasersKeyRef.current = '';
    loadedAssistantKeyRef.current = '';
    kidsRef.current = new Map();
    inflightRef.current = new Map();
    failedRef.current = new Set();
    setOverview(null);
    setBuildersPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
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
    setMatrixData([]);
    setNav({ path: [], idx: 0 });
    setScopedTreeRoot(null);
    setSelectedMember(null);
    setDrawerOpen(false);
    setSearch('');
    setSearchResults([]);
    setAssistantQuery('');
    setReportInput('');
    setSelectedLegFilter('all');
    setVisibleReportCount(REPORT_BATCH);
    setBuilderSearch('');
    setSyncing(false);
    setLiveBanner('');
    setLoadError('');
    setActiveBuyerId('');
  }, []);

  const loadOverview = useCallback(async (id, mKey, isPast, sid) => {
    try {
      const json = await fetchOverviewForMonth(id, mKey, isPast);
      if (sid !== sessionRef.current) return;
      if (json?.success && json.data) {
        setOverview(json.data);
        if (!isPast && json.data?.crawl?.running) setSyncing(true);
      } else {
        setOverview(null);
      }
    } catch (e) {
      if (sid === sessionRef.current) {
        setOverview(null);
        if (e.status === 401) {
          setModalSubtitle('Your session expired. Sign in to RCM to view your live data.');
          setShowSyncModal(true);
        } else if (e.status !== 429) {
          setLoadError('Could not load your latest data. Pull down to try again.');
        }
      }
    }
  }, []);

  const loadBuilders = useCallback(async (id, mKey, sid) => {
    const rid = ++buildersReqRef.current;
    loadedBuildersKeyRef.current = `${id}:${mKey}`;
    setLoadingBuilders(true);
    try {
      const json = await fetchActiveBuildersForMonth(id, mKey);
      if (sid !== sessionRef.current || rid !== buildersReqRef.current) return;
      if (json?.success) {
        const rootLegs = Array.isArray(json.rootLegs) ? json.rootLegs : [];
        const byLeg = json.byLeg && typeof json.byLeg === 'object' ? json.byLeg : {};
        setBuildersPayload({
          rootLegs,
          byLeg,
          count: Number(json.count || 0),
          hasSnapshotData: json.hasSnapshotData !== false
        });
        if (rootLegs.length > 0) {
          setActiveBuilderLeg((prev) => (rootLegs.some((l) => l.leg === prev) ? prev : rootLegs[0].leg));
        }
      } else {
        setBuildersPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
      }
    } catch (e) {
      if (sid === sessionRef.current && rid === buildersReqRef.current) {
        setBuildersPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
        if (e.status === 401) {
          setModalSubtitle('Your session expired. Sign in to RCM to continue.');
          setShowSyncModal(true);
        }
      }
    } finally {
      if (sid === sessionRef.current && rid === buildersReqRef.current) setLoadingBuilders(false);
    }
  }, []);

  const loadPurchasers = useCallback(async (id, mKey, sid) => {
    const rid = ++purchasersReqRef.current;
    loadedPurchasersKeyRef.current = `${id}:${mKey}`;
    setPurchasersLoading(true);
    try {
      const json = await fetchActivePurchasersForMonth(id, mKey);
      if (sid !== sessionRef.current || rid !== purchasersReqRef.current) return;
      if (json?.success) {
        setPurchasersPayload({
          rootLegs: Array.isArray(json.rootLegs) ? json.rootLegs : [],
          byLeg: json.byLeg && typeof json.byLeg === 'object' ? json.byLeg : {},
          data: Array.isArray(json.data) ? json.data : [],
          totalActivePurchasers: Number(json.totalActivePurchasers || 0),
          selfPurchased: Boolean(json.selfPurchased),
          selfPurchaser: json.selfPurchaser || null,
          hasSnapshotData: json.hasSnapshotData !== false
        });
      } else {
        setPurchasersPayload((prev) => ({ ...prev, rootLegs: [], byLeg: {}, data: [], totalActivePurchasers: 0 }));
      }
    } catch (e) {
      if (sid === sessionRef.current && rid === purchasersReqRef.current) {
        setPurchasersPayload((prev) => ({ ...prev, rootLegs: [], byLeg: {}, data: [] }));
        if (e.status === 401) {
          setModalSubtitle('Your session expired. Sign in to RCM to continue.');
          setShowSyncModal(true);
        }
      }
    } finally {
      if (sid === sessionRef.current && rid === purchasersReqRef.current) setPurchasersLoading(false);
    }
  }, []);

  const openPurchasersModal = useCallback((initialLeg = 'all') => {
    setPurchasersLeg(initialLeg);
    setPurchasersSearch('');
    setPurchasersOpen(true);
    const id = activeIdRef.current;
    const mKey = monthKeyRef.current;
    if (id && loadedPurchasersKeyRef.current !== `${id}:${mKey}`) {
      loadPurchasers(id, mKey, sessionRef.current);
    }
  }, [loadPurchasers]);

  const loadAssistant = useCallback(async (id, queryStr, mKey, sid) => {
    const rid = ++assistReqRef.current;
    loadedAssistantKeyRef.current = `${id}:${mKey}:${queryStr}`;
    setLoadingAssistant(true);
    try {
      const json = await getAssistantQuery(id, queryStr, mKey);
      if (sid !== sessionRef.current || rid !== assistReqRef.current) return;
      if (json?.success && Array.isArray(json.data)) {
        setMatrixData(json.data);
        setVisibleReportCount(REPORT_BATCH);
        if (Array.isArray(json.months) && json.months.length) setMatrixMonths(json.months);
      } else {
        setMatrixData([]);
      }
    } catch (e) {
      if (sid === sessionRef.current && rid === assistReqRef.current) setMatrixData([]);
    } finally {
      if (sid === sessionRef.current && rid === assistReqRef.current) setLoadingAssistant(false);
    }
  }, []);

  const verifyLiveOnVisit = useCallback(async (id, sid) => {
    try {
      const lc = await callLiveCheck(id);
      if (sid !== sessionRef.current) return { waitForSync: false };

      if (lc?.sessionExpired) {
        setLiveBanner('');
        setLoginId(id);
        setModalSubtitle('Your RCM session expired. Sign in once to unlock fresh live data.');
        setShowSyncModal(true);
        return { waitForSync: false, sessionExpired: true };
      }

      if (lc?.pvChanged || lc?.deltaTriggered) {
        setLiveBanner('New activity found on RCM — syncing live updates in background...');
        setSyncing(true);
        return { waitForSync: true };
      }

      setLiveBanner('');
      return { waitForSync: false };
    } catch (e) {
      if (sid === sessionRef.current) {
        setLiveBanner('');
        if (e.status === 401) {
          setLoginId(id);
          setModalSubtitle('Your RCM session expired. Sign in once to unlock fresh live data.');
          setShowSyncModal(true);
          return { waitForSync: false, sessionExpired: true };
        }
      }
      return { waitForSync: false };
    }
  }, []);

  // Load Overview first (fast initial render); Builders, Purchasers & Reports load on-demand
  const loadAll = useCallback(async (id, { skipLiveCheck = false } = {}) => {
    if (!id) return;
    const sid = sessionRef.current;
    const mKey = monthKeyRef.current;
    const isPast = isPastMonthRef.current;
    setLoadError('');
    setBooting(true);
    loadedBuildersKeyRef.current = '';
    loadedPurchasersKeyRef.current = '';
    loadedAssistantKeyRef.current = '';
    clearTreeCache();

    try {
      if (!skipLiveCheck && !isPast) {
        const liveRes = await verifyLiveOnVisit(id, sid);
        if (sid !== sessionRef.current) return;
        if (liveRes?.sessionExpired) {
          setBooting(false);
          return;
        }
      }

      await loadOverview(id, mKey, isPast, sid);
      if (sid !== sessionRef.current) return;

      if (activeTabRef.current === 'builders') {
        loadBuilders(id, mKey, sid);
      } else if (activeTabRef.current === 'assistant') {
        loadAssistant(id, assistantQueryRef.current, mKey, sid);
      }
      if (purchasersOpenRef.current) {
        loadPurchasers(id, mKey, sid);
      }
    } finally {
      if (sid === sessionRef.current) {
        setBooting(false);
      }
    }
  }, [loadOverview, loadBuilders, loadPurchasers, loadAssistant, clearTreeCache, verifyLiveOnVisit]);

  useEffect(() => {
    if (initialId) loadAll(initialId); else setShowSyncModal(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On-demand loader when user switches to Active Builders or Reports tab
  useEffect(() => {
    if (!activeBuyerId || booting) return;
    const sid = sessionRef.current;
    if (activeTab === 'builders') {
      const targetKey = `${activeBuyerId}:${monthKey}`;
      if (loadedBuildersKeyRef.current !== targetKey) {
        loadBuilders(activeBuyerId, monthKey, sid);
      }
    } else if (activeTab === 'assistant') {
      const targetKey = `${activeBuyerId}:${monthKey}:${assistantQueryRef.current}`;
      if (loadedAssistantKeyRef.current !== targetKey) {
        loadAssistant(activeBuyerId, assistantQueryRef.current, monthKey, sid);
      }
    }
  }, [activeTab, activeBuyerId, monthKey, booting, loadBuilders, loadAssistant]);

  useEffect(() => {
    const q = reportInput.trim();
    // Only trigger server query for structured queries (e.g. "pv > 1000", "terminated"); plain text filters instantaneously on client
    const isServerQuery = /(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q);
    const t = setTimeout(() => setAssistantQuery(isServerQuery ? q : ''), 350);
    return () => clearTimeout(t);
  }, [reportInput]);

  // Reload active views cleanly when Month or Year changes
  useEffect(() => {
    if (firstMonthEffectRef.current) { firstMonthEffectRef.current = false; return; }
    const id = activeIdRef.current;
    if (!id) return;
    const sid = sessionRef.current;
    loadedBuildersKeyRef.current = '';
    loadedPurchasersKeyRef.current = '';
    loadedAssistantKeyRef.current = '';
    clearTreeCache();
    loadOverview(id, monthKey, isViewingPastMonth, sid);
    if (activeTabRef.current === 'builders') {
      loadBuilders(id, monthKey, sid);
    } else if (activeTabRef.current === 'assistant') {
      loadAssistant(id, assistantQueryRef.current, monthKey, sid);
    }
    if (purchasersOpenRef.current) {
      loadPurchasers(id, monthKey, sid);
    }
    const curScoped = scopedTreeRootRef.current;
    if (curScoped) {
      fetchMemberProfileForMonth(id, nid(curScoped), monthKey, isViewingPastMonth)
        .then((json) => {
          if (sid === sessionRef.current && json?.success && json.data) {
            setScopedTreeRoot((prev) => (prev && nid(prev) === nid(curScoped) ? { ...prev, ...json.data } : prev));
          }
        })
        .catch(() => {});
    }
  }, [monthKey, isViewingPastMonth, clearTreeCache, loadOverview, loadBuilders, loadPurchasers, loadAssistant]);

  useEffect(() => {
    if (firstQueryEffectRef.current) { firstQueryEffectRef.current = false; return; }
    if (!activeIdRef.current || activeTabRef.current !== 'assistant') return;
    loadAssistant(activeIdRef.current, assistantQuery, monthKeyRef.current, sessionRef.current);
  }, [assistantQuery, loadAssistant]);

  // Auto-scroll active leg pill into view when swiping Active Builders
  useEffect(() => {
    const activeEl = legPillsRef.current?.querySelector('[aria-selected="true"]');
    if (activeEl?.scrollIntoView) {
      activeEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeBuilderLeg]);

  // Auto-scroll active month pill into view in Reports strip
  useEffect(() => {
    if (activeTab !== 'assistant') return;
    const activeEl = reportMonthTrackRef.current?.querySelector('[aria-selected="true"]');
    if (activeEl?.scrollIntoView) {
      activeEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [monthKey, activeTab]);

  const handleSyncComplete = useCallback(() => {
    const now = Date.now();
    if (now - lastCompleteRef.current < 3000) return;
    lastCompleteRef.current = now;
    setSyncing(false);
    setLiveBanner('');
    if (activeIdRef.current) loadAll(activeIdRef.current, { skipLiveCheck: true });
  }, [loadAll]);
  useEffect(() => { syncCompleteRef.current = handleSyncComplete; }, [handleSyncComplete]);

  useEffect(() => {
    const socket = getActiveSocket();
    if (!socket || !activeBuyerId) return undefined;
    const onNewJoining = (evt) => {
      if (!evt || String(evt.rootBuyerId) !== String(activeBuyerId)) return;
      setNoticeType('ok');
      setNotice(`New joining detected: ${evt.name || `ID ${evt.buyer_id}`} (ID ${evt.buyer_id})`);
      clearTreeCache();
    };
    socket.on('tree:new-joining', onNewJoining);
    return () => {
      if (socket.off) socket.off('tree:new-joining', onNewJoining);
    };
  }, [activeBuyerId, clearTreeCache]);

  // Flexible Search (respects selected month)
  useEffect(() => {
    const q = search.trim();
    if (q.length < 1 || !activeBuyerId) { setSearchResults([]); return undefined; }
    const sid = sessionRef.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const json = await searchLifelinesForMonth(activeBuyerId, q, monthKey, isViewingPastMonth);
        if (sid !== sessionRef.current) return;
        const list = Array.isArray(json?.data) ? json.data : json?.data?.results || [];
        setSearchResults(list.slice(0, 25));
      } catch (e) {
        if (sid === sessionRef.current) setSearchResults([]);
      } finally {
        if (sid === sessionRef.current) setSearching(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [search, activeBuyerId, monthKey, isViewingPastMonth]);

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
    if (activeTab !== 'tree' && !showSyncModal) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [activeTab, showSyncModal]);

  useEffect(() => {
    if (!activeBuyerId || visitedRef.current[activeTab]) { setGate(false); return undefined; }
    setGate(true);
    const t = setTimeout(() => { visitedRef.current[activeTab] = true; setGate(false); }, MIN_LOADER_MS);
    return () => clearTimeout(t);
  }, [activeTab, activeBuyerId]);

  const doRefresh = useCallback(async () => {
    if (!activeIdRef.current) return;
    setRefreshing(true);
    try { await loadAll(activeIdRef.current); } finally { setTimeout(() => setRefreshing(false), 500); }
  }, [loadAll]);
  useEffect(() => { refreshFnRef.current = doRefresh; }, [doRefresh]);

  useEffect(() => {
    const p = pullRef.current;
    const onStart = (e) => {
      const blocked = window.scrollY > 0 || document.body.style.overflow === 'hidden' || e.target.closest?.('.ll-ov,.ll-tw');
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
    if (!/^\d{6,10}$/.test(id)) { setFormError('Enter a valid RCM Buyer ID (digits only).'); return; }
    if (!password) { setFormError('Enter your RCM password.'); return; }
    setIsConnecting(true);
    setFormError('');
    try {
      const json = await syncLifelines(id, password);
      const token = json?.lifelinesToken || json?.token;
      if (!json?.success || !token) throw new Error(json?.message || 'RCM connection failed.');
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
      setLiveBanner('Syncing latest live billing & joinings from RCM...');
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
    }
  }, []);

  // Open isolated tree rooted specifically at any clicked member/builder
  const openMemberTree = useCallback((memberNode, returnTab = 'builders') => {
    if (!memberNode) return;
    setDrawerOpen(false);
    setPurchasersOpen(false);
    setScopedTreeRoot({
      buyer_id: memberNode.buyer_id ?? memberNode.id,
      name: memberNode.name || `Associate #${nid(memberNode)}`,
      photo_url: memberNode.photo_url || null,
      max_pin: memberNode.max_pin || memberNode.highest_pin || null,
      curr_pin: memberNode.curr_pin || null,
      self_pv: Number(memberNode.self_pv ?? memberNode.current_pv ?? 0),
      children_count: Number(memberNode.children_count ?? memberNode.direct_referrals ?? 0),
      status: Number(memberNode.status ?? 1)
    });
    setNav({ path: [], idx: 0 });
    setTreeReturnTab(returnTab);
    setActiveTab('tree');
  }, []);

  const resetToLiveMonth = useCallback(() => {
    setSelectedYear(currentYearStr);
    setSelectedMonth(currentMonthStr);
  }, [currentYearStr, currentMonthStr]);

  // ----- derived metrics -----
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

  const rootNode = useMemo(() => ({
    buyer_id: activeBuyerId,
    name: rootIdentity.name || `Leader #${activeBuyerId}`,
    photo_url: photoUrl,
    max_pin: rootIdentity.max_pin || rootIdentity.highest_pin,
    curr_pin: rootIdentity.curr_pin,
    self_pv: selfPurchasePv,
    children_count: directLegs.length,
    status: 1
  }), [activeBuyerId, rootIdentity.name, rootIdentity.max_pin, rootIdentity.highest_pin, rootIdentity.curr_pin, photoUrl, selfPurchasePv, directLegs.length]);

  const effectiveTreeRoot = scopedTreeRoot || rootNode;
  const trail = useMemo(() => [effectiveTreeRoot, ...nav.path], [effectiveTreeRoot, nav.path]);

  const pushNodes = useCallback((nodes) => {
    setNav((n) => ({ path: n.path.slice(0, n.idx).concat(nodes), idx: n.idx + nodes.length }));
  }, []);
  const setIdx = useCallback((i) => setNav((n) => (n.idx === i ? n : { ...n, idx: i })), []);

  const openLeg = (leg) => {
    const headId = leg.head_id || leg.buyer_id;
    setScopedTreeRoot(null);
    setTreeReturnTab('overview');
    if (!headId) { setActiveTab('tree'); return; }
    setNav({ path: [{ buyer_id: headId, name: leg.head_name || leg.name, status: leg.status ?? 1, self_pv: 0, children_count: leg.total_members || 0 }], idx: 1 });
    setActiveTab('tree');
  };

  const pickSearchResult = useCallback((r) => {
    setSearch(''); setSearchResults([]);
    openMemberDetails(r);
  }, [openMemberDetails]);

  // ----- Active Purchasers (Leg-wise Count & Filtered List) -----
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

  // ----- Active Builders Leg Navigation & Swipe -----
  const builderLegTabs = useMemo(() => {
    if (buildersPayload.rootLegs && buildersPayload.rootLegs.length > 0) {
      return buildersPayload.rootLegs;
    }
    if (directLegs.length > 0) {
      return directLegs.map((l, i) => ({
        leg: l.leg || String.fromCharCode(65 + i),
        leg_type: `Leg ${l.leg || String.fromCharCode(65 + i)}`,
        head_id: l.head_id || l.buyer_id,
        head_name: l.head_name || l.name || '',
        total_pv: l.total_leg_subtree_pv ?? l.pv ?? 0,
        builders_count: 0
      }));
    }
    return [{ leg: 'A', leg_type: 'Leg A', head_name: '', total_pv: 0, builders_count: 0 }];
  }, [buildersPayload.rootLegs, directLegs]);

  const filteredByLeg = useMemo(() => {
    const q = builderSearch.trim().toLowerCase();
    const out = {};
    for (const tab of builderLegTabs) {
      const list = Array.isArray(buildersPayload.byLeg?.[tab.leg]) ? buildersPayload.byLeg[tab.leg] : [];
      out[tab.leg] = !q
        ? list
        : list.filter((b) => `${b.buyer_id} ${b.name || ''} ${b.district || ''} ${b.state || ''} ${b.highest_pin || ''}`.toLowerCase().includes(q));
    }
    return out;
  }, [builderLegTabs, buildersPayload.byLeg, builderSearch]);

  const activeLegIndex = Math.max(0, builderLegTabs.findIndex((l) => l.leg === activeBuilderLeg));
  const currentLegMeta = builderLegTabs[activeLegIndex] || builderLegTabs[0];
  const currentLegBuilders = filteredByLeg[currentLegMeta?.leg] || [];

  const shiftBuilderLeg = useCallback((delta) => {
    const nextIdx = activeLegIndex + delta;
    if (nextIdx >= 0 && nextIdx < builderLegTabs.length) {
      setActiveBuilderLeg(builderLegTabs[nextIdx].leg);
    }
  }, [activeLegIndex, builderLegTabs]);

  const onBuilderTouchStart = (e) => {
    if (!e.touches?.[0]) return;
    builderSwipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true };
  };
  const onBuilderTouchEnd = (e) => {
    const s = builderSwipeRef.current;
    if (!s.active || !e.changedTouches?.[0]) return;
    s.active = false;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) shiftBuilderLeg(1);
      else shiftBuilderLeg(-1);
    }
  };

  // ----- Reports (Compact 12-Month Swipe Strip, Leg PV/Amount Pills, Infinite Scroll) -----
  const reportMonthOptions = useMemo(() => {
    const list = [];
    const base = new Date();
    for (let i = 0; i < 12; i += 1) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      const y = String(d.getFullYear());
      const m = String(d.getMonth() + 1).padStart(2, '0');
      list.push({
        key: `${y}${m}`,
        year: y,
        month: m,
        label: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }),
        tag: i === 0 ? 'Live' : 'Closed'
      });
    }
    return list;
  }, []);

  const activeReportMonthIdx = useMemo(() => {
    const idx = reportMonthOptions.findIndex((m) => m.key === monthKey);
    return idx >= 0 ? idx : 0;
  }, [reportMonthOptions, monthKey]);

  const selectReportMonthOption = useCallback((opt) => {
    if (!opt) return;
    setSelectedYear(opt.year);
    setSelectedMonth(opt.month);
    setVisibleReportCount(REPORT_BATCH);
  }, []);

  const shiftReportMonth = useCallback((delta) => {
    const nextIdx = activeReportMonthIdx + delta;
    if (nextIdx >= 0 && nextIdx < reportMonthOptions.length) {
      selectReportMonthOption(reportMonthOptions[nextIdx]);
    }
  }, [activeReportMonthIdx, reportMonthOptions, selectReportMonthOption]);

  const primaryMatrixMonth = matrixMonths[0] || '';

  const buyersInMonth = useMemo(
    () => matrixData.filter((r) => getRowSelectedPv(r, primaryMatrixMonth) > 0),
    [matrixData, primaryMatrixMonth]
  );

  // Leg selector pills: ONLY "All", "Leg A", "Leg B", "Leg C"... + Leg Total PV & Amount (no node name)
  const legOptions = useMemo(() => {
    const allBuyersPv = buyersInMonth.reduce((s, r) => s + getRowSelectedPv(r, primaryMatrixMonth), 0);
    const allBuyersAmt = buyersInMonth.reduce((s, r) => s + getRowSelectedAmt(r, primaryMatrixMonth), 0);

    const perLegs = directLegs.map((l, i) => {
      const letter = l.leg || String.fromCharCode(65 + i);
      const legRows = buyersInMonth.filter((r) => matchesLeg(r, letter));
      const rowsPv = legRows.reduce((s, r) => s + getRowSelectedPv(r, primaryMatrixMonth), 0);
      const rowsAmt = legRows.reduce((s, r) => s + getRowSelectedAmt(r, primaryMatrixMonth), 0);
      const officialPv = Number(l.total_leg_subtree_pv ?? l.pv ?? 0);
      const officialAmt = Number(l.total_leg_repurchase_amt ?? l.repurchase_amt ?? 0);
      const officialBuyers = Number(l.active_purchasers ?? l.active_members ?? 0);

      return {
        leg: letter,
        label: `Leg ${letter}`,
        count: Math.max(officialBuyers, legRows.length),
        pv: Math.max(officialPv, rowsPv),
        amt: Math.max(officialAmt, rowsAmt)
      };
    });

    return [
      {
        leg: 'all',
        label: 'All',
        count: Math.max(activeCount, buyersInMonth.length),
        pv: Math.max(Number(totalNetworkPv || 0), allBuyersPv),
        amt: Math.max(Number(totalTeamRepurchaseAmt || 0), allBuyersAmt)
      },
      ...perLegs
    ];
  }, [buyersInMonth, primaryMatrixMonth, directLegs, activeCount, totalNetworkPv, totalTeamRepurchaseAmt]);

  const filteredRows = useMemo(() => {
    const legFiltered = selectedLegFilter === 'all'
      ? buyersInMonth
      : buyersInMonth.filter((r) => matchesLeg(r, selectedLegFilter));

    const q = reportInput.trim().toLowerCase();
    const isServerQuery = /(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q);
    const searched = (!q || isServerQuery)
      ? legFiltered
      : legFiltered.filter((r) =>
          `${r.buyer_id} ${r.name || ''} ${r.mobile_no || ''} ${r.district || ''} ${r.leg_type || ''}`
            .toLowerCase()
            .includes(q)
        );

    return [...searched].sort(
      (a, b) => getRowSelectedPv(b, primaryMatrixMonth) - getRowSelectedPv(a, primaryMatrixMonth)
    );
  }, [buyersInMonth, selectedLegFilter, reportInput, primaryMatrixMonth]);

  useEffect(() => {
    setVisibleReportCount(REPORT_BATCH);
  }, [monthKey, selectedLegFilter, reportInput, matrixData.length]);

  const visibleReportRows = useMemo(
    () => filteredRows.slice(0, visibleReportCount),
    [filteredRows, visibleReportCount]
  );
  const hasMoreReportRows = visibleReportCount < filteredRows.length;

  // Lightweight IntersectionObserver for smooth infinite scroll (zero extra API hits)
  useEffect(() => {
    if (activeTab !== 'assistant' || !hasMoreReportRows || loadingAssistant) return undefined;
    const node = reportSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleReportCount((prev) => Math.min(filteredRows.length, prev + REPORT_BATCH));
        }
      },
      { rootMargin: '200px 0px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [activeTab, hasMoreReportRows, loadingAssistant, filteredRows.length]);

  const activeLegOption = useMemo(
    () => legOptions.find((o) => o.leg === selectedLegFilter) || legOptions[0],
    [legOptions, selectedLegFilter]
  );

  const reportTotals = useMemo(() => {
    const listTotals = filteredRows.reduce((acc, r) => ({
      pv: acc.pv + getRowSelectedPv(r, primaryMatrixMonth),
      amt: acc.amt + getRowSelectedAmt(r, primaryMatrixMonth)
    }), { pv: 0, amt: 0 });
    const hasSearchText = Boolean(reportInput.trim());
    if (!hasSearchText && activeLegOption) {
      return {
        pv: Math.max(activeLegOption.pv, listTotals.pv),
        amt: Math.max(activeLegOption.amt, listTotals.amt),
        buyers: Math.max(activeLegOption.count, filteredRows.length)
      };
    }
    return { pv: listTotals.pv, amt: listTotals.amt, buyers: filteredRows.length };
  }, [filteredRows, primaryMatrixMonth, reportInput, activeLegOption]);

  const onReportTouchStart = (e) => {
    if (!e.touches?.[0]) return;
    reportSwipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true };
  };
  const onReportTouchEnd = (e) => {
    const s = reportSwipeRef.current;
    if (!s.active || !e.changedTouches?.[0]) return;
    s.active = false;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      // Swipe right-to-left => older month (matches strip order: Dec -> Nov -> Oct)
      shiftReportMonth(dx < 0 ? 1 : -1);
    }
  };

  // ----- Member Drawer Derived Data -----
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

        {liveBanner && !loadError && (
          <div className="ll-livebar">
            <RefreshCw size={14} className="spin" />
            <span>{liveBanner}</span>
          </div>
        )}

        {/* TOP PROFILE HEADER — Shown only on Overview tab */}
        {activeTab === 'overview' && (
          <header className="ll-card ll-head">
            <div className="ll-who">
              <Avatar name={rootIdentity.name} id={activeBuyerId} photoUrl={photoUrl} color="#D9B45A" size={54} fontSize={17} />
              <div style={{ minWidth: 0 }}>
                <div className="ll-eyebrow">
                  {crawlRunning ? (<><span className="ll-live" />Updating live from RCM</>) : (<><Crown size={13} />RCM Your Group</>)}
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
              <button type="button" className="ll-btn gold" disabled={!activeBuyerId} title="Sign in to RCM again and fetch your latest data"
                onClick={() => { setLoginId(activeBuyerId); setFormError(''); setModalSubtitle(''); setShowSyncModal(true); }}>
                <RefreshCw size={16} /><span>Update Live Data</span>
              </button>
              <button type="button" className="ll-btn d" onClick={handleDisconnect}>
                <LogOut size={16} /><span>Log out</span>
              </button>
            </div>
          </header>
        )}

        {/* TABS */}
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
                if (tab.key === 'tree') {
                  setScopedTreeRoot(null);
                  setTreeReturnTab('overview');
                }
                setActiveTab(tab.key);
              }}>
              {tab.icon}<span>{tab.label}</span>
            </button>
          ))}
        </nav>

        {/* CLOSED HISTORY BANNER */}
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

        {/* LIVE LOADER */}
        {showLoader && activeTab !== 'tree' && (
          <LiveLoader note={booting ? 'Fetching your latest live data from RCM' : 'Preparing this section'} />
        )}

        {/* OVERVIEW */}
        {activeTab === 'overview' && !showLoader && (
          <div>
            {(!overview || overview.synced === false) && (
              <div className="ll-card ll-empty" style={{ marginBottom: 14 }}>
                {activeBuyerId ? 'No data yet for this month. Tap "Update Live Data" or pick another month.' : 'Connect your RCM account to see live metrics.'}
              </div>
            )}

            <div className="ll-note2">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 260px' }}>
                <Info size={16} style={{ flex: 'none' }} />
                <span>{isViewingPastMonth ? `Locked snapshot summary for ${formatMonthKeyLabel(monthKey)}.` : 'Live current-month PV and purchases from RCM.'}</span>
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
                <button type="button" className="ll-btn" onClick={() => { setScopedTreeRoot(null); setNav({ path: [], idx: 0 }); setTreeReturnTab('overview'); setActiveTab('tree'); }}>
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
                    <button type="button" key={headId || i} className="ll-leg" onClick={() => openLeg(leg)}>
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

        {/* ACTIVE NETWORK BUILDERS — Compact Header, Leg Letters A/B/C/D + Swipe, Search + Month/Year */}
        {activeTab === 'builders' && !showLoader && (
          <div className="ll-card ll-sec" style={{ marginTop: 0 }}>
            <div className="ll-bbar">
              <div className="ll-btop">
                <div className="ll-legpills" ref={legPillsRef} role="tablist" aria-label="Root legs">
                  {builderLegTabs.map((tab) => {
                    const countInLeg = (filteredByLeg[tab.leg] || []).length;
                    const isOn = currentLegMeta?.leg === tab.leg;
                    return (
                      <button
                        key={tab.leg}
                        type="button"
                        role="tab"
                        aria-selected={isOn}
                        className={`ll-legpill${isOn ? ' on' : ''}`}
                        onClick={() => setActiveBuilderLeg(tab.leg)}
                      >
                        <span>{tab.leg}</span>
                        <span className="cnt">{formatNumber(countInLeg)}</span>
                      </button>
                    );
                  })}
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

              <div className="ll-bsearchrow">
                <div className="ll-bsearchwrap">
                  <Search size={16} />
                  <input
                    type="search"
                    className="ll-in"
                    value={builderSearch}
                    onChange={(e) => setBuilderSearch(e.target.value)}
                    placeholder={`Search active builders in Leg ${currentLegMeta?.leg || 'A'} by name, ID, or district...`}
                  />
                </div>
                {builderLegTabs.length > 1 && (
                  <div style={{ display: 'flex', gap: 5, flex: 'none' }}>
                    <button
                      type="button"
                      className="ll-btn ic"
                      style={{ height: 42, width: 40 }}
                      disabled={activeLegIndex <= 0}
                      aria-label="Previous leg"
                      onClick={() => shiftBuilderLeg(-1)}
                    >
                      <ChevronLeft size={17} />
                    </button>
                    <button
                      type="button"
                      className="ll-btn ic"
                      style={{ height: 42, width: 40 }}
                      disabled={activeLegIndex >= builderLegTabs.length - 1}
                      aria-label="Next leg"
                      onClick={() => shiftBuilderLeg(1)}
                    >
                      <ChevronRight size={17} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {currentLegMeta && (
              <div className="ll-legbanner">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="ll-chip t">Leg {currentLegMeta.leg}</span>
                    <span style={{ fontWeight: 800, fontSize: 14.5 }}>
                      {currentLegMeta.head_name || `Leg ${currentLegMeta.leg}`}
                    </span>
                    <span className="ll-chip g">{formatNumber(currentLegBuilders.length)} Active Builders</span>
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.mu, marginTop: 4 }}>
                    Leg Volume: <strong style={{ color: '#0F1226' }}>{formatCompactIndian(currentLegMeta.total_pv || 0, { compactFrom: 1e7 })} PV</strong>
                    {' • '}
                    {isViewingPastMonth ? `History (${formatMonthKeyLabel(monthKey)})` : `Live (${formatMonthKeyLabel(monthKey)})`}
                  </div>
                </div>
                {builderLegTabs.length > 1 && (
                  <span style={{ fontSize: 11.5, color: '#8A6A1F', fontWeight: 700, background: '#FFF9E8', padding: '5px 10px', borderRadius: 999, border: '1px solid #F2DFAB' }}>
                    Swipe ⇄ to switch legs
                  </span>
                )}
              </div>
            )}

            <div
              className="ll-swipearea"
              onTouchStart={onBuilderTouchStart}
              onTouchEnd={onBuilderTouchEnd}
            >
              {loadingBuilders ? (
                <div className="ll-empty">
                  <div className="spin" style={{ display: 'inline-block', width: 24, height: 24, border: `3px solid ${COLORS.green}`, borderTopColor: 'transparent', borderRadius: '50%' }} />
                  <div style={{ marginTop: 10 }}>Loading active builders for {formatMonthKeyLabel(monthKey)}...</div>
                </div>
              ) : currentLegBuilders.length > 0 ? (
                <div className="ll-builders">
                  {currentLegBuilders.map((b) => {
                    const legsArr = Array.isArray(b.legs) && b.legs.length > 0
                      ? b.legs
                      : [
                          { leg: 'A', pv: b.leg_a_pv || 0, members: b.leg_a_members || 0 },
                          { leg: 'B', pv: b.leg_b_pv || 0, members: b.leg_b_members || 0 }
                        ];
                    const lA = b.legA || legsArr[0] || { leg: 'A', pv: 0, members: 0 };
                    const lB = b.legB || legsArr[1] || { leg: 'B', pv: 0, members: 0 };
                    const extraLegs = legsArr.slice(2).filter((lg) => Number(lg.pv || 0) > 0);
                    const totalBuilderPv = b.total_pv ?? b.total_group_pv ?? 0;

                    return (
                      <div key={b.buyer_id} className="ll-bcard">
                        <div className="ll-bcard-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                            <Avatar
                              name={b.name}
                              id={b.buyer_id}
                              photoUrl={b.photo_url}
                              color={Number(b.self_pv || 0) > 0 ? COLORS.green : COLORS.slate}
                              size={42}
                              fontSize={13.5}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 14.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {b.name || `Associate #${b.buyer_id}`}
                              </div>
                              <div style={{ fontSize: 11.5, color: COLORS.mu, marginTop: 2 }}>
                                ID {b.buyer_id}{b.district ? ` • ${b.district}` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="ll-btotal" title={`${formatNumber(totalBuilderPv)} PV`}>
                            <span className="lbl">Total PV</span>
                            <span className="val">{formatCompactIndian(totalBuilderPv, { compactFrom: 1e7 })}</span>
                          </div>
                        </div>

                        <div className="ll-blegs">
                          <div className="ll-bleg" title={`${formatNumber(lA.pv || 0)} PV`}>
                            <div className="ltag">
                              <span>Leg {lA.leg || 'A'}</span>
                              <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lA.active_members || 0)} active</span>
                            </div>
                            <div className="lpv">{formatCompactIndian(lA.pv || 0, { compactFrom: 1e7 })} PV</div>
                            <div className="lsub">{formatNumber(lA.members || 0)} members</div>
                          </div>
                          <div className="ll-bleg" title={`${formatNumber(lB.pv || 0)} PV`}>
                            <div className="ltag">
                              <span>Leg {lB.leg || 'B'}</span>
                              <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lB.active_members || 0)} active</span>
                            </div>
                            <div className="lpv">{formatCompactIndian(lB.pv || 0, { compactFrom: 1e7 })} PV</div>
                            <div className="lsub">{formatNumber(lB.members || 0)} members</div>
                          </div>
                          {extraLegs.map((lg) => (
                            <div key={lg.leg} className="ll-bleg" title={`${formatNumber(lg.pv || 0)} PV`}>
                              <div className="ltag">
                                <span>Leg {lg.leg}</span>
                                <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lg.active_members || 0)} active</span>
                              </div>
                              <div className="lpv">{formatCompactIndian(lg.pv || 0, { compactFrom: 1e7 })} PV</div>
                              <div className="lsub">{formatNumber(lg.members || 0)} members</div>
                            </div>
                          ))}
                        </div>

                        <div className="ll-bcard-foot">
                          <span style={{ fontSize: 11.5, color: COLORS.mu, fontWeight: 700 }}>
                            Self: <strong style={{ color: Number(b.self_pv || 0) > 0 ? COLORS.green : COLORS.mu }}>{formatNumber(b.self_pv || 0)} PV</strong>
                            {' • '}Direct: {formatNumber(b.children_count || 0)}
                          </span>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="ll-btn p"
                              style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                              onClick={() => openMemberTree(b, 'builders')}
                            >
                              <TreePine size={14} /><span>View Tree</span>
                            </button>
                            <button
                              type="button"
                              className="ll-btn"
                              style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                              onClick={() => openMemberDetails(b)}
                            >
                              <span>Profile</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ll-empty">
                  {isViewingPastMonth && !buildersPayload.hasSnapshotData
                    ? `No locked snapshot available for ${formatMonthKeyLabel(monthKey)}.`
                    : `No active dual-leg builders found in Leg ${currentLegMeta?.leg || 'A'} for ${formatMonthKeyLabel(monthKey)}.`}
                </div>
              )}

              {builderLegTabs.length > 1 && (
                <div className="ll-swipedots" aria-hidden="true">
                  {builderLegTabs.map((t, i) => (
                    <i key={t.leg} className={i === activeLegIndex ? 'on' : ''} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* REPORTS — Single Compact Swipeable Month Strip, Clean Leg PV/Amount Pills, Infinite Scroll */}
        {activeTab === 'assistant' && !showLoader && (
          <div className="ll-card ll-sec" style={{ marginTop: 0 }}>
            <div className="ll-sechd" style={{ marginBottom: 10 }}>
              <div>
                <h3>Team Performance Report</h3>
                <p>Members with purchases in the selected month. Swipe left or right to switch months.</p>
              </div>
            </div>

            {/* Compact Swipeable Month Strip (No duplicate top dropdown, no left/right arrows) */}
            <div className="rp-mtrack" ref={reportMonthTrackRef} role="tablist" aria-label="Select month">
              {reportMonthOptions.map((opt) => {
                const isOn = opt.key === monthKey;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={isOn}
                    className={`rp-mpill${isOn ? ' on' : ''}`}
                    onClick={() => selectReportMonthOption(opt)}
                  >
                    <b>{opt.label}</b>
                    <small>{opt.tag}</small>
                  </button>
                );
              })}
            </div>

            {/* Clean Leg Selector (All, Leg A, Leg B, Leg C... with PV & ₹ Amount — 500 Cr+ Safe) */}
            <div className="rp-legs" role="tablist" aria-label="Filter by leg">
              {legOptions.map((o) => (
                <button
                  key={o.leg}
                  type="button"
                  role="tab"
                  aria-selected={selectedLegFilter === o.leg}
                  className={`rp-leg${selectedLegFilter === o.leg ? ' on' : ''}`}
                  title={`${o.label} • ${formatNumber(o.pv)} PV • ₹ ${formatNumber(o.amt)} • ${formatNumber(o.count)} buyers`}
                  onClick={() => setSelectedLegFilter(o.leg)}
                >
                  <div className="rp-leg-top">
                    <span className="lname">{o.label}</span>
                    <span className="cnt">{formatNumber(o.count)}</span>
                  </div>
                  <div className="rp-leg-metrics">
                    <span className="lpv">{formatCompactIndian(o.pv)} PV</span>
                    <span className="lamt">₹{formatCompactIndian(o.amt)}</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Search */}
            <div className="ll-bsearchwrap" style={{ marginBottom: 12 }}>
              <Search size={15} />
              <input
                type="search"
                className="ll-in"
                value={reportInput}
                onChange={(e) => setReportInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const q = reportInput.trim();
                    if (/(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q)) {
                      setAssistantQuery(q);
                    }
                  }
                }}
                placeholder="Search by name, ID, mobile, or district"
                style={{ height: 42 }}
              />
            </div>

            {/* Summary Strip (500 Cr+ Safe) */}
            <div className="rp-sum">
              <div className="rp-sc dk" title={`${formatNumber(reportTotals.pv)} PV`}>
                <span className="k">Total PV ({formatMonthKeyLabel(monthKey)})</span>
                <span className="v">{formatCompactIndian(reportTotals.pv, { compactFrom: 1e7 })} PV</span>
              </div>
              <div className="rp-sc">
                <span className="k">Active Buyers</span>
                <span className="v">{formatNumber(reportTotals.buyers)}</span>
              </div>
              <div className="rp-sc" title={`₹ ${formatNumber(reportTotals.amt)}`}>
                <span className="k">Total Purchase</span>
                <span className="v">₹ {formatCompactIndian(reportTotals.amt, { compactFrom: 1e7 })}</span>
              </div>
            </div>

            {/* Members List (Swipeable Month Switch + Lightweight Infinite Scroll) */}
            <div className="rp-list" onTouchStart={onReportTouchStart} onTouchEnd={onReportTouchEnd}>
              {loadingAssistant ? (
                <div className="ll-empty">
                  <div className="spin" style={{ display: 'inline-block', width: 22, height: 22, border: `3px solid ${COLORS.green}`, borderTopColor: 'transparent', borderRadius: '50%' }} />
                  <div style={{ marginTop: 10 }}>Loading records...</div>
                </div>
              ) : visibleReportRows.length > 0 ? (
                <>
                  {visibleReportRows.map((row, i) => (
                    <ReportRow
                      key={row.buyer_id}
                      row={row}
                      pv={getRowSelectedPv(row, primaryMatrixMonth)}
                      amt={getRowSelectedAmt(row, primaryMatrixMonth)}
                      rank={i + 1}
                      onOpen={openMemberDetails}
                    />
                  ))}
                  {hasMoreReportRows && (
                    <div ref={reportSentinelRef} className="rp-more-sentinel" aria-live="polite">
                      <span className="spin rp-mini-spin" />
                      <span>Showing {formatNumber(visibleReportRows.length)} of {formatNumber(filteredRows.length)} buyers...</span>
                    </div>
                  )}
                  {!hasMoreReportRows && filteredRows.length > REPORT_BATCH && (
                    <div className="rp-end-note">
                      All {formatNumber(filteredRows.length)} buyers loaded
                    </div>
                  )}
                </>
              ) : (
                <div className="ll-empty">
                  {crawlRunning
                    ? 'Your group is still updating...'
                    : `No purchases recorded in ${selectedLegFilter === 'all' ? 'this month' : `Leg ${selectedLegFilter}`} for ${formatMonthKeyLabel(monthKey)}.`}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* YOUR GROUP (full screen) */}
      {activeTab === 'tree' && showLoader && (
        <div className="ll-tree">
          <div className="ll-tbar">
            <button type="button" className="ll-btn ic" onClick={() => { setScopedTreeRoot(null); setActiveTab(treeReturnTab || 'overview'); }} aria-label="Back"><ArrowLeft size={18} /></button>
            <h2>Your Group</h2>
          </div>
          <LiveLoader full note="Loading your complete group live from RCM" />
        </div>
      )}
      {activeTab === 'tree' && activeBuyerId && !showLoader && (
        <TreeScreen
          trail={trail}
          idx={Math.min(nav.idx, trail.length - 1)}
          setIdx={setIdx}
          onPush={pushNodes}
          getKids={getKids}
          ensureKids={ensureKids}
          retry={retryKids}
          isLoading={isLoading}
          isFailed={isFailed}
          crawlRunning={crawlRunning}
          onClose={() => { setScopedTreeRoot(null); setActiveTab(treeReturnTab || 'overview'); }}
          onProfile={openMemberDetails}
          search={search}
          setSearch={setSearch}
          results={searchResults}
          searching={searching}
          onPickResult={pickSearchResult}
          scopedTreeRoot={scopedTreeRoot}
          onResetScopedTree={() => { setScopedTreeRoot(null); setNav({ path: [], idx: 0 }); }}
          selectedYear={selectedYear}
          setSelectedYear={setSelectedYear}
          selectedMonth={selectedMonth}
          setSelectedMonth={setSelectedMonth}
          years={years}
          isViewingPastMonth={isViewingPastMonth}
          monthKey={monthKey}
        />
      )}
      {activeTab === 'tree' && !activeBuyerId && (
        <div className="ll-wrap"><div className="ll-card ll-empty">Connect your RCM account to open Your Group.</div></div>
      )}

      {/* ACTIVE PURCHASERS DRAWER (Total + Leg-wise Buyers List) */}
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
                            href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${p.name}, sharing your RCM team purchase update.`)}`}
                          >
                            <MessageCircle size={14} />
                          </a>
                        )}
                        <button
                          type="button"
                          className="ll-btn"
                          style={{ height: 32, padding: '0 9px', fontSize: 11.5 }}
                          onClick={() => openMemberTree(p, 'overview')}
                        >
                          <TreePine size={13} /><span>Tree</span>
                        </button>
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

      {/* MEMBER DRAWER / BOTTOM SHEET */}
      {drawerOpen && selectedMember && (
        <div className="ll-ov" onClick={() => setDrawerOpen(false)}>
          <div className="ll-dr" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>Member profile & legs</div>
              <button type="button" className="ll-btn ic" aria-label="Close" onClick={() => setDrawerOpen(false)}><X size={18} /></button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginBottom: 14 }}>
              <Avatar name={selectedMember.name} id={selectedMember.buyer_id} photoUrl={selectedMember.photo_url}
                color={Number(selectedMember.status) === 0 ? COLORS.red : Number(selectedMember.self_pv) > 0 ? COLORS.green : COLORS.slate} size={68} fontSize={21} />
              <div style={{ fontSize: 18, fontWeight: 800, marginTop: 8 }}>{selectedMember.name}</div>
              <div style={{ fontSize: 12.5, color: COLORS.mu, marginTop: 2 }}>Buyer ID {selectedMember.buyer_id}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
                {selectedMember.leg_type && <span className="ll-chip t">{selectedMember.leg_type}</span>}
                <span className={`ll-chip ${Number(selectedMember.status) === 0 ? 'r' : 'g'}`}>
                  {Number(selectedMember.status) === 0 ? 'Terminated' : `KYC ${formatKyc(selectedMember.kyc_status)}`}
                </span>
                {isViewingPastMonth && <span className="ll-chip gold">{formatMonthKeyLabel(monthKey)}</span>}
              </div>
              <button
                type="button"
                className="ll-btn p"
                style={{ marginTop: 10, height: 36, padding: '0 16px', fontSize: 12.5 }}
                onClick={() => openMemberTree(selectedMember, activeTab === 'tree' ? treeReturnTab : activeTab)}
              >
                <TreePine size={15} /><span>Open Only This Member&apos;s Tree</span>
              </button>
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
                  href={`https://wa.me/${memberPhone}?text=${encodeURIComponent(`Hello ${selectedMember.name}, connecting regarding your RCM business updates.`)}`}>
                  <MessageCircle size={16} />WhatsApp
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 24-HOUR SETUP POPUP */}
      <SetupPendingModal info={setupPendingInfo} onClose={() => setSetupPendingInfo(null)} />

      {/* CONNECT / LOGIN */}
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