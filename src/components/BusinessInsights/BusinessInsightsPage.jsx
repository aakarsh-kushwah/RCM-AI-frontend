import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE, getLifelinesToken } from '../Lifelines/lifelinesClient';
import './BusinessInsightsPage.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const CLUB_PV = 5000;

const num = (v) => Number(v || 0).toLocaleString('en-IN');

function fyStart() {
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

// "April 2026": April-December belong to the first year of the FY, Jan-March to the next
function monthLabel(m, year) {
  const no = Number(m.monthNo);
  if (!no) return m.monthName;
  const start = Number(String(year).split('-')[0]);
  return `${MONTHS[no - 1]} ${no >= 4 ? start : start + 1}`;
}

function countdown(sec) {
  const pad = (n) => String(n).padStart(2, '0');
  const d = Math.floor(sec / 86400);
  const time = `${pad(Math.floor((sec % 86400) / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
  return d > 0 ? `${d} day${d > 1 ? 's' : ''} ${time}` : time;
}

// Current financial year: hide months that have not started. April first, same as the RCM site.
function visibleMonths(months, year) {
  const start = Number(String(year).split('-')[0]);
  const order = (m) => (Number(m.monthNo) + 8) % 12; // Apr = 0 ... Mar = 11
  return [...(months || [])]
    .filter((m) => {
      const no = Number(m.monthNo);
      if (!no) return true;
      return new Date(no >= 4 ? start : start + 1, no - 1, 1) <= new Date();
    })
    .sort((a, b) => order(a) - order(b));
}

function ClosingTimer() {
  const [timer, setTimer] = useState(null);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    let id;
    fetch(`${API_BASE}/rcm-insights/billing-timer`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((res) => {
        if (!res?.success) return;
        setTimer(res.data);
        // Deadline based, so the clock stays right after the phone sleeps
        const end = Date.now() + Number(res.data?.remainingSeconds || 0) * 1000;
        const tick = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
        tick();
        id = setInterval(tick, 1000);
      })
      .catch(() => {});
    return () => { ctrl.abort(); clearInterval(id); };
  }, []);

  if (!timer?.showTimer) return null;
  return (
    <div className={`bi-timer ${timer.billingEnded ? 'ended' : ''}`}>
      <span>{timer.billingEnded ? 'Billing is closed for this month' : 'Monthly closing in'}</span>
      {!timer.billingEnded && <strong>{countdown(left)}</strong>}
    </div>
  );
}

export default function BusinessInsightsPage() {
  const token = getLifelinesToken();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const buyerId = (params.get('buyer') || '').replace(/\D/g, '');

  const years = useMemo(() => [0, 1, 2].map((i) => `${fyStart() - i}-${fyStart() - i + 1}`), []);
  const [year, setYear] = useState(years[0]);
  const [input, setInput] = useState(buyerId);
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  // Phone back button changes the URL, so keep the search box in step
  useEffect(() => setInput(buyerId), [buyerId]);

  useEffect(() => {
    if (!token) return undefined;
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    setHistory(null);
    const q = new URLSearchParams({ product: 'all', year });
    if (buyerId) q.set('buyerId', buyerId);

    fetch(`${API_BASE}/rcm-insights/purchase-history?${q}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal
    })
      .then((r) => r.json())
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (res?.success) setHistory(res.data);
        else setError(res?.message || 'Could not load purchase history.');
        setLoading(false);
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setError('Could not load. Check your internet and try again.');
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [token, year, buyerId, retry]);

  const showMine = () => {
    if (location.state?.lookup) navigate(-1);
    else setParams({}, { replace: true });
    setInput('');
  };

  const search = (e) => {
    e.preventDefault();
    document.activeElement?.blur();
    if (!input) { if (buyerId) showMine(); return; }
    if (input === buyerId) { setRetry((n) => n + 1); return; }
    // One history entry for lookups: phone back returns to your own record
    setParams({ buyer: input }, {
      replace: !!buyerId,
      state: { lookup: buyerId ? !!location.state?.lookup : true }
    });
  };

  const months = visibleMonths(history?.months, history?.year || year);
  const kyc = String(history?.kycStatusText || '');
  const kycOk = /\bOK\b/i.test(kyc) && !/\bNOT\b/i.test(kyc);
  const summary = history?.summary || {};

  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchingMembers, setSearchingMembers] = useState(false);

  useEffect(() => {
    const q = String(input || '').trim();
    if (!token || !showSuggestions || q.length < 2) {
      setSuggestions([]);
      setSearchingMembers(false);
      return undefined;
    }
    let alive = true;
    setSearchingMembers(true);
    const t = setTimeout(() => {
      fetch(`${API_BASE}/rcm-insights/search-members?q=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then((r) => r.json())
        .then((res) => {
          if (alive) setSuggestions(res?.success && Array.isArray(res.data) ? res.data : []);
        })
        .catch(() => {
          if (alive) setSuggestions([]);
        })
        .finally(() => {
          if (alive) setSearchingMembers(false);
        });
    }, 220);

    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [input, token, showSuggestions]);

  const selectMember = (m) => {
    setInput(m.buyerId);
    setShowSuggestions(false);
    setSuggestions([]);
    setParams({ buyer: m.buyerId });
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const cleaned = String(input || '').trim();
    if (/^\d{4,12}$/.test(cleaned)) {
      setShowSuggestions(false);
      search(e);
      return;
    }
    if (suggestions.length > 0) {
      selectMember(suggestions[0]);
    }
  };

  return (
    <main className="bi-page">
      <div className="bi-container">
        <h1 className="bi-title">Purchase history</h1>
        <ClosingTimer />

        {!token ? (
          <div className="bi-card bi-empty">
            <h2>Connect your RCM ID</h2>
            <p>Sign in once to see your purchases and PV.</p>
            <Link to="/lifelines" className="bi-button">Connect RCM ID</Link>
          </div>
        ) : (
          <>
            <div className="bi-search-wrap">
              <form onSubmit={handleSearchSubmit} className="bi-search" role="search">
                <div className="bi-field">
                  <input
                    type="text"
                    enterKeyHint="search"
                    autoComplete="off"
                    aria-label="Search by name or associate ID"
                    placeholder="Search by name or associate ID"
                    value={input}
                    onFocus={() => setShowSuggestions(true)}
                    onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setShowSuggestions(true);
                    }}
                  />
                  {input && (
                    <button
                      type="button"
                      aria-label="Clear"
                      onClick={() => {
                        setInput('');
                        setSuggestions([]);
                        setShowSuggestions(false);
                      }}
                    >
                      ?
                    </button>
                  )}
                </div>
                <button type="submit" className="bi-button">Search</button>
              </form>

              {showSuggestions && String(input || '').trim().length >= 2 && (
                <div className="bi-suggest-list" role="listbox">
                  {searchingMembers ? (
                    <div className="bi-suggest-empty">Searching team...</div>
                  ) : suggestions.length === 0 ? (
                    <div className="bi-suggest-empty">No matching member found</div>
                  ) : (
                    suggestions.map((m) => (
                      <button
                        key={m.buyerId}
                        type="button"
                        className="bi-suggest-item"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectMember(m);
                        }}
                      >
                        <span className="bi-suggest-name">{m.name || 'Associate'}</span>
                        <span className="bi-suggest-meta">ID: {m.buyerId}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {buyerId && (
              <button type="button" className="bi-link" onClick={showMine}>Show my history</button>
            )}

            <p className="bi-label">Financial year</p>
            <div className="bi-years" role="group" aria-label="Financial year">
              {years.map((fy) => (
                <button
                  key={fy}
                  type="button"
                  aria-pressed={year === fy}
                  onClick={() => setYear(fy)}
                >
                  {fy}
                </button>
              ))}
            </div>

            {loading && <div className="bi-skeleton" role="status" aria-label="Loading" />}

            {error && (
              <div className="bi-card bi-empty" role="alert">
                <p>{error}</p>
                <button type="button" className="bi-button" onClick={() => setRetry((n) => n + 1)}>
                  Try again
                </button>
              </div>
            )}

            {!loading && history && (
              <>
                <section className="bi-hero">
                  <div className="bi-who">
                    <div>
                      <h2>{history.name || 'Associate'}</h2>
                      <p>ID {history.buyerId}</p>
                    </div>
                    {history.terminated
                      ? <span className="bi-badge danger">Terminated</span>
                      : kyc && <span className={`bi-badge ${kycOk ? 'ok' : 'warn'}`}>{kyc}</span>}
                  </div>
                  <p className="bi-total">{num(summary.totalPv)} <small>PV this year</small></p>
                  <dl className="bi-stats">
                    <div><dt>Total purchase</dt><dd>₹{num(summary.totalAmount)}</dd></div>
                    <div><dt>Active months</dt><dd>{summary.activeMonths || 0}</dd></div>
                    <div><dt>5,000+ PV months</dt><dd>{summary.diamondClubMonths || 0}</dd></div>
                  </dl>
                </section>

                <section className="bi-card bi-sheet">
                  {months.length === 0 ? (
                    <p className="bi-muted">No records for this year.</p>
                  ) : (
                    <table>
                      <thead>
                        <tr><th>Month</th><th>PV</th><th>Amount (₹)</th></tr>
                      </thead>
                      <tbody>
                        {months.map((m, i) => {
                          const pv = Number(m.pv || 0);
                          return (
                            <tr key={`${m.monthNo}-${i}`} className={pv > 0 ? '' : 'idle'}>
                              <th scope="row">{monthLabel(m, history.year || year)}</th>
                              <td><span className={pv >= CLUB_PV ? 'club' : ''}>{num(pv)}</span></td>
                              <td>{num(m.amount)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th scope="row">Total</th>
                          <td>{num(summary.totalPv)}</td>
                          <td>{num(summary.totalAmount)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}