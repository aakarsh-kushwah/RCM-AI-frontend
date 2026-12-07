import React from 'react';

/**
 * Active / Inactive / Terminated switch for the Reports tab.
 * Only the labels are shown. The count of the selected item pops up
 * (with a bounce) just above it.
 *
 * <StatusSwitch
 *   value={view}                       // 'active' | 'inactive' | 'terminated'
 *   onChange={setView}
 *   formatNumber={formatNumber}
 *   items={[
 *     { key: 'active', label: 'Active', count: activeCount, tone: 'ok' },
 *     { key: 'inactive', label: 'Inactive', count: inactiveCount, tone: 'warn' },
 *     { key: 'terminated', label: 'Terminated', count: terminatedCount, tone: 'bad' }
 *   ]}
 * />
 */
export default function StatusSwitch({ value, onChange, items = [], formatNumber = (n) => n }) {
  return (
    <div className="ll-sw" role="tablist" aria-label="Member status">
      {items.map((it) => {
        const on = it.key === value;
        return (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={on}
            className={`ll-sw-btn ${it.tone || ''}${on ? ' on' : ''}`}
            onClick={() => onChange && onChange(it.key)}
          >
            {on && (
              /* key = value so the bounce replays on every change */
              <span key={`${it.key}-${value}`} className="ll-sw-count" aria-live="polite">
                {formatNumber(Number(it.count) || 0)}
              </span>
            )}
            <span className="ll-sw-label">{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}