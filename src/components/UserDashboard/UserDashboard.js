/**
 * @file UserDashboard.jsx
 * @description Team Dekho – premium partner dashboard.
 *
 * LAUNCH MODE: only "Lifelines" is live right now.
 * Every other feature is shown as "Coming soon" and cannot be opened.
 *
 * To go live with a feature later, flip its flag in FEATURES below to true.
 * To bring the upgrade UI back, set SHOW_UPGRADE to true.
 *
 * Built to stay cheap at very high traffic:
 *  - No scroll listener: the "scrolled" top-bar state comes from an IntersectionObserver sentinel.
 *  - One delegated pointer handler (rAF-throttled) drives the card spotlight instead of one per card.
 *  - Every card is memoised and receives only primitives, so a state change (menu open, bell
 *    toggle...) never re-renders the grids.
 *  - Document listeners (outside click / Escape) exist only while the profile menu is open.
 *  - Reveal animation is toggled on the DOM (zero React renders) and is armed before first paint.
 *  - Live cards are real <Link>/<a> elements: native prefetch-friendly, middle-click, right-click.
 */

import React, {
    useState,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useCallback,
    memo,
} from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
    ChevronRight, Zap, Star, TrendingUp, LogOut, ArrowUpRight, Sparkles, Bell, BellOff, X,
    Film, Download, Package, Youtube, Video, Check, Crown, Award, Trophy, Share2, Smartphone,
    TreePine, Lock, Clock,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import usePushNotification from '../../hooks/usePushNotification';
import useInstallPrompt from '../../hooks/useInstallPrompt';
import { playInstallAbsorb } from '../../utils/installFx';
import BrandLogo from '../../components/BrandLogo/BrandLogo';
import './UserDashboard.css';

/* ------------------------------------------------------------------ */
/* Feature switches (edit these to go live)                            */
/* ------------------------------------------------------------------ */

const FEATURES = {
    lifelines: true,   // LIVE
    insights: true,    // LIVE
    assistant: false,  // coming soon
    meeting: false,    // coming soon
    shorts: false,     // coming soon
    leaders: false,    // coming soon
    products: false,   // coming soon
    growth: false,     // coming soon
    channels: false,   // coming soon
};

// Upgrade / Pro UI (banner, upgrade pill, PRO badge). Hidden for now.
const SHOW_UPGRADE = false;

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

const TEAM_DEKHO_URL = process.env.REACT_APP_TEAM_DEKHO_URL || 'https://teamdekho.com';

const SHARE_URL = process.env.REACT_APP_SHARE_URL || 'https://www.teamdekho.in';
const SHARE_TEXT =
    'Join me on Team Dekho: training videos, product demos, an AI assistant and HD meetings, all in one app.';

const PAGE_BG = '#f4f5fc';
const NAV_BG = '#f4f5fc';

const NAV_ITEMS = [
    { key: 'lifelines', path: '/lifelines', label: 'Lifelines', icon: TreePine, featured: true },
    { key: 'assistant', path: '/chat', label: 'Assistant', icon: Zap },
];

const MODULES = [
    { key: 'shorts', path: '/shorts', title: 'Shorts', sub: '60s micro-learning and sales hacks', cta: 'Explore Feed', icon: Film, tone: 'rose' },
    { key: 'leaders', path: '/leaders-videos', title: 'Leader Academy', sub: 'Training from top direct-selling leaders', cta: 'Watch Classes', icon: Star, tone: 'teal', badge: 'Academy' },
    { key: 'products', path: '/products-videos', title: 'Product Catalog', sub: 'Browse items with visual guides and demos', cta: 'Browse Products', icon: Package, tone: 'orange', badge: 'Catalog' },
    { key: 'growth', path: '/daily-report', title: 'Growth & PV', sub: "Full breakdown of this month's numbers", cta: 'View Reports', icon: TrendingUp, tone: 'green', badge: 'Analytics' },
    { key: 'channels', path: '/channels-videos', title: 'Official Channels', sub: 'Auto-synced YouTube feeds and live broadcasts', cta: 'Open Channels', icon: Youtube, tone: 'sky', badge: 'Live', live: true },
];

const INSTALL_COPY = {
    prompting: ['Confirm to continue', 'Tap “Install” in the box your browser just opened.'],
    installing: ['Installing Team Dekho…', 'Setting things up on your device. Please keep this screen open.'],
    success: ['Installed successfully', 'Team Dekho is now on your device.'],
    leaving: ['Finding its place…', 'Watch the top right: the app is flying into your profile icon.'],
};

const INSTALL_STEPS = ['Confirm', 'Install', 'Done'];

const PERKS = [
    { key: 'fast', label: 'Opens faster', Icon: Zap },
    { key: 'full', label: 'Full screen', Icon: Smartphone },
    { key: 'icon', label: 'Home screen icon', Icon: Sparkles },
];

const HINT_IOS = 'Tap the Share button in Safari, then choose “Add to Home Screen”.';
const HINT_OTHER = 'Open your browser menu (⋮) and tap “Install app” or “Add to Home screen”.';
const HINT_DEFAULT = 'Opens in one tap from your home screen, full screen, just like a native app.';

/* ------------------------------------------------------------------ */
/* Helpers / hooks                                                     */
/* ------------------------------------------------------------------ */

const getGreeting = () => {
    const h = new Date().getHours();
    if (h < 5) return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
};

