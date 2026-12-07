import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { Search } from 'lucide-react';
import './ReportsTab.css';

const BATCH_SIZE = 50;
const CRAWL_POLL_MS = 25000;

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const getCurrentMonthKey = () => {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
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

  if (cleanPreferred && map) {
    const pVal = pickMonthMapVal(map, cleanPreferred);
    if (pVal !== undefined && pVal !== null) {
      const numVal = toNum(pVal);
      if (!isLiveMonth) return numVal;
      const liveVal = toNum(row.current_month_pv ?? row.pv ?? row.self_pv ?? row.month_pv ?? 0);
      return numVal > 0 ? numVal : liveVal;
    }
  }

  if (isLiveMonth) {
    return toNum(row.current_month_pv ?? row.pv ?? row.self_pv ?? row.month_pv ?? 0);
  }

  if (fallbackMonth && cleanPreferred === String(fallbackMonth).trim() && map) {
    const fVal = pickMonthMapVal(map, fallbackMonth);
    if (fVal !== undefined && fVal !== null) return toNum(fVal);
  }

  return toNum(row.month_pv ?? row.current_month_pv ?? row.pv ?? row.self_pv ?? 0);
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
  const [fetchError, setFetchError] = useState('');
  const [legFilter, setLegFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [serverQuery, setServerQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);

  const currentMonthKey = useMemo(() => getCurrentMonthKey(), []);
  const reqRef = useRef(0);
  const abortRef = useRef(null);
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
        setFetchError('');
        return;
      }

      const cleanRoot = String(apiRoot || '/api').replace(/\/+$/, '');
      const cleanMonth = String(monthKey || '').trim();
      const activeLegParam = legFilter && legFilter !== 'all' ? String(legFilter).trim().toUpperCase() : '';
      const fetchKey = `${buyerId}|${cleanMonth}|${activeLegParam || 'ALL'}|${serverQuery || 'all'}|${cleanRoot}`;

      if (!force && lastFetchKeyRef.current === fetchKey) return;
      lastFetchKeyRef.current = fetchKey;

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      const rid = ++reqRef.current;
      if (!silent) {
        setLoading(true);
        setFetchError('');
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
          cache: 'no-store',
          signal: controller.signal
        });

        if (rid !== reqRef.current) return;

        if (res.status === 401) {
          lastFetchKeyRef.current = '';
          onSessionExpired?.();
          return;
        }

        const json = await res.json().catch(() => null);
        if (rid !== reqRef.current) return;

        if (!res.ok) {
          lastFetchKeyRef.current = '';
          if (!silent) {
            setRows([]);
            setFetchError(json?.message || `Unable to load live report (${res.status}).`);
          }
          return;
        }

        if (json?.success && Array.isArray(json.data)) {
          setRows(json.data);
          setFetchError('');
          if (Array.isArray(json.months) && json.months.length > 0) {
            setMonths(json.months);
          }
        } else if (!silent) {
          setRows([]);
        }
      } catch (e) {
        if (e?.name === 'AbortError') return;
        if (rid === reqRef.current) {
          lastFetchKeyRef.current = '';
          if (!silent) {
            setRows([]);
            setFetchError('Network or server error while loading live records. Tap Retry.');
          }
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
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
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
  const explicitlyWantsZeroPv = /\b(inactive|zero\s*pv|0\s*pv|pv\s*=\s*0)\b/i.test(searchInput);

  const buyersInMonth = useMemo(
    () =>
      rows.filter((r) => {
        if (!explicitlyWantsTerminated && isTerminatedRow(r)) return false;
        if (explicitlyWantsZeroPv || explicitlyWantsTerminated) return true;
        const pv = getRowSelectedPv(r, effectiveMonth, primaryMonth, currentMonthKey);
        const amt = getRowSelectedAmt(r, effectiveMonth, primaryMonth, currentMonthKey);
        return pv > 0 || amt > 0;
      }),
    [rows, effectiveMonth, primaryMonth, currentMonthKey, explicitlyWantsTerminated, explicitlyWantsZeroPv]
  );

  const legOptions = useMemo(() => {
    const rowsRepresentAll = legFilter === 'all' && !serverQuery;
    const allBuyersPv = rowsRepresentAll
      ? buyersInMonth.reduce((s, r) => s + getRowSelectedPv(r, effectiveMonth, primaryMonth, currentMonthKey), 0)
      : 0;
    const allBuyersAmt = rowsRepresentAll
      ? buyersInMonth.reduce((s, r) => s + getRowSelectedAmt(r, effectiveMonth, primaryMonth, currentMonthKey), 0)
      : 0;

    const perLegs = directLegs.map((l, i) => {
      const letter = l.leg || String.fromCharCode(65 + i);
      const canUseRowsForLeg = !serverQuery && (legFilter === 'all' || String(legFilter).toUpperCase() === String(letter).toUpperCase());
      const legRows = canUseRowsForLeg ? buyersInMonth.filter((r) => matchesLeg(r, letter)) : [];
      const rowsPv = legRows.reduce(
        (s, r) => s + getRowSelectedPv(r, effectiveMonth, primaryMonth, currentMonthKey),
        0
      );
      const rowsAmt = legRows.reduce(
        (s, r) => s + getRowSelectedAmt(r, effectiveMonth, primaryMonth, currentMonthKey),
        0
      );
      const officialPv = toNum(l.total_leg_subtree_pv ?? l.pv ?? 0);
      const officialAmt = toNum(l.total_leg_repurchase_amt ?? l.repurchase_amt ?? 0);
      const officialBuyers = toNum(l.active_purchasers ?? l.active_members ?? 0);

      return {
        leg: letter,
        label: `Leg ${letter}`,
        count: canUseRowsForLeg ? Math.max(officialBuyers, legRows.length) : officialBuyers,
        pv: officialPv > 0 ? officialPv : rowsPv,
        amt: officialAmt > 0 ? officialAmt : rowsAmt
      };
    });

    const officialTotalPv = toNum(totalNetworkPv);
    const officialTotalAmt = toNum(totalTeamRepurchaseAmt);
    const officialTotalBuyers = toNum(activeCount);

    return [
      {
        leg: 'all',
        label: 'All',
        count: rowsRepresentAll ? Math.max(officialTotalBuyers, buyersInMonth.length) : officialTotalBuyers,
        pv: officialTotalPv > 0 ? officialTotalPv : allBuyersPv,
        amt: officialTotalAmt > 0 ? officialTotalAmt : allBuyersAmt
      },
      ...perLegs
    ];
  }, [
    buyersInMonth,
    legFilter,
    serverQuery,
    effectiveMonth,
    primaryMonth,
    currentMonthKey,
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
        getRowSelectedPv(b, effectiveMonth, primaryMonth, currentMonthKey) -
        getRowSelectedPv(a, effectiveMonth, primaryMonth, currentMonthKey)
    );
  }, [buyersInMonth, legFilter, searchInput, effectiveMonth, primaryMonth, currentMonthKey]);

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
        pv: acc.pv + getRowSelectedPv(r, effectiveMonth, primaryMonth, currentMonthKey),
        amt: acc.amt + getRowSelectedAmt(r, effectiveMonth, primaryMonth, currentMonthKey)
      }),
      { pv: 0, amt: 0 }
    );
    const hasSearch = Boolean(searchInput.trim());
    if (!hasSearch && activeLegOption) {
      return {
        pv: activeLegOption.pv > 0 ? activeLegOption.pv : listTotals.pv,
        amt: activeLegOption.amt > 0 ? activeLegOption.amt : listTotals.amt,
        buyers: Math.max(activeLegOption.count, filteredRows.length)
      };
    }
    return { pv: listTotals.pv, amt: listTotals.amt, buyers: filteredRows.length };
  }, [filteredRows, effectiveMonth, primaryMonth, currentMonthKey, searchInput, activeLegOption]);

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
        ) : fetchError ? (
          <div className="ll-empty">
            <div>{fetchError}</div>
            <button
              type="button"
              className="ll-btn p"
              style={{ marginTop: 10, height: 34, padding: '0 14px', fontSize: 12.5 }}
              onClick={() => loadMatrix({ force: true, silent: false })}
            >
              Retry
            </button>
          </div>
        ) : visibleRows.length > 0 ? (
          <>
            {visibleRows.map((row, i) => (
              <ReportRow
                key={row.buyer_id}
                row={row}
                pv={getRowSelectedPv(row, effectiveMonth, primaryMonth, currentMonthKey)}
                amt={getRowSelectedAmt(row, effectiveMonth, primaryMonth, currentMonthKey)}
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