// Thin wrapper around the Firebase SDK, exposed as window.FB for the app script.
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence,
  browserLocalPersistence, browserSessionPersistence, sendPasswordResetEmail,
  createUserWithEmailAndPassword, connectAuthEmulator,
} from 'firebase/auth';
import {
  getFirestore, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  collection, query, where, writeBatch, connectFirestoreEmulator,
} from 'firebase/firestore';

let config, app, auth, db;

const FB = {
  init(cfg) {
    config = cfg;
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app);
    if (cfg.useEmulator) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
  },
  onAuth(cb) { return onAuthStateChanged(auth, cb); },
  async signIn(email, password, remember) {
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
    return (await signInWithEmailAndPassword(auth, email, password)).user;
  },
  signOut() { return signOut(auth); },
  resetPassword(email) { return sendPasswordResetEmail(auth, email); },

  async profile(uid) {
    const s = await getDoc(doc(db, 'users', uid));
    return s.exists() ? { id: uid, ...s.data() } : null;
  },
  async adminExists() { return (await getDoc(doc(db, 'config', 'admin'))).exists(); },
  async claimAdmin(user, name) {
    const b = writeBatch(db);
    b.set(doc(db, 'config', 'admin'), { uid: user.uid });
    b.set(doc(db, 'users', user.uid), { name, email: user.email, market: 'UAE', role: 'leader' });
    await b.commit();
  },

  // Entries dated in one calendar year (date is stored as 'YYYY-MM-DD').
  async loadYear(year) {
    const q = query(collection(db, 'entries'), where('date', '>=', `${year}-01-01`), where('date', '<=', `${year}-12-31`));
    return (await getDocs(q)).docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // Team leader: profiles + the given year's entries. Specialist: own profile + all own entries.
  async loadAll(profile, year) {
    const leader = profile.role === 'leader';
    let team;
    if (leader) {
      const us = await getDocs(collection(db, 'users'));
      team = us.docs.map(d => ({ id: d.id, ...d.data() })).filter(u => u.role === 'specialist');
    } else team = [profile];
    const entries = leader
      ? await FB.loadYear(year)
      : (await getDocs(query(collection(db, 'entries'), where('uid', '==', profile.id)))).docs.map(d => ({ id: d.id, ...d.data() }));
    const st = await getDoc(doc(db, 'settings', 'global'));
    return { team, entries, settings: st.exists() ? st.data() : null };
  },

  async addEntry(data) { return (await addDoc(collection(db, 'entries'), data)).id; },
  setEntry(id, data) { return setDoc(doc(db, 'entries', id), data); },
  updateEntry(id, patch) { return updateDoc(doc(db, 'entries', id), patch); },
  deleteEntry(id) { return deleteDoc(doc(db, 'entries', id)); },
  saveSettings(s) { return setDoc(doc(db, 'settings', 'global'), s); },

  // Creates the login on a separate app instance so the team leader stays signed in.
  async createMember({ email, password, name, market, role }) {
    const sec = initializeApp(config, 'create-' + Date.now());
    try {
      const a2 = getAuth(sec);
      if (config.useEmulator) connectAuthEmulator(a2, 'http://127.0.0.1:9099', { disableWarnings: true });
      const cred = await createUserWithEmailAndPassword(a2, email, password);
      const uid = cred.user.uid;
      await signOut(a2);
      const data = { name, email, market, role };
      await setDoc(doc(db, 'users', uid), data);
      return { id: uid, ...data };
    } finally { await deleteApp(sec); }
  },
  removeMember(uid) { return deleteDoc(doc(db, 'users', uid)); },

  async importEntries(rows, onProgress) {
    const ids = [];
    for (let i = 0; i < rows.length; i += 400) {
      const b = writeBatch(db);
      rows.slice(i, i + 400).forEach(r => { const ref = doc(collection(db, 'entries')); ids.push(ref.id); b.set(ref, r); });
      await b.commit();
      onProgress && onProgress(Math.min(rows.length, i + 400), rows.length);
    }
    return ids;
  },
};
window.FB = FB;
