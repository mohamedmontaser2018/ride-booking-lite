import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, StyleSheet, Text } from 'react-native';
const { onAuthStateChanged } = require('firebase/auth');
const { doc, getDoc } = require('firebase/firestore');

const { auth, db, USE_EMULATOR } = require('./src/firebaseConfig');
const AuthScreen = require('./src/screens/AuthScreen').default;
const RiderHomeScreen = require('./src/screens/RiderHomeScreen').default;
const DriverHomeScreen = require('./src/screens/DriverHomeScreen').default;

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState(null); // { uid, role }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setInitializing(false);
        return;
      }
      const profileSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
      const role = profileSnap.exists() ? profileSnap.data().role : null;
      setUser({ uid: firebaseUser.uid, role });
      setInitializing(false);
    });
    return unsubscribe;
  }, []);

  if (initializing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthed={({ uid, role }) => setUser({ uid, role })}
      />
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {USE_EMULATOR && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>Connected to local Firebase emulator</Text>
        </View>
      )}
      {user.role === 'driver' ? (
        <DriverHomeScreen uid={user.uid} />
      ) : (
        <RiderHomeScreen uid={user.uid} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  banner: { backgroundColor: '#fff3cd', padding: 6 },
  bannerText: { textAlign: 'center', fontSize: 12, color: '#856404' },
});