/** "LEELADHAR  kushwah" -> "Leeladhar Kushwah" */
const toProperName = (v) =>
    String(v || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');

/**
 * Photo linked to the user's email (Gravatar, SHA-256).
 * d=404 makes the image fail when there is no photo, so the Avatar falls back to the letter.
 */
const useEmailPhoto = (email) => {
    const [url, setUrl] = useState('');
    useEffect(() => {
        const clean = String(email || '').trim().toLowerCase();
        if (!clean || typeof window === 'undefined' || !window.crypto?.subtle || typeof TextEncoder === 'undefined') {
            setUrl('');
            return undefined;
        }
        let off = false;
        window.crypto.subtle
            .digest('SHA-256', new TextEncoder().encode(clean))
            .then((buf) => {
                if (off) return;
                const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
                setUrl(`https://gravatar.com/avatar/${hex}?s=240&d=404`);
            })
            .catch(() => {});
        return () => {
            off = true;
        };
    }, [email]);
    return url;
};

const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const shareApp = async () => {
    const data = { title: 'Team Dekho', text: SHARE_TEXT, url: SHARE_URL };

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
            await navigator.share(data);
            return 'shared';
        } catch (err) {
            if (err && err.name === 'AbortError') return 'cancelled';
        }
    }

    const full = `${SHARE_TEXT} ${SHARE_URL}`;
    try {
        await navigator.clipboard.writeText(full);
        return 'copied';
    } catch {
        // Fallback below
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = full;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok ? 'copied' : 'failed';
    } catch {
        return 'failed';
    }
};

const useDocumentChrome = () => {
    useEffect(() => {
        const html = document.documentElement;
        const body = document.body;
        const root = document.getElementById('root');

        const prevHtml = [html.style.background, html.style.colorScheme];
        const prevBody = [body.style.background, body.style.margin];
        const prevRoot = root
            ? [root.style.maxWidth, root.style.padding, root.style.margin, root.style.width, root.style.textAlign]
            : null;

        html.style.background = PAGE_BG;
        html.style.colorScheme = 'light';
        // Dark mode is removed: clear any dark class a saved theme may have left behind.
        html.classList.remove('dark');
        body.classList.remove('dark');
        body.style.background = PAGE_BG;
        body.style.margin = '0';
        if (root) {
            root.style.maxWidth = 'none';
            root.style.padding = '0';
            root.style.margin = '0';
            root.style.width = '100%';
            root.style.textAlign = 'left';
        }

        let theme = document.querySelector('meta[name="theme-color"]');
        const themeCreated = !theme;
        if (!theme) {
            theme = document.createElement('meta');
            theme.setAttribute('name', 'theme-color');
            document.head.appendChild(theme);
        }
        const prevTheme = theme.getAttribute('content');
        theme.setAttribute('content', NAV_BG);

        const vp = document.querySelector('meta[name="viewport"]');
        const prevVp = vp ? vp.getAttribute('content') : null;
        if (vp && !/viewport-fit/.test(prevVp || '')) {
            vp.setAttribute('content', `${prevVp}, viewport-fit=cover`);
        }

        return () => {
            [html.style.background, html.style.colorScheme] = prevHtml;
            [body.style.background, body.style.margin] = prevBody;
            if (root && prevRoot) {
                [root.style.maxWidth, root.style.padding, root.style.margin, root.style.width, root.style.textAlign] = prevRoot;
            }
            if (themeCreated) theme.remove();
            else if (prevTheme !== null) theme.setAttribute('content', prevTheme);
            if (vp && prevVp !== null) vp.setAttribute('content', prevVp);
        };
    }, []);
};

const useSpotlight = () => {
    const raf = useRef(0);
    const pending = useRef(null);

    useEffect(() => () => cancelAnimationFrame(raf.current), []);

    return useCallback((e) => {
        if (e.pointerType !== 'mouse') return;
        const el = e.target.closest?.('[data-spot]');
        if (!el) return;
        pending.current = { el, x: e.clientX, y: e.clientY };
        if (raf.current) return;
        raf.current = requestAnimationFrame(() => {
            raf.current = 0;
            const p = pending.current;
            if (!p) return;
            const r = p.el.getBoundingClientRect();
            p.el.style.setProperty('--mx', `${p.x - r.left}px`);
            p.el.style.setProperty('--my', `${p.y - r.top}px`);
        });
    }, []);
};

/* ------------------------------------------------------------------ */
/* Small memoised pieces                                               */
/* ------------------------------------------------------------------ */

/**
 * Tries each photo in `srcs` in order (account photo, then email photo).
 * If none loads, shows the first letter of the name.
 */
const Avatar = memo(({ srcs, initial, className = '' }) => {
    const list = srcs || [];
    const listKey = list.join('|');
    const [idx, setIdx] = useState(0);
    useEffect(() => setIdx(0), [listKey]);

    const src = list[idx];
    if (src) {
        return (
            <img
                key={src}
                src={src}
                alt=""
                className={`tdud-avatar tdud-avatar--img ${className}`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setIdx((i) => i + 1)}
            />
        );
    }
    return <span className={`tdud-avatar ${className}`} aria-hidden="true">{initial}</span>;
});

