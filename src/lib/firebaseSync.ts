import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { AdjustIngredientPayload } from '../components/ManagementViews';
import { ROOT_COLLECTION } from './firebase';
import type {
  AppState,
  CategoryRecord,
  FinanceEntry,
  Ingredient,
  MenuItem,
  PromoRecord,
  SupplierPurchase,
} from './types';

export interface SyncCollectionsPayload {
  items: MenuItem[];
  ingredients: Ingredient[];
  categories: CategoryRecord[];
  promos: PromoRecord[];
  supplierPurchases: SupplierPurchase[];
  financeEntries: FinanceEntry[];
}

export function subscribeOutletData(
  db: Parameters<typeof collection>[0],
  outletId: string,
  onUpdate: (partial: Partial<SyncCollectionsPayload>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const base = [ROOT_COLLECTION, outletId] as const;

  const unsubItems = onSnapshot(
    collection(db, ...base, 'items'),
    (snap) => {
      onUpdate({
        items: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MenuItem),
      });
    },
    onError
  );

  const unsubIngredients = onSnapshot(
    collection(db, ...base, 'ingredients'),
    (snap) => {
      onUpdate({
        ingredients: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Ingredient),
      });
    },
    onError
  );

  const unsubCategories = onSnapshot(
    collection(db, ...base, 'categories'),
    (snap) => {
      onUpdate({
        categories: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CategoryRecord),
      });
    },
    onError
  );

  const unsubPromos = onSnapshot(
    collection(db, ...base, 'promos'),
    (snap) => {
      onUpdate({
        promos: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PromoRecord),
      });
    },
    onError
  );

  const unsubPurchases = onSnapshot(
    collection(db, ...base, 'supplierPurchases'),
    (snap) => {
      onUpdate({
        supplierPurchases: snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as SupplierPurchase
        ),
      });
    },
    onError
  );

  const unsubFinance = onSnapshot(
    collection(db, ...base, 'financeEntries'),
    (snap) => {
      onUpdate({
        financeEntries: snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as FinanceEntry
        ),
      });
    },
    onError
  );

  return () => {
    unsubItems();
    unsubIngredients();
    unsubCategories();
    unsubPromos();
    unsubPurchases();
    unsubFinance();
  };
}

export async function adjustIngredientAtomic(
  db: Parameters<typeof doc>[0],
  outletId: string,
  payload: AdjustIngredientPayload,
  actor = 'Owner'
): Promise<void> {
  const ingRef = doc(db, ROOT_COLLECTION, outletId, 'ingredients', payload.id);
  const moveRef = doc(collection(db, ROOT_COLLECTION, outletId, 'stock_movements'));
  const auditRef = doc(collection(db, ROOT_COLLECTION, outletId, 'audit_logs'));

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ingRef);
    if (!snap.exists()) {
      throw new Error(`Bahan baku ${payload.id} tidak ditemukan.`);
    }

    const current = snap.data() as Ingredient;
    const prevStock = Number(current.stock) || 0;
    const nextStock = Number(payload.nextStock);
    const delta = nextStock - prevStock;

    tx.update(ingRef, {
      name: payload.name,
      sku: payload.sku || current.sku || '',
      unit: payload.unit,
      stock: nextStock,
      min_stock: payload.min_stock,
      avg_cost_per_unit: payload.avg_cost_per_unit,
      updatedAt: new Date().toISOString(),
      serverUpdatedAt: serverTimestamp(),
    });

    tx.set(moveRef, {
      targetType: 'ingredient',
      targetId: payload.id,
      targetName: payload.name,
      unit: payload.unit,
      mode: payload.mode,
      direction: delta >= 0 ? 'in' : 'out',
      reason: 'adjustment',
      qtyChange: delta,
      balanceAfter: nextStock,
      note: `[${payload.mode.toUpperCase()}] ${payload.reason}`,
      actor,
      createdAt: new Date().toISOString(),
      serverCreatedAt: serverTimestamp(),
    });

    tx.set(auditRef, {
      action: 'update_item',
      actor,
      detail: `Koreksi stok "${payload.name}" (${delta >= 0 ? `+${delta}` : delta} ${payload.unit} -> ${nextStock} ${payload.unit}). Alasan: ${payload.reason}`,
      createdAt: new Date().toISOString(),
      serverCreatedAt: serverTimestamp(),
    });
  });
}

