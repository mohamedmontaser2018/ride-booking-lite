/**
 * Ride lifecycle + the atomic driver-claim transaction.
 *
 * This module is intentionally plain: it only depends on the Firebase
 * modular JS SDK (`firebase/firestore`), never on React Native or Expo
 * APIs. That means the exact same code runs:
 *   - inside the Expo app (against the emulator in dev, a real project in
 *     prod - see app/src/firebaseConfig.js), and
 *   - inside the Node test suite in __tests__/, driven by
 *     @firebase/rules-unit-testing against the real Firestore emulator.
 *
 * THE CENTERPIECE: claimRide()
 * -----------------------------
 * A ride request starts as { status: 'requested', driverId: null }. Any
 * number of drivers may be looking at that same request at once and all
 * press "Claim" within milliseconds of each other. Exactly one of them is
 * allowed to win - the rest must be told, cleanly, that they lost the race.
 *
 * This is done with a Firestore transaction (runTransaction), which gives
 * us read-then-conditionally-write atomicity: the transaction re-reads the
 * ride doc, and Firestore guarantees that if the doc changed since the read
 * (e.g. another driver's transaction committed a claim first), the whole
 * transaction is retried. On retry the freshly-read status is no longer
 * 'requested', so the precondition check fails deterministically and the
 * loser gets back { success: false, reason: 'ALREADY_CLAIMED' } instead of
 * silently overwriting the winner's claim or corrupting the document.
 *
 * The Firestore Security Rules (see /firestore.rules) enforce the same
 * invariant independently at the server layer, so even a malicious or
 * buggy client that skips this module entirely and issues a raw
 * updateDoc() cannot claim a ride that is not currently 'requested', or
 * claim/complete a ride on someone else's behalf.
 */

const {
  addDoc,
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} = require('firebase/firestore');

const RIDE_STATUS = {
  REQUESTED: 'requested',
  CLAIMED: 'claimed',
  COMPLETED: 'completed',
};

const CLAIM_REJECTED = 'ALREADY_CLAIMED';
const RIDE_NOT_FOUND = 'RIDE_NOT_FOUND';
const NOT_YOUR_RIDE = 'NOT_YOUR_CLAIMED_RIDE';

/** Rider creates a new ride request. Returns the new ride's id. */
async function requestRide(db, riderId, pickup, dropoff) {
  if (!riderId) throw new Error('riderId is required');
  if (!pickup || !dropoff) throw new Error('pickup and dropoff are required');

  const ref = await addDoc(collection(db, 'rides'), {
    riderId,
    driverId: null,
    status: RIDE_STATUS.REQUESTED,
    pickup,
    dropoff,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

/**
 * Atomically claim an unclaimed, requested ride for `driverId`.
 *
 * Returns:
 *   { success: true, rideId, driverId }                          on win
 *   { success: false, reason: 'ALREADY_CLAIMED' | 'RIDE_NOT_FOUND' } on loss
 *
 * Never throws for the expected "someone else got there first" case - that
 * is a normal, first-class outcome of this function, not an exception.
 */
async function claimRide(db, rideId, driverId) {
  if (!rideId) throw new Error('rideId is required');
  if (!driverId) throw new Error('driverId is required');

  const rideRef = doc(db, 'rides', rideId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(rideRef);

      if (!snap.exists()) {
        throw new Error(RIDE_NOT_FOUND);
      }

      const data = snap.data();
      if (data.status !== RIDE_STATUS.REQUESTED || data.driverId !== null) {
        // Someone else already claimed it (or it moved on). Losing driver.
        throw new Error(CLAIM_REJECTED);
      }

      tx.update(rideRef, {
        status: RIDE_STATUS.CLAIMED,
        driverId,
        claimedAt: serverTimestamp(),
      });
    });

    return { success: true, rideId, driverId };
  } catch (err) {
    if (err.message === CLAIM_REJECTED || err.message === RIDE_NOT_FOUND) {
      return { success: false, reason: err.message };
    }
    // A losing driver's transaction is auto-retried by the SDK after the
    // winner commits; on retry, tx.get() re-reads the doc and Security
    // Rules now deny it (it's no longer 'requested' and this driver isn't
    // the rider or the assigned driver - see firestore.rules). That
    // permission-denied IS the "already claimed" signal for this driver.
    if (isPermissionDenied(err)) {
      return { success: false, reason: CLAIM_REJECTED };
    }
    throw err;
  }
}

/** Assigned driver marks a claimed ride as completed. */
async function completeRide(db, rideId, driverId) {
  if (!rideId) throw new Error('rideId is required');
  if (!driverId) throw new Error('driverId is required');

  const rideRef = doc(db, 'rides', rideId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(rideRef);
      if (!snap.exists()) throw new Error(RIDE_NOT_FOUND);

      const data = snap.data();
      if (data.driverId !== driverId || data.status !== RIDE_STATUS.CLAIMED) {
        throw new Error(NOT_YOUR_RIDE);
      }

      tx.update(rideRef, {
        status: RIDE_STATUS.COMPLETED,
        completedAt: serverTimestamp(),
      });
    });

    return { success: true, rideId };
  } catch (err) {
    if (err.message === NOT_YOUR_RIDE || err.message === RIDE_NOT_FOUND) {
      return { success: false, reason: err.message };
    }
    // Same reasoning as claimRide(): a driver who isn't the rider or the
    // assigned driver on a non-'requested' ride is denied read access by
    // Security Rules, which is the correct signal for "not your ride".
    if (isPermissionDenied(err)) {
      return { success: false, reason: NOT_YOUR_RIDE };
    }
    throw err;
  }
}

function isPermissionDenied(err) {
  return (
    err &&
    (err.code === 'permission-denied' ||
      err.code === 'functions/permission-denied' ||
      /PERMISSION_DENIED/i.test(err.message || ''))
  );
}

module.exports = {
  RIDE_STATUS,
  CLAIM_REJECTED,
  RIDE_NOT_FOUND,
  NOT_YOUR_RIDE,
  requestRide,
  claimRide,
  completeRide,
};
