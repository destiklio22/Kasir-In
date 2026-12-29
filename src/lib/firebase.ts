import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  serverTimestamp,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import { enqueueOfflineOp, getOfflineQueue, markQueueSynced } from './db';
import type { OfflineQueueEntry, UserMode } from './types';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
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

export function tenantCollectionPath(tenantId: string, collectionName: string): string {
  return `tenants/${tenantId}/${collectionName}`;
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

  const entry: OfflineQueueEntry = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tenantId: params.tenantId,
    collection: params.collection,
    operation: params.operation,
    role: params.role,
    docId: params.docId,
    payload: params.payload,
    createdAt: new Date().toISOString(),
    synced: false,
    retries: 0,
  };

  await enqueueOfflineOp(entry);

  // Coba langsung flush jika online & Firebase sudah dikonfigurasi
  if (isFirebaseConfigured && (typeof navigator === 'undefined' || navigator.onLine)) {
    await flushOfflineQueue();
  }

  return entry;
}

export interface SyncResult {
  syncedCount: number;
  pendingCount: number;
  mode: 'stub-local' | 'firestore';
  message: string;
}

async function writeEntryToFirestore(db: Firestore, entry: OfflineQueueEntry): Promise<void> {
  const colRef = collection(db, 'tenants', entry.tenantId, entry.collection);
  const docRef = entry.docId ? doc(colRef, entry.docId) : doc(colRef);

  if (entry.operation === 'delete') {
    await deleteDoc(docRef);
    return;
  }

  const rawPayload =
    entry.payload && typeof entry.payload === 'object'
      ? (entry.payload as Record<string, unknown>)
      : { value: entry.payload };

  await setDoc(
    docRef,
    {
      ...rawPayload,
      id: docRef.id,
      tenantId: entry.tenantId,
      role: entry.role,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function flushOfflineQueue(): Promise<SyncResult> {
  const queue = await getOfflineQueue();
  const pending = queue.filter((q) => !q.synced);

  if (pending.length === 0) {
    return {
      syncedCount: 0,
      pendingCount: 0,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: 'Semua data sudah tersinkron.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      syncedCount: 0,
      pendingCount: pending.length,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: `Sedang offline. ${pending.length} mutasi tetap aman di antrean IndexedDB.`,
    };
  }

  const db = getDb();
  if (!db) {
    const ids = pending.map((item) => item.id);
    await markQueueSynced(ids);
    return {
      syncedCount: ids.length,
      pendingCount: 0,
      mode: 'stub-local',
      message: `${ids.length} mutasi diproses di stub sinkronisasi lokal (env Firebase belum diisi).`,
    };
  }

  const syncedIds: string[] = [];
  let failedCount = 0;

  for (const item of pending) {
    try {
      await writeEntryToFirestore(db, item);
      syncedIds.push(item.id);
    } catch {
      failedCount += 1;
    }
  }

  if (syncedIds.length > 0) {
    await markQueueSynced(syncedIds);
  }

  return {
    syncedCount: syncedIds.length,
    pendingCount: failedCount,
    mode: 'firestore',
    message:
      failedCount === 0
        ? `${syncedIds.length} mutasi berhasil dikirim ke Firestore.`
        : `${syncedIds.length} mutasi terkirim, ${failedCount} masih tertunda (cek rules/koneksi).`,
  };
}
