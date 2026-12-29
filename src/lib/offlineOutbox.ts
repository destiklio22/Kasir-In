import {
  doc,
  serverTimestamp,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import type { AdjustIngredientPayload } from '../components/ManagementViews';
import {
  adjustIngredientAtomic,
  importCsvBatchToFirestore,
} from './firebaseSync';
import type { AppState, CostMethod } from './types';

export interface RestockOutboxPayload {
  targetType: 'ingredient' | 'finished';
  targetId: string;
  addQty: number;
  unitCost: number;
  note?: string;
  costMethod?: CostMethod;
  inputUnit?: string;
  conversionFactor?: number;
}

export interface OpnameEntryPayload {
  targetType: 'ingredient' | 'finished';
  targetId: string;
  physicalStock: number;
  note: string;
}

export type OutboxOperation =
  | {
      opId: string;
      outletId: string;
      type: 'adjust_ingredient';
      payload: AdjustIngredientPayload;
      actor: string;
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      opId: string;
      outletId: string;
      type: 'restock';
      payload: RestockOutboxPayload;
      actor: string;
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      opId: string;
      outletId: string;
      type: 'submit_opname';
      payload: { entries: OpnameEntryPayload[] };
      actor: string;
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      opId: string;
      outletId: string;
      type: 'import_csv';
      payload: {
        kind: 'items' | 'ingredients';
        rows: Record<string, string>[];
        existingSnapshot: Pick<AppState, 'items' | 'ingredients' | 'categories'>;
      };
      actor: string;
      createdAt: string;
      attempts: number;
      lastError?: string;
    };

export interface OutboxFlushResult {
  synced: number;
  remaining: number;
  lastError?: string;
}

const STORAGE_PREFIX = 'kasir_outbox_v1:';
const APPLIED_PREFIX = 'kasir_outbox_applied_v1:';
const MAX_APPLIED_IDS = 500;

function queueKey(outletId: string): string {
  return `${STORAGE_PREFIX}${outletId}`;
}

function appliedKey(outletId: string): string {
  return `${APPLIED_PREFIX}${outletId}`;
}

export function createOpId(prefix = 'op'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function loadOutbox(outletId: string): OutboxOperation[] {
  try {
    const raw = localStorage.getItem(queueKey(outletId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboxOperation[]) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(outletId: string, queue: OutboxOperation[]): void {
  try {
    localStorage.setItem(queueKey(outletId), JSON.stringify(queue));
  } catch {
    // Abaikan jika kuota storage penuh
  }
}

function loadAppliedIds(outletId: string): string[] {
  try {
    const raw = localStorage.getItem(appliedKey(outletId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function markAppliedId(outletId: string, opId: string): void {
  try {
    const current = loadAppliedIds(outletId);
    if (current.includes(opId)) return;
    const next = [...current, opId].slice(-MAX_APPLIED_IDS);
    localStorage.setItem(appliedKey(outletId), JSON.stringify(next));
  } catch {
    // Abaikan jika kuota storage penuh
  }
}

export function enqueueOutbox<T extends OutboxOperation>(
  outletId: string,
  op: Omit<T, 'attempts'>
): OutboxOperation[] {
  const queue = loadOutbox(outletId);
  if (queue.some((q) => q.opId === op.opId)) {
    return queue;
  }
  const applied = loadAppliedIds(outletId);
  if (applied.includes(op.opId)) {
    return queue;
  }
  const next: OutboxOperation[] = [...queue, { ...op, attempts: 0 } as OutboxOperation];
  saveOutbox(outletId, next);
  return next;
}

export function removeFromOutbox(outletId: string, opId: string): OutboxOperation[] {
  const next = loadOutbox(outletId).filter((q) => q.opId !== opId);
  saveOutbox(outletId, next);
  return next;
}

async function executeOperation(
  db: Firestore,
  outletId: string,
  op: OutboxOperation
): Promise<void> {
  // Marker idempoten di Firestore agar retry dari perangkat berbeda tidak dobel
  const receiptRef = doc(db, 'tenants', outletId, 'sync_receipts', op.opId);

  if (op.type === 'adjust_ingredient') {
    await adjustIngredientAtomic(db, outletId, op.payload, op.actor);
  } else if (op.type === 'restock') {
    const moveRef = doc(db, 'tenants', outletId, 'stock_movements', op.opId);
    const factor = op.payload.conversionFactor && op.payload.conversionFactor > 0 ? op.payload.conversionFactor : 1;
    const baseQty = op.payload.addQty * factor;
    await setDoc(
      moveRef,
      {
        opId: op.opId,
        targetType: op.payload.targetType,
        targetId: op.payload.targetId,
        direction: 'in',
        reason: 'restock',
        inputQty: op.payload.addQty,
        inputUnit: op.payload.inputUnit || '',
        conversionFactor: factor,
        qtyChange: baseQty,
        unitCost: op.payload.unitCost,
        costMethod: op.payload.costMethod || 'average',
        note: op.payload.note || 'Restok dari outbox',
        actor: op.actor,
        createdAt: op.createdAt,
        serverCreatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } else if (op.type === 'submit_opname') {
    const opnameRef = doc(db, 'tenants', outletId, 'stock_opnames', op.opId);
    await setDoc(
      opnameRef,
      {
        opId: op.opId,
        entries: op.payload.entries,
        actor: op.actor,
        createdAt: op.createdAt,
        serverCreatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } else if (op.type === 'import_csv') {
    await importCsvBatchToFirestore(
      db,
      outletId,
      op.payload.kind,
      op.payload.rows,
      op.payload.existingSnapshot
    );
  }

  await setDoc(
    receiptRef,
    {
      opId: op.opId,
      type: op.type,
      actor: op.actor,
      syncedAt: new Date().toISOString(),
      serverSyncedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

let isFlushing = false;

export async function flushOutbox(
  db: Firestore,
  outletId: string
): Promise<OutboxFlushResult> {
  if (isFlushing) {
    return { synced: 0, remaining: loadOutbox(outletId).length };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: loadOutbox(outletId).length };
  }

  const queue = loadOutbox(outletId);
  if (queue.length === 0) {
    return { synced: 0, remaining: 0 };
  }

  isFlushing = true;
  const remaining: OutboxOperation[] = [];
  let synced = 0;
  let lastError: string | undefined;

  try {
    for (const op of queue) {
      const applied = loadAppliedIds(outletId);
      if (applied.includes(op.opId)) {
        synced += 1;
        continue;
      }

      try {
        await executeOperation(db, outletId, op);
        markAppliedId(outletId, op.opId);
        synced += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        lastError = message;
        remaining.push({
          ...op,
          attempts: op.attempts + 1,
          lastError: message,
        });
      }
    }

    saveOutbox(outletId, remaining);
    return { synced, remaining: remaining.length, lastError };
  } finally {
    isFlushing = false;
  }
}

export async function runWithOutboxFallback<T extends OutboxOperation>(params: {
  db: Firestore;
  outletId: string;
  op: Omit<T, 'attempts'>;
  onlineAction: () => Promise<void>;
}): Promise<{ queued: boolean; error?: string }> {
  const { db, outletId, op, onlineAction } = params;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOutbox(outletId, op);
    return { queued: true };
  }

  try {
    await onlineAction();
    markAppliedId(outletId, op.opId);
    return { queued: false };
  } catch (err) {
    enqueueOutbox(outletId, op);
    return {
      queued: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function startAutoSyncListener(
  db: Firestore,
  outletId: string,
  onResult?: (res: OutboxFlushResult) => void
): () => void {
  let disposed = false;

  const run = async () => {
    if (disposed) return;
    const res = await flushOutbox(db, outletId);
    if (!disposed && (res.synced > 0 || res.remaining > 0 || res.lastError)) {
      onResult?.(res);
    }
  };

  const handleOnline = () => {
    void run();
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void run();
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);

  const timer = window.setInterval(() => {
    void run();
  }, 15_000);

  void run();

  return () => {
    disposed = true;
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.clearInterval(timer);
  };
}
