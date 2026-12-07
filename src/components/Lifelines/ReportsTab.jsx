import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { Search } from 'lucide-react';
import './ReportsTab.css';

const BATCH_SIZE = 50;
const CRAWL_POLL_MS = 25000;

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const pickMonthMapVal = (map, key) => {
  if (!map || typeof map !== 'object' || !key) return undefined;
  if (map[key] !== undefined && map[key] !== null) return map[key];
  const foundKey = Object.keys(map).find((k) => k.startsWith(String(key)));
  return foundKey !== undefined ? map[foundKey] : undefined;
};

const getRowSelectedPv = (row, preferredMonth, fallbackMonth) => {
  if (!row) return 0;
  const map = row.monthly_pv && typeof row.monthly_pv === 'object' ? row.monthly_pv : null;
  const pVal = pickMonthMapVal(map, preferredMonth);
  if (pVal !== undefined && pVal !== null && toNum(pVal) > 0) return toNum(pVal);
  const fVal = pickMonthMapVal(map, fallbackMonth);
  if (fVal !== undefined && fVal !== null && toNum(fVal) > 0) return toNum(fVal);
  return toNum(row.current_month_pv ?? row.pv ?? row.month_pv ?? 0);
};

const getRowSelectedAmt = (row, preferredMonth, fallbackMonth) => {
  if (!row) return 0;
  const map =
    row.monthly_purchase_amt && typeof row.monthly_purchase_amt === 'object'
      ? row.monthly_purchase_amt
      : null;
  const pVal = pickMonthMapVal(map, preferredMonth);
  if (pVal !== undefined && pVal !== null && toNum(pVal) > 0) return toNum(pVal);
  const fVal = pickMonthMapVal(map, fallbackMonth);
  if (fVal !== undefined && fVal !== null && toNum(fVal) > 0) return toNum(fVal);
  return toNum(row.repurchase_amt ?? row.purchase_amt ?? row.amt ?? 0);
};

const matchesLeg = (row, letter) => {
  const target = String(letter || '').replace(/^leg\s*/i, '').trim().toUpperCase();
  const rowLeg = String(row?.leg_type || row?.root_leg || '')
    .replace(/^leg\s*/i, '')
    .trim()
    .toUpperCase();
  return rowLeg === target;
};

const isTerminatedRow = (row) =>
  Number(row?.status) === 0 || String(row?.statusLabel || '').toUpperCase() === 'TERMINATED';

const ReportRow = memo(function ReportRow({ row, pv, amt, rank, onOpen, formatNumber, formatCompactIndian }) {
  return (
    <div
      className="rp-row"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(row)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen(row);
      }}
    >
      <div className="rp-who">
        <div className="rp-rank">{rank}</div>
        <div style={{ minWidth: 0 }}>
          <div className="rp-nm" title={row.name}>
            {row.name || `Associate #${row.buyer_id}`}
          </div>
          <div className="rp-meta">
            <span>ID {row.buyer_id}</span>
            {(row.leg_type || row.root_leg) && (
              <span className="lg">{row.leg_type || row.root_leg}</span>
            )}
            {row.district && <span className="dist">{row.district}</span>}
          </div>
        </div>
      </div>

      <div className="rp-main" title={`${formatNumber(pv)} PV • ₹ ${formatNumber(amt)}`}>
        <div className="pv">
          {formatCompactIndian(pv, { compactFrom: 1e7 })}
          <small>PV</small>
        </div>
        <div className="amt">₹ {formatCompactIndian(amt, { compactFrom: 1e7 })}</div>
      </div>
    </div>
  );
});

