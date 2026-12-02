import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import {
  ArrowLeft, Search, ChevronUp, ChevronsUp, Info, X, Phone, MessageCircle,
  Network, LayoutGrid, SlidersHorizontal, Download, Crosshair, ChevronRight,
  UserX, Users
} from 'lucide-react';
import { getTreeChildren, getMemberFullProfile, searchLifelines } from '../../services/lifelinesApiClient';
import BrandLogo from '../BrandLogo/BrandLogo';
import './TeamTree.css';


const COLORS = { green: '#12A35E', red: '#E03655', slate: '#9AA3BD', mu: '#6B7296' };
const SOFT = { g: 'rgba(18,163,94,.16)', n: 'rgba(154,163,189,.22)', r: 'rgba(224,54,85,.16)' };
const BOX_BG = { g: '#F0FDF4', n: '#F1F5F9', r: '#FEF2F2' };

const TREE_PAGE = 40;
const LEG_PAGE = 48;
const CAP = 4;
const MAX_DEPTH = 6;
const MAX_PARALLEL = 4;
const CRAWL_WORKERS = 6;
const MAX_CRAWL = 20000;
const CACHE_MAX = 2500;
const SCAN_CACHE_MAX = 6000;
const PUBLISH_MS = 350;
const ROW_H = 76;
const EMPTY = [];
const SKIPPED = Symbol('skipped');
const PHOTO_ORIGIN = 'https://www.rcmworld.com';
const HINT_KEY = 'tdt_hint_hidden';

// ---------------------------------------------------------------------------
// Helpers & Month-Aware API Adapters
// ---------------------------------------------------------------------------
const numberFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const formatNumber = (v) => numberFmt.format(Number(v || 0));
const nid = (n) => String(n?.buyer_id ?? n?.buyerId ?? n?.distno ?? n?.id ?? '');
const isTerminatedNode = (n) => Number(n?.status ?? 1) === 0;
const photoOf = (n) => (isTerminatedNode(n) ? null : (n?.photo_url ?? n?.photoUrl ?? null));
const getPv = (n) => (isTerminatedNode(n) ? 0 : (Number(n?.self_pv ?? n?.selfPv ?? n?.current_pv ?? 0) || 0));
const getDirectCount = (n) => Number(n?.children_count ?? n?.direct_referrals ?? 0) || 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
};

function getCurrentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthKeyLabel(mKey) {
  const clean = String(mKey || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(clean)) return '';
  return new Date(Number(clean.slice(0, 4)), Number(clean.slice(4, 6)) - 1, 1)
    .toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function getApiRoot() {
  const base = process.env.REACT_APP_API_URL || '';
  const cleanBase = base.replace(/\/+$/, '');
  return cleanBase ? (cleanBase.endsWith('/api') ? cleanBase : `${cleanBase}/api`) : '/api';
}

function getAuthToken() {
  return (
    store.get('lifelines_token') ||
    store.get('rcm_lifelines_token') ||
    store.get('token') ||
    ''
  );
}

async function fetchLifelinesJson(path) {
  const token = getAuthToken();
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

async function fetchTreeChildrenByMonth(rootId, parentId, monthKey, isPastMonth) {
  if (!isPastMonth) {
    return getTreeChildren(rootId, parentId);
  }
  return fetchLifelinesJson(
    `/lifelines/tree-children?buyerId=${encodeURIComponent(rootId)}&parentId=${encodeURIComponent(parentId)}&monthKey=${encodeURIComponent(monthKey)}`
  );
}

async function fetchMemberProfileByMonth(rootId, memberId, monthKey, isPastMonth) {
  if (!isPastMonth) {
    return getMemberFullProfile(rootId, memberId);
  }
  return fetchLifelinesJson(
    `/lifelines/member/${encodeURIComponent(memberId)}?rootBuyerId=${encodeURIComponent(rootId)}&monthKey=${encodeURIComponent(monthKey)}`
  );
}

async function searchLifelinesByMonth(rootId, q, monthKey, isPastMonth) {
  if (!isPastMonth) {
    return searchLifelines(rootId, q);
  }
  return fetchLifelinesJson(
    `/lifelines/search?rootBuyerId=${encodeURIComponent(rootId)}&q=${encodeURIComponent(q)}&monthKey=${encodeURIComponent(monthKey)}`
  );
}

const cleanUrl = (u) => {
  if (!u) return null;
  let s = String(u).trim();
  const md = s.match(/\((https?:\/\/[^)\s]+)\)/);
  if (md) s = md[1];
  s = s.replace(/^\[|\]$/g, '').trim();
  if (s.startsWith('//')) s = `https:${s}`;
  else if (s.startsWith('http://')) s = `https://${s.slice(7)}`;
  else if (s.startsWith('/')) s = `${PHOTO_ORIGIN}${s}`;
  return /^https:\/\//.test(s) ? s : null;
};

const getInitials = (v) => {
  const t = String(v || '').trim();
  if (!t) return 'TD';
  if (/^\d+$/.test(t)) return t.slice(0, 2);
  const p = t.split(/\s+/).filter(Boolean);
  return p.length === 1 ? p[0].slice(0, 2).toUpperCase() : (p[0][0] + p[1][0]).toUpperCase();
};

const formatJoinDate = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatKyc = (s) => {
  if (s === null || s === undefined || s === '') return '—';
  if (s === 1 || s === 'A') return 'Active';
  if (s === 0 || s === 'T') return 'Terminated';
  return String(s);
};

const toWhatsappNumber = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 ? d : '';
};

const legLabel = (i) => {
  let s = '';
  let n = i;
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
};
const apiLeg = (n) => {
  const t = String(n?.leg ?? n?.leg_type ?? '').replace(/^leg\s*/i, '').trim().toUpperCase();
  return /^[A-Z]{1,2}$/.test(t) ? t : '';
};
const legNamesFor = (list) => {
  const api = list.map(apiLeg);
  if (api.length && api.every(Boolean) && new Set(api).size === api.length) return api;
  return list.map((_, i) => legLabel(i));
};

const getStatus = (n) => {
  if (isTerminatedNode(n)) {
    return { key: 'r', cls: 'r', color: COLORS.red, soft: SOFT.r, bg: BOX_BG.r, tag: 'Terminated' };
  }
  const pv = getPv(n);
  if (pv > 0) {
    return { key: 'g', cls: 'g', color: COLORS.green, soft: SOFT.g, bg: BOX_BG.g, tag: `Self ${formatNumber(pv)} PV` };
  }
  return { key: 'n', cls: '', color: COLORS.slate, soft: SOFT.n, bg: BOX_BG.n, tag: 'Self 0 PV' };
};

const parsePvQuery = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  const m = s.match(/^(?:pv\s*)?(>=|<=|=|>|<)?\s*(\d+)\s*(?:pv)?$/);
  if (!m) return null;
  const hasPvWord = s.includes('pv');
  const sym = m[1] || '';
  if (!sym && !hasPvWord && m[2].length < 2) return null;
  let value = Number(m[2]);
  let op = 'eq';
  if (sym === '>=') op = 'ge';
  else if (sym === '>') { op = 'ge'; value += 1; }
  else if (sym === '<=') op = 'le';
  else if (sym === '<') { op = 'le'; value = Math.max(0, value - 1); }
  return { op, pv: String(value), only: Boolean(sym) || hasPvWord };
};

const OP_TEXT = { eq: 'exactly', ge: 'at least', le: 'at most' };

const useDebounced = (value, ms) => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

class LruMap {
  constructor(max) { this.max = max; this.m = new Map(); }
  get(k) {
    if (!this.m.has(k)) return undefined;
    const v = this.m.get(k);
    this.m.delete(k);
    this.m.set(k, v);
    return v;
  }
  has(k) { return this.m.has(k); }
  set(k, v) {
    this.m.delete(k);
    this.m.set(k, v);
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value);
    return this;
  }
}

