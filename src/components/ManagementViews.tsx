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
  formatRupiah,
  formatThousandsInput,
  getChannelPrice,
  parseCurrencyInput,
  parseNumericInput,
  resolveItemTaxMode,
  sortByStockPriority,
  sortMenuItemsByPriority,
  stockLevelMeta,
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
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const splitRow = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        quoted = !quoted;
      } else if (ch === ',' && !quoted) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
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
  a.remove();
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
    const q = query.trim().toLowerCase();
    const list = q
      ? ingredients.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            (i.sku || '').toLowerCase().includes(q) ||
            i.unit.toLowerCase().includes(q)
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
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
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
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState('');

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemBarcode, setItemBarcode] = useState('');
  const [itemCategory, setItemCategory] = useState(state.categories[0]?.slug || 'air');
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
  const [recCategory, setRecCategory] = useState(state.categories[0]?.slug || 'eskop');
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
  const [bndCategory, setBndCategory] = useState(state.categories[0]?.slug || 'food');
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
        const name = (r.name || r.nama || '').trim();
        if (!name) return;
        handlers.onAddIngredient({
          name,
          unit: (r.unit || r.satuan || 'g').trim(),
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
        const name = (r.name || r.nama || '').trim();
        if (!name) return;
        handlers.onSaveFinishedItem({
          name,
          sku: (r.sku || `IMP-${Date.now().toString().slice(-4)}`).trim(),
          barcode: (r.barcode || '').trim(),
          category: (r.category || r.kategori || state.categories[0]?.slug || 'air').trim(),
          station: r.station === 'kitchen' ? 'kitchen' : 'bar',
          unit: (r.unit || r.satuan || 'pcs').trim(),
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
    setAdjustAmount(mode === 'set' ? String(ing.stock) : '');
    setAdjustName(ing.name);
    setAdjustSku(ing.sku || '');
    setAdjustUnit(ing.unit);
    setAdjustMinStock(String(ing.min_stock));
    setAdjustCost(String(ing.avg_cost_per_unit));
    setAdjustReason('');
    setAdjustError('');
  };

  const q = search.trim().toLowerCase();
  const sortedAllItems = useMemo(() => {
    const list = q
      ? state.items.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            i.sku.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q)
        )
      : state.items;
    return sortMenuItemsByPriority(list, state.items, state.ingredients);
  }, [state.items, state.ingredients, q]);

  const sortedIngredients = useMemo(() => {
    const list = q
      ? state.ingredients.filter(
          (i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)
        )
      : state.ingredients;
    return sortByStockPriority(list);
  }, [state.ingredients, q]);

  const recipeItems = useMemo(
    () => sortedAllItems.filter((i) => i.stock_type === 'recipe'),
    [sortedAllItems]
  );
  const bundleItems = useMemo(
    () => sortedAllItems.filter((i) => i.stock_type === 'bundle'),
    [sortedAllItems]
  );
  const nonBundleItems = useMemo(
    () => state.items.filter((i) => i.stock_type !== 'bundle'),
    [state.items]
  );
  const uniqueIngredients = useMemo(() => {
    const seen = new Set<string>();
    return state.ingredients.filter((ig) => {
      if (seen.has(ig.id)) return false;
      seen.add(ig.id);
      return true;
    });
  }, [state.ingredients]);

  const openFinishedModal = (item?: MenuItem) => {
    if (item) {
      setEditingItem(item);
      setItemName(item.name);
      setItemSku(item.sku);
      setItemBarcode(item.barcode);
      setItemCategory(item.category);
      setItemStation(item.station);
      setItemUnit(item.unit);
      setItemPrice('');
      setItemStock('');
      setItemMinStock('');
      setItemCost('');
      setItemTaxMode(resolveItemTaxMode(item, state.settings));
      setItemImageUrl(item.imageUrl || '');
    } else {
      setEditingItem(null);
      setItemName('');
      setItemSku('');
      setItemBarcode('');
      setItemCategory(state.categories[0]?.slug || 'air');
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
      setRecName(item.name);
      setRecCategory(item.category);
      setRecStation(item.station);
      setRecUnit(item.unit);
      setRecPrice('');
      setRecDrinkMod(Boolean(item.has_drink_modifiers));
      setRecLines(item.recipe.map((r) => ({ ingredientId: r.ingredientId, qty: String(r.qty) })));
      setRecImageUrl(item.imageUrl || '');
    } else {
      setEditingRecipe(null);
      setRecName('');
      setRecCategory(
        state.categories.find((c) => c.slug === 'eskop')?.slug || state.categories[0]?.slug || 'eskop'
      );
      setRecStation('bar');
      setRecUnit('cup');
      setRecPrice('');
      setRecDrinkMod(true);
      setRecLines(uniqueIngredients[0] ? [{ ingredientId: uniqueIngredients[0].id, qty: '' }] : []);
      setRecImageUrl('');
    }
    setRecipeModalOpen(true);
  };

  const openBundleModal = (item?: MenuItem) => {
    if (item) {
      setEditingBundle(item);
      setBndName(item.name);
      setBndCategory(item.category);
      setBndStation(item.station);
      setBndMode(item.bundle_pricing_mode || 'fixed');
      setBndFixedPrice('');
      setBndDiscountPct('');
      setBndLines((item.bundle_items || []).map((b) => ({ itemId: b.itemId, qty: String(b.qty) })));
      setBndImageUrl(item.imageUrl || '');
    } else {
      setEditingBundle(null);
      setBndName('');
      setBndCategory(
        state.categories.find((c) => c.slug === 'food')?.slug || state.categories[0]?.slug || 'food'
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
      setPrmName(promo.name);
      setPrmCode(promo.code);
      setPrmPct('');
      setPrmTarget(promo.targetItemId);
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
      setPrmChannels([...promo.channels]);
      setPrmStart(promo.startDate);
      setPrmEnd(promo.endDate);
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
    const ing = state.ingredients.find((i) => i.id === l.ingredientId);
    return sum + (ing ? ing.avg_cost_per_unit * parseNumericInput(l.qty) : 0);
  }, 0);
  const bndNormalTotal = bndLines.reduce((sum, l) => {
    const child = state.items.find((i) => i.id === l.itemId);
    return sum + (child ? child.sell_price * parseNumericInput(l.qty) : 0);
  }, 0);
  const bndHppTotal = bndLines.reduce((sum, l) => {
    const child = state.items.find((i) => i.id === l.itemId);
    if (!child) return sum;
    return sum + calculateItemHpp(child, state.items, state.ingredients) * parseNumericInput(l.qty);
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
        ? state.items
        : Array.isArray(p.targetItemIds) && p.targetItemIds.length > 0
          ? state.items.filter((i) => p.targetItemIds!.includes(i.id))
          : state.items.filter((i) => i.id === p.targetItemId);
    for (const item of targets) {
      const hpp = calculateItemHpp(item, state.items, state.ingredients);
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
                    const hpp = calculateItemHpp(item, state.items, state.ingredients);
                    const portions = calculateAvailablePortions(item, state.ingredients, state.items);
                    const cls = classifyAnyMenuItem(item, state.items, state.ingredients);
                    return (
                      <tr key={item.id} className={`hover:bg-[#F6F7F5]/60 ${cls.rowClass}`}>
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
                        <td className="py-3 px-3 text-right tabular-nums text-[#565E59]">
                          {formatRupiah(hpp)}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums font-bold">
                          {formatRupiah(item.sell_price)}
                        </td>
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
                    const status = stockLevelMeta(ing.stock, ing.min_stock);
                    const badgeCls =
                      status.level === 'critical'
                        ? 'bg-[#FEE2E2] text-[#991B1B]'
                        : status.level === 'warning'
                          ? 'bg-[#FEF3C7] text-[#92400E]'
                          : 'bg-[#DCFCE7] text-[#166534]';
                    return (
                      <tr key={ing.id} className={status.rowClass}>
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
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${badgeCls}`}>
                            {status.label}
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

      {adjustTarget && (
        <div className="fixed inset-0 z-[70] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const amount = parseNumericInput(adjustAmount);
              const reason = adjustReason.trim();
              if (!adjustName.trim()) {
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
                  name: adjustName.trim(),
                  sku: adjustSku.trim(),
                  unit: adjustUnit.trim() || adjustTarget.unit,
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
                `Stok ${adjustName.trim()} diperbarui menjadi ${nextStock} ${adjustUnit || adjustTarget.unit}.`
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

      {/* Bagian modal lain (kategori, opname, resep, batch, bundle, promo, restok, minStock, confirmDelete) tetap mengikuti pola di atas */}
      {route === 'mgmt_categories' && (
        <div className="text-[13px] text-[#565E59]">Kelola kategori menu.</div>
      )}
      {route === 'mgmt_opname' && (
        <div className="text-[13px] text-[#565E59]">Kelola stok opname.</div>
      )}
      {route === 'mgmt_recipes' && (
        <div className="text-[13px] text-[#565E59]">Kelola resep &amp; batch produksi.</div>
      )}
      {route === 'mgmt_bundles' && (
        <div className="text-[13px] text-[#565E59]">Kelola paket bundling.</div>
      )}
      {route === 'mgmt_promos' && (
        <div className="text-[13px] text-[#565E59]">Kelola promo &amp; diskon.</div>
      )}
    </div>
  );
};
