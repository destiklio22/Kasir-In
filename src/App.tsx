import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Menu, Lock, LockOpen } from 'lucide-react';
import type {
  AppState,
  AuditLog,
  BundleDeductionSnapshot,
  CartItem,
  ChannelPricingMap,
  ConsignmentPaymentMethod,
  ConsignmentRecord,
  CostMethod,
  HeldBill,
  ItemModifiers,
  MenuItem,
  OutletSettings,
  PrintStation,
  ReimbursementMethod,
  SalesChannel,
  ShiftReimbursement,
  SidebarRoute,
  StaffMember,
  StockLogEntry,
  TaxMode,
  Transaction,
  TransactionItem,
  UserMode,
} from './lib/types';
import { createInitialState, normalizeLoadedState } from './lib/seed';
import { clearOfflineQueue, getOfflineQueue, loadAppState, saveAppState } from './lib/db';
import {
  DEFAULT_BRAND_SLUG,
  flushOfflineQueue,
  queueTenantMutation,
  subscribeTenantCollections,
} from './lib/firebase';
import { DEMO_STAFF_CREDENTIALS, updateOwnerPin } from './lib/security';
import {
  buildOrderNumber,
  calculateCartTax,
  calculateItemHpp,
  channelLabel,
  classifyStock,
  defaultChannelPricing,
  formatRupiah,
  resolveEffectivePrice,
} from './lib/format';
import { applyStockPurchase } from './lib/stock';
import { SidebarNav } from './components/SidebarNav';
import { StaffLoginGate } from './components/StaffLoginGate';
import { RoleSwitchModal } from './components/RoleSwitchModal';
import { CashierView, type CashierTab } from './components/CashierView';
import { ManagementViews, type AdjustIngredientPayload } from './components/ManagementViews';
import { OperationsViews } from './components/OperationsViews';
import { ReportsView } from './components/ReportsView';
import { ConsignmentView } from './components/ConsignmentView';
import { StaffManagementView } from './components/StaffManagementView';
import { PriceEditorModal } from './components/PriceEditorModal';
import { PinModal } from './components/PinModal';
import { ThermalPrintModal } from './components/ThermalPrintModal';

const OWNER_ROUTES = new Set<SidebarRoute>([
  'purchases',
  'mgmt_items',
  'mgmt_categories',
  'mgmt_stock',
  'mgmt_opname',
  'mgmt_recipes',
  'mgmt_bundles',
  'mgmt_promos',
  'mgmt_staff',
  'reports',
  'settings',
]);

const ROUTE_TITLES: Record<SidebarRoute, string> = {
  pos: 'Transaksi Penjualan',
  purchases: 'Pembelian Supplier',
  consignment: 'Titip Barang (Konsinyasi)',
  mgmt_items: 'Barang / Jasa',
  mgmt_categories: 'Kategori Menu',
  mgmt_stock: 'Stok Bahan Baku',
  mgmt_opname: 'Stok Opname',
  mgmt_recipes: 'Resep',
  mgmt_bundles: 'Bundling Menu',
  mgmt_promos: 'Promo Persentase',
  mgmt_staff: 'Staf & Hak Akses',
  finance: 'Keuangan & Cash Drawer',
  shift: 'Shift & Rekonsiliasi',
  reports: 'Laporan Lengkap',
  settings: 'Pengaturan',
};

const DELETED_IDS_KEY = 'kasirin_deleted_ids_v1';

function loadDeletedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_IDS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveDeletedIds(ids: Set<string>) {
  try {
    localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(Array.from(ids).slice(-500)));
  } catch {
    // Abaikan jika storage penuh
  }
}