const BellButton = memo(({ supported, permission, enabled, loading, onToggle }) => {
    if (!supported) return null;
    const blocked = permission === 'denied';
    const state = loading ? 'loading' : blocked ? 'blocked' : enabled ? 'on' : 'off';
    const Icon = blocked ? BellOff : Bell;
    const title = blocked
        ? 'Notifications are blocked in your browser settings'
        : enabled ? 'Notifications ON' : 'Notifications OFF';

    return (
        <button
            type="button"
            className={`tdud-icon-btn is-${state}`}
            onClick={onToggle}
            aria-label="Notifications"
            aria-pressed={enabled}
            disabled={blocked || loading}
            title={title}
        >
            <Icon size={20} strokeWidth={1.8} />
            {state === 'on' && <i className="tdud-dot" aria-hidden="true" />}
            {state === 'loading' && <span className="tdud-spin" aria-hidden="true" />}
        </button>
    );
});

const ShareButton = memo(({ variant = 'pill' }) => {
    const [state, setState] = useState('idle');
    const timer = useRef(0);

    useEffect(() => () => clearTimeout(timer.current), []);

    const onClick = useCallback(async () => {
        const result = await shareApp();
        if (result === 'copied' || result === 'failed') {
            setState(result);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setState('idle'), 2400);
        }
    }, []);

    const copied = state === 'copied';
    const failed = state === 'failed';
    const Icon = copied ? Check : Share2;

    const label =
        variant === 'row'
            ? copied ? 'Link copied. Paste it anywhere' : failed ? 'Could not copy the link' : 'Share app with friends'
            : copied ? 'Link copied' : failed ? 'Try again' : 'Share app';

    return (
        <button
            type="button"
            className={`${variant === 'row' ? 'tdud-share-row' : 'tdud-share-btn'} ${copied ? 'is-copied' : ''}`}
            onClick={onClick}
            aria-live="polite"
        >
            <Icon size={variant === 'row' ? 17 : 16} strokeWidth={2.1} />
            <span>{label}</span>
        </button>
    );
});

const SignOutConfirm = memo(({ onCancel, onConfirm }) => (
    <div className="tdud-confirm" role="alertdialog" aria-label="Confirm sign out">
        <span>Sign out of Team Dekho?</span>
        <div className="tdud-confirm-actions">
            <button type="button" className="tdud-mini" onClick={onCancel}>Cancel</button>
            <button type="button" className="tdud-mini is-danger" onClick={onConfirm}>Yes, sign out</button>
        </div>
    </div>
));

/** Small "Coming soon" pill, reused by every locked card. */
const SoonBadge = memo(() => (
    <span className="tdud-badge tdud-badge--soon">
        <Clock size={11} strokeWidth={2.4} />
        Coming soon
    </span>
));

const Hero = memo(({ greeting, displayName, initial, photos, role, premium, pins }) => (
    <section className="tdud-hero" data-reveal style={{ '--i': 0 }} aria-label="Welcome">
        <svg className="tdud-hero-art" viewBox="0 0 260 200" aria-hidden="true">
            <g className="tdud-art-links">
                <path d="M130 30 C130 60 60 60 60 100" />
                <path d="M130 30 C130 60 130 60 130 100" />
                <path d="M130 30 C130 60 200 60 200 100" />
                <path d="M60 100 C60 130 30 130 30 165" />
                <path d="M60 100 C60 130 90 130 90 165" />
                <path d="M130 100 C130 130 115 130 115 165" />
                <path d="M130 100 C130 130 145 130 145 165" />
                <path d="M200 100 C200 130 170 130 170 165" />
                <path d="M200 100 C200 130 230 130 230 165" />
            </g>
            <g className="tdud-art-nodes">
                <circle cx="130" cy="30" r="9" className="is-root" />
                <circle cx="60" cy="100" r="7" />
                <circle cx="130" cy="100" r="7" />
                <circle cx="200" cy="100" r="7" />
                <circle cx="30" cy="165" r="5" />
                <circle cx="90" cy="165" r="5" />
                <circle cx="115" cy="165" r="5" />
                <circle cx="145" cy="165" r="5" />
                <circle cx="170" cy="165" r="5" />
                <circle cx="230" cy="165" r="5" />
            </g>
        </svg>

        {/* Partner / Premium Partner: top-right corner */}
        <span className={`tdud-tier tdud-tier--corner ${premium ? 'is-premium' : ''}`}>
            {premium && <Crown size={14} strokeWidth={2.2} />}
            {role}
        </span>

        <div className="tdud-hero-main">
            <span className="tdud-hero-avatar">
                <Avatar srcs={photos} initial={initial} />
            </span>
            <div className="tdud-hero-text">
                <p className="tdud-hello">{greeting},</p>
                <p className="tdud-name" title={displayName}>{displayName}</p>
            </div>
        </div>

        {pins.length > 0 && (
            <dl className="tdud-pins">
                {pins.map(({ key, label, value, Icon }) => (
                    <div className="tdud-pin" key={key}>
                        <span className="tdud-pin-icon"><Icon size={16} strokeWidth={2} /></span>
                        <span className="tdud-pin-copy">
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                        </span>
                    </div>
                ))}
            </dl>
        )}
    </section>
));

/* Lifelines: the live feature, shown right under the welcome card */
const LifelinesCard = memo(() => (
    <Link
        to="/lifelines"
        className="tdud-life"
        data-spot
        data-reveal
        style={{ '--i': 1 }}
        aria-label="Open Lifelines: your group tree and live PV"
    >
        <span className="tdud-life-tile"><TreePine size={26} strokeWidth={1.8} /></span>
        <span className="tdud-life-copy">
            <span className="tdud-life-kicker"><i className="tdud-live-dot" /> Live group data</span>
            <span className="tdud-life-title">
                Lifelines <em>लाइफ लाइन</em>
            </span>
            <span className="tdud-life-sub">Your group tree, total PV, legs and active buyers in one place.</span>
        </span>
        <span className="tdud-life-cta">
            <span>Open Lifelines</span>
            <ArrowUpRight size={17} strokeWidth={2.2} />
        </span>
    </Link>
));

