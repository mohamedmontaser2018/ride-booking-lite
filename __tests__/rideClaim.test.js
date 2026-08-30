/**
 * Centerpiece test: the atomic ride-claim transaction, run against a REAL
 * Firestore emulator (not a mock) via @firebase/rules-unit-testing.
 *
 * Run with: npm test   (spins up the emulator via `firebase emulators:exec`
 * and runs this suite against it, then tears the emulator down)
 */

const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  RulesTestEnvironment,
} = require('@firebase/rules-unit-testing');
const {
  doc,
  getDoc,
  setDoc,
  Timestamp,
} = require('firebase/firestore');

const {
  RIDE_STATUS,
  claimRide,
  completeRide,
  requestRide,
} = require('../app/src/lib/rideClaim');

const PROJECT_ID = 'demo-ridelite-rideclaim';

/** @type {RulesTestEnvironment} */
let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(
        path.resolve(__dirname, '../firestore.rules'),
        'utf8'
      ),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

/** Seed a ride doc directly as an unauthenticated admin (bypasses rules). */
async function seedRide(rideId, overrides = {}) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'rides', rideId), {
      riderId: 'rider-1',
      driverId: null,
      status: RIDE_STATUS.REQUESTED,
      pickup: 'Downtown',
      dropoff: 'Airport',
      createdAt: Timestamp.now(),
      ...overrides,
    });
  });
}

function driverDb(uid) {
  return testEnv.authenticatedContext(uid, { role: 'driver' }).firestore();
}

function riderDb(uid) {
  return testEnv.authenticatedContext(uid, { role: 'rider' }).firestore();
}

async function readRide(rideId) {
  let snap;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    snap = await getDoc(doc(ctx.firestore(), 'rides', rideId));
  });
  return snap.data();
}

describe('requestRide', () => {
  test('rider can create a new requested ride', async () => {
    const db = riderDb('rider-1');
    const rideId = await requestRide(db, 'rider-1', 'Home', 'Office');
    const ride = await readRide(rideId);
    expect(ride.status).toBe(RIDE_STATUS.REQUESTED);
    expect(ride.driverId).toBeNull();
    expect(ride.riderId).toBe('rider-1');
  });
});

describe('claimRide - single driver', () => {
  test('a single driver can successfully claim an unclaimed ride', async () => {
    await seedRide('ride-1');
    const result = await claimRide(driverDb('driver-A'), 'ride-1', 'driver-A');

    expect(result).toEqual({
      success: true,
      rideId: 'ride-1',
      driverId: 'driver-A',
    });

    const ride = await readRide('ride-1');
    expect(ride.status).toBe(RIDE_STATUS.CLAIMED);
    expect(ride.driverId).toBe('driver-A');
  });

  test('a second driver trying to claim an already-claimed ride is rejected', async () => {
    await seedRide('ride-2');

    const first = await claimRide(driverDb('driver-A'), 'ride-2', 'driver-A');
    expect(first.success).toBe(true);

    const second = await claimRide(driverDb('driver-B'), 'ride-2', 'driver-B');
    expect(second).toEqual({
      success: false,
      reason: 'ALREADY_CLAIMED',
    });

    // Ride must still belong to the original winner, untouched by the loser.
    const ride = await readRide('ride-2');
    expect(ride.status).toBe(RIDE_STATUS.CLAIMED);
    expect(ride.driverId).toBe('driver-A');
  });

  test('claiming a nonexistent ride reports RIDE_NOT_FOUND', async () => {
    const result = await claimRide(driverDb('driver-A'), 'does-not-exist', 'driver-A');
    expect(result).toEqual({ success: false, reason: 'RIDE_NOT_FOUND' });
  });
});

describe('claimRide - concurrency (the key correctness test)', () => {
  test('exactly one of two simultaneous claims on the same ride wins', async () => {
    await seedRide('ride-race');

    const [outcomeA, outcomeB] = await Promise.allSettled([
      claimRide(driverDb('driver-A'), 'ride-race', 'driver-A'),
      claimRide(driverDb('driver-B'), 'ride-race', 'driver-B'),
    ]);

    // Both calls resolve (neither should throw); each is a plain
    // {success,...} result object, win or lose.
    expect(outcomeA.status).toBe('fulfilled');
    expect(outcomeB.status).toBe('fulfilled');

    const results = [outcomeA.value, outcomeB.value];
    const winners = results.filter((r) => r.success === true);
    const losers = results.filter((r) => r.success === false);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0].reason).toBe('ALREADY_CLAIMED');

    // The document itself reflects exactly one driver assignment, and that
    // assignment matches whichever result object reported success.
    const ride = await readRide('ride-race');
    expect(ride.status).toBe(RIDE_STATUS.CLAIMED);
    expect(ride.driverId).toBe(winners[0].driverId);
    expect(['driver-A', 'driver-B']).toContain(ride.driverId);
  });

  test('under N concurrent claimants, exactly one wins (stress variant)', async () => {
    await seedRide('ride-stress');

    const driverIds = Array.from({ length: 8 }, (_, i) => `driver-${i}`);
    const outcomes = await Promise.allSettled(
      driverIds.map((id) => claimRide(driverDb(id), 'ride-stress', id))
    );

    const results = outcomes.map((o) => (o.status === 'fulfilled' ? o.value : o));
    const winners = results.filter((r) => r && r.success === true);
    const losers = results.filter((r) => r && r.success === false);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(driverIds.length - 1);
    expect(losers.every((l) => l.reason === 'ALREADY_CLAIMED')).toBe(true);

    const ride = await readRide('ride-stress');
    expect(ride.driverId).toBe(winners[0].driverId);
  });
});

describe('completeRide', () => {
  test('the assigned driver can complete their claimed ride', async () => {
    await seedRide('ride-3', { status: RIDE_STATUS.CLAIMED, driverId: 'driver-A' });

    const result = await completeRide(driverDb('driver-A'), 'ride-3', 'driver-A');
    expect(result).toEqual({ success: true, rideId: 'ride-3' });

    const ride = await readRide('ride-3');
    expect(ride.status).toBe(RIDE_STATUS.COMPLETED);
  });

  test('a driver cannot complete a ride assigned to someone else', async () => {
    await seedRide('ride-4', { status: RIDE_STATUS.CLAIMED, driverId: 'driver-A' });

    const result = await completeRide(driverDb('driver-B'), 'ride-4', 'driver-B');
    expect(result.success).toBe(false);

    const ride = await readRide('ride-4');
    expect(ride.status).toBe(RIDE_STATUS.CLAIMED);
    expect(ride.driverId).toBe('driver-A');
  });
});
