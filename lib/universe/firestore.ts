// The universe's list (everything in it and the red strings) in a private Firestore database.
// Pictures, clips and fonts stay in the private Vercel Blob store; only the list lives here.
//
// Why Firestore: the free plan allows 20,000 writes a day, while Vercel Blob's free plan
// counts every save of the list against 2,000 operations a month.
//
// How it's laid out, so a save costs one or two reads and writes, not one per card:
//   universe/meta            { rev, shards, updated, migratedFrom? }
//   universe/meta/shards/0…  { data: a slice of the list as text }
// A slice stays well under Firestore's 1 MB limit for one record; a big list just gets more slices.
//
// Sign-in: FIREBASE_SERVICE_ACCOUNT in Vercel holds the service account key (the whole JSON file
// Firebase gives you). It is only ever read here, on the server. Nobody can reach the database
// from a browser: Firestore's own rules stay "deny everything", and only this key gets past them.

import "server-only";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { cleanUniverse, emptyUniverse, type Universe } from "./model";

const SLICE = 300_000; // characters; even at 3 bytes each that's under 1 MB

export const firestoreReady = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT);

let db: Firestore | undefined;
function database() {
  if (db) return db;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  let key: { project_id?: string; client_email?: string; private_key?: string };
  try {
    key = JSON.parse(raw.trim());
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT isn't the key file's JSON");
  }
  const app: App =
    getApps().find((a) => a.name === "universe") ??
    initializeApp(
      { credential: cert({ projectId: key.project_id, clientEmail: key.client_email, privateKey: key.private_key }), projectId: key.project_id },
      "universe",
    );
  db = getFirestore(app);
  return db;
}

const metaRef = () => database().collection("universe").doc("meta");
const sliceRef = (i: number) => metaRef().collection("shards").doc(String(i));

type Meta = { rev: number; shards: number; updated: string; migratedFrom?: string };

async function readIn(tx: Transaction): Promise<{ universe: Universe; meta?: Meta }> {
  const snap = await tx.get(metaRef());
  if (!snap.exists) return { universe: emptyUniverse() };
  const meta = snap.data() as Meta;
  if (!meta.shards) return { universe: emptyUniverse(), meta };
  const refs: DocumentReference[] = Array.from({ length: meta.shards }, (_, i) => sliceRef(i));
  const slices = await tx.getAll(...refs);
  const text = slices.map((s) => (s.get("data") as string | undefined) ?? "").join("");
  return { universe: cleanUniverse(JSON.parse(text)), meta };
}

function writeIn(tx: Transaction, u: Universe, meta: Meta | undefined, migratedFrom?: string) {
  const text = JSON.stringify(u);
  const shards = Math.max(1, Math.ceil(text.length / SLICE));
  for (let i = 0; i < shards; i++) tx.set(sliceRef(i), { data: text.slice(i * SLICE, (i + 1) * SLICE) });
  for (let i = shards; i < (meta?.shards ?? 0); i++) tx.delete(sliceRef(i));
  const next: Meta = { rev: (meta?.rev ?? 0) + 1, shards, updated: u.updated };
  const from = migratedFrom ?? meta?.migratedFrom;
  if (from) next.migratedFrom = from;
  tx.set(metaRef(), next);
}

/**
 * Reads the list. The very first time, when the database is still empty, it copies the list
 * over from wherever it lived before (`previous`, the Vercel Blob copy), which is left in place as a backup.
 */
export async function firestoreLoad(previous: () => Promise<Universe | null>): Promise<Universe> {
  const snap = await metaRef().get();
  if (snap.exists) return database().runTransaction((tx) => readIn(tx).then((r) => r.universe), { readOnly: true });
  return migrate(previous);
}

async function migrate(previous: () => Promise<Universe | null>) {
  const old = await previous();
  return database().runTransaction(async (tx) => {
    const now = await readIn(tx);
    if (now.meta) return now.universe; // another tab got there first
    const start = old ?? emptyUniverse();
    writeIn(tx, start, undefined, old ? "vercel-blob" : undefined);
    return start;
  });
}

/** Applies `change` to the saved list inside one transaction: if anything else saves in between, Firestore runs it again. */
export async function firestoreChange<T>(
  previous: () => Promise<Universe | null>,
  change: (u: Universe) => { universe: Universe; extra: T },
): Promise<{ universe: Universe; extra: T }> {
  const snap = await metaRef().get();
  if (!snap.exists) await migrate(previous);
  return database().runTransaction(async (tx) => {
    const { universe, meta } = await readIn(tx);
    const out = change(universe);
    writeIn(tx, out.universe, meta);
    return out;
  });
}
