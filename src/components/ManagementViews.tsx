import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  FlaskConical,
  Layers,
  Minus,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppState,
  BundleComponent,
  CategoryRecord,
  CostMethod,
  Ingredient,
  MenuItem,
  PromoRecord,
  RecipeComponent,
  SalesChannel,
  SidebarRoute,
  TaxMode,
} from '../lib/types';
import {
  SALES_CHANNELS,
  calculateAvailablePortions,
  calculateBundleNormalPrice,
  calculateItemHpp,
  calculateRawPortions,
  calculateRecommendedPrice,
  classifyAnyMenuItem,
  classifyStock,
  formatRupiah,
  formatThousandsInput,
  getChannelPrice,
  getStockRowStyle,
  parseCurrencyInput,
  parseNumericInput,
  resolveItemTaxMode,
  sortByStockPriority,
  sortMenuItemsByPriority,
  taxModeLabel,
  todayIsoDate,
} from '../lib/format';
import {
  calculatePurchasePreview,
  getDefaultConversionFactor,
  getPurchaseUnitOptions,
} from '../lib/stock';
import { MenuPhotoField } from './MenuPhotoField';
import { MenuThumbnail } from './MenuThumbnail';

const safeTrim = (v: unknown): string => String(v ?? '').trim();
const safeLower = (v: unknown): string => String(v ?? '').toLowerCase();

export type AdjustStockMode = 'add' | 'subtract' | 'set';

export interface AdjustIngredientPayload {
  id: string;
  mode: AdjustStockMode;
  deltaQty: number;
  nextStock: number;
  name: string;
  sku: string;
  unit: string;
  min_stock: number;
  avg_cost_per_unit: number;
  reason: string;
}

export interface ManagementHandlers {
  onOpenPriceEditor: (itemId: string) => void;
  onAddIngredient: (payload: {
    name: string;
    unit: string;
    stock: number;
    min_stock: number;
    avg_cost_per_unit: number;
  }) => void;
  onAdjustIngredient?: (payload: AdjustIngredientPayload) => void;
  onRestockIngredient: (
    ingredientId: string,
    addQty: number,
    unitCost: number,
    note?: string,
    costMethod?: CostMethod,
    inputUnit?: string,
    conversionFactor?: number
  ) => void;
  onUpdateIngredientMinStock: (ingredientId: string, minStock: number) => void;
  onDeleteIngredient: (ingredientId: string) => void;
  onSaveFinishedItem: (payload: {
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
    has_drink_modifiers?: boolean;
    imageUrl?: string;
  }) => void;
  onRestockFinishedItem: (
    itemId: string,
    addQty: number,
    unitCost: number,
    note?: string,
    costMethod?: CostMethod,
    inputUnit?: string,
    conversionFactor?: number
  ) => void;
  onUpdateItemMinStock: (itemId: string, minStock: number) => void;
  onDeleteItem: (itemId: string) => void;
  onSaveCategory: (payload: { id?: string; name: string; slug: string }) => void;
  onDeleteCategory: (id: string) => void;
  onSaveRecipeItem: (payload: {
    id?: string;
    name: string;
    category: string;
    station: 'kitchen' | 'bar';
    unit: string;
    sell_price: number;
    has_drink_modifiers: boolean;
    recipe: RecipeComponent[];
    imageUrl?: string;
  }) => void;
  onProduceBatch: (itemId: string, qty: number, note?: string) => { ok: boolean; error?: string };
  onSaveBundleItem: (payload: {
    id?: string;
    name: string;
    category: string;
    station: 'kitchen' | 'bar';
    pricingMode: 'fixed' | 'discount_pct';
    fixedPrice: number;
    discountPct: number;
    bundle_items: BundleComponent[];
    imageUrl?: string;
  }) => void;
  onSavePromo: (payload: Omit<PromoRecord, 'id' | 'createdAt'> & { id?: string }) => void;
  onTogglePromo: (id: string) => void;
  onDeletePromo: (id: string) => void;
  onSubmitOpname: (
    entries: {
      targetType: 'ingredient' | 'finished';
      targetId: string;
      physicalStock: number;
      note: string;
    }[]
  ) => void;
  onImportCsvRows?: (
    kind: 'items' | 'ingredients',
    rows: Record<string, string>[]
  ) => { imported: number; updated: number; skipped: number; message?: string };
}

interface ManagementViewsProps {
  route: Extract<
    SidebarRoute,
    | 'mgmt_items'
    | 'mgmt_categories'
    | 'mgmt_stock'
    | 'mgmt_opname'
    | 'mgmt_recipes'
    | 'mgmt_bundles'
    | 'mgmt_promos'
  >;
  state: AppState;
  handlers: ManagementHandlers;
}

const channelBadgeText = (item: MenuItem, ch: 'grabfood' | 'gofood' | 'shopeefood') => {
  const rule = item.channel_pricing?.[ch];
  if (!rule) return '+0%';
  return rule.mode === 'manual' ? 'Manual' : `+${rule.markupPct}%`;
};

function parseSimpleCsv(text: string): Record<string, string>[] {
  const lines = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => safeTrim(l))
    .filter(Boolean);
  if (lines.length < 2) return [];
  const splitRow = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = !quoted;
        }
      } else if (ch === ',' && !quoted) {
        out.push(safeTrim(cur));
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(safeTrim(cur));
    return out;
  };
  const headers = splitRow(lines[0]).map((h) => safeLower(h));
  return lines.slice(1).map((line) => {
    const cols = splitRow(line);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });
    return row;
  });
}

function downloadCsvTemplate(kind: 'items' | 'ingredients') {
  const csv =
    kind === 'items'
      ? [
          'sku,name,category,station,unit,sell_price,stock,min_stock,avg_cost_per_unit,barcode',
          'BRG-101,Air Mineral 600ml,air,bar,pcs,5000,24,6,3000,',
          'BRG-102,Keripik Singkong,snack,kitchen,pcs,12000,15,5,7000,',
        ].join('\n')
      : [
          'sku,name,unit,stock,min_stock,avg_cost_per_unit',
          'BHN-201,Gula Pasir,g,5000,1000,16',
          'BHN-202,Cup 14oz + Lid,pcs,200,50,750',
        ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = kind === 'items' ? 'template_barang_jasa.csv' : 'template_stok_bahan.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const CsvImportToolbar: React.FC<{
  kind: 'items' | 'ingredients';
  onImportFile: (file: File) => void;
}> = ({ kind, onImportFile }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="inline-flex items-center gap-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportFile(f);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => downloadCsvTemplate(kind)}
        className="min-h-[40px] px-3 rounded-xl border border-[#D4D8D1] bg-white text-[#141715] text-[12px] font-semibold flex items-center gap-1.5 hover:bg-[#F6F7F5]"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Template CSV</span>
      </button>
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="min-h-[40px] px-3 rounded-xl border border-[#1B4332]/30 bg-[#F0FDF4] text-[#1B4332] text-[12px] font-semibold flex items-center gap-1.5 hover:bg-[#DCFCE7]"
      >
        <Upload className="w-3.5 h-3.5" />
        <span>Impor CSV</span>
      </button>
    </div>
  );
};

