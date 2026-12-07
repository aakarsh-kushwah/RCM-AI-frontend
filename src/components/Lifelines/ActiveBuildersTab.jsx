import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Search, TreePine, ChevronLeft, ChevronRight } from 'lucide-react';
import './ActiveBuildersTab.css';

const CRAWL_POLL_MS = 12000;

const normalizeLegCode = (val) =>
  String(val || '')
    .toUpperCase()
    .replace(/^LEG\s*/i, '')
    .trim();

function buildByLegMap(rootLegs, rawByLeg, rawData) {
  const map = {};
  const listData = Array.isArray(rawData) ? rawData : [];

  if (rawByLeg && typeof rawByLeg === 'object') {
    for (const [k, v] of Object.entries(rawByLeg)) {
      const code = normalizeLegCode(k) || k;
      if (Array.isArray(v) && v.length > 0) {
        map[code] = v;
      }
    }
  }

  for (const item of listData) {
    const code = normalizeLegCode(item?.root_leg || item?.root_leg_type || item?.leg_type);
    if (!code) continue;
    if (!map[code]) map[code] = [];
    if (!map[code].some((existing) => String(existing?.buyer_id) === String(item?.buyer_id))) {
      map[code].push(item);
    }
  }

  for (const rl of rootLegs || []) {
    const code = normalizeLegCode(rl?.leg);
    if (code && !map[code]) map[code] = [];
  }

  return map;
}

