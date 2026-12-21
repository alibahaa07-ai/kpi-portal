// Thin wrapper around the Firebase SDK, exposed as window.FB for the app script.
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence,
  browserLocalPersistence, browserSessionPersistence, sendPasswordResetEmail,
  createUserWithEmailAndPassword, connectAuthEmulator,
  updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} from 'firebase/auth';
import {
  getFirestore, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  collection, query, where, writeBatch, connectFirestoreEmulator,
} from 'firebase/firestore';

import { read as readWorkbook, writeFile as writeWorkbook, utils as xlsxUtils } from 'xlsx';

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
  // The owner: the account that set the portal up. null before anyone has.
  async ownerUid() { const s = await getDoc(doc(db, 'config', 'admin')); return s.exists() ? s.data().uid : null; },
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

  // Team leader / senior: every profile, the given year's entries, and pending entries of any year.
  // Specialist: own profile and all own entries.
  async loadAll(profile, year, reviewer, ownerUid) {
    let users;
    if (reviewer) users = (await getDocs(collection(db, 'users'))).docs.map(d => ({ id: d.id, ...d.data() }));
    else users = [profile];
    // Everyone except the owner and disabled accounts is on the team sheet.
    const team = users.filter(u => u.id !== ownerUid && !u.disabled);
    let entries;
    if (reviewer) {
      const [ofYear, pending] = await Promise.all([
        FB.loadYear(year),
        getDocs(query(collection(db, 'entries'), where('approval', '==', 'pending'))).then(q => q.docs.map(d => ({ id: d.id, ...d.data() }))),
      ]);
      const seen = new Set(ofYear.map(e => e.id));
      entries = ofYear.concat(pending.filter(e => !seen.has(e.id)));
    } else {
      entries = (await getDocs(query(collection(db, 'entries'), where('uid', '==', profile.id)))).docs.map(d => ({ id: d.id, ...d.data() }));
    }
    const st = await getDoc(doc(db, 'settings', 'global'));
    // Team Leader decisions on claims logged by two or more users (who the claim counts for).
    const sq = reviewer ? collection(db, 'claimSplits') : query(collection(db, 'claimSplits'), where('uids', 'array-contains', profile.id));
    const splits = await getDocs(sq).then(q => q.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
    // Monthly shift rosters uploaded by a Team Leader (who works which day).
    const rosters = await getDocs(collection(db, 'rosters')).then(q => q.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
    // Shift swap requests between two people on the roster.
    const swaps = await getDocs(collection(db, 'swaps')).then(q => q.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
    return { users, team, entries, splits, rosters, swaps, settings: st.exists() ? st.data() : null };
  },

  // A Productivity day is stored as "<uid>_<date>", so the database holds at most one per user and date.
  async addEntry(data) {
    if (data.log === 'productivity') { const id = `${data.uid}_${data.date}`; await setDoc(doc(db, 'entries', id), data); return id; }
    return (await addDoc(collection(db, 'entries'), data)).id;
  },
  setEntry(id, data) { return setDoc(doc(db, 'entries', id), data); },
  updateEntry(id, patch) { return updateDoc(doc(db, 'entries', id), patch); },
  deleteEntry(id) { return deleteDoc(doc(db, 'entries', id)); },
  saveRoster(id, data) { return setDoc(doc(db, 'rosters', id), data); },
  deleteRoster(id) { return deleteDoc(doc(db, 'rosters', id)); },
  async addSwap(data) { return (await addDoc(collection(db, 'swaps'), data)).id; },
  updateSwap(id, patch) { return updateDoc(doc(db, 'swaps', id), patch); },
  deleteSwap(id) { return deleteDoc(doc(db, 'swaps', id)); },
  setSplit(id, data) { return setDoc(doc(db, 'claimSplits', id), data); },
  deleteSplit(id) { return deleteDoc(doc(db, 'claimSplits', id)); },
  saveSettings(s) { return setDoc(doc(db, 'settings', 'global'), s); },

  // Creates the login on a separate app instance so the team leader stays signed in.
  async createMember({ email, password, name, market, role, sheetName = '', authority = null }) {
    const sec = initializeApp(config, 'create-' + Date.now());
    try {
      const a2 = getAuth(sec);
      if (config.useEmulator) connectAuthEmulator(a2, 'http://127.0.0.1:9099', { disableWarnings: true });
      let cred;
      try { cred = await createUserWithEmailAndPassword(a2, email, password); }
      catch (e) {
        // The email already has a login (e.g. its profile was deleted earlier): save the access as an
        // invite; the person gets it the next time they sign in with that login.
        if (!/email-already-in-use/.test(e.code || '')) throw e;
        const data = { name, email, market, role, sheetName, authority, mustChangePassword: true };
        await setDoc(doc(db, 'invites', email.trim().toLowerCase()), data);
        return { id: null, invited: true, ...data };
      }
      const uid = cred.user.uid;
      await signOut(a2);
      const data = { name, email, market, role, sheetName, authority, mustChangePassword: true };
      await setDoc(doc(db, 'users', uid), data);
      return { id: uid, ...data };
    } finally { await deleteApp(sec); }
  },
  // Turns a saved invite for this login's email into its profile.
  async claimInvite(uid, email) {
    const key = String(email || '').trim().toLowerCase(); if (!key) return null;
    const ref = doc(db, 'invites', key); const snap = await getDoc(ref); if (!snap.exists()) return null;
    const data = snap.data();
    await setDoc(doc(db, 'users', uid), data);
    try { await deleteDoc(ref); } catch (e) { /* the leader can clear it later */ }
    return { id: uid, ...data };
  },
  removeMember(uid) { return deleteDoc(doc(db, 'users', uid)); },
  setRole(uid, role) { return updateDoc(doc(db, 'users', uid), { role }); },
  setMarket(uid, market) { return updateDoc(doc(db, 'users', uid), { market }); },
  setSheetName(uid, sheetName) { return updateDoc(doc(db, 'users', uid), { sheetName }); },
  setAuthority(uid, authority) { return updateDoc(doc(db, 'users', uid), { authority }); },
  setDisabled(uid, disabled) { return updateDoc(doc(db, 'users', uid), { disabled }); },
  async updateMany(ids, patch) {
    for (let i = 0; i < ids.length; i += 400) {
      const b = writeBatch(db);
      ids.slice(i, i + 400).forEach(id => b.update(doc(db, 'entries', id), patch));
      await b.commit();
    }
  },
  // First login: confirm the temporary password, set a new one, clear the flag.
  async changePassword(current, next) {
    const user = auth.currentUser;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
    await updatePassword(user, next);
    await updateDoc(doc(db, 'users', user.uid), { mustChangePassword: false });
  },

  // Reads the first sheet of an Excel or CSV file into an array of rows (arrays of cell text).
  // Every sheet of a workbook, as rows of raw values (dates stay Excel serial numbers).
  readBook(buffer) {
    const wb = readWorkbook(buffer, { type: 'array' });
    return wb.SheetNames.map(name => {
      const ws = wb.Sheets[name];
      const rows = xlsxUtils.sheet_to_json(ws, { header: 1, blankrows: true, defval: '', raw: true }).map(r => r.map(v => typeof v === 'string' ? v.trim() : v));
      // Merged cells (e.g. "Annual leave" across the month) hold their value in the first cell only: copy it to every cell.
      const r0 = ws['!ref'] ? xlsxUtils.decode_range(ws['!ref']).s : { r: 0, c: 0 };
      (ws['!merges'] || []).forEach(m => {
        const v = rows[m.s.r - r0.r]?.[m.s.c - r0.c]; if (v === '' || v == null) return;
        for (let r = m.s.r; r <= m.e.r; r++) { const row = rows[r - r0.r]; if (!row) continue;
          for (let c = m.s.c; c <= m.e.c; c++) { while (row.length <= c - r0.c) row.push(''); if (row[c - r0.c] === '') row[c - r0.c] = v; } }
      });
      return { sheet: name, rows };
    });
  },
  readSheet(buffer) {
    const wb = readWorkbook(buffer, { type: 'array' });
    for (const name of wb.SheetNames) {
      // raw: dates stay Excel serial numbers and amounts stay numbers.
      const rows = xlsxUtils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: false, defval: '', raw: true })
        .map(r => r.map(v => typeof v === 'string' ? v.trim() : v))
        .filter(r => r.some(v => v !== '' && v != null));
      if (rows.length) return { sheet: name, rows };
    }
    return { sheet: wb.SheetNames[0] || '', rows: [] };
  },

  downloadSheet(aoa, fileName) {
    const wb = xlsxUtils.book_new();
    xlsxUtils.book_append_sheet(wb, xlsxUtils.aoa_to_sheet(aoa), 'Sheet1');
    writeWorkbook(wb, fileName);
  },

  // A Productivity entry, the Savings rows taken from its sheet and the sheet itself, saved together.
  // The sheet is stored under the entry's id in 'sheets' and read only when someone opens it.
  async addDayWithSheet(entry, savings, sheet) {
    const b = writeBatch(db);
    const ref = doc(db, 'entries', `${entry.uid}_${entry.date}`);
    b.set(ref, entry);
    const savingIds = savings.map(sv => { const r = doc(collection(db, 'entries')); b.set(r, { ...sv, source: ref.id }); return r.id; });
    b.set(doc(db, 'sheets', ref.id), sheet);
    await b.commit();
    return { id: ref.id, savingIds };
  },
  async getSheet(id) {
    const s = await getDoc(doc(db, 'sheets', id));
    if (!s.exists()) return null;
    const d = s.data();
    return { ...d, rows: (d.rows || []).map(r => r.v || []) };
  },
  // Daily sheets between two dates (Owner and Team Leaders use it to find claims logged by two users).
  async listSheets(from, to) {
    const snap = await getDocs(query(collection(db, 'sheets'), where('date', '>=', from), where('date', '<=', to)));
    return snap.docs.map(s => { const d = s.data(); return { id: s.id, ...d, rows: (d.rows || []).map(r => r.v || []) }; });
  },
  async deleteDay(id, savingIds) {
    const b = writeBatch(db);
    savingIds.forEach(x => b.delete(doc(db, 'entries', x)));
    b.delete(doc(db, 'sheets', id));
    b.delete(doc(db, 'entries', id));
    await b.commit();
  },

  async importEntries(rows, onProgress) {
    const ids = [];
    for (let i = 0; i < rows.length; i += 400) {
      const b = writeBatch(db);
      rows.slice(i, i + 400).forEach(r => { const ref = r.log === 'productivity' ? doc(db, 'entries', `${r.uid}_${r.date}`) : doc(collection(db, 'entries')); ids.push(ref.id); b.set(ref, r); });
      await b.commit();
      onProgress && onProgress(Math.min(rows.length, i + 400), rows.length);
    }
    return ids;
  },
};
window.FB = FB;