const RecipeIngredientSearchBox: React.FC<{
  ingredients: Ingredient[];
  selectedId: string;
  onSelect: (ingredientId: string) => void;
}> = ({ ingredients, selectedId, onSelect }) => {
  const selected = useMemo(
    () => ingredients.find((i) => i.id === selectedId) || null,
    [ingredients, selectedId]
  );
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const matches = useMemo(() => {
    const q = safeLower(safeTrim(query));
    const list = q
      ? ingredients.filter(
          (i) =>
            safeLower(i.name).includes(q) ||
            safeLower(i.sku).includes(q) ||
            safeLower(i.unit).includes(q)
        )
      : ingredients;
    return list.slice(0, 10);
  }, [ingredients, query]);

  return (
    <div className="relative flex-1 min-w-0">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-[#565E59] absolute left-2.5 pointer-events-none" />
        <input
          type="text"
          value={open ? query : selected ? `${selected.name} (${selected.unit})` : ''}
          onFocus={() => {
            setQuery('');
            setOpen(true);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 160);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Cari bahan / SKU / satuan..."
          className="w-full h-10 pl-8 pr-8 rounded-xl border border-[#D4D8D1] bg-white text-[12px] text-[#141715] focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
        />
        {(selected || query) && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('');
              setOpen(true);
            }}
            aria-label="Cari ulang bahan"
            className="absolute right-2 p-1 text-[#565E59] hover:text-[#141715] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {open && (
        <div className="absolute z-40 mt-1 w-full rounded-xl border border-[#E4E6E2] bg-white shadow-lg max-h-56 overflow-y-auto divide-y divide-[#F0F1EE]">
          {matches.length === 0 ? (
            <div className="px-3 py-2.5 text-[12px] text-[#565E59]">Bahan tidak ditemukan.</div>
          ) : (
            matches.map((ig) => (
              <button
                key={ig.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSelect(ig.id);
                  setQuery('');
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left hover:bg-[#F6F7F5] flex items-center justify-between gap-2 cursor-pointer ${
                  ig.id === selectedId ? 'bg-[#F0FDF4]' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#141715] truncate">{ig.name}</div>
                  <div className="text-[10px] text-[#565E59] tabular-nums">
                    {ig.sku ? `${ig.sku} · ` : ''}
                    {ig.unit} · Stok {ig.stock}
                  </div>
                </div>
                <span className="text-[10px] font-semibold text-[#1B4332] tabular-nums shrink-0">
                  {formatRupiah(ig.avg_cost_per_unit)}/{ig.unit}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export const ManagementViews: React.FC<ManagementViewsProps> = ({ route, state, handlers }) => {
  const safeItems = Array.isArray(state?.items) ? state.items : [];
  const safeIngredients = Array.isArray(state?.ingredients) ? state.ingredients : [];
  const safeCategories = Array.isArray(state?.categories) ? state.categories : [];
  const safePromos = Array.isArray(state?.promos) ? state.promos : [];

  const [search, setSearch] = useState('');
  const [toast, setToast] = useState('');

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemBarcode, setItemBarcode] = useState('');
  const [itemCategory, setItemCategory] = useState(safeCategories[0]?.slug || 'air');
  const [itemStation, setItemStation] = useState<'kitchen' | 'bar'>('bar');
  const [itemUnit, setItemUnit] = useState('pcs');
  const [itemPrice, setItemPrice] = useState('');
  const [itemStock, setItemStock] = useState('');
  const [itemMinStock, setItemMinStock] = useState('');
  const [itemCost, setItemCost] = useState('');
  const [itemTaxMode, setItemTaxMode] = useState<TaxMode>('exempt');
  const [itemImageUrl, setItemImageUrl] = useState('');

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryRecord | null>(null);
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');

  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState('g');
  const [ingStock, setIngStock] = useState('');
  const [ingMinStock, setIngMinStock] = useState('');
  const [ingCost, setIngCost] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<Ingredient | null>(null);
  const [adjustMode, setAdjustMode] = useState<AdjustStockMode>('add');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustName, setAdjustName] = useState('');
  const [adjustSku, setAdjustSku] = useState('');
  const [adjustUnit, setAdjustUnit] = useState('');
  const [adjustMinStock, setAdjustMinStock] = useState('');
  const [adjustCost, setAdjustCost] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustError, setAdjustError] = useState('');

  const [restockTarget, setRestockTarget] = useState<{
    type: 'ingredient' | 'finished';
    id: string;
    name: string;
    unit: string;
    oldQty: number;
    oldAvgCost: number;
    oldUnitCost: number;
  } | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockUnit, setRestockUnit] = useState('');
  const [restockConv, setRestockConv] = useState('1');
  const [restockUnitPrice, setRestockUnitPrice] = useState('');
  const [restockCostMethod, setRestockCostMethod] = useState<CostMethod>(state.settings.costMethod);
  const [restockNote, setRestockNote] = useState('');

  const [minStockTarget, setMinStockTarget] = useState<{
    type: 'ingredient' | 'finished';
    id: string;
    name: string;
    current: number;
    unit: string;
  } | null>(null);
  const [minStockInput, setMinStockInput] = useState('');

  const [recipeModalOpen, setRecipeModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<MenuItem | null>(null);
  const [recName, setRecName] = useState('');
  const [recCategory, setRecCategory] = useState(safeCategories[0]?.slug || 'eskop');
  const [recStation, setRecStation] = useState<'kitchen' | 'bar'>('bar');
  const [recUnit, setRecUnit] = useState('cup');
  const [recPrice, setRecPrice] = useState('');
  const [recDrinkMod, setRecDrinkMod] = useState(true);
  const [recLines, setRecLines] = useState<{ ingredientId: string; qty: string }[]>([]);
  const [recImageUrl, setRecImageUrl] = useState('');

  const [produceTarget, setProduceTarget] = useState<MenuItem | null>(null);
  const [produceQty, setProduceQty] = useState('');
  const [produceNote, setProduceNote] = useState('');
  const [produceError, setProduceError] = useState('');

  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [editingBundle, setEditingBundle] = useState<MenuItem | null>(null);
  const [bndName, setBndName] = useState('');
  const [bndCategory, setBndCategory] = useState(safeCategories[0]?.slug || 'food');
  const [bndStation, setBndStation] = useState<'kitchen' | 'bar'>('kitchen');
  const [bndMode, setBndMode] = useState<'fixed' | 'discount_pct'>('fixed');
  const [bndFixedPrice, setBndFixedPrice] = useState('');
  const [bndDiscountPct, setBndDiscountPct] = useState('');
  const [bndLines, setBndLines] = useState<{ itemId: string; qty: string }[]>([]);
  const [bndImageUrl, setBndImageUrl] = useState('');

  const [promoModalOpen, setPromoModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<PromoRecord | null>(null);
  const [prmName, setPrmName] = useState('');
  const [prmCode, setPrmCode] = useState('');
  const [prmPct, setPrmPct] = useState('');
  const [prmTarget, setPrmTarget] = useState<string>('all');
  const [prmTargetMode, setPrmTargetMode] = useState<'all' | 'single' | 'multi'>('all');
  const [prmTargetIds, setPrmTargetIds] = useState<string[]>([]);
  const [prmMenuSearch, setPrmMenuSearch] = useState('');
  const [prmChannels, setPrmChannels] = useState<SalesChannel[]>(['offline']);
  const [prmStart, setPrmStart] = useState(todayIsoDate());
  const [prmEnd, setPrmEnd] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  });

  const [opnameValues, setOpnameValues] = useState<Record<string, string>>({});
  const [opnameNote, setOpnameNote] = useState('');

  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'item' | 'ingredient' | 'category' | 'promo';
    id: string;
    label: string;
    warning?: string;
  } | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const handleImportCsvFile = async (kind: 'items' | 'ingredients', file: File) => {
    const text = await file.text();
    const rows = parseSimpleCsv(text);
    if (rows.length === 0) {
      flash('File CSV kosong atau tidak memiliki baris data.');
      return;
    }
    if (handlers.onImportCsvRows) {
      const res = handlers.onImportCsvRows(kind, rows);
      flash(
        res.message ||
          `Impor ${kind === 'items' ? 'Barang/Jasa' : 'Stok Bahan'}: ${res.imported} baru, ${res.updated} update, ${res.skipped} dilewati.`
      );
      return;
    }
    if (kind === 'ingredients') {
      let count = 0;
      rows.forEach((r) => {
        const name = safeTrim(r.name || r.nama);
        if (!name) return;
        handlers.onAddIngredient({
          name,
          unit: safeTrim(r.unit || r.satuan) || 'g',
          stock: Math.max(0, Number(r.stock || r.stok || 0) || 0),
          min_stock: Math.max(0, Number(r.min_stock || r.min || 0) || 0),
          avg_cost_per_unit: Math.max(0, Number(r.avg_cost_per_unit || r.hpp || 0) || 0),
        });
        count += 1;
      });
      flash(`Impor ${count} bahan baku selesai.`);
    } else {
      let count = 0;
      rows.forEach((r) => {
        const name = safeTrim(r.name || r.nama);
        if (!name) return;
        handlers.onSaveFinishedItem({
          name,
          sku: safeTrim(r.sku) || `IMP-${Date.now().toString().slice(-4)}`,
          barcode: safeTrim(r.barcode),
          category: safeTrim(r.category || r.kategori) || safeCategories[0]?.slug || 'air',
          station: r.station === 'kitchen' ? 'kitchen' : 'bar',
          unit: safeTrim(r.unit || r.satuan) || 'pcs',
          sell_price: Math.max(0, Number(r.sell_price || r.harga || 0) || 0),
          stock: Math.max(0, Number(r.stock || r.stok || 0) || 0),
          min_stock: Math.max(0, Number(r.min_stock || r.min || 0) || 0),
          avg_cost_per_unit: Math.max(0, Number(r.avg_cost_per_unit || r.hpp || 0) || 0),
        });
        count += 1;
      });
      flash(`Impor ${count} barang jadi selesai.`);
    }
  };

  const openAdjustIngredientModal = (ing: Ingredient, mode: AdjustStockMode = 'add') => {
    setAdjustTarget(ing);
    setAdjustMode(mode);
    setAdjustAmount(mode === 'set' ? String(ing.stock ?? 0) : '');
    setAdjustName(String(ing.name ?? ''));
    setAdjustSku(String(ing.sku ?? ''));
    setAdjustUnit(String(ing.unit ?? ''));
    setAdjustMinStock(String(ing.min_stock ?? 0));
    setAdjustCost(String(ing.avg_cost_per_unit ?? 0));
    setAdjustReason('');
    setAdjustError('');
  };

  const q = safeLower(safeTrim(search));
  const sortedAllItems = useMemo(() => {
    const list = q
      ? safeItems.filter(
          (i) =>
            safeLower(i.name).includes(q) ||
            safeLower(i.sku).includes(q) ||
            safeLower(i.category).includes(q)
        )
      : safeItems;
    return sortMenuItemsByPriority(list, safeItems, safeIngredients);
  }, [safeItems, safeIngredients, q]);

  const sortedIngredients = useMemo(() => {
    const list = q
      ? safeIngredients.filter(
          (i) => safeLower(i.name).includes(q) || safeLower(i.sku).includes(q)
        )
      : safeIngredients;
    return sortByStockPriority(list);
  }, [safeIngredients, q]);

  const recipeItems = useMemo(
    () => sortedAllItems.filter((i) => i.stock_type === 'recipe'),
    [sortedAllItems]
  );
  const bundleItems = useMemo(
    () => sortedAllItems.filter((i) => i.stock_type === 'bundle'),
    [sortedAllItems]
  );
  const nonBundleItems = useMemo(
    () => safeItems.filter((i) => i.stock_type !== 'bundle'),
    [safeItems]
  );

  const uniqueIngredients = useMemo(() => {
    const seen = new Set<string>();
    return safeIngredients.filter((ig) => {
      if (seen.has(ig.id)) return false;
      seen.add(ig.id);
      return true;
    });
  }, [safeIngredients]);

  const openFinishedModal = (item?: MenuItem) => {
    if (item) {
      setEditingItem(item);
      setItemName(String(item.name ?? ''));
      setItemSku(String(item.sku ?? ''));
      setItemBarcode(String(item.barcode ?? ''));
      setItemCategory(String(item.category ?? safeCategories[0]?.slug ?? 'air'));
      setItemStation(item.station || 'bar');
      setItemUnit(String(item.unit ?? 'pcs'));
      setItemPrice('');
      setItemStock('');
      setItemMinStock('');
      setItemCost('');
      setItemTaxMode(resolveItemTaxMode(item, state.settings));
      setItemImageUrl(String(item.imageUrl ?? ''));
    } else {
      setEditingItem(null);
      setItemName('');
      setItemSku('');
      setItemBarcode('');
      setItemCategory(safeCategories[0]?.slug || 'air');
      setItemStation('bar');
      setItemUnit('pcs');
      setItemPrice('');
      setItemStock('');
      setItemMinStock('');
      setItemCost('');
      setItemTaxMode(resolveItemTaxMode(undefined, state.settings));
      setItemImageUrl('');
    }
    setItemModalOpen(true);
  };

  const openRecipeModal = (item?: MenuItem) => {
    if (item) {
      setEditingRecipe(item);
      setRecName(String(item.name ?? ''));
      setRecCategory(String(item.category ?? safeCategories[0]?.slug ?? 'eskop'));
      setRecStation(item.station || 'bar');
      setRecUnit(String(item.unit ?? 'cup'));
      setRecPrice('');
      setRecDrinkMod(Boolean(item.has_drink_modifiers));
      setRecLines(
        (Array.isArray(item.recipe) ? item.recipe : []).map((r) => ({
          ingredientId: r.ingredientId,
          qty: String(r.qty ?? ''),
        }))
      );
      setRecImageUrl(String(item.imageUrl ?? ''));
    } else {
      setEditingRecipe(null);
      setRecName('');
      setRecCategory(
        safeCategories.find((c) => c.slug === 'eskop')?.slug || safeCategories[0]?.slug || 'eskop'
      );
      setRecStation('bar');
      setRecUnit('cup');
      setRecPrice('');
      setRecDrinkMod(true);
      setRecLines(
        uniqueIngredients[0] ? [{ ingredientId: uniqueIngredients[0].id, qty: '' }] : []
      );
      setRecImageUrl('');
    }
    setRecipeModalOpen(true);
  };

  const openBundleModal = (item?: MenuItem) => {
    if (item) {
      setEditingBundle(item);
      setBndName(String(item.name ?? ''));
      setBndCategory(String(item.category ?? safeCategories[0]?.slug ?? 'food'));
      setBndStation(item.station || 'kitchen');
      setBndMode(item.bundle_pricing_mode || 'fixed');
      setBndFixedPrice('');
      setBndDiscountPct('');
      setBndLines(
        (Array.isArray(item.bundle_items) ? item.bundle_items : []).map((b) => ({
          itemId: b.itemId,
          qty: String(b.qty ?? '1'),
        }))
      );
      setBndImageUrl(String(item.imageUrl ?? ''));
    } else {
      setEditingBundle(null);
      setBndName('');
      setBndCategory(
        safeCategories.find((c) => c.slug === 'food')?.slug || safeCategories[0]?.slug || 'food'
      );
      setBndStation('kitchen');
      setBndMode('discount_pct');
      setBndFixedPrice('');
      setBndDiscountPct('');
      setBndLines(nonBundleItems[0] ? [{ itemId: nonBundleItems[0].id, qty: '1' }] : []);
      setBndImageUrl('');
    }
    setBundleModalOpen(true);
  };

  const openPromoModal = (promo?: PromoRecord) => {
    setPrmMenuSearch('');
    if (promo) {
      setEditingPromo(promo);
      setPrmName(String(promo.name ?? ''));
      setPrmCode(String(promo.code ?? ''));
      setPrmPct('');
      setPrmTarget(promo.targetItemId || 'all');
      if (promo.targetItemId === 'all') {
        setPrmTargetMode('all');
        setPrmTargetIds([]);
      } else if (Array.isArray(promo.targetItemIds) && promo.targetItemIds.length > 1) {
        setPrmTargetMode('multi');
        setPrmTargetIds([...promo.targetItemIds]);
      } else {
        const singleId = promo.targetItemIds?.[0] || promo.targetItemId;
        setPrmTargetMode('single');
        setPrmTarget(singleId);
        setPrmTargetIds([singleId]);
      }
      setPrmChannels(Array.isArray(promo.channels) ? [...promo.channels] : ['offline']);
      setPrmStart(promo.startDate || todayIsoDate());
      setPrmEnd(promo.endDate || todayIsoDate());
    } else {
      setEditingPromo(null);
      setPrmName('');
      setPrmCode('');
      setPrmPct('');
      setPrmTargetMode('all');
      setPrmTarget('all');
      setPrmTargetIds([]);
      setPrmChannels(['offline']);
      setPrmStart(todayIsoDate());
      const d = new Date();
      d.setDate(d.getDate() + 14);
      setPrmEnd(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`
      );
    }
    setPromoModalOpen(true);
  };

  const recPreviewHpp = recLines.reduce((sum, l) => {
    const ing = safeIngredients.find((i) => i.id === l.ingredientId);
    return sum + (ing ? ing.avg_cost_per_unit * parseNumericInput(l.qty) : 0);
  }, 0);

  const bndNormalTotal = bndLines.reduce((sum, l) => {
    const child = safeItems.find((i) => i.id === l.itemId);
    return sum + (child ? child.sell_price * parseNumericInput(l.qty) : 0);
  }, 0);

  const bndHppTotal = bndLines.reduce((sum, l) => {
    const child = safeItems.find((i) => i.id === l.itemId);
    if (!child) return sum;
    return sum + calculateItemHpp(child, safeItems, safeIngredients) * parseNumericInput(l.qty);
  }, 0);

  const renderSearchBar = (placeholder: string, rightNode?: React.ReactNode) => (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="w-4 h-4 text-[#565E59] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={placeholder}
          className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-[#E4E6E2] text-[13px] text-[#141715] focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
        />
      </div>
      {rightNode}
    </div>
  );

  const getPromoWarnings = (p: {
    discountPct: number;
    targetItemId: string;
    targetItemIds?: string[];
    channels: SalesChannel[];
  }): string[] => {
    const warnings: string[] = [];
    const targets =
      p.targetItemId === 'all'
        ? safeItems
        : Array.isArray(p.targetItemIds) && p.targetItemIds.length > 0
          ? safeItems.filter((i) => p.targetItemIds!.includes(i.id))
          : safeItems.filter((i) => i.id === p.targetItemId);
    for (const item of targets) {
      const hpp = calculateItemHpp(item, safeItems, safeIngredients);
      for (const ch of p.channels) {
        const chPrice = getChannelPrice(item, ch);
        const promoPrice = Math.round(chPrice * (1 - p.discountPct / 100));
        if (promoPrice < hpp) {
          warnings.push(`${item.name} (${ch}): ${formatRupiah(promoPrice)} < HPP ${formatRupiah(hpp)}`);
        }
      }
    }
    return warnings;
  };

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-6xl mx-auto pb-16">
      {toast && (
        <div className="fixed top-4 right-4 z-[80] bg-[#1B4332] text-white px-4 py-2.5 rounded-xl text-[13px] font-semibold shadow-lg">
          {toast}
        </div>
      )}

      {route === 'mgmt_items' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Barang &amp; Jasa</h2>
              <p className="text-[12px] text-[#565E59]">
                Daftar menu, barang jadi, dan harga 4 channel (Offline, GrabFood, GoFood, ShopeeFood).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CsvImportToolbar kind="items" onImportFile={(f) => handleImportCsvFile('items', f)} />
              <button
                type="button"
                onClick={() => openFinishedModal()}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Barang</span>
              </button>
            </div>
          </div>
          {renderSearchBar('Cari nama, SKU, atau kategori...')}
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#F6F7F5] text-[11px] uppercase tracking-wider text-[#565E59]">
                    <th className="py-3 px-4">Item</th>
                    <th className="py-3 px-3">Tipe</th>
                    <th className="py-3 px-3 text-right">HPP</th>
                    <th className="py-3 px-3 text-right">Offline</th>
                    <th className="py-3 px-3 text-center">Grab/Go/Shopee</th>
                    <th className="py-3 px-3 text-center">Stok</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]">
                  {sortedAllItems.map((item) => {
                    const hpp = calculateItemHpp(item, safeItems, safeIngredients);
                    const portions = calculateAvailablePortions(item, safeItems, safeIngredients);
                    const cls = classifyAnyMenuItem(item, safeItems, safeIngredients);
                    return (
                      <tr key={item.id} className={`hover:bg-[#F6F7F5]/60 ${getStockRowStyle(cls)}`}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <MenuThumbnail item={item} size="sm" />
                            <div>
                              <div className="font-semibold text-[#141715]">{item.name}</div>
                              <div className="text-[11px] text-[#565E59]">
                                {item.sku} · {item.category} · {item.station}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F6F7F5] border border-[#E4E6E2]">
                            {item.stock_type}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#565E59]">{formatRupiah(hpp)}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-bold">{formatRupiah(item.sell_price)}</td>
                        <td className="py-3 px-3 text-center text-[11px] text-[#565E59] tabular-nums">
                          {channelBadgeText(item, 'grabfood')} / {channelBadgeText(item, 'gofood')} /{' '}
                          {channelBadgeText(item, 'shopeefood')}
                        </td>
                        <td className="py-3 px-3 text-center tabular-nums font-semibold">
                          {portions} {item.unit}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handlers.onOpenPriceEditor(item.id)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4D8D1] text-[11px] font-semibold hover:bg-[#F6F7F5]"
                            >
                              Harga 4 Ch
                            </button>
                            {item.stock_type === 'finished' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRestockTarget({
                                      type: 'finished',
                                      id: item.id,
                                      name: item.name,
                                      unit: item.unit,
                                      oldQty: item.stock,
                                      oldAvgCost: item.avg_cost_per_unit,
                                      oldUnitCost: item.last_unit_cost || item.avg_cost_per_unit,
                                    });
                                    setRestockQty('');
                                    setRestockUnit(item.unit);
                                    setRestockConv('1');
                                    setRestockUnitPrice('');
                                    setRestockCostMethod(state.settings.costMethod);
                                    setRestockNote('');
                                  }}
                                  className="p-1.5 rounded-lg border border-[#D4D8D1] text-[#1B4332] hover:bg-[#F0FDF4]"
                                  title="Restok"
                                >
                                  <PackagePlus className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openFinishedModal(item)}
                                  className="p-1.5 rounded-lg border border-[#D4D8D1] hover:bg-[#F6F7F5]"
                                  title="Edit"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({ kind: 'item', id: item.id, label: item.name })
                              }
                              className="p-1.5 rounded-lg border border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                              title="Hapus"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {route === 'mgmt_categories' && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Kategori Menu</h2>
              <p className="text-[12px] text-[#565E59]">Kelompok kategori untuk POS dan katalog.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingCat(null);
                setCatName('');
                setCatSlug('');
                setCatModalOpen(true);
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Kategori</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {safeCategories.map((cat) => {
              const count = safeItems.filter((i) => i.category === cat.slug).length;
              return (
                <div
                  key={cat.id}
                  className="bg-white rounded-2xl border border-[#E4E6E2] p-4 flex items-center justify-between"
                >
                  <div>
                    <div className="font-bold text-[15px]">{cat.name}</div>
                    <div className="text-[12px] text-[#565E59]">
                      slug: {cat.slug} · {count} item
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(cat);
                        setCatName(String(cat.name ?? ''));
                        setCatSlug(String(cat.slug ?? ''));
                        setCatModalOpen(true);
                      }}
                      className="p-2 rounded-lg border border-[#D4D8D1]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          kind: 'category',
                          id: cat.id,
                          label: cat.name,
                          warning:
                            count > 0
                              ? `${count} item masih memakai kategori ini. Item akan dipindahkan ke kategori lain.`
                              : undefined,
                        })
                      }
                      className="p-2 rounded-lg border border-[#FCA5A5] text-[#991B1B]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {route === 'mgmt_stock' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Stok Bahan Baku</h2>
              <p className="text-[12px] text-[#565E59]">
                Pantau stok kritis, koreksi stok (+/-), restok satuan besar, dan batas minimum.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CsvImportToolbar
                kind="ingredients"
                onImportFile={(f) => handleImportCsvFile('ingredients', f)}
              />
              <button
                type="button"
                onClick={() => {
                  setIngName('');
                  setIngUnit('g');
                  setIngStock('');
                  setIngMinStock('');
                  setIngCost('');
                  setIngModalOpen(true);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Bahan</span>
              </button>
            </div>
          </div>
          {renderSearchBar('Cari bahan baku...')}
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#F6F7F5] text-[11px] uppercase tracking-wider text-[#565E59]">
                    <th className="py-3 px-4">Bahan</th>
                    <th className="py-3 px-3 text-right">Stok</th>
                    <th className="py-3 px-3 text-right">Min</th>
                    <th className="py-3 px-3 text-right">HPP / Satuan</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]">
                  {sortedIngredients.map((ing) => {
                    const status = classifyStock(ing.stock, ing.min_stock);
                    const badge =
                      status === 'empty'
                        ? { label: 'Habis', cls: 'bg-[#FEE2E2] text-[#991B1B]' }
                        : status === 'low'
                          ? { label: 'Menipis', cls: 'bg-[#FEF3C7] text-[#92400E]' }
                          : { label: 'Aman', cls: 'bg-[#DCFCE7] text-[#166534]' };
                    return (
                      <tr key={ing.id} className={getStockRowStyle(status)}>
                        <td className="py-3 px-4 font-semibold">{ing.name}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-bold">
                          {ing.stock} {ing.unit}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#565E59]">
                          {ing.min_stock} {ing.unit}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          {formatRupiah(ing.avg_cost_per_unit)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openAdjustIngredientModal(ing, 'add')}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4D8D1] text-[11px] font-semibold text-[#1B4332] hover:bg-[#F0FDF4] inline-flex items-center gap-1"
                              title="Koreksi / Edit Stok Bahan"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Koreksi</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRestockTarget({
                                  type: 'ingredient',
                                  id: ing.id,
                                  name: ing.name,
                                  unit: ing.unit,
                                  oldQty: ing.stock,
                                  oldAvgCost: ing.avg_cost_per_unit,
                                  oldUnitCost: ing.last_unit_cost || ing.avg_cost_per_unit,
                                });
                                setRestockQty('');
                                const opts = getPurchaseUnitOptions(ing.unit);
                                const defOpt = opts[1] || opts[0];
                                setRestockUnit(defOpt?.unit || ing.unit);
                                setRestockConv(String(defOpt?.factor || 1));
                                setRestockUnitPrice('');
                                setRestockCostMethod(state.settings.costMethod);
                                setRestockNote('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#1B4332] text-white text-[11px] font-semibold"
                            >
                              + Restok
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMinStockTarget({
                                  type: 'ingredient',
                                  id: ing.id,
                                  name: ing.name,
                                  current: ing.min_stock,
                                  unit: ing.unit,
                                });
                                setMinStockInput(String(ing.min_stock));
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4D8D1] text-[11px] font-semibold"
                            >
                              Min
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({ kind: 'ingredient', id: ing.id, label: ing.name })
                              }
                              className="p-1.5 rounded-lg border border-[#FCA5A5] text-[#991B1B]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {route === 'mgmt_opname' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Stok Opname</h2>
              <p className="text-[12px] text-[#565E59]">
                Catat hasil hitung fisik bahan baku dan barang jadi; selisih otomatis tercatat ke jurnal.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const entries = safeIngredients
                  .filter(
                    (ing) =>
                      opnameValues[`ing_${ing.id}`] !== undefined && opnameValues[`ing_${ing.id}`] !== ''
                  )
                  .map((ing) => ({
                    targetType: 'ingredient' as const,
                    targetId: ing.id,
                    physicalStock: Math.max(0, Number(opnameValues[`ing_${ing.id}`]) || 0),
                    note: safeTrim(opnameNote) || 'Stok opname fisik',
                  }));
                if (entries.length === 0) {
                  flash('Isi minimal satu stok fisik terlebih dahulu.');
                  return;
                }
                handlers.onSubmitOpname(entries);
                setOpnameValues({});
                setOpnameNote('');
                flash(`Stok opname ${entries.length} item disimpan.`);
              }}
              className="min-h-[42px] px-5 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold"
            >
              Simpan Hasil Opname
            </button>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
            <label className="block text-[12px] font-semibold text-[#565E59] mb-1">Catatan Opname</label>
            <input
              value={opnameNote}
              onChange={(e) => setOpnameNote(e.target.value)}
              placeholder="Contoh: Opname akhir shift malam oleh kasir"
              className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-[13px]"
            />
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[#E4E6E2] bg-[#F6F7F5] text-[11px] uppercase text-[#565E59]">
                  <th className="py-3 px-4">Bahan Baku</th>
                  <th className="py-3 px-3 text-right">Stok Sistem</th>
                  <th className="py-3 px-3 text-right">Stok Fisik</th>
                  <th className="py-3 px-4 text-right">Selisih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E6E2]">
                {safeIngredients.map((ing) => {
                  const key = `ing_${ing.id}`;
                  const raw = opnameValues[key];
                  const hasVal = raw !== undefined && raw !== '';
                  const phys = hasVal ? Math.max(0, Number(raw) || 0) : ing.stock;
                  const diff = phys - ing.stock;
                  return (
                    <tr key={ing.id}>
                      <td className="py-2.5 px-4 font-semibold">{ing.name}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#565E59]">
                        {ing.stock} {ing.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={raw ?? ''}
                          onChange={(e) => setOpnameValues((prev) => ({ ...prev, [key]: e.target.value }))}
                          placeholder={String(ing.stock)}
                          className="w-28 h-9 px-2.5 rounded-lg border border-[#D4D8D1] text-right tabular-nums"
                        />
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right tabular-nums font-bold ${
                          diff < 0 ? 'text-[#991B1B]' : diff > 0 ? 'text-[#166534]' : 'text-[#565E59]'
                        }`}
                      >
                        {diff > 0 ? `+${diff}` : diff} {ing.unit}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {route === 'mgmt_recipes' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Resep &amp; Batch Produksi</h2>
              <p className="text-[12px] text-[#565E59]">
                Komposisi bahan baku per porsi, estimasi HPP otomatis, dan produksi batch.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openRecipeModal()}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
            >
              <FlaskConical className="w-4 h-4" />
              <span>Buat Menu Racikan</span>
            </button>
          </div>
          {renderSearchBar('Cari menu racikan...')}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {recipeItems.map((item) => {
              const hpp = calculateItemHpp(item, safeItems, safeIngredients);
              const rawPortions = calculateRawPortions(item, safeIngredients);
              const sellPortions = calculateAvailablePortions(item, safeItems, safeIngredients);
              return (
                <div key={item.id} className="bg-white rounded-2xl border border-[#E4E6E2] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <MenuThumbnail item={item} size="md" />
                      <div>
                        <div className="font-bold text-[15px]">{item.name}</div>
                        <div className="text-[12px] text-[#565E59] tabular-nums">
                          HPP {formatRupiah(hpp)} · Jual {formatRupiah(item.sell_price)}
                        </div>
                        <div className="text-[11px] text-[#1B4332] font-semibold tabular-nums">
                          Siap jual: {sellPortions} {item.unit} (Batch bahan: {rawPortions} {item.unit})
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRecipeModal(item)}
                      className="p-2 rounded-lg border border-[#D4D8D1]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-[12px] bg-[#F6F7F5] rounded-xl p-2.5 space-y-1">
                    {(Array.isArray(item.recipe) ? item.recipe : []).map((r, idx) => {
                      const ing = safeIngredients.find((i) => i.id === r.ingredientId);
                      return (
                        <div key={idx} className="flex justify-between tabular-nums">
                          <span>{ing?.name || r.ingredientId}</span>
                          <span className="font-semibold">
                            {r.qty} {ing?.unit || ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setProduceTarget(item);
                        setProduceQty('');
                        setProduceNote('');
                        setProduceError('');
                      }}
                      className="flex-1 min-h-[38px] rounded-xl bg-[#1B4332] text-white text-[12px] font-bold"
                    >
                      Produksi Batch
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({ kind: 'item', id: item.id, label: item.name })
                      }
                      className="min-h-[38px] px-3 rounded-xl border border-[#FCA5A5] text-[#991B1B] text-[12px] font-semibold"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {route === 'mgmt_bundles' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Paket Bundling</h2>
              <p className="text-[12px] text-[#565E59]">
                Gabungkan beberapa menu/barang menjadi 1 paket dengan harga tetap atau diskon %.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openBundleModal()}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
            >
              <Layers className="w-4 h-4" />
              <span>Buat Paket Bundling</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {bundleItems.map((item) => {
              const normal = calculateBundleNormalPrice(item, safeItems);
              const hpp = calculateItemHpp(item, safeItems, safeIngredients);
              return (
                <div key={item.id} className="bg-white rounded-2xl border border-[#E4E6E2] p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <MenuThumbnail item={item} size="md" />
                      <div>
                        <div className="font-bold text-[15px]">{item.name}</div>
                        <div className="text-[12px] text-[#565E59] tabular-nums">
                          Normal {formatRupiah(normal)} → Paket{' '}
                          <strong className="text-[#1B4332]">{formatRupiah(item.sell_price)}</strong>
                        </div>
                        <div className="text-[11px] text-[#565E59] tabular-nums">HPP Paket: {formatRupiah(hpp)}</div>
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => openBundleModal(item)}
                        className="p-2 rounded-lg border border-[#D4D8D1]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({ kind: 'item', id: item.id, label: item.name })
                        }
                        className="p-2 rounded-lg border border-[#FCA5A5] text-[#991B1B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {route === 'mgmt_promos' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[20px] font-bold">Promo &amp; Diskon</h2>
              <p className="text-[12px] text-[#565E59]">
                Atur diskon per channel dengan peringatan otomatis jika harga jatuh di bawah HPP.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openPromoModal()}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-bold flex items-center gap-1.5"
            >
              <Tag className="w-4 h-4" />
              <span>Buat Promo</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {safePromos.map((promo) => {
              const warns = getPromoWarnings(promo);
              const targetNames =
                promo.targetItemId === 'all'
                  ? 'Semua Menu'
                  : Array.isArray(promo.targetItemIds) && promo.targetItemIds.length > 1
                    ? promo.targetItemIds
                        .map((id) => safeItems.find((i) => i.id === id)?.name)
                        .filter(Boolean)
                        .join(', ')
                    : safeItems.find((i) => i.id === (promo.targetItemIds?.[0] || promo.targetItemId))?.name ||
                      promo.targetItemId;
              return (
                <div key={promo.id} className="bg-white rounded-2xl border border-[#E4E6E2] p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[15px]">{promo.name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FEF3C7] text-[#92400E]">
                          -{promo.discountPct}%
                        </span>
                      </div>
                      <div className="text-[12px] text-[#565E59]">
                        Kode: <strong>{promo.code}</strong> · Target: {targetNames}
                      </div>
                      <div className="text-[11px] text-[#565E59]">
                        Channel: {(Array.isArray(promo.channels) ? promo.channels : []).join(', ')} ·{' '}
                        {promo.startDate} s/d {promo.endDate}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlers.onTogglePromo(promo.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold ${
                        promo.active ? 'bg-[#DCFCE7] text-[#166534]' : 'bg-[#F3F4F6] text-[#4B5563]'
                      }`}
                    >
                      {promo.active ? 'Aktif' : 'Nonaktif'}
                    </button>
                  </div>
                  {warns.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#991B1B] space-y-0.5">
                      <div className="font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Peringatan Margin / HPP:
                      </div>
                      {warns.slice(0, 3).map((w, idx) => (
                        <div key={idx}>{w}</div>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openPromoModal(promo)}
                      className="px-3 py-1.5 rounded-lg border border-[#D4D8D1] text-[12px] font-semibold"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({ kind: 'promo', id: promo.id, label: promo.name })
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#FCA5A5] text-[#991B1B] text-[12px] font-semibold"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {itemModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(itemName)) return;
              const resolvedPrice =
                safeTrim(itemPrice) !== '' ? parseCurrencyInput(itemPrice) : editingItem?.sell_price || 0;
              const resolvedStock =
                safeTrim(itemStock) !== '' ? Math.max(0, parseNumericInput(itemStock)) : editingItem?.stock || 0;
              const resolvedMinStock =
                safeTrim(itemMinStock) !== ''
                  ? Math.max(0, parseNumericInput(itemMinStock))
                  : editingItem?.min_stock || 0;
              const resolvedCost =
                safeTrim(itemCost) !== ''
                  ? Math.max(0, parseCurrencyInput(itemCost))
                  : editingItem?.avg_cost_per_unit || 0;
              handlers.onSaveFinishedItem({
                id: editingItem?.id,
                name: safeTrim(itemName),
                sku: safeTrim(itemSku) || `BRG-${Date.now().toString().slice(-4)}`,
                barcode: safeTrim(itemBarcode),
                category: itemCategory,
                station: itemStation,
                unit: safeTrim(itemUnit) || 'pcs',
                sell_price: resolvedPrice,
                taxMode: itemTaxMode,
                stock: resolvedStock,
                min_stock: resolvedMinStock,
                avg_cost_per_unit: resolvedCost,
                imageUrl: safeTrim(itemImageUrl) || undefined,
              });
              setItemModalOpen(false);
              flash(editingItem ? 'Barang diperbarui.' : 'Barang ditambahkan.');
            }}
            className="bg-white w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E4E6E2] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E4E6E2] flex items-center justify-between">
              <h3 className="font-bold text-[16px]">
                {editingItem ? 'Edit Barang Jadi' : '+ Tambah Barang Jadi'}
              </h3>
              <button type="button" onClick={() => setItemModalOpen(false)}>
                <X className="w-4 h-4 text-[#565E59]" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-[13px]">
              <MenuPhotoField
                name={itemName || 'Barang'}
                category={itemCategory}
                stockType="finished"
                value={itemImageUrl}
                onChange={setItemImageUrl}
              />
              <div className="grid grid-cols-2 gap-2.5">
                <div className="col-span-2">
                  <label className="block font-semibold mb-1">Nama Barang</label>
                  <input
                    required
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">SKU</label>
                  <input
                    value={itemSku}
                    onChange={(e) => setItemSku(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Barcode</label>
                  <input
                    value={itemBarcode}
                    onChange={(e) => setItemBarcode(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Kategori</label>
                  <select
                    value={itemCategory}
                    onChange={(e) => setItemCategory(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    {safeCategories.map((c) => (
                      <option key={c.id} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Stasiun</label>
                  <select
                    value={itemStation}
                    onChange={(e) => setItemStation(e.target.value as 'kitchen' | 'bar')}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    <option value="bar">Bar</option>
                    <option value="kitchen">Dapur</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Harga Jual Offline (Rp)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={itemPrice}
                    onChange={(e) => setItemPrice(formatThousandsInput(e.target.value))}
                    placeholder={editingItem ? formatRupiah(editingItem.sell_price) : '0'}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">HPP / Satuan (Rp)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={itemCost}
                    onChange={(e) => setItemCost(formatThousandsInput(e.target.value))}
                    placeholder={editingItem ? formatRupiah(editingItem.avg_cost_per_unit) : '0'}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Stok Awal</label>
                  <input
                    type="number"
                    value={itemStock}
                    onChange={(e) => setItemStock(e.target.value)}
                    placeholder={editingItem ? String(editingItem.stock) : '0'}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Min Stok</label>
                  <input
                    type="number"
                    value={itemMinStock}
                    onChange={(e) => setItemMinStock(e.target.value)}
                    placeholder={editingItem ? String(editingItem.min_stock) : '0'}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Satuan</label>
                  <input
                    value={itemUnit}
                    onChange={(e) => setItemUnit(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Status Pajak</label>
                  <select
                    value={itemTaxMode}
                    onChange={(e) => setItemTaxMode(e.target.value as TaxMode)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    <option value="exempt">{taxModeLabel('exempt')}</option>
                    <option value="include">{taxModeLabel('include')}</option>
                    <option value="exclude">{taxModeLabel('exclude')}</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#E4E6E2] flex gap-2">
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {catModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(catName)) return;
              const slug =
                safeTrim(catSlug) || safeLower(safeTrim(catName)).replace(/[^a-z0-9]+/g, '_');
              handlers.onSaveCategory({ id: editingCat?.id, name: safeTrim(catName), slug });
              setCatModalOpen(false);
              flash('Kategori disimpan.');
            }}
            className="bg-white w-full max-w-sm rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]"
          >
            <h3 className="font-bold text-[16px]">{editingCat ? 'Edit Kategori' : '+ Kategori Baru'}</h3>
            <div>
              <label className="block font-semibold mb-1">Nama Kategori</label>
              <input
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Slug (opsional)</label>
              <input
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
                placeholder="otomatis dari nama"
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {ingModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(ingName)) return;
              handlers.onAddIngredient({
                name: safeTrim(ingName),
                unit: safeTrim(ingUnit) || 'g',
                stock: Math.max(0, parseNumericInput(ingStock)),
                min_stock: Math.max(0, parseNumericInput(ingMinStock)),
                avg_cost_per_unit: Math.max(0, parseCurrencyInput(ingCost)),
              });
              setIngModalOpen(false);
              flash('Bahan baku ditambahkan.');
            }}
            className="bg-white w-full max-w-sm rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]"
          >
            <h3 className="font-bold text-[16px]">+ Tambah Bahan Baku</h3>
            <div>
              <label className="block font-semibold mb-1">Nama Bahan</label>
              <input
                required
                value={ingName}
                onChange={(e) => setIngName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">Satuan Dasar</label>
                <input
                  value={ingUnit}
                  onChange={(e) => setIngUnit(e.target.value)}
                  placeholder="g / ml / pcs"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Stok Awal</label>
                <input
                  type="number"
                  value={ingStock}
                  onChange={(e) => setIngStock(e.target.value)}
                  placeholder="0"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Min Stok</label>
                <input
                  type="number"
                  value={ingMinStock}
                  onChange={(e) => setIngMinStock(e.target.value)}
                  placeholder="0"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">HPP / Satuan (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={ingCost}
                  onChange={(e) => setIngCost(formatThousandsInput(e.target.value))}
                  placeholder="0"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIngModalOpen(false)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {adjustTarget && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const amount = parseNumericInput(adjustAmount);
              const reason = safeTrim(adjustReason);
              if (!safeTrim(adjustName)) {
                setAdjustError('Nama bahan wajib diisi.');
                return;
              }
              if (Number.isNaN(amount) || amount < 0) {
                setAdjustError('Jumlah koreksi tidak valid.');
                return;
              }
              if (adjustMode !== 'set' && amount <= 0) {
                setAdjustError('Masukkan jumlah lebih dari 0 untuk tambah/kurang stok.');
                return;
              }
              if (!reason) {
                setAdjustError('Alasan koreksi wajib diisi untuk audit stok.');
                return;
              }
              const nextStock =
                adjustMode === 'add'
                  ? adjustTarget.stock + amount
                  : adjustMode === 'subtract'
                    ? Math.max(0, adjustTarget.stock - amount)
                    : Math.max(0, amount);
              const deltaQty = nextStock - adjustTarget.stock;
              const nextMinStock = Math.max(0, parseNumericInput(adjustMinStock));
              const nextCost = Math.max(0, parseCurrencyInput(adjustCost));

              if (handlers.onAdjustIngredient) {
                handlers.onAdjustIngredient({
                  id: adjustTarget.id,
                  mode: adjustMode,
                  deltaQty,
                  nextStock,
                  name: safeTrim(adjustName),
                  sku: safeTrim(adjustSku),
                  unit: safeTrim(adjustUnit) || adjustTarget.unit,
                  min_stock: nextMinStock,
                  avg_cost_per_unit: nextCost,
                  reason,
                });
              } else {
                if (deltaQty !== 0) {
                  handlers.onRestockIngredient(
                    adjustTarget.id,
                    deltaQty,
                    nextCost,
                    `Koreksi (${adjustMode}): ${reason}`,
                    state.settings.costMethod,
                    adjustTarget.unit,
                    1
                  );
                }
                handlers.onUpdateIngredientMinStock(adjustTarget.id, nextMinStock);
              }

              setAdjustTarget(null);
              flash(
                `Stok ${safeTrim(adjustName)} diperbarui menjadi ${nextStock} ${adjustUnit || adjustTarget.unit}.`
              );
            }}
            className="bg-white w-full sm:max-w-md max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E4E6E2] flex flex-col overflow-hidden text-[13px]"
          >
            <div className="px-5 py-4 border-b border-[#E4E6E2] flex items-center justify-between">
              <div>
                <h3 className="font-bold text-[16px]">Koreksi &amp; Edit Stok Bahan</h3>
                <p className="text-[11px] text-[#565E59]">
                  Stok saat ini: <strong>{adjustTarget.stock} {adjustTarget.unit}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setAdjustTarget(null)}>
                <X className="w-4 h-4 text-[#565E59]" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              <div className="grid grid-cols-3 gap-1.5 bg-[#F6F7F5] p-1 rounded-xl border border-[#E4E6E2]">
                {(
                  [
                    { id: 'add', label: '+ Tambah', icon: Plus },
                    { id: 'subtract', label: '- Kurangi', icon: Minus },
                    { id: 'set', label: 'Set Stok', icon: SlidersHorizontal },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = adjustMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setAdjustMode(m.id);
                        setAdjustAmount(m.id === 'set' ? String(adjustTarget.stock) : '');
                        setAdjustError('');
                      }}
                      className={`min-h-[36px] rounded-lg text-[12px] font-bold flex items-center justify-center gap-1 ${
                        active ? 'bg-[#1B4332] text-white' : 'text-[#565E59] hover:bg-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  {adjustMode === 'add'
                    ? `Jumlah Ditambahkan (${adjustTarget.unit})`
                    : adjustMode === 'subtract'
                      ? `Jumlah Dikurangi (${adjustTarget.unit})`
                      : `Stok Fisik Baru (${adjustTarget.unit})`}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={adjustAmount}
                  onChange={(e) => {
                    setAdjustAmount(e.target.value);
                    setAdjustError('');
                  }}
                  placeholder="0"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums font-bold"
                />
                {adjustMode === 'subtract' &&
                  adjustTarget.stock - Math.max(0, parseNumericInput(adjustAmount)) < 0 && (
                    <p className="text-[11px] text-[#92400E] mt-1">
                      Stok akan dibatasi minimal 0 (tidak minus).
                    </p>
                  )}
              </div>

              <div className="p-3 rounded-xl bg-[#F6F7F5] border border-[#E4E6E2] flex items-center justify-between tabular-nums">
                <span className="text-[#565E59]">Estimasi Stok Setelah Koreksi</span>
                <span className="font-bold text-[#1B4332]">
                  {adjustMode === 'add'
                    ? adjustTarget.stock + Math.max(0, parseNumericInput(adjustAmount))
                    : adjustMode === 'subtract'
                      ? Math.max(0, adjustTarget.stock - Math.max(0, parseNumericInput(adjustAmount)))
                      : Math.max(0, parseNumericInput(adjustAmount))}{' '}
                  {adjustUnit || adjustTarget.unit}
                </span>
              </div>

              <div>
                <label className="block font-semibold mb-1">Alasan Koreksi (Wajib)</label>
                <input
                  required
                  value={adjustReason}
                  onChange={(e) => {
                    setAdjustReason(e.target.value);
                    setAdjustError('');
                  }}
                  placeholder="Contoh: Tumpah saat produksi, selisih opname, salah input"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                />
              </div>

              <div className="pt-2 border-t border-[#E4E6E2] grid grid-cols-2 gap-2">
                <div className="col-span-2 text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                  Detail Master Bahan (Opsional)
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold mb-1">Nama Bahan</label>
                  <input
                    value={adjustName}
                    onChange={(e) => setAdjustName(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">SKU</label>
                  <input
                    value={adjustSku}
                    onChange={(e) => setAdjustSku(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Satuan</label>
                  <input
                    value={adjustUnit}
                    onChange={(e) => setAdjustUnit(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Min Stok</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={adjustMinStock}
                    onChange={(e) => setAdjustMinStock(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">HPP / Satuan (Rp)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={adjustCost}
                    onChange={(e) => setAdjustCost(formatThousandsInput(e.target.value))}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D4D8D1] tabular-nums"
                  />
                </div>
              </div>

              {adjustError && (
                <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[12px] font-semibold">
                  {adjustError}
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-[#E4E6E2] flex gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan Koreksi
              </button>
            </div>
          </form>
        </div>
      )}

      {restockTarget && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const qty = parseNumericInput(restockQty);
              if (qty <= 0) return;
              const conv = Math.max(0.0001, parseNumericInput(restockConv) || 1);
              const unitPrice = parseCurrencyInput(restockUnitPrice);
              const baseCost = unitPrice > 0 ? unitPrice / conv : restockTarget.oldAvgCost;
              if (restockTarget.type === 'ingredient') {
                handlers.onRestockIngredient(
                  restockTarget.id,
                  qty,
                  baseCost,
                  safeTrim(restockNote) || undefined,
                  restockCostMethod,
                  restockUnit || restockTarget.unit,
                  conv
                );
              } else {
                handlers.onRestockFinishedItem(
                  restockTarget.id,
                  qty,
                  baseCost,
                  safeTrim(restockNote) || undefined,
                  restockCostMethod,
                  restockUnit || restockTarget.unit,
                  conv
                );
              }
              setRestockTarget(null);
              flash('Restok berhasil dicatat.');
            }}
            className="bg-white w-full max-w-md rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]"
          >
            <h3 className="font-bold text-[16px]">Restok — {restockTarget.name}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">Jumlah Beli</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Satuan Beli</label>
                <select
                  value={restockUnit}
                  onChange={(e) => {
                    const u = e.target.value;
                    setRestockUnit(u);
                    setRestockConv(String(getDefaultConversionFactor(restockTarget.unit, u)));
                  }}
                  className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
                >
                  {getPurchaseUnitOptions(restockTarget.unit).map((opt) => (
                    <option key={opt.unit} value={opt.unit}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Konversi ke {restockTarget.unit}</label>
                <input
                  type="number"
                  step="any"
                  value={restockConv}
                  onChange={(e) => setRestockConv(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Harga / Satuan Beli (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={restockUnitPrice}
                  onChange={(e) => setRestockUnitPrice(formatThousandsInput(e.target.value))}
                  placeholder="0"
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Metode HPP</label>
              <select
                value={restockCostMethod}
                onChange={(e) => setRestockCostMethod(e.target.value as CostMethod)}
                className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
              >
                <option value="average">Rata-rata Tertimbang (Average)</option>
                <option value="last">Harga Beli Terakhir (Last)</option>
              </select>
            </div>
            {(() => {
              const prev = calculatePurchasePreview({
                oldQty: restockTarget.oldQty,
                oldAvgCost: restockTarget.oldAvgCost,
                oldUnitCost: restockTarget.oldUnitCost,
                buyQty: parseNumericInput(restockQty),
                conversionFactor: Math.max(0.0001, parseNumericInput(restockConv) || 1),
                buyPricePerUnit: parseCurrencyInput(restockUnitPrice),
                costMethod: restockCostMethod,
              });
              return (
                <div className="p-3 rounded-xl bg-[#F6F7F5] border border-[#E4E6E2] text-[12px] space-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span>Masuk stok dasar:</span>
                    <strong>+{prev.addedBaseQty} {restockTarget.unit}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Total belanja:</span>
                    <strong>{formatRupiah(prev.totalPurchaseCost)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>HPP baru / {restockTarget.unit}:</span>
                    <strong className="text-[#1B4332]">{formatRupiah(prev.newAvgCost)}</strong>
                  </div>
                </div>
              );
            })()}
            <div>
              <label className="block font-semibold mb-1">Catatan (opsional)</label>
              <input
                value={restockNote}
                onChange={(e) => setRestockNote(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan Restok
              </button>
            </div>
          </form>
        </div>
      )}

      {minStockTarget && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const val = Math.max(0, parseNumericInput(minStockInput));
              if (minStockTarget.type === 'ingredient') {
                handlers.onUpdateIngredientMinStock(minStockTarget.id, val);
              } else {
                handlers.onUpdateItemMinStock(minStockTarget.id, val);
              }
              setMinStockTarget(null);
              flash('Batas minimum stok diperbarui.');
            }}
            className="bg-white w-full max-w-xs rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]"
          >
            <h3 className="font-bold text-[15px]">Min Stok — {minStockTarget.name}</h3>
            <input
              type="number"
              step="any"
              value={minStockInput}
              onChange={(e) => setMinStockInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMinStockTarget(null)}
                className="flex-1 min-h-[38px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[38px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {recipeModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(recName)) return;
              const recipe = recLines
                .map((l) => ({ ingredientId: l.ingredientId, qty: parseNumericInput(l.qty) }))
                .filter((l) => l.ingredientId && l.qty > 0);
              if (recipe.length === 0) return;
              const finalPrice =
                safeTrim(recPrice) !== ''
                  ? parseCurrencyInput(recPrice)
                  : editingRecipe?.sell_price ||
                    calculateRecommendedPrice(recPreviewHpp, state.settings.targetMarginPct);
              handlers.onSaveRecipeItem({
                id: editingRecipe?.id,
                name: safeTrim(recName),
                category: recCategory,
                station: recStation,
                unit: safeTrim(recUnit) || 'cup',
                sell_price: finalPrice,
                has_drink_modifiers: recDrinkMod,
                recipe,
                imageUrl: safeTrim(recImageUrl) || undefined,
              });
              setRecipeModalOpen(false);
              flash(editingRecipe ? 'Resep diperbarui.' : 'Menu racikan ditambahkan.');
            }}
            className="bg-white w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E4E6E2] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E4E6E2] flex items-center justify-between">
              <h3 className="font-bold text-[16px]">
                {editingRecipe ? 'Edit Menu Racikan' : '+ Menu Racikan'}
              </h3>
              <button type="button" onClick={() => setRecipeModalOpen(false)}>
                <X className="w-4 h-4 text-[#565E59]" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-[13px]">
              <MenuPhotoField
                name={recName || 'Racikan'}
                category={recCategory}
                stockType="recipe"
                value={recImageUrl}
                onChange={setRecImageUrl}
              />
              <div>
                <label className="block font-semibold mb-1">Nama Menu Racikan</label>
                <input
                  required
                  value={recName}
                  onChange={(e) => setRecName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Kategori</label>
                  <select
                    value={recCategory}
                    onChange={(e) => setRecCategory(e.target.value)}
                    className="w-full h-10 px-2 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    {safeCategories.map((c) => (
                      <option key={c.id} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Stasiun</label>
                  <select
                    value={recStation}
                    onChange={(e) => setRecStation(e.target.value as 'kitchen' | 'bar')}
                    className="w-full h-10 px-2 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    <option value="bar">Bar</option>
                    <option value="kitchen">Dapur</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Satuan</label>
                  <input
                    value={recUnit}
                    onChange={(e) => setRecUnit(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 items-end">
                <div>
                  <label className="block font-semibold mb-1">Harga Offline (Rp)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={recPrice}
                    onChange={(e) => setRecPrice(formatThousandsInput(e.target.value))}
                    placeholder="0"
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
                <label className="flex items-center gap-2 h-10 px-2 rounded-xl border border-[#E4E6E2] bg-[#F6F7F5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recDrinkMod}
                    onChange={(e) => setRecDrinkMod(e.target.checked)}
                    className="w-4 h-4 accent-[#1B4332]"
                  />
                  <span className="text-[12px] font-medium">Opsi Es/Gula/Ukuran</span>
                </label>
              </div>
              <div className="pt-2 border-t border-[#E4E6E2]">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold">Komposisi Bahan Baku</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRecLines((prev) => [
                        ...prev,
                        { ingredientId: uniqueIngredients[0]?.id || '', qty: '' },
                      ])
                    }
                    className="text-[12px] font-semibold text-[#1B4332] cursor-pointer"
                  >
                    + Tambah Baris
                  </button>
                </div>
                <div className="space-y-2">
                  {recLines.map((line, idx) => {
                    const ing = safeIngredients.find((i) => i.id === line.ingredientId);
                    return (
                      <div key={idx} className="flex items-center gap-2">
                        <RecipeIngredientSearchBox
                          ingredients={uniqueIngredients}
                          selectedId={line.ingredientId}
                          onSelect={(ingredientId) =>
                            setRecLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, ingredientId } : l))
                            )
                          }
                        />
                        <input
                          type="number"
                          inputMode="decimal"
                          value={line.qty}
                          onChange={(e) =>
                            setRecLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, qty: e.target.value } : l))
                            )
                          }
                          placeholder="0"
                          className="w-20 h-10 px-2 text-right rounded-xl border border-[#D4D8D1] tabular-nums"
                        />
                        <span className="text-[11px] text-[#565E59] w-8">{ing?.unit || ''}</span>
                        <button
                          type="button"
                          onClick={() => setRecLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-[#991B1B] p-1 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F6F7F5] border border-[#E4E6E2] tabular-nums flex items-center justify-between">
                <span className="text-[#565E59]">Estimasi HPP Resep</span>
                <span className="font-bold text-[#1B4332]">{formatRupiah(recPreviewHpp)}</span>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#E4E6E2] flex gap-2">
              <button
                type="button"
                onClick={() => setRecipeModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan Resep
              </button>
            </div>
          </form>
        </div>
      )}

      {produceTarget && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const qty = Math.max(1, Math.floor(parseNumericInput(produceQty)));
              const res = handlers.onProduceBatch(
                produceTarget.id,
                qty,
                safeTrim(produceNote) || undefined
              );
              if (!res.ok) {
                setProduceError(res.error || 'Stok bahan tidak mencukupi.');
                return;
              }
              setProduceTarget(null);
              flash(`Batch ${qty} ${produceTarget.unit} diproduksi.`);
            }}
            className="bg-white w-full max-w-sm rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]"
          >
            <h3 className="font-bold text-[16px]">Produksi Batch — {produceTarget.name}</h3>
            <div>
              <label className="block font-semibold mb-1">Jumlah Porsi ({produceTarget.unit})</label>
              <input
                type="number"
                min={1}
                required
                value={produceQty}
                onChange={(e) => {
                  setProduceQty(e.target.value);
                  setProduceError('');
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Catatan</label>
              <input
                value={produceNote}
                onChange={(e) => setProduceNote(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
              />
            </div>
            {produceError && <div className="text-[#991B1B] text-[12px] font-semibold">{produceError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setProduceTarget(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Proses Batch
              </button>
            </div>
          </form>
        </div>
      )}

      {bundleModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(bndName)) return;
              const bundle_items = bndLines
                .map((l) => ({ itemId: l.itemId, qty: Math.max(1, parseNumericInput(l.qty)) }))
                .filter((l) => l.itemId && l.qty > 0);
              if (bundle_items.length === 0) return;
              const pct = parseNumericInput(bndDiscountPct);
              const fixedPrice =
                safeTrim(bndFixedPrice) !== ''
                  ? parseCurrencyInput(bndFixedPrice)
                  : Math.round(bndNormalTotal * (1 - pct / 100));
              handlers.onSaveBundleItem({
                id: editingBundle?.id,
                name: safeTrim(bndName),
                category: bndCategory,
                station: bndStation,
                pricingMode: bndMode,
                fixedPrice,
                discountPct: pct,
                bundle_items,
                imageUrl: safeTrim(bndImageUrl) || undefined,
              });
              setBundleModalOpen(false);
              flash('Paket bundling disimpan.');
            }}
            className="bg-white w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E4E6E2] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E4E6E2] flex items-center justify-between">
              <h3 className="font-bold text-[16px]">
                {editingBundle ? 'Edit Paket Bundling' : '+ Paket Bundling'}
              </h3>
              <button type="button" onClick={() => setBundleModalOpen(false)}>
                <X className="w-4 h-4 text-[#565E59]" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-[13px]">
              <MenuPhotoField
                name={bndName || 'Bundling'}
                category={bndCategory}
                stockType="bundle"
                value={bndImageUrl}
                onChange={setBndImageUrl}
              />
              <div>
                <label className="block font-semibold mb-1">Nama Paket</label>
                <input
                  required
                  value={bndName}
                  onChange={(e) => setBndName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Mode Harga</label>
                  <select
                    value={bndMode}
                    onChange={(e) => setBndMode(e.target.value as 'fixed' | 'discount_pct')}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1] bg-white"
                  >
                    <option value="discount_pct">Diskon % dari Normal</option>
                    <option value="fixed">Harga Paket Tetap (Rp)</option>
                  </select>
                </div>
                {bndMode === 'fixed' ? (
                  <div>
                    <label className="block font-semibold mb-1">Harga Paket (Rp)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={bndFixedPrice}
                      onChange={(e) => setBndFixedPrice(formatThousandsInput(e.target.value))}
                      placeholder={formatRupiah(bndNormalTotal)}
                      className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold mb-1">Diskon (%)</label>
                    <input
                      type="number"
                      value={bndDiscountPct}
                      onChange={(e) => setBndDiscountPct(e.target.value)}
                      placeholder="0"
                      className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                    />
                  </div>
                )}
              </div>
              <div className="space-y-2 pt-2 border-t border-[#E4E6E2]">
                <div className="flex items-center justify-between">
                  <span className="font-bold">Isi Paket</span>
                  <button
                    type="button"
                    onClick={() =>
                      setBndLines((prev) => [...prev, { itemId: nonBundleItems[0]?.id || '', qty: '1' }])
                    }
                    className="text-[12px] font-semibold text-[#1B4332]"
                  >
                    + Tambah Item
                  </button>
                </div>
                {bndLines.map((l, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={l.itemId}
                      onChange={(e) =>
                        setBndLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, itemId: e.target.value } : row))
                        )
                      }
                      className="flex-1 h-10 px-2 rounded-xl border border-[#D4D8D1] bg-white"
                    >
                      {nonBundleItems.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({formatRupiah(it.sell_price)})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={l.qty}
                      onChange={(e) =>
                        setBndLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                        )
                      }
                      className="w-16 h-10 px-2 text-right rounded-xl border border-[#D4D8D1] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setBndLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[#991B1B] p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="p-3 rounded-xl bg-[#F6F7F5] border border-[#E4E6E2] text-[12px] space-y-1 tabular-nums">
                <div className="flex justify-between">
                  <span>Total Normal:</span>
                  <strong>{formatRupiah(bndNormalTotal)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Total HPP Isi:</span>
                  <strong>{formatRupiah(bndHppTotal)}</strong>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#E4E6E2] flex gap-2">
              <button
                type="button"
                onClick={() => setBundleModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan Paket
              </button>
            </div>
          </form>
        </div>
      )}

      {promoModalOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!safeTrim(prmName) || prmChannels.length === 0) return;
              const pct = Math.min(
                95,
                Math.max(1, parseNumericInput(prmPct) || editingPromo?.discountPct || 10)
              );
              const targetItemId =
                prmTargetMode === 'all'
                  ? 'all'
                  : prmTargetMode === 'multi'
                    ? prmTargetIds[0] || 'all'
                    : prmTargetIds[0] || prmTarget || 'all';
              const targetItemIds =
                prmTargetMode === 'all'
                  ? undefined
                  : prmTargetMode === 'multi'
                    ? prmTargetIds
                    : [targetItemId];
              handlers.onSavePromo({
                id: editingPromo?.id,
                name: safeTrim(prmName),
                code: (safeTrim(prmCode) || safeTrim(prmName).slice(0, 8)).toUpperCase(),
                discountPct: pct,
                targetItemId,
                targetItemIds,
                channels: prmChannels,
                startDate: prmStart,
                endDate: prmEnd,
                active: editingPromo?.active ?? true,
              });
              setPromoModalOpen(false);
              flash('Promo disimpan.');
            }}
            className="bg-white w-full sm:max-w-md max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E4E6E2] flex flex-col overflow-hidden text-[13px]"
          >
            <div className="px-5 py-4 border-b border-[#E4E6E2] flex items-center justify-between">
              <h3 className="font-bold text-[16px]">{editingPromo ? 'Edit Promo' : '+ Buat Promo'}</h3>
              <button type="button" onClick={() => setPromoModalOpen(false)}>
                <X className="w-4 h-4 text-[#565E59]" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              <div>
                <label className="block font-semibold mb-1">Nama Promo</label>
                <input
                  required
                  value={prmName}
                  onChange={(e) => setPrmName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Kode Promo</label>
                  <input
                    value={prmCode}
                    onChange={(e) => setPrmCode(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Diskon (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={95}
                    value={prmPct}
                    onChange={(e) => setPrmPct(e.target.value)}
                    placeholder={editingPromo ? String(editingPromo.discountPct) : '10'}
                    className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Target Menu</label>
                <div className="grid grid-cols-3 gap-1.5 mb-2">
                  {(
                    [
                      { id: 'all', label: 'Semua Menu' },
                      { id: 'single', label: '1 Menu' },
                      { id: 'multi', label: 'Pilih Banyak' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPrmTargetMode(m.id)}
                      className={`min-h-[34px] rounded-lg border text-[12px] font-semibold ${
                        prmTargetMode === m.id
                          ? 'bg-[#1B4332] text-white border-[#1B4332]'
                          : 'bg-white border-[#D4D8D1]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {prmTargetMode !== 'all' && (
                  <div className="border border-[#E4E6E2] rounded-xl p-2 space-y-1.5 max-h-40 overflow-y-auto">
                    <input
                      value={prmMenuSearch}
                      onChange={(e) => setPrmMenuSearch(e.target.value)}
                      placeholder="Cari menu..."
                      className="w-full h-8 px-2.5 rounded-lg border border-[#D4D8D1] text-[12px]"
                    />
                    {safeItems
                      .filter((i) => safeLower(i.name).includes(safeLower(prmMenuSearch)))
                      .map((it) => {
                        const checked = prmTargetIds.includes(it.id);
                        return (
                          <label key={it.id} className="flex items-center gap-2 text-[12px] py-0.5 cursor-pointer">
                            <input
                              type={prmTargetMode === 'single' ? 'radio' : 'checkbox'}
                              checked={checked}
                              onChange={() => {
                                if (prmTargetMode === 'single') {
                                  setPrmTarget(it.id);
                                  setPrmTargetIds([it.id]);
                                } else {
                                  setPrmTargetIds((prev) =>
                                    prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
                                  );
                                }
                              }}
                            />
                            <span className="truncate">{it.name}</span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>
              <div>
                <label className="block font-semibold mb-1">Channel Berlaku</label>
                <div className="flex flex-wrap gap-1.5">
                  {SALES_CHANNELS.map((ch) => {
                    const active = prmChannels.includes(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() =>
                          setPrmChannels((prev) =>
                            prev.includes(ch.id) ? prev.filter((x) => x !== ch.id) : [...prev, ch.id]
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg border text-[12px] font-semibold ${
                          active ? 'bg-[#1B4332] text-white border-[#1B4332]' : 'bg-white border-[#D4D8D1]'
                        }`}
                      >
                        {ch.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Mulai</label>
                  <input
                    type="date"
                    value={prmStart}
                    onChange={(e) => setPrmStart(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Selesai</label>
                  <input
                    type="date"
                    value={prmEnd}
                    onChange={(e) => setPrmEnd(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#D4D8D1]"
                  />
                </div>
              </div>
              {(() => {
                const pct = parseNumericInput(prmPct) || editingPromo?.discountPct || 0;
                const warns = getPromoWarnings({
                  discountPct: pct,
                  targetItemId: prmTargetMode === 'all' ? 'all' : prmTargetIds[0] || prmTarget,
                  targetItemIds: prmTargetMode === 'multi' ? prmTargetIds : undefined,
                  channels: prmChannels,
                });
                if (warns.length === 0) return null;
                return (
                  <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#991B1B] space-y-0.5">
                    <div className="font-bold">Peringatan Harga di Bawah HPP:</div>
                    {warns.slice(0, 4).map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </div>
                );
              })()}
            </div>
            <div className="px-5 py-3.5 border-t border-[#E4E6E2] flex gap-2">
              <button
                type="button"
                onClick={() => setPromoModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#1B4332] text-white font-bold"
              >
                Simpan Promo
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-2xl border border-[#E4E6E2] p-5 space-y-3 text-[13px]">
            <h3 className="font-bold text-[16px] text-[#991B1B]">Konfirmasi Hapus</h3>
            <p className="text-[#565E59]">
              Hapus <strong>{confirmDelete.label}</strong>? Tindakan ini tidak bisa dibatalkan.
            </p>
            {confirmDelete.warning && (
              <div className="p-2.5 rounded-xl bg-[#FEF3C7] text-[#92400E] text-[12px] font-semibold">
                {confirmDelete.warning}
              </div>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-[#D4D8D1] font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDelete.kind === 'item') handlers.onDeleteItem(confirmDelete.id);
                  if (confirmDelete.kind === 'ingredient') handlers.onDeleteIngredient(confirmDelete.id);
                  if (confirmDelete.kind === 'category') handlers.onDeleteCategory(confirmDelete.id);
                  if (confirmDelete.kind === 'promo') handlers.onDeletePromo(confirmDelete.id);
                  setConfirmDelete(null);
                  flash('Data dihapus.');
                }}
                className="flex-1 min-h-[40px] rounded-xl bg-[#991B1B] text-white font-bold"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
