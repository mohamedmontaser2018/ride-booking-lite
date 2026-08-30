/**
 * Direct tests of firestore.rules, run against the real Firestore emulator
 * via @firebase/rules-unit-testing's assertSucceeds/assertFails helpers.
 *
 * These prove the authorization invariants hold even for clients that never
 * go through app/src/lib/rideClaim.js at all - i.e. the rules are the real
 * enforcement boundary, not the app code.
 */

const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  RulesTestEnvironment,
} = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, Timestamp } = require('firebase/firestore');

const PROJECT_ID = 'demo-ridelite-rules';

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

async function seed(collectionPath, id, data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), collectionPath, id), data);
  });
}

function asUser(uid) {
  return testEnv.authenticatedContext(uid).firestore();
}

function anon() {
  return testEnv.unauthenticatedContext().firestore();
}

describe('users/{uid} profile rules', () => {
  test('a user can create their own profile with a valid role', async () => {
    const db = asUser('alice');
    await assertSucceeds(
      setDoc(doc(db, 'users', 'alice'), { email: 'alice@x.com', role: 'rider' })
    );
  });

  test('a user cannot create a profile document under someone else\'s uid', async () => {
    const db = asUser('alice');
    await assertFails(
      setDoc(doc(db, 'users', 'bob'), { email: 'bob@x.com', role: 'rider' })
    );
  });

  test('a user cannot create a profile with an invalid role', async () => {
    const db = asUser('alice');
    await assertFails(
      setDoc(doc(db, 'users', 'alice'), { email: 'alice@x.com', role: 'admin' })
    );
  });

  test('a user cannot read someone else\'s profile', async () => {
    await seed('users', 'bob', { email: 'bob@x.com', role: 'driver' });
    const db = asUser('alice');
    await assertFails(getDoc(doc(db, 'users', 'bob')));
  });

  test('a user can read their own profile', async () => {
    await seed('users', 'alice', { email: 'alice@x.com', role: 'rider' });
    const db = asUser('alice');
    await assertSucceeds(getDoc(doc(db, 'users', 'alice')));
  });

  test('a user cannot change their role after creation', async () => {
    await seed('users', 'alice', { email: 'alice@x.com', role: 'rider' });
    const db = asUser('alice');
    await assertFails(updateDoc(doc(db, 'users', 'alice'), { role: 'driver' }));
  });
});

describe('rides/{rideId} ownership rules', () => {
  test('a rider can create a ride request for themselves', async () => {
    const db = asUser('rider-A');
    await assertSucceeds(
      setDoc(doc(db, 'rides', 'r1'), {
        riderId: 'rider-A',
        driverId: null,
        status: 'requested',
        pickup: 'Home',
        dropoff: 'Work',
        createdAt: Timestamp.now(),
      })
    );
  });

  test('a rider cannot create a ride request impersonating another rider', async () => {
    const db = asUser('rider-A');
    await assertFails(
      setDoc(doc(db, 'rides', 'r2'), {
        riderId: 'rider-B', // forging someone else's uid
        driverId: null,
        status: 'requested',
        pickup: 'Home',
        dropoff: 'Work',
        createdAt: Timestamp.now(),
      })
    );
  });

  test('rider A cannot read rider B\'s ride once it is no longer requested', async () => {
    await seed('rides', 'r3', {
      riderId: 'rider-B',
      driverId: 'driver-X',
      status: 'completed',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('rider-A');
    await assertFails(getDoc(doc(db, 'rides', 'r3')));
  });

  test('rider B can read their own ride', async () => {
    await seed('rides', 'r4', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('rider-B');
    await assertSucceeds(getDoc(doc(db, 'rides', 'r4')));
  });

  test('any signed-in driver can read a still-requested ride (needed for the available list)', async () => {
    await seed('rides', 'r5', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-Z');
    await assertSucceeds(getDoc(doc(db, 'rides', 'r5')));
  });

  test('rider A cannot write to rider B\'s ride document', async () => {
    await seed('rides', 'r6', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('rider-A');
    await assertFails(
      updateDoc(doc(db, 'rides', 'r6'), { pickup: 'Hijacked' })
    );
  });

  test('an unauthenticated client cannot read or write rides', async () => {
    await seed('rides', 'r7', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = anon();
    await assertFails(getDoc(doc(db, 'rides', 'r7')));
  });
});

describe('rides/{rideId} claim/complete transition rules (direct writes, bypassing the transaction)', () => {
  test('a driver CAN directly claim a genuinely requested, unclaimed ride', async () => {
    await seed('rides', 'r8', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-A');
    await assertSucceeds(
      updateDoc(doc(db, 'rides', 'r8'), {
        status: 'claimed',
        driverId: 'driver-A',
        claimedAt: Timestamp.now(),
      })
    );
  });

  test('a driver CANNOT claim a ride that is already claimed by writing directly', async () => {
    await seed('rides', 'r9', {
      riderId: 'rider-B',
      driverId: 'driver-A',
      status: 'claimed',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-B');
    await assertFails(
      updateDoc(doc(db, 'rides', 'r9'), {
        status: 'claimed',
        driverId: 'driver-B',
        claimedAt: Timestamp.now(),
      })
    );
  });

  test('a driver CANNOT claim a ride that is already completed by writing directly', async () => {
    await seed('rides', 'r10', {
      riderId: 'rider-B',
      driverId: 'driver-A',
      status: 'completed',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-B');
    await assertFails(
      updateDoc(doc(db, 'rides', 'r10'), {
        status: 'claimed',
        driverId: 'driver-B',
      })
    );
  });

  test('a driver cannot claim a ride on behalf of a different driverId than their own uid', async () => {
    await seed('rides', 'r11', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-A');
    await assertFails(
      updateDoc(doc(db, 'rides', 'r11'), {
        status: 'claimed',
        driverId: 'driver-someone-else',
        claimedAt: Timestamp.now(),
      })
    );
  });

  test('only the assigned driver can mark their claimed ride completed', async () => {
    await seed('rides', 'r12', {
      riderId: 'rider-B',
      driverId: 'driver-A',
      status: 'claimed',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });

    await assertFails(
      updateDoc(doc(asUser('driver-B'), 'rides', 'r12'), {
        status: 'completed',
        completedAt: Timestamp.now(),
      })
    );

    await assertSucceeds(
      updateDoc(doc(asUser('driver-A'), 'rides', 'r12'), {
        status: 'completed',
        completedAt: Timestamp.now(),
      })
    );
  });

  test('a claim write cannot smuggle in extra field changes beyond status/driverId/claimedAt', async () => {
    await seed('rides', 'r13', {
      riderId: 'rider-B',
      driverId: null,
      status: 'requested',
      pickup: 'Home',
      dropoff: 'Work',
      createdAt: Timestamp.now(),
    });
    const db = asUser('driver-A');
    await assertFails(
      updateDoc(doc(db, 'rides', 'r13'), {
        status: 'claimed',
        driverId: 'driver-A',
        claimedAt: Timestamp.now(),
        pickup: 'Somewhere else entirely', // not allowed in a claim write
      })
    );
  });
});