export async function importCsvBatchToFirestore(
  db: Parameters<typeof doc>[0],
  outletId: string,
  kind: 'items' | 'ingredients',
  rows: Record<string, string>[],
  existingState: Pick<AppState, 'items' | 'ingredients' | 'categories'>
): Promise<{ imported: number; updated: number; skipped: number }> {
  const CHUNK_SIZE = 400;
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  const normalizedRows = rows.filter((r) => (r.name || r.nama || '').trim().length > 0);
  skipped += rows.length - normalizedRows.length;

  for (let i = 0; i < normalizedRows.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = normalizedRows.slice(i, i + CHUNK_SIZE);

    for (const r of slice) {
      const name = (r.name || r.nama || '').trim();
      const sku = (r.sku || '').trim();

      if (kind === 'ingredients') {
        const match = existingState.ingredients.find(
          (x) =>
            (sku && x.sku.toLowerCase() === sku.toLowerCase()) ||
            x.name.toLowerCase() === name.toLowerCase()
        );
        const id = match?.id || `ing_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const ref = doc(db, ROOT_COLLECTION, outletId, 'ingredients', id);
        batch.set(
          ref,
          {
            sku: sku || match?.sku || `BHN-${id.slice(-4).toUpperCase()}`,
            name,
            unit: (r.unit || r.satuan || match?.unit || 'g').trim(),
            stock: Math.max(0, Number(r.stock || r.stok ?? match?.stock ?? 0) || 0),
            min_stock: Math.max(0, Number(r.min_stock || r.min ?? match?.min_stock ?? 0) || 0),
            avg_cost_per_unit: Math.max(
              0,
              Number(r.avg_cost_per_unit || r.hpp ?? match?.avg_cost_per_unit ?? 0) || 0
            ),
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        if (match) updated += 1;
        else imported += 1;
      } else {
        const match = existingState.items.find(
          (x) =>
            (sku && x.sku.toLowerCase() === sku.toLowerCase()) ||
            x.name.toLowerCase() === name.toLowerCase()
        );
        const id = match?.id || `itm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const ref = doc(db, ROOT_COLLECTION, outletId, 'items', id);
        batch.set(
          ref,
          {
            sku: sku || match?.sku || `BRG-${id.slice(-4).toUpperCase()}`,
            barcode: (r.barcode || match?.barcode || '').trim(),
            name,
            category: (
              r.category ||
              r.kategori ||
              match?.category ||
              existingState.categories[0]?.slug ||
              'air'
            ).trim(),
            station:
              r.station === 'kitchen' || r.station === 'bar'
                ? r.station
                : match?.station || 'bar',
            unit: (r.unit || r.satuan || match?.unit || 'pcs').trim(),
            stock_type: match?.stock_type || 'finished',
            sell_price: Math.max(0, Number(r.sell_price || r.harga ?? match?.sell_price ?? 0) || 0),
            stock: Math.max(0, Number(r.stock || r.stok ?? match?.stock ?? 0) || 0),
            min_stock: Math.max(0, Number(r.min_stock || r.min ?? match?.min_stock ?? 0) || 0),
            avg_cost_per_unit: Math.max(
              0,
              Number(r.avg_cost_per_unit || r.hpp ?? match?.avg_cost_per_unit ?? 0) || 0
            ),
            recipe: match?.recipe || [],
            bundle_items: match?.bundle_items || [],
            batch_stock: match?.batch_stock || 0,
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        if (match) updated += 1;
        else imported += 1;
      }
    }

    await batch.commit();
  }

  return { imported, updated, skipped };
}
