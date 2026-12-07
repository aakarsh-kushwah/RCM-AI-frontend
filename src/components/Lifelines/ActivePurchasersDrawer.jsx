import React, { useState, useMemo, useEffect, useCallback, useRef, memo } from 'react';
import { Search, Phone, MessageCircle, X, RotateCw } from 'lucide-react';

const INITIAL_RENDER_CHUNK = 100;
const RENDER_STEP = 100;
const REFRESH_GUARD_MS = 800;

const toWhatsappNumber = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 ? d : '';
};

const normalizeLegCode = (val) =>
  String(val || '')
    .toUpperCase()
    .replace(/^LEG\s*/i, '')
    .trim();

const PurchaserRow = memo(function PurchaserRow({ p, Avatar, colors, formatNumber }) {
  const wa = toWhatsappNumber(p.mobile_no);
  const dial = String(p.mobile_no || '').replace(/\D/g, '');
  const legLabel = p.leg_type || p.root_leg || '—';

  return (
    <div className="ll-pitem">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 200px' }}>
        <Avatar name={p.name} id={p.buyer_id} photoUrl={p.photo_url} color={colors.green} size={38} fontSize={12.5} />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: 13.5,
                fontWeight: 800,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 180
              }}
            >
              {p.name || `ID ${p.buyer_id}`}
            </span>
            <span className="ll-chip t" style={{ padding: '2px 7px', fontSize: 10 }}>
              {legLabel}
            </span>
          </div>
          <div style={{ fontSize: 11, color: colors.mu, marginTop: 2 }}>
            ID {p.buyer_id}{p.district ? ` • ${p.district}` : ''}
          </div>
          <div style={{ fontSize: 12, fontWeight: 800, color: colors.green, marginTop: 2 }}>
            Self {formatNumber(p.self_pv)} PV
            <span style={{ color: colors.mu, fontWeight: 600, marginLeft: 6 }}>
              • ₹ {formatNumber(p.repurchase_amt)}
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
        {dial.length >= 10 && (
          <a className="ll-round" href={`tel:+${wa || dial}`} title="Call">
            <Phone size={14} />
          </a>
        )}
        {wa && (
          <a
            className="ll-round wa"
            target="_blank"
            rel="noreferrer"
            title="WhatsApp"
            href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${p.name || ''}, sharing your team purchase update.`)}`}
          >
            <MessageCircle size={14} />
          </a>
        )}
      </div>
    </div>
  );
});

