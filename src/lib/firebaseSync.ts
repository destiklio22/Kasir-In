import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { enqueueOfflineOp, getOfflineQueue, markQueueSynced } from './db';
import type { OfflineQueueEntry, UserMode } from './types';

export const DEFAULT_BRAND_SLUG = 'irama-kopi-7f9a2c';
export const ROOT_COLLECTION = 'brands';

export const SYNCED_COLLECTIONS = [
  'items',
  'ingredients',
  'transactions',
  'shifts',
  'categories',
  'promos',
  'supplierPurchases',
  'financeEntries',
  'staff',
  'consignments',
  'settings',
  'pricing_changes',
  'stock_movements',
  'stock_opnames',
] as const;

export type SyncedCollectionName = (typeof SYNCED_COLLECTIONS)[number];

export const IMMEDIATE_SYNC_COLLECTIONS = new Set<string>(SYNCED_COLLECTIONS);

export const firebaseConfig = {
  apiKey:
    import.meta.env.VITE_FIREBASE_API_KEY ||
    'AIzaSyBvhtURz5jubR_CZqhwCxLPeUcesntU9Rs',
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
    'kasir-irama-kopi.firebaseapp.com',
  projectId:
    import.meta.env.VITE_FIREBASE_PROJECT_ID || 'kasir-irama-kopi',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
    'kasir-irama-kopi.firebasestorage.app',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '862896064799',
  appId:
    import.meta.env.VITE_FIREBASE_APP_ID ||
    '1:862896064799:web:df7dc24d3bf9a4ceca882a',
  measurementId:
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-ZZ42ZZ49CK',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
);

let firestoreInstance: Firestore | null = null;

function getDb(): Firestore | null {
  if (!isFirebaseConfigured) return null;
  if (!firestoreInstance) {
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    firestoreInstance = getFirestore(app);
  }
  return firestoreInstance;
}

const OWNER_ONLY_COLLECTIONS = new Set([
  'pricing_changes',
  'recipes',
  'min_stock_changes',
  'void_actions',
  'settings',
]);

function normalizeBrandSlug(slug?: string): string {
  const cleaned = (slug || '').trim();
  return cleaned || DEFAULT_BRAND_SLUG;
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out;
  }
  return value;
}

export function tenantCollectionPath(brandSlug: string, collectionName: string): string {
  return `${ROOT_COLLECTION}/${normalizeBrandSlug(brandSlug)}/${collectionName}`;
}

export function assertRolePermission(role: UserMode, collectionName: string): void {
  if (OWNER_ONLY_COLLECTIONS.has(collectionName) && role !== 'owner') {
    throw new Error(`Akses ditolak: koleksi "${collectionName}" hanya untuk role Owner.`);
  }
}

export async function queueTenantMutation(params: {
  tenantId: string;
  collection: string;
  operation: 'create' | 'update' | 'delete';
  role: UserMode;
  docId: string;
  payload: unknown;
}): Promise<OfflineQueueEntry> {
  assertRolePermission(params.role, params.collection);

  const brandSlug = normalizeBrandSlug(params.tenantId);
  const entry: OfflineQueueEntry = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tenantId: brandSlug,
    collection: params.collection,
    operation: params.operation,
    role: params.role,
    docId: params.docId,
    payload: stripUndefined(params.payload),
    createdAt: new Date().toISOString(),
    synced: false,
    retries: 0,
  };

  await enqueueOfflineOp(entry);

  if (
    IMMEDIATE_SYNC_COLLECTIONS.has(params.collection) &&
    isFirebaseConfigured &&
    (typeof navigator === 'undefined' || navigator.onLine)
  ) {
    try {
      await flushOfflineQueue();
    } catch {
    }
  }

  return entry;
}

export interface SyncResult {
  syncedCount: number;
  pendingCount: number;
  mode: 'stub-local' | 'firestore';
  message: string;
  lastError?: string;
}

