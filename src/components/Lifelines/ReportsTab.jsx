import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Sparkles,
  Repeat,
  UserX,
  UserCheck,
  ShieldAlert,
  WifiOff,
  Bell,
  BellOff,
  X,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  CheckCheck,
  Trash2,
  ArrowLeft,
  TrendingUp,
  Crown,
  Trophy
} from 'lucide-react';
import './ReportsTab.css';

/* ------------------------------------------------------------------ */
/* Constants & pure helpers                                            */
/* ------------------------------------------------------------------ */

const BATCH_SIZE = 50;
const CRAWL_POLL_MS = 25000;
const SCREEN_MODES = ['active', 'inactive', 'terminated'];
const NOTIF_STORAGE_PREFIX = 'rcm_purchase_notifs_v2_';
const MAX_NOTIFS = 120;
const NOTIF_PAGE = 40;
const TAG_PRIORITY = { NEW: 0, REPEAT: 1, UPDATED: 2 };

const isServerQueryText = (q) =>
  /(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q);

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const getCurrentMonthKey = () => {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
};

const pad2 = (n) => String(n).padStart(2, '0');

const getTodayKeyIst = () => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
};

const getYesterdayKey = (todayKey) => {
  const d = new Date(`${todayKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const formatAlertDate = (isoDateStr) => {
  const dt = new Date(`${isoDateStr}T00:00:00`);
  return !Number.isNaN(dt.getTime())
    ? dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : isoDateStr;
};

const timeAgo = (iso) => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
};

const initialsOf = (name, id) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return String(id || '#').slice(-2);
  const first = parts[0][0] || '';
  const second = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return `${first}${second}`.toUpperCase();
};

const monthLabel = (key, opts = { month: 'short', year: 'numeric' }) => {
  const y = Number(String(key).slice(0, 4));
  const m = Number(String(key).slice(4, 6));
  if (!y || !m) return String(key);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', opts);
};

const pickMonthMapVal = (map, key) => {
  if (!map || typeof map !== 'object' || !key) return undefined;
  const cleanKey = String(key).trim();
  if (map[cleanKey] !== undefined && map[cleanKey] !== null) return map[cleanKey];
  const foundKey = Object.keys(map).find((k) => k.startsWith(cleanKey));
  return foundKey !== undefined ? map[foundKey] : undefined;
};

const getRowSelectedPv = (row, preferredMonth, fallbackMonth, currentMonthKey) => {
  if (!row) return 0;
  const map = row.monthly_pv && typeof row.monthly_pv === 'object' ? row.monthly_pv : null;
  const cleanPreferred = String(preferredMonth || '').trim();
  const isLiveMonth = !cleanPreferred || cleanPreferred === currentMonthKey;

  let basePv = 0;
  if (cleanPreferred && map) {
    const pVal = pickMonthMapVal(map, cleanPreferred);
    if (pVal !== undefined && pVal !== null) {
      const numVal = toNum(pVal);
      if (!isLiveMonth) {
        basePv = numVal;
      } else {
        const liveVal = toNum(row.current_month_pv ?? row.pv ?? row.self_pv ?? row.month_pv ?? 0);
        basePv = numVal > 0 ? numVal : liveVal;
      }
    }
  }

  if (!basePv) {
    if (isLiveMonth) {
      basePv = toNum(row.current_month_pv ?? row.pv ?? row.self_pv ?? row.month_pv ?? 0);
    } else if (fallbackMonth && cleanPreferred === String(fallbackMonth).trim() && map) {
      const fVal = pickMonthMapVal(map, fallbackMonth);
      basePv = fVal !== undefined && fVal !== null ? toNum(fVal) : 0;
    } else {
      basePv = toNum(row.month_pv ?? row.current_month_pv ?? row.pv ?? row.self_pv ?? 0);
    }
  }

  const isRepeat = Boolean(row.isRepeatPurchase || row.is_repeat_purchase);
  const addedPv = isRepeat ? Math.max(0, toNum(row.added_pv ?? 0)) : 0;
  return Math.round((basePv + addedPv) * 100) / 100;
};

const getRowSelectedAmt = (row, preferredMonth, fallbackMonth, currentMonthKey) => {
  if (!row) return 0;
  const map =
    row.monthly_purchase_amt && typeof row.monthly_purchase_amt === 'object'
      ? row.monthly_purchase_amt
      : null;
  const cleanPreferred = String(preferredMonth || '').trim();
  const isLiveMonth = !cleanPreferred || cleanPreferred === currentMonthKey;

  if (cleanPreferred && map) {
    const pVal = pickMonthMapVal(map, cleanPreferred);
    if (pVal !== undefined && pVal !== null) {
      const numVal = toNum(pVal);
      if (!isLiveMonth) return numVal;
      const liveVal = toNum(row.repurchase_amt ?? row.purchase_amt ?? row.amt ?? 0);
      return numVal > 0 ? numVal : liveVal;
    }
  }

  if (isLiveMonth) {
    return toNum(row.repurchase_amt ?? row.purchase_amt ?? row.amt ?? 0);
  }

  if (fallbackMonth && cleanPreferred === String(fallbackMonth).trim() && map) {
    const fVal = pickMonthMapVal(map, fallbackMonth);
    if (fVal !== undefined && fVal !== null) return toNum(fVal);
  }

  return toNum(row.repurchase_amt ?? row.purchase_amt ?? row.amt ?? 0);
};

const matchesLeg = (row, letter) => {
  const target = String(letter || '').replace(/^leg\s*/i, '').trim().toUpperCase();
  const rowLeg = String(row?.leg_type || row?.leg_letter || row?.root_leg || '')
    .replace(/^leg\s*/i, '')
    .trim()
    .toUpperCase();
  return rowLeg === target;
};

const isTerminatedRow = (row) => {
  if (!row) return false;
  if (Number(row.status) === 0 || String(row.status).trim() === '0') return true;
  const lbl = String(row.statusLabel || '').trim().toUpperCase();
  if (lbl === 'TERMINATED' || lbl === 'TERMINATE') return true;
  const kyc = String(row.kyc_status || '').trim().toUpperCase();
  return kyc === 'TERMINATED' || kyc === 'T';
};

const isRepeatPurchaserRow = (row) =>
  Boolean(
    row?.isRepeatPurchase ||
      row?.is_repeat_purchase ||
      toNum(row?.purchaseCountInMonth ?? row?.purchase_count_in_month ?? 0) >= 2
  );

const isNewPurchaserRow = (row) => {
  if (!row || isTerminatedRow(row)) return false;
  if (isRepeatPurchaserRow(row)) return false;
  return row.isNewPurchaser === true || row.is_new_purchaser === true;
};

/* ------------------------------------------------------------------ */
/* Small hooks                                                         */
/* ------------------------------------------------------------------ */

function useOverlay(open, onClose) {
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
}

/* ------------------------------------------------------------------ */
/* Leg strip: swipe on mobile, arrows + edge fade on desktop           */
/* ------------------------------------------------------------------ */

const LegStrip = memo(function LegStrip({
  options,
  value,
  onChange,
  formatNumber,
  formatCompactIndian
}) {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ l: false, r: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 4;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge((p) => (p.l === l && p.r === r ? p : { l, r }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      el.removeEventListener('scroll', update);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [update, options.length]);

  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector('[aria-selected="true"]');
    if (!el || !active) return;
    const target = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
    el.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [value]);

  const nudge = (dir) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(220, el.clientWidth * 0.7), behavior: 'smooth' });
  };

  const legCount = Math.max(0, options.length - 1);
  const overflow = edge.l || edge.r;

  return (
    <section className="rp-legs-wrap" aria-label="Filter by leg">
      <div className="rp-section-label">
        <span>Legs</span>
        <b>{legCount}</b>
        {overflow && <em>Swipe to see all</em>}
      </div>
      <div className={`rp-strip${edge.l ? ' fade-l' : ''}${edge.r ? ' fade-r' : ''}`}>
        {edge.l && (
          <button type="button" className="rp-strip-arrow l" onClick={() => nudge(-1)} aria-label="Scroll legs left">
            <ChevronLeft size={16} />
          </button>
        )}
        <div className="rp-legs" ref={ref} role="tablist">
          {options.map((o) => (
            <button
              key={o.leg}
              type="button"
              role="tab"
              aria-selected={value === o.leg}
              className={`rp-leg${value === o.leg ? ' on' : ''}`}
              title={`${o.label} • ${formatNumber(o.pv)} PV • ₹ ${formatNumber(o.amt)} • ${formatNumber(o.count)} members`}
              onClick={() => onChange(o.leg)}
            >
              <span className="rp-leg-top">
                <span className="lname">{o.label}</span>
                <span className="cnt">{formatNumber(o.count)}</span>
              </span>
              <span className="rp-leg-metrics">
                <span className="lpv">{formatCompactIndian(o.pv)} PV</span>
                <span className="lamt">₹{formatCompactIndian(o.amt)}</span>
              </span>
            </button>
          ))}
        </div>
        {edge.r && (
          <button type="button" className="rp-strip-arrow r" onClick={() => nudge(1)} aria-label="Scroll legs right">
            <ChevronRight size={16} />
          </button>
        )}
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ */
/* Month sheet: bottom sheet on phones, centred dialog on desktop      */
/* ------------------------------------------------------------------ */

const MonthSheet = memo(function MonthSheet({ open, options, selectedKey, onPick, onClose }) {
  useOverlay(open, onClose);
  const groups = useMemo(() => {
    const map = new Map();
    for (const o of options) {
      if (!map.has(o.year)) map.set(o.year, []);
      map.get(o.year).push(o);
    }
    return [...map.entries()];
  }, [options]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="rp-portal rp-sheet-backdrop" onClick={onClose}>
      <div
        className="rp-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Select month"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rp-sheet-grip" aria-hidden="true" />
        <div className="rp-sheet-head">
          <div>
            <h4>Select month</h4>
            <p>Live month updates automatically. Closed months show final data.</p>
          </div>
          <button type="button" className="rp-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="rp-sheet-body">
          {groups.map(([year, list]) => (
            <div key={year} className="rp-year">
              <div className="rp-year-label">{year}</div>
              <div className="rp-month-grid">
                {list.map((o) => {
                  const on = o.key === selectedKey;
                  return (
                    <button
                      key={o.key}
                      type="button"
                      className={`rp-mcell${on ? ' on' : ''} t-${o.tag.toLowerCase()}`}
                      onClick={() => onPick(o)}
                      aria-pressed={on}
                    >
                      <b>{o.short}</b>
                      <small>{o.tag}</small>
                      {on && <Check size={13} className="rp-mcell-check" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
});

/* ------------------------------------------------------------------ */
/* Notification centre: full screen, Instagram-style                   */
/* ------------------------------------------------------------------ */

const NOTIF_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'NEW', label: 'New' },
  { id: 'REPEAT', label: '2nd+' },
  { id: 'UPDATED', label: 'Updated' }
];

const NOTIF_TEXT = {
  NEW: 'made a first purchase',
  REPEAT: 'made a 2nd+ purchase',
  UPDATED: 'increased their purchase'
};

const NotificationCenter = memo(function NotificationCenter({
  open,
  items,
  onClose,
  onOpenMember,
  onMarkAllRead,
  onClear,
  formatNumber,
  formatCompactIndian
}) {
  const [filter, setFilter] = useState('ALL');
  const [visible, setVisible] = useState(NOTIF_PAGE);
  const [confirmClear, setConfirmClear] = useState(false);
  const sentinelRef = useRef(null);
  useOverlay(open, onClose);

  useEffect(() => {
    if (open) {
      setFilter('ALL');
      setVisible(NOTIF_PAGE);
      setConfirmClear(false);
    }
  }, [open]);

  useEffect(() => {
    setVisible(NOTIF_PAGE);
  }, [filter]);

  const counts = useMemo(() => {
    const c = { ALL: items.length, NEW: 0, REPEAT: 0, UPDATED: 0 };
    for (const n of items) if (c[n.tagType] !== undefined) c[n.tagType] += 1;
    return c;
  }, [items]);

  const unread = useMemo(() => items.filter((n) => n.read === false).length, [items]);

  const filtered = useMemo(() => {
    const list = filter === 'ALL' ? items : items.filter((n) => n.tagType === filter);
    return [...list].sort((a, b) => {
      if (a.eventDateKey !== b.eventDateKey) return a.eventDateKey < b.eventDateKey ? 1 : -1;
      const pa = TAG_PRIORITY[a.tagType] ?? 3;
      const pb = TAG_PRIORITY[b.tagType] ?? 3;
      if (pa !== pb) return pa - pb;
      return String(b.recordedAt).localeCompare(String(a.recordedAt));
    });
  }, [items, filter]);

  const sections = useMemo(() => {
    const todayKey = getTodayKeyIst();
    const yKey = getYesterdayKey(todayKey);
    const out = [];
    let left = visible;
    for (const n of filtered) {
      if (left <= 0) break;
      const title =
        n.eventDateKey === todayKey ? 'Today' : n.eventDateKey === yKey ? 'Yesterday' : formatAlertDate(n.eventDateKey);
      let sec = out[out.length - 1];
      if (!sec || sec.title !== title) {
        sec = { title, list: [] };
        out.push(sec);
      }
      sec.list.push(n);
      left -= 1;
    }
    return out;
  }, [filtered, visible]);

  const hasMore = filtered.length > visible;

  useEffect(() => {
    if (!open || !hasMore) return undefined;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setVisible((v) => v + NOTIF_PAGE);
      },
      { rootMargin: '240px 0px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [open, hasMore, visible]);

  if (!open || typeof document === 'undefined') return null;

  const openItem = (n) => {
    onOpenMember?.(n.rawRow || { buyer_id: n.buyer_id, name: n.name });
    onClose();
  };

  return createPortal(
    <div className="rp-portal rp-nc" role="dialog" aria-modal="true" aria-label="Purchase alerts">
      <div className="rp-nc-shell">
        <header className="rp-nc-head">
          <button type="button" className="rp-icon-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={18} />
          </button>
          <div className="rp-nc-title">
            <h4>Purchase alerts</h4>
            <p>
              {unread > 0 ? `${formatNumber(unread)} unread` : 'You are all caught up'}
              {' · '}
              {formatNumber(items.length)} total
            </p>
          </div>
          <div className="rp-nc-actions">
            <button
              type="button"
              className="rp-icon-btn"
              onClick={onMarkAllRead}
              disabled={unread === 0}
              aria-label="Mark all as read"
              title="Mark all as read"
            >
              <CheckCheck size={17} />
            </button>
            <button
              type="button"
              className="rp-icon-btn"
              onClick={() => setConfirmClear(true)}
              disabled={items.length === 0}
              aria-label="Clear all alerts"
              title="Clear all"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </header>

        {confirmClear && (
          <div className="rp-nc-confirm" role="alertdialog">
            <span>Clear all {formatNumber(items.length)} alerts?</span>
            <div>
              <button type="button" className="rp-btn ghost" onClick={() => setConfirmClear(false)}>
                Keep
              </button>
              <button
                type="button"
                className="rp-btn danger"
                onClick={() => {
                  onClear();
                  setConfirmClear(false);
                }}
              >
                Clear all
              </button>
            </div>
          </div>
        )}

        <div className="rp-nc-filters" role="tablist" aria-label="Filter alerts">
          {NOTIF_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`rp-chip${filter === f.id ? ' on' : ''} c-${f.id.toLowerCase()}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              <small>{formatNumber(counts[f.id])}</small>
            </button>
          ))}
        </div>

        <div className="rp-nc-scroll">
          {sections.length === 0 ? (
            <div className="rp-nc-empty">
              <span className="rp-nc-empty-ic">
                <BellOff size={26} />
              </span>
              <h5>No alerts yet</h5>
              <p>
                New and repeat purchases in the live month show up here the moment your group updates. New buyers
                are listed first.
              </p>
            </div>
          ) : (
            sections.map((sec) => (
              <section key={sec.title} className="rp-nc-sec">
                <h6>{sec.title}</h6>
                {sec.list.map((n) => {
                  const tag = n.tagType || 'UPDATED';
                  return (
                    <div
                      key={n.id}
                      className={`rp-nc-item tag-${tag.toLowerCase()}${n.read === false ? ' unread' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => openItem(n)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openItem(n);
                        }
                      }}
                    >
                      <span className="rp-ring">
                        <span className="rp-avatar sm">{initialsOf(n.name, n.buyer_id)}</span>
                        <span className="rp-ring-ic">
                          {tag === 'NEW' ? <Sparkles size={10} /> : tag === 'REPEAT' ? <Repeat size={10} /> : <TrendingUp size={10} />}
                        </span>
                      </span>
                      <span className="rp-nc-body">
                        <span className="rp-nc-line">
                          <b>{n.name}</b> {NOTIF_TEXT[tag] || NOTIF_TEXT.UPDATED}
                        </span>
                        <span className="rp-nc-sub">
                          <span>ID {n.buyer_id}</span>
                          {n.leg && <span className="lg">{n.leg}</span>}
                          {n.district && <span className="dist">{n.district}</span>}
                          <span className="when">
                            <Calendar size={10} /> {timeAgo(n.recordedAt)}
                          </span>
                        </span>
                      </span>
                      <span className="rp-nc-amt">
                        <b>{formatCompactIndian(n.pv)} PV</b>
                        <small>₹{formatCompactIndian(n.amt)}</small>
                      </span>
                      {n.read === false && <span className="rp-dot" aria-label="Unread" />}
                    </div>
                  );
                })}
              </section>
            ))
          )}
          {hasMore && (
            <div ref={sentinelRef} className="rp-more">
              <span className="rp-spin sm" />
              <span>Loading older alerts…</span>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
});

/* ------------------------------------------------------------------ */
/* Row                                                                 */
/* ------------------------------------------------------------------ */

const ReportRow = memo(function ReportRow({
  item,
  rank,
  screenMode,
  showFlag,
  isTop10,
  onOpen,
  formatNumber,
  formatCompactIndian
}) {
  const { row, pv, amt, isNew, isRepeat } = item;
  const prevPv = toNum(row?.previous_pv ?? 0);
  const addedPv = toNum(row?.added_pv ?? 0);
  const active = screenMode === 'active';
  const isPodium = isTop10 && rank <= 3;
  const tone =
    screenMode === 'terminated' ? 'term' : screenMode === 'inactive' ? 'idle' : isRepeat ? 'repeat' : isNew ? 'new' : 'base';
  const legLetter = String(row?.leg_letter || row?.root_leg || row?.leg_type || '')
    .replace(/^leg\s*/i, '')
    .trim()
    .toUpperCase()
    .slice(0, 2);

  const rowClasses = [
    'rp-row',
    `tone-${tone}`,
    isTop10 ? 'is-top10' : '',
    isPodium ? `is-podium podium-${rank}` : isTop10 ? 'is-top10-club' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const rankClasses = [
    'rp-rank',
    active && rank <= 3 ? `top top-${rank}` : '',
    isTop10 && rank > 3 ? 'top10-num' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      role="button"
      tabIndex={0}
      onClick={() => onOpen?.(row)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen?.(row);
        }
      }}
    >
      {/* serial number for every member; crown/medals for Top 3 and gold pill for Top 4-10 */}
      <span className={rankClasses}>
        {active && rank === 1 && <Crown size={10} strokeWidth={2.6} className="rp-crown" aria-hidden="true" />}
        <span>{rank}</span>
      </span>

      {/* leg flag: shown ONLY when viewing "All legs" (mixed members); hidden when a specific leg is selected */}
      {showFlag &&
        (legLetter ? (
          <span className="rp-flag" aria-label={`Leg ${legLetter}`} style={{ '--d': `${(rank % 5) * -0.45}s` }}>
            <span className="rp-flag-cloth">
              <b>LEG</b>
              <i>{legLetter}</i>
            </span>
          </span>
        ) : (
          <span className="rp-flag empty" aria-hidden="true" />
        ))}

      <div className="rp-row-body">
        <div className="rp-row-top">
          <span className="rp-nm-text" title={row.name}>
            {row.name || `Associate #${row.buyer_id}`}
          </span>
          {isTop10 && (
            <span className={`rp-badge top10${rank === 1 ? ' champion' : ''}`}>
              <Trophy size={9} /> {rank === 1 ? 'TOP #1' : 'TOP 10'}
            </span>
          )}
          {active && isNew && (
            <span className="rp-badge new">
              <Sparkles size={10} /> NEW
            </span>
          )}
          {active && isRepeat && (
            <span className="rp-badge repeat">
              <Repeat size={10} /> 2ND+
            </span>
          )}
          {screenMode === 'inactive' && <span className="rp-badge idle">NO PURCHASE</span>}
          {screenMode === 'terminated' && <span className="rp-badge term">TERMINATED</span>}
        </div>
        <div className="rp-meta">
          <span>ID {row.buyer_id}</span>
          {row.district && <span className="dist">{row.district}</span>}
          {active && isRepeat && prevPv > 0 && addedPv > 0 && (
            <span className="rp-plus">
              {formatNumber(prevPv)} + {formatNumber(addedPv)} PV
            </span>
          )}
        </div>
      </div>

      {active ? (
        <div className="rp-main" title={`${formatNumber(pv)} PV • ₹ ${formatNumber(amt)}`}>
          <div className="pv">
            {formatCompactIndian(pv, { compactFrom: 1e7 })}
            <small>PV</small>
          </div>
          <div className="amt">₹ {formatCompactIndian(amt, { compactFrom: 1e7 })}</div>
        </div>
      ) : (
        <ChevronRight size={16} className="rp-go" />
      )}
    </div>
  );
});

/* ------------------------------------------------------------------ */
/* Main component (props are unchanged, so it is a drop-in)            */
/* ------------------------------------------------------------------ */

export default function ReportsTab({
  buyerId,
  monthKey,
  setSelectedYear,
  setSelectedMonth,
  directLegs = [],
  totalNetworkPv = 0,
  totalTeamRepurchaseAmt = 0,
  activeCount = 0,
  inactiveCount = 0,
  terminatedCount = 0,
  availableMonthKeys = [],
  crawlRunning = false,
  apiRoot = '/api',
  getToken,
  formatNumber,
  formatCompactIndian,
  formatMonthKeyLabel,
  onOpenMember,
  onSessionExpired
}) {
  const [rows, setRows] = useState([]);
  const [searchMatches, setSearchMatches] = useState(null);
  const [searchingTree, setSearchingTree] = useState(false);
  const [totalServerCount, setTotalServerCount] = useState(0);
  const [serverHasMore, setServerHasMore] = useState(true);
  const [months, setMonths] = useState([]);
  const [serverAvailKeys, setServerAvailKeys] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [connectionBroken, setConnectionBroken] = useState(false);
  const [screenMode, setScreenMode] = useState('active');
  const [legFilter, setLegFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [serverQuery, setServerQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [monthOpen, setMonthOpen] = useState(false);
  const [savedNotifs, setSavedNotifs] = useState([]);
  // Re-evaluated every minute so the "Live" month rolls over on its own (e.g. 1 Jan).
  const [currentMonthKey, setCurrentMonthKey] = useState(getCurrentMonthKey);

  const modeCacheRef = useRef(new Map());
  const reqRef = useRef(0);
  const searchReqRef = useRef(0);
  const abortRef = useRef(null);
  const searchAbortRef = useRef(null);
  const prevCrawlRunningRef = useRef(crawlRunning);
  const swipeRef = useRef({ x: 0, y: 0, active: false });
  const sentinelRef = useRef(null);
  const rowsLenRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const rootRef = useRef(null);

  // "Wind" on scroll: flags flutter harder while the page is moving.
  // Toggles a class directly on the root, so scrolling never re-renders the list.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let calmTimer = null;
    const onScroll = () => {
      const el = rootRef.current;
      if (!el) return;
      if (!el.classList.contains('windy')) el.classList.add('windy');
      clearTimeout(calmTimer);
      calmTimer = setTimeout(() => el.classList.remove('windy'), 450);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(calmTimer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Notification bookkeeping (refs, so no stale closures or side effects inside state updaters)
  const notifsRef = useRef([]);
  const snapRef = useRef(new Map());
  const alertKeysRef = useRef(new Set());
  const lastFetchKindRef = useRef('first'); // 'first' | 'poll' | 'append'

  useEffect(() => {
    rowsLenRef.current = rows.length;
  }, [rows.length]);

  useEffect(() => {
    loadingMoreRef.current = loadingMore;
  }, [loadingMore]);

  useEffect(() => {
    const tick = () =>
      setCurrentMonthKey((prev) => {
        const next = getCurrentMonthKey();
        return next === prev ? prev : next;
      });
    const id = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  /* ---------------- persistent notification history ---------------- */

  useEffect(() => {
    snapRef.current = new Map();
    alertKeysRef.current = new Set();
    let list = [];
    if (buyerId && typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(`${NOTIF_STORAGE_PREFIX}${buyerId}`);
        const parsed = raw ? JSON.parse(raw) : [];
        list = Array.isArray(parsed) ? parsed : [];
      } catch {
        list = [];
      }
    }
    for (const n of list) if (n?.key) alertKeysRef.current.add(n.key);
    notifsRef.current = list;
    setSavedNotifs(list);
  }, [buyerId]);

  const commitNotifs = useCallback(
    (next) => {
      const list = next.slice(0, MAX_NOTIFS);
      notifsRef.current = list;
      setSavedNotifs(list);
      if (!buyerId || typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(`${NOTIF_STORAGE_PREFIX}${buyerId}`, JSON.stringify(list));
      } catch {
        // storage full or blocked: keep working in memory
      }
    },
    [buyerId]
  );

  const unreadCount = useMemo(() => savedNotifs.filter((n) => n.read === false).length, [savedNotifs]);

  const markAllRead = useCallback(() => {
    if (!notifsRef.current.some((n) => n.read === false)) return;
    commitNotifs(notifsRef.current.map((n) => (n.read === false ? { ...n, read: true } : n)));
  }, [commitNotifs]);

  const clearNotifs = useCallback(() => commitNotifs([]), [commitNotifs]);

  const closeNotif = useCallback(() => {
    setNotifOpen(false);
    markAllRead();
  }, [markAllRead]);

  const closeMonth = useCallback(() => setMonthOpen(false), []);

  /* ---------------- search ---------------- */

  useEffect(() => {
    const q = searchInput.trim();
    const t = setTimeout(() => setServerQuery(isServerQueryText(q) ? q : ''), 220);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const q = searchInput.trim();
    if (!buyerId || !q || isServerQueryText(q) || q.length < 2) {
      setSearchMatches(null);
      setSearchingTree(false);
      return undefined;
    }

    if (searchAbortRef.current) searchAbortRef.current.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const sid = ++searchReqRef.current;

    const timer = setTimeout(async () => {
      setSearchingTree(true);
      try {
        const cleanRoot = String(apiRoot || '/api').replace(/\/+$/, '');
        const token = typeof getToken === 'function' ? getToken() : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
          headers['x-lifelines-token'] = token;
          headers.Authorization = `Bearer ${token}`;
        }
        const params = new URLSearchParams({ buyerId: String(buyerId), q, limit: '40' });
        if (monthKey) params.set('monthKey', String(monthKey).trim());

        const res = await fetch(`${cleanRoot}/lifelines/search?${params.toString()}`, {
          method: 'GET',
          headers,
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal
        });
        if (sid !== searchReqRef.current) return;
        const json = await res.json().catch(() => null);
        if (sid !== searchReqRef.current) return;
        if (json?.success && Array.isArray(json.data)) setSearchMatches(json.data);
      } catch (err) {
        if (err?.name === 'AbortError') return;
      } finally {
        if (sid === searchReqRef.current) setSearchingTree(false);
      }
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, buyerId, monthKey, apiRoot, getToken]);

  /* ---------------- data loading ---------------- */

  const effectiveServerQuery = useMemo(() => {
    if (screenMode === 'terminated') return 'terminated';
    if (screenMode === 'inactive') return 'inactive';
    return serverQuery || 'all';
  }, [screenMode, serverQuery]);

  const cacheBucketKey = useMemo(() => {
    const leg = legFilter && legFilter !== 'all' ? String(legFilter).trim().toUpperCase() : 'ALL';
    return `${buyerId}|${monthKey || ''}|${leg}|${effectiveServerQuery}`;
  }, [buyerId, monthKey, legFilter, effectiveServerQuery]);

  const loadMatrix = useCallback(
    async ({ pageNum = 1, append = false, silent = false } = {}) => {
      if (!buyerId) {
        setRows([]);
        setTotalServerCount(0);
        setServerHasMore(false);
        setMonths([]);
        setServerAvailKeys([]);
        setFetchError('');
        setConnectionBroken(false);
        return;
      }

      const cleanRoot = String(apiRoot || '/api').replace(/\/+$/, '');
      const cleanMonth = String(monthKey || '').trim();
      const activeLegParam = legFilter && legFilter !== 'all' ? String(legFilter).trim().toUpperCase() : '';
      const bucketKey = `${buyerId}|${cleanMonth}|${activeLegParam || 'ALL'}|${effectiveServerQuery}`;

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const rid = ++reqRef.current;
      const hasCached = !append && modeCacheRef.current.has(bucketKey);

      if (!silent && !hasCached) {
        if (append) setLoadingMore(true);
        else setLoading(true);
        setFetchError('');
      } else if (append) {
        setLoadingMore(true);
      }

      try {
        const token = typeof getToken === 'function' ? getToken() : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
          headers['x-lifelines-token'] = token;
          headers.Authorization = `Bearer ${token}`;
        }

        const params = {
          buyerId: String(buyerId),
          query: effectiveServerQuery,
          page: String(pageNum),
          limit: String(BATCH_SIZE)
        };
        if (cleanMonth) params.monthKey = cleanMonth;
        if (activeLegParam) params.leg = activeLegParam;

        const qs = new URLSearchParams(params);
        const res = await fetch(`${cleanRoot}/lifelines/assistant-query?${qs.toString()}`, {
          method: 'GET',
          headers,
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal
        });

        if (rid !== reqRef.current) return;

        if (res.status === 401) {
          onSessionExpired?.();
          return;
        }

        const json = await res.json().catch(() => null);
        if (rid !== reqRef.current) return;

        if (!res.ok) {
          if (!silent && !hasCached) {
            if (!append) setRows([]);
            setFetchError(json?.message || `Unable to load live report (${res.status}).`);
          }
          return;
        }

        setConnectionBroken(false);
        if (json?.success && Array.isArray(json.data)) {
          const srvCount = toNum(json.count ?? json.total ?? json.data.length);
          const nextHasMore =
            typeof json.hasMore === 'boolean'
              ? json.hasMore && json.data.length > 0
              : json.data.length >= BATCH_SIZE;
          setServerHasMore(nextHasMore);

          // Tells the alert scanner where these rows came from (see scanner effect below)
          lastFetchKindRef.current = append ? 'append' : silent ? 'poll' : 'first';

          setRows((prev) => {
            const nextRows = !append
              ? json.data
              : (() => {
                  const seen = new Set(prev.map((x) => String(x.buyer_id)));
                  const merged = [...prev];
                  for (const item of json.data) {
                    if (!seen.has(String(item.buyer_id))) {
                      seen.add(String(item.buyer_id));
                      merged.push(item);
                    }
                  }
                  return merged;
                })();

            modeCacheRef.current.set(bucketKey, {
              rows: nextRows,
              count: srvCount,
              hasMore: nextHasMore,
              at: Date.now()
            });
            return nextRows;
          });
          setTotalServerCount(srvCount);
          setFetchError('');
          if (Array.isArray(json.months) && json.months.length > 0) setMonths(json.months);
          if (Array.isArray(json.availableMonthKeys)) setServerAvailKeys(json.availableMonthKeys);
        } else if (!silent && !append && !hasCached) {
          setRows([]);
          setServerHasMore(false);
        }
      } catch (e) {
        if (e?.name === 'AbortError') return;
        if (rid === reqRef.current) {
          setConnectionBroken(true);
          setServerHasMore(false);
          if (!silent && !hasCached) {
            if (!append) setRows([]);
            setFetchError('Could not reach the server. Check your connection and tap Retry.');
          }
        }
      } finally {
        if (rid === reqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [buyerId, monthKey, legFilter, effectiveServerQuery, apiRoot, getToken, onSessionExpired]
  );

  useEffect(() => {
    setConnectionBroken(false);
    const cached = modeCacheRef.current.get(cacheBucketKey);
    if (cached && Array.isArray(cached.rows) && cached.rows.length > 0) {
      lastFetchKindRef.current = 'first';
      setRows(cached.rows);
      setTotalServerCount(cached.count || cached.rows.length);
      setServerHasMore(typeof cached.hasMore === 'boolean' ? cached.hasMore : true);
      setFetchError('');
      setLoading(false);
      loadMatrix({ pageNum: 1, append: false, silent: true });
    } else {
      setRows([]);
      setServerHasMore(true);
      loadMatrix({ pageNum: 1, append: false, silent: false });
    }
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [cacheBucketKey, loadMatrix]);

  useEffect(() => {
    const wasRunning = prevCrawlRunningRef.current;
    prevCrawlRunningRef.current = crawlRunning;

    if (wasRunning && !crawlRunning && buyerId && !connectionBroken) {
      loadMatrix({ pageNum: 1, append: false, silent: true });
    }
    if (!crawlRunning || !buyerId || connectionBroken) return undefined;

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return; // no wasted calls in background tabs
      loadMatrix({ pageNum: 1, append: false, silent: true });
    }, CRAWL_POLL_MS);
    return () => clearInterval(timer);
  }, [crawlRunning, buyerId, connectionBroken, loadMatrix]);

  /* ---------------- months ---------------- */

  const monthOptions = useMemo(() => {
    const set = new Set(
      [
        ...(Array.isArray(availableMonthKeys) ? availableMonthKeys : []),
        ...(Array.isArray(serverAvailKeys) ? serverAvailKeys : []),
        currentMonthKey,
        monthKey
      ]
        .map((k) => String(k || '').replace(/\D/g, '').slice(0, 6))
        .filter((k) => /^\d{6}$/.test(k))
    );
    return [...set]
      .sort()
      .reverse()
      .slice(0, 36)
      .map((key) => ({
        key,
        year: key.slice(0, 4),
        month: key.slice(4, 6),
        short: monthLabel(key, { month: 'short' }),
        label: monthLabel(key),
        tag: key === currentMonthKey ? 'Live' : key > currentMonthKey ? 'Upcoming' : 'Closed'
      }));
  }, [availableMonthKeys, serverAvailKeys, currentMonthKey, monthKey]);

  const selectedIdx = monthOptions.findIndex((o) => o.key === String(monthKey || ''));
  const selectedOpt = selectedIdx >= 0 ? monthOptions[selectedIdx] : null;
  const olderOpt = selectedIdx >= 0 ? monthOptions[selectedIdx + 1] : null;
  const newerOpt = selectedIdx > 0 ? monthOptions[selectedIdx - 1] : null;

  const pickMonth = useCallback(
    (opt) => {
      if (!opt) return;
      setSelectedYear(opt.year);
      setSelectedMonth(opt.month);
      setMonthOpen(false);
    },
    [setSelectedYear, setSelectedMonth]
  );

  const shiftScreenMode = useCallback((delta) => {
    setScreenMode((prev) => {
      const idx = SCREEN_MODES.indexOf(prev);
      return SCREEN_MODES[Math.max(0, Math.min(SCREEN_MODES.length - 1, idx + delta))];
    });
  }, []);

  const primaryMonth = months[0] || '';
  const effectiveMonth = String(monthKey || primaryMonth || '');

  /* ---------------- alert scanner ----------------
   * Only scans the live month, "Active" tab, "All" legs, no search. Otherwise every
   * filter change or next page would look like a "new purchase".
   * - Brand-new buyers only alert on background refreshes (never on first load / paging)
   *   and only if the server flags them new or repeat.
   * - Each (month, buyer, type, PV) alerts once, even after reload.
   */
  useEffect(() => {
    if (!buyerId || rows.length === 0) return;
    const live = effectiveMonth === currentMonthKey;
    if (!live || screenMode !== 'active' || legFilter !== 'all' || effectiveServerQuery !== 'all') return;

    const kind = lastFetchKindRef.current;
    const baselineReady = snapRef.current.size > 0;
    const todayKey = getTodayKeyIst();
    const nowIso = new Date().toISOString();
    const fresh = [];

    for (const r of rows) {
      if (isTerminatedRow(r)) continue;
      const pv = getRowSelectedPv(r, effectiveMonth, primaryMonth, currentMonthKey);
      const amt = getRowSelectedAmt(r, effectiveMonth, primaryMonth, currentMonthKey);
      if (pv <= 0 && amt <= 0) continue;

      const idStr = String(r.buyer_id);
      const snapKey = `${currentMonthKey}|${idStr}`;
      const prev = snapRef.current.get(snapKey);
      const isRepeat = isRepeatPurchaserRow(r);
      const isNew = isNewPurchaserRow(r);
      snapRef.current.set(snapKey, { pv, isRepeat });

      let fire = false;
      if (prev) {
        fire = pv > prev.pv + 0.01 || (!prev.isRepeat && isRepeat);
      } else {
        fire = baselineReady && kind === 'poll' && (isNew || isRepeat);
      }
      if (!fire) continue;

      const tagType = isRepeat ? 'REPEAT' : isNew ? 'NEW' : 'UPDATED';
      const key = `${currentMonthKey}|${idStr}|${tagType}|${Math.round(pv)}`;
      if (alertKeysRef.current.has(key)) continue;
      alertKeysRef.current.add(key);

      fresh.push({
        id: `${idStr}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        key,
        buyer_id: r.buyer_id,
        name: r.name || `Associate #${r.buyer_id}`,
        leg: r.leg_type || (r.leg_letter ? `Leg ${r.leg_letter}` : ''),
        district: r.district || '',
        pv,
        amt,
        tagType,
        eventDateKey: todayKey,
        recordedAt: nowIso,
        read: false,
        rawRow: r
      });
    }

    if (fresh.length > 0) commitNotifs([...fresh, ...notifsRef.current]);
  }, [rows, buyerId, effectiveMonth, primaryMonth, currentMonthKey, screenMode, legFilter, effectiveServerQuery, commitNotifs]);

  /* ---------------- derived list ---------------- */

  const sourceRows = Array.isArray(searchMatches) ? searchMatches : rows;

  // PV / amount / flags are computed once per row here (not again inside sort or render)
  const decorated = useMemo(
    () =>
      sourceRows.map((row) => ({
        row,
        term: isTerminatedRow(row),
        pv: getRowSelectedPv(row, effectiveMonth, primaryMonth, currentMonthKey),
        amt: getRowSelectedAmt(row, effectiveMonth, primaryMonth, currentMonthKey),
        isNew: isNewPurchaserRow(row),
        isRepeat: isRepeatPurchaserRow(row)
      })),
    [sourceRows, effectiveMonth, primaryMonth, currentMonthKey]
  );

  const legOptions = useMemo(() => {
    const perLegs = directLegs.map((l, i) => {
      const letter = l.leg || String.fromCharCode(65 + i);
      const officialPv = screenMode === 'active' ? toNum(l.total_leg_subtree_pv ?? l.pv ?? 0) : 0;
      const officialAmt = screenMode === 'active' ? toNum(l.total_leg_repurchase_amt ?? l.repurchase_amt ?? 0) : 0;
      const officialCount =
        screenMode === 'active'
          ? toNum(l.active_purchasers ?? l.active_members ?? 0)
          : screenMode === 'inactive'
            ? toNum(l.inactive_members ?? 0)
            : toNum(l.terminated_members ?? 0);
      return { leg: letter, label: `Leg ${letter}`, count: officialCount, pv: officialPv, amt: officialAmt };
    });

    const legsSumCount = perLegs.reduce((sum, lg) => sum + lg.count, 0);
    const screenTotalCount =
      screenMode === 'active'
        ? Math.max(toNum(activeCount), legsSumCount)
        : screenMode === 'inactive'
          ? legsSumCount > 0 ? legsSumCount : toNum(inactiveCount)
          : legsSumCount > 0 ? legsSumCount : toNum(terminatedCount);

    return [
      {
        leg: 'all',
        label: 'All legs',
        count: screenTotalCount,
        pv: screenMode === 'active' ? toNum(totalNetworkPv) : 0,
        amt: screenMode === 'active' ? toNum(totalTeamRepurchaseAmt) : 0
      },
      ...perLegs
    ];
  }, [directLegs, screenMode, activeCount, inactiveCount, terminatedCount, totalNetworkPv, totalTeamRepurchaseAmt]);

  const viewRows = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    const localSearch = q && !isServerQueryText(q) && !Array.isArray(searchMatches);

    const list = decorated.filter((d) => {
      if (screenMode === 'terminated') {
        if (!d.term) return false;
      } else {
        if (d.term) return false;
        const hasPurchase = d.pv > 0 || d.amt > 0;
        if (screenMode === 'active' ? !hasPurchase : hasPurchase) return false;
      }
      if (legFilter !== 'all' && !matchesLeg(d.row, legFilter)) return false;
      if (localSearch) {
        const r = d.row;
        return `${r.buyer_id} ${r.name || ''} ${r.mobile_no || ''} ${r.district || ''} ${r.leg_type || ''}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });

    return list.sort((a, b) => {
      if (screenMode === 'active') {
        if (b.pv !== a.pv) return b.pv - a.pv;
        return Number(b.isNew) - Number(a.isNew);
      }
      return String(a.row.name || '').localeCompare(String(b.row.name || ''));
    });
  }, [decorated, screenMode, legFilter, searchInput, searchMatches]);

  const activeLegOption = useMemo(
    () => legOptions.find((o) => o.leg === legFilter) || legOptions[0],
    [legOptions, legFilter]
  );

  const hasSearch = Boolean(searchInput.trim());
  const showFlags = legFilter === 'all';
  const showTop10Showcase = !hasSearch && screenMode === 'active' && viewRows.length > 0 && viewRows[0].pv > 0;
  const top10Count = useMemo(
    () => (showTop10Showcase ? viewRows.slice(0, 10).filter((d) => d.pv > 0).length : 0),
    [showTop10Showcase, viewRows]
  );

  const targetMaxRows = Math.max(totalServerCount, activeLegOption?.count || 0);
  const hasMoreFromServer = serverHasMore && !connectionBroken && !hasSearch && rows.length > 0;

  const loadNextPage = useCallback(() => {
    if (loading || loadingMoreRef.current || connectionBroken || !hasMoreFromServer) return;
    const nextPage = Math.floor(rowsLenRef.current / BATCH_SIZE) + 1;
    loadMatrix({ pageNum: nextPage, append: true, silent: false });
  }, [loading, connectionBroken, hasMoreFromServer, loadMatrix]);

  useEffect(() => {
    if (!hasMoreFromServer || connectionBroken) return undefined;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingMoreRef.current) loadNextPage();
      },
      { rootMargin: '240px 0px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasMoreFromServer, connectionBroken, loadNextPage, viewRows.length]);

  const totals = useMemo(() => {
    if (hasSearch) {
      let pv = 0;
      let amt = 0;
      for (const d of viewRows) {
        pv += d.pv;
        amt += d.amt;
      }
      return { pv, amt, buyers: viewRows.length };
    }
    if (activeLegOption) return { pv: activeLegOption.pv, amt: activeLegOption.amt, buyers: activeLegOption.count };
    return { pv: 0, amt: 0, buyers: viewRows.length };
  }, [viewRows, hasSearch, activeLegOption]);

  /* ---------------- touch swipe between tabs ---------------- */

  const onTouchStart = (e) => {
    if (!e.touches?.[0]) return;
    swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true };
  };

  const onTouchEnd = (e) => {
    const s = swipeRef.current;
    if (!s.active || !e.changedTouches?.[0]) return;
    s.active = false;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftScreenMode(dx < 0 ? 1 : -1);
  };

  /* ---------------- render ---------------- */

  const modeMeta = {
    active: { title: 'Active purchasers', sub: 'Members who purchased this month', count: activeCount },
    inactive: { title: 'Inactive members', sub: 'No purchase this month', count: inactiveCount },
    terminated: { title: 'Terminated members', sub: 'Accounts no longer active', count: terminatedCount }
  }[screenMode];

  const selectedLabel = selectedOpt ? selectedOpt.label : formatMonthKeyLabel(monthKey);
  const selectedTag = selectedOpt?.tag || '';
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <div ref={rootRef} className="ll-card ll-sec rp-root" style={{ marginTop: 0 }}>
      <header className="rp-head">
        <h3>{modeMeta.title}</h3>
        <p>{modeMeta.sub}</p>
      </header>

      <div className="rp-seg" role="tablist" aria-label="Report view" style={{ '--i': SCREEN_MODES.indexOf(screenMode) }}>
        <span className="rp-seg-thumb" aria-hidden="true" />
        {[
          { id: 'active', label: 'Active', icon: UserCheck, count: activeCount },
          { id: 'inactive', label: 'Inactive', icon: UserX, count: inactiveCount },
          { id: 'terminated', label: 'Terminated', icon: ShieldAlert, count: terminatedCount }
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={screenMode === t.id}
              aria-label={`${t.label} ${formatNumber(t.count)}`}
              className={`rp-seg-tab ${t.id}${screenMode === t.id ? ' on' : ''}`}
              onClick={() => setScreenMode(t.id)}
            >
              {screenMode === t.id && (
                /* key changes with the tab, so the bounce replays every time */
                <span key={`cnt-${t.id}`} className="rp-seg-count" aria-hidden="true">
                  {formatNumber(t.count)}
                </span>
              )}
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="rp-toolbar">
        <div className="rp-monthctl">
          <button
            type="button"
            className="rp-step"
            disabled={!olderOpt}
            onClick={() => pickMonth(olderOpt)}
            aria-label="Previous month"
          >
            <ChevronLeft size={17} />
          </button>
          <button
            type="button"
            className="rp-monthbtn"
            onClick={() => setMonthOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={monthOpen}
          >
            <Calendar size={15} />
            <b>{selectedLabel}</b>
            {selectedTag && <span className={`rp-tag t-${selectedTag.toLowerCase()}`}>{selectedTag}</span>}
            <ChevronDown size={15} className="rp-caret" />
          </button>
          <button
            type="button"
            className="rp-step"
            disabled={!newerOpt}
            onClick={() => pickMonth(newerOpt)}
            aria-label="Next month"
          >
            <ChevronRight size={17} />
          </button>
        </div>

        <button
          type="button"
          className={`rp-bell${unreadCount > 0 ? ' has-unread' : ''}`}
          onClick={() => setNotifOpen(true)}
          aria-label={unreadCount > 0 ? `${unreadCount} new purchase alerts` : 'Purchase alerts'}
          title="Purchase alerts"
        >
          <Bell size={18} />
          {unreadCount > 0 && <span className="rp-bell-badge">{badgeText}</span>}
        </button>
      </div>

      <LegStrip
        options={legOptions}
        value={legFilter}
        onChange={setLegFilter}
        formatNumber={formatNumber}
        formatCompactIndian={formatCompactIndian}
      />

      <div className="rp-search">
        <Search size={16} />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search by name, ID, mobile or district"
          aria-label="Search members"
        />
        {searchInput && (
          <button type="button" className="rp-search-x" onClick={() => setSearchInput('')} aria-label="Clear search">
            <X size={14} />
          </button>
        )}
      </div>

      <div className="rp-sum">
        <div className="rp-sc hero" title={`${formatNumber(totals.pv)} PV`}>
          <span className="k">Total PV · {formatMonthKeyLabel(monthKey)}</span>
          <span className="v">{formatCompactIndian(totals.pv, { compactFrom: 1e7 })}</span>
        </div>
        <div className="rp-sc">
          <span className="k">
            {screenMode === 'active' ? 'Active buyers' : screenMode === 'inactive' ? 'Inactive' : 'Terminated'}
          </span>
          <span className="v">{formatNumber(totals.buyers)}</span>
        </div>
        <div className="rp-sc" title={`₹ ${formatNumber(totals.amt)}`}>
          <span className="k">Total purchase</span>
          <span className="v">₹ {formatCompactIndian(totals.amt, { compactFrom: 1e7 })}</span>
        </div>
      </div>

      <div className="rp-list" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {(loading || searchingTree) && viewRows.length === 0 ? (
          <div className="rp-empty">
            <span className="rp-spin" />
            <p>{searchingTree ? 'Searching your whole group…' : 'Loading records…'}</p>
          </div>
        ) : fetchError && viewRows.length === 0 ? (
          <div className="rp-empty err">
            <span className="rp-empty-ic">
              <WifiOff size={22} />
            </span>
            <p>{fetchError}</p>
            <button
              type="button"
              className="rp-btn primary"
              onClick={() => {
                setConnectionBroken(false);
                loadMatrix({ pageNum: 1, append: false, silent: false });
              }}
            >
              Retry
            </button>
          </div>
        ) : viewRows.length > 0 ? (
          <>
            {showTop10Showcase && top10Count > 0 && (
              <div className="rp-top10-banner" aria-label={`Top ${top10Count} Purchasers`}>
                <span className="rp-top10-banner-ic">
                  <Trophy size={13} />
                </span>
                <span className="rp-top10-banner-title">Top {top10Count} Purchasers</span>
                <span className="rp-top10-banner-sub">
                  {legFilter === 'all' ? 'Highest in Group' : `Highest in Leg ${legFilter}`}
                </span>
              </div>
            )}

            {viewRows.map((item, i) => {
              const rank = i + 1;
              const isTop10Row = showTop10Showcase && rank <= 10 && item.pv > 0;
              return (
                <React.Fragment key={item.row.buyer_id}>
                  {showTop10Showcase && i === 10 && (
                    <div className="rp-rest-divider" aria-hidden="true">
                      <span>
                        All Purchasers · 11+
                        {totals.buyers > 10 ? ` (${formatNumber(totals.buyers - 10)})` : ''}
                      </span>
                    </div>
                  )}
                  <ReportRow
                    item={item}
                    rank={rank}
                    screenMode={screenMode}
                    showFlag={showFlags}
                    isTop10={isTop10Row}
                    onOpen={onOpenMember}
                    formatNumber={formatNumber}
                    formatCompactIndian={formatCompactIndian}
                  />
                </React.Fragment>
              );
            })}

            {hasMoreFromServer && (
              <div ref={sentinelRef} className="rp-more" aria-live="polite">
                <span className="rp-spin sm" />
                <span>
                  Loaded {formatNumber(rows.length)} of {formatNumber(targetMaxRows)}
                </span>
              </div>
            )}
            {!hasMoreFromServer && viewRows.length > BATCH_SIZE && (
              <div className="rp-more done">All {formatNumber(viewRows.length)} records shown</div>
            )}
          </>
        ) : (
          <div className="rp-empty">
            <p>
              {crawlRunning
                ? 'Your group is still updating…'
                : `No records in ${legFilter === 'all' ? 'any leg' : `Leg ${legFilter}`} for ${formatMonthKeyLabel(monthKey)}.`}
            </p>
          </div>
        )}
      </div>

      <MonthSheet
        open={monthOpen}
        options={monthOptions}
        selectedKey={String(monthKey || '')}
        onPick={pickMonth}
        onClose={closeMonth}
      />

      <NotificationCenter
        open={notifOpen}
        items={savedNotifs}
        onClose={closeNotif}
        onOpenMember={onOpenMember}
        onMarkAllRead={markAllRead}
        onClear={clearNotifs}
        formatNumber={formatNumber}
        formatCompactIndian={formatCompactIndian}
      />
    </div>
  );
}