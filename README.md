# RideLite

A minimal real-time ride-booking app: **Firebase (Firestore + Auth)** on the backend, **React Native via Expo** on the client. Riders request rides; drivers see them appear live and claim them.

## The interesting part: claiming a ride is a race, and exactly one driver may win it

The moment a ride request appears, every nearby driver's app is showing it in an "Available rides" list at the same time. If two drivers tap "Claim" within the same tens-of-milliseconds window, the naive implementation — `if (ride.status === 'requested') update(ride, { status: 'claimed', driverId: me })` — is a classic read-then-write race. Both drivers' reads can see `requested`, both writes can go through, and you end up with a ride silently reassigned out from under the first driver, or worse, corrupted state that neither app agrees on.

This is the exact same shape of bug as overselling the last unit of stock in an e-commerce checkout — which is why the fix looks the same as it does in `quickcart-nextjs`'s checkout transaction and `inventory-order-manager`'s stock decrement: **the read and the write have to be atomic, not just fast.**

### The fix: `claimRide()` as a Firestore transaction

```js
// app/src/lib/rideClaim.js
await runTransaction(db, async (tx) => {
  const snap = await tx.get(rideRef);
  if (!snap.exists()) throw new Error(RIDE_NOT_FOUND);

  const data = snap.data();
  if (data.status !== 'requested' || data.driverId !== null) {
    throw new Error(CLAIM_REJECTED); // someone else got there first
  }

  tx.update(rideRef, { status: 'claimed', driverId, claimedAt: serverTimestamp() });
});
```

`runTransaction` gives Firestore's server-side optimistic-concurrency guarantee: if the ride document changes between this transaction's read and its commit (because a competing transaction committed first), Firestore aborts the commit and the SDK **automatically re-runs the whole callback**. On that retry, the precondition check (`status !== 'requested'`) now sees the winner's write and throws deterministically — the loser gets back a clean, typed result:

```js
{ success: false, reason: 'ALREADY_CLAIMED' }
```

never a corrupted document, a silent double-assignment, or an unhandled exception.

### Security Rules enforce the same invariant, independently

`firestore.rules` doesn't just trust the client to use `claimRide()` correctly — it encodes the same state machine at the database layer, so a raw `updateDoc()` that skips the transaction entirely is *still* rejected unless it's a legal transition:

```
// A driver may only move a ride from requested -> claimed if:
//  - it is currently 'requested' with no driver assigned
//  - the write sets driverId to the caller's own uid
//  - only status/driverId/claimedAt change (no smuggling in other edits)
```

This mattered in practice, not just in theory: while building this, the first version of the rules only granted read access to a ride's rider, its assigned driver, or (while `requested`) any signed-in user. That's correct for privacy — but it meant a **losing** driver's automatic transaction retry, which re-reads the now-`claimed` document, got denied with a raw `permission-denied` instead of resolving cleanly. The fix wasn't to punch a hole in the rules; it was to recognize that **the permission-denied *is* the correct signal** — an unrelated driver has no legitimate reason to read a ride that's no longer up for grabs, and that denial is exactly the information a losing claimant needs. `claimRide()` and `completeRide()` both translate a `permission-denied` on the retry into the same clean `{ success: false, reason: 'ALREADY_CLAIMED' }` shape. See the comments in `firestore.rules` (rides `allow read`) and `app/src/lib/rideClaim.js` for the full reasoning.

### The test that actually proves it

`__tests__/rideClaim.test.js` fires two (and, in a stress variant, eight) concurrent `claimRide()` calls at the same ride document from different simulated drivers, using `Promise.allSettled`, against a **real Firestore emulator** (not a mock):

```js
const [outcomeA, outcomeB] = await Promise.allSettled([
  claimRide(driverDb('driver-A'), 'ride-race', 'driver-A'),
  claimRide(driverDb('driver-B'), 'ride-race', 'driver-B'),
]);
// exactly one of these has success: true, the other has reason: 'ALREADY_CLAIMED'
// and the ride document itself has exactly one driverId
```

## Architecture