async function writeEntryToFirestore(db: Firestore, entry: OfflineQueueEntry): Promise<void> {
  const brandSlug = normalizeBrandSlug(entry.tenantId);
  const tenantDocRef = doc(db, ROOT_COLLECTION, brandSlug);
  const colRef = collection(db, ROOT_COLLECTION, brandSlug, entry.collection);
  const docRef = entry.docId ? doc(colRef, entry.docId) : doc(colRef);

  await setDoc(
    tenantDocRef,
    {
      slug: brandSlug,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  if (entry.operation === 'delete') {
    await deleteDoc(docRef);
    return;
  }

  const rawPayload =
    entry.payload && typeof entry.payload === 'object'
      ? (stripUndefined(entry.payload) as Record<string, unknown>)
      : { value: entry.payload };

  await setDoc(
    docRef,
    {
      ...rawPayload,
      id: docRef.id,
      brandSlug,
      role: entry.role,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function flushOfflineQueue(): Promise<SyncResult> {
  const queue = await getOfflineQueue();
  const pendingEntries = queue.filter((q) => !q.synced);

  if (pendingEntries.length === 0) {
    return {
      syncedCount: 0,
      pendingCount: 0,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: 'Semua antrean sudah tersinkron.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      syncedCount: 0,
      pendingCount: pendingEntries.length,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: `Sedang offline. ${pendingEntries.length} data aman di antrean IndexedDB.`,
    };
  }

  const db = getDb();
  if (!db) {
    return {
      syncedCount: 0,
      pendingCount: pendingEntries.length,
      mode: 'stub-local',
      message: 'Firebase belum siap; data tetap disimpan di antrean lokal.',
    };
  }

  const syncedIds: string[] = [];
  let failedCount = 0;
  let lastError = '';

  for (const item of pendingEntries) {
    try {
      await writeEntryToFirestore(db, item);
      syncedIds.push(item.id);
    } catch (err) {
      failedCount += 1;
      lastError = err instanceof Error ? err.message : String(err);
      console.error('[Firestore Sync Error]', item.collection, item.docId, err);
    }
  }

  if (syncedIds.length > 0) {
    await markQueueSynced(syncedIds);
  }

  const remaining = (await getOfflineQueue()).filter((q) => !q.synced).length;

  return {
    syncedCount: syncedIds.length,
    pendingCount: remaining,
    mode: 'firestore',
    lastError: lastError || undefined,
    message:
      failedCount === 0
        ? `${syncedIds.length} data berhasil dikirim ke Firestore.`
        : `${syncedIds.length} data terkirim, ${failedCount} masih tertunda (${lastError || 'cek rules/slug'}).`,
  };
}

export async function fetchBrandCollection<T = Record<string, unknown>>(
  brandSlug: string,
  collectionName: string
): Promise<T[]> {
  const db = getDb();
  if (!db) return [];
  const snap = await getDocs(
    collection(db, ROOT_COLLECTION, normalizeBrandSlug(brandSlug), collectionName)
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

export function subscribeBrandCollection<T = Record<string, unknown>>(
  brandSlug: string,
  collectionName: string,
  onData: (rows: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getDb();
  if (!db) return () => {};
  const colRef = collection(db, ROOT_COLLECTION, normalizeBrandSlug(brandSlug), collectionName);
  return onSnapshot(
    colRef,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeTenantCollections(
  brandSlug: string,
  onCollectionData: (colName: SyncedCollectionName, rows: Record<string, unknown>[]) => void,
  onError?: (colName: SyncedCollectionName, err: Error) => void
): Unsubscribe {
  const coreCollections: SyncedCollectionName[] = [
    'items',
    'ingredients',
    'transactions',
    'shifts',
    'categories',
    'promos',
    'supplierPurchases',
    'financeEntries',
    'staff',
    'consignments',
    'settings',
  ];
  const unsubs = coreCollections.map((colName) =>
    subscribeBrandCollection<Record<string, unknown>>(
      brandSlug,
      colName,
      (rows) => onCollectionData(colName, rows),
      (err) => onError?.(colName, err)
    )
  );
  return () => unsubs.forEach((fn) => fn());
}
