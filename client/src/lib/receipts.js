import { supabase } from './supabase';

/**
 * Study receipts: one slip per study session, "printed" from the home
 * page's terminal and kept in the Vault, month by month.
 *
 * A receipt: { id, day: 'YYYY-MM-DD', number, items: [{ label, minutes }],
 *   note, stats: { notesTouched, streak }, printed_at }
 *
 * Stored in the `receipts` table (section 14 of RUN_THIS_IN_SUPABASE.sql).
 * Until that has been run, receipts are kept in this browser instead, so
 * the feature works straight away — they just don't follow you to another
 * device yet.
 */

export const DISPLAY_HOURS = 24;
const LOCAL_KEY = (uid) => `devspaxe_receipts:${uid}`;
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST200', '42703']);

let modePromise = null; // 'db' | 'local'
async function mode() {
  if (!modePromise) {
    modePromise = supabase.from('receipts').select('id').limit(1).then(
      ({ error }) => {
        if (error && !MISSING.has(error.code)) { modePromise = null; return 'local'; } // hiccup: ask again later
        return error ? 'local' : 'db';
      },
      () => { modePromise = null; return 'local'; },
    );
  }
  return modePromise;
}

const userId = async () => (await supabase.auth.getUser()).data?.user?.id || 'anon';
const readLocal = (uid) => { try { return JSON.parse(localStorage.getItem(LOCAL_KEY(uid))) || []; } catch { return []; } };
const writeLocal = (uid, list) => { try { localStorage.setItem(LOCAL_KEY(uid), JSON.stringify(list)); } catch { /* storage full or blocked */ } };

/** Whether receipts are saved to the account (true) or only this browser (false). */
export async function receiptsSynced() {
  return (await mode()) === 'db';
}

/** Every receipt, newest first. */
export async function getReceipts() {
  const uid = await userId();
  if ((await mode()) === 'local') return readLocal(uid).sort((a, b) => b.printed_at.localeCompare(a.printed_at));
  const { data, error } = await supabase.from('receipts').select('*').eq('user_id', uid).order('printed_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveReceipt({ day, items, note, stats }) {
  const uid = await userId();
  const existing = await getReceipts();
  const receipt = {
    day,
    number: existing.length + 1,
    items,
    note: note || '',
    stats: stats || {},
    printed_at: new Date().toISOString(),
  };
  if ((await mode()) === 'local') {
    const saved = { ...receipt, id: `local-${Date.now().toString(36)}` };
    writeLocal(uid, [saved, ...readLocal(uid)]);
    return saved;
  }
  const { data, error } = await supabase.from('receipts').insert({ ...receipt, user_id: uid }).select().single();
  if (error) throw error;
  return data;
}

export async function deleteReceipt(id) {
  const uid = await userId();
  if ((await mode()) === 'local') { writeLocal(uid, readLocal(uid).filter((r) => r.id !== id)); return; }
  const { error } = await supabase.from('receipts').delete().eq('id', id);
  if (error) throw error;
}

/** The receipt still on display: the newest one, if it was printed in the last 24 hours. */
export function onDisplay(receipts, now = Date.now()) {
  const latest = receipts[0];
  return latest && now - new Date(latest.printed_at).getTime() < DISPLAY_HOURS * 3600000 ? latest : null;
}

export const totalMinutes = (r) => (r.items || []).reduce((a, i) => a + (Number(i.minutes) || 0), 0);
export const formatMinutes = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`);
export const monthKey = (r) => String(r.day || r.printed_at).slice(0, 7); // 'YYYY-MM'

/** True when a receipt was printed today (local time). */
export const printedToday = (receipts, today) => receipts.some((r) => r.day === today);

// Gentle needling for a day with no receipt yet — a different one each day.
const TAUNTS = [
  ['The till is empty.', 'Did today’s studying happen, or was it just vibes?'],
  ['Zero items scanned.', 'Even ten minutes of review gets a receipt.'],
  ['The shop’s open, the shelves are full…', '…and the register hasn’t rung once today.'],
  ['No receipt, no proof.', 'Your future self is checking the books.'],
  ['The printer’s getting cold.', 'Feed it something you learned today.'],
  ['Nothing rung up yet.', 'A blank receipt is still a receipt — but you can do better.'],
  ['The vault’s waiting.', 'Today’s box has nothing in it so far.'],
];
export function tauntFor(day, streak = 0) {
  if (streak >= 2) return [`Don’t break a ${streak}-day streak.`, 'No receipt yet today — ring up what you studied before midnight.'];
  let h = 0;
  for (const c of String(day)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAUNTS[h % TAUNTS.length];
}
