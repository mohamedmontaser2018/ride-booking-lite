import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';

const { registerUser, loginUser } = require('../lib/authHelpers');
const { auth, db } = require('../firebaseConfig');

export default function AuthScreen({ onAuthed }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('rider');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit() {
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const { uid } = await registerUser(auth, db, email.trim(), password, role);
        onAuthed({ uid, role });
      } else {
        const { uid, profile } = await loginUser(auth, db, email.trim(), password);
        onAuthed({ uid, role: profile ? profile.role : null });
      }
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>RideLite</Text>
      <Text style={styles.subtitle}>
        {mode === 'login' ? 'Log in' : 'Create an account'}
      </Text>

      <TextInput
        style={styles.input}
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />

      {mode === 'register' && (
        <View style={styles.roleRow}>
          {['rider', 'driver'].map((r) => (
            <Pressable
              key={r}
              onPress={() => setRole(r)}
              style={[styles.roleButton, role === r && styles.roleButtonActive]}
            >
              <Text style={role === r ? styles.roleTextActive : styles.roleText}>
                {r === 'rider' ? 'Rider' : 'Driver'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable style={styles.submit} onPress={handleSubmit} disabled={busy}>
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.submitText}>
            {mode === 'login' ? 'Log in' : 'Register'}
          </Text>
        )}
      </Pressable>

      <Pressable onPress={() => setMode(mode === 'login' ? 'register' : 'login')}>
        <Text style={styles.switchText}>
          {mode === 'login'
            ? "Don't have an account? Register"
            : 'Already have an account? Log in'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  title: { fontSize: 32, fontWeight: '700', textAlign: 'center', marginBottom: 4 },
  subtitle: { fontSize: 16, textAlign: 'center', color: '#666', marginBottom: 24 },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  roleRow: { flexDirection: 'row', marginBottom: 12, gap: 8 },
  roleButton: {
    flex: 1,
    padding: 10,
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    alignItems: 'center',
  },
  roleButtonActive: { backgroundColor: '#111', borderColor: '#111' },
  roleText: { color: '#111' },
  roleTextActive: { color: '#fff', fontWeight: '600' },
  error: { color: '#c00', marginBottom: 12, textAlign: 'center' },
  submit: {
    backgroundColor: '#111',
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 12,
  },
  submitText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  switchText: { color: '#3366ff', textAlign: 'center' },
});