const makeLimiter = (max) => {
  let active = 0;
  const hi = [];
  const lo = [];
  const pump = () => {
    while (active < max) {
      let job = null;
      if (hi.length) job = hi.shift();
      else if (lo.length && active < max - 1) job = lo.shift();
      if (!job) return;
      if (job.live && !job.live()) { job.res(SKIPPED); continue; }
      active += 1;
      job.fn().then(job.res, job.rej).finally(() => { active -= 1; pump(); });
    }
  };
  return (fn, prio = 'hi', live) => new Promise((res, rej) => {
    (prio === 'lo' ? lo : hi).push({ fn, res, rej, live });
    pump();
  });
};
const limitTreeCalls = makeLimiter(MAX_PARALLEL);

// ---------------------------------------------------------------------------
// Background scanner (scans non-terminated members only)
// ---------------------------------------------------------------------------
function useCrawler(ensureKids, sessionRef) {
  const [state, setState] = useState({ running: false, count: 0, level: 0, truncated: false, failed: 0, version: 0 });
  const membersRef = useRef([]);
  const indexRef = useRef(new Map());
  const tokenRef = useRef(0);
  const timerRef = useRef(null);
  const verRef = useRef(0);
  const ensureRef = useRef(ensureKids);
  useEffect(() => { ensureRef.current = ensureKids; }, [ensureKids]);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    setState((s) => (s.running ? { ...s, running: false } : s));
  }, []);

  const reset = useCallback(() => {
    stop();
    membersRef.current = [];
    indexRef.current = new Map();
    verRef.current += 1;
  }, [stop]);

  const start = useCallback((head, markLegs) => {
    tokenRef.current += 1;
    const token = tokenRef.current;
    const sid = sessionRef.current;
    clearTimeout(timerRef.current);
    timerRef.current = null;

    const members = [];
    const index = new Map();
    membersRef.current = members;
    indexRef.current = index;

    const queue = isTerminatedNode(head) ? [] : [{ node: head, depth: 0, leg: -1 }];
    let active = 0;
    let failed = 0;
    let maxLevel = 0;
    let truncated = false;
    let done = false;

    const alive = () => token === tokenRef.current && sid === sessionRef.current;
    const publish = (running) => {
      verRef.current += 1;
      setState({ running, count: members.length, level: maxLevel, truncated, failed, version: verRef.current });
    };
    const schedule = () => {
      if (timerRef.current) return;
      timerRef.current = setTimeout(() => { timerRef.current = null; if (alive() && !done) publish(true); }, PUBLISH_MS);
    };
    const expandable = (n) => !isTerminatedNode(n) && (
      n.has_children || Number(n.children_count) > 0
      || (n.has_children === undefined && n.children_count === undefined)
    );

    const run = async (item) => {
      const pid = nid(item.node);
      const kids = await ensureRef.current(pid, 'lo', alive);
      if (!alive()) return;
      if (!kids) { failed += 1; return; }
      for (let i = 0; i < kids.length; i += 1) {
        if (members.length >= MAX_CRAWL) { truncated = true; break; }
        const k = kids[i];
        if (isTerminatedNode(k)) continue;
        const id = nid(k);
        if (!id || index.has(id)) continue;
        const st = getStatus(k);
        const depth = item.depth + 1;
        const leg = item.depth === 0 && markLegs ? i : item.leg;
        const entry = { id, node: k, parentId: pid, depth, leg, pv: getPv(k), key: st.key, nameLc: String(k.name || '').toLowerCase() };
        members.push(entry);
        index.set(id, entry);
        if (depth > maxLevel) maxLevel = depth;
        if (expandable(k)) queue.push({ node: k, depth, leg });
      }
    };

    const pump = () => {
      if (!alive() || done) return;
      while (active < CRAWL_WORKERS && queue.length && !truncated) {
        const item = queue.shift();
        active += 1;
        run(item)
          .catch(() => { failed += 1; })
          .finally(() => { active -= 1; schedule(); pump(); });
      }
      if (!active && (!queue.length || truncated)) {
        done = true;
        clearTimeout(timerRef.current);
        timerRef.current = null;
        publish(false);
      }
    };

    publish(true);
    pump();
  }, [sessionRef]);

  useEffect(() => () => { tokenRef.current += 1; clearTimeout(timerRef.current); }, []);

  return { state, membersRef, indexRef, start, stop, reset };
}

// ---------------------------------------------------------------------------
// Small shared pieces
// ---------------------------------------------------------------------------
const Avatar = memo(function Avatar({ name, id, photoUrl, color, size = 56, fontSize = 16 }) {
  const [failed, setFailed] = useState(false);
  const src = useMemo(() => cleanUrl(photoUrl), [photoUrl]);
  useEffect(() => setFailed(false), [src]);
  return (
    <div className="tdt-av" style={{ width: size, height: size, border: `${size < 44 ? 2 : 3}px solid ${color}`, color, fontSize }}>
      {src && !failed
        ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <span>{getInitials(name || id)}</span>}
    </div>
  );
});

const Legend = memo(function Legend({ hideTerminated = false }) {
  return (
    <div className="tdt-legend" aria-label="Colour guide">
      <span><i style={{ background: COLORS.green }} />Purchased</span>
      <span><i style={{ background: COLORS.slate }} />0 PV</span>
      {!hideTerminated && <span><i style={{ background: COLORS.red }} />Terminated</span>}
    </div>
  );
});

