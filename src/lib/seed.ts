import type {
  AppState,
  CategoryRecord,
  ConsignmentRecord,
  Ingredient,
  MenuItem,
  PromoRecord,
  StaffMember,
  StockLogEntry,
  SupplierPurchase,
  Transaction,
} from './types';
import { defaultChannelPricing, todayIsoDate } from './format';
import { DEMO_STAFF_CREDENTIALS } from './security';

const now = new Date();
const isoMinutesAgo = (mins: number) =>
  new Date(now.getTime() - mins * 60_000).toISOString();

const defaultCategories: CategoryRecord[] = [];
const seedIngredients: Ingredient[] = [];
const seedItems: MenuItem[] = [];
const seedPromos: PromoRecord[] = [];
const seedPurchases: SupplierPurchase[] = [];
const defaultStaff: StaffMember[] = [];
const seedConsignments: ConsignmentRecord[] = [];
const seedStockLogs: StockLogEntry[] = [];
const seedTransactions: Transaction[] = [];

const today = todayIsoDate();
void today;

export function normalizeLoadedState(saved: AppState): AppState {
  const defaultWidth = saved.settings?.defaultPaperWidth || '58mm';
  const savedIngredients = Array.isArray(saved.ingredients) ? saved.ingredients : [];
  const savedItems = Array.isArray(saved.items) ? saved.items : [];
  const savedHeldBills = Array.isArray(saved.heldBills) ? saved.heldBills : [];
  const savedTransactions = Array.isArray(saved.transactions) ? saved.transactions : [];

  return {
    ...saved,
    categories: Array.isArray(saved.categories) ? saved.categories : defaultCategories,
    promos: Array.isArray(saved.promos) ? saved.promos : [],
    staff: (Array.isArray(saved.staff) ? saved.staff : defaultStaff).map((member) => {
      const demoEnabled = saved.settings?.demoModeEnabled === true;
      const demoCred = DEMO_STAFF_CREDENTIALS[member.id];
      if (demoEnabled && demoCred && !member.accessCodeSalt && !member.accessCodeHash) {
        return {
          ...member,
          accessCodeSalt: demoCred.salt,
          accessCodeHash: demoCred.hash,
          isDemoCode: true,
        };
      }
      return member;
    }),
    consignments: Array.isArray(saved.consignments) ? saved.consignments : [],
    financeEntries: Array.isArray(saved.financeEntries) ? saved.financeEntries : [],
    supplierPurchases: Array.isArray(saved.supplierPurchases) ? saved.supplierPurchases : [],
    stockLogs: Array.isArray(saved.stockLogs) ? saved.stockLogs : [],
    ingredients: savedIngredients.map((ing) => ({
      ...ing,
      latest_cost_per_unit:
        typeof ing.latest_cost_per_unit === 'number'
          ? ing.latest_cost_per_unit
          : ing.avg_cost_per_unit,
      prev_cost_per_unit:
        typeof ing.prev_cost_per_unit === 'number'
          ? ing.prev_cost_per_unit
          : ing.avg_cost_per_unit,
    })),
    items: savedItems.map((item) => ({
      ...item,
      channel_pricing: item.channel_pricing || defaultChannelPricing(20),
      batch_stock: typeof item.batch_stock === 'number' ? item.batch_stock : 0,
      bundle_items: item.bundle_items || [],
      latest_cost_per_unit:
        typeof item.latest_cost_per_unit === 'number'
          ? item.latest_cost_per_unit
          : item.avg_cost_per_unit,
      prev_cost_per_unit:
        typeof item.prev_cost_per_unit === 'number'
          ? item.prev_cost_per_unit
          : item.avg_cost_per_unit,
      taxMode: item.taxMode,
    })),
    shifts: (Array.isArray(saved.shifts) ? saved.shifts : []).map((sh) => ({
      ...sh,
      needsReview:
        typeof sh.needsReview === 'boolean'
          ? sh.needsReview
          : Boolean(
              sh.status === 'closed' &&
                (sh.cashDiff || 0) !== 0 &&
                !sh.diffApprovedByOwner &&
                !sh.reviewedAt
            ),
      reviewStatus:
        sh.reviewStatus ||
        (sh.status === 'closed'
          ? (sh.cashDiff || 0) === 0
            ? 'OK'
            : sh.diffApprovedByOwner || sh.reviewedAt
              ? 'SUDAH DIREVIEW'
              : 'SELISIH / PERLU REVIEW'
          : undefined),
    })),
    heldBills: savedHeldBills.map((bill) => ({
      ...bill,
      channel: bill.channel || 'offline',
    })),
    transactions: savedTransactions.map((tx) => ({
      ...tx,
      channel: tx.channel || 'offline',
    })),
    auditLogs: Array.isArray(saved.auditLogs) ? saved.auditLogs : [],
    cashMovements: Array.isArray(saved.cashMovements) ? saved.cashMovements : [],
    orderSequence: typeof saved.orderSequence === 'number' ? saved.orderSequence : 1,
    settings: {
      ...saved.settings,
      tenantId: saved.settings?.tenantId || 'irama-kopi',
      outletName: saved.settings?.outletName || 'Irama Kopi',
      costMethod: saved.settings?.costMethod || 'latest',
      themeAccent: saved.settings?.themeAccent || '#1B4332',
      themeBg: saved.settings?.themeBg || '#F6F7F5',
      taxEnabled:
        typeof saved.settings?.taxEnabled === 'boolean' ? saved.settings.taxEnabled : true,
      taxName: saved.settings?.taxName || 'PB1',
      taxRatePct:
        typeof saved.settings?.taxRatePct === 'number' ? saved.settings.taxRatePct : 10,
      taxInclusive: Boolean(saved.settings?.taxInclusive),
      ownerAutoLockMinutes:
        typeof saved.settings?.ownerAutoLockMinutes === 'number'
          ? saved.settings.ownerAutoLockMinutes
          : 15,
      targetMarginPct:
        typeof saved.settings?.targetMarginPct === 'number' &&
        saved.settings.targetMarginPct > 0
          ? saved.settings.targetMarginPct
          : 65,
      shiftDiffTolerance:
        typeof saved.settings?.shiftDiffTolerance === 'number'
          ? saved.settings.shiftDiffTolerance
          : 0,
      demoModeEnabled: saved.settings?.demoModeEnabled === true,
      printers: saved.settings?.printers || {
        customer: {
          enabled: true,
          paperWidth: defaultWidth,
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Kasir · Bluetooth RawBT',
        },
        kitchen: {
          enabled: true,
          paperWidth: defaultWidth,
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Dapur · Bluetooth RawBT',
        },
        bar: {
          enabled: true,
          paperWidth: defaultWidth,
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Bar · Bluetooth RawBT',
        },
      },
    },
  };
}