export default function ActivePurchasersDrawer({
  open,
  onClose,
  onRefresh,
  leg,
  onLegChange,
  loading,
  payload,
  activeCount = 0,
  isViewingPastMonth = false,
  monthKey,
  selectedYear,
  setSelectedYear,
  selectedMonth,
  setSelectedMonth,
  years = [],
  colors,
  formatNumber,
  formatMonthKeyLabel,
  Avatar,
  MonthYearPicker
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_RENDER_CHUNK);
  const lastRefreshClickRef = useRef(0);

  useEffect(() => {
    setVisibleLimit(INITIAL_RENDER_CHUNK);
  }, [open, leg, monthKey, searchQuery, payload]);

  const handleManualRefresh = useCallback(() => {
    if (loading || typeof onRefresh !== 'function') return;
    const now = Date.now();
    if (now - lastRefreshClickRef.current < REFRESH_GUARD_MS) return;
    lastRefreshClickRef.current = now;
    onRefresh(true);
  }, [loading, onRefresh]);

  const allPurchasers = useMemo(
    () => (Array.isArray(payload?.data) ? payload.data : []),
    [payload]
  );

  const filteredPurchasers = useMemo(() => {
    if (!open) return [];
    let base = [];

    if (leg === 'all') {
      base = allPurchasers;
    } else if (leg === 'SELF') {
      base = payload?.selfPurchaser
        ? [payload.selfPurchaser]
        : allPurchasers.filter((p) => normalizeLegCode(p.root_leg || p.leg_type) === 'SELF');
    } else {
      const targetCode = normalizeLegCode(leg);
      const fromMap = payload?.byLeg?.[leg] || payload?.byLeg?.[targetCode];
      if (Array.isArray(fromMap) && fromMap.length > 0) {
        base = fromMap;
      } else {
        base = allPurchasers.filter(
          (p) => normalizeLegCode(p.root_leg || p.leg_type) === targetCode
        );
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) =>
      `${p.buyer_id ?? ''} ${p.name || ''} ${p.district || ''} ${p.mobile_no || ''} ${p.leg_type || ''} ${p.root_leg || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [open, payload, allPurchasers, leg, searchQuery]);

  const visiblePurchasers = useMemo(
    () => filteredPurchasers.slice(0, visibleLimit),
    [filteredPurchasers, visibleLimit]
  );

  const handleListScroll = useCallback(
    (e) => {
      const el = e.currentTarget;
      if (visibleLimit >= filteredPurchasers.length) return;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
        setVisibleLimit((prev) => Math.min(prev + RENDER_STEP, filteredPurchasers.length));
      }
    },
    [visibleLimit, filteredPurchasers.length]
  );

  if (!open) return null;

  const totalAllCount = allPurchasers.length > 0
    ? allPurchasers.length
    : Number(payload?.totalActivePurchasers ?? activeCount ?? 0);
  const remainingCount = Math.max(0, filteredPurchasers.length - visiblePurchasers.length);

  return (
    <div className="ll-ov" onClick={onClose}>
      <div className="ll-dr" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>
              Active Purchasers ({formatNumber(filteredPurchasers.length)})
            </div>
            <div style={{ fontSize: 12, color: colors.mu, marginTop: 2 }}>
              {isViewingPastMonth ? `History: ${formatMonthKeyLabel(monthKey)}` : `Current Month: ${formatMonthKeyLabel(monthKey)}`}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {typeof onRefresh === 'function' && (
              <button
                type="button"
                className="ll-btn ic"
                aria-label="Refresh active purchasers"
                title="Refresh"
                disabled={loading}
                onClick={handleManualRefresh}
              >
                <RotateCw size={15} className={loading ? 'spin' : ''} />
              </button>
            )}
            <button type="button" className="ll-btn ic" aria-label="Close" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <div className="ll-legpills" style={{ flex: '1 1 200px' }}>
            <button
              type="button"
              className={`ll-legpill${leg === 'all' ? ' on' : ''}`}
              style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
              onClick={() => onLegChange('all')}
            >
              <span>All</span>
              <span className="cnt">{formatNumber(totalAllCount)}</span>
            </button>
            {(payload?.rootLegs || []).map((rl) => {
              const code = normalizeLegCode(rl.leg);
              const legListCount = allPurchasers.filter(
                (p) => normalizeLegCode(p.root_leg || p.leg_type) === code
              ).length;
              const pillCount = legListCount > 0 ? legListCount : Number(rl.active_purchasers || 0);
              return (
                <button
                  key={rl.leg}
                  type="button"
                  className={`ll-legpill${leg === rl.leg ? ' on' : ''}`}
                  style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => onLegChange(rl.leg)}
                >
                  <span>Leg {rl.leg}</span>
                  <span className="cnt">{formatNumber(pillCount)}</span>
                </button>
              );
            })}
            {payload?.selfPurchased && (
              <button
                type="button"
                className={`ll-legpill${leg === 'SELF' ? ' on' : ''}`}
                style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                onClick={() => onLegChange('SELF')}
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
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search purchaser by name, ID, mobile, or district..."
          />
        </div>

        {loading && visiblePurchasers.length === 0 ? (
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
            <div style={{ marginTop: 10 }}>Loading purchasers...</div>
          </div>
        ) : visiblePurchasers.length > 0 ? (
          <div className="ll-plist" onScroll={handleListScroll}>
            {visiblePurchasers.map((p, idx) => (
              <PurchaserRow
                key={`${p.root_leg || p.leg_type || 'row'}-${p.buyer_id ?? 'id'}-${idx}`}
                p={p}
                Avatar={Avatar}
                colors={colors}
                formatNumber={formatNumber}
              />
            ))}
            {remainingCount > 0 && (
              <div style={{ textAlign: 'center', padding: '10px 0' }}>
                <button
                  type="button"
                  className="ll-btn"
                  style={{ height: 34, padding: '0 14px', fontSize: 12 }}
                  onClick={() => setVisibleLimit((prev) => Math.min(prev + RENDER_STEP * 2, filteredPurchasers.length))}
                >
                  Show more ({formatNumber(remainingCount)} remaining)
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="ll-empty">
            No active purchasers found for this selection in {formatMonthKeyLabel(monthKey)}.
          </div>
        )}
      </div>
    </div>
  );
}