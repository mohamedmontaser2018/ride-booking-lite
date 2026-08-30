/**
 * Thin wrappers around Firebase Auth + the users/{uid} profile document.
 * Kept separate from rideClaim.js (the business-logic centerpiece) so that
 * file can stay focused purely on ride lifecycle / claim semantics.
 */
const {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} = require('firebase/auth');
const { doc, setDoc, getDoc } = require('firebase/firestore');

/** Register a new user and create their { role } profile document. */
async function registerUser(auth, db, email, password, role) {
  if (role !== 'rider' && role !== 'driver') {
    throw new Error('role must be "rider" or "driver"');
  }
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, 'users', cred.user.uid), {
    email,
    role,
    createdAt: new Date().toISOString(),
  });
  return { uid: cred.user.uid, role };
}

async function loginUser(auth, db, email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const profileSnap = await getDoc(doc(db, 'users', cred.user.uid));
  const profile = profileSnap.exists() ? profileSnap.data() : null;
  return { uid: cred.user.uid, profile };
}

async function logoutUser(auth) {
  await signOut(auth);
}

module.exports = { registerUser, loginUser, logoutUser };