export function createInitialState(): AppState {
  void isoMinutesAgo;
  return {
    categories: defaultCategories,
    ingredients: seedIngredients,
    items: seedItems,
    promos: seedPromos,
    staff: defaultStaff,
    consignments: seedConsignments,
    heldBills: [],
    transactions: seedTransactions,
    cashMovements: [],
    financeEntries: [],
    supplierPurchases: seedPurchases,
    stockLogs: seedStockLogs,
    shifts: [],
    auditLogs: [],
    settings: {
      tenantId: 'irama-kopi',
      outletName: 'Irama Kopi',
      outletAddress: '',
      outletPhone: '',
      receiptFooter: '',
      defaultPaperWidth: '58mm',
      cashierName: '',
      costMethod: 'latest',
      ownerAutoLockMinutes: 15,
      targetMarginPct: 65,
      shiftDiffTolerance: 0,
      themeAccent: '#1B4332',
      themeBg: '#F6F7F5',
      taxEnabled: true,
      taxName: 'PB1',
      taxRatePct: 10,
      taxInclusive: false,
      demoModeEnabled: false,
      printers: {
        customer: {
          enabled: true,
          paperWidth: '58mm',
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Kasir · Bluetooth RawBT',
        },
        kitchen: {
          enabled: true,
          paperWidth: '58mm',
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Dapur · Bluetooth RawBT',
        },
        bar: {
          enabled: true,
          paperWidth: '58mm',
          method: 'rawbt',
          connected: true,
          connectionLabel: 'Printer Bar · Bluetooth RawBT',
        },
      },
    },
    orderSequence: 1,
  };
}