const InstallSteps = memo(({ index }) => (
    <div className="tdud-steps" role="group" aria-label="Install progress">
        {INSTALL_STEPS.map((label, i) => {
            const done = i < index || index === 2;
            const active = i === index && index < 2;
            return (
                <React.Fragment key={label}>
                    <span className={`tdud-step ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`}>
                        <span className="tdud-step-dot">
                            {done ? <Check size={12} strokeWidth={3.2} /> : i + 1}
                        </span>
                        {label}
                    </span>
                    {i < INSTALL_STEPS.length - 1 && (
                        <span className={`tdud-step-bar ${i < index ? 'is-done' : ''}`} aria-hidden="true" />
                    )}
                </React.Fragment>
            );
        })}
    </div>
));

const InstallCard = memo(({ status, installed, canInstall, isIOS, onInstall, targetRef, fxRef, onDocked }) => {
    const wrapRef = useRef(null);
    const cardRef = useRef(null);
    const barRef = useRef(null);
    const pctRef = useRef(null);
    const progress = useRef(0);
    const prevStatus = useRef(status);
    const alive = useRef(true);

    const [stage, setStage] = useState('live');
    const [showHint, setShowHint] = useState(false);

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    const paint = useCallback((p) => {
        progress.current = p;
        if (barRef.current) barRef.current.style.transform = `scaleX(${p})`;
        if (pctRef.current) pctRef.current.textContent = `${Math.round(p * 100)}%`;
    }, []);

    useEffect(() => {
        if (prevStatus.current === 'prompting' && status === 'idle') setShowHint(true);
        prevStatus.current = status;
    }, [status]);

    useEffect(() => {
        if (status !== 'installing' || installed) return undefined;
        const t0 = performance.now();
        let raf = 0;
        const tick = (now) => {
            paint(0.92 * (1 - Math.exp(-(now - t0) / 6000)));
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [status, installed, paint]);

    useEffect(() => {
        if (!installed) return undefined;
        const from = progress.current;
        const t0 = performance.now();
        let raf = 0;
        const tick = (now) => {
            const k = Math.min(1, (now - t0) / 450);
            paint(from + (1 - from) * (1 - Math.pow(1 - k, 3)));
            if (k < 1) raf = requestAnimationFrame(tick);
            else setStage((s) => (s === 'live' ? 'success' : s));
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [installed, paint]);

    useEffect(() => {
        if (stage !== 'success') return undefined;
        const timer = setTimeout(async () => {
            if (!alive.current) return;
            setStage('leaving');
            if (!prefersReducedMotion()) {
                try {
                    await playInstallAbsorb({
                        wrapper: wrapRef.current,
                        card: cardRef.current,
                        target: targetRef.current,
                        layer: fxRef.current,
                    });
                } catch {
                    // Ignore FX errors
                }
            }
            if (alive.current) onDocked();
        }, 1400);
        return () => clearTimeout(timer);
    }, [stage, targetRef, fxRef, onDocked]);

    const toggleHint = useCallback(() => setShowHint((v) => !v), []);

    const mode =
        stage === 'success' ? 'success'
            : stage === 'leaving' ? 'leaving'
                : installed || status === 'installing' ? 'installing'
                    : status === 'prompting' ? 'prompting'
                        : 'idle';

    let title = 'Get the Team Dekho app';
    let sub = HINT_DEFAULT;
    if (mode === 'idle') {
        if (showHint && !canInstall) sub = isIOS ? HINT_IOS : HINT_OTHER;
    } else {
        [title, sub] = INSTALL_COPY[mode];
    }

    const stepIndex = mode === 'prompting' ? 0 : mode === 'installing' ? 1 : 2;
    const showProgress = mode === 'installing' || mode === 'success' || mode === 'leaving';
    const finished = mode === 'success' || mode === 'leaving';

    return (
        <div className="tdud-install-wrap" ref={wrapRef}>
            <section
                ref={cardRef}
                className={`tdud-install is-${mode}`}
                data-reveal
                style={{ '--i': 2 }}
                aria-label="Install app"
                aria-busy={mode === 'installing' || mode === 'prompting'}
            >
                <span className="tdud-install-icon">
                    {finished
                        ? <Check size={22} strokeWidth={2.6} />
                        : <Download size={21} strokeWidth={2} />}
                </span>

                <span className="tdud-install-copy" aria-live="polite">
                    <strong>{title}</strong>
                    <em>{sub}</em>
                </span>

                {mode === 'idle' && (
                    <div className="tdud-install-actions">
                        <button
                            type="button"
                            className="tdud-install-btn"
                            onClick={canInstall ? onInstall : toggleHint}
                        >
                            <Download size={16} strokeWidth={2.2} />
                            <span>{canInstall ? 'Install app' : 'How to install'}</span>
                        </button>
                        <ShareButton />
                    </div>
                )}

                {mode === 'idle' && (
                    <ul className="tdud-perks" aria-label="Why install">
                        {PERKS.map(({ key, label, Icon }) => (
                            <li key={key}><Icon size={13} strokeWidth={2.2} />{label}</li>
                        ))}
                    </ul>
                )}

                {mode === 'prompting' && (
                    <span className="tdud-install-wait">
                        <i className="tdud-spin tdud-spin--inline" aria-hidden="true" />
                        Waiting for you…
                    </span>
                )}

                {mode !== 'idle' && <InstallSteps index={stepIndex} />}

                {showProgress && (
                    <div className="tdud-progress" role="progressbar" aria-label="Installing Team Dekho" aria-valuemin={0} aria-valuemax={100}>
                        <span className="tdud-progress-track">
                            <span className="tdud-progress-fill" ref={barRef} />
                        </span>
                        <span className="tdud-progress-pct" ref={pctRef}>0%</span>
                    </div>
                )}
            </section>
        </div>
    );
});

const DockedTip = memo(({ onClose }) => (
    <div className="tdud-tip" role="status">
        <span className="tdud-tip-check"><Check size={16} strokeWidth={3} /></span>
        <span className="tdud-tip-copy">
            <strong>App installed on your phone</strong>
            <span>
                Go to your phone’s home screen or app drawer, where all your apps are, and
                tap the <b>Team Dekho</b> icon to open it.
            </span>
        </span>
        <button type="button" className="tdud-tip-btn" onClick={onClose}>Got it</button>
    </div>
));

const InstalledRow = memo(({ fresh, standalone }) => (
    <div className={`tdud-sheet-app ${fresh ? 'is-fresh' : ''}`}>
        <div className="tdud-sheet-app-top">
            <span className="tdud-sheet-app-icon"><Download size={17} strokeWidth={2} /></span>
            <span className="tdud-sheet-app-copy">
                <strong>Team Dekho app</strong>
                <em>{standalone ? 'You are using the app' : 'Installed on this device'}</em>
            </span>
            <span className="tdud-sheet-app-ok" role="img" aria-label="Installed">
                <Check size={14} strokeWidth={3} />
            </span>
        </div>
        {!standalone && (
            <p className="tdud-sheet-app-how">
                <b>Where is it?</b> Go to your phone’s home screen or app drawer, where
                all your apps and wallpaper are, and look for the Team Dekho icon.
            </p>
        )}
    </div>
));

const AiCard = memo(({ live, isPremium }) => {
    const body = (
        <>
            <span className="tdud-tile tdud-tile--ai"><Sparkles size={24} strokeWidth={1.8} /></span>
            <span className="tdud-feature-copy">
                <span className="tdud-feature-title">Your Assistant</span>
                <span className="tdud-feature-sub">Ask about PV, products, training, anything</span>
            </span>
        </>
    );

    if (!live) {
        return (
            <article
                className="tdud-feature tdud-feature--ai is-locked"
                data-reveal
                style={{ '--i': 3 }}
                aria-disabled="true"
                aria-label="Your Assistant, coming soon"
            >
                <div className="tdud-feature-link">
                    {body}
                    <span className="tdud-cta tdud-cta--soon">
                        <Lock size={15} strokeWidth={2.2} />
                        <span>Coming soon</span>
                    </span>
                </div>
                <SoonBadge />
            </article>
        );
    }

    return (
        <article className="tdud-feature tdud-feature--ai" data-spot data-reveal style={{ '--i': 3 }}>
            <Link to="/chat" className="tdud-feature-link" aria-label="Open your AI assistant">
                {body}
                <span className="tdud-cta">
                    <span>Open assistant</span>
                    <ArrowUpRight size={16} strokeWidth={2.2} />
                </span>
            </Link>
            {SHOW_UPGRADE && (isPremium ? (
                <span className="tdud-pro" aria-label="Pro user"><Crown size={13} strokeWidth={2.4} /> PRO</span>
            ) : (
                <Link to="/payment-setup" className="tdud-upgrade-pill" aria-label="Upgrade to Pro">
                    Upgrade <ChevronRight size={14} />
                </Link>
            ))}
        </article>
    );
});

const TeamCard = memo(({ live }) => {
    const top = (
        <span className="tdud-team-top">
            <span className="tdud-plate"><BrandLogo /></span>
            {live
                ? <span className="tdud-chip"><i className="tdud-live-dot" /> HD Meetings</span>
                : <SoonBadge />}
        </span>
    );
    const copy = (
        <span className="tdud-feature-copy">
            <span className="tdud-feature-title">Start a Video Meeting</span>
            <span className="tdud-feature-sub">Crystal-clear team calls, up to 90% cheaper than Zoom</span>
        </span>
    );

    if (!live) {
        return (
            <article
                className="tdud-feature tdud-feature--team is-locked"
                data-reveal
                style={{ '--i': 4 }}
                aria-disabled="true"
                aria-label="Video meetings, coming soon"
            >
                <div className="tdud-feature-link">
                    {top}
                    {copy}
                    <span className="tdud-cta tdud-cta--soon">
                        <Lock size={15} strokeWidth={2.2} />
                        <span>Coming soon</span>
                    </span>
                </div>
            </article>
        );
    }

    return (
        <article className="tdud-feature tdud-feature--team" data-spot data-reveal style={{ '--i': 4 }}>
            <a
                href={TEAM_DEKHO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="tdud-feature-link"
                aria-label="Start a Team Dekho video meeting (opens in a new tab)"
            >
                {top}
                {copy}
                <span className="tdud-cta tdud-cta--aqua">
                    <Video size={16} strokeWidth={2.2} />
                    <span>Start Meeting</span>
                    <ArrowUpRight size={16} strokeWidth={2.2} />
                </span>
            </a>
        </article>
    );
});

/* Kept for later: rendered only when SHOW_UPGRADE is true. */
const UpgradeBanner = memo(() => (
    <section className="tdud-upgrade" data-reveal style={{ '--i': 5 }} aria-label="Upgrade to Pro">
        <span className="tdud-upgrade-icon"><Sparkles size={20} strokeWidth={2} /></span>
        <span className="tdud-upgrade-text">
            <strong>Unlock Pro AI &amp; Tools</strong>
            <span>Unlimited 24x7 AI chat support, downline tracking and business calculators.</span>
        </span>
        <Link to="/payment-setup" className="tdud-upgrade-btn">
            Upgrade to Pro <ChevronRight size={16} />
        </Link>
    </section>
));

const ModuleCard = memo(({ item, index, live }) => {
    const Icon = item.icon;
    const style = { '--i': index + 5 };

    if (!live) {
        return (
            <div
                className="tdud-app is-locked"
                data-tone={item.tone}
                data-reveal
                style={style}
                aria-disabled="true"
                aria-label={`${item.title}, coming soon`}
            >
                <span className="tdud-app-head">
                    <span className="tdud-tile"><Icon size={22} strokeWidth={1.9} /></span>
                    <SoonBadge />
                </span>
                <span className="tdud-app-body">
                    <span className="tdud-app-title">{item.title}</span>
                    <span className="tdud-app-sub">{item.sub}</span>
                </span>
                <span className="tdud-app-foot">
                    <span className="tdud-soon-note"><Lock size={13} strokeWidth={2.3} /> Coming soon</span>
                </span>
            </div>
        );
    }

    return (
        <Link
            to={item.path}
            className="tdud-app"
            data-tone={item.tone}
            data-spot
            data-reveal
            style={style}
        >
            <span className="tdud-app-head">
                <span className="tdud-tile"><Icon size={22} strokeWidth={1.9} /></span>
                {item.badge && (
                    <span className="tdud-badge">
                        {item.live && <i className="tdud-live-dot" />}
                        {item.badge}
                    </span>
                )}
            </span>
            <span className="tdud-app-body">
                <span className="tdud-app-title">{item.title}</span>
                {item.alt && <span className="tdud-app-alt">{item.alt}</span>}
                <span className="tdud-app-sub">{item.sub}</span>
            </span>
            <span className="tdud-app-foot">
                <span>{item.cta}</span>
                <span className="tdud-go" aria-hidden="true"><ArrowUpRight size={16} strokeWidth={2.2} /></span>
            </span>
        </Link>
    );
});

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const UserDashboard = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { user, logout } = useAuth();
    const { supported, permission, enabled, loading, enable, disable } = usePushNotification();
    const { status, canInstall, installed, standalone, isIOS, promptInstall } = useInstallPrompt();

    const [scrolled, setScrolled] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [confirmingLogout, setConfirmingLogout] = useState(false);
    const [docked, setDocked] = useState(installed);
    const [freshDock, setFreshDock] = useState(false);

    const profileRef = useRef(null);
    const avatarBtnRef = useRef(null);
    const fxRef = useRef(null);
    const mainRef = useRef(null);
    const sentinelRef = useRef(null);
    const loggingOutRef = useRef(false);

    const onSpotlight = useSpotlight();
    useDocumentChrome();

    const isPremium = user?.status === 'premium';
    const greeting = useMemo(getGreeting, []);
    const displayName = useMemo(() => toProperName(user?.fullName) || 'Partner', [user?.fullName]);
    const firstName = useMemo(() => displayName.split(' ')[0], [displayName]);
    const initial = firstName.charAt(0).toUpperCase();
    const role = user?.role === 'ADMIN' ? 'Admin' : isPremium ? 'Premium Partner' : 'Partner';
    const emailPhoto = useEmailPhoto(user?.email);
    const rcmBuyerId = useMemo(() => {
        const fromUser = user?.buyer_id || user?.buyerId || user?.rcm_buyer_id || user?.rcmBuyerId || user?.dist_no || '';
        if (fromUser) return String(fromUser).replace(/\D/g, '');
        try {
            return String(localStorage.getItem('rcm_active_buyer_id') || localStorage.getItem('rcm_buyer_id') || '').replace(/\D/g, '');
        } catch {
            return '';
        }
    }, [user?.buyer_id, user?.buyerId, user?.rcm_buyer_id, user?.rcmBuyerId, user?.dist_no]);
    const rcmAvatarUrl = useMemo(() => {
        if (!rcmBuyerId) return '';
        const raw = String(
            process.env.REACT_APP_API_URL ||
            process.env.REACT_APP_BACKEND_URL ||
            process.env.REACT_APP_API_BASE_URL ||
            ''
        ).trim().replace(/\/+$/, '');
        const apiRoot = raw ? (raw.endsWith('/api') ? raw : `${raw}/api`) : '/api';
        return `${apiRoot}/lifelines/avatar/${rcmBuyerId}`;
    }, [rcmBuyerId]);
    // Account photo -> email photo -> RCM portal photo -> first letter.
    const photos = useMemo(() => {
        const list = [
            user?.user_image,
            user?.photoURL,
            user?.photo_url,
            user?.picture,
            user?.avatar,
            user?.profile_image,
            emailPhoto,
            rcmAvatarUrl,
        ]
            .map((v) => (typeof v === 'string' ? v.trim() : ''))
            .filter(Boolean);
        return Array.from(new Set(list));
    }, [user?.user_image, user?.photoURL, user?.photo_url, user?.picture, user?.avatar, user?.profile_image, emailPhoto, rcmAvatarUrl]);
    const appInstalledInMenu = docked && installed;
    const showInstallCard = !appInstalledInMenu;

    const pins = useMemo(() => {
        const current = user?.pin_data?.current_pin_name?.pin_description;
        const max = user?.pin_data?.max_pin_name?.pin_description;
        return [
            current && { key: 'current', label: 'Current pin', value: current, Icon: Award },
            max && { key: 'max', label: 'Max pin', value: max, Icon: Trophy },
        ].filter(Boolean);
    }, [user?.pin_data]);

    const quickLive = FEATURES.assistant || FEATURES.meeting;
    const toolsLive = MODULES.some((m) => FEATURES[m.key]);

    useEffect(() => {
        const el = sentinelRef.current;
        if (!el || !('IntersectionObserver' in window)) return undefined;
        const io = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting), { threshold: 0 });
        io.observe(el);
        return () => io.disconnect();
    }, []);

    useEffect(() => {
        if (!profileOpen) return undefined;
        const close = () => {
            setProfileOpen(false);
            setConfirmingLogout(false);
        };
        const onPointerDown = (e) => {
            if (profileRef.current && !profileRef.current.contains(e.target)) close();
        };
        const onKey = (e) => {
            if (e.key === 'Escape') close();
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKey);
            setFreshDock(false);
        };
    }, [profileOpen]);

    useLayoutEffect(() => {
        const root = mainRef.current;
        if (!root || !('IntersectionObserver' in window) || prefersReducedMotion()) return undefined;

        root.classList.add('is-armed');
        const nodes = root.querySelectorAll('[data-reveal]:not(.is-in)');
        const io = new IntersectionObserver(
            (entries) => {
                entries.forEach((en) => {
                    if (en.isIntersecting) {
                        en.target.classList.add('is-in');
                        io.unobserve(en.target);
                    }
                });
            },
            { rootMargin: '0px 0px -6% 0px', threshold: 0.05 }
        );
        nodes.forEach((n) => io.observe(n));
        return () => io.disconnect();
    }, [isPremium, showInstallCard]);

    const performLogout = useCallback(async () => {
        if (loggingOutRef.current) return;
        loggingOutRef.current = true;
        try {
            await logout();
        } catch {
            // Leave dashboard even if logout API fails
        } finally {
            navigate('/login', { replace: true });
        }
    }, [logout, navigate]);

    const handleInstall = useCallback(() => {
        promptInstall();
    }, [promptInstall]);

    const handleDocked = useCallback(() => {
        setDocked(true);
        setFreshDock(true);
    }, []);

    const handleNotificationToggle = useCallback(async () => {
        if (loading || permission === 'denied') return;
        try {
            if (enabled) await disable();
            else await enable();
        } catch {
            // Handled by hook state
        }
    }, [loading, permission, enabled, enable, disable]);

    const askLogout = useCallback(() => setConfirmingLogout(true), []);
    const cancelLogout = useCallback(() => setConfirmingLogout(false), []);
    const toggleProfile = useCallback(() => setProfileOpen((v) => !v), []);
    const closeProfile = useCallback(() => setProfileOpen(false), []);
    const dismissTip = useCallback(() => setFreshDock(false), []);

    return (
        <div className="tdud-shell">
            {/* ---------- SIDEBAR (desktop) ---------- */}
            <aside className="tdud-side">
                <div className="tdud-brand-plate">
                    <BrandLogo />
                </div>

                <div className="tdud-identity">
                    <Avatar srcs={photos} initial={initial} className="tdud-avatar--lg" />
                    <span className="tdud-identity-text">
                        <span className="tdud-identity-name">{firstName}</span>
                        <span className="tdud-identity-role">{role}</span>
                    </span>
                </div>

                <nav className="tdud-nav" aria-label="Primary">
                    {NAV_ITEMS.map((item) => {
                        const Icon = item.icon;
                        if (!FEATURES[item.key]) {
                            return (
                                <span
                                    key={item.label}
                                    className="tdud-nav-item is-locked"
                                    aria-disabled="true"
                                    title="Coming soon"
                                >
                                    <Icon size={19} strokeWidth={1.8} />
                                    <span>{item.label}</span>
                                    <span className="tdud-nav-soon">Soon</span>
                                </span>
                            );
                        }
                        const active = location.pathname === item.path;
                        return (
                            <Link
                                key={item.label}
                                to={item.path}
                                className={`tdud-nav-item ${active ? 'is-active' : ''} ${item.featured ? 'is-featured' : ''}`}
                                aria-current={active ? 'page' : undefined}
                            >
                                <Icon size={19} strokeWidth={1.8} />
                                <span>{item.label}</span>
                                {item.featured && <ChevronRight size={16} className="tdud-nav-go" />}
                            </Link>
                        );
                    })}
                </nav>

                <div className="tdud-signout-zone">
                    <ShareButton variant="row" />
                    {!confirmingLogout ? (
                        <button type="button" className="tdud-signout" onClick={askLogout}>
                            <LogOut size={17} strokeWidth={1.8} />
                            <span>Sign out</span>
                        </button>
                    ) : (
                        <SignOutConfirm onCancel={cancelLogout} onConfirm={performLogout} />
                    )}
                </div>
            </aside>

            {/* ---------- MAIN ---------- */}
            <main className="tdud-main" ref={mainRef}>
                <span ref={sentinelRef} className="tdud-sentinel" aria-hidden="true" />

                <header className={`tdud-topbar ${scrolled ? 'is-scrolled' : ''}`}>
                    <div className="tdud-topbar-brand">
                        <BrandLogo />
                    </div>

                    <div className="tdud-topbar-right">
                        <BellButton
                            supported={supported}
                            permission={permission}
                            enabled={enabled}
                            loading={loading}
                            onToggle={handleNotificationToggle}
                        />

                        <div className="tdud-profile" ref={profileRef}>
                            <button
                                type="button"
                                ref={avatarBtnRef}
                                className={`tdud-avatar-btn ${freshDock && !profileOpen ? 'has-hint' : ''}`}
                                onClick={toggleProfile}
                                aria-label={freshDock && !profileOpen ? 'Account menu, app installed' : 'Account menu'}
                                aria-expanded={profileOpen}
                                aria-haspopup="dialog"
                            >
                                <Avatar srcs={photos} initial={initial} />
                            </button>

                            {freshDock && !profileOpen && <DockedTip onClose={dismissTip} />}

                            {profileOpen && (
                                <div className="tdud-sheet" role="dialog" aria-label="Account">
                                    <div className="tdud-sheet-head">
                                        <Avatar srcs={photos} initial={initial} className="tdud-avatar--lg" />
                                        <span className="tdud-sheet-who">
                                            <strong>{firstName}</strong>
                                            <em>{role}</em>
                                        </span>
                                        <button type="button" className="tdud-sheet-close" onClick={closeProfile} aria-label="Close">
                                            <X size={16} />
                                        </button>
                                    </div>

                                    {pins.length > 0 && (
                                        <ul className="tdud-sheet-pins">
                                            {pins.map(({ key, label, value }) => (
                                                <li key={key}><span>{label}</span><strong>{value}</strong></li>
                                            ))}
                                        </ul>
                                    )}

                                    {appInstalledInMenu && <InstalledRow fresh={freshDock} standalone={standalone} />}

                                    <ShareButton variant="row" />

                                    {!confirmingLogout ? (
                                        <button type="button" className="tdud-sheet-signout" onClick={askLogout}>
                                            <LogOut size={17} strokeWidth={1.8} />
                                            <span>Sign out</span>
                                        </button>
                                    ) : (
                                        <SignOutConfirm onCancel={cancelLogout} onConfirm={performLogout} />
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </header>

                <div className="tdud-content" onPointerMove={onSpotlight}>
                    <h1 className="tdud-sr">Dashboard</h1>

                    <Hero
                        greeting={greeting}
                        displayName={displayName}
                        initial={initial}
                        photos={photos}
                        role={role}
                        premium={isPremium}
                        pins={pins}
                    />

                    {/* Live feature: always on top */}
                    {FEATURES.lifelines && <LifelinesCard />}
                    {FEATURES.insights && (
                        <Link
                            to="/business-insights"
                            className="tdud-life"
                            data-spot
                            data-reveal
                            style={{ '--i': 2, marginTop: 12 }}
                            aria-label="Open Business Insights: 12-month PV, brand spend, KYC and closing timer"
                        >
                            <span className="tdud-life-tile">
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M3 3v18h18" />
                                    <rect x="7" y="10" width="3" height="7" rx="1" />
                                    <rect x="12" y="6" width="3" height="11" rx="1" />
                                    <rect x="17" y="13" width="3" height="4" rx="1" />
                                </svg>
                            </span>
                            <span className="tdud-life-copy">
                                <span className="tdud-life-kicker"><i className="tdud-live-dot" /> Smart analytics</span>
                                <span className="tdud-life-title">Business Insights</span>
                                <span className="tdud-life-sub">12-month PV &amp; spend chart, brand filter, KYC status &amp; closing timer.</span>
                            </span>
                            <span className="tdud-life-cta">
                                <span>Open Insights</span>
                                <ArrowUpRight size={17} strokeWidth={2.2} />
                            </span>
                        </Link>
                    )}

                    {showInstallCard && (
                        <InstallCard
                            status={status}
                            installed={installed}
                            canInstall={canInstall}
                            isIOS={isIOS}
                            onInstall={handleInstall}
                            targetRef={avatarBtnRef}
                            fxRef={fxRef}
                            onDocked={handleDocked}
                        />
                    )}

                    <section aria-labelledby="tdud-h-quick">
                        <h2 className="tdud-h2" id="tdud-h-quick">
                            {quickLive ? 'Quick access' : 'Coming soon'}
                        </h2>
                        {!quickLive && (
                            <p className="tdud-soon-intro">We’re building these for you. They’ll unlock very soon.</p>
                        )}
                        <div className="tdud-feature-grid">
                            <AiCard live={FEATURES.assistant} isPremium={isPremium} />
                            <TeamCard live={FEATURES.meeting} />
                        </div>
                    </section>

                    {SHOW_UPGRADE && !isPremium && <UpgradeBanner />}

                    <section aria-labelledby="tdud-h-tools">
                        <h2 className="tdud-h2" id="tdud-h-tools">
                            {toolsLive ? 'Your toolkit' : 'Also on the way'}
                        </h2>
                        <div className="tdud-app-grid">
                            {MODULES.map((item, i) => (
                                <ModuleCard key={item.path} item={item} index={i} live={FEATURES[item.key]} />
                            ))}
                        </div>
                    </section>
                </div>
            </main>

            <div className="tdud-fx" ref={fxRef} aria-hidden="true" />
        </div>
    );
};

export default UserDashboard;