export default function ReportsTab({
  buyerId,
  monthKey,
  setSelectedYear,
  setSelectedMonth,
  directLegs = [],
  totalNetworkPv = 0,
  totalTeamRepurchaseAmt = 0,
  activeCount = 0,
  crawlRunning = false,
  apiRoot = '/api',
  getToken,
  formatNumber,
  formatCompactIndian,
  formatMonthKeyLabel,
  colors,
  onOpenMember,
  onSessionExpired
}) {
  const [rows, setRows] = useState([]);
  const [months, setMonths] = useState([]);
  const [loading, setLoading] = useState(false);
  const [legFilter, setLegFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [serverQuery, setServerQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);

  const reqRef = useRef(0);
  const lastFetchKeyRef = useRef('');
  const prevCrawlRunningRef = useRef(crawlRunning);
  const swipeRef = useRef({ x: 0, y: 0, active: false });
  const trackRef = useRef(null);
  const sentinelRef = useRef(null);

  useEffect(() => {
    const q = searchInput.trim();
    const isServerQuery = /(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q);
    const t = setTimeout(() => setServerQuery(isServerQuery ? q : ''), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadMatrix = useCallback(
    async ({ force = false, silent = false } = {}) => {
      if (!buyerId) {
        lastFetchKeyRef.current = '';
        setRows([]);
        setMonths([]);
        return;
      }
      const cleanRoot = String(apiRoot || '/api').replace(/\/+$/, '');
      const cleanMonth = String(monthKey || '').trim();
      const activeLegParam = legFilter && legFilter !== 'all' ? String(legFilter).trim().toUpperCase() : '';
      const fetchKey = `${buyerId}|${cleanMonth}|${activeLegParam || 'ALL'}|${serverQuery || 'all'}|${cleanRoot}`;

      if (!force && lastFetchKeyRef.current === fetchKey) return;
      lastFetchKeyRef.current = fetchKey;

      const rid = ++reqRef.current;
      if (!silent) setLoading(true);

      try {
        const token = typeof getToken === 'function' ? getToken() : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
          headers['x-lifelines-token'] = token;
          headers.Authorization = `Bearer ${token}`;
        }

        const params = {
          buyerId: String(buyerId),
          query: serverQuery || 'all',
          limit: '5000'
        };
        if (cleanMonth) {
          params.monthKey = cleanMonth;
        }
        if (activeLegParam) {
          params.leg = activeLegParam;
        }

        const qs = new URLSearchParams(params);
        const res = await fetch(`${cleanRoot}/lifelines/assistant-query?${qs.toString()}`, {
          method: 'GET',
          headers,
          credentials: 'include',
          cache: 'no-store'
        });

        if (rid !== reqRef.current) return;
        if (res.status === 401) {
          onSessionExpired?.();
          return;
        }

        const json = await res.json().catch(() => null);
        if (rid !== reqRef.current) return;

        if (json?.success && Array.isArray(json.data)) {
          setRows(json.data);
          if (Array.isArray(json.months) && json.months.length > 0) {
            setMonths(json.months);
          }
        } else if (!silent) {
          setRows([]);
        }
      } catch (e) {
        if (rid === reqRef.current) {
          lastFetchKeyRef.current = '';
          if (!silent) setRows([]);
        }
      } finally {
        if (rid === reqRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [buyerId, monthKey, legFilter, serverQuery, apiRoot, getToken, onSessionExpired]
  );

  useEffect(() => {
    loadMatrix({ force: false, silent: false });
  }, [loadMatrix]);

  useEffect(() => {
    const wasRunning = prevCrawlRunningRef.current;
    prevCrawlRunningRef.current = crawlRunning;

    if (wasRunning && !crawlRunning && buyerId) {
      loadMatrix({ force: true, silent: true });
    }

    if (!crawlRunning || !buyerId) return undefined;

    const timer = setInterval(() => {
      loadMatrix({ force: true, silent: true });
    }, CRAWL_POLL_MS);

    return () => clearInterval(timer);
  }, [crawlRunning, buyerId, loadMatrix]);

  const monthOptions = useMemo(() => {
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

  const activeMonthIdx = useMemo(() => {
    const idx = monthOptions.findIndex((m) => m.key === monthKey);
    return idx >= 0 ? idx : 0;
  }, [monthOptions, monthKey]);

  const pickMonth = useCallback(
    (opt) => {
      if (!opt) return;
      setSelectedYear(opt.year);
      setSelectedMonth(opt.month);
      setVisibleCount(BATCH_SIZE);
    },
    [setSelectedYear, setSelectedMonth]
  );

  const shiftMonth = useCallback(
    (delta) => {
      const nextIdx = activeMonthIdx + delta;
      if (nextIdx >= 0 && nextIdx < monthOptions.length) {
        pickMonth(monthOptions[nextIdx]);
      }
    },
    [activeMonthIdx, monthOptions, pickMonth]
  );

  useEffect(() => {
    const activeEl = trackRef.current?.querySelector('[aria-selected="true"]');
    if (activeEl?.scrollIntoView) {
      activeEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [monthKey]);

  const primaryMonth = months[0] || '';
  const effectiveMonth = String(monthKey || primaryMonth || '');
  const explicitlyWantsTerminated = /\bterminated\b/i.test(searchInput);

  const buyersInMonth = useMemo(
    () =>
      rows.filter((r) => {
        if (!explicitlyWantsTerminated && isTerminatedRow(r)) return false;
        const pv = getRowSelectedPv(r, effectiveMonth, primaryMonth);
        const amt = getRowSelectedAmt(r, effectiveMonth, primaryMonth);
        return pv > 0 || amt > 0;
      }),
    [rows, effectiveMonth, primaryMonth, explicitlyWantsTerminated]
  );

  const legOptions = useMemo(() => {
    const allBuyersPv = buyersInMonth.reduce(
      (s, r) => s + getRowSelectedPv(r, effectiveMonth, primaryMonth),
      0
    );
    const allBuyersAmt = buyersInMonth.reduce(
      (s, r) => s + getRowSelectedAmt(r, effectiveMonth, primaryMonth),
      0
    );

    const perLegs = directLegs.map((l, i) => {
      const letter = l.leg || String.fromCharCode(65 + i);
      const legRows = buyersInMonth.filter((r) => matchesLeg(r, letter));
      const rowsPv = legRows.reduce(
        (s, r) => s + getRowSelectedPv(r, effectiveMonth, primaryMonth),
        0
      );
      const rowsAmt = legRows.reduce(
        (s, r) => s + getRowSelectedAmt(r, effectiveMonth, primaryMonth),
        0
      );
      const officialPv = toNum(l.total_leg_subtree_pv ?? l.pv ?? 0);
      const officialAmt = toNum(l.total_leg_repurchase_amt ?? l.repurchase_amt ?? 0);
      const officialBuyers = toNum(l.active_purchasers ?? l.active_members ?? 0);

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
        count: Math.max(toNum(activeCount), buyersInMonth.length),
        pv: Math.max(toNum(totalNetworkPv), allBuyersPv),
        amt: Math.max(toNum(totalTeamRepurchaseAmt), allBuyersAmt)
      },
      ...perLegs
    ];
  }, [
    buyersInMonth,
    effectiveMonth,
    primaryMonth,
    directLegs,
    activeCount,
    totalNetworkPv,
    totalTeamRepurchaseAmt
  ]);

  const filteredRows = useMemo(() => {
    const legFiltered =
      legFilter === 'all'
        ? buyersInMonth
        : buyersInMonth.filter((r) => matchesLeg(r, legFilter));

    const q = searchInput.trim().toLowerCase();
    const isServerQuery = /(pv|terminated|inactive|greater|less|above|below|>|<|leg\s+[a-z])/i.test(q);
    const searched =
      !q || isServerQuery
        ? legFiltered
        : legFiltered.filter((r) =>
            `${r.buyer_id} ${r.name || ''} ${r.mobile_no || ''} ${r.district || ''} ${r.leg_type || ''}`
              .toLowerCase()
              .includes(q)
          );

    return [...searched].sort(
      (a, b) =>
        getRowSelectedPv(b, effectiveMonth, primaryMonth) -
        getRowSelectedPv(a, effectiveMonth, primaryMonth)
    );
  }, [buyersInMonth, legFilter, searchInput, effectiveMonth, primaryMonth]);

  useEffect(() => {
    setVisibleCount(BATCH_SIZE);
  }, [monthKey, legFilter, searchInput, rows.length]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleCount),
    [filteredRows, visibleCount]
  );
  const hasMore = visibleCount < filteredRows.length;

  useEffect(() => {
    if (!hasMore || loading) return undefined;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(filteredRows.length, prev + BATCH_SIZE));
        }
      },
      { rootMargin: '220px 0px' }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasMore, loading, filteredRows.length]);

  const activeLegOption = useMemo(
    () => legOptions.find((o) => o.leg === legFilter) || legOptions[0],
    [legOptions, legFilter]
  );

  const totals = useMemo(() => {
    const listTotals = filteredRows.reduce(
      (acc, r) => ({
        pv: acc.pv + getRowSelectedPv(r, effectiveMonth, primaryMonth),
        amt: acc.amt + getRowSelectedAmt(r, effectiveMonth, primaryMonth)
      }),
      { pv: 0, amt: 0 }
    );
    const hasSearch = Boolean(searchInput.trim());
    if (!hasSearch && activeLegOption) {
      return {
        pv: Math.max(activeLegOption.pv, listTotals.pv),
        amt: Math.max(activeLegOption.amt, listTotals.amt),
        buyers: Math.max(activeLegOption.count, filteredRows.length)
      };
    }
    return { pv: listTotals.pv, amt: listTotals.amt, buyers: filteredRows.length };
  }, [filteredRows, effectiveMonth, primaryMonth, searchInput, activeLegOption]);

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
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      shiftMonth(dx < 0 ? 1 : -1);
    }
  };

  return (
    <div className="ll-card ll-sec" style={{ marginTop: 0 }}>
      <div className="ll-sechd" style={{ marginBottom: 10 }}>
        <div>
          <h3>Team Performance Report</h3>
          <p>Members with purchases in the selected month. Swipe left or right to switch months.</p>
        </div>
      </div>

      <div className="rp-mtrack" ref={trackRef} role="tablist" aria-label="Select month">
        {monthOptions.map((opt) => {
          const isOn = opt.key === monthKey;
          return (
            <button
              key={opt.key}
              type="button"
              role="tab"
              aria-selected={isOn}
              className={`rp-mpill${isOn ? ' on' : ''}`}
              onClick={() => pickMonth(opt)}
            >
              <b>{opt.label}</b>
              <small>{opt.tag}</small>
            </button>
          );
        })}
      </div>

      <div className="rp-legs" role="tablist" aria-label="Filter by leg">
        {legOptions.map((o) => (
          <button
            key={o.leg}
            type="button"
            role="tab"
            aria-selected={legFilter === o.leg}
            className={`rp-leg${legFilter === o.leg ? ' on' : ''}`}
            title={`${o.label} • ${formatNumber(o.pv)} PV • ₹ ${formatNumber(o.amt)} • ${formatNumber(o.count)} buyers`}
            onClick={() => setLegFilter(o.leg)}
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

      <div className="ll-bsearchwrap" style={{ marginBottom: 12 }}>
        <Search size={15} />
        <input
          type="search"
          className="ll-in"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search by name, ID, mobile, or district"
          style={{ height: 42 }}
        />
      </div>

      <div className="rp-sum">
        <div className="rp-sc dk" title={`${formatNumber(totals.pv)} PV`}>
          <span className="k">Total PV ({formatMonthKeyLabel(monthKey)})</span>
          <span className="v">{formatCompactIndian(totals.pv, { compactFrom: 1e7 })} PV</span>
        </div>
        <div className="rp-sc">
          <span className="k">Active Buyers</span>
          <span className="v">{formatNumber(totals.buyers)}</span>
        </div>
        <div className="rp-sc" title={`₹ ${formatNumber(totals.amt)}`}>
          <span className="k">Total Purchase</span>
          <span className="v">₹ {formatCompactIndian(totals.amt, { compactFrom: 1e7 })}</span>
        </div>
      </div>

      <div className="rp-list" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {loading ? (
          <div className="ll-empty">
            <div
              className="spin"
              style={{
                display: 'inline-block',
                width: 22,
                height: 22,
                border: `3px solid ${colors.green}`,
                borderTopColor: 'transparent',
                borderRadius: '50%'
              }}
            />
            <div style={{ marginTop: 10 }}>Loading records...</div>
          </div>
        ) : visibleRows.length > 0 ? (
          <>
            {visibleRows.map((row, i) => (
              <ReportRow
                key={row.buyer_id}
                row={row}
                pv={getRowSelectedPv(row, effectiveMonth, primaryMonth)}
                amt={getRowSelectedAmt(row, effectiveMonth, primaryMonth)}
                rank={i + 1}
                onOpen={onOpenMember}
                formatNumber={formatNumber}
                formatCompactIndian={formatCompactIndian}
              />
            ))}
            {hasMore && (
              <div ref={sentinelRef} className="rp-more-sentinel" aria-live="polite">
                <span className="spin rp-mini-spin" />
                <span>
                  Showing {formatNumber(visibleRows.length)} of {formatNumber(filteredRows.length)} buyers...
                </span>
              </div>
            )}
            {!hasMore && filteredRows.length > BATCH_SIZE && (
              <div className="rp-end-note">All {formatNumber(filteredRows.length)} buyers loaded</div>
            )}
          </>
        ) : (
          <div className="ll-empty">
            {crawlRunning
              ? 'Your group is still updating...'
              : `No purchases recorded in ${legFilter === 'all' ? 'this month' : `Leg ${legFilter}`} for ${formatMonthKeyLabel(monthKey)}.`}
          </div>
        )}
      </div>
    </div>
  );
}