function makeUniqueId(prefix: string, seq?: number): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now()}${seq !== undefined ? `_${seq}` : ''}_${rand}`;
}

function normalizeSku(
  raw: string,
  fallbackPrefix: string,
  usedSkus: Set<string>,
  seq: number
): string {
  const base = raw.trim().toUpperCase().replace(/\s+/g, '-');
  let candidate = base || `${fallbackPrefix}-${String(seq).padStart(3, '0')}`;
  let idx = 2;
  while (usedSkus.has(candidate)) {
    candidate = `${base || `${fallbackPrefix}-${String(seq).padStart(3, '0')}`}-${idx}`;
    idx += 1;
  }
  usedSkus.add(candidate);
  return candidate;
}

function makeCartKey(itemId: string, modifiers: ItemModifiers): string {
  return [
    itemId,
    modifiers.size || '',
    modifiers.ice || '',
    modifiers.sugar || '',
    (modifiers.note || '').trim().toLowerCase(),
  ].join('|');
}

function appendAudit(
  state: AppState,
  action: AuditLog['action'],
  actor: string,
  detail: string
): AuditLog[] {
  const entry: AuditLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action,
    actor,
    detail,
    createdAt: new Date().toISOString(),
  };
  return [entry, ...state.auditLogs].slice(0, 300);
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
    if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
  }
  return 0;
}

function mergeById<T extends { id: string }>(
  localRows: T[],
  remoteRows: T[],
  getTime: (row: T) => number,
  prependNew = false
): T[] {
  const remoteMap = new Map(remoteRows.map((r) => [r.id, r]));
  const merged: T[] = [];
  for (const local of localRows) {
    const remote = remoteMap.get(local.id);
    if (!remote) {
      merged.push(local);
      continue;
    }
    remoteMap.delete(local.id);
    merged.push(getTime(remote) >= getTime(local) ? { ...local, ...remote } : local);
  }
  const added = Array.from(remoteMap.values());
  return prependNew ? [...added, ...merged] : [...merged, ...added];
}

export default function App() {
  const [state, setState] = useState<AppState>(() => createInitialState());
  const [hydrated, setHydrated] = useState(false);
  const [mode, setMode] = useState<UserMode>('cashier');
  const [sessionStaffId, setSessionStaffId] = useState<string | null>(null);
  const [activeStaffId, setActiveStaffId] = useState<string>('');
  const [activeRoute, setActiveRoute] = useState<SidebarRoute>('pos');
  const [cashierTab, setCashierTab] = useState<CashierTab>('pos');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [channel, setChannel] = useState<SalesChannel>('offline');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [tableLabel, setTableLabel] = useState('');
  const [discount, setDiscount] = useState(0);
  const [priceEditorItemId, setPriceEditorItemId] = useState<string | null>(null);
  const [printTx, setPrintTx] = useState<Transaction | null>(null);
  const [printStation, setPrintStation] = useState<PrintStation>('customer');
  const [pinRequest, setPinRequest] = useState<{
    title: string;
    description: string;
    onAuthorized: () => void;
  } | null>(null);
  const [switchTargetStaffId, setSwitchTargetStaffId] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [autoLockSecondsLeft, setAutoLockSecondsLeft] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;
  const deletedIdsRef = useRef<Set<string>>(loadDeletedIds());

  const brandSlug = useMemo(() => {
    const urlBrand =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('brand')?.trim()
        : '';
    return urlBrand || state.settings.tenantId || DEFAULT_BRAND_SLUG;
  }, [state.settings.tenantId]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2600);
  }, []);

  const refreshQueueCount = useCallback(async () => {
    const q = await getOfflineQueue();
    setPendingSyncCount(q.filter((e) => !e.synced).length);
  }, []);

  const markDeletedId = useCallback((id: string) => {
    deletedIdsRef.current.add(id);
    saveDeletedIds(deletedIdsRef.current);
  }, []);

  const syncMutation = useCallback(
    (
      collection: string,
      operation: 'create' | 'update' | 'delete',
      docId: string,
      payload: unknown,
      role: UserMode = mode
    ) => {
      if (operation === 'delete') {
        markDeletedId(docId);
      }
      void queueTenantMutation({
        tenantId: brandSlug,
        collection,
        operation,
        role,
        docId,
        payload,
      }).then(() => refreshQueueCount());
    },
    [brandSlug, mode, markDeletedId, refreshQueueCount]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      const saved = await loadAppState();
      if (mounted && saved) {
        const normalized = normalizeLoadedState(saved);
        const urlBrand =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('brand')?.trim()
            : '';
        setState(
          urlBrand
            ? { ...normalized, settings: { ...normalized.settings, tenantId: urlBrand } }
            : normalized
        );
      }
      const q = await getOfflineQueue();
      if (mounted) {
        setPendingSyncCount(q.filter((e) => !e.synced).length);
        setHydrated(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void saveAppState(state);
  }, [state, hydrated]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--app-accent', state.settings.themeAccent || '#1b4332');
    root.setProperty('--app-bg', state.settings.themeBg || '#f6f7f5');
  }, [state.settings.themeAccent, state.settings.themeBg]);

  const sessionStaff = useMemo(() => {
    if (!sessionStaffId) return null;
    return state.staff.find((s) => s.id === sessionStaffId && s.active) || null;
  }, [state.staff, sessionStaffId]);

  const isPreviewLocked = !sessionStaff && mode !== 'owner';

  const switchTargetStaff = useMemo(
    () =>
      switchTargetStaffId
        ? state.staff.find((s) => s.id === switchTargetStaffId && s.active) || null
        : null,
    [state.staff, switchTargetStaffId]
  );

  const activeStaff = useMemo(() => {
    if (sessionStaff) return sessionStaff;
    const activeList = state.staff.filter((s) => s.active);
    if (activeStaffId) {
      const found = activeList.find((s) => s.id === activeStaffId);
      if (found) return found;
    }
    return (
      activeList.find((s) => s.name === state.settings.cashierName) ||
      activeList[0] ||
      null
    );
  }, [sessionStaff, state.staff, activeStaffId, state.settings.cashierName]);

  useEffect(() => {
    if (!hydrated) return;
    return subscribeTenantCollections(
      brandSlug,
      (colName, rows) => {
        if (!rows.length && colName !== 'settings' && colName !== 'staff') return;
        const aliveRows = rows.filter((r) => {
          const id = String((r as { id?: unknown }).id || '');
          return !id || !deletedIdsRef.current.has(id);
        });
        if (!aliveRows.length && colName !== 'settings' && colName !== 'staff') return;

        // Authoritative sync khusus staff dari Firestore (tidak merge stale local)
        if (colName === 'staff') {
          const remote = aliveRows as unknown as StaffMember[];
          void getOfflineQueue().then((queue) => {
            const pendingCreateIds = new Set(
              queue
                .filter(
                  (q) =>
                    !q.synced &&
                    q.collection === 'staff' &&
                    q.operation === 'create' &&
                    q.tenantId === brandSlug
                )
                .map((q) => q.docId)
            );
            const pendingDeleteIds = new Set(
              queue
                .filter(
                  (q) =>
                    !q.synced &&
                    q.collection === 'staff' &&
                    q.operation === 'delete' &&
                    q.tenantId === brandSlug
                )
                .map((q) => q.docId)
            );

            setState((prev) => {
              const remoteFiltered = remote.filter((r) => !pendingDeleteIds.has(r.id));
              const remoteIds = new Set(remoteFiltered.map((r) => r.id));
              const localPending = prev.staff.filter(
                (s) => pendingCreateIds.has(s.id) && !remoteIds.has(s.id)
              );
              const nextStaff = [...remoteFiltered, ...localPending].sort(
                (a, b) => toMillis(a.createdAt) - toMillis(b.createdAt)
              );
              return { ...prev, staff: nextStaff };
            });
          });
          return;
        }

        setState((prev) => {
          if (colName === 'items') {
            const remote = aliveRows as unknown as MenuItem[];
            return {
              ...prev,
              items: mergeById(prev.items, remote, (r) => toMillis(r.updatedAt), true),
            };
          }
          if (colName === 'ingredients') {
            const remote = aliveRows as unknown as AppState['ingredients'];
            return {
              ...prev,
              ingredients: mergeById(prev.ingredients, remote, (r) => toMillis(r.updatedAt)),
            };
          }
          if (colName === 'transactions') {
            const remote = aliveRows as unknown as Transaction[];
            const merged = mergeById(
              prev.transactions,
              remote,
              (r) => toMillis(r.createdAt || (r as { updatedAt?: unknown }).updatedAt),
              true
            )
              .sort(
                (a, b) =>
                  toMillis(b.createdAt || (b as { updatedAt?: unknown }).updatedAt) -
                  toMillis(a.createdAt || (a as { updatedAt?: unknown }).updatedAt)
              )
              .slice(0, 500);
            return { ...prev, transactions: merged };
          }
          if (colName === 'shifts') {
            const remote = aliveRows as unknown as AppState['shifts'];
            const merged = mergeById(
              prev.shifts,
              remote,
              (r) => toMillis(r.closedAt || r.openedAt || (r as { updatedAt?: unknown }).updatedAt),
              true
            ).sort((a, b) => toMillis(b.openedAt) - toMillis(a.openedAt));
            return { ...prev, shifts: merged };
          }
          if (colName === 'categories') {
            const remote = aliveRows as unknown as AppState['categories'];
            return {
              ...prev,
              categories: mergeById(prev.categories, remote, () => 0),
            };
          }
          if (colName === 'promos') {
            const remote = aliveRows as unknown as AppState['promos'];
            return {
              ...prev,
              promos: mergeById(prev.promos, remote, (r) => toMillis(r.createdAt), true),
            };
          }
          if (colName === 'supplierPurchases') {
            const remote = aliveRows as unknown as AppState['supplierPurchases'];
            const merged = mergeById(
              prev.supplierPurchases,
              remote,
              (r) => toMillis(r.createdAt),
              true
            ).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            return { ...prev, supplierPurchases: merged };
          }
          if (colName === 'financeEntries') {
            const remote = aliveRows as unknown as AppState['financeEntries'];
            const merged = mergeById(
              prev.financeEntries,
              remote,
              (r) => toMillis(r.createdAt),
              true
            ).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            return { ...prev, financeEntries: merged };
          }
          if (colName === 'consignments') {
            const remote = aliveRows as unknown as ConsignmentRecord[];
            const merged = mergeById(
              prev.consignments,
              remote,
              (r) => toMillis(r.updatedAt || r.createdAt),
              true
            ).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            return { ...prev, consignments: merged };
          }
          if (colName === 'settings') {
            const docRow = rows.find((r) => r.id === 'outlet') || rows[0];
            if (!docRow) return prev;
            const { id: _id, brandSlug: _b, role: _r, updatedAt: _u, ...rest } =
              docRow as Record<string, unknown>;
            return {
              ...prev,
              settings: {
                ...prev.settings,
                ...(rest as Partial<OutletSettings>),
                tenantId: brandSlug,
              },
            };
          }
          return prev;
        });
      },
      (colName, err) => {
        console.error(`[Firestore ${colName} listener error]`, err);
      }
    );
  }, [hydrated, brandSlug]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const tryAutoFlush = async () => {
      if (cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      try {
        const res = await flushOfflineQueue();
        await refreshQueueCount();
        if (res.syncedCount > 0) {
          toast(`Sync otomatis: ${res.syncedCount} perubahan terkirim.`);
        }
      } catch {
        // Abaikan error sementara saat offline
      }
    };
    const onOnline = () => {
      void tryAutoFlush();
    };
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => {
      void tryAutoFlush();
    }, 20_000);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [hydrated, refreshQueueCount, toast]);

  useEffect(() => {
    if (mode !== 'owner') {
      setAutoLockSecondsLeft(null);
      return;
    }
    const mins = state.settings.ownerAutoLockMinutes;
    if (!mins || mins <= 0) {
      setAutoLockSecondsLeft(null);
      return;
    }
    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', bump);
    window.addEventListener('keydown', bump);
    const interval = window.setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remain = mins * 60 - elapsedSec;
      if (remain <= 0) {
        setMode('cashier');
        setActiveRoute((prev) => (OWNER_ROUTES.has(prev) ? 'pos' : prev));
        setPriceEditorItemId(null);
        setState((prev) => ({
          ...prev,
          auditLogs: appendAudit(
            prev,
            'session_auto_lock',
            'Sistem',
            `Sesi Owner terkunci otomatis setelah ${mins} menit tidak aktif.`
          ),
        }));
        toast('Sesi Owner terkunci otomatis.');
        setAutoLockSecondsLeft(null);
      } else {
        setAutoLockSecondsLeft(remain);
      }
    }, 1000);
    return () => {
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('keydown', bump);
      window.clearInterval(interval);
    };
  }, [mode, state.settings.ownerAutoLockMinutes, toast]);

  const recomputeCart = useCallback(
    (sourceCart: CartItem[], ch: SalesChannel, items: MenuItem[], promos: AppState['promos']) => {
      return sourceCart.map((c) => {
        const master = items.find((i) => i.id === c.itemId);
        if (!master) return c;
        const eff = resolveEffectivePrice(master, ch, promos);
        return {
          ...c,
          name: master.name,
          category: master.category,
          station: master.station,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
        };
      });
    },
    []
  );

  const handleChannelChange = useCallback(
    (next: SalesChannel) => {
      setChannel(next);
      setCart((prev) => recomputeCart(prev, next, state.items, state.promos));
    },
    [recomputeCart, state.items, state.promos]
  );

  const activeShift = useMemo(
    () => state.shifts.find((s) => s.status === 'open') || null,
    [state.shifts]
  );

  const criticalStockCount = useMemo(
    () =>
      state.ingredients.filter((i) => classifyStock(i.stock, i.min_stock) === 'critical').length,
    [state.ingredients]
  );

  const shiftReviewCount = useMemo(
    () => state.shifts.filter((s) => s.status === 'closed' && s.needsReview).length,
    [state.shifts]
  );

  const requestOwnerUnlock = useCallback(
    (targetRoute: SidebarRoute = 'pos') => {
      setPinRequest({
        title: 'Masuk Mode Owner',
        description: 'Masukkan PIN Owner untuk membuka manajemen, laporan, dan pengaturan.',
        onAuthorized: () => {
          setMode('owner');
          setActiveRoute(targetRoute);
          lastActivityRef.current = Date.now();
          setState((prev) => ({
            ...prev,
            auditLogs: appendAudit(
              prev,
              'owner_login',
              'Owner',
              `Membuka sesi Owner ke ${ROUTE_TITLES[targetRoute]}.`
            ),
          }));
          toast('Mode Owner aktif.');
        },
      });
    },
    [toast]
  );

  const handleStaffAuthenticated = useCallback(
    (staff: StaffMember) => {
      setSessionStaffId(staff.id);
      setActiveStaffId(staff.id);
      setMode('cashier');
      const fallbackRoute = staff.allowedRoutes[0] || 'pos';
      setActiveRoute(fallbackRoute);
      if (fallbackRoute === 'pos') setCashierTab('pos');
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(
          prev,
          'staff_login',
          staff.name,
          `Login staf "${staff.name}" (${staff.role}) dengan kode khusus.`
        ),
      }));
      toast(`Selamat bertugas, ${staff.name}.`);
    },
    [toast]
  );

  const handleStaffLogout = useCallback(() => {
    const leavingName = sessionStaff?.name || 'Staf';
    setSessionStaffId(null);
    setMode('cashier');
    setActiveRoute('pos');
    setPriceEditorItemId(null);
    setState((prev) => ({
      ...prev,
      auditLogs: appendAudit(prev, 'staff_logout', leavingName, `Logout staf "${leavingName}".`),
    }));
    toast('Sesi staf ditutup.');
  }, [sessionStaff, toast]);

  const handleNavigate = useCallback(
    (route: SidebarRoute) => {
      if (isPreviewLocked) return;
      if (mode !== 'owner') {
        const isStaffAllowed = sessionStaff
          ? sessionStaff.allowedRoutes.includes(route)
          : activeStaff
            ? activeStaff.allowedRoutes.includes(route)
            : !OWNER_ROUTES.has(route);
        if (!isStaffAllowed) {
          toast('Akses dibatasi oleh Owner.');
          return;
        }
      }
      setActiveRoute(route);
      if (route === 'pos') setCashierTab('pos');
    },
    [isPreviewLocked, mode, sessionStaff, activeStaff, toast]
  );

  const handleLockOrUnlockOwner = () => {
    if (mode === 'owner') {
      setMode('cashier');
      if (sessionStaff) {
        if (!sessionStaff.allowedRoutes.includes(activeRoute)) {
          setActiveRoute(sessionStaff.allowedRoutes[0] || 'pos');
        }
      } else if (OWNER_ROUTES.has(activeRoute)) {
        setActiveRoute('pos');
      }
      setPriceEditorItemId(null);
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(prev, 'owner_lock', 'Owner', 'Mengunci sesi Owner secara manual.'),
      }));
      toast('Mode Owner dikunci.');
    } else {
      requestOwnerUnlock('pos');
    }
  };

  const handleAddToCart = (item: MenuItem, modifiers: ItemModifiers = {}, qty = 1) => {
    const eff = resolveEffectivePrice(item, channel, state.promos);
    const key = makeCartKey(item.id, modifiers);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.cartKey === key);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + qty } : c));
      }
      return [
        ...prev,
        {
          cartKey: key,
          itemId: item.id,
          name: item.name,
          category: item.category,
          station: item.station,
          stock_type: item.stock_type,
          qty,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
          modifiers,
        },
      ];
    });
  };

  const handleUpdateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.cartKey === cartKey ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const handleReplaceCartItem = (
    oldKey: string,
    item: MenuItem,
    modifiers: ItemModifiers,
    qty: number
  ) => {
    const eff = resolveEffectivePrice(item, channel, state.promos);
    const newKey = makeCartKey(item.id, modifiers);
    setCart((prev) => {
      const withoutOld = prev.filter((c) => c.cartKey !== oldKey);
      const dupIdx = withoutOld.findIndex((c) => c.cartKey === newKey);
      if (dupIdx >= 0) {
        return withoutOld.map((c, i) => (i === dupIdx ? { ...c, qty: c.qty + qty } : c));
      }
      return [
        ...withoutOld,
        {
          cartKey: newKey,
          itemId: item.id,
          name: item.name,
          category: item.category,
          station: item.station,
          stock_type: item.stock_type,
          qty,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
          modifiers,
        },
      ];
    });
  };

  const handleHoldBill = (label: string, note: string) => {
    if (cart.length === 0) return;
    const bill: HeldBill = {
      id: `hold_${Date.now()}`,
      label,
      channel,
      items: cart,
      discount,
      note,
      createdAt: new Date().toISOString(),
      createdBy: activeShift?.cashierName || state.settings.cashierName,
    };
    setState((prev) => ({ ...prev, heldBills: [bill, ...prev.heldBills] }));
    setCart([]);
    setDiscount(0);
    setTableLabel('');
    toast(`Bill "${label}" ditahan.`);
  };

  const handleRecallBill = (bill: HeldBill) => {
    setChannel(bill.channel);
    setCart(recomputeCart(bill.items, bill.channel, state.items, state.promos));
    setDiscount(bill.discount);
    setTableLabel(bill.label);
    setState((prev) => ({
      ...prev,
      heldBills: prev.heldBills.filter((b) => b.id !== bill.id),
    }));
    toast(`Melanjutkan order "${bill.label}".`);
  };

  const handleCheckout = (payload: {
    tableOrQueue: string;
    discount: number;
    paymentMethod: 'cash' | 'qris' | 'transfer';
    amountPaid: number;
    staffId?: string;
    staffName?: string;
    visitorCount: number;
  }) => {
    if (!activeShift || cart.length === 0) return;
    const current = stateRef.current;
    const nowIso = new Date().toISOString();
    const orderNo = buildOrderNumber(current.orderSequence);
    const nextIngredients = current.ingredients.map((i) => ({ ...i }));
    const nextItems = current.items.map((i) => ({ ...i }));
    const newStockLogs: StockLogEntry[] = [];

    const pushLog = (
      targetType: StockLogEntry['targetType'],
      targetId: string,
      targetName: string,
      unit: string,
      qtyChange: number,
      balanceAfter: number,
      note: string
    ) => {
      newStockLogs.push({
        id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        targetType,
        targetId,
        targetName,
        unit,
        direction: qtyChange >= 0 ? 'in' : 'out',
        reason: 'sale',
        qtyChange,
        balanceAfter,
        note,
        actor: activeShift.cashierName,
        createdAt: nowIso,
      });
    };

    const deductChild = (
      itemId: string,
      qty: number,
      labelNote: string
    ): BundleDeductionSnapshot | null => {
      const m = nextItems.find((x) => x.id === itemId);
      if (!m || m.stock_type === 'bundle') return null;
      if (m.stock_type === 'finished') {
        m.stock = Math.max(0, m.stock - qty);
        m.updatedAt = nowIso;
        pushLog('finished', m.id, m.name, m.unit, -qty, m.stock, labelNote);
        return { itemId: m.id, name: m.name, stock_type: 'finished', qty };
      }
      const batchUsed = Math.min(m.batch_stock || 0, qty);
      const rawUsed = qty - batchUsed;
      if (batchUsed > 0) {
        m.batch_stock = Math.max(0, m.batch_stock - batchUsed);
        m.updatedAt = nowIso;
        pushLog('recipe', m.id, `${m.name} (Batch)`, m.unit, -batchUsed, m.batch_stock, labelNote);
      }
      if (rawUsed > 0) {
        m.recipe.forEach((comp) => {
          const ing = nextIngredients.find((ig) => ig.id === comp.ingredientId);
          if (!ing) return;
          const totalDed = comp.qty * rawUsed;
          ing.stock = Math.max(0, ing.stock - totalDed);
          ing.updatedAt = nowIso;
          pushLog(
            'ingredient',
            ing.id,
            ing.name,
            ing.unit,
            -totalDed,
            ing.stock,
            `${labelNote} · ${m.name}`
          );
        });
      }
      return {
        itemId: m.id,
        name: m.name,
        stock_type: 'recipe',
        qty,
        batch_deducted: batchUsed,
        raw_deducted: rawUsed,
        recipe_snapshot: m.recipe.map((r) => ({ ...r })),
      };
    };

    const txItems: TransactionItem[] = cart.map((c) => {
      const master = nextItems.find((i) => i.id === c.itemId);
      const hppSnapshot = master
        ? calculateItemHpp(master, current.items, current.ingredients)
        : 0;
      if (!master) {
        return {
          itemId: c.itemId,
          name: c.name,
          category: c.category,
          station: c.station,
          stock_type: c.stock_type,
          qty: c.qty,
          original_price_snapshot: c.original_price,
          promo_discount_pct: c.promo_discount_pct,
          promo_label: c.promo_label,
          sell_price_snapshot: c.sell_price,
          hpp_snapshot: hppSnapshot,
          modifiers: c.modifiers,
        };
      }
      if (master.stock_type === 'bundle') {
        const bundleDeductions: BundleDeductionSnapshot[] = [];
        (master.bundle_items || []).forEach((comp) => {
          const snap = deductChild(
            comp.itemId,
            comp.qty * c.qty,
            `Order ${orderNo} (Bundling ${master.name})`
          );
          if (snap) bundleDeductions.push(snap);
        });
        return {
          itemId: master.id,
          name: master.name,
          category: master.category,
          station: master.station,
          stock_type: 'bundle',
          qty: c.qty,
          original_price_snapshot: c.original_price,
          promo_discount_pct: c.promo_discount_pct,
          promo_label: c.promo_label,
          sell_price_snapshot: c.sell_price,
          hpp_snapshot: hppSnapshot,
          modifiers: c.modifiers,
          bundle_deductions: bundleDeductions,
        };
      }
      const snap = deductChild(master.id, c.qty, `Order ${orderNo}`);
      return {
        itemId: master.id,
        name: master.name,
        category: master.category,
        station: master.station,
        stock_type: master.stock_type,
        qty: c.qty,
        original_price_snapshot: c.original_price,
        promo_discount_pct: c.promo_discount_pct,
        promo_label: c.promo_label,
        sell_price_snapshot: c.sell_price,
        hpp_snapshot: hppSnapshot,
        modifiers: c.modifiers,
        batch_deducted: snap?.batch_deducted,
        raw_deducted: snap?.raw_deducted,
        recipe_snapshot: snap?.recipe_snapshot,
      };
    });

    const taxSummary = calculateCartTax(cart, payload.discount, current.items, current.settings);
    const enrichedTxItems: TransactionItem[] = txItems.map((ti, idx) => {
      const lineTax = taxSummary.byIndex[idx];
      return {
        ...ti,
        tax_mode_snapshot: lineTax?.taxMode,
        tax_rate_snapshot: lineTax?.taxRatePct,
        tax_amount_snapshot: lineTax?.taxAmount,
        dpp_amount_snapshot: lineTax?.dppAmount,
      };
    });
    const subtotal = taxSummary.subtotal;
    const afterDiscount = taxSummary.afterDiscount;
    const taxEnabled = current.settings.taxEnabled;
    const taxRatePct = taxEnabled ? Math.max(0, current.settings.taxRatePct) : 0;
    const taxAmount = taxSummary.taxAmount;
    const dppAmount = taxSummary.dppAmount;
    const total = taxSummary.total;
    const assignedStaff =
      current.staff.find((s) => s.id === payload.staffId) || activeStaff || null;
    const commissionRatePct = assignedStaff?.commissionPct || 0;
    const commissionAmount = Math.round((afterDiscount * commissionRatePct) / 100);
    const visitorCount = Math.max(1, Math.round(payload.visitorCount || 1));

    const tx: Transaction = {
      id: `tx_${Date.now()}`,
      orderNo,
      shiftId: activeShift.id,
      channel,
      tableOrQueue: payload.tableOrQueue,
      cashierName: activeShift.cashierName,
      staffId: assignedStaff?.id,
      staffName: payload.staffName || assignedStaff?.name || activeShift.cashierName,
      commissionRatePct,
      commissionAmount,
      visitorCount,
      items: enrichedTxItems,
      subtotal,
      discount: taxSummary.discount,
      dppAmount,
      taxName: taxAmount > 0 ? current.settings.taxName : undefined,
      taxRatePct: taxAmount > 0 ? taxRatePct : undefined,
      taxInclusive: taxAmount > 0 ? taxSummary.hasInclusive && !taxSummary.hasExclusive : undefined,
      taxAmount: taxAmount > 0 ? taxAmount : undefined,
      total,
      paymentMethod: payload.paymentMethod,
      amountPaid: payload.amountPaid,
      change: payload.paymentMethod === 'cash' ? Math.max(0, payload.amountPaid - total) : 0,
      status: 'completed',
      createdAt: nowIso,
      synced: false,
    };

    setState((prev) => ({
      ...prev,
      ingredients: nextIngredients,
      items: nextItems,
      transactions: [tx, ...prev.transactions],
      stockLogs: [...newStockLogs, ...prev.stockLogs].slice(0, 500),
      orderSequence: prev.orderSequence + 1,
    }));

    syncMutation('transactions', 'create', tx.id, tx);
    for (const item of nextItems) {
      if (item.updatedAt === nowIso && (item.stock_type === 'finished' || item.stock_type === 'recipe')) {
        syncMutation('items', 'update', item.id, item);
      }
    }
    for (const ing of nextIngredients) {
      if (ing.updatedAt === nowIso) {
        syncMutation('ingredients', 'update', ing.id, ing);
      }
    }

    setCart([]);
    setDiscount(0);
    setTableLabel('');
    setPrintStation('customer');
    setPrintTx(tx);
    toast(`Transaksi ${orderNo} selesai.`);
  };

  const handleRequestVoid = (tx: Transaction, reason: string) => {
    setPinRequest({
      title: `Otorisasi Void ${tx.orderNo}`,
      description: `Transaksi ${formatRupiah(tx.total)} akan dibatalkan & stok dikembalikan otomatis.`,
      onAuthorized: () => {
        const nowIso = new Date().toISOString();
        const prev = stateRef.current;
        const nextItems = prev.items.map((i) => ({ ...i }));
        const nextIngredients = prev.ingredients.map((i) => ({ ...i }));
        const logs: StockLogEntry[] = [];

        const restoreChild = (
          itemId: string,
          stockType: 'finished' | 'recipe',
          qty: number,
          batchDeducted?: number,
          rawDeducted?: number,
          recipeSnap?: TransactionItem['recipe_snapshot']
        ) => {
          const m = nextItems.find((x) => x.id === itemId);
          if (!m) return;
          if (stockType === 'finished') {
            m.stock += qty;
            m.updatedAt = nowIso;
            logs.push({
              id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              targetType: 'finished',
              targetId: m.id,
              targetName: m.name,
              unit: m.unit,
              direction: 'in',
              reason: 'void',
              qtyChange: qty,
              balanceAfter: m.stock,
              note: `Void ${tx.orderNo}: ${reason}`,
              actor: 'Owner',
              createdAt: nowIso,
            });
          } else {
            if (batchDeducted && batchDeducted > 0) {
              m.batch_stock += batchDeducted;
              m.updatedAt = nowIso;
              logs.push({
                id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                targetType: 'recipe',
                targetId: m.id,
                targetName: `${m.name} (Batch)`,
                unit: m.unit,
                direction: 'in',
                reason: 'void',
                qtyChange: batchDeducted,
                balanceAfter: m.batch_stock,
                note: `Void ${tx.orderNo}`,
                actor: 'Owner',
                createdAt: nowIso,
              });
            }
            const rList = recipeSnap || m.recipe;
            if (rawDeducted && rawDeducted > 0 && rList) {
              rList.forEach((comp) => {
                const ing = nextIngredients.find((ig) => ig.id === comp.ingredientId);
                if (!ing) return;
                const addBack = comp.qty * rawDeducted;
                ing.stock += addBack;
                ing.updatedAt = nowIso;
                logs.push({
                  id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  targetType: 'ingredient',
                  targetId: ing.id,
                  targetName: ing.name,
                  unit: ing.unit,
                  direction: 'in',
                  reason: 'void',
                  qtyChange: addBack,
                  balanceAfter: ing.stock,
                  note: `Void ${tx.orderNo}`,
                  actor: 'Owner',
                  createdAt: nowIso,
                });
              });
            }
          }
        };

        tx.items.forEach((ti) => {
          if (ti.stock_type === 'bundle' && ti.bundle_deductions?.length) {
            ti.bundle_deductions.forEach((bd) => {
              restoreChild(
                bd.itemId,
                bd.stock_type,
                bd.qty,
                bd.batch_deducted,
                bd.raw_deducted,
                bd.recipe_snapshot
              );
            });
          } else if (ti.stock_type === 'finished' || ti.stock_type === 'recipe') {
            restoreChild(
              ti.itemId,
              ti.stock_type,
              ti.qty,
              ti.batch_deducted,
              ti.raw_deducted,
              ti.recipe_snapshot
            );
          }
        });

        const voidedTx: Transaction = {
          ...tx,
          status: 'voided',
          voidReason: reason,
          voidedAt: nowIso,
        };

        setState((curr) => ({
          ...curr,
          items: nextItems,
          ingredients: nextIngredients,
          stockLogs: [...logs, ...curr.stockLogs].slice(0, 500),
          transactions: curr.transactions.map((t) => (t.id === tx.id ? voidedTx : t)),
          auditLogs: appendAudit(
            curr,
            'void_transaction',
            'Owner',
            `Void ${tx.orderNo} (${formatRupiah(tx.total)}). Alasan: ${reason}`
          ),
        }));

        syncMutation('transactions', 'update', tx.id, voidedTx, 'owner');
        nextItems.forEach((it) => {
          if (it.updatedAt === nowIso) syncMutation('items', 'update', it.id, it, 'owner');
        });
        nextIngredients.forEach((ig) => {
          if (ig.updatedAt === nowIso) syncMutation('ingredients', 'update', ig.id, ig, 'owner');
        });

        toast(`Transaksi ${tx.orderNo} di-void.`);
      },
    });
  };

  const handleUpdateMenuPricing = (
    itemId: string,
    offlinePrice: number,
    channelPricing: ChannelPricingMap,
    taxMode: TaxMode
  ): { ok: boolean; error?: string } => {
    const current = stateRef.current;
    const target = current.items.find((i) => i.id === itemId);
    if (!target) {
      return { ok: false, error: 'Item tidak ditemukan di database lokal.' };
    }
    const nowIso = new Date().toISOString();
    const updatedDoc: MenuItem = {
      ...target,
      sell_price: offlinePrice,
      channel_pricing: channelPricing,
      taxMode,
      updatedAt: nowIso,
    };
    const updatedItems = current.items.map((i) => (i.id === itemId ? updatedDoc : i));

    setState((prev) => ({
      ...prev,
      items: updatedItems,
      auditLogs: appendAudit(
        prev,
        'update_channel_price',
        'Owner',
        `Update harga 4 channel "${target.name}" · Offline ${formatRupiah(offlinePrice)} · Pajak: ${taxMode}.`
      ),
    }));
    setCart((prev) => recomputeCart(prev, channel, updatedItems, current.promos));
    syncMutation('items', 'update', itemId, updatedDoc, 'owner');
    syncMutation(
      'pricing_changes',
      'update',
      itemId,
      { offlinePrice, channelPricing, taxMode, updatedAt: nowIso },
      'owner'
    );
    toast(`Harga "${target.name}" diperbarui di semua channel.`);
    return { ok: true };
  };

  const handleOpenShift = (cashierName: string, openingCash: number) => {
    const newShift = {
      id: `shift_${Date.now()}`,
      cashierName,
      openedAt: new Date().toISOString(),
      openingCash,
      status: 'open' as const,
    };
    setState((prev) => ({
      ...prev,
      shifts: [newShift, ...prev.shifts],
      settings: { ...prev.settings, cashierName },
      auditLogs: appendAudit(
        prev,
        'shift_open',
        cashierName,
        `Buka shift dengan modal ${formatRupiah(openingCash)}.`
      ),
    }));
    syncMutation('shifts', 'create', newShift.id, newShift);
    toast(`Shift ${cashierName} dibuka.`);
  };

  const finalizeCloseShift = (
    actualCash: number,
    expectedCash: number,
    note: string,
    diffReason?: string
  ) => {
    if (!activeShift) return;
    const diff = actualCash - expectedCash;
    const hasDiff = diff !== 0;
    const nowIso = new Date().toISOString();
    const closedShift = {
      ...activeShift,
      closedAt: nowIso,
      expectedCash,
      actualCash,
      cashDiff: diff,
      diffReason: hasDiff ? diffReason?.trim() : undefined,
      diffApprovedByOwner: false,
      needsReview: hasDiff,
      reviewStatus: hasDiff ? ('SELISIH / PERLU REVIEW' as const) : ('OK' as const),
      note,
      status: 'closed' as const,
    };
    setState((prev) => ({
      ...prev,
      shifts: prev.shifts.map((s) => (s.id === activeShift.id ? closedShift : s)),
      auditLogs: appendAudit(
        prev,
        hasDiff ? 'shift_close_with_diff' : 'shift_close',
        mode === 'owner' ? 'Owner' : activeShift.cashierName,
        `Tutup shift ${activeShift.cashierName}. Ekspektasi ${formatRupiah(
          expectedCash
        )}, Fisik ${formatRupiah(actualCash)}, Selisih ${formatRupiah(diff)}${
          hasDiff ? `. Status: SELISIH / PERLU REVIEW. Alasan: ${diffReason?.trim() || '-'}` : '.'
        }`
      ),
    }));
    syncMutation('shifts', 'update', closedShift.id, closedShift);
    toast(
      hasDiff
        ? 'Shift ditutup (SELISIH / PERLU REVIEW). Notifikasi dikirim ke Owner.'
        : 'Shift berhasil ditutup.'
    );
  };

  const handleRequestCloseShift = (actualCash: number, note: string, diffReason?: string) => {
    if (!activeShift) return;
    const current = stateRef.current;
    const cashSales = current.transactions
      .filter(
        (t) =>
          t.shiftId === activeShift.id &&
          t.paymentMethod === 'cash' &&
          t.status === 'completed'
      )
      .reduce((s, t) => s + t.total, 0);
    const cashIn = current.cashMovements
      .filter((m) => m.shiftId === activeShift.id && m.type === 'in')
      .reduce((s, m) => s + m.amount, 0);
    const cashOut = current.cashMovements
      .filter((m) => m.shiftId === activeShift.id && m.type === 'out')
      .reduce((s, m) => s + m.amount, 0);
    const expectedCash = activeShift.openingCash + cashSales + cashIn - cashOut;
    const diff = actualCash - expectedCash;
    if (diff !== 0 && !diffReason?.trim()) {
      toast('Alasan selisih kas wajib diisi.');
      return;
    }
    finalizeCloseShift(actualCash, expectedCash, note, diffReason);
  };

  const handleMarkShiftReviewed = (shiftId: string) => {
    if (mode !== 'owner') return;
    const nowIso = new Date().toISOString();
    const existing = stateRef.current.shifts.find((s) => s.id === shiftId);
    const updatedShift = existing
      ? {
          ...existing,
          needsReview: false,
          diffApprovedByOwner: true,
          reviewStatus: 'SUDAH DIREVIEW' as const,
          reviewedAt: nowIso,
          reviewedBy: 'Owner',
        }
      : null;
    setState((prev) => ({
      ...prev,
      shifts: prev.shifts.map((s) => (s.id === shiftId && updatedShift ? updatedShift : s)),
      auditLogs: appendAudit(
        prev,
        'shift_diff_reviewed',
        'Owner',
        `Owner telah mereview selisih kas shift ${shiftId}.`
      ),
    }));
    if (updatedShift) {
      syncMutation('shifts', 'update', shiftId, updatedShift, 'owner');
    }
  };

  const handleRecordShiftReimbursement = (payload: {
    shiftId: string;
    amount: number;
    method: ReimbursementMethod;
    note?: string;
    markReviewed?: boolean;
  }) => {
    if (mode !== 'owner') {
      toast('Hanya Mode Owner yang dapat mencatat penggantian kasir.');
      return;
    }
    const cleanAmount = Math.round(Number(payload.amount) || 0);
    if (cleanAmount <= 0) {
      toast('Nominal penggantian harus lebih dari Rp0.');
      return;
    }
    const methodNames: Record<ReimbursementMethod, string> = {
      tunai: 'Tunai',
      transfer: 'Transfer',
      potong_gaji: 'Potong Gaji',
      lainnya: 'Lainnya',
    };
    const nowIso = new Date().toISOString();
    const entry: ShiftReimbursement = {
      id: `reimb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      amount: cleanAmount,
      method: payload.method,
      note: payload.note?.trim() || undefined,
      recordedAt: nowIso,
      recordedBy: 'Owner',
    };

    const current = stateRef.current;
    const target = current.shifts.find((s) => s.id === payload.shiftId);
    if (!target) {
      toast('Data shift tidak ditemukan.');
      return;
    }

    const existingTotal = (target.reimbursements || []).reduce((sum, r) => sum + r.amount, 0);
    const absDiff = Math.abs(target.cashDiff || 0);
    const newRemaining = Math.max(0, absDiff - (existingTotal + cleanAmount));
    const shouldMarkReviewed = Boolean(payload.markReviewed && target.needsReview);
    const updatedShift = {
      ...target,
      reimbursements: [...(target.reimbursements || []), entry],
      ...(shouldMarkReviewed
        ? {
            needsReview: false,
            diffApprovedByOwner: true,
            reviewStatus: 'SUDAH DIREVIEW' as const,
            reviewedAt: nowIso,
            reviewedBy: 'Owner',
          }
        : {}),
    };

    setState((prev) => ({
      ...prev,
      shifts: prev.shifts.map((s) => (s.id === payload.shiftId ? updatedShift : s)),
      auditLogs: appendAudit(
        prev,
        'shift_reimbursement_recorded',
        'Owner',
        `Penggantian kasir "${target.cashierName || payload.shiftId}" sebesar ${formatRupiah(cleanAmount)} (${methodNames[payload.method]}). Sisa selisih: ${formatRupiah(newRemaining)}.`
      ),
    }));
    syncMutation('shifts', 'update', updatedShift.id, updatedShift, 'owner');
    toast('Penggantian kasir berhasil dicatat.');
  };

  const handleAddFinanceEntry = (payload: {
    type: 'income' | 'expense';
    amount: number;
    category: string;
    note: string;
    receiptImage?: string;
    staffName?: string;
    includeInCashDrawer: boolean;
  }) => {
    const nowIso = new Date().toISOString();
    const actor =
      payload.staffName?.trim() ||
      (mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName);
    const cmId = payload.includeInCashDrawer && activeShift ? `cm_${Date.now()}` : undefined;
    const newEntry = {
      id: `fin_${Date.now()}`,
      type: payload.type,
      amount: payload.amount,
      category: payload.category,
      note: payload.note,
      receiptImage: payload.receiptImage,
      staffName: payload.staffName?.trim() || undefined,
      includeInCashDrawer: Boolean(cmId),
      linkedCashMovementId: cmId,
      actor,
      createdAt: nowIso,
    };
    const newCm =
      cmId && activeShift
        ? {
            id: cmId,
            shiftId: activeShift.id,
            type: payload.type === 'income' ? ('in' as const) : ('out' as const),
            amount: payload.amount,
            category: payload.category,
            note: payload.note,
            actor,
            createdAt: nowIso,
          }
        : null;
    setState((prev) => ({
      ...prev,
      financeEntries: [newEntry, ...prev.financeEntries],
      cashMovements: newCm ? [newCm, ...prev.cashMovements] : prev.cashMovements,
      auditLogs: appendAudit(
        prev,
        'finance_entry',
        actor,
        `${payload.type === 'income' ? 'Pemasukan' : 'Pengeluaran'} ${formatRupiah(
          payload.amount
        )} (${payload.category})${cmId ? ' [Cash Drawer]' : ''}.`
      ),
    }));
    syncMutation('financeEntries', 'create', newEntry.id, newEntry);
  };

  const handleAddPurchase = (payload: {
    supplierName: string;
    targetType: 'ingredient' | 'finished';
    targetId: string;
    qty: number;
    inputUnit?: string;
    conversionFactor?: number;
    unitPrice: number;
    costMethod?: CostMethod;
    receiptImage?: string;
    staffName?: string;
    note: string;
    recordFinance: boolean;
    includeInCashDrawer: boolean;
  }) => {
    const actor =
      payload.staffName?.trim() ||
      (mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName);
    const nextState = applyStockPurchase(stateRef.current, {
      source: 'supplier',
      targetType: payload.targetType,
      targetId: payload.targetId,
      inputQty: payload.qty,
      inputUnit: payload.inputUnit,
      conversionFactor: payload.conversionFactor,
      inputUnitPrice: payload.unitPrice,
      costMethod: payload.costMethod,
      supplierName: payload.supplierName,
      receiptImage: payload.receiptImage,
      staffName: payload.staffName,
      note: payload.note,
      recordFinance: payload.recordFinance,
      includeInCashDrawer: payload.includeInCashDrawer,
      activeShiftId: activeShift?.id || null,
      actor,
    });
    setState(nextState);

    const latestPurchase = nextState.supplierPurchases[0];
    if (latestPurchase) {
      syncMutation('supplierPurchases', 'create', latestPurchase.id, latestPurchase);
    }
    if (payload.recordFinance && nextState.financeEntries[0]) {
      const latestFinance = nextState.financeEntries[0];
      syncMutation('financeEntries', 'create', latestFinance.id, latestFinance);
    }
    if (payload.targetType === 'ingredient') {
      const updatedIng = nextState.ingredients.find((i) => i.id === payload.targetId);
      if (updatedIng) syncMutation('ingredients', 'update', updatedIng.id, updatedIng);
    } else {
      const updatedItem = nextState.items.find((i) => i.id === payload.targetId);
      if (updatedItem) syncMutation('items', 'update', updatedItem.id, updatedItem);
    }
  };

  const mgmtHandlers = {
    onOpenPriceEditor: (itemId: string) => setPriceEditorItemId(itemId),

    onAddIngredient: (p: {
      name: string;
      unit: string;
      stock: number;
      min_stock: number;
      avg_cost_per_unit: number;
    }) => {
      const nowIso = new Date().toISOString();
      const usedSkus = new Set(stateRef.current.ingredients.map((i) => i.sku.toUpperCase()));
      const newIng = {
        id: makeUniqueId('ing'),
        sku: normalizeSku('', 'BHN', usedSkus, stateRef.current.ingredients.length + 1),
        ...p,
        updatedAt: nowIso,
      };
      setState((prev) => ({
        ...prev,
        ingredients: [...prev.ingredients, newIng],
        auditLogs: appendAudit(prev, 'create_item', 'Owner', `Tambah bahan baku "${p.name}".`),
      }));
      syncMutation('ingredients', 'create', newIng.id, newIng, 'owner');
    },

    onImportCsvRows: (
      kind: 'items' | 'ingredients',
      rows: Record<string, string>[]
    ) => {
      const nowIso = new Date().toISOString();
      const current = stateRef.current;

      if (kind === 'ingredients') {
        const usedSkus = new Set(current.ingredients.map((i) => i.sku.toUpperCase()));
        const created = rows
          .map((r, idx) => {
            const name = (r.name || r.nama || '').trim();
            if (!name) return null;
            return {
              id: makeUniqueId('ing', idx),
              sku: normalizeSku(
                r.sku || '',
                'BHN',
                usedSkus,
                current.ingredients.length + idx + 1
              ),
              name,
              unit: (r.unit || r.satuan || 'g').trim(),
              stock: Math.max(0, Number(r.stock || r.stok || 0) || 0),
              min_stock: Math.max(0, Number(r.min_stock || r.min || 0) || 0),
              avg_cost_per_unit: Math.max(0, Number(r.avg_cost_per_unit || r.hpp || 0) || 0),
              updatedAt: nowIso,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (!created.length) {
          return { imported: 0, updated: 0, skipped: rows.length, message: 'Tidak ada baris valid.' };
        }
        setState((prev) => ({
          ...prev,
          ingredients: [...prev.ingredients, ...created],
          auditLogs: appendAudit(
            prev,
            'create_item',
            'Owner',
            `Impor CSV ${created.length} bahan baku.`
          ),
        }));
        created.forEach((ing) => syncMutation('ingredients', 'create', ing.id, ing, 'owner'));
        return { imported: created.length, updated: 0, skipped: rows.length - created.length };
      }

      const usedSkus = new Set(current.items.map((i) => i.sku.toUpperCase()));
      const createdItems: MenuItem[] = rows
        .map((r, idx) => {
          const name = (r.name || r.nama || '').trim();
          if (!name) return null;
          return {
            id: makeUniqueId('item', idx),
            sku: normalizeSku(r.sku || '', 'BRG', usedSkus, current.items.length + idx + 1),
            barcode: (r.barcode || '').trim(),
            name,
            category: (r.category || r.kategori || current.categories[0]?.slug || 'air').trim(),
            stock_type: 'finished' as const,
            station: (r.station === 'kitchen' ? 'kitchen' : 'bar') as 'kitchen' | 'bar',
            sell_price: Math.max(0, Number(r.sell_price || r.harga || 0) || 0),
            channel_pricing: defaultChannelPricing(20),
            stock: Math.max(0, Number(r.stock || r.stok || 0) || 0),
            min_stock: Math.max(0, Number(r.min_stock || r.min || 0) || 0),
            avg_cost_per_unit: Math.max(0, Number(r.avg_cost_per_unit || r.hpp || 0) || 0),
            recipe: [],
            batch_stock: 0,
            unit: (r.unit || r.satuan || 'pcs').trim(),
            updatedAt: nowIso,
          };
        })
        .filter((x): x is MenuItem => x !== null);

      if (!createdItems.length) {
        return { imported: 0, updated: 0, skipped: rows.length, message: 'Tidak ada baris valid.' };
      }
      setState((prev) => ({
        ...prev,
        items: [...createdItems, ...prev.items],
        auditLogs: appendAudit(
          prev,
          'create_item',
          'Owner',
          `Impor CSV ${createdItems.length} barang jadi.`
        ),
      }));
      createdItems.forEach((it) => syncMutation('items', 'create', it.id, it, 'owner'));
      return { imported: createdItems.length, updated: 0, skipped: rows.length - createdItems.length };
    },

    onAdjustIngredient: (payload: AdjustIngredientPayload) => {
      const nowIso = new Date().toISOString();
      const actor =
        mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName;
      const target = stateRef.current.ingredients.find((ing) => ing.id === payload.id);
      if (!target) return;

      const updatedIngredient = {
        ...target,
        name: payload.name,
        sku: payload.sku || target.sku,
        unit: payload.unit,
        stock: payload.nextStock,
        min_stock: payload.min_stock,
        avg_cost_per_unit: payload.avg_cost_per_unit,
        updatedAt: nowIso,
      };
      const moveLog: StockLogEntry = {
        id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        targetType: 'ingredient',
        targetId: payload.id,
        targetName: payload.name,
        unit: payload.unit,
        direction: payload.deltaQty >= 0 ? 'in' : 'out',
        reason: 'opname',
        qtyChange: payload.deltaQty,
        balanceAfter: payload.nextStock,
        note: `[${payload.mode.toUpperCase()}] ${payload.reason}`,
        actor,
        createdAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        ingredients: prev.ingredients.map((ing) =>
          ing.id === payload.id ? updatedIngredient : ing
        ),
        stockLogs: [moveLog, ...prev.stockLogs].slice(0, 500),
        auditLogs: appendAudit(
          prev,
          'update_item',
          actor,
          `Koreksi stok "${payload.name}" (${payload.deltaQty >= 0 ? `+${payload.deltaQty}` : payload.deltaQty} ${payload.unit} → ${payload.nextStock} ${payload.unit}). Alasan: ${payload.reason}`
        ),
      }));
      syncMutation('ingredients', 'update', updatedIngredient.id, updatedIngredient, 'owner');
    },

    onRestockIngredient: (
      id: string,
      addQty: number,
      unitCost: number,
      note?: string,
      costMethod?: CostMethod,
      inputUnit?: string,
      conversionFactor?: number
    ) => {
      const nextState = applyStockPurchase(stateRef.current, {
        source: 'restock',
        targetType: 'ingredient',
        targetId: id,
        inputQty: addQty,
        inputUnit,
        conversionFactor,
        inputUnitPrice: unitCost,
        costMethod,
        note,
        actor: 'Owner',
      });
      setState(nextState);
      const updatedIng = nextState.ingredients.find((i) => i.id === id);
      if (updatedIng) syncMutation('ingredients', 'update', id, updatedIng, 'owner');
      syncMutation(
        'stock_movements',
        'create',
        `restock_${Date.now()}_${id}`,
        {
          targetType: 'ingredient',
          targetId: id,
          addQty,
          unitCost,
          note,
          costMethod,
          inputUnit,
          conversionFactor,
          createdAt: new Date().toISOString(),
        },
        'owner'
      );
    },

    onUpdateIngredientMinStock: (id: string, minStock: number) => {
      const nowIso = new Date().toISOString();
      const target = stateRef.current.ingredients.find((i) => i.id === id);
      if (!target) return;
      const updated = { ...target, min_stock: minStock, updatedAt: nowIso };
      setState((prev) => ({
        ...prev,
        ingredients: prev.ingredients.map((i) => (i.id === id ? updated : i)),
        auditLogs: appendAudit(prev, 'update_min_stock', 'Owner', `Ubah min_stock bahan (${minStock}).`),
      }));
      syncMutation('ingredients', 'update', id, updated, 'owner');
    },

    onDeleteIngredient: (id: string) => {
      const target = stateRef.current.ingredients.find((i) => i.id === id);
      setState((prev) => ({
        ...prev,
        ingredients: prev.ingredients.filter((i) => i.id !== id),
        auditLogs: appendAudit(
          prev,
          'delete_ingredient',
          'Owner',
          `Hapus bahan baku "${target?.name || id}".`
        ),
      }));
      syncMutation('ingredients', 'delete', id, { id, deletedAt: new Date().toISOString() }, 'owner');
    },

    onSaveFinishedItem: (p: {
      id?: string;
      name: string;
      sku: string;
      barcode: string;
      category: string;
      station: 'kitchen' | 'bar';
      unit: string;
      sell_price: number;
      taxMode?: TaxMode;
      stock: number;
      min_stock: number;
      avg_cost_per_unit: number;
      imageUrl?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const docId = p.id || makeUniqueId('item');
      const isUpdate = Boolean(p.id);
      const existing = p.id ? stateRef.current.items.find((it) => it.id === p.id) : undefined;
      const record: MenuItem = existing
        ? { ...existing, ...p, updatedAt: nowIso }
        : {
            id: docId,
            sku: p.sku,
            barcode: p.barcode,
            name: p.name,
            category: p.category,
            stock_type: 'finished',
            station: p.station,
            sell_price: p.sell_price,
            taxMode: p.taxMode,
            channel_pricing: defaultChannelPricing(20),
            stock: p.stock,
            min_stock: p.min_stock,
            avg_cost_per_unit: p.avg_cost_per_unit,
            recipe: [],
            batch_stock: 0,
            imageUrl: p.imageUrl,
            unit: p.unit,
            updatedAt: nowIso,
          };

      setState((prev) => ({
        ...prev,
        items: isUpdate
          ? prev.items.map((it) => (it.id === p.id ? record : it))
          : [record, ...prev.items],
        auditLogs: appendAudit(
          prev,
          isUpdate ? 'update_item' : 'create_item',
          'Owner',
          `${isUpdate ? 'Edit' : 'Tambah'} barang jadi "${p.name}".`
        ),
      }));
      syncMutation('items', isUpdate ? 'update' : 'create', docId, record, 'owner');
    },

    onRestockFinishedItem: (
      id: string,
      addQty: number,
      unitCost: number,
      note?: string,
      costMethod?: CostMethod,
      inputUnit?: string,
      conversionFactor?: number
    ) => {
      const nowIso = new Date().toISOString();
      const nextState = applyStockPurchase(stateRef.current, {
        source: 'restock',
        targetType: 'finished',
        targetId: id,
        inputQty: addQty,
        inputUnit,
        conversionFactor,
        inputUnitPrice: unitCost,
        costMethod,
        note,
        actor: 'Owner',
      });
      setState(nextState);
      const updatedItem = nextState.items.find((i) => i.id === id);
      if (updatedItem) syncMutation('items', 'update', id, updatedItem, 'owner');
      syncMutation(
        'stock_movements',
        'create',
        `restock_item_${Date.now()}_${id}`,
        {
          targetType: 'finished',
          targetId: id,
          addQty,
          unitCost,
          note,
          costMethod,
          inputUnit,
          conversionFactor,
          createdAt: nowIso,
        },
        'owner'
      );
    },

    onUpdateItemMinStock: (id: string, minStock: number) => {
      const nowIso = new Date().toISOString();
      const target = stateRef.current.items.find((i) => i.id === id);
      if (!target) return;
      const updated = { ...target, min_stock: minStock, updatedAt: nowIso };
      setState((prev) => ({
        ...prev,
        items: prev.items.map((i) => (i.id === id ? updated : i)),
        auditLogs: appendAudit(prev, 'update_min_stock', 'Owner', `Ubah min_stock item (${minStock}).`),
      }));
      syncMutation('items', 'update', id, updated, 'owner');
    },

    onDeleteItem: (id: string) => {
      const target = stateRef.current.items.find((i) => i.id === id);
      setState((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.id !== id),
        auditLogs: appendAudit(prev, 'delete_item', 'Owner', `Hapus item "${target?.name || id}".`),
      }));
      syncMutation('items', 'delete', id, { id, deletedAt: new Date().toISOString() }, 'owner');
    },

    onSaveCategory: (p: { id?: string; name: string; slug: string }) => {
      const id = p.id || `cat_${Date.now()}`;
      const isUpdate = Boolean(p.id);
      const doc = { id, name: p.name, slug: p.slug };
      setState((prev) => ({
        ...prev,
        categories: isUpdate
          ? prev.categories.map((c) => (c.id === p.id ? doc : c))
          : [...prev.categories, doc],
        auditLogs: appendAudit(
          prev,
          isUpdate ? 'update_category' : 'create_category',
          'Owner',
          `${isUpdate ? 'Edit' : 'Tambah'} kategori "${p.name}".`
        ),
      }));
      syncMutation('categories', isUpdate ? 'update' : 'create', id, doc, 'owner');
    },

    onDeleteCategory: (id: string) => {
      setState((prev) => ({
        ...prev,
        categories: prev.categories.filter((c) => c.id !== id),
        auditLogs: appendAudit(prev, 'delete_category', 'Owner', `Hapus kategori ${id}.`),
      }));
      syncMutation('categories', 'delete', id, { id, deletedAt: new Date().toISOString() }, 'owner');
    },

    onSaveRecipeItem: (p: {
      id?: string;
      name: string;
      category: string;
      station: 'kitchen' | 'bar';
      unit: string;
      sell_price: number;
      has_drink_modifiers: boolean;
      recipe: MenuItem['recipe'];
      imageUrl?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const docId = p.id || makeUniqueId('item');
      const isUpdate = Boolean(p.id);
      const existing = p.id ? stateRef.current.items.find((it) => it.id === p.id) : undefined;
      const record: MenuItem = existing
        ? { ...existing, ...p, updatedAt: nowIso }
        : {
            id: docId,
            sku: `RCP-${String(stateRef.current.items.length + 1).padStart(2, '0')}`,
            barcode: '',
            name: p.name,
            category: p.category,
            stock_type: 'recipe',
            station: p.station,
            sell_price: p.sell_price,
            channel_pricing: defaultChannelPricing(20),
            stock: 0,
            min_stock: 0,
            avg_cost_per_unit: 0,
            recipe: p.recipe,
            batch_stock: 0,
            has_drink_modifiers: p.has_drink_modifiers,
            imageUrl: p.imageUrl,
            unit: p.unit,
            updatedAt: nowIso,
          };

      setState((prev) => ({
        ...prev,
        items: isUpdate
          ? prev.items.map((it) => (it.id === p.id ? record : it))
          : [record, ...prev.items],
        auditLogs: appendAudit(
          prev,
          isUpdate ? 'update_recipe' : 'create_recipe',
          'Owner',
          `${isUpdate ? 'Edit' : 'Buat'} menu racikan "${p.name}".`
        ),
      }));
      syncMutation('items', isUpdate ? 'update' : 'create', docId, record, 'owner');
    },

    onProduceBatch: (itemId: string, qty: number, note?: string): { ok: boolean; error?: string } => {
      const current = stateRef.current;
      const item = current.items.find((i) => i.id === itemId && i.stock_type === 'recipe');
      if (!item) return { ok: false, error: 'Menu racikan tidak ditemukan.' };
      for (const comp of item.recipe) {
        const ing = current.ingredients.find((ig) => ig.id === comp.ingredientId);
        const needed = comp.qty * qty;
        if (!ing || ing.stock < needed) {
          return {
            ok: false,
            error: `Stok ${ing?.name || 'bahan'} tidak cukup (butuh ${needed} ${ing?.unit || ''}).`,
          };
        }
      }
      const nowIso = new Date().toISOString();
      const logs: StockLogEntry[] = [];
      const updatedIngredients: typeof current.ingredients = [];
      const nextIngredients = current.ingredients.map((ig) => {
        const comp = item.recipe.find((c) => c.ingredientId === ig.id);
        if (!comp) return ig;
        const used = comp.qty * qty;
        const nextStock = Math.max(0, ig.stock - used);
        const updatedIg = { ...ig, stock: nextStock, updatedAt: nowIso };
        updatedIngredients.push(updatedIg);
        logs.push({
          id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          targetType: 'ingredient',
          targetId: ig.id,
          targetName: ig.name,
          unit: ig.unit,
          direction: 'out',
          reason: 'production',
          qtyChange: -used,
          balanceAfter: nextStock,
          note: `Produksi ${qty} ${item.unit} ${item.name}`,
          actor: 'Owner',
          createdAt: nowIso,
        });
        return updatedIg;
      });
      const updatedItem = { ...item, batch_stock: (item.batch_stock || 0) + qty, updatedAt: nowIso };
      logs.push({
        id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        targetType: 'recipe',
        targetId: updatedItem.id,
        targetName: `${updatedItem.name} (Batch)`,
        unit: updatedItem.unit,
        direction: 'in',
        reason: 'production',
        qtyChange: qty,
        balanceAfter: updatedItem.batch_stock,
        note: note || 'Produksi batch',
        actor: 'Owner',
        createdAt: nowIso,
      });

      setState((prev) => ({
        ...prev,
        ingredients: nextIngredients,
        items: prev.items.map((it) => (it.id === itemId ? updatedItem : it)),
        stockLogs: [...logs, ...prev.stockLogs].slice(0, 500),
        auditLogs: appendAudit(
          prev,
          'produce_batch',
          'Owner',
          `Produksi ${qty} ${item.unit} "${item.name}".`
        ),
      }));

      syncMutation('items', 'update', updatedItem.id, updatedItem, 'owner');
      updatedIngredients.forEach((ig) => syncMutation('ingredients', 'update', ig.id, ig, 'owner'));
      return { ok: true };
    },

    onSaveBundleItem: (p: {
      id?: string;
      name: string;
      category: string;
      station: 'kitchen' | 'bar';
      pricingMode: 'fixed' | 'discount_pct';
      fixedPrice: number;
      discountPct: number;
      bundle_items: NonNullable<MenuItem['bundle_items']>;
      imageUrl?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const docId = p.id || makeUniqueId('item_bnd');
      const isUpdate = Boolean(p.id);
      const current = stateRef.current;
      const normalTotal = p.bundle_items.reduce((sum, b) => {
        const child = current.items.find((i) => i.id === b.itemId);
        return sum + (child ? child.sell_price * b.qty : 0);
      }, 0);
      const sellPrice =
        p.pricingMode === 'fixed'
          ? Math.round(p.fixedPrice)
          : Math.round(normalTotal * (1 - Math.min(95, p.discountPct) / 100));
      const existing = p.id ? current.items.find((it) => it.id === p.id) : undefined;
      const record: MenuItem = existing
        ? {
            ...existing,
            name: p.name,
            category: p.category,
            station: p.station,
            sell_price: sellPrice,
            bundle_items: p.bundle_items,
            bundle_pricing_mode: p.pricingMode,
            bundle_discount_pct: p.discountPct,
            imageUrl: p.imageUrl,
            updatedAt: nowIso,
          }
        : {
            id: docId,
            sku: `BND-${String(current.items.length + 1).padStart(2, '0')}`,
            barcode: '',
            name: p.name,
            category: p.category,
            stock_type: 'bundle',
            station: p.station,
            sell_price: sellPrice,
            channel_pricing: defaultChannelPricing(20),
            stock: 0,
            min_stock: 0,
            avg_cost_per_unit: 0,
            recipe: [],
            batch_stock: 0,
            bundle_items: p.bundle_items,
            bundle_pricing_mode: p.pricingMode,
            bundle_discount_pct: p.discountPct,
            imageUrl: p.imageUrl,
            unit: 'paket',
            updatedAt: nowIso,
          };

      setState((prev) => ({
        ...prev,
        items: isUpdate
          ? prev.items.map((it) => (it.id === p.id ? record : it))
          : [record, ...prev.items],
        auditLogs: appendAudit(
          prev,
          isUpdate ? 'update_bundle' : 'create_bundle',
          'Owner',
          `${isUpdate ? 'Edit' : 'Buat'} bundling "${p.name}" (${formatRupiah(sellPrice)}).`
        ),
      }));
      syncMutation('items', isUpdate ? 'update' : 'create', docId, record, 'owner');
    },

    onSavePromo: (p: Omit<AppState['promos'][number], 'id' | 'createdAt'> & { id?: string }) => {
      const nowIso = new Date().toISOString();
      const docId = p.id || `promo_${Date.now()}`;
      const isUpdate = Boolean(p.id);
      const current = stateRef.current;
      const existing = p.id ? current.promos.find((pr) => pr.id === p.id) : undefined;
      const doc = existing ? { ...existing, ...p } : { ...p, id: docId, createdAt: nowIso };
      const nextPromos = isUpdate
        ? current.promos.map((pr) => (pr.id === p.id ? doc : pr))
        : [doc, ...current.promos];

      setState((prev) => ({
        ...prev,
        promos: nextPromos,
        auditLogs: appendAudit(
          prev,
          isUpdate ? 'update_promo' : 'create_promo',
          'Owner',
          `Promo ${p.code} (-${p.discountPct}%) ${p.name}.`
        ),
      }));
      setCart((curr) => recomputeCart(curr, channel, current.items, nextPromos));
      syncMutation('promos', isUpdate ? 'update' : 'create', docId, doc, 'owner');
    },

    onTogglePromo: (id: string) => {
      const current = stateRef.current;
      const target = current.promos.find((pr) => pr.id === id);
      if (!target) return;
      const updated = { ...target, active: !target.active };
      const nextPromos = current.promos.map((pr) => (pr.id === id ? updated : pr));

      setState((prev) => ({
        ...prev,
        promos: nextPromos,
        auditLogs: appendAudit(prev, 'update_promo', 'Owner', `Toggle status promo ${id}.`),
      }));
      setCart((curr) => recomputeCart(curr, channel, current.items, nextPromos));
      syncMutation('promos', 'update', id, updated, 'owner');
    },

    onDeletePromo: (id: string) => {
      const current = stateRef.current;
      const nextPromos = current.promos.filter((pr) => pr.id !== id);
      setState((prev) => ({
        ...prev,
        promos: nextPromos,
        auditLogs: appendAudit(prev, 'delete_promo', 'Owner', `Hapus promo ${id}.`),
      }));
      setCart((curr) => recomputeCart(curr, channel, current.items, nextPromos));
      syncMutation('promos', 'delete', id, { id, deletedAt: new Date().toISOString() }, 'owner');
    },

    onSubmitOpname: (
      entries: {
        targetType: 'ingredient' | 'finished';
        targetId: string;
        physicalStock: number;
        note: string;
      }[]
    ) => {
      const nowIso = new Date().toISOString();
      const current = stateRef.current;
      const nextIngredients = current.ingredients.map((i) => ({ ...i }));
      const nextItems = current.items.map((i) => ({ ...i }));
      const logs: StockLogEntry[] = [];

      entries.forEach((e) => {
        if (e.targetType === 'ingredient') {
          const ig = nextIngredients.find((x) => x.id === e.targetId);
          if (!ig) return;
          const diff = e.physicalStock - ig.stock;
          ig.stock = e.physicalStock;
          ig.updatedAt = nowIso;
          logs.push({
            id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            targetType: 'ingredient',
            targetId: ig.id,
            targetName: ig.name,
            unit: ig.unit,
            direction: 'opname',
            reason: 'opname',
            qtyChange: diff,
            balanceAfter: e.physicalStock,
            note: e.note,
            actor: 'Owner',
            createdAt: nowIso,
          });
        } else {
          const it = nextItems.find((x) => x.id === e.targetId);
          if (!it) return;
          const diff = e.physicalStock - it.stock;
          it.stock = e.physicalStock;
          it.updatedAt = nowIso;
          logs.push({
            id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            targetType: 'finished',
            targetId: it.id,
            targetName: it.name,
            unit: it.unit,
            direction: 'opname',
            reason: 'opname',
            qtyChange: diff,
            balanceAfter: e.physicalStock,
            note: e.note,
            actor: 'Owner',
            createdAt: nowIso,
          });
        }
      });

      setState((prev) => ({
        ...prev,
        ingredients: nextIngredients,
        items: nextItems,
        stockLogs: [...logs, ...prev.stockLogs].slice(0, 500),
        auditLogs: appendAudit(
          prev,
          'stock_opname',
          'Owner',
          `Stok opname pada ${entries.length} item.`
        ),
      }));
      syncMutation('stock_opnames', 'create', `opn_${Date.now()}`, { entries, createdAt: nowIso }, 'owner');
      nextIngredients.forEach((ig) => {
        if (ig.updatedAt === nowIso) syncMutation('ingredients', 'update', ig.id, ig, 'owner');
      });
      nextItems.forEach((it) => {
        if (it.updatedAt === nowIso) syncMutation('items', 'update', it.id, it, 'owner');
      });
    },
  };

  const handleUpdateSettings = (patch: Partial<OutletSettings>) => {
    const nextSettings = { ...stateRef.current.settings, ...patch, tenantId: brandSlug };
    setState((prev) => ({
      ...prev,
      settings: nextSettings,
      auditLogs: appendAudit(
        prev,
        'update_settings',
        'Owner',
        'Pengaturan outlet/printer diperbarui.'
      ),
    }));
    if (mode === 'owner') {
      syncMutation('settings', 'update', 'outlet', nextSettings, 'owner');
    }
  };

  const handleChangePin = async (oldPin: string, newPin: string) => {
    const res = await updateOwnerPin(oldPin, newPin);
    if (res.ok) {
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(prev, 'change_pin', 'Owner', 'PIN Owner diperbarui (SHA-256 + salt).'),
      }));
    }
    return res;
  };

  const handleRecordPrinterTest = (station: PrintStation) => {
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        printers: {
          ...prev.settings.printers,
          [station]: {
            ...prev.settings.printers[station],
            lastTestedAt: nowIso,
          },
        },
      },
      auditLogs: appendAudit(
        prev,
        'printer_test',
        mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName,
        `Test cetak printer ${station === 'customer' ? 'Kasir/Customer' : station === 'kitchen' ? 'Dapur' : 'Bar'}.`
      ),
    }));
  };

  const handleSaveStaff = (payload: Omit<StaffMember, 'id' | 'createdAt'> & { id?: string }) => {
    const nowIso = new Date().toISOString();
    const docId = payload.id || `stf_${Date.now()}`;
    const isUpdate = Boolean(payload.id);
    const existing = payload.id
      ? stateRef.current.staff.find((s) => s.id === payload.id)
      : undefined;
    const record: StaffMember = existing
      ? { ...existing, ...payload }
      : { ...payload, id: docId, createdAt: nowIso };
    setState((prev) => ({
      ...prev,
      staff: isUpdate
        ? prev.staff.map((s) => (s.id === docId ? record : s))
        : [...prev.staff, record],
      auditLogs: appendAudit(
        prev,
        isUpdate ? 'update_staff' : 'create_staff',
        'Owner',
        `${isUpdate ? 'Edit' : 'Tambah'} staf "${record.name}" (${record.role}, komisi ${record.commissionPct}%).`
      ),
    }));
    syncMutation('staff', isUpdate ? 'update' : 'create', docId, record, 'owner');
  };

  const handleDeleteStaff = (id: string) => {
    const target = stateRef.current.staff.find((s) => s.id === id);
    setState((prev) => ({
      ...prev,
      staff: prev.staff.filter((s) => s.id !== id),
      auditLogs: appendAudit(prev, 'delete_staff', 'Owner', `Hapus staf "${target?.name || id}".`),
    }));
    syncMutation('staff', 'delete', id, { id, deletedAt: new Date().toISOString() }, 'owner');
  };

  const handleSaveConsignment = (payload: {
    id?: string;
    consignorName: string;
    itemName: string;
    qtyInitial: number;
    unitCost: number;
    sellPrice: number;
    paymentMethod: ConsignmentPaymentMethod;
    receiptImage?: string;
    note: string;
  }) => {
    const nowIso = new Date().toISOString();
    const actor =
      mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName;
    const created: ConsignmentRecord = {
      id: `cns_${Date.now()}`,
      consignorName: payload.consignorName,
      itemName: payload.itemName,
      qtyInitial: payload.qtyInitial,
      qtySold: 0,
      qtyReturned: 0,
      unitCost: payload.unitCost,
      sellPrice: payload.sellPrice,
      paymentMethod: payload.paymentMethod,
      paidAmount: 0,
      status: 'active',
      receiptImage: payload.receiptImage,
      note: payload.note,
      actor,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setState((prev) => ({
      ...prev,
      consignments: [created, ...prev.consignments],
      auditLogs: appendAudit(
        prev,
        'consignment_entry',
        actor,
        `Titip barang "${payload.itemName}" (${payload.qtyInitial} pcs) dari ${payload.consignorName}.`
      ),
    }));
    syncMutation('consignments', 'create', created.id, created);
  };

  const handleSettleConsignment = (payload: {
    id: string;
    qtySoldAdd: number;
    qtyReturnedAdd: number;
    payAmount: number;
    paymentMethod: ConsignmentPaymentMethod;
    recordFinance: boolean;
    includeInCashDrawer: boolean;
  }) => {
    const nowIso = new Date().toISOString();
    const actor =
      mode === 'owner' ? 'Owner' : activeShift?.cashierName || state.settings.cashierName;
    const prev = stateRef.current;
    const target = prev.consignments.find((c) => c.id === payload.id);
    if (!target) return;
    const nextSold = Math.min(
      target.qtyInitial - target.qtyReturned,
      target.qtySold + payload.qtySoldAdd
    );
    const nextRet = Math.min(
      target.qtyInitial - nextSold,
      target.qtyReturned + payload.qtyReturnedAdd
    );
    const nextPaid = target.paidAmount + payload.payAmount;
    const remainQty = Math.max(0, target.qtyInitial - nextSold - nextRet);
    const totalDue = nextSold * target.unitCost;
    const nextStatus: ConsignmentRecord['status'] =
      remainQty === 0 && nextPaid >= totalDue
        ? nextSold === 0 && nextRet > 0
          ? 'returned'
          : 'settled'
        : 'active';
    const cmId =
      payload.recordFinance && payload.payAmount > 0 && payload.includeInCashDrawer && activeShift
        ? `cm_${Date.now()}`
        : undefined;
    const updatedConsignment: ConsignmentRecord = {
      ...target,
      qtySold: nextSold,
      qtyReturned: nextRet,
      paidAmount: nextPaid,
      paymentMethod: payload.paymentMethod,
      status: nextStatus,
      updatedAt: nowIso,
    };
    const newFinanceEntry =
      payload.recordFinance && payload.payAmount > 0
        ? {
            id: `fin_${Date.now()}`,
            type: 'expense' as const,
            amount: payload.payAmount,
            category: 'Setor Konsinyasi',
            note: `${target.consignorName} · ${target.itemName} (${payload.paymentMethod.toUpperCase()})`,
            includeInCashDrawer: Boolean(cmId),
            linkedCashMovementId: cmId,
            actor,
            createdAt: nowIso,
          }
        : null;
    setState((curr) => ({
      ...curr,
      consignments: curr.consignments.map((c) => (c.id === payload.id ? updatedConsignment : c)),
      financeEntries: newFinanceEntry
        ? [newFinanceEntry, ...curr.financeEntries]
        : curr.financeEntries,
      cashMovements:
        cmId && activeShift
          ? [
              {
                id: cmId,
                shiftId: activeShift.id,
                type: 'out',
                amount: payload.payAmount,
                category: 'Setor Konsinyasi',
                note: `${target.consignorName} · ${target.itemName}`,
                actor,
                createdAt: nowIso,
              },
              ...curr.cashMovements,
            ]
          : curr.cashMovements,
      auditLogs: appendAudit(
        curr,
        'consignment_settle',
        actor,
        `Settle konsinyasi "${target.itemName}" (+${payload.qtySoldAdd} laku, +${payload.qtyReturnedAdd} retur, bayar ${formatRupiah(payload.payAmount)}).`
      ),
    }));
    syncMutation('consignments', 'update', updatedConsignment.id, updatedConsignment);
    if (newFinanceEntry) {
      syncMutation('financeEntries', 'create', newFinanceEntry.id, newFinanceEntry);
    }
  };

  const handleDeleteConsignment = (id: string) => {
    setState((prev) => ({
      ...prev,
      consignments: prev.consignments.filter((c) => c.id !== id),
    }));
    syncMutation('consignments', 'delete', id, { id, deletedAt: new Date().toISOString() });
  };

  const handleSyncOfflineQueue = async () => {
    const result = await flushOfflineQueue();
    await refreshQueueCount();
    setState((prev) => ({
      ...prev,
      auditLogs: appendAudit(prev, 'sync_queue', 'Owner', result.message),
    }));
    return result.syncedCount;
  };

  const handleRefreshData = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const result = await flushOfflineQueue();
      await refreshQueueCount();
      toast(
        result.syncedCount > 0
          ? `Sync selesai (${result.syncedCount} data terkirim).`
          : 'Data tersinkron dengan listener aktif.'
      );
    } catch {
      toast('Gagal menyegarkan data.');
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, refreshQueueCount, toast]);

  const handleExportData = useCallback(
    (context: 'reports' | 'settings' | 'all') => {
      const stamp = new Date().toISOString().slice(0, 10);
      const slug = (state.settings.outletName || 'irama-kopi')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      if (context === 'reports') {
        const header = [
          'OrderNo',
          'Tanggal',
          'Channel',
          'Kasir',
          'Staf',
          'Pembayaran',
          'Subtotal',
          'Diskon',
          'Pajak',
          'Total',
          'Status',
        ].join(',');
        const rows = state.transactions.map((t) =>
          [
            t.orderNo,
            t.createdAt,
            t.channel,
            `"${(t.cashierName || '').replace(/"/g, '""')}"`,
            `"${(t.staffName || '').replace(/"/g, '""')}"`,
            t.paymentMethod,
            t.subtotal,
            t.discount,
            t.taxAmount || 0,
            t.total,
            t.status,
          ].join(',')
        );
        triggerDownload(
          `${slug}-laporan-${stamp}.csv`,
          [header, ...rows].join('\n'),
          'text/csv;charset=utf-8;'
        );
        toast('Laporan CSV berhasil diunduh.');
        return;
      }
      const payload = {
        app: 'Kasir-In',
        version: 1,
        exportedAt: new Date().toISOString(),
        tenantId: brandSlug,
        outletName: state.settings.outletName,
        data: state,
      };
      triggerDownload(
        `${slug}-backup-${stamp}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8;'
      );
      toast('Backup JSON berhasil diunduh.');
    },
    [state, brandSlug, toast]
  );

  const handleClearDemoCodes = () => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, demoModeEnabled: false },
      staff: prev.staff.map((m) =>
        m.isDemoCode
          ? {
              ...m,
              accessCodeSalt: undefined,
              accessCodeHash: undefined,
              accessCodeUpdatedAt: undefined,
              isDemoCode: false,
            }
          : m
      ),
      auditLogs: appendAudit(
        prev,
        'update_settings',
        'Owner',
        'Menonaktifkan Mode Demo dan menghapus seluruh kode demo staf.'
      ),
    }));
  };

  const handleRestoreDemoCodes = () => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, demoModeEnabled: true },
      staff: prev.staff.map((m) => {
        const demoCred = DEMO_STAFF_CREDENTIALS[m.id];
        if (demoCred && (!m.accessCodeHash || m.isDemoCode)) {
          return {
            ...m,
            accessCodeSalt: demoCred.salt,
            accessCodeHash: demoCred.hash,
            isDemoCode: true,
          };
        }
        return m;
      }),
      auditLogs: appendAudit(
        prev,
        'update_settings',
        'Owner',
        'Mengaktifkan Mode Demo (hash demo diterapkan ke akun bawaan tanpa kode kustom).'
      ),
    }));
  };

  const handleRequestResetOperationalData = (options: {
    resetIngredientStock: boolean;
    stockResetTarget: 'zero' | 'initial';
  }) => {
    if (mode !== 'owner') {
      toast('Akses ditolak: hanya Mode Owner yang dapat mereset data operasional.');
      return;
    }
    setPinRequest({
      title: 'Verifikasi Owner — Reset Operasional',
      description:
        'Masukkan PIN Owner untuk menghapus seluruh transaksi, riwayat shift, log mutasi/opname, dan antrean sync lokal.',
      onAuthorized: () => {
        void (async () => {
          const current = stateRef.current;
          const nowIso = new Date().toISOString();
          const seedStockMap =
            options.resetIngredientStock && options.stockResetTarget === 'initial'
              ? new Map(createInitialState().ingredients.map((ing) => [ing.id, ing.stock]))
              : null;
          const nextIngredients = options.resetIngredientStock
            ? current.ingredients.map((ing) => ({
                ...ing,
                stock: seedStockMap ? (seedStockMap.get(ing.id) ?? 0) : 0,
                updatedAt: nowIso,
              }))
            : current.ingredients;
          const stockDetail = options.resetIngredientStock
            ? options.stockResetTarget === 'initial'
              ? 'stok bahan dikembalikan ke stok awal'
              : 'stok bahan direset ke 0'
            : 'master & stok bahan tetap aman';
          const resetAudit: AuditLog = {
            id: `aud-reset-${Date.now()}`,
            action: 'RESET_TRANSAKSI_DUMMY',
            actor: `Owner (${current.settings.outletName || 'Irama Kopi'})`,
            detail: `Reset operasional berhasil: ${current.transactions.length} transaksi, ${current.shifts.length} riwayat shift, ${current.stockLogs.length} log mutasi/opname, ${current.financeEntries.length} catatan kas/keuangan, ${current.supplierPurchases.length} pembelian supplier, ${current.heldBills.length} hold bill, dan antrean sync lokal dibersihkan (${stockDetail}).`,
            createdAt: nowIso,
          };
          const nextState: AppState = {
            ...current,
            ingredients: nextIngredients,
            heldBills: [],
            transactions: [],
            cashMovements: [],
            financeEntries: [],
            supplierPurchases: [],
            stockLogs: [],
            shifts: [],
            auditLogs: [resetAudit],
            orderSequence: 1,
          };
          await clearOfflineQueue();
          await saveAppState(nextState);
          if (options.resetIngredientStock) {
            nextIngredients.forEach((ing) => {
              syncMutation('ingredients', 'update', ing.id, ing, 'owner');
            });
          }
          setState(nextState);
          setPendingSyncCount(0);
          setCart([]);
          setDiscount(0);
          setTableLabel('');
          setPrintTx(null);
          toast('Data transaksi & riwayat shift berhasil dibersihkan.');
        })();
      },
    });
  };

  const activeDemoMode = state.settings.demoModeEnabled !== false;
  const activeStaffList = state.staff.filter((s) => s.active);
  const currentSwitcherValue =
    mode === 'owner' ? '__owner__' : sessionStaff ? sessionStaff.id : '__locked__';

  const handleRoleSwitcherChange = (val: string) => {
    if (val === currentSwitcherValue) return;
    if (val === '__owner__') {
      requestOwnerUnlock('pos');
      return;
    }
    if (val === '__logout__' || val === '__locked__') {
      if (mode === 'owner') {
        setMode('cashier');
        setSessionStaffId(null);
        setActiveRoute('pos');
        setPriceEditorItemId(null);
        setState((prev) => ({
          ...prev,
          auditLogs: appendAudit(
            prev,
            'owner_lock',
            'Owner',
            'Mengunci sesi Owner dan kembali ke tampilan awal terkunci.'
          ),
        }));
        toast('Sesi dikunci.');
      } else {
        handleStaffLogout();
      }
      return;
    }
    const target = state.staff.find((s) => s.id === val && s.active);
    if (target) {
      setSwitchTargetStaffId(target.id);
    }
  };

  const displayRoute: SidebarRoute = isPreviewLocked ? 'pos' : activeRoute;

  return (
    <div className="min-h-screen bg-app text-[#141715] flex relative">
      <div
        aria-hidden={isPreviewLocked}
        inert={isPreviewLocked}
        className={`shrink-0 ${isPreviewLocked ? 'pointer-events-none select-none opacity-85' : ''}`}
      >
        <SidebarNav
          activeRoute={displayRoute}
          mode={mode}
          outletName={state.settings.outletName}
          logoDataUrl={state.settings.logoDataUrl}
          cashierName={
            isPreviewLocked
              ? 'Preview Terkunci'
              : sessionStaff?.name ||
                activeStaff?.name ||
                activeShift?.cashierName ||
                state.settings.cashierName
          }
          staffRoleLabel={isPreviewLocked ? 'Read-Only' : sessionStaff?.role || activeStaff?.role}
          allowedRoutes={
            mode === 'owner'
              ? undefined
              : isPreviewLocked
                ? undefined
                : sessionStaff?.allowedRoutes || activeStaff?.allowedRoutes
          }
          autoLockLabel={autoLockSecondsLeft !== null ? formatCountdown(autoLockSecondsLeft) : null}
          criticalStockCount={criticalStockCount}
          shiftReviewCount={shiftReviewCount}
          mobileOpen={isPreviewLocked ? false : mobileDrawerOpen}
          onCloseMobile={() => setMobileDrawerOpen(false)}
          onNavigate={handleNavigate}
          onBlockedNavigate={(label) => toast(`Akses "${label}" dibatasi oleh Owner.`)}
          onLockOrUnlockOwner={handleLockOrUnlockOwner}
          onStaffLogout={sessionStaff ? handleStaffLogout : undefined}
          onRefreshData={handleRefreshData}
          isRefreshing={isRefreshing}
          onExportData={handleExportData}
        />
      </div>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-[#E4E6E2] px-3 lg:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              disabled={isPreviewLocked}
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden w-10 h-10 rounded-xl flex items-center justify-center text-[#141715] hover:bg-[#EEF0EC] disabled:opacity-45 shrink-0"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            {state.settings.logoDataUrl && (
              <img
                src={state.settings.logoDataUrl}
                alt="Logo outlet"
                className="w-8 h-8 rounded-lg object-cover border border-[#E4E6E2] shrink-0 hidden sm:block"
              />
            )}
            <div className="min-w-0">
              <div className="font-bold text-[15px] text-[#141715] truncate leading-tight flex items-center gap-1.5">
                <span className="truncate">{ROUTE_TITLES[displayRoute]}</span>
                {isPreviewLocked && (
                  <span className="px-1.5 py-0.5 rounded bg-[#EEF0EC] text-[#565E59] text-[10px] font-bold uppercase shrink-0">
                    Preview
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#565E59] truncate">
                {state.settings.outletName}
                {displayRoute === 'pos' ? ` · ${channelLabel(channel)}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Ganti posisi atau nama"
              value={currentSwitcherValue}
              onChange={(e) => handleRoleSwitcherChange(e.target.value)}
              className="h-9 max-w-[165px] sm:max-w-[205px] rounded-xl border border-[#D4D8D1] bg-[#F6F7F5] px-2.5 text-[12px] font-semibold text-[#141715] outline-none cursor-pointer"
            >
              {isPreviewLocked && (
                <option value="__locked__">Terkunci · Pilih Posisi</option>
              )}
              {activeStaffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.role} · {s.name}
                </option>
              ))}
              <option value="__owner__">Owner (PIN)</option>
              {!isPreviewLocked && <option value="__logout__">Kunci / Keluar Sesi</option>}
            </select>
            <button
              type="button"
              onClick={handleLockOrUnlockOwner}
              className={`min-h-[36px] px-3 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 border shrink-0 transition-colors cursor-pointer ${
                mode === 'owner'
                  ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                  : 'bg-[#F6F7F5] text-[#141715] border-[#E4E6E2]'
              }`}
            >
              {mode === 'owner' ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Kunci Owner</span>
                  <span className="sm:hidden">Owner</span>
                </>
              ) : (
                <>
                  <LockOpen className="w-3.5 h-3.5 text-accent" />
                  <span>Owner</span>
                </>
              )}
            </button>
          </div>
        </header>
        {mode === 'owner' && shiftReviewCount > 0 && activeRoute !== 'shift' && (
          <div className="bg-[#FEF2F2] border-b border-[#FECACA] px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#991B1B]">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {shiftReviewCount} shift ditutup dengan selisih kas — status SELISIH / PERLU REVIEW.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveRoute('shift')}
              className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-white font-semibold text-[11px]"
            >
              Review Shift
            </button>
          </div>
        )}
        <main
          aria-hidden={isPreviewLocked}
          inert={isPreviewLocked}
          className={`flex-1 min-w-0 ${isPreviewLocked ? 'pointer-events-none select-none opacity-80' : ''}`}
        >
          {displayRoute === 'pos' && (
            <CashierView
              state={state}
              activeTab={cashierTab}
              onTabChange={(t) => {
                if (t === 'shift') {
                  setActiveRoute('shift');
                  return;
                }
                setCashierTab(t);
              }}
              activeShift={activeShift}
              channel={channel}
              onChannelChange={handleChannelChange}
              cart={cart}
              tableLabel={tableLabel}
              discount={discount}
              onTableLabelChange={setTableLabel}
              onDiscountChange={setDiscount}
              onAddToCart={handleAddToCart}
              onUpdateCartQty={handleUpdateCartQty}
              onReplaceCartItem={handleReplaceCartItem}
              onClearCart={() => {
                setCart([]);
                setDiscount(0);
              }}
              onHoldBill={handleHoldBill}
              onRecallBill={handleRecallBill}
              onDeleteBill={(billId) =>
                setState((prev) => ({
                  ...prev,
                  heldBills: prev.heldBills.filter((b) => b.id !== billId),
                }))
              }
              onCheckout={handleCheckout}
              onOpenPrintModal={(tx, st = 'customer') => {
                setPrintStation(st);
                setPrintTx(tx);
              }}
              onRequestVoid={handleRequestVoid}
              onAddCashMovement={(p) =>
                handleAddFinanceEntry({
                  type: p.type === 'in' ? 'income' : 'expense',
                  amount: p.amount,
                  category: p.category,
                  note: p.note,
                  includeInCashDrawer: true,
                })
              }
              onOpenShift={(openingCash, cashierName) =>
                handleOpenShift(cashierName, openingCash)
              }
              onRequestCloseShift={(p) =>
                handleRequestCloseShift(p.actualCash, p.note, p.diffReason)
              }
              toast={toast}
            />
          )}
          {(displayRoute === 'mgmt_items' ||
            displayRoute === 'mgmt_categories' ||
            displayRoute === 'mgmt_stock' ||
            displayRoute === 'mgmt_opname' ||
            displayRoute === 'mgmt_recipes' ||
            displayRoute === 'mgmt_bundles' ||
            displayRoute === 'mgmt_promos') && (
            <ManagementViews route={displayRoute} state={state} handlers={mgmtHandlers} />
          )}
          {(displayRoute === 'purchases' ||
            displayRoute === 'finance' ||
            displayRoute === 'shift' ||
            displayRoute === 'settings') && (
            <OperationsViews
              route={displayRoute}
              state={state}
              mode={mode}
              pendingSyncCount={pendingSyncCount}
              onAddPurchase={handleAddPurchase}
              onAddFinanceEntry={handleAddFinanceEntry}
              onOpenShift={handleOpenShift}
              onRequestCloseShift={handleRequestCloseShift}
              onMarkShiftReviewed={handleMarkShiftReviewed}
              onRecordShiftReimbursement={handleRecordShiftReimbursement}
              onUpdateSettings={handleUpdateSettings}
              onRecordPrinterTest={handleRecordPrinterTest}
              onChangePin={handleChangePin}
              onSyncOfflineQueue={handleSyncOfflineQueue}
              onClearDemoCodes={handleClearDemoCodes}
              onRestoreDemoCodes={handleRestoreDemoCodes}
              onResetOperationalData={handleRequestResetOperationalData}
            />
          )}
          {displayRoute === 'consignment' && (
            <ConsignmentView
              state={state}
              onSaveConsignment={handleSaveConsignment}
              onSettleConsignment={handleSettleConsignment}
              onDeleteConsignment={handleDeleteConsignment}
            />
          )}
          {displayRoute === 'mgmt_staff' && (
            <StaffManagementView
              staff={state.staff}
              onSaveStaff={handleSaveStaff}
              onDeleteStaff={handleDeleteStaff}
            />
          )}
          {displayRoute === 'reports' && (
            <ReportsView
              state={state}
              mode={mode}
              onMarkShiftReviewed={handleMarkShiftReviewed}
            />
          )}
        </main>
      </div>
      {toastMsg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[90] bg-[#141715] text-white px-4 py-2.5 rounded-xl text-[13px] font-semibold shadow-xl pointer-events-none">
          {toastMsg}
        </div>
      )}
      <PriceEditorModal
        itemId={priceEditorItemId}
        items={state.items}
        ingredients={state.ingredients}
        promos={state.promos}
        defaultTargetMarginPct={state.settings.targetMarginPct}
        taxSettings={{
          taxEnabled: state.settings.taxEnabled,
          taxInclusive: state.settings.taxInclusive,
          taxRatePct: state.settings.taxRatePct,
          taxName: state.settings.taxName,
        }}
        onClose={() => setPriceEditorItemId(null)}
        onSave={handleUpdateMenuPricing}
      />
      <PinModal
        open={Boolean(pinRequest)}
        title={pinRequest?.title || 'PIN Owner'}
        description={pinRequest?.description || ''}
        onCancel={() => setPinRequest(null)}
        onSuccess={() => {
          const fn = pinRequest?.onAuthorized;
          setPinRequest(null);
          fn?.();
        }}
        onFailedAttempt={(left) =>
          setState((prev) => ({
            ...prev,
            auditLogs: appendAudit(
              prev,
              'pin_failed',
              'Pengguna',
              `Percobaan PIN gagal. Sisa percobaan: ${left}.`
            ),
          }))
        }
        onLocked={(secs) =>
          setState((prev) => ({
            ...prev,
            auditLogs: appendAudit(
              prev,
              'pin_locked',
              'Sistem',
              `PIN terkunci sementara selama ${secs} detik.`
            ),
          }))
        }
      />
      {isPreviewLocked && !pinRequest && !switchTargetStaff && (
        <StaffLoginGate
          outletName={state.settings.outletName}
          logoDataUrl={state.settings.logoDataUrl}
          staff={state.staff}
          demoModeEnabled={activeDemoMode}
          onStaffAuthenticated={handleStaffAuthenticated}
          onFailedAttempt={(staffName, left, locked) =>
            setState((prev) => ({
              ...prev,
              auditLogs: appendAudit(
                prev,
                'staff_login_failed',
                staffName,
                locked
                  ? `Gerbang kode staf terkunci sementara setelah gagal pada "${staffName}".`
                  : `Kode salah untuk "${staffName}". Sisa percobaan: ${left}.`
              ),
            }))
          }
          onRequestOwnerMode={() => requestOwnerUnlock('pos')}
        />
      )}
      <RoleSwitchModal
        open={Boolean(switchTargetStaff)}
        targetStaff={switchTargetStaff}
        demoModeEnabled={activeDemoMode}
        onCancel={() => setSwitchTargetStaffId(null)}
        onAuthenticated={(staff) => {
          setSwitchTargetStaffId(null);
          handleStaffAuthenticated(staff);
        }}
        onFailedAttempt={(staffName, left, locked) =>
          setState((prev) => ({
            ...prev,
            auditLogs: appendAudit(
              prev,
              'staff_login_failed',
              staffName,
              locked
                ? `Verifikasi ganti posisi terkunci sementara pada "${staffName}".`
                : `Kode salah saat ganti posisi ke "${staffName}". Sisa percobaan: ${left}.`
            ),
          }))
        }
        onRequestOwnerMode={() => {
          setSwitchTargetStaffId(null);
          requestOwnerUnlock('pos');
        }}
      />
      <ThermalPrintModal
        open={Boolean(printTx)}
        transaction={printTx}
        settings={state.settings}
        allItems={state.items}
        initialStation={printStation}
        onClose={() => setPrintTx(null)}
      />
    </div>
  );
}
