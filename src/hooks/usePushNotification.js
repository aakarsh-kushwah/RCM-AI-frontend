/**
 * @file usePushNotification.js
 * @description Enterprise-grade, high-scale React Hook for Firebase Cloud Messaging (Web Push).
 * Handles async browser capability detection (isSupported), resilient token syncing,
 * service worker registration guards, and silent background refreshes without uncaught rejections.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getMessaging, getToken, deleteToken, onMessage, isSupported } from 'firebase/messaging';
import { bindLifelinesPushToken } from '../components/Lifelines/lifelinesClient';

// ============================================================
// ⚙️ CONFIGURATION & CONSTANTS (Declared outside hook to prevent re-renders)
// ============================================================
const FIREBASE_CONFIG = {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY || "AIzaSyC9SKf-0yr2ROl5rN0xOGY8lfn_HBBZZ9o",
  authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN || "a-b-teamdekho.firebaseapp.com",
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID || "a-b-teamdekho",
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET || "a-b-teamdekho.firebasestorage.app",
  messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID || "952427097308",
  appId: process.env.REACT_APP_FIREBASE_APP_ID || "1:952427097308:web:ef02981317ffef0b179819",
  measurementId: process.env.REACT_APP_FIREBASE_MEASUREMENT_ID || "G-5JS6KXEM0S",
};

const VAPID_KEY = process.env.REACT_APP_FIREBASE_VAPID_KEY || process.env.REACT_APP_VAPID_KEY || "BDQRZHaPZvHtGb3G4j_QwJRjti6qGyypEJ2IKU5qldL9Hmzq-aPJ-3HHUnsJQchrZjE2-IVb0m3B_ITkgcJUf3g";
const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

const TOKEN_STORAGE_KEY = 'rcm_push_token';
const LAST_SYNC_KEY = 'rcm_push_last_sync';
const PROJECT_STORAGE_KEY = 'rcm_push_project_id';

// Auto-migrate browser PushSubscription when Firebase project / VAPID key changes
const getTokenWithAutoMigrate = async (messaging, registration, forceReset = false) => {
  const needsMigration =
    forceReset ||
    (typeof window !== 'undefined' &&
      localStorage.getItem(PROJECT_STORAGE_KEY) !== FIREBASE_CONFIG.projectId);

  if (needsMigration) {
    try {
      const existingSub = await registration.pushManager?.getSubscription();
      if (existingSub) {
        await existingSub.unsubscribe();
      }
      await registration.update().catch(() => {});
    } catch (err) {
      console.warn('[FCM] Legacy subscription cleanup warning:', err?.message || err);
    }
  }

  try {
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: registration,
    });
    if (token && typeof window !== 'undefined') {
      localStorage.setItem(PROJECT_STORAGE_KEY, FIREBASE_CONFIG.projectId);
    }
    return token;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (!needsMigration && /applicationServerKey|different|InvalidStateError|sender/i.test(msg)) {
      const existingSub = await registration.pushManager?.getSubscription().catch(() => null);
      if (existingSub) {
        await existingSub.unsubscribe().catch(() => {});
      }
      const retryToken = await getToken(messaging, {
        vapidKey: VAPID_KEY,
        serviceWorkerRegistration: registration,
      });
      if (retryToken && typeof window !== 'undefined') {
        localStorage.setItem(PROJECT_STORAGE_KEY, FIREBASE_CONFIG.projectId);
      }
      return retryToken;
    }
    throw err;
  }
};
const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // Sync token with backend once every 24 hours

// Safe Toast logger fallback
const showToast = (message, type = 'info') => {
  if (typeof window !== 'undefined' && window.toast) {
    window.toast[type]?.(message) || window.toast(message);
  } else {
    console.log(`[Push Notification] (${type}): ${message}`);
  }
};

// Singleton Firebase App instance
const getFirebaseApp = () => {
  return getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);
};

// Cached Messaging Instance
let cachedMessaging = null;

const getSafeMessagingInstance = async () => {
  if (typeof window === 'undefined') return null;
  if (cachedMessaging) return cachedMessaging;

  try {
    const supported = await isSupported();
    if (!supported) {
      console.warn('[FCM] Push messaging is not supported in this browser/mode.');
      return null;
    }
    const app = getFirebaseApp();
    cachedMessaging = getMessaging(app);
    return cachedMessaging;
  } catch (err) {
    console.warn('[FCM] Failed to initialize Firebase Messaging:', err?.message || err);
    return null;
  }
};

// ============================================================
// 🚀 HOOK DEFINITION
// ============================================================
const usePushNotification = () => {
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);

  const messagingRef = useRef(null);
  const isSyncingRef = useRef(false);

  // 1. Initial Capability Check & Foreground Listener
  useEffect(() => {
    let isMounted = true;
    let unsubscribe = null;

    const initPushEngine = async () => {
      try {
        const messaging = await getSafeMessagingInstance();
        if (!isMounted) return;

        if (messaging) {
          messagingRef.current = messaging;
          setSupported(true);

          // Listen for incoming notifications when the app is in the foreground
          unsubscribe = onMessage(messaging, (payload) => {
            console.log('[FCM] Foreground message received:', payload);
            const title = payload.notification?.title || 'Notification';
            const body = payload.notification?.body || payload.data?.body || 'New message received';
            showToast(`${title}: ${body}`, 'info');
          });
        } else {
          setSupported(false);
        }
      } catch (err) {
        console.warn('[FCM] Initialization caught error:', err.message);
        if (isMounted) setSupported(false);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initPushEngine();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // 2. Safe Service Worker Registration
  const getOrRegisterServiceWorker = useCallback(async () => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;

    try {
      let registration = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js');
      if (!registration) {
        registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
      }
      // Ensure registration is ready
      await navigator.serviceWorker.ready;
      return registration;
    } catch (error) {
      console.error('[FCM] Service Worker registration failed:', error);
      return null;
    }
  }, []);

  // 3. Save Device Token to Backend
  const saveTokenToBackend = useCallback(async (token) => {
    if (!token) return;
    const authToken = localStorage.getItem('accessToken');
    let savedAny = false;

    if (authToken) {
      try {
        const response = await fetch(`${API_URL}/api/notifications/save-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`,
          },
          body: JSON.stringify({ token, platform: 'WEB' }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.message || `Server responded with status ${response.status}`);
        }

        savedAny = true;
        console.log('Device successfully registered for push notifications');
      } catch (e) {
        console.error('Failed to save push notification token to backend:', e.message);
      }
    }

    // Bind directly to verified Lifeline session (works even without main email login)
    try {
      const bindRes = await bindLifelinesPushToken(token, { force: true });
      if (bindRes?.success) {
        savedAny = true;
      }
    } catch (e) {
      console.warn('[FCM] Lifeline token bind skipped:', e?.message || e);
    }

    if (savedAny) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
      localStorage.setItem(LAST_SYNC_KEY, Date.now().toString());
      setEnabled(true);
    }
  }, []);

  // 4. Unsubscribe Token from Backend
  const unsubscribeTokenFromBackend = useCallback(async (token) => {
    const authToken = localStorage.getItem('accessToken');
    if (!token || !authToken) return;

    try {
      const response = await fetch(`${API_URL}/api/notifications/unsubscribe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`,
        },
        body: JSON.stringify({ token }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to unsubscribe');
      }

      console.log('✅ Device unsubscribed from push notifications');
    } catch (e) {
      console.error('❌ Failed to unsubscribe token from backend:', e.message);
    }
  }, []);

  // 5. Silent Token Refresh & Sync (No unhandled rejections)
  const refreshAndSyncToken = useCallback(async () => {
    if (
      !supported ||
      !messagingRef.current ||
      typeof window === 'undefined' ||
      Notification.permission !== 'granted' ||
      isSyncingRef.current ||
      !navigator.onLine
    ) {
      return;
    }

    const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    const lastSync = parseInt(localStorage.getItem(LAST_SYNC_KEY) || '0', 10);
    const isTokenStale = Date.now() - lastSync > SYNC_INTERVAL_MS;
    const needsProjectMigration = localStorage.getItem(PROJECT_STORAGE_KEY) !== FIREBASE_CONFIG.projectId;

    // Skip network request if token was synced recently and belongs to current Firebase project
    if (storedToken && !isTokenStale && !needsProjectMigration) {
      setEnabled(true);
      bindLifelinesPushToken(storedToken).catch(() => {});
      return;
    }

    isSyncingRef.current = true;

    try {
      const registration = await getOrRegisterServiceWorker();
      if (!registration) {
        isSyncingRef.current = false;
        return;
      }

      const freshToken = await getTokenWithAutoMigrate(messagingRef.current, registration, needsProjectMigration);

      if (freshToken) {
        if (freshToken !== storedToken || isTokenStale || needsProjectMigration) {
          console.log('[FCM] Syncing token with backend...');
          await saveTokenToBackend(freshToken);
        } else {
          setEnabled(true);
          bindLifelinesPushToken(freshToken).catch(() => {});
        }
      }
    } catch (error) {
      // Gracefully capture Internal Error / IndexedDB locks without throwing unhandled exceptions
      console.warn('[FCM] Silent token refresh skipped safely:', error?.message || error);
    } finally {
      isSyncingRef.current = false;
    }
  }, [supported, getOrRegisterServiceWorker, saveTokenToBackend]);

  // 6. User Trigger: Enable Notifications
  const enableNotifications = useCallback(async () => {
    if (loading || !supported) {
      showToast('Push notifications are not supported on this device/browser.', 'warning');
      return;
    }

    setLoading(true);
    try {
      const messaging = messagingRef.current || (await getSafeMessagingInstance());
      if (!messaging) {
        showToast('Push messaging service is unavailable.', 'error');
        return;
      }

      const permissionResult = await Notification.requestPermission();
      setPermission(permissionResult);

      if (permissionResult === 'granted') {
        const registration = await getOrRegisterServiceWorker();
        if (!registration) throw new Error('Service Worker failed to activate.');

        const token = await getTokenWithAutoMigrate(messaging, registration);

        if (token) {
          await saveTokenToBackend(token);
          showToast('Notifications enabled successfully!', 'success');
        } else {
          showToast('Failed to generate device token. Please retry.', 'error');
        }
      } else if (permissionResult === 'denied') {
        showToast('Notification permission blocked. Please enable it in site settings.', 'warning');
      }
    } catch (error) {
      console.error('[FCM] Error enabling notifications:', error);
      showToast(`Notification error: ${error.message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [loading, supported, getOrRegisterServiceWorker, saveTokenToBackend]);

  // 7. User Trigger: Disable Notifications
  const disableNotifications = useCallback(async () => {
    if (loading || !supported) return;

    setLoading(true);
    try {
      const messaging = messagingRef.current;
      const currentToken = localStorage.getItem(TOKEN_STORAGE_KEY);

      if (currentToken) {
        await unsubscribeTokenFromBackend(currentToken);
        if (messaging) {
          await deleteToken(messaging).catch((err) => console.warn('[FCM] Token deletion warning:', err.message));
        }
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        localStorage.removeItem(LAST_SYNC_KEY);
        localStorage.removeItem('rcm_push_bound_state');
        setEnabled(false);
      }
      showToast('Notifications disabled.', 'info');
    } catch (error) {
      console.error('[FCM] Error disabling notifications:', error);
      showToast(`Error disabling notifications: ${error.message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [loading, supported, unsubscribeTokenFromBackend]);

  // Sync token whenever permission is granted and component is ready
  useEffect(() => {
    if (permission === 'granted' && supported) {
      refreshAndSyncToken();
    }
  }, [permission, supported, refreshAndSyncToken]);

  // Initialize status from local storage
  useEffect(() => {
    if (typeof window !== 'undefined' && localStorage.getItem(TOKEN_STORAGE_KEY)) {
      setEnabled(true);
    }
  }, []);

  return {
    supported,
    permission,
    enabled,
    loading,
    enable: enableNotifications,
    disable: disableNotifications,
  };
};

export default usePushNotification;