import { initializeApp } from "firebase/app";
import { getMessaging, getToken, onMessage } from "firebase/messaging";

const firebaseConfig = {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY || "AIzaSyC9SKf-0yr2ROl5rN0xOGY8lfn_HBBZZ9o",
  authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN || "a-b-teamdekho.firebaseapp.com",
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID || "a-b-teamdekho",
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET || "a-b-teamdekho.firebasestorage.app",
  messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID || "952427097308",
  appId: process.env.REACT_APP_FIREBASE_APP_ID || "1:952427097308:web:ef02981317ffef0b179819",
  measurementId: process.env.REACT_APP_FIREBASE_MEASUREMENT_ID || "G-5JS6KXEM0S"
};

const app = initializeApp(firebaseConfig);
const messaging = getMessaging(app);

// Your VAPID Key
const VAPID_KEY = process.env.REACT_APP_FIREBASE_VAPID_KEY || process.env.REACT_APP_VAPID_KEY || "BDQRZHaPZvHtGb3G4j_QwJRjti6qGyypEJ2IKU5qldL9Hmzq-aPJ-3HHUnsJQchrZjE2-IVb0m3B_ITkgcJUf3g"; 

export const requestForToken = async () => {
  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    console.log("⚠️ SW Registered. Status:", registration.installing ? "Installing" : "Active");

    const serviceWorker = await navigator.serviceWorker.ready;
    console.log("✅ SW is now Active!", serviceWorker);

    const currentToken = await getToken(messaging, { 
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: registration 
    });

    if (currentToken) {
      return currentToken;
    } else {
      console.log('No registration token available.');
      return null;
    }
  } catch (err) {
    console.error('An error occurred while retrieving token. ', err);
    return null;
  }
};

export const onMessageListener = () =>
  new Promise((resolve) => {
    onMessage(messaging, (payload) => {
      resolve(payload);
    });
  });