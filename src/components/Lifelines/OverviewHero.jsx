import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Crown,
  Award,
  ShieldCheck,
  Calendar,
  RefreshCw,
  LogOut,
  Wallet,
  UserCheck,
  Users,
  ArrowUpRight
} from 'lucide-react';
import BrandLogo from '../../components/BrandLogo/BrandLogo';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const safeNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Smoothly counts from the previous value to the new one (instant when delta is 0 or initial). */
function useCountUp(target, ms = 600) {
  const cleanTarget = safeNum(target);
  const [val, setVal] = useState(cleanTarget);
  const fromRef = useRef(cleanTarget);

  useEffect(() => {
    const from = fromRef.current;
    if (from === cleanTarget) return undefined;
    if (prefersReducedMotion() || from === 0 || Math.abs(cleanTarget - from) < 1) {
      fromRef.current = cleanTarget;
      setVal(cleanTarget);
      return undefined;
    }
    let raf;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = from + (cleanTarget - from) * eased;
      fromRef.current = v;
      setVal(v);
      if (p < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = cleanTarget;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cleanTarget, ms]);

  return val;
}

/* ------------------------------------------------------------------ */
/* Brand bar: real Team Dekho logo + wordmark                          */
/* ------------------------------------------------------------------ */

export function BrandBar({ live = false }) {
  return (
    <div className="llh-brand">
      <div className="llh-logo">
        <BrandLogo />
      </div>
      {live && (
        <span className="llh-sync" role="status">
          <i />
          Syncing
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile + Total PV hero                                             */
/* ------------------------------------------------------------------ */

export function OverviewHero({
  Avatar,
  booting,
  buyerId,
  identity = {},
  photoUrl,
  crawlRunning,
  pv,
  amt,
  monthLabel,
  isPastMonth,
  monthPicker,
  onUpdate,
  onLogout,
  updateDisabled,
  formatNumber,
  formatCompactIndian,
  formatKyc,
  formatJoinDate
}) {
  const numericPv = safeNum(pv);
  const numericAmt = safeNum(amt);
  const counted = useCountUp(numericPv);
  const shown = Math.abs(counted - numericPv) < 0.5 ? numericPv : Math.round(counted);
  const [intPart, decPart] = formatNumber(shown).split('.');
  const chars = Math.max(6, intPart.length + 1);

  const kycRaw = identity.kyc_status;
  const hasKyc = kycRaw !== undefined && kycRaw !== null && kycRaw !== '';
  const kycText = hasKyc ? formatKyc(kycRaw) : '';
  const kycBad = kycText === 'Terminated';

  const tiles = [
    identity.max_pin && { icon: <Award size={15} />, k: 'Highest pin', v: identity.max_pin },
    identity.curr_pin && { icon: <Crown size={15} />, k: 'Current pin', v: identity.curr_pin },
    hasKyc && { icon: <ShieldCheck size={15} />, k: 'KYC', v: kycText, tone: kycBad ? 'bad' : 'ok' },
    identity.join_date && { icon: <Calendar size={15} />, k: 'Member since', v: formatJoinDate(identity.join_date) }
  ].filter(Boolean);

  const name = booting && !identity.name ? 'Loading…' : identity.name || (buyerId ? `Leader #${buyerId}` : 'Not connected');
  const showCompact = numericPv >= 1e5;

  return (
    <header className="llh-card">
      {/* Identity */}
      <div className="llh-id">
        <div className="llh-av">
          <Avatar name={identity.name} id={buyerId} photoUrl={photoUrl} color="#D4AF6A" size={68} fontSize={21} />
        </div>
        <div className="llh-idtxt">
          <span className="llh-eyebrow">
            {crawlRunning ? (
              <>
                <i className="llh-dot" />
                Updating live
              </>
            ) : (
              <>
                <Crown size={13} />
                Group leader
              </>
            )}
          </span>
          <h1 className="llh-name" title={name}>
            {name}
          </h1>
          {buyerId && <span className="llh-idchip">ID {buyerId}</span>}
        </div>
      </div>

      {/* Total PV */}
      <section className="llh-pv" aria-label="Total group PV">
        <div className="llh-pv-top">
          <span className="llh-pv-k">Total group PV</span>
          <span className={`llh-month${isPastMonth ? ' closed' : ''}`}>
            {!isPastMonth && <i className="llh-dot" />}
            {monthLabel} · {isPastMonth ? 'Closed' : 'Live'}
          </span>
        </div>

        <div className="llh-pvbox">
          <div className="llh-pvnum" style={{ '--n': chars }} aria-live="polite">
            <span className="llh-int">{intPart}</span>
            {decPart && <span className="llh-dec">.{decPart}</span>}
            <span className="llh-unit">PV</span>
          </div>
        </div>

        <div className="llh-rule" aria-hidden="true" />

        <div className="llh-pv-sub">
          {showCompact && (
            <span className="llh-compact">≈ {formatCompactIndian(numericPv, { compactFrom: 1e5 })} PV</span>
          )}
          <span className="llh-amt">
            <b>₹ {formatNumber(numericAmt)}</b> team purchase
          </span>
        </div>

        {monthPicker && <div className="llh-picker">{monthPicker}</div>}
      </section>

      {/* Info tiles */}
      {tiles.length > 0 && (
        <dl className="llh-meta">
          {tiles.map((t) => (
            <div key={t.k} className={`llh-tile${t.tone ? ` ${t.tone}` : ''}`}>
              <dt>
                {t.icon}
                {t.k}
              </dt>
              <dd>{t.v}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* Actions */}
      <div className="llh-acts">
        <button
          type="button"
          className="ll-btn gold"
          disabled={updateDisabled}
          onClick={onUpdate}
          title="Sign in again to fetch your latest live data"
        >
          <RefreshCw size={16} />
          <span>Update live data</span>
        </button>
        <button type="button" className="ll-btn d" onClick={onLogout}>
          <LogOut size={16} />
          <span>Log out</span>
        </button>
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Overview body: direct legs -> stats -> group health                 */
/* ------------------------------------------------------------------ */

export function OverviewBody({
  hasData,
  activeBuyerId,
  monthKey,
  crawlRunning,
  directLegs,
  activePurchasersByLeg,
  selfPurchasePv,
  selfRepurchaseAmt,
  selfPurchased,
  activeCount,
  inactiveCount,
  terminatedCount,
  totalTeamCount,
  activePct,
  onOpenPurchasers,
  onOpenTree,
  Avatar,
  HealthBar,
  colors,
  formatNumber,
  formatCompactIndian,
  formatMonthKeyLabel
}) {
  const monthLbl = formatMonthKeyLabel(monthKey);
  const legCards = useMemo(() => (Array.isArray(directLegs) ? directLegs : []), [directLegs]);
  const safeActive = safeNum(activeCount);
  const safeInactive = safeNum(inactiveCount);
  const safeTerminated = safeNum(terminatedCount);
  const totalForHealth = safeActive + safeInactive + safeTerminated;
  const computedActivePct = totalForHealth > 0 ? safeNum(activePct) : 0;

  return (
    <div className="ll-body">
      {!hasData && (
        <div className="ll-card ll-empty" style={{ marginBottom: 14 }}>
          {activeBuyerId
            ? 'No data yet for this month. Tap "Update live data" or pick another month.'
            : 'Connect your account to see live metrics.'}
        </div>
      )}

      {/* Direct legs (first, right under the hero) */}
      <div className="ll-card ll-sec">
        <div className="ll-sechd">
          <div>
            <h3>Your direct legs</h3>
            <p>Total PV of each leg. Tap a leg to open it in Your Group.</p>
          </div>
          <button type="button" className="ll-btn" onClick={onOpenTree}>
            <span>Open Your Group</span>
            <ArrowUpRight size={15} />
          </button>
        </div>
        <div className="ll-legs">
          {legCards.length > 0 ? (
            legCards.map((leg, i) => {
              const letter = leg.leg || String.fromCharCode(65 + i);
              const headId = leg.head_id || leg.buyer_id;
              const legPv = safeNum(leg.total_leg_subtree_pv ?? leg.pv ?? 0);
              const legAmt = safeNum(leg.total_leg_repurchase_amt ?? leg.repurchase_amt ?? 0);
              const pin = String(leg.highest_pin || '').trim();
              const showPin = pin && pin.toUpperCase() !== 'ASSOCIATE BUYER';
              const legName = leg.head_name || leg.name || `ID ${headId}`;
              return (
                <button
                  type="button"
                  key={headId || i}
                  className="ll-leg"
                  onClick={onOpenTree}
                  title={`${legName} • ${formatNumber(legPv)} PV • ₹ ${formatNumber(legAmt)}`}
                >
                  {/* waving vertical flag in the top-right corner */}
                  <span className="ll-flag" aria-label={`Leg ${letter}`} style={{ '--d': `${i * -0.6}s` }}>
                    <span className="ll-flag-cloth">
                      <b>LEG</b>
                      <i>{letter}</i>
                    </span>
                  </span>

                  {/* PV first, full width, so big numbers have room */}
                  <div className="ll-leg-pv">
                    {formatCompactIndian(legPv, { compactFrom: 1e7 })}
                    <small>PV</small>
                  </div>

                  <div className="ll-leg-row">
                    <Avatar name={legName} id={headId} photoUrl={leg.photo_url} color={colors.green} size={42} fontSize={14} />
                    <div className="ll-leg-who">
                      <div className="ll-leg-name">{legName}</div>
                      <div className="ll-leg-meta">
                        ID {headId} • {formatNumber(safeNum(leg.active_purchasers ?? leg.active_members ?? 0))} buyers
                      </div>
                      {showPin && <span className="ll-chip g ll-leg-pin">{pin}</span>}
                    </div>
                    <div className="ll-rs">₹ {formatCompactIndian(legAmt, { compactFrom: 1e7 })}</div>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="ll-empty" style={{ gridColumn: '1 / -1' }}>
              No direct leg volume yet.
            </div>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="ll-stats three">
        <div className="ll-card ll-stat">
          <div className="ico">
            <Wallet size={19} />
          </div>
          <div className="l">Your self PV</div>
          <div className="v">
            {formatNumber(safeNum(selfPurchasePv))}
            <small>PV</small>
          </div>
          <div className="n">PV from your own purchases in {monthLbl}.</div>
          <div className="rs">₹ {formatNumber(safeNum(selfRepurchaseAmt))} spent by you</div>
        </div>

        <div className="ll-card ll-stat">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div className="ico">
              <UserCheck size={19} />
            </div>
            <button
              type="button"
              className="ll-btn sm"
              onClick={() => onOpenPurchasers('all')}
            >
              <span>View list</span>
              <ArrowUpRight size={13} />
            </button>
          </div>
          <div className="l">Active purchasers</div>
          <div className="v ok">{formatNumber(safeActive)}</div>
          <div className="n">Tap a leg to see its buyers in {monthLbl}.</div>
          <div className="ll-ap-pills">
            {(Array.isArray(activePurchasersByLeg) ? activePurchasersByLeg : []).map((lg) => (
              <button key={lg.leg} type="button" className="ll-ap-pill" onClick={() => onOpenPurchasers(lg.leg)}>
                Leg {lg.leg}: {formatNumber(safeNum(lg.active_purchasers))}
              </button>
            ))}
            {selfPurchased && (
              <button type="button" className="ll-ap-pill self" onClick={() => onOpenPurchasers('SELF')}>
                Self: 1
              </button>
            )}
          </div>
        </div>

        <div className="ll-card ll-stat">
          <div className="ico">
            <Users size={19} />
          </div>
          <div className="l">Total members</div>
          <div className="v">{formatNumber(safeNum(totalTeamCount))}</div>
          <div className="n">{crawlRunning ? 'Your group is still updating live…' : 'Everyone across all your legs.'}</div>
          {legCards.length > 0 && (
            <div className="ll-ap-pills">
              {legCards.map((lg, i) => {
                const letter = lg.leg || String.fromCharCode(65 + i);
                const legMembers = safeNum(lg.total_members ?? lg.members ?? 0);
                return (
                  <button
                    key={lg.head_id || lg.buyer_id || letter}
                    type="button"
                    className="ll-ap-pill"
                    onClick={onOpenTree}
                    title={`Open Leg ${letter} in Your Group`}
                  >
                    Leg {letter}: {formatNumber(legMembers)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Group health */}
      <div className="ll-card ll-sec">
        <div className="ll-sechd">
          <div>
            <h3>Group health</h3>
            <p>How your members are split between buying, idle and terminated.</p>
          </div>
          <span className="ll-chip gold">{computedActivePct}% active</span>
        </div>
        <HealthBar active={safeActive} inactive={safeInactive} terminated={safeTerminated} />
      </div>
    </div>
  );
}