import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  FlatList,
} from 'react-native';
const {
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
} = require('firebase/firestore');

const { db, auth } = require('../firebaseConfig');
const { requestRide, RIDE_STATUS } = require('../lib/rideClaim');
const { logoutUser } = require('../lib/authHelpers');

const STATUS_LABEL = {
  [RIDE_STATUS.REQUESTED]: 'Looking for a driver…',
  [RIDE_STATUS.CLAIMED]: 'Driver is on the way',
  [RIDE_STATUS.COMPLETED]: 'Trip completed',
};

export default function RiderHomeScreen({ uid }) {
  const [pickup, setPickup] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [rides, setRides] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    // Live view of this rider's most recent rides, newest first.
    const q = query(
      collection(db, 'rides'),
      where('riderId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(5)
    );
    const unsubscribe = onSnapshot(q, (snap) => {
      setRides(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return unsubscribe;
  }, [uid]);

  async function handleRequest() {
    setError(null);
    if (!pickup.trim() || !dropoff.trim()) {
      setError('Enter both a pickup and a dropoff.');
      return;
    }
    try {
      await requestRide(db, uid, pickup.trim(), dropoff.trim());
      setPickup('');
      setDropoff('');
    } catch (err) {
      setError(err.message || String(err));
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Rider</Text>
        <Pressable onPress={() => logoutUser(auth)}>
          <Text style={styles.logout}>Log out</Text>
        </Pressable>
      </View>

      <TextInput
        style={styles.input}
        placeholder="Pickup location"
        value={pickup}
        onChangeText={setPickup}
      />
      <TextInput
        style={styles.input}
        placeholder="Dropoff location"
        value={dropoff}
        onChangeText={setDropoff}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={styles.button} onPress={handleRequest}>
        <Text style={styles.buttonText}>Request ride</Text>
      </Pressable>

      <Text style={styles.sectionTitle}>Your rides</Text>
      <FlatList
        data={rides}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.rideCard}>
            <Text style={styles.rideRoute}>
              {item.pickup} → {item.dropoff}
            </Text>
            <Text style={styles.rideStatus}>
              {STATUS_LABEL[item.status] || item.status}
            </Text>
            {item.driverId ? (
              <Text style={styles.rideMeta}>Driver: {item.driverId}</Text>
            ) : null}
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No rides yet.</Text>}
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
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
  },
  error: { color: '#c00', marginBottom: 8 },
  button: {
    backgroundColor: '#111',
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 20,
  },
  buttonText: { color: '#fff', fontWeight: '600' },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginBottom: 8 },
  rideCard: {
    borderWidth: 1,
    borderColor: '#eee',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
  },
  rideRoute: { fontWeight: '600' },
  rideStatus: { color: '#333', marginTop: 2 },
  rideMeta: { color: '#888', fontSize: 12, marginTop: 2 },
  empty: { color: '#888' },
});