const Mix = memo(function Mix({ kids, hideTerminated = false }) {
  const c = { g: 0, n: 0, r: 0 };
  for (let i = 0; i < kids.length; i += 1) c[getStatus(kids[i]).key] += 1;
  return (
    <div className="tdt-mix" aria-label="Direct members by status">
      <span className="g" title="Purchased"><i />{formatNumber(c.g)}</span>
      <span className="n" title="0 PV"><i />{formatNumber(c.n)}</span>
      {!hideTerminated && <span className="r" title="Terminated"><i />{formatNumber(c.r)}</span>}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Tree pieces
// ---------------------------------------------------------------------------
const Branch = ({ index, count }) => (
  <>
    {count > 1 && <div className={`tdt-hl${index === 0 ? ' f' : ''}${index === count - 1 ? ' l' : ''}`} />}
    <div className="tdt-st" />
  </>
);

function buildPlan(focus, getKids, availW, slot, visible, crawl, hideTerminated) {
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
      const rawKids = getKids(id);
      if (rawKids === undefined) {
        if (d === 1 || n.has_children || Number(n.children_count) > 0 || (crawl && d <= 2)) { need.push(id); unknown = true; }
      } else {
        const kids = hideTerminated ? rawKids.filter((k) => !isTerminatedNode(k)) : rawKids;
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

const Subtree = memo(function Subtree({ node, chain, index, count, level, plan, getKids, onPick, hideTerminated }) {
  const id = nid(node);
  const st = getStatus(node);
  const showKids = level + 1 <= plan.maxLevel;
  const rawKids = showKids ? getKids(id) : undefined;
  const kids = rawKids && hideTerminated ? rawKids.filter((k) => !isTerminatedNode(k)) : rawKids;
  const shown = kids ? kids.slice(0, CAP) : [];
  const extra = kids ? kids.length - shown.length : 0;
  const kc = kids ? kids.length : getDirectCount(node);
  const slots = shown.length + (extra > 0 ? 1 : 0);

  return (
    <div className="tdt-col">
      <Branch index={index} count={count} />
      <div
        className={`tdt-node${st.cls === 'r' ? ' t' : ''}`}
        style={{ '--fc': st.color, '--fs': st.soft, backgroundColor: st.bg, borderColor: st.color }}
        role="button"
        tabIndex={0}
        aria-label={`${node.name || id}, ${st.tag}, ${kc} direct referrals. Open team`}
        onClick={() => onPick(chain)}
        onKeyDown={(e) => { if (e.key === 'Enter') onPick(chain); }}
      >
        <Avatar name={node.name} id={id} photoUrl={photoOf(node)} color={st.color} size={36} fontSize={11} />
        <div className="nm">{node.name || `#${id}`}</div>
        <div className="id">{id}</div>
        <span className={`tdt-tag ${st.cls}`}>{st.tag}</span>
        <span className="tdt-kidhint">Direct: {formatNumber(kc)}</span>
      </div>
      {slots > 0 && (
        <>
          <div className="tdt-vline" style={{ '--h': '12px' }} />
          <div className="tdt-row">
            {shown.map((k, i) => (
              <Subtree key={nid(k)} node={k} chain={chain.concat(k)} index={i} count={slots}
                level={level + 1} plan={plan} getKids={getKids} onPick={onPick} hideTerminated={hideTerminated} />
            ))}
            {extra > 0 && (
              <div className="tdt-col">
                <Branch index={shown.length} count={slots} />
                <button type="button" className="tdt-more" onClick={() => onPick(chain)} aria-label={`${extra} more`}>+{extra}</button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
});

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
    <div className="tdt-rail" aria-label="Tree depth"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); draggingRef.current = true; pick(e.clientY); }}
      onPointerMove={(e) => { if (draggingRef.current) pick(e.clientY); }}
      onPointerUp={stop} onPointerCancel={stop}>
      <div className="tdt-rtrack" ref={trackRef}>
        <div className="tdt-rfill" style={{ height: `${ratio * 100}%` }} />
        {n <= 30 && trail.map((t, i) => (
          <div key={nid(t) + i} className={`tdt-tick${i <= idx ? ' on' : ''}`} style={{ top: `${n > 1 ? (i / (n - 1)) * 100 : 0}%` }} />
        ))}
        <div className={`tdt-thumb${drag === null ? ' s' : ''}`} style={{ top: `${ratio * 100}%` }} />
        {drag !== null && (
          <div className="tdt-bubble" style={{ top: `${ratio * 100}%` }}>
            L{idx} · {trail[idx]?.name || nid(trail[idx])}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Legs view
// ---------------------------------------------------------------------------
const STATUS_CHIPS = [
  { key: 'g', label: 'Purchased', color: COLORS.green },
  { key: 'n', label: '0 PV', color: COLORS.slate }
];

const LegsGallery = memo(function LegsGallery({ kids, onOpen, onExplore }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('order');
  const [stat, setStat] = useState({ g: true, n: true });
  const [limit, setLimit] = useState(LEG_PAGE);
  const dq = useDebounced(q, 150);
  const names = useMemo(() => legNamesFor(kids), [kids]);

  const { items, counts } = useMemo(() => {
    const ql = dq.trim().toLowerCase();
    const c = { g: 0, n: 0 };
    const list = [];
    kids.forEach((k, index) => {
      if (isTerminatedNode(k)) return;
      const st = getStatus(k);
      if (c[st.key] !== undefined) c[st.key] += 1;
      if (!stat[st.key]) return;
      if (ql && !(String(k.name || '').toLowerCase().includes(ql) || nid(k).includes(ql))) return;
      list.push({ k, index, st, pv: getPv(k), kc: getDirectCount(k) });
    });
    if (sort === 'pv') list.sort((a, b) => b.pv - a.pv || a.index - b.index);
    else if (sort === 'name') list.sort((a, b) => String(a.k.name || '').localeCompare(String(b.k.name || '')));
    else if (sort === 'team') list.sort((a, b) => b.kc - a.kc || a.index - b.index);
    return { items: list, counts: c };
  }, [kids, dq, sort, stat]);

  useEffect(() => { setLimit(LEG_PAGE); }, [dq, sort, stat]);

  return (
    <section className="tdt-legs" aria-label="Choose a leg">
      <div className="tdt-legs-head">
        <h3>Choose a leg</h3>
        <p>{formatNumber(items.length)} active/inactive legs · tap one to open its team</p>
      </div>

      <div className="tdt-legs-tools">
        <div className="tdt-field">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a leg by name or ID" aria-label="Find a leg" />
        </div>
        <select className="tdt-select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort legs">
          <option value="order">Leg order (A, B, C)</option>
          <option value="pv">Highest Self PV</option>
          <option value="team">Most direct referrals</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      <div className="tdt-chips">
        {STATUS_CHIPS.map((c) => (
          <button key={c.key} type="button" className={`tdt-fchip${stat[c.key] ? ' on' : ''}`} aria-pressed={stat[c.key]}
            onClick={() => setStat((s) => ({ ...s, [c.key]: !s[c.key] }))}>
            <i style={{ background: c.color }} />{c.label}<b>{formatNumber(counts[c.key])}</b>
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="tdt-empty">No leg matches these filters.</div>
      ) : (
        <div className="tdt-legs-grid">
          {items.slice(0, limit).map(({ k, index, st, kc }) => {
            const id = nid(k);
            return (
              <div
                key={id}
                className="tdt-leg"
                style={{ '--fc': st.color, '--fs': st.soft, backgroundColor: st.bg, borderColor: st.color }}
              >
                <button type="button" className="tdt-leg-main" onClick={() => onOpen(k)} aria-label={`Open leg ${names[index]}, ${k.name || id}`}>
                  <span className="tdt-leg-badge">{names[index]}</span>
                  <Avatar name={k.name} id={id} photoUrl={photoOf(k)} color={st.color} size={50} fontSize={15} />
                  <span className="tdt-leg-name">{k.name || `#${id}`}</span>
                  <span className="tdt-leg-id">ID {id}</span>
                  <span className={`tdt-tag ${st.cls}`}>{st.tag}</span>
                  <span className="tdt-leg-meta">
                    Direct: {formatNumber(kc)}
                  </span>
                </button>
                <button type="button" className="tdt-leg-find" onClick={() => onExplore(index)} aria-label={`Find members in leg ${names[index]}`} title="Find members in this leg">
                  <SlidersHorizontal size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {items.length > limit && (
        <button type="button" className="tdt-btn" style={{ margin: '16px auto 0' }} onClick={() => setLimit((v) => v + LEG_PAGE)}>
          Show more ({formatNumber(items.length - limit)} left)
        </button>
      )}
    </section>
  );
});

// ---------------------------------------------------------------------------
// Find members: background scan + virtual list (non-terminated only)
// ---------------------------------------------------------------------------
const PV_PRESETS = [
  { label: 'Any', op: 'eq', pv: '' },
  { label: 'Purchased', op: 'ge', pv: '1' },
  { label: '≥ 500', op: 'ge', pv: '500' },
  { label: '≥ 1,000', op: 'ge', pv: '1000' },
  { label: '≥ 1,500', op: 'ge', pv: '1500' },
  { label: '≥ 3,000', op: 'ge', pv: '3000' },
  { label: '≥ 5,000', op: 'ge', pv: '5000' }
];

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const MemberRow = memo(function MemberRow({ entry, top, parentName, legText, onProfile, onLocate }) {
  const st = getStatus(entry.node);
  return (
    <div className="tdt-xrow" style={{ top, '--fc': st.color, '--fs': st.soft }}
      role="button" tabIndex={0} onClick={() => onProfile(entry.node)}
      onKeyDown={(e) => { if (e.key === 'Enter') onProfile(entry.node); }}>
      <Avatar name={entry.node.name} id={entry.id} photoUrl={photoOf(entry.node)} color={st.color} size={42} fontSize={13} />
      <div className="tdt-xmain">
        <div className="tdt-xname">{entry.node.name || `#${entry.id}`}</div>
        <div className="tdt-xsub">
          ID {entry.id} · L{entry.depth}
          {legText ? ` · Leg ${legText}` : ''}
          {parentName ? ` · via ${parentName}` : ''}
        </div>
      </div>
      <span className={`tdt-xpv ${st.cls}`}>{`Self ${formatNumber(entry.pv)} PV`}</span>
      <button type="button" className="tdt-xloc" aria-label="Show in tree" title="Show in tree"
        onClick={(e) => { e.stopPropagation(); onLocate(entry); }}>
        <Crosshair size={16} />
      </button>
    </div>
  );
});

function buildView(all, { dq, dpv, op, stat, sort }) {
  const ql = dq.trim().toLowerCase();
  const pvn = dpv === '' ? null : Number(dpv);
  const counts = { g: 0, n: 0 };
  const list = [];
  let sum = 0;
  for (let i = 0; i < all.length; i += 1) {
    const e = all[i];
    if (e.key === 'r') continue;
    if (counts[e.key] !== undefined) counts[e.key] += 1;
    if (!stat[e.key]) continue;
    if (ql && !(e.nameLc.includes(ql) || e.id.includes(ql))) continue;
    if (pvn !== null && !Number.isNaN(pvn)) {
      if (op === 'eq' && e.pv !== pvn) continue;
      if (op === 'ge' && e.pv < pvn) continue;
      if (op === 'le' && e.pv > pvn) continue;
    }
    list.push(e);
    sum += e.pv;
  }
  if (sort === 'pv_desc') list.sort((x, y) => y.pv - x.pv || x.depth - y.depth);
  else if (sort === 'pv_asc') list.sort((x, y) => x.pv - y.pv || x.depth - y.depth);
  else if (sort === 'name') list.sort((x, y) => x.nameLc.localeCompare(y.nameLc));
  else list.sort((x, y) => x.depth - y.depth || y.pv - x.pv);
  return { list, counts, sum, total: counts.g + counts.n };
}

function LegExplorer({ focus, legs, initial, crawler, monthLabel, onClose, onLocate, onProfile }) {
  const { state, membersRef, indexRef, start, stop } = crawler;
  const legNames = useMemo(() => legNamesFor(legs), [legs]);
  const focusRef = useRef(focus);
  const legsRef = useRef(legs);
  focusRef.current = focus;
  legsRef.current = legs;

  const [scope, setScope] = useState(initial.scope ?? 'all');
  const [q, setQ] = useState('');
  const [op, setOp] = useState(initial.op || 'eq');
  const [pv, setPv] = useState(initial.pv || '');
  const [stat, setStat] = useState({ g: true, n: true });
  const [sort, setSort] = useState('pv_desc');
  const [collapsed, setCollapsed] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(() => Math.max(320, window.innerHeight - 320));

  const listRef = useRef(null);
  const rafRef = useRef(0);
  const dq = useDebounced(q, 150);
  const dpv = useDebounced(pv, 150);

  useEffect(() => {
    const head = scope === 'all' ? focusRef.current : legsRef.current[scope];
    if (head && !isTerminatedNode(head)) start(head, scope === 'all');
    return stop;
  }, [scope, start, stop]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setViewH(entry.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  const onScroll = useCallback((e) => {
    const el = e.currentTarget;
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => setScrollTop(el.scrollTop));
  }, []);

  const view = useMemo(
    () => buildView(membersRef.current, { dq, dpv, op, stat, sort }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [membersRef, state.version, dq, dpv, op, stat, sort]
  );

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [dq, dpv, op, stat, sort, scope]);

  const total = view.list.length;
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const last = Math.min(total, Math.ceil((scrollTop + viewH) / ROW_H) + 6);
  const rows = view.list.slice(first, last);

  const focusName = focus.name || `#${nid(focus)}`;
  const scopeText = `${scope === 'all' ? `${focusName}'s whole team` : `Leg ${legNames[scope]} · ${legs[scope]?.name || nid(legs[scope] || {})}`}${monthLabel ? ` · ${monthLabel}` : ''}`;
  const filterText = [
    dpv !== '' ? `${OP_TEXT[op]} ${formatNumber(dpv)} PV` : 'Any PV',
    dq.trim() ? `“${dq.trim()}”` : null
  ].filter(Boolean).join(' · ');

  const parentNameOf = (e) => {
    const p = indexRef.current.get(e.parentId);
    if (p) return p.node.name || `#${p.id}`;
    return scope === 'all' ? '' : (legs[scope]?.name || '');
  };

  const locate = useCallback((entry) => {
    onLocate(entry, scope === 'all' ? [] : [legs[scope]].filter(Boolean));
  }, [onLocate, scope, legs]);

  const clearFilters = () => { setQ(''); setPv(''); setOp('eq'); setStat({ g: true, n: true }); };

  const exportCsv = () => {
    const lines = [['Name', 'ID', 'Level', 'Leg', 'Self PV', 'Status'].map(csvCell).join(',')];
    view.list.forEach((e) => {
      const status = e.key === 'g' ? 'Purchased' : '0 PV';
      lines.push([e.node.name, e.id, e.depth, e.leg >= 0 ? (legNames[e.leg] || legLabel(e.leg)) : '', e.pv, status].map(csvCell).join(','));
    });
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `team-members-${nid(focus)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="tdt-xov" onClick={onClose}>
      <section className="tdt-xp" role="dialog" aria-label="Find members" onClick={(e) => e.stopPropagation()}>
        <header className="tdt-xhead">
          <div className="tdt-xtitle">
            <h3>Find members</h3>
            <p>{scopeText}</p>
          </div>
          <button type="button" className="tdt-btn" onClick={exportCsv} disabled={total === 0} aria-label="Export list as CSV">
            <Download size={15} /><span className="t">Export</span>
          </button>
          <button type="button" className="tdt-btn ic" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        <div className={`tdt-xprog${state.running ? ' run' : ''}`}>
          <span className="tdt-xbar" aria-hidden="true" />
          <span className="tdt-xmsg" role="status">
            {state.running
              ? `Scanning level ${state.level || 1} · ${formatNumber(state.count)} active/inactive members found`
              : `${formatNumber(state.count)} active/inactive members scanned · ${state.level} levels deep`}
            {state.truncated && ` · stopped at ${formatNumber(MAX_CRAWL)}`}
            {!state.running && state.failed > 0 && ` · ${state.failed} branches did not load`}
          </span>
          {state.running
            ? <button type="button" className="tdt-link" onClick={stop}>Stop</button>
            : <button type="button" className="tdt-link" onClick={() => start(scope === 'all' ? focus : legs[scope], scope === 'all')}>Scan again</button>}
        </div>

        {!collapsed && (
          <div className="tdt-xfilters">
            <div className="tdt-xrow2">
              <div className="tdt-field">
                <Search size={15} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID" aria-label="Filter by name or ID" />
              </div>
              <select className="tdt-select" value={String(scope)} onChange={(e) => setScope(e.target.value === 'all' ? 'all' : Number(e.target.value))} aria-label="Search in">
                <option value="all">Whole team</option>
                {legs.map((l, i) => (
                  <option key={nid(l)} value={i}>{`Leg ${legNames[i]} · ${l.name || nid(l)}`}</option>
                ))}
              </select>
            </div>

            <div className="tdt-xrow2">
              <div className="tdt-seg" role="radiogroup" aria-label="PV match">
                {[['eq', 'Exactly'], ['ge', 'At least'], ['le', 'At most']].map(([v, label]) => (
                  <button key={v} type="button" role="radio" aria-checked={op === v} className={op === v ? 'on' : ''} onClick={() => setOp(v)}>{label}</button>
                ))}
              </div>
              <div className="tdt-field tdt-pvfield">
                <input inputMode="numeric" value={pv} placeholder="Self PV e.g. 1500" aria-label="PV value"
                  onChange={(e) => setPv(e.target.value.replace(/\D/g, '').slice(0, 9))} />
                <em>PV</em>
              </div>
            </div>

            <div className="tdt-chips scroll">
              {PV_PRESETS.map((p) => (
                <button key={p.label} type="button" className={`tdt-fchip${pv === p.pv && (p.pv === '' || op === p.op) ? ' on' : ''}`}
                  onClick={() => { setOp(p.op); setPv(p.pv); }}>{p.label}</button>
              ))}
            </div>

            <div className="tdt-xrow2">
              <div className="tdt-chips">
                {STATUS_CHIPS.map((c) => (
                  <button key={c.key} type="button" className={`tdt-fchip${stat[c.key] ? ' on' : ''}`} aria-pressed={stat[c.key]}
                    onClick={() => setStat((s) => ({ ...s, [c.key]: !s[c.key] }))}>
                    <i style={{ background: c.color }} />{c.label}<b>{formatNumber(view.counts[c.key])}</b>
                  </button>
                ))}
              </div>
              <select className="tdt-select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort members">
                <option value="pv_desc">Highest Self PV first</option>
                <option value="pv_asc">Lowest Self PV first</option>
                <option value="level">Nearest first</option>
                <option value="name">Name A–Z</option>
              </select>
            </div>
          </div>
        )}

        <div className="tdt-xsum">
          <div className="tdt-xsum-text">
            <strong>{formatNumber(total)}</strong> of {formatNumber(view.total)} members
            <span> · {formatNumber(view.sum)} Self PV total</span>
            {collapsed && <em>{filterText}</em>}
          </div>
          <button type="button" className="tdt-link" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? 'Show filters' : 'Hide filters'}
          </button>
        </div>

        <div className="tdt-xlist" ref={listRef} onScroll={onScroll}>
          {total > 0 && (
            <div className="tdt-xspacer" style={{ height: total * ROW_H }}>
              {rows.map((e, i) => (
                <MemberRow key={e.id} entry={e} top={(first + i) * ROW_H} parentName={parentNameOf(e)}
                  legText={scope === 'all' && e.leg >= 0 ? (legNames[e.leg] || legLabel(e.leg)) : ''} onProfile={onProfile} onLocate={locate} />
              ))}
            </div>
          )}
          {total === 0 && (
            <div className="tdt-empty">
              {state.running
                ? 'Scanning the team… matching members appear here as they are found.'
                : view.total === 0 ? 'No active/inactive members found under this selection.' : 'No members match these filters.'}
              {!state.running && view.total > 0 && (
                <button type="button" className="tdt-btn" style={{ margin: '12px auto 0' }} onClick={clearFilters}>Clear filters</button>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Member profile
// ---------------------------------------------------------------------------
function MemberSheet({ member, monthLabel, onClose }) {
  const terminated = isTerminatedNode(member);
  const phone = terminated ? '' : toWhatsappNumber(member.mobile || member.mobile_no);
  const ring = terminated ? COLORS.red : Number(member.self_pv) > 0 ? COLORS.green : COLORS.slate;
  const items = [
    { k: 'Self PV', v: `${formatNumber(terminated ? 0 : member.self_pv)} PV` },
    { k: 'Direct Referrals', v: formatNumber(getDirectCount(member)) },
    { k: 'Current Pin', v: terminated ? '—' : (member.curr_pin || '—') },
    { k: 'Highest Pin', v: terminated ? '—' : (member.max_pin || '—') },
    { k: 'KYC Status', v: terminated ? 'Terminated' : formatKyc(member.kyc_status) },
    { k: 'Join date', v: terminated ? '—' : formatJoinDate(member.join_date) },
    { k: 'Purchase amount', v: `₹ ${formatNumber(terminated ? 0 : member.repurchase_amt)}` },
    { k: 'District / State', v: terminated ? '—' : ([member.district, member.state].filter(Boolean).join(', ') || '—') }
  ];
  return (
    <div className="tdt-ov" onClick={onClose}>
      <div className="tdt-dr" role="dialog" aria-label="Member profile" onClick={(e) => e.stopPropagation()}>
        <div className="tdt-dr-top">
          <div className="tdt-dr-title">Member profile{monthLabel ? ` · ${monthLabel}` : ''}</div>
          <button type="button" className="tdt-btn ic" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="tdt-dr-who">
          <Avatar name={member.name} id={member.buyer_id} photoUrl={photoOf(member)} color={ring} size={80} fontSize={26} />
          <div className="tdt-dr-name">{member.name}</div>
          <div className="tdt-dr-id">Buyer ID {member.buyer_id}</div>
          <span className={`tdt-chip ${terminated ? 'r' : 'g'}`}>{terminated ? 'Terminated' : `KYC ${formatKyc(member.kyc_status)}`}</span>
        </div>
        <div className="tdt-grid2">
          {items.map((it) => <div key={it.k} className="tdt-kv"><div className="k">{it.k}</div><div className="v">{it.v}</div></div>)}
        </div>
        {phone ? (
          <div className="tdt-dr-actions">
            <a className="tdt-btn big" href={`tel:+${phone}`}><Phone size={16} />Call</a>
            <a className="tdt-btn big wa" target="_blank" rel="noopener noreferrer"
              href={`https://wa.me/${phone}?text=${encodeURIComponent(`Namaste ${member.name} ji! Connecting regarding your business updates.`)}`}>
              <MessageCircle size={16} />WhatsApp
            </a>
          </div>
        ) : <div className="tdt-dr-note">{terminated ? 'Terminated member — contact details hidden.' : 'Mobile number not available for this member.'}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function TreestructureUI({
  buyerId,
  rootInfo,
  startNode = null,
  scopedRoot = null,
  onResetScope = null,
  monthKey: controlledMonthKey = '',
  onMonthChange = null,
  crawlRunning = false,
  refreshToken = 0,
  onClose,
  onUnauthorized
}) {
  const currentMonthKey = useMemo(() => getCurrentMonthKey(), []);
  const [internalMonthKey, setInternalMonthKey] = useState(() => controlledMonthKey || currentMonthKey);
  const activeMonthKey = controlledMonthKey || internalMonthKey;
  const isViewingPastMonth = activeMonthKey !== currentMonthKey;
  const selectedYear = activeMonthKey.slice(0, 4);
  const selectedMonth = activeMonthKey.slice(4, 6);
  const monthLabel = formatMonthKeyLabel(activeMonthKey);

  const years = useMemo(() => {
    const y = new Date().getFullYear();
    return Array.from({ length: 5 }, (_, i) => String(y - i));
  }, []);

  const updateMonthKey = useCallback((nextYear, nextMonth) => {
    const next = `${nextYear}${nextMonth}`;
    if (typeof onMonthChange === 'function') onMonthChange(next);
    else setInternalMonthKey(next);
  }, [onMonthChange]);

  const [nav, setNav] = useState(() => (!scopedRoot && startNode ? { path: [startNode], idx: 1 } : { path: [], idx: 0 }));
  const [rootOverride, setRootOverride] = useState(null);
  const [, setVer] = useState(0);
  const [visible, setVisible] = useState(TREE_PAGE);
  const [winW, setWinW] = useState(() => window.innerWidth);
  const [search, setSearch] = useState('');
  const [searchFocus, setSearchFocus] = useState(false);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [member, setMember] = useState(null);
  const [notice, setNotice] = useState('');
  const [viewPref, setViewPref] = useState({ fid: '', mode: 'auto' });
  const [hideTerminated, setHideTerminated] = useState(false);
  const [explorer, setExplorer] = useState(null);
  const [hintOn, setHintOn] = useState(() => store.get(HINT_KEY) !== '1');

  const kidsRef = useRef(new LruMap(CACHE_MAX));
  const scanRef = useRef(new LruMap(SCAN_CACHE_MAX));
  const inflightRef = useRef(new Map());
  const failedRef = useRef(new Set());
  const sessionRef = useRef(0);
  const buyerRef = useRef(buyerId);
  const monthKeyRef = useRef(activeMonthKey);
  const isPastRef = useRef(isViewingPastMonth);
  const bumpRef = useRef(null);
  const stageRef = useRef(null);
  const crumbsRef = useRef(null);
  const dirRef = useRef('');
  const firstRefresh = useRef(true);
  const firstMonthEffect = useRef(true);
  const unauthRef = useRef(false);
  const profileBusyRef = useRef(false);

  useEffect(() => { buyerRef.current = buyerId; }, [buyerId]);
  useEffect(() => { monthKeyRef.current = activeMonthKey; isPastRef.current = isViewingPastMonth; }, [activeMonthKey, isViewingPastMonth]);

  const startId = startNode ? nid(startNode) : '';
  const scopedId = scopedRoot ? nid(scopedRoot) : '';
  const startMounted = useRef(true);
  useEffect(() => {
    if (startMounted.current) { startMounted.current = false; return; }
    if (scopedRoot) setNav({ path: [], idx: 0 });
    else if (startNode) setNav({ path: [startNode], idx: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startId, scopedId]);

  const scheduleRender = useCallback(() => {
    if (bumpRef.current) return;
    bumpRef.current = setTimeout(() => { bumpRef.current = null; setVer((v) => v + 1); }, 60);
  }, []);
  useEffect(() => () => clearTimeout(bumpRef.current), []);

  const getKids = useCallback((id) => kidsRef.current.get(String(id)), []);
  const isLoading = useCallback((id) => inflightRef.current.has(String(id)), []);
  const isFailed = useCallback((id) => failedRef.current.has(String(id)), []);

  const reportUnauthorized = useCallback(() => {
    if (unauthRef.current) return;
    unauthRef.current = true;
    if (onUnauthorized) onUnauthorized();
  }, [onUnauthorized]);

  const fetchKids = useCallback(async (pid, live) => {
    const reqMonth = monthKeyRef.current;
    const reqPast = isPastRef.current;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await fetchTreeChildrenByMonth(buyerRef.current, pid, reqMonth, reqPast);
      } catch (e) {
        const s = e?.status;
        const fatal = s === 401 || (s >= 400 && s < 500 && s !== 429);
        if (fatal || attempt >= 1 || !live()) throw e;
        await sleep(500 + Math.random() * 800);
        if (!live()) throw e;
      }
    }
  }, []);

  const ensureKids = useCallback((parentId, prio = 'hi', extraLive) => {
    const pid = String(parentId);
    if (!pid || !buyerRef.current) return Promise.resolve(null);
    const hit = kidsRef.current.get(pid);
    if (hit) return Promise.resolve(hit);
    const scanHit = scanRef.current.get(pid);
    if (scanHit) {
      if (prio === 'hi') { kidsRef.current.set(pid, scanHit); scheduleRender(); }
      return Promise.resolve(scanHit);
    }
    if (inflightRef.current.has(pid)) {
      const existing = inflightRef.current.get(pid);
      if (prio === 'hi') existing.then(scheduleRender);
      return existing;
    }
    const sid = sessionRef.current;
    const reqMonth = monthKeyRef.current;
    const live = () => sid === sessionRef.current && reqMonth === monthKeyRef.current && (!extraLive || extraLive());
    failedRef.current.delete(pid);
    const p = limitTreeCalls(() => fetchKids(pid, live), prio, live)
      .then((json) => {
        if (json === SKIPPED || sid !== sessionRef.current || reqMonth !== monthKeyRef.current) return null;
        if (json?.success && Array.isArray(json.data)) {
          (prio === 'hi' ? kidsRef.current : scanRef.current).set(pid, json.data);
          return json.data;
        }
        failedRef.current.add(pid);
        return null;
      })
      .catch((e) => {
        if (sid === sessionRef.current) {
          failedRef.current.add(pid);
          if (e?.status === 401) reportUnauthorized();
        }
        return null;
      })
      .finally(() => {
        inflightRef.current.delete(pid);
        if (sid === sessionRef.current && prio === 'hi') scheduleRender();
      });
    inflightRef.current.set(pid, p);
    if (prio === 'hi') scheduleRender();
    return p;
  }, [scheduleRender, fetchKids, reportUnauthorized]);

  const retry = useCallback((id) => { failedRef.current.delete(String(id)); ensureKids(id); }, [ensureKids]);

  const crawler = useCrawler(ensureKids, sessionRef);
  const { reset: resetCrawler } = crawler;

  const clearAllCaches = useCallback(() => {
    sessionRef.current += 1;
    unauthRef.current = false;
    kidsRef.current = new LruMap(CACHE_MAX);
    scanRef.current = new LruMap(SCAN_CACHE_MAX);
    inflightRef.current = new Map();
    failedRef.current = new Set();
    resetCrawler();
    setExplorer(null);
    scheduleRender();
  }, [scheduleRender, resetCrawler]);

  useEffect(() => {
    if (firstRefresh.current) { firstRefresh.current = false; return; }
    clearAllCaches();
  }, [refreshToken, clearAllCaches]);

  useEffect(() => {
    if (firstMonthEffect.current) { firstMonthEffect.current = false; return; }
    clearAllCaches();
    setNav({ path: [], idx: 0 });
    const targetRootId = scopedRoot ? nid(scopedRoot) : String(buyerId || '');
    if (!targetRootId || !buyerId) return;
    const sid = sessionRef.current;
    fetchMemberProfileByMonth(buyerId, targetRootId, activeMonthKey, isViewingPastMonth)
      .then((json) => {
        if (sid === sessionRef.current && json?.success && json.data) {
          setRootOverride(json.data);
        }
      })
      .catch(() => {});
  }, [activeMonthKey, isViewingPastMonth, buyerId, scopedRoot, clearAllCaches]);

  useEffect(() => {
    setRootOverride(null);
  }, [scopedId, buyerId]);

  useEffect(() => () => {
    sessionRef.current += 1;
    clearTimeout(bumpRef.current);
  }, []);

  const baseRoot = useMemo(() => {
    if (scopedRoot) {
      return {
        buyer_id: nid(scopedRoot),
        name: scopedRoot.name || `Associate #${nid(scopedRoot)}`,
        photo_url: photoOf(scopedRoot),
        max_pin: scopedRoot.max_pin || scopedRoot.highest_pin,
        curr_pin: scopedRoot.curr_pin,
        self_pv: getPv(scopedRoot),
        children_count: getDirectCount(scopedRoot),
        status: Number(scopedRoot.status ?? 1)
      };
    }
    return {
      buyer_id: buyerId,
      name: rootInfo?.name || `Leader #${buyerId}`,
      photo_url: rootInfo?.photo_url || null,
      max_pin: rootInfo?.max_pin,
      curr_pin: rootInfo?.curr_pin,
      self_pv: rootInfo?.self_pv || 0,
      children_count: rootInfo?.children_count || 0,
      status: 1
    };
  }, [scopedRoot, buyerId, rootInfo?.name, rootInfo?.photo_url, rootInfo?.max_pin, rootInfo?.curr_pin, rootInfo?.self_pv, rootInfo?.children_count]);

  const rootNode = useMemo(() => (
    rootOverride && String(nid(rootOverride)) === String(nid(baseRoot))
      ? { ...baseRoot, ...rootOverride }
      : baseRoot
  ), [baseRoot, rootOverride]);

  const trail = useMemo(() => [rootNode, ...nav.path], [rootNode, nav.path]);
  const idx = Math.min(nav.idx, trail.length - 1);
  const focus = trail[idx];
  const fid = nid(focus);
  const rawKids = getKids(fid);
  const kids = useMemo(() => {
    if (!rawKids) return undefined;
    return hideTerminated ? rawKids.filter((k) => !isTerminatedNode(k)) : rawKids;
  }, [rawKids, hideTerminated]);

  const onPick = useCallback((chain) => {
    setNav((n) => ({ path: n.path.slice(0, n.idx).concat(chain), idx: n.idx + chain.length }));
  }, []);
  const setIdx = useCallback((i) => setNav((n) => (n.idx === i ? n : { ...n, idx: i })), []);
  const openLeg = useCallback((k) => onPick([k]), [onPick]);

  const lastRef = useRef({ fid, idx });
  if (lastRef.current.fid !== fid) {
    dirRef.current = idx > lastRef.current.idx ? 'grow' : 'shrink';
    lastRef.current = { fid, idx };
  }

  useEffect(() => {
    let raf = 0;
    const f = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setWinW(window.innerWidth)); };
    window.addEventListener('resize', f);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', f); };
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    setVisible(TREE_PAGE);
    if (stageRef.current) stageRef.current.scrollTo(0, 0);
  }, [fid, activeMonthKey, hideTerminated]);

  const slot = winW < 761 ? 92 : 118;
  const upW = winW < 761 ? 164 : 204;
  const availW = winW - 68;

  const kidsTotal = kids ? kids.length : getDirectCount(focus);
  const pref = viewPref.fid === fid ? viewPref.mode : 'auto';
  const mode = pref === 'auto' ? (kidsTotal * slot <= availW ? 'tree' : 'legs') : pref;
  const canToggle = kidsTotal > 1;

  const plan = mode === 'legs'
    ? { maxLevel: 0, widest: 1, need: rawKids === undefined ? [fid] : [] }
    : buildPlan(focus, getKids, availW, slot, visible, crawlRunning, hideTerminated);
  const needKey = plan.need.join(',');

  useEffect(() => {
    if (needKey) needKey.split(',').forEach((id) => ensureKids(id));
  }, [needKey, ensureKids, activeMonthKey]);

  useEffect(() => {
    const active = crumbsRef.current?.querySelector('[data-active="1"]');
    if (active?.scrollIntoView) active.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [idx, trail.length]);

  const pvIntent = useMemo(() => parsePvQuery(search), [search]);
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2 || !buyerId || (pvIntent && pvIntent.only)) { setResults([]); setSearching(false); return undefined; }
    const sid = sessionRef.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const json = await searchLifelinesByMonth(buyerId, q, activeMonthKey, isViewingPastMonth);
        if (sid !== sessionRef.current) return;
        const list = (Array.isArray(json?.data) ? json.data : json?.data?.results || []).filter((r) => !isTerminatedNode(r));
        setResults(list.slice(0, 20));
      } catch (e) {
        if (sid === sessionRef.current) setResults([]);
        if (e?.status === 401) reportUnauthorized();
      } finally {
        if (sid === sessionRef.current) setSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [search, buyerId, pvIntent, activeMonthKey, isViewingPastMonth, reportUnauthorized]);

  const openProfile = useCallback(async (node) => {
    const memberId = nid(node);
    if (!memberId || !buyerRef.current || profileBusyRef.current) return;
    profileBusyRef.current = true;
    const sid = sessionRef.current;
    try {
      const json = await fetchMemberProfileByMonth(buyerRef.current, memberId, monthKeyRef.current, isPastRef.current);
      if (sid !== sessionRef.current) return;
      if (json?.success) setMember(json.data);
    } catch (e) {
      if (e?.status === 401) reportUnauthorized();
      else setNotice(e?.message || 'Could not open member profile.');
    } finally {
      profileBusyRef.current = false;
    }
  }, [reportUnauthorized]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (member) setMember(null);
      else if (explorer) setExplorer(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [member, explorer, onClose]);

  const openExplorer = useCallback((init) => setExplorer({ id: Date.now(), init }), []);
  const closeExplorer = useCallback(() => { setExplorer(null); resetCrawler(); }, [resetCrawler]);
  const closeMember = useCallback(() => setMember(null), []);
  const dismissHint = useCallback(() => { setHintOn(false); store.set(HINT_KEY, '1'); }, []);

  const locate = useCallback((entry, headPath) => {
    const index = crawler.indexRef.current;
    const chain = [];
    let cur = entry;
    let guard = 0;
    while (cur && guard < 300) { chain.push(cur.node); cur = index.get(cur.parentId); guard += 1; }
    chain.reverse();
    const add = headPath.concat(chain);
    setNav((n) => ({ path: n.path.slice(0, n.idx).concat(add), idx: n.idx + add.length }));
    setExplorer(null);
    resetCrawler();
  }, [crawler.indexRef, resetCrawler]);

  const st = getStatus(focus);
  const shownKids = kids ? kids.slice(0, visible) : EMPTY;
  const ancestors = trail.slice(Math.max(0, idx - 2), idx);
  const hiddenAbove = Math.max(0, idx - 2);
  const pinText = isTerminatedNode(focus) ? '' : (focus.max_pin || focus.pin || focus.curr_pin || '');
  const focusLegs = kids || EMPTY;
  const directCount = kids ? kids.length : getDirectCount(focus);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const raf = requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
    });
    return () => cancelAnimationFrame(raf);
  }, [fid, shownKids.length, mode, winW, activeMonthKey, hideTerminated]);

  return (
    <div className="tdt" style={{ '--slot': `${slot}px`, '--upw': `${upW}px` }}>
      <header className="tdt-top">
        <button type="button" className="tdt-btn ic" onClick={onClose} aria-label="Close tree"><ArrowLeft size={18} /></button>
        <div className="tdt-brand"><BrandLogo tagline={false} /></div>
        <h2 className="tdt-title">{scopedRoot ? (scopedRoot.name || `ID ${scopedId}`) : 'Your Group'}</h2>
        {scopedRoot && typeof onResetScope === 'function' && (
          <button type="button" className="tdt-btn" onClick={onResetScope}>
            <span>Full Group</span>
          </button>
        )}
        <div className="tdt-sbox">
          <Search size={16} />
          <input className="tdt-in" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, ID or PV"
            aria-label="Search members" onFocus={() => setSearchFocus(true)} onBlur={() => setTimeout(() => setSearchFocus(false), 150)} />
          {searchFocus && search.trim().length >= 2 && (
            <div className="tdt-sres" onPointerDown={(e) => e.preventDefault()}>
              {pvIntent && (
                <div className="it pv" role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') { setSearch(''); setResults([]); openExplorer({ scope: 'all', op: pvIntent.op, pv: pvIntent.pv }); } }}
                  onClick={() => { setSearch(''); setResults([]); openExplorer({ scope: 'all', op: pvIntent.op, pv: pvIntent.pv }); }}>
                  <span className="ico"><SlidersHorizontal size={15} /></span>
                  <span>
                    <b>Members with {OP_TEXT[pvIntent.op]} {formatNumber(pvIntent.pv)} Self PV</b>
                    <small>in {focus.name || `#${fid}`}&apos;s team · scan and list</small>
                  </span>
                  <ChevronRight size={16} />
                </div>
              )}
              {searching && <div className="msg">Searching...</div>}
              {!searching && results.length === 0 && !(pvIntent && pvIntent.only) && <div className="msg">No members found.</div>}
              {results.map((r) => (
                <div key={nid(r)} className="it" role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') { setSearch(''); setResults([]); openProfile(r); } }}
                  onClick={() => { setSearch(''); setResults([]); openProfile(r); }}>
                  <span>
                    <b>{r.name || `Associate #${nid(r)}`}</b>
                    <small>ID {nid(r)} · Self {formatNumber(getPv(r))} PV · Direct {formatNumber(getDirectCount(r))}</small>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className={`tdt-btn${hideTerminated ? ' p' : ''}`}
          aria-pressed={hideTerminated}
          title={hideTerminated ? 'Showing active & inactive only. Click for full tree' : 'Hide terminated IDs and show active & inactive tree'}
          onClick={() => setHideTerminated((v) => !v)}
        >
          {hideTerminated ? <Users size={15} /> : <UserX size={15} />}
          <span className="t">{hideTerminated ? 'Full Tree' : 'Hide Terminated'}</span>
        </button>
      </header>

      {notice && (
        <div className="tdt-toast" role="alert">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice('')}><X size={14} /></button>
        </div>
      )}

      <div className="tdt-crumbbar">
        <button type="button" className="tdt-btn" disabled={idx === 0} onClick={() => setIdx(idx - 1)}><ChevronUp size={15} /><span className="t">Back</span></button>
        <button type="button" className="tdt-btn" disabled={idx === 0} onClick={() => setIdx(0)}><ChevronsUp size={15} /><span className="t">Top</span></button>
        {isViewingPastMonth && (
          <span className="tdt-tag" style={{ background: '#FEF3C7', color: '#92400E', flex: 'none' }}>
            History: {monthLabel}
          </span>
        )}
        <div className="tdt-crumbs" ref={crumbsRef}>
          {trail.map((t, i) => (
            <React.Fragment key={nid(t) + i}>
              {i > 0 && <span className="tdt-sep">›</span>}
              <button type="button" data-active={i === idx ? '1' : '0'}
                className={`tdt-crumb${i === idx ? ' on' : ''}${i > idx ? ' fw' : ''}`} onClick={() => setIdx(i)}>
                {i === 0 ? (scopedRoot ? (t.name || nid(t)) : 'You') : (t.name || nid(t))}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className="tdt-tools">
        <Legend hideTerminated={hideTerminated} />
        <div className="tdt-tools-right" style={{ flexWrap: 'wrap' }}>
          <select
            className="tdt-select"
            aria-label="Month"
            style={{ height: 34, padding: '0 8px', fontSize: 12 }}
            value={selectedMonth}
            onChange={(e) => updateMonthKey(selectedYear, e.target.value)}
          >
            {Array.from({ length: 12 }, (_, i) => {
              const m = String(i + 1).padStart(2, '0');
              return <option key={m} value={m}>{new Date(2000, i, 1).toLocaleString('en-IN', { month: 'short' })}</option>;
            })}
          </select>
          <select
            className="tdt-select"
            aria-label="Year"
            style={{ height: 34, padding: '0 8px', fontSize: 12 }}
            value={selectedYear}
            onChange={(e) => updateMonthKey(e.target.value, selectedMonth)}
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {canToggle && (
            <div className="tdt-seg compact" role="radiogroup" aria-label="View">
              <button type="button" role="radio" aria-checked={mode === 'tree'} className={mode === 'tree' ? 'on' : ''}
                onClick={() => setViewPref({ fid, mode: 'tree' })}><Network size={14} /><span className="t">Tree</span></button>
              <button type="button" role="radio" aria-checked={mode === 'legs'} className={mode === 'legs' ? 'on' : ''}
                onClick={() => setViewPref({ fid, mode: 'legs' })}><LayoutGrid size={14} /><span className="t">Legs</span></button>
            </div>
          )}
          <button type="button" className="tdt-btn p" onClick={() => openExplorer({ scope: 'all' })} disabled={kidsTotal === 0 && !kids}>
            <SlidersHorizontal size={15} /><span>Find members</span>
          </button>
        </div>
      </div>

      {hintOn && (
        <div className="tdt-hint" role="note">
          <Info size={13} />
          <span style={{ flex: 1 }}>Tap any member to open their team. Use &ldquo;Hide Terminated&rdquo; at top for active &amp; inactive only.</span>
          <button type="button" aria-label="Hide tip" onClick={dismissHint}
            style={{ display: 'grid', placeItems: 'center', border: 0, background: 'none', padding: 2, color: 'inherit', cursor: 'pointer' }}>
            <X size={14} />
          </button>
        </div>
      )}

      <div className="tdt-stage" ref={stageRef}>
        <div className={`tdt-inner ${mode === 'legs' ? 'legs' : ''} ${dirRef.current}`} key={`${fid}-${activeMonthKey}-${hideTerminated ? 'clean' : 'full'}`}>
          <div className="tdt-up">
            {hiddenAbove > 0 && (
              <>
                <button type="button" className="tdt-more" onClick={() => setIdx(Math.max(0, idx - 3))}>+{hiddenAbove} above</button>
                <div className="tdt-vline" style={{ '--h': '8px' }} />
              </>
            )}
            {ancestors.map((a, i) => {
              const as = getStatus(a);
              const pos = idx - ancestors.length + i;
              return (
                <React.Fragment key={nid(a) + pos}>
                  <button
                    type="button"
                    className={`tdt-apill${as.cls === 'r' ? ' t' : ''}`}
                    style={{ '--fc': as.color, backgroundColor: as.bg, borderColor: as.color }}
                    onClick={() => setIdx(pos)}
                  >
                    <Avatar name={a.name} id={nid(a)} photoUrl={photoOf(a)} color={as.color} size={24} fontSize={8} />
                    <span className="n">{pos === 0 && !scopedRoot ? 'You' : (a.name || nid(a))}</span>
                  </button>
                  <div className="tdt-vline" style={{ '--h': '10px' }} />
                </React.Fragment>
              );
            })}

            <div
              className={`tdt-fcard${st.cls === 'r' ? ' t' : ''}`}
              style={{ '--fc': st.color, '--fs': st.soft, backgroundColor: st.bg, borderColor: st.color }}
            >
              {idx > 0 && <span className="tdt-lvl">Level {idx}</span>}
              <button type="button" className="inf" aria-label="View profile" onClick={() => openProfile(focus)}><Info size={14} /></button>
              <Avatar name={focus.name} id={fid} photoUrl={photoOf(focus)} color={st.color} size={52} fontSize={16} />
              <div className="nm">{focus.name || `Associate #${fid}`}{idx === 0 && !scopedRoot ? ' (You)' : ''}</div>
              <div className="id">ID {fid}{pinText ? ` • ${pinText}` : ''}</div>
              <div className="tdt-stats">
                <span className={`tdt-tag ${st.cls}`}>{st.tag}</span>
                <span className="tdt-tag">{formatNumber(directCount)} direct</span>
              </div>
              {kids && kids.length > 0 && <Mix kids={kids} hideTerminated={hideTerminated} />}
            </div>
            {mode === 'tree' && kids && kids.length > 0 && <div className="tdt-vline" style={{ '--h': '18px' }} />}
          </div>

          {!kids && isLoading(fid) && <div className="tdt-loading" role="status"><span className="tdt-spin" />Loading downline...</div>}
          {!kids && !isLoading(fid) && isFailed(fid) && (
            <div className="tdt-fail">
              <div>Could not load this downline.</div>
              <button type="button" className="tdt-btn p" onClick={() => retry(fid)}>Try again</button>
            </div>
          )}
          {kids && kids.length === 0 && (
            <div className="tdt-note">
              {crawlRunning && !isViewingPastMonth
                ? 'Your group is still updating...'
                : hideTerminated
                  ? 'No active or inactive downline under this node. Click "Full Tree" at top to view all.'
                  : 'No downline enrolled yet'}
            </div>
          )}

          {mode === 'legs' && kids && kids.length > 0 && (
            <LegsGallery key={`${fid}-${activeMonthKey}-${hideTerminated ? 'clean' : 'full'}`} kids={kids} onOpen={openLeg} onExplore={(i) => openExplorer({ scope: i })} />
          )}

          {mode === 'tree' && shownKids.length > 0 && (
            <div className="tdt-row">
              {shownKids.map((k, i) => (
                <Subtree key={nid(k)} node={k} chain={[k]} index={i} count={shownKids.length}
                  level={1} plan={plan} getKids={getKids} onPick={onPick} hideTerminated={hideTerminated} />
              ))}
            </div>
          )}

          {mode === 'tree' && kids && kids.length > visible && (
            <button type="button" className="tdt-btn" style={{ marginTop: 16 }} onClick={() => setVisible((v) => v + TREE_PAGE)}>
              Show more ({kids.length - visible} left)
            </button>
          )}
        </div>
      </div>

      {trail.length > 1 && <DepthRail trail={trail} idx={idx} onChange={setIdx} />}
      {explorer && (
        <LegExplorer
          key={`${explorer.id}-${activeMonthKey}`}
          focus={focus}
          legs={focusLegs}
          initial={explorer.init}
          crawler={crawler}
          monthLabel={monthLabel}
          onClose={closeExplorer}
          onLocate={locate}
          onProfile={openProfile}
        />
      )}
      {member && <MemberSheet member={member} monthLabel={monthLabel} onClose={closeMember} />}
    </div>
  );
}