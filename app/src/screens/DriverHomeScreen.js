import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, FlatList } from 'react-native';
const {
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
} = require('firebase/firestore');

const { db, auth } = require('../firebaseConfig');
const { claimRide, completeRide, RIDE_STATUS } = require('../lib/rideClaim');
const { logoutUser } = require('../lib/authHelpers');

export default function DriverHomeScreen({ uid }) {
  const [available, setAvailable] = useState([]);
  const [myRides, setMyRides] = useState([]);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    const availableQuery = query(
      collection(db, 'rides'),
      where('status', '==', RIDE_STATUS.REQUESTED),
      orderBy('createdAt', 'asc')
    );
    const unsubAvailable = onSnapshot(availableQuery, (snap) => {
      setAvailable(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const myRidesQuery = query(
      collection(db, 'rides'),
      where('driverId', '==', uid),
      orderBy('createdAt', 'desc')
    );
    const unsubMine = onSnapshot(myRidesQuery, (snap) => {
      setMyRides(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    return () => {
      unsubAvailable();
      unsubMine();
    };
  }, [uid]);

  async function handleClaim(rideId) {
    setMessage(null);
    // This is the atomic-claim call: exactly one concurrent caller across
    // every driver wins, everyone else gets ALREADY_CLAIMED back cleanly.
    const result = await claimRide(db, rideId, uid);
    if (!result.success) {
      setMessage(
        result.reason === 'ALREADY_CLAIMED'
          ? 'Too late — another driver just claimed that ride.'
          : `Could not claim ride: ${result.reason}`
      );
    }
  }

  async function handleComplete(rideId) {
    setMessage(null);
    const result = await completeRide(db, rideId, uid);
    if (!result.success) {
      setMessage(`Could not complete ride: ${result.reason}`);
    }
  }

  const activeRide = myRides.find((r) => r.status === RIDE_STATUS.CLAIMED);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Driver</Text>
        <Pressable onPress={() => logoutUser(auth)}>
          <Text style={styles.logout}>Log out</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      {activeRide ? (
        <View style={[styles.rideCard, styles.activeCard]}>
          <Text style={styles.sectionTitle}>Your current ride</Text>
          <Text style={styles.rideRoute}>
            {activeRide.pickup} → {activeRide.dropoff}
          </Text>
          <Pressable
            style={styles.completeButton}
            onPress={() => handleComplete(activeRide.id)}
          >
            <Text style={styles.buttonText}>Mark completed</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.sectionTitle}>Available rides</Text>
      <FlatList
        data={available}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.rideCard}>
            <Text style={styles.rideRoute}>
              {item.pickup} → {item.dropoff}
            </Text>
            <Pressable
              style={styles.claimButton}
              disabled={!!activeRide}
              onPress={() => handleClaim(item.id)}
            >
              <Text style={styles.buttonText}>
                {activeRide ? 'Finish current ride first' : 'Claim'}
              </Text>
            </Pressable>
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No ride requests right now.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#fff' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 24, fontWeight: '700' },
  logout: { color: '#c00' },
  message: { color: '#a15c00', marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginBottom: 8, marginTop: 4 },
  rideCard: {
    borderWidth: 1,
    borderColor: '#eee',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
  },
  activeCard: { borderColor: '#111', backgroundColor: '#f7f7f7' },
  rideRoute: { fontWeight: '600', marginBottom: 8 },
  claimButton: {
    backgroundColor: '#111',
    padding: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  completeButton: {
    backgroundColor: '#0a7d32',
    padding: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  buttonText: { color: '#fff', fontWeight: '600' },
  empty: { color: '#888' },
});
