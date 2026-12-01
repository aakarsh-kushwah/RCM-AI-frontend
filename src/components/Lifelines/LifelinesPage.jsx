import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import {
  ShieldCheck, Activity, TreePine, Sparkles, RefreshCw, LogOut, Search, Phone,
  MessageCircle, X, ArrowUpRight, ArrowLeft, ChevronsUp, ChevronUp, Info,
  Users, TrendingUp, UserCheck, Wallet, Lock, Eye, EyeOff, Crown, Award, Clock,
  MailCheck, ChevronLeft, ChevronRight, Calendar
} from 'lucide-react';
import socketService from '../../services/socketService';
import * as lifelinesApi from '../../services/lifelinesApiClient';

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
const MATRIX_PAGE = 50;
const MAX_PARALLEL = 4;
const MIN_LOADER_MS = 700;
const PULL_TRIGGER = 64;

// ---------------------------------------------------------------------------
// Helpers & Resilient Month-Aware API Fetchers
// ---------------------------------------------------------------------------
const numberFmt = new Intl.NumberFormat('en-IN');
const formatNumber = (v) => numberFmt.format(Number(v || 0));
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
// Premium Responsive CSS (Mobile-First + Executive Luxury Aesthetics)
// ---------------------------------------------------------------------------
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=Manrope:wght@400;500;600;700;800&display=swap');
body{overscroll-behavior-y:contain}
.ll{
  --bg:#F5F3EE;--bd:#E7E2D6;--tx:#0F1226;--mu:#64748B;--pri:#11163B;--pri2:#232A6B;
  --gr:#16A34A;--rd:#DC2626;--sl:#94A3B8;--line:#CBD5E1;--gold:#C9A24B;--gold2:#F5E2AA;
  --fd:'Sora','Manrope',system-ui,sans-serif;
  background:
    radial-gradient(900px 440px at 0% -8%,rgba(255,237,194,.85) 0,transparent 62%),
    radial-gradient(840px 420px at 100% 0,rgba(218,226,255,.8) 0,transparent 62%),
    var(--bg);
  color:var(--tx);min-height:100vh;padding:clamp(10px,2vw,22px);
  padding-bottom:max(24px,env(safe-area-inset-bottom));
  font-family:'Manrope',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
  -webkit-tap-highlight-color:transparent;overflow-x:clip
}
.ll,.ll *{box-sizing:border-box;min-width:0}.ll button,.ll select,.ll input{font-family:inherit}
.ll-wrap{max-width:1280px;margin:0 auto}
.ll-card{background:#fff;border:1px solid var(--bd);border-radius:20px;box-shadow:0 2px 6px rgba(15,23,42,.04),0 18px 34px -26px rgba(17,22,59,.35)}

/* Header */
.ll-head{
  position:relative;overflow:hidden;padding:clamp(14px,2.4vw,22px);
  display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;
  margin-bottom:14px;color:#fff;border:0;
  background:radial-gradient(480px 210px at 100% 0,rgba(201,162,75,.38),transparent 62%),linear-gradient(135deg,#090D24,#192052 58%,#2C2566)
}
.ll-head::after{content:"";position:absolute;left:10%;right:10%;top:0;height:2px;background:linear-gradient(90deg,transparent,var(--gold),transparent)}
.ll-who{display:flex;align-items:center;gap:13px;flex:1 1 320px}
.ll-eyebrow{display:flex;align-items:center;gap:7px;font-size:11.5px;font-weight:700;color:var(--gold2);letter-spacing:.03em;text-transform:uppercase}
.ll-live{width:8px;height:8px;border-radius:50%;background:#34D399;animation:llPulse 1.2s infinite;flex:none}
.ll-h1{font-family:var(--fd);font-size:clamp(18px,2.3vw,23px);font-weight:600;margin:3px 0 0;letter-spacing:-.015em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ll-sub{margin-top:8px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px;color:rgba(255,255,255,.8)}
.ll-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#F1F5F9;color:var(--mu);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.ll-chip.g{background:#DCFCE7;color:#15803D}.ll-chip.r{background:#FEE2E2;color:#B91C1C}.ll-chip.t{background:#E0F2FE;color:#0369A1}.ll-chip.gold{background:#FEF3C7;color:#92400E}
.ll-head .ll-chip{background:rgba(255,255,255,.11);color:#fff;border:1px solid rgba(255,255,255,.18)}
.ll-head .ll-chip.pin{background:linear-gradient(135deg,#F7E7B4,#D9B45A);color:#3B2A00;border:0}
.ll-head .ll-chip.ok{background:rgba(52,211,153,.18);color:#A7F3D0;border-color:rgba(52,211,153,.4)}
.ll-acts{display:flex;gap:8px;flex-wrap:wrap}

/* Buttons */
.ll-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:40px;padding:0 14px;border-radius:12px;border:1px solid var(--bd);background:#fff;color:var(--tx);font-weight:700;font-size:13px;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s,transform .1s,box-shadow .15s;white-space:nowrap}
.ll-btn:hover{background:#F8FAFC;border-color:#D6D0C2}.ll-btn:active{transform:scale(.97)}.ll-btn:disabled{opacity:.45;cursor:not-allowed}
.ll-btn.p{background:linear-gradient(135deg,#11163B,#252D6E);color:#fff;border-color:transparent;box-shadow:0 8px 18px -12px rgba(17,22,59,.85)}
.ll-btn.p:hover{filter:brightness(1.08)}
.ll-btn.gold{background:linear-gradient(135deg,#F7E7B4,#D9B45A);color:#3B2A00;border:0;box-shadow:0 10px 20px -12px rgba(201,162,75,.95)}
.ll-btn.gold:hover{filter:brightness(1.05)}
.ll-btn.d{color:#FCA5A5;border-color:rgba(252,165,165,.35);background:rgba(255,255,255,.07)}.ll-btn.d:hover{background:rgba(255,255,255,.14)}
.ll-btn.ic{width:40px;padding:0;flex:none}
.ll-btn:focus-visible,.ll-tab:focus-visible,.ll-node:focus-visible,.ll-legpill:focus-visible{outline:2px solid #6366F1;outline-offset:2px}

/* Sticky Navigation Tabs */
.ll-tabs{position:sticky;top:8px;z-index:25;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:6px;margin-bottom:14px;backdrop-filter:blur(12px);background:rgba(255,255,255,.92);border-radius:18px}
.ll-tab{height:44px;padding:0 10px;border:0;border-radius:13px;background:transparent;color:var(--mu);font-weight:700;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap;transition:background .15s,color .15s}
.ll-tab:hover:not(.on){background:#F4F2EC;color:var(--tx)}
.ll-tab span{overflow:hidden;text-overflow:ellipsis}
.ll-tab.on{background:linear-gradient(135deg,#0B0E26,#2B2461);color:var(--gold2);box-shadow:0 8px 18px -12px rgba(11,14,38,.9)}

/* Banners */
.ll-note2{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 14px;margin-bottom:14px;border-radius:15px;background:#FFF9E8;border:1px solid #F2DFAB;color:#6B5200;font-size:13px;line-height:1.45}
.ll-histbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 14px;margin-bottom:14px;border-radius:15px;background:linear-gradient(135deg,#EEF2FF,#E0E7FF);border:1px solid #C7D2FE;color:#1E1B4B;font-size:13px;font-weight:700}

/* Overview Stats */
.ll-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.ll-stat{position:relative;overflow:hidden;padding:16px;display:flex;flex-direction:column;gap:4px;transition:transform .15s,box-shadow .15s}
.ll-stat:hover{transform:translateY(-2px);box-shadow:0 16px 32px -24px rgba(17,22,59,.45)}
.ll-stat::before{content:"";position:absolute;left:16px;right:16px;top:0;height:3px;border-radius:0 0 4px 4px;background:linear-gradient(90deg,var(--gold),transparent)}
.ll-stat .ico{width:38px;height:38px;border-radius:12px;background:#F4F1E8;display:grid;place-items:center;color:#8A6A1F;margin-bottom:4px;flex:none}
.ll-stat .l{font-size:12.5px;color:var(--mu);font-weight:700}
.ll-stat .v{font-family:var(--fd);font-size:clamp(21px,2.2vw,29px);font-weight:600;letter-spacing:-.02em;line-height:1.15;overflow-wrap:anywhere}
.ll-stat .v small{font-family:'Manrope',sans-serif;font-size:12px;font-weight:800;color:var(--mu);margin-left:4px;letter-spacing:0}
.ll-stat .n{font-size:12px;color:var(--mu);line-height:1.45}
.ll-stat .rs{margin-top:auto;padding-top:10px;border-top:1px dashed var(--bd);font-size:12px;font-weight:700;color:var(--mu);overflow-wrap:anywhere}
.ll-stat .split-row{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:10px;border-top:1px dashed var(--bd);font-size:11.5px;font-weight:800}
.ll-stat.dk{background:radial-gradient(300px 160px at 100% 0,rgba(201,162,75,.38),transparent 70%),linear-gradient(145deg,#0B0E26,#262A5E);color:#fff;border:0}
.ll-stat.dk .ico{background:rgba(255,255,255,.11);color:var(--gold2)}.ll-stat.dk .l,.ll-stat.dk .n,.ll-stat.dk .v small,.ll-stat.dk .rs{color:rgba(255,255,255,.78)}.ll-stat.dk .rs{border-color:rgba(255,255,255,.2)}

/* Sections & Direct Legs */
.ll-sec{padding:clamp(14px,2.2vw,20px);margin-top:14px}
.ll-sec h3{margin:0;font-family:var(--fd);font-size:17px;font-weight:600}.ll-sec p{margin:4px 0 0;color:var(--mu);font-size:13px;line-height:1.45}
.ll-sechd{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
.ll-hb{display:flex;height:14px;border-radius:99px;overflow:hidden;background:#E5E7EB}.ll-hb i{display:block;height:100%;transition:width .6s ease}
.ll-lg{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px;font-size:12px;font-weight:700;color:var(--mu)}
.ll-lg b{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}
.ll-legs{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px}
.ll-leg{border:1px solid var(--bd);border-radius:16px;padding:14px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;cursor:pointer;background:#fff;text-align:left;width:100%;transition:box-shadow .15s,border-color .15s,transform .15s}
.ll-leg:hover{border-color:var(--gold);transform:translateY(-1px);box-shadow:0 12px 24px -18px rgba(201,162,75,.95)}
.ll-pv{font-family:var(--fd);font-size:17px;font-weight:600;color:var(--pri);overflow-wrap:anywhere}.ll-pv small{font-family:'Manrope',sans-serif;font-size:11px;font-weight:800;color:var(--mu);margin-left:3px}
.ll-rs{font-size:11.5px;color:var(--mu);font-weight:600;margin-top:2px;overflow-wrap:anywhere}
.ll-empty{padding:26px 16px;text-align:center;color:var(--mu);font-size:14px}
.ll-av{border-radius:50%;background:#F1F5F9;display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none;font-weight:800}
.ll-av img{width:100%;height:100%;object-fit:cover}
.ll-chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.ll-fchip{border:1px solid var(--bd);background:#fff;border-radius:999px;padding:7px 13px;font-size:12.5px;font-weight:700;cursor:pointer;color:var(--tx);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:all .15s}
.ll-fchip:hover:not(.on){background:#FAF8F3}
.ll-fchip.on{background:var(--pri);color:var(--gold2);border-color:var(--pri)}

/* Active Builders — Clean Compact Workspace */
.ll-bbar{display:flex;flex-direction:column;gap:10px;margin-bottom:14px}
.ll-btop{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ll-legpills{display:flex;align-items:center;gap:7px;overflow-x:auto;padding:2px 0;scrollbar-width:none;flex:1 1 200px}.ll-legpills::-webkit-scrollbar{display:none}
.ll-legpill{display:inline-flex;align-items:center;gap:6px;height:40px;padding:0 15px;border-radius:13px;border:1.5px solid var(--bd);background:#FAF8F3;color:var(--tx);font-family:var(--fd);font-size:14px;font-weight:700;cursor:pointer;flex:none;transition:all .18s}
.ll-legpill:hover:not(.on){border-color:var(--gold);background:#fff}
.ll-legpill .cnt{font-family:'Manrope',sans-serif;font-size:11px;font-weight:800;padding:2px 7px;border-radius:999px;background:#E2E8F0;color:#475569}
.ll-legpill.on{background:linear-gradient(135deg,#0B0E26,#2B2461);color:var(--gold2);border-color:#1B2050;box-shadow:0 10px 20px -12px rgba(11,14,38,.9)}
.ll-legpill.on .cnt{background:rgba(245,226,170,.22);color:var(--gold2)}
.ll-bsearchrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ll-bsearchwrap{position:relative;flex:1 1 220px}
.ll-bsearchwrap svg{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--mu);pointer-events:none}
.ll-bsearchwrap .ll-in{padding-left:38px;height:42px;border-radius:13px}
.ll-legbanner{
  display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
  padding:12px 14px;border-radius:16px;
  background:linear-gradient(135deg,#FAF8F2,#F4EFE2);border:1px solid #E5DEC8;margin-bottom:14px
}
.ll-swipearea{touch-action:pan-y;min-height:240px}
.ll-builders{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));gap:13px}
.ll-bcard{
  position:relative;border:1px solid var(--bd);border-radius:18px;padding:15px;background:#fff;
  display:flex;flex-direction:column;gap:11px;
  box-shadow:0 2px 6px rgba(15,23,42,.03),0 12px 24px -20px rgba(17,22,59,.4);
  transition:transform .16s,border-color .16s,box-shadow .16s
}
.ll-bcard:hover{transform:translateY(-2px);border-color:#D8C58E;box-shadow:0 18px 30px -22px rgba(17,22,59,.45)}
.ll-bcard-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.ll-btotal{text-align:right;flex-shrink:0;background:linear-gradient(135deg,#0B0E26,#252C68);color:var(--gold2);padding:5px 10px;border-radius:11px}
.ll-btotal .lbl{font-size:9.5px;font-weight:700;opacity:.82;letter-spacing:.04em;text-transform:uppercase;display:block}
.ll-btotal .val{font-family:var(--fd);font-size:13.5px;font-weight:600;white-space:nowrap}
.ll-blegs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ll-bleg{background:#FAF8F3;border:1px solid var(--bd);border-radius:13px;padding:9px 11px;display:flex;flex-direction:column;gap:2px}
.ll-bleg .ltag{font-size:11px;font-weight:800;color:#0369A1;display:flex;justify-content:space-between;align-items:center}
.ll-bleg .lpv{font-family:var(--fd);font-size:15px;font-weight:600;color:#0F1226;overflow-wrap:anywhere}
.ll-bleg .lsub{font-size:11px;color:var(--mu);font-weight:600}
.ll-bcard-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:9px;border-top:1px dashed var(--bd)}
.ll-swipedots{display:flex;justify-content:center;gap:6px;margin-top:14px}
.ll-swipedots i{width:7px;height:7px;border-radius:99px;background:#CBD5E1;transition:all .2s;display:block}
.ll-swipedots i.on{width:22px;background:var(--pri)}

/* Reports Table */
.ll-tw{overflow:auto;border:1px solid var(--bd);border-radius:16px;max-height:70vh;background:#fff;-webkit-overflow-scrolling:touch}
.ll-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;white-space:nowrap}
.ll-tbl th{position:sticky;top:0;background:#FAF8F3;color:var(--mu);text-align:left;padding:11px 12px;font-weight:700;z-index:2;border-bottom:1px solid var(--bd)}
.ll-tbl td{padding:11px 12px;background:#fff;border-bottom:1px solid #F1EEE6}
.ll-tbl tr:nth-child(even) td{background:#FCFBF8}
.ll-tbl .sl{position:sticky;left:0;z-index:1;min-width:170px;max-width:240px;box-shadow:2px 0 6px rgba(15,23,42,.05)}.ll-tbl th.sl{z-index:3}
.ll-tbl .sr{position:sticky;right:0;z-index:1;box-shadow:-2px 0 6px rgba(15,23,42,.05)}.ll-tbl th.sr{z-index:3}
.ll-tbl .num{text-align:right}
.ll-round{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;text-decoration:none;background:#F1F2F6;color:var(--gr);flex:none}
.ll-round.wa{background:var(--gr);color:#fff}.ll-round.off{opacity:.35;color:var(--mu)}
.ll-pager{display:flex;justify-content:space-between;align-items:center;margin-top:12px;font-size:13px;color:var(--mu);gap:10px;flex-wrap:wrap}

/* Drawer & Inputs */
.ll-ov{position:fixed;inset:0;background:rgba(15,23,42,.52);backdrop-filter:blur(2px);z-index:100;display:flex;justify-content:flex-end}
.ll-dr{width:min(490px,100%);background:#fff;height:100%;padding:20px;overflow-y:auto;-webkit-overflow-scrolling:touch;box-shadow:-12px 0 36px rgba(15,23,42,.22)}
.ll-in{width:100%;height:44px;border:1px solid var(--bd);border-radius:12px;padding:0 12px;font-size:14px;background:#fff;color:var(--tx);outline:none;transition:border-color .15s,box-shadow .15s}
.ll-in:focus{border-color:#6366F1;box-shadow:0 0 0 3px rgba(99,102,241,.15)}
.ll-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.ll-kv{background:#FAF8F3;border:1px solid var(--bd);border-radius:12px;padding:10px 12px}
.ll-kv.full{grid-column:1 / -1}
.ll-kv .k{font-size:11px;color:var(--mu);font-weight:600}.ll-kv .v{font-size:13.5px;font-weight:800;margin-top:3px;overflow-wrap:anywhere}
.ll-jbox{margin-top:14px;border:1px solid var(--bd);border-radius:14px;padding:12px;background:#FAF8F3}
.ll-jlist{margin-top:10px;max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:7px}
.ll-jitem{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 11px;border-radius:10px;background:#fff;border:1px solid var(--bd);cursor:pointer;text-align:left;width:100%}
.ll-jitem:hover{border-color:var(--gold)}

/* Alerts, Sync Pill & Modals */
.ll-pill{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;background:#fff;border:1.5px solid var(--bd);border-radius:16px;padding:12px 18px;z-index:90;box-shadow:0 12px 32px rgba(15,23,42,.18);display:flex;gap:12px;align-items:center;max-width:92vw}
.ll-dot{width:10px;height:10px;border-radius:50%;flex:none}
.ll-toast{background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;border-radius:12px;padding:10px 14px;margin-bottom:14px;font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.ll-toast.ok{background:#ECFDF5;border-color:#A7F3D0;color:#065F46}
.ll-livebar{background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;border-radius:12px;padding:9px 14px;margin-bottom:14px;font-size:12.5px;font-weight:700;display:flex;align-items:center;gap:8px}
.ll-modal-ov{position:fixed;inset:0;background:rgba(15,23,42,.62);backdrop-filter:blur(3px);z-index:130;display:flex;align-items:center;justify-content:center;padding:16px}
.ll-modal-card{width:min(450px,100%);background:#fff;border:1px solid var(--bd);border-radius:24px;padding:24px;box-shadow:0 28px 60px rgba(15,23,42,.35)}
.ll-modal-badge{width:48px;height:48px;border-radius:15px;background:#FEF3C7;color:#92400E;display:grid;place-items:center;margin-bottom:14px}

/* Pull to refresh & Loaders */
.ll-ptr{position:fixed;left:50%;top:0;z-index:120;width:42px;height:42px;border-radius:50%;background:#fff;border:1px solid var(--gold);display:grid;place-items:center;color:#8A6A1F;box-shadow:0 10px 24px -8px rgba(18,22,58,.4);pointer-events:none}
.spin{animation:llSpin .8s linear infinite}
.ll-ld{display:flex;flex-direction:column;align-items:center;text-align:center;padding:38px 16px 20px}
.ll-ld.full{flex:1;justify-content:flex-start;padding-top:12vh;background:var(--bg);overflow:auto}
.ll-orb{position:relative;width:88px;height:88px;border-radius:50%;display:grid;place-items:center;color:#3B2A00;background:linear-gradient(135deg,#F7E7B4,#D9B45A);box-shadow:0 18px 36px -16px rgba(201,162,75,.9)}
.ll-orb span{position:absolute;inset:-10px;border-radius:50%;border:2px solid rgba(201,162,75,.5);animation:llRing 1.8s ease-out infinite}
.ll-orb span+span{animation-delay:.9s}
.ll-ldt{margin-top:20px;font-family:var(--fd);font-size:17px;font-weight:600}
.ll-ldb{width:min(280px,80vw);height:5px;border-radius:9px;background:#E5E1D6;margin-top:14px;overflow:hidden}
.ll-ldb i{display:block;height:100%;border-radius:9px;background:linear-gradient(90deg,var(--gold),#F3DFA2);animation:llBar 1.8s ease-out forwards}
.ll-lds{margin-top:10px;font-size:12.5px;color:var(--mu)}
.ll-skel{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;width:100%;max-width:1000px;margin-top:26px}
.ll-sk{height:112px;border-radius:18px;background:linear-gradient(100deg,#EFEBE0 30%,#FAF8F3 50%,#EFEBE0 70%);background-size:200% 100%;animation:llShim 1.4s linear infinite}

/* Fullscreen Tree View — Strict Red / Green / Grey Box Colors */
.ll-tree{--slot:106px;--upw:184px;position:fixed;inset:0;z-index:50;background:#FAF9F6;display:flex;flex-direction:column;color:var(--tx)}
.ll-tbar{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#fff;border-bottom:1px solid var(--bd);position:relative;flex-wrap:wrap}
.ll-tbar h2{margin:0;font-family:var(--fd);font-size:15px;font-weight:600;flex:0 1 auto;min-width:70px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ll-tmonth{display:flex;align-items:center;gap:6px;flex:none}
.ll-tlegend{display:flex;align-items:center;gap:10px;font-size:11px;font-weight:700;color:var(--mu);padding:6px 12px;background:#fff;border-bottom:1px solid #EFECE4;flex-wrap:wrap}
.ll-tlegend span{display:inline-flex;align-items:center;gap:5px}
.ll-tlegend i{width:9px;height:9px;border-radius:50%;display:inline-block}
.ll-sbox{position:relative;flex:1 1 180px;max-width:300px;margin-left:auto}
.ll-sbox .ll-in{height:36px;padding-left:34px;font-size:13px}
.ll-sbox svg{position:absolute;left:11px;top:10px;color:var(--mu)}
.ll-sres{position:absolute;top:calc(100% + 6px);right:0;width:min(380px,94vw);background:#fff;border:1px solid var(--bd);border-radius:14px;box-shadow:0 14px 34px rgba(15,23,42,.18);max-height:360px;overflow-y:auto;z-index:30}
.ll-sres div.it{padding:10px 12px;cursor:pointer;border-bottom:1px solid #F1F5F9}.ll-sres div.it:hover{background:#F8FAFC}
.ll-crumbbar{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--bd);background:#FAF8F3;overflow-x:auto}
.ll-crumbs{display:flex;gap:5px;align-items:center;overflow-x:auto;flex:1;scrollbar-width:none;min-width:0}.ll-crumbs::-webkit-scrollbar{display:none}
.ll-crumb{flex:none;border:1px solid var(--bd);background:#fff;border-radius:999px;padding:5px 10px;font-size:11.5px;font-weight:700;cursor:pointer;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--tx)}
.ll-crumb.on{background:var(--pri);color:var(--gold2);border-color:var(--pri)}.ll-crumb.fw{opacity:.45;border-style:dashed}
.ll-sep{color:var(--sl);flex:none;font-size:12px}
.ll-stage{flex:1;overflow:auto;padding:14px 56px 92px 12px;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.ll-inner{width:max-content;margin:0 auto;display:flex;flex-direction:column;align-items:center}.ll-inner.left{margin:0;align-items:flex-start}
.ll-inner.grow .ll-row{transform-origin:50% 0;animation:llGrow .18s ease-out}.ll-inner.shrink{transform-origin:50% 0;animation:llShrink .18s ease-out}
.ll-up{width:max-content;min-width:var(--upw);max-width:240px;display:flex;flex-direction:column;align-items:center}
.ll-vline{width:0;height:var(--h,18px);border-left:2px dashed var(--line)}
.ll-apill{min-width:var(--upw);max-width:220px;min-height:34px;display:flex;align-items:center;gap:6px;border:2px solid var(--fc,#94A3B8);border-radius:11px;padding:4px 8px;background:#fff;cursor:pointer;font-size:11px;font-weight:800;text-align:left}
.ll-apill.t{background:#FEF2F2}.ll-apill.g{background:#F0FDF4}.ll-apill.z{background:#F1F5F9}
.ll-apill span.n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ll-fcard{min-width:var(--upw);max-width:236px;border:2px solid var(--fc,#94A3B8);border-radius:15px;padding:10px 9px;display:flex;flex-direction:column;align-items:center;background:#fff;box-shadow:0 8px 20px -10px rgba(15,23,42,.22);position:relative;text-align:center}
.ll-fcard.t{background:#FEF2F2}.ll-fcard.g{background:#F0FDF4}.ll-fcard.z{background:#F1F5F9}
.ll-fcard .nm{font-size:12.5px;font-weight:800;max-width:100%;overflow-wrap:anywhere;line-height:1.25;margin-top:5px}
.ll-fcard .id{font-size:10px;color:var(--mu);margin-top:2px;overflow-wrap:anywhere;line-height:1.25}
.ll-fcard .inf{position:absolute;top:6px;right:6px;width:23px;height:23px;border-radius:50%;border:0;background:rgba(255,255,255,.9);color:var(--mu);display:grid;place-items:center;cursor:pointer;padding:0;box-shadow:0 1px 4px rgba(15,23,42,.12)}
.ll-row{display:flex;align-items:flex-start;position:relative}
.ll-spine{position:absolute;top:0;height:0;border-top:2px dashed var(--line)}
.ll-col{--stub:20px;position:relative;display:flex;flex-direction:column;align-items:center;padding:var(--stub) 5px 0}
.ll-st{position:absolute;top:0;left:50%;height:var(--stub);border-left:2px dashed var(--line)}
.ll-hl{position:absolute;top:0;left:0;right:0;border-top:2px dashed var(--line)}.ll-hl.f{left:50%}.ll-hl.l{right:50%}
.ll-node{width:calc(var(--slot) - 8px);min-height:92px;border:2px solid var(--fc,#94A3B8);border-radius:13px;padding:7px 5px;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;position:relative;z-index:1;text-align:center;transition:transform .12s,box-shadow .12s;box-shadow:0 4px 10px -8px rgba(15,23,42,.35)}
.ll-node:hover{transform:translateY(-1px)}.ll-node:active{transform:scale(.95)}
.ll-node.t{background:#FEF2F2}.ll-node.g{background:#F0FDF4}.ll-node.z{background:#F1F5F9}
.ll-node .nm{font-size:10px;font-weight:800;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.2;margin-top:2px}
.ll-node .id{font-size:8.5px;color:var(--mu);line-height:1.15;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ll-tag{margin-top:2px;font-size:8.5px;font-weight:800;padding:2px 6px;border-radius:999px;background:#E2E8F0;color:#475569;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.15}
.ll-tag.g{background:#DCFCE7;color:#15803D}.ll-tag.r{background:#FEE2E2;color:#B91C1C}
.ll-kidhint{font-size:8.5px;color:#0369A1;font-weight:800;margin-top:1px;line-height:1.15;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ll-more{min-width:36px;height:34px;padding:0 8px;border-radius:17px;border:1.5px dashed #94A3B8;background:#fff;color:var(--mu);font-size:11px;font-weight:800;cursor:pointer;position:relative;z-index:1}
.ll-rail{position:fixed;right:2px;top:50%;transform:translateY(-50%);height:min(60vh,400px);width:50px;z-index:60;touch-action:none;cursor:ns-resize;user-select:none}
.ll-rtrack{position:absolute;left:24px;top:16px;bottom:16px;width:4px;border-radius:4px;background:#E2E8F0}
.ll-rfill{position:absolute;left:0;top:0;width:100%;border-radius:4px;background:var(--pri)}
.ll-tick{position:absolute;left:-3px;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid #CBD5E1;transform:translateY(-50%)}.ll-tick.on{border-color:var(--pri)}
.ll-thumb{position:absolute;left:-11px;width:26px;height:26px;border-radius:50%;background:var(--pri);border:3px solid #fff;box-shadow:0 2px 10px rgba(15,23,42,.4);transform:translateY(-50%)}.ll-thumb.s{transition:top .15s}
.ll-bubble{position:absolute;right:30px;transform:translateY(-50%);background:var(--pri);color:#fff;font-size:12px;font-weight:700;padding:6px 10px;border-radius:10px;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis;pointer-events:none}

@keyframes llGrow{from{opacity:0;transform:scaleY(.55) translateY(-6px)}to{opacity:1;transform:none}}
@keyframes llShrink{from{opacity:.25;transform:scale(1.07)}to{opacity:1;transform:none}}
@keyframes llSpin{to{transform:rotate(360deg)}}
@keyframes llPulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes llRing{from{transform:scale(.85);opacity:.9}to{transform:scale(1.5);opacity:0}}
@keyframes llBar{from{width:6%}to{width:96%}}
@keyframes llShim{to{background-position:-200% 0}}

@media (min-width:761px){.ll-tree{--slot:128px;--upw:198px}}
@media (max-width:1024px){
  .ll-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:760px){
  .ll{padding:10px}
  .ll-tabs{grid-template-columns:repeat(2,1fr);top:4px;gap:5px;padding:5px}
  .ll-head{padding:14px;border-radius:18px}
  .ll-h1{font-size:18px;white-space:normal}
  .ll-acts{width:100%}.ll-acts .ll-btn{flex:1}
  .ll-tab{font-size:12px;height:40px}
  .ll-stats{grid-template-columns:1fr 1fr;gap:10px}
  .ll-stat{padding:12px}.ll-stat .v{font-size:20px}
  .ll-stat.dk{grid-column:1 / -1}
  .ll-sec{padding:13px;border-radius:18px}
  .ll-bcard{padding:13px}
  .ll-tbar{gap:6px;padding:7px 8px}
  .ll-sbox{order:4;flex:1 1 100%;max-width:100%;margin-left:0}
  .ll-ov{align-items:flex-end}.ll-dr{width:100%;height:auto;max-height:90vh;border-radius:22px 22px 0 0}
}
@media (max-width:440px){
  .ll-stats{grid-template-columns:1fr}
  .ll-grid2{grid-template-columns:1fr}
  .ll-bcard-head{flex-direction:column;align-items:stretch}
  .ll-btotal{text-align:left;display:flex;justify-content:space-between;align-items:center}
}
@media (prefers-reduced-motion:reduce){.ll *,.lc *{animation-duration:.01ms!important;animation-iteration-count:1!important;transition:none!important}}

/* ================= LOGIN ================= */
.lc{--ink:#151a3a;--ink2:#4a5174;--ink3:#6b7296;--line:rgba(120,130,190,.24);--gold:#C9A24B;
  position:fixed;inset:0;z-index:110;overflow-y:auto;display:flex;align-items:center;justify-content:center;padding:16px;color:var(--ink);font-family:'Manrope',system-ui,sans-serif;
  background:radial-gradient(800px 500px at 0% 0%,#1B2050 0,transparent 70%),radial-gradient(700px 500px at 100% 100%,rgba(201,162,75,.3) 0,transparent 65%),#0B0E26}
.lc,.lc *{box-sizing:border-box}.lc button,.lc input{font-family:inherit}
.lc-x{position:absolute;top:max(14px,env(safe-area-inset-top));right:14px;width:42px;height:42px;border-radius:50%;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff;display:grid;place-items:center;cursor:pointer}
.lc-card{position:relative;width:min(460px,100%);padding:clamp(20px,4vw,36px);border-radius:28px;background:#fff;box-shadow:0 40px 80px -30px rgba(0,0,0,.7)}
.lc-card::before{content:"";position:absolute;top:0;left:14%;right:14%;height:3px;border-radius:0 0 4px 4px;background:linear-gradient(90deg,transparent,var(--gold),transparent)}
.lc-emblem{width:54px;height:54px;border-radius:18px;display:grid;place-items:center;color:#3B2A00;margin-bottom:16px;background:linear-gradient(135deg,#F7E7B4,#D9B45A);box-shadow:0 14px 26px -12px rgba(201,162,75,.9)}
.lc-card h2{margin:0;font-family:'Sora','Manrope',sans-serif;font-size:22px;font-weight:600;letter-spacing:-.02em}
.lc-card .tag{margin:8px 0 20px;font-size:14px;line-height:1.55;color:var(--ink3)}
.lc-field{margin-bottom:14px}.lc-field label{display:block;margin-bottom:7px;font-size:13px;font-weight:700;color:var(--ink2)}
.lc-inw{position:relative}.lc-inw>svg.lead{position:absolute;left:15px;top:50%;transform:translateY(-50%);color:var(--ink3);pointer-events:none}
.lc-input{width:100%;height:52px;border-radius:16px;border:1.5px solid var(--line);background:#f8f9fe;color:var(--ink);font-size:15.5px;font-weight:600;padding:0 48px 0 46px;outline:none}
.lc-input:focus{border-color:#4f6bff;background:#fff;box-shadow:0 0 0 4px rgba(79,107,255,.16)}
.lc-eye{position:absolute;right:7px;top:50%;transform:translateY(-50%);width:40px;height:40px;border:0;border-radius:12px;background:transparent;color:var(--ink3);display:grid;place-items:center;cursor:pointer}
.lc-error{margin:2px 0 14px;padding:12px 14px;border-radius:14px;font-size:13px;font-weight:600;color:#a3203f;background:#fff6f8;border:1px solid #ffd0da}
.lc-cta{width:100%;height:54px;border:0;border-radius:999px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:10px;font-size:15.5px;font-weight:700;color:#fff;margin-top:8px;background:linear-gradient(135deg,#12163A,#2B2461);box-shadow:0 16px 28px -14px rgba(18,22,58,.95)}
.lc-cta:disabled{opacity:.7;cursor:progress}
.lc-spin{width:18px;height:18px;border-radius:50%;border:3px solid rgba(255,255,255,.35);border-top-color:#fff;animation:llSpin .8s linear infinite}
.lc-trust{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:20px}
.lc-trust div{display:flex;flex-direction:column;align-items:center;gap:5px;padding:10px 6px;border-radius:14px;text-align:center;font-size:11.5px;font-weight:700;line-height:1.3;color:var(--ink2);background:#FAF6EA;border:1px solid #EEE3C2}
.lc-trust svg{color:#8A6A1F}
.lc-note{margin-top:14px;text-align:center;font-size:12px;line-height:1.5;color:var(--ink3)}
.lc :focus-visible{outline:3px solid rgba(201,162,75,.7);outline-offset:3px}
`;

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
// Report row
// ---------------------------------------------------------------------------
const MatrixRow = memo(function MatrixRow({ row, months }) {
  const wa = toWhatsappNumber(row.mobile_no);
  const dial = String(row.mobile_no || '').replace(/\D/g, '');
  return (
    <tr>
      <td className="sl">
        <div style={{ fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.name}</div>
        <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 2 }}>ID {row.buyer_id}{row.leg_type ? ` • ${row.leg_type}` : ''}</div>
        <div style={{ fontSize: 10, color: '#0369A1', marginTop: 1 }}>KYC: {formatKyc(row.kyc_status)}</div>
      </td>
      <td style={{ color: COLORS.mu }}>{row.district || '—'}</td>
      {months.map((m, i) => {
        const pv = row.monthly_pv?.[m] ?? (i === 0 ? row.current_month_pv || 0 : 0);
        const amt = row.monthly_purchase_amt?.[m] ?? (i === 0 ? row.repurchase_amt || 0 : 0);
        return (
          <td key={m} className="num">
            <div style={{ fontWeight: 800, fontSize: i === 0 ? 13.5 : 12.5, color: Number(pv) > 0 ? (i === 0 ? COLORS.green : '#0F1226') : COLORS.slate }}>{formatNumber(pv)} PV</div>
            <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 2 }}>₹ {formatNumber(amt)}</div>
          </td>
        );
      })}
      <td className="sr">
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
          {dial.length >= 10
            ? <a className="ll-round" href={`tel:+${wa || dial}`} title="Call"><Phone size={14} /></a>
            : <span className="ll-round off"><Phone size={14} /></span>}
          {wa
            ? <a className="ll-round wa" target="_blank" rel="noreferrer" title="WhatsApp"
              href={`https://wa.me/${wa}?text=${encodeURIComponent(`Namaste ${row.name} ji! RCM team business update.`)}`}><MessageCircle size={14} /></a>
            : <span className="ll-round off"><MessageCircle size={14} /></span>}
        </div>
      </td>
    </tr>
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

  // Shared Month & Year selector (works across Overview, Tree, Active Builders, Reports)
  const [selectedYear, setSelectedYear] = useState(currentYearStr);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const monthKey = `${selectedYear}${selectedMonth}`;
  const isViewingPastMonth = monthKey !== currentMonthKey;

  // Active Builders state (dedicated fast API, grouped by root leg with swipe support)
  const [buildersPayload, setBuildersPayload] = useState({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
  const [loadingBuilders, setLoadingBuilders] = useState(false);
  const [activeBuilderLeg, setActiveBuilderLeg] = useState('A');
  const [builderSearch, setBuilderSearch] = useState('');
  const builderSwipeRef = useRef({ x: 0, y: 0, active: false });
  const legPillsRef = useRef(null);

  // Reports state
  const [assistantQuery, setAssistantQuery] = useState('');
  const [reportInput, setReportInput] = useState('');
  const [matrixData, setMatrixData] = useState([]);
  const [matrixMonths, setMatrixMonths] = useState(() => {
    const d = new Date();
    return [0, 1, 2].map((i) => {
      const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
      return `${x.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}${i === 0 ? ' (Current / Live)' : ' (Closed)'}`;
    });
  });
  const [loadingAssistant, setLoadingAssistant] = useState(false);
  const [matrixPage, setMatrixPage] = useState(0);
  const [selectedLegFilter, setSelectedLegFilter] = useState('all');

  const [gate, setGate] = useState(Boolean(initialId));
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const sessionRef = useRef(0);
  const activeIdRef = useRef(activeBuyerId);
  const activeTabRef = useRef(activeTab);
  const monthKeyRef = useRef(monthKey);
  const isPastMonthRef = useRef(isViewingPastMonth);
  const scopedTreeRootRef = useRef(scopedTreeRoot);
  const assistantQueryRef = useRef('');
  const assistReqRef = useRef(0);
  const buildersReqRef = useRef(0);
  const loadedBuildersKeyRef = useRef('');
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
    loadedAssistantKeyRef.current = '';
    kidsRef.current = new Map();
    inflightRef.current = new Map();
    failedRef.current = new Set();
    setOverview(null);
    setBuildersPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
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

  const loadAssistant = useCallback(async (id, queryStr, mKey, sid) => {
    const rid = ++assistReqRef.current;
    loadedAssistantKeyRef.current = `${id}:${mKey}:${queryStr}`;
    setLoadingAssistant(true);
    try {
      const json = await getAssistantQuery(id, queryStr, mKey);
      if (sid !== sessionRef.current || rid !== assistReqRef.current) return;
      if (json?.success && Array.isArray(json.data)) {
        setMatrixData(json.data);
        setMatrixPage(0);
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

  // Load Overview first (keeps initial load fast and avoids 504s); Builders & Reports load on-demand
  const loadAll = useCallback(async (id, { skipLiveCheck = false } = {}) => {
    if (!id) return;
    const sid = sessionRef.current;
    const mKey = monthKeyRef.current;
    const isPast = isPastMonthRef.current;
    setLoadError('');
    setBooting(true);
    loadedBuildersKeyRef.current = '';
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
    } finally {
      if (sid === sessionRef.current) {
        setBooting(false);
      }
    }
  }, [loadOverview, loadBuilders, loadAssistant, clearTreeCache, verifyLiveOnVisit]);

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
    const t = setTimeout(() => setAssistantQuery(q), 350);
    return () => clearTimeout(t);
  }, [reportInput]);

  // Reload active views cleanly when Month or Year changes (uses ref for scopedTreeRoot to prevent loops)
  useEffect(() => {
    if (firstMonthEffectRef.current) { firstMonthEffectRef.current = false; return; }
    const id = activeIdRef.current;
    if (!id) return;
    const sid = sessionRef.current;
    loadedBuildersKeyRef.current = '';
    loadedAssistantKeyRef.current = '';
    clearTreeCache();
    loadOverview(id, monthKey, isViewingPastMonth, sid);
    if (activeTabRef.current === 'builders') {
      loadBuilders(id, monthKey, sid);
    } else if (activeTabRef.current === 'assistant') {
      loadAssistant(id, assistantQueryRef.current, monthKey, sid);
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
  }, [monthKey, isViewingPastMonth, clearTreeCache, loadOverview, loadBuilders, loadAssistant]);

  useEffect(() => {
    if (firstQueryEffectRef.current) { firstQueryEffectRef.current = false; return; }
    if (!activeIdRef.current || activeTabRef.current !== 'assistant') return;
    loadAssistant(activeIdRef.current, assistantQuery, monthKeyRef.current, sessionRef.current);
  }, [assistantQuery, loadAssistant]);

  // Auto-scroll active leg pill into view when swiping
  useEffect(() => {
    const activeEl = legPillsRef.current?.querySelector('[aria-selected="true"]');
    if (activeEl?.scrollIntoView) {
      activeEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeBuilderLeg]);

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
    if (!drawerOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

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
      if (dx < 0) shiftBuilderLeg(1); // swipe right-to-left => next leg (A -> B -> C)
      else shiftBuilderLeg(-1);       // swipe left-to-right => prev leg (C -> B -> A)
    }
  };

  // ----- Reports filtering -----
  const filteredRows = useMemo(() => (selectedLegFilter === 'all'
    ? matrixData
    : matrixData.filter((r) => r.leg_type && String(r.leg_type).toLowerCase().includes(selectedLegFilter.toLowerCase()))),
  [matrixData, selectedLegFilter]);
  const pagedRows = useMemo(
    () => filteredRows.slice(matrixPage * MATRIX_PAGE, (matrixPage + 1) * MATRIX_PAGE),
    [filteredRows, matrixPage]
  );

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
      <style>{CSS}</style>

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

        {/* TOP PROFILE HEADER — Hidden on Active Builders tab to maximize workspace */}
        {activeTab !== 'builders' && (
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
              <div className="ll-card ll-stat dk">
                <div className="ico"><TrendingUp size={19} /></div>
                <div className="l">Total Group PV</div>
                <div className="v">{formatNumber(totalNetworkPv)}<small>PV</small></div>
                <div className="n">Combined PV of your entire group for {formatMonthKeyLabel(monthKey)}.</div>
                <div className="rs">≈ ₹ {formatNumber(totalTeamRepurchaseAmt)} total team purchase</div>
              </div>

              <div className="ll-card ll-stat">
                <div className="ico"><Wallet size={19} /></div>
                <div className="l">Your Self PV</div>
                <div className="v">{formatNumber(selfPurchasePv)}<small>PV</small></div>
                <div className="n">PV from your own personal purchases in {formatMonthKeyLabel(monthKey)}.</div>
                <div className="rs">₹ {formatNumber(selfRepurchaseAmt)} spent by you</div>
              </div>

              <div className="ll-card ll-stat">
                <div className="ico"><UserCheck size={19} /></div>
                <div className="l">Active Purchasers</div>
                <div className="v" style={{ color: COLORS.green }}>{formatNumber(activeCount)}</div>
                <div className="n">Members who bought above 0 PV in {formatMonthKeyLabel(monthKey)}.</div>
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
                          <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 1 }}>ID {headId}</div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className="ll-pv">{formatNumber(leg.total_leg_subtree_pv ?? leg.pv)}<small>PV</small></div>
                        <div className="ll-rs">₹ {formatNumber(leg.total_leg_repurchase_amt ?? leg.repurchase_amt)}</div>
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
                    placeholder={`Search active builders in Leg ${currentLegMeta?.leg || 'A'} by name, ID, district...`}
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

            {/* Active Leg Banner */}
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
                    Leg Volume: <strong style={{ color: '#0F1226' }}>{formatNumber(currentLegMeta.total_pv || 0)} PV</strong>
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

            {/* Swipeable Builders Grid */}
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
                          <div className="ll-btotal">
                            <span className="lbl">Total PV</span>
                            <span className="val">{formatNumber(totalBuilderPv)}</span>
                          </div>
                        </div>

                        <div className="ll-blegs">
                          <div className="ll-bleg">
                            <div className="ltag">
                              <span>Leg {lA.leg || 'A'}</span>
                              <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lA.active_members || 0)} active</span>
                            </div>
                            <div className="lpv">{formatNumber(lA.pv || 0)} PV</div>
                            <div className="lsub">{formatNumber(lA.members || 0)} members</div>
                          </div>
                          <div className="ll-bleg">
                            <div className="ltag">
                              <span>Leg {lB.leg || 'B'}</span>
                              <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lB.active_members || 0)} active</span>
                            </div>
                            <div className="lpv">{formatNumber(lB.pv || 0)} PV</div>
                            <div className="lsub">{formatNumber(lB.members || 0)} members</div>
                          </div>
                          {extraLegs.map((lg) => (
                            <div key={lg.leg} className="ll-bleg">
                              <div className="ltag">
                                <span>Leg {lg.leg}</span>
                                <span style={{ color: COLORS.green, fontSize: 10 }}>{formatNumber(lg.active_members || 0)} active</span>
                              </div>
                              <div className="lpv">{formatNumber(lg.pv || 0)} PV</div>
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

        {/* REPORTS */}
        {activeTab === 'assistant' && !showLoader && (
          <div className="ll-card ll-sec" style={{ marginTop: 0 }}>
            <div className="ll-sechd">
              <div>
                <h3>Team Performance Reports</h3>
                <p>Current month live PV & past closed months history across members, with instant search and leg filter.</p>
              </div>
              <MonthYearPicker
                selectedYear={selectedYear}
                setSelectedYear={setSelectedYear}
                selectedMonth={selectedMonth}
                setSelectedMonth={setSelectedMonth}
                years={years}
              />
            </div>

            <input type="search" className="ll-in" value={reportInput} onChange={(e) => setReportInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') setAssistantQuery(reportInput.trim()); }}
              placeholder="Search by name, ID, mobile, or try: inactive members, leg A greater than 1000 PV"
              style={{ height: 44, marginBottom: 14 }} />

            <div className="ll-chips">
              {[
                { label: 'All Members', q: 'all', leg: 'all', count: totalTeamCount, unit: '' },
                ...directLegs.map((leg, idx) => {
                  const letter = leg.leg || String.fromCharCode(65 + idx);
                  return {
                    label: `Leg ${letter}: ${leg.head_name || leg.name || 'N/A'}`,
                    q: `leg ${letter}`,
                    leg: letter,
                    count: leg.total_leg_subtree_pv ?? leg.pv ?? 0,
                    unit: ' PV'
                  };
                })
              ].map((c) => (
                <button key={c.label} type="button" className={`ll-fchip${selectedLegFilter === c.leg ? ' on' : ''}`}
                  onClick={() => { setSelectedLegFilter(c.leg); setMatrixPage(0); setAssistantQuery(c.q); }}>
                  {c.label} ({formatNumber(c.count)}{c.unit})
                </button>
              ))}
            </div>

            <div className="ll-tw">
              <table className="ll-tbl">
                <thead>
                  <tr>
                    <th className="sl">Member</th>
                    <th>District</th>
                    {matrixMonths.map((m) => (
                      <th key={m} className="num" style={{ minWidth: 132 }}>
                        <div>{m.includes('(') ? m.split(' (')[0] : m}</div>
                        {m.includes('(') && <div style={{ fontSize: 10.5, fontWeight: 500 }}>({m.split(' (')[1].replace(')', '')})</div>}
                      </th>
                    ))}
                    <th className="sr" style={{ textAlign: 'center' }}>Contact</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingAssistant ? (
                    <tr><td colSpan={matrixMonths.length + 3} className="ll-empty">
                      <div className="spin" style={{ display: 'inline-block', width: 22, height: 22, border: `3px solid ${COLORS.green}`, borderTopColor: 'transparent', borderRadius: '50%' }} />
                      <div style={{ marginTop: 10 }}>Loading records...</div>
                    </td></tr>
                  ) : pagedRows.length > 0 ? (
                    pagedRows.map((row) => <MatrixRow key={row.buyer_id} row={row} months={matrixMonths} />)
                  ) : (
                    <tr><td colSpan={matrixMonths.length + 3} className="ll-empty">
                      {crawlRunning ? 'Your group is still updating...' : 'No members match this search.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {filteredRows.length > MATRIX_PAGE && (
              <div className="ll-pager">
                <span>{matrixPage * MATRIX_PAGE + 1}-{Math.min((matrixPage + 1) * MATRIX_PAGE, filteredRows.length)} of {formatNumber(filteredRows.length)}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="ll-btn" disabled={matrixPage === 0} onClick={() => setMatrixPage((p) => p - 1)}>Previous</button>
                  <button type="button" className="ll-btn" disabled={(matrixPage + 1) * MATRIX_PAGE >= filteredRows.length} onClick={() => setMatrixPage((p) => p + 1)}>Next</button>
                </div>
              </div>
            )}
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
                      <div style={{ fontSize: 14, fontWeight: 800, marginTop: 3 }}>{formatNumber(lg.pv || 0)} PV</div>
                      <div style={{ fontSize: 11, color: COLORS.mu, marginTop: 1 }}>
                        {lg.head_name ? `${lg.head_name} • ` : ''}₹ {formatNumber(lg.repurchase_amt || 0)}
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
                  href={`https://wa.me/${memberPhone}?text=${encodeURIComponent(`Namaste ${selectedMember.name} ji! Connecting regarding your RCM business updates.`)}`}>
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