export default function ActiveBuildersTab({
  buyerId,
  monthKey,
  isViewingPastMonth,
  directLegs = [],
  crawlRunning = false,
  apiRoot = '/api',
  getToken,
  formatNumber,
  formatCompactIndian,
  formatMonthKeyLabel,
  Avatar,
  MonthYearPicker,
  selectedYear,
  setSelectedYear,
  selectedMonth,
  setSelectedMonth,
  years,
  colors,
  onOpenTree,
  onOpenProfile,
  onSessionExpired
}) {
  const [payload, setPayload] = useState({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
  const [loading, setLoading] = useState(false);
  const [activeLeg, setActiveLeg] = useState('A');
  const [query, setQuery] = useState('');

  const reqRef = useRef(0);
  const prevCrawlRef = useRef(crawlRunning);
  const swipeRef = useRef({ x: 0, y: 0, active: false });
  const pillsRef = useRef(null);

  const loadBuilders = useCallback(
    async ({ silent = false } = {}) => {
      if (!buyerId) {
        setPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
        return;
      }
      const rid = ++reqRef.current;
      if (!silent) setLoading(true);
      try {
        const token = typeof getToken === 'function' ? getToken() : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
          headers['x-lifelines-token'] = token;
          headers.Authorization = `Bearer ${token}`;
        }
        const cleanRoot = String(apiRoot || '/api').replace(/\/+$/, '');
        const res = await fetch(
          `${cleanRoot}/lifelines/active-builders/${encodeURIComponent(buyerId)}?monthKey=${encodeURIComponent(monthKey)}&limit=5000`,
          { method: 'GET', headers, credentials: 'include', cache: 'no-store' }
        );
        if (rid !== reqRef.current) return;
        if (res.status === 401) {
          onSessionExpired?.();
          return;
        }
        const json = await res.json().catch(() => null);
        if (rid !== reqRef.current) return;
        if (json?.success) {
          const rootLegs = Array.isArray(json.rootLegs) ? json.rootLegs : [];
          const byLeg = buildByLegMap(rootLegs, json.byLeg, json.data);
          setPayload({
            rootLegs,
            byLeg,
            count: Number(json.count ?? (Array.isArray(json.data) ? json.data.length : 0)),
            hasSnapshotData: json.hasSnapshotData !== false
          });
          if (rootLegs.length > 0) {
            setActiveLeg((prev) => {
              const normPrev = normalizeLegCode(prev);
              return rootLegs.some((l) => normalizeLegCode(l.leg) === normPrev)
                ? normPrev
                : normalizeLegCode(rootLegs[0].leg);
            });
          }
        } else if (!silent) {
          setPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
        }
      } catch (e) {
        if (rid === reqRef.current && !silent) {
          setPayload({ rootLegs: [], byLeg: {}, count: 0, hasSnapshotData: true });
        }
      } finally {
        if (rid === reqRef.current && !silent) setLoading(false);
      }
    },
    [buyerId, monthKey, apiRoot, getToken, onSessionExpired]
  );

  useEffect(() => {
    loadBuilders({ silent: false });
  }, [loadBuilders]);

  useEffect(() => {
    const wasRunning = prevCrawlRef.current;
    prevCrawlRef.current = crawlRunning;

    if (wasRunning && !crawlRunning && buyerId) {
      loadBuilders({ silent: true });
    }
    if (!crawlRunning || !buyerId) return undefined;

    const timer = setInterval(() => {
      loadBuilders({ silent: true });
    }, CRAWL_POLL_MS);

    return () => clearInterval(timer);
  }, [crawlRunning, buyerId, loadBuilders]);

  useEffect(() => {
    const activeEl = pillsRef.current?.querySelector('[aria-selected="true"]');
    if (activeEl?.scrollIntoView) {
      activeEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeLeg]);

  const legTabs = useMemo(() => {
    if (payload.rootLegs && payload.rootLegs.length > 0) {
      return payload.rootLegs.map((l) => ({
        ...l,
        leg: normalizeLegCode(l.leg) || l.leg
      }));
    }
    if (directLegs.length > 0) {
      return directLegs.map((l, i) => {
        const code = normalizeLegCode(l.leg) || String.fromCharCode(65 + i);
        return {
          leg: code,
          leg_type: `Leg ${code}`,
          head_id: l.head_id || l.buyer_id,
          head_name: l.head_name || l.name || '',
          total_pv: l.total_leg_subtree_pv ?? l.pv ?? 0,
          builders_count: 0
        };
      });
    }
    return [{ leg: 'A', leg_type: 'Leg A', head_name: '', total_pv: 0, builders_count: 0 }];
  }, [payload.rootLegs, directLegs]);

  const filteredByLeg = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = {};
    for (const tab of legTabs) {
      const code = normalizeLegCode(tab.leg);
      const list = Array.isArray(payload.byLeg?.[code])
        ? payload.byLeg[code]
        : (Array.isArray(payload.byLeg?.[tab.leg]) ? payload.byLeg[tab.leg] : []);
      out[code] = !q
        ? list
        : list.filter((b) =>
            `${b.buyer_id} ${b.name || ''} ${b.district || ''} ${b.state || ''} ${b.highest_pin || ''}`
              .toLowerCase()
              .includes(q)
          );
    }
    return out;
  }, [legTabs, payload.byLeg, query]);

  const activeLegIdx = Math.max(
    0,
    legTabs.findIndex((l) => normalizeLegCode(l.leg) === normalizeLegCode(activeLeg))
  );
  const currentLegMeta = legTabs[activeLegIdx] || legTabs[0];
  const currentLegCode = normalizeLegCode(currentLegMeta?.leg) || 'A';
  const currentLegBuilders = filteredByLeg[currentLegCode] || [];

  const shiftLeg = useCallback(
    (delta) => {
      const nextIdx = activeLegIdx + delta;
      if (nextIdx >= 0 && nextIdx < legTabs.length) {
        setActiveLeg(normalizeLegCode(legTabs[nextIdx].leg));
      }
    },
    [activeLegIdx, legTabs]
  );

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
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      shiftLeg(dx < 0 ? 1 : -1);
    }
  };

  return (
    <div className="ll-card ll-sec" style={{ marginTop: 0 }}>
      <div className="ll-bbar">
        <div className="ll-btop">
          <div className="ll-legpills" ref={pillsRef} role="tablist" aria-label="Root legs">
            {legTabs.map((tab) => {
              const code = normalizeLegCode(tab.leg);
              const countInLeg = (filteredByLeg[code] || []).length;
              const isOn = currentLegCode === code;
              return (
                <button
                  key={code}
                  type="button"
                  role="tab"
                  aria-selected={isOn}
                  className={`ll-legpill${isOn ? ' on' : ''}`}
                  onClick={() => setActiveLeg(code)}
                >
                  <span>{code}</span>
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
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search active builders in Leg ${currentLegCode} by name, ID, or district...`}
            />
          </div>
          {legTabs.length > 1 && (
            <div style={{ display: 'flex', gap: 5, flex: 'none' }}>
              <button
                type="button"
                className="ll-btn ic"
                style={{ height: 42, width: 40 }}
                disabled={activeLegIdx <= 0}
                aria-label="Previous leg"
                onClick={() => shiftLeg(-1)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                className="ll-btn ic"
                style={{ height: 42, width: 40 }}
                disabled={activeLegIdx >= legTabs.length - 1}
                aria-label="Next leg"
                onClick={() => shiftLeg(1)}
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
              <span className="ll-chip t">Leg {currentLegCode}</span>
              <span style={{ fontWeight: 800, fontSize: 14.5 }}>
                {currentLegMeta.head_name || `Leg ${currentLegCode}`}
              </span>
              <span className="ll-chip g">{formatNumber(currentLegBuilders.length)} Active Builders</span>
            </div>
            <div style={{ fontSize: 12, color: colors.mu, marginTop: 4 }}>
              Leg Volume:{' '}
              <strong style={{ color: '#0F1226' }}>
                {formatCompactIndian(currentLegMeta.total_pv || 0, { compactFrom: 1e7 })} PV
              </strong>
              {' • '}
              {isViewingPastMonth ? `History (${formatMonthKeyLabel(monthKey)})` : `Live (${formatMonthKeyLabel(monthKey)})`}
            </div>
          </div>
          {legTabs.length > 1 && (
            <span className="ll-legbanner-hint">Swipe ⇄ to switch legs</span>
          )}
        </div>
      )}

      <div className="ll-swipearea" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {loading ? (
          <div className="ll-empty">
            <div
              className="spin"
              style={{
                display: 'inline-block',
                width: 24,
                height: 24,
                border: `3px solid ${colors.green}`,
                borderTopColor: 'transparent',
                borderRadius: '50%'
              }}
            />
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
                        color={Number(b.self_pv || 0) > 0 ? colors.green : colors.slate}
                        size={42}
                        fontSize={13.5}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {b.name || `Associate #${b.buyer_id}`}
                        </div>
                        <div style={{ fontSize: 11.5, color: colors.mu, marginTop: 2 }}>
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
                        <span style={{ color: colors.green, fontSize: 10 }}>{formatNumber(lA.active_members || 0)} active</span>
                      </div>
                      <div className="lpv">{formatCompactIndian(lA.pv || 0, { compactFrom: 1e7 })} PV</div>
                      <div className="lsub">{formatNumber(lA.members || 0)} members</div>
                    </div>
                    <div className="ll-bleg" title={`${formatNumber(lB.pv || 0)} PV`}>
                      <div className="ltag">
                        <span>Leg {lB.leg || 'B'}</span>
                        <span style={{ color: colors.green, fontSize: 10 }}>{formatNumber(lB.active_members || 0)} active</span>
                      </div>
                      <div className="lpv">{formatCompactIndian(lB.pv || 0, { compactFrom: 1e7 })} PV</div>
                      <div className="lsub">{formatNumber(lB.members || 0)} members</div>
                    </div>
                    {extraLegs.map((lg) => (
                      <div key={lg.leg} className="ll-bleg" title={`${formatNumber(lg.pv || 0)} PV`}>
                        <div className="ltag">
                          <span>Leg {lg.leg}</span>
                          <span style={{ color: colors.green, fontSize: 10 }}>{formatNumber(lg.active_members || 0)} active</span>
                        </div>
                        <div className="lpv">{formatCompactIndian(lg.pv || 0, { compactFrom: 1e7 })} PV</div>
                        <div className="lsub">{formatNumber(lg.members || 0)} members</div>
                      </div>
                    ))}
                  </div>

                  <div className="ll-bcard-foot">
                    <span style={{ fontSize: 11.5, color: colors.mu, fontWeight: 700 }}>
                      Self:{' '}
                      <strong style={{ color: Number(b.self_pv || 0) > 0 ? colors.green : colors.mu }}>
                        {formatNumber(b.self_pv || 0)} PV
                      </strong>
                      {' • '}Direct: {formatNumber(b.children_count || 0)}
                    </span>
                    <div className="ll-bcard-actions">
                      <button
                        type="button"
                        className="ll-btn p"
                        style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                        onClick={() => onOpenTree?.(b, 'builders')}
                      >
                        <TreePine size={14} /><span>View Tree</span>
                      </button>
                      <button
                        type="button"
                        className="ll-btn"
                        style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                        onClick={() => onOpenProfile?.(b)}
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
            {crawlRunning
              ? 'Your group is still updating...'
              : isViewingPastMonth && !payload.hasSnapshotData
                ? `No locked snapshot available for ${formatMonthKeyLabel(monthKey)}.`
                : `No active dual-leg builders found in Leg ${currentLegCode} for ${formatMonthKeyLabel(monthKey)}.`}
          </div>
        )}

        {legTabs.length > 1 && (
          <div className="ll-swipedots" aria-hidden="true">
            {legTabs.map((t, i) => (
              <i key={t.leg} className={i === activeLegIdx ? 'on' : ''} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}