```
ride-booking-lite/
├── firebase.json, firestore.rules, .firebaserc   # Local Emulator Suite config + Security Rules
├── __tests__/
│   ├── rideClaim.test.js        # the atomic-claim centerpiece + concurrency test
│   └── security-rules.test.js   # direct rules tests (ownership, forgery, illegal transitions)
├── package.json                 # root: firebase-tools, jest, @firebase/rules-unit-testing
└── app/                         # the Expo (React Native) client
    ├── App.js                   # auth-state routing: AuthScreen | RiderHomeScreen | DriverHomeScreen
    └── src/
        ├── firebaseConfig.js    # one place that decides emulator vs. real project
        ├── lib/
        │   ├── rideClaim.js     # requestRide / claimRide / completeRide — the shared business logic
        │   └── authHelpers.js   # register/login/logout + the users/{uid} profile doc
        └── screens/
            ├── AuthScreen.js
            ├── RiderHomeScreen.js   # request a ride, watch its status live via onSnapshot
            └── DriverHomeScreen.js  # see requested rides, claim one, mark it completed
```

`app/src/lib/rideClaim.js` is plain JavaScript against the Firebase **modular** JS SDK (`firebase/firestore`) — no React Native APIs. That is deliberate: the identical file runs inside the Expo app *and* inside the Node test suite (driven by `@firebase/rules-unit-testing`), so the tests are exercising the real production code path, not a reimplementation of it.

### Data model

- `users/{uid}` — `{ email, role: 'rider' | 'driver', createdAt }`
- `rides/{rideId}` — `{ riderId, driverId, status: 'requested' | 'claimed' | 'completed', pickup, dropoff, createdAt, claimedAt, completedAt }`

### Security Rules, tested directly

`__tests__/security-rules.test.js` exercises `firestore.rules` with `assertSucceeds` / `assertFails` against the real emulator:

- A user can create/read only their own `users/{uid}` profile; they cannot forge another uid, grant themselves an invalid role, or change their role after signup.
- A rider can create a ride only for themselves (not impersonate another rider's `riderId`).
- Rider A cannot read Rider B's ride once it's no longer `requested` (any signed-in driver *can* see `requested` rides — that's how the available-rides list works).
- A driver can claim a ride that's genuinely `requested` via a direct write, but **cannot** claim one that's already `claimed`/`completed`, cannot claim on another driver's behalf, and cannot smuggle unrelated field edits into a claim write.
- Only the assigned driver can mark their claimed ride `completed`.

## Firebase: Local Emulator Suite (dev/test) vs. a real project (prod)

This was built and tested entirely against the **Firebase Local Emulator Suite** — a real Firestore engine and a real Auth service running locally, not mocks. No Firebase project was created for this repo.

`app/src/firebaseConfig.js` is the single switch: with `EXPO_PUBLIC_USE_EMULATOR` unset or `true` (the default), the app connects to `localhost:8080` (Firestore) and `localhost:9099` (Auth). To point the exact same app/code at a real Firebase project:

1. Create a project at the Firebase console and register a web app.
2. Set `EXPO_PUBLIC_FIREBASE_*` env vars (or edit the fallback values in `firebaseConfig.js`) to that project's config.
3. Set `EXPO_PUBLIC_USE_EMULATOR=false`.

No other file changes — every screen and `rideClaim.js` only ever import `db`/`auth` from that one module.

## Running it

### 1. Tests, against the real emulator

```bash
npm install
npm test
# runs `firebase emulators:exec` (spins up real Firestore + Auth emulators,
# runs the Jest suite against them, tears the emulators down)
```

**Actual result of the last run: 2 test suites, 27/27 tests passing** (`rideClaim.test.js`: 11 tests including the two-driver race and an eight-driver stress variant; `security-rules.test.js`: 16 tests of the rules themselves).

To poke at the emulators interactively: `npm run emulators` starts them with the Emulator UI at `http://localhost:4000`.

### 2. The Expo app

```bash
cd app
npm install
npm start        # Expo dev server (scan the QR code with Expo Go, or press w for web)
```

Verification performed (no native Android/iOS build — this machine has no Android SDK, and a full native build environment was explicitly out of scope for this project):

- `npx expo-doctor` → **18/18 checks passed**
- `npx expo export --platform web` → bundled cleanly, **237 modules, 0 errors, 0 warnings**

## What was simplified from a "real" production ride-hailing app

- **No real maps or geocoding.** Pickup/dropoff are free-text strings. Adding real geolocation would only change what's stored in `pickup`/`dropoff`, not the claim logic.
- **No push notifications.** Status changes are picked up via Firestore's `onSnapshot` live listeners while the app is open, which is enough to demonstrate the real-time behavior.
- **No native build was run.** Only `expo export`/`expo-doctor` (JS-level bundling and config validation) — matching how the Flutter half of the `inventory-order-manager` project was verified via `flutter analyze`/`flutter test` without a running device/emulator.
- **Auth is email/password only** (no OAuth providers) — sufficient to demonstrate role-gated Security Rules without extra setup.
