/**
 * Firebase initialization for the Expo client.
 *
 * By default this connects to the LOCAL EMULATOR SUITE (Firestore on
 * localhost:8080, Auth on localhost:9099) so the app can be developed and
 * demoed with zero real Firebase project. To point the exact same app at a
 * real Firebase project instead:
 *
 *   1. Create a project at https://console.firebase.google.com
 *   2. Copy its web config into the `firebaseConfig` object below (or,
 *      better, into environment variables consumed here via
 *      `process.env.EXPO_PUBLIC_FIREBASE_*`)
 *   3. Set USE_EMULATOR to false (or set EXPO_PUBLIC_USE_EMULATOR=false)
 *
 * No other file in the app needs to change - every screen and the ride
 * claim logic in src/lib/rideClaim.js only ever import `db` / `auth` from
 * this module, never firebase/app directly.
 */
const { initializeApp, getApps, getApp } = require('firebase/app');
const { initializeFirestore, connectFirestoreEmulator } = require('firebase/firestore');
const { initializeAuth, connectAuthEmulator, getReactNativePersistence } = require('firebase/auth');
const AsyncStorage = require('@react-native-async-storage/async-storage').default;

// Placeholder config: real values only matter when USE_EMULATOR is false.
const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || 'demo-api-key',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || 'demo-ridelite.firebaseapp.com',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || 'demo-ridelite',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || 'demo-ridelite.appspot.com',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_SENDER_ID || '000000000000',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '1:000000000000:web:0000000000000000000000',
};

const USE_EMULATOR = process.env.EXPO_PUBLIC_USE_EMULATOR !== 'false';

// Host to reach the emulator from. Android emulators reach the host
// machine via 10.0.2.2; iOS simulator / web / physical-device-on-same-LAN
// setups typically use the machine's LAN IP or localhost. Override with
// EXPO_PUBLIC_EMULATOR_HOST if needed.
const EMULATOR_HOST = process.env.EXPO_PUBLIC_EMULATOR_HOST || 'localhost';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

const db = initializeFirestore(app, {});
const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(AsyncStorage),
});

if (USE_EMULATOR) {
  connectFirestoreEmulator(db, EMULATOR_HOST, 8080);
  connectAuthEmulator(auth, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
}

module.exports = { app, db, auth, USE_EMULATOR };
