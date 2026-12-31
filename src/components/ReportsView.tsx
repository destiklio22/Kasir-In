import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownUp, CheckCircle2, Download } from 'lucide-react';
import type { AppState, SalesChannel, UserMode } from '../lib/types';
import {
  SALES_CHANNELS,
  channelLabel,
  exportRowsToCsv,
  formatDateTime,
  formatRupiah,
  todayIsoDate,
} from '../lib/format';
import { isDateInRange } from '../lib/image';
import { FinanceReportsViews } from './FinanceReportsViews';

type ReportTab =
  | 'global_ledger'
  | 'performance'
  | 'visitors'
  | 'items'
  | 'profit_loss'
  | 'stock_valuation'
  | 'tax'
  | 'commissions'
  | 'payments'
  | 'stock_flow'
  | 'shift_variance'
  | 'variance_audit';

type DatePreset = 'today' | 'weekly' | 'month' | 'custom';
type SortOrder = 'desc' | 'asc';
type VisitorGranularity = 'hourly' | 'daily' | 'weekly' | 'monthly';

interface ReportsViewProps {
  state: AppState;
  mode: UserMode;
  onMarkShiftReviewed: (shiftId: string) => void;
}

const TABS: { id: ReportTab; label: string }[] = [
  { id: 'global_ledger', label: 'Arus & Riwayat Global' },
  { id: 'performance', label: 'Performa Penjualan' },
  { id: 'visitors', label: 'Grafik Pengunjung' },
  { id: 'items', label: 'Barang & Kategori' },
  { id: 'profit_loss', label: 'Laba Rugi' },
  { id: 'stock_valuation', label: 'Modal Stok' },
  { id: 'tax', label: 'Laporan Pajak' },
  { id: 'commissions', label: 'Komisi Staf' },
  { id: 'payments', label: 'Metode & Channel' },
  { id: 'stock_flow', label: 'Arus Stok & Supplier' },
  { id: 'shift_variance', label: 'Selisih Shift' },
  { id: 'variance_audit', label: 'Selisih & Audit' },
];

function toLocalIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getWeekRangeIso(anchorIso: string): { from: string; to: string } {
  const base = new Date(`${anchorIso}T12:00:00`);
  if (Number.isNaN(base.getTime())) return { from: anchorIso, to: anchorIso };
  const day = base.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(base);
  monday.setDate(base.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: toLocalIso(monday), to: toLocalIso(sunday) };
}

function getMonthRangeIso(anchorIso: string): { from: string; to: string } {
  const base = new Date(`${anchorIso}T12:00:00`);
  if (Number.isNaN(base.getTime())) return { from: anchorIso, to: anchorIso };
  const start = new Date(base.getFullYear(), base.getMonth(), 1);
  const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  return { from: toLocalIso(start), to: toLocalIso(end) };
}

function compareIso(a: string, b: string, sortOrder: SortOrder): number {
  const ta = Date.parse(a || '') || 0;
  const tb = Date.parse(b || '') || 0;
  return sortOrder === 'asc' ? ta - tb : tb - ta;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  state,
  mode,
  onMarkShiftReviewed,
}) => {
  const [tab, setTab] = useState<ReportTab>('global_ledger');
  const initialMonth = getMonthRangeIso(todayIsoDate());
  const [draftFrom, setDraftFrom] = useState(initialMonth.from);
  const [draftTo, setDraftTo] = useState(initialMonth.to);
  const [dateFrom, setDateFrom] = useState(initialMonth.from);
  const [dateTo, setDateTo] = useState(initialMonth.to);
  const [activePreset, setActivePreset] = useState<DatePreset>('month');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [visitorGranularity, setVisitorGranularity] = useState<VisitorGranularity>('daily');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const isDirtyDate = draftFrom !== dateFrom || draftTo !== dateTo;

  const applyManualRange = () => {
    const start = draftFrom || dateFrom;
    const end = draftTo || dateTo;
    if (start && end && start > end) {
      setDraftFrom(end);
      setDraftTo(start);
      setDateFrom(end);
      setDateTo(start);
    } else {
      setDateFrom(start);
      setDateTo(end);
    }
    setActivePreset('custom');
  };

  const applyPreset = (preset: 'today' | 'weekly' | 'month') => {
    const today = todayIsoDate();
    let start = today;
    let end = today;
    if (preset === 'weekly') {
      const wk = getWeekRangeIso(today);
      start = wk.from;
      end = wk.to;
    } else if (preset === 'month') {
      const mo = getMonthRangeIso(today);
      start = mo.from;
      end = mo.to;
    }
    setDraftFrom(start);
    setDraftTo(end);
    setDateFrom(start);
    setDateTo(end);
    setActivePreset(preset);
    if (preset === 'today') setVisitorGranularity('hourly');
  };

  const completedTx = useMemo(
    () =>
      state.transactions
        .filter(
          (t) => t.status === 'completed' && isDateInRange(t.createdAt, dateFrom, dateTo)
        )
        .sort((a, b) => compareIso(a.createdAt, b.createdAt, sortOrder)),
    [state.transactions, dateFrom, dateTo, sortOrder]
  );

  const filteredExpenses = useMemo(
    () =>
      state.financeEntries.filter(
        (e) => e.type === 'expense' && isDateInRange(e.createdAt, dateFrom, dateTo)
      ),
    [state.financeEntries, dateFrom, dateTo]
  );

  const supplierAndConsignmentOut = useMemo(
    () =>
      filteredExpenses
        .filter((e) => e.category === 'Pembelian Supplier' || e.category === 'Setor Konsinyasi')
        .reduce((s, e) => s + e.amount, 0),
    [filteredExpenses]
  );

  const operationalExpense = useMemo(
    () =>
      filteredExpenses
        .filter((e) => e.category !== 'Pembelian Supplier' && e.category !== 'Setor Konsinyasi')
        .reduce((s, e) => s + e.amount, 0),
    [filteredExpenses]
  );

  const filteredOtherIncome = useMemo(
    () =>
      state.financeEntries.filter(
        (e) => e.type === 'income' && isDateInRange(e.createdAt, dateFrom, dateTo)
      ),
    [state.financeEntries, dateFrom, dateTo]
  );

  const filteredStockLogs = useMemo(
    () =>
      state.stockLogs
        .filter((l) => isDateInRange(l.createdAt, dateFrom, dateTo))
        .sort((a, b) => compareIso(a.createdAt, b.createdAt, sortOrder)),
    [state.stockLogs, dateFrom, dateTo, sortOrder]
  );

  const filteredPurchases = useMemo(
    () =>
      state.supplierPurchases
        .filter((p) => isDateInRange(p.createdAt, dateFrom, dateTo))
        .sort((a, b) => compareIso(a.createdAt, b.createdAt, sortOrder)),
    [state.supplierPurchases, dateFrom, dateTo, sortOrder]
  );

  const shiftVarianceRows = useMemo(
    () =>
      state.shifts
        .filter(
          (sh) =>
            sh.status === 'closed' &&
            isDateInRange(sh.closedAt || sh.openedAt, dateFrom, dateTo)
        )
        .sort((a, b) => compareIso(a.closedAt || a.openedAt, b.closedAt || b.openedAt, sortOrder)),
    [state.shifts, dateFrom, dateTo, sortOrder]
  );

  const pendingShiftReviewInRange = useMemo(
    () => shiftVarianceRows.filter((sh) => sh.needsReview).length,
    [shiftVarianceRows]
  );
  const shiftOnlyVarianceRows = useMemo(
    () => shiftVarianceRows.filter((sh) => (sh.cashDiff || 0) !== 0),
    [shiftVarianceRows]
  );
  const totalShiftDiffNet = useMemo(
    () => shiftOnlyVarianceRows.reduce((sum, sh) => sum + (sh.cashDiff || 0), 0),
    [shiftOnlyVarianceRows]
  );
  const totalShiftDiffPlus = useMemo(
    () =>
      shiftOnlyVarianceRows.reduce(
        (sum, sh) => ((sh.cashDiff || 0) > 0 ? sum + (sh.cashDiff || 0) : sum),
        0
      ),
    [shiftOnlyVarianceRows]
  );
  const totalShiftDiffMinus = useMemo(
    () =>
      shiftOnlyVarianceRows.reduce(
        (sum, sh) => ((sh.cashDiff || 0) < 0 ? sum + (sh.cashDiff || 0) : sum),
        0
      ),
    [shiftOnlyVarianceRows]
  );
  const allPendingShiftReviewCount = useMemo(
    () => state.shifts.filter((sh) => sh.status === 'closed' && sh.needsReview).length,
    [state.shifts]
  );
  const opnameVarianceLogs = useMemo(
    () => filteredStockLogs.filter((l) => l.reason === 'opname'),
    [filteredStockLogs]
  );

  const totalRevenue = completedTx.reduce((s, t) => s + t.total, 0);
  const totalTx = completedTx.length;
  const avgTicket = totalTx > 0 ? totalRevenue / totalTx : 0;
  const totalVisitors = completedTx.reduce((s, t) => s + (t.visitorCount || 1), 0);
  const totalHppSnapshot = completedTx.reduce(
    (sum, tx) => sum + tx.items.reduce((s2, it) => s2 + it.hpp_snapshot * it.qty, 0),
    0
  );
  const totalTax = completedTx.reduce((s, t) => s + (t.taxAmount || 0), 0);
  const totalDpp = completedTx.reduce(
    (s, t) => s + (t.dppAmount ?? Math.max(0, t.total - (t.taxAmount || 0))),
    0
  );
  const totalExpense = operationalExpense;
  const totalOtherIncome = filteredOtherIncome.reduce((s, e) => s + e.amount, 0);
  const grossProfit = totalRevenue - totalTax - totalHppSnapshot;
  const netProfit = grossProfit + totalOtherIncome - operationalExpense;

  const stockValuationRows = useMemo(() => {
    const costMethod = state.settings.costMethod;
    const pickUnitCost = (avg: number, latest?: number) =>
      costMethod === 'latest' && typeof latest === 'number' && latest > 0 ? latest : avg;
    const ingredientRows = state.ingredients.map((ig) => {
      const unitCost = pickUnitCost(ig.avg_cost_per_unit, ig.latest_cost_per_unit);
      const stock = Math.max(0, ig.stock || 0);
      return {
        id: ig.id,
        group: 'Bahan Baku',
        name: ig.name,
        unit: ig.unit || 'pcs',
        stock,
        minStock: ig.min_stock ?? 0,
        unitCost,
        value: stock * unitCost,
      };
    });
    const finishedRows = state.items
      .filter((it) => it.stock_type === 'finished')
      .map((it) => {
        const unitCost = pickUnitCost(it.avg_cost_per_unit, it.latest_cost_per_unit);
        const stock = Math.max(0, it.stock || 0);
        return {
          id: it.id,
          group: 'Barang Jadi',
          name: it.name,
          unit: it.unit || 'pcs',
          stock,
          minStock: it.min_stock ?? 0,
          unitCost,
          value: stock * unitCost,
        };
      });
    return [...ingredientRows, ...finishedRows].sort((a, b) => b.value - a.value);
  }, [state.ingredients, state.items, state.settings.costMethod]);

  const ingredientCapital = useMemo(
    () =>
      stockValuationRows
        .filter((r) => r.group === 'Bahan Baku')
        .reduce((s, r) => s + r.value, 0),
    [stockValuationRows]
  );
  const finishedCapital = useMemo(
    () =>
      stockValuationRows
        .filter((r) => r.group === 'Barang Jadi')
        .reduce((s, r) => s + r.value, 0),
    [stockValuationRows]
  );
  const totalStockCapital = ingredientCapital + finishedCapital;
  const criticalStockCount = useMemo(
    () => stockValuationRows.filter((r) => r.stock <= r.minStock).length,
    [stockValuationRows]
  );

  // Seri Pengunjung: Per Jam / Harian / Mingguan / Bulanan
  const visitorSeries = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; visitors: number; txCount: number; revenue: number }
    >();

    if (visitorGranularity === 'hourly') {
      for (let h = 0; h < 24; h += 1) {
        const hh = String(h).padStart(2, '0');
        map.set(hh, { key: hh, label: `${hh}:00`, visitors: 0, txCount: 0, revenue: 0 });
      }
      completedTx.forEach((tx) => {
        const d = new Date(tx.createdAt);
        if (Number.isNaN(d.getTime())) return;
        const hh = String(d.getHours()).padStart(2, '0');
        const prev = map.get(hh);
        if (!prev) return;
        prev.visitors += tx.visitorCount || 1;
        prev.txCount += 1;
        prev.revenue += tx.total;
      });
      return Array.from(map.values());
    }

    if (visitorGranularity === 'daily') {
      const start = new Date(`${dateFrom}T00:00:00`);
      const end = new Date(`${dateTo}T00:00:00`);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
        const cursor = new Date(start);
        let safety = 0;
        while (cursor <= end && safety < 62) {
          const key = toLocalIso(cursor);
          map.set(key, {
            key,
            label: `${key.slice(8)}/${key.slice(5, 7)}`,
            visitors: 0,
            txCount: 0,
            revenue: 0,
          });
          cursor.setDate(cursor.getDate() + 1);
          safety += 1;
        }
      }
      completedTx.forEach((tx) => {
        const key = (tx.createdAt || '').slice(0, 10);
        if (!key) return;
        const prev = map.get(key) || {
          key,
          label: `${key.slice(8)}/${key.slice(5, 7)}`,
          visitors: 0,
          txCount: 0,
          revenue: 0,
        };
        prev.visitors += tx.visitorCount || 1;
        prev.txCount += 1;
        prev.revenue += tx.total;
        map.set(key, prev);
      });
      return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
    }

    if (visitorGranularity === 'weekly') {
      completedTx.forEach((tx) => {
        const dayKey = (tx.createdAt || '').slice(0, 10);
        if (!dayKey) return;
        const wk = getWeekRangeIso(dayKey);
        const key = wk.from;
        const prev = map.get(key) || {
          key,
          label: `${wk.from.slice(8)}/${wk.from.slice(5, 7)}`,
          visitors: 0,
          txCount: 0,
          revenue: 0,
        };
        prev.visitors += tx.visitorCount || 1;
        prev.txCount += 1;
        prev.revenue += tx.total;
        map.set(key, prev);
      });
      return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
    }

    // monthly
    completedTx.forEach((tx) => {
      const key = (tx.createdAt || '').slice(0, 7);
      if (!key) return;
      const prev = map.get(key) || {
        key,
        label: key,
        visitors: 0,
        txCount: 0,
        revenue: 0,
      };
      prev.visitors += tx.visitorCount || 1;
      prev.txCount += 1;
      prev.revenue += tx.total;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
  }, [completedTx, dateFrom, dateTo, visitorGranularity]);

  const maxVisitors = Math.max(1, ...visitorSeries.map((d) => d.visitors));
  const peakPoint = useMemo(() => {
    if (visitorSeries.length === 0) return null;
    const sorted = [...visitorSeries].sort((a, b) => b.visitors - a.visitors);
    return sorted[0].visitors > 0 ? sorted[0] : null;
  }, [visitorSeries]);

  const itemStats = useMemo(() => {
    const map = new Map<
      string,
      { name: string; category: string; qty: number; revenue: number; hpp: number }
    >();
    completedTx.forEach((tx) => {
      tx.items.forEach((it) => {
        const prev = map.get(it.itemId) || {
          name: it.name,
          category: it.category,
          qty: 0,
          revenue: 0,
          hpp: 0,
        };
        prev.qty += it.qty;
        prev.revenue += it.sell_price_snapshot * it.qty;
        prev.hpp += it.hpp_snapshot * it.qty;
        map.set(it.itemId, prev);
      });
    });
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [completedTx]);

  const categoryStats = useMemo(() => {
    const map = new Map<string, { category: string; qty: number; revenue: number }>();
    itemStats.forEach((it) => {
      const prev = map.get(it.category) || { category: it.category, qty: 0, revenue: 0 };
      prev.qty += it.qty;
      prev.revenue += it.revenue;
      map.set(it.category, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [itemStats]);

  const commissionStats = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        role: string;
        txCount: number;
        omzet: number;
        ratePct: number;
        commission: number;
      }
    >();
    state.staff.forEach((st) => {
      map.set(st.name, {
        name: st.name,
        role: st.role,
        txCount: 0,
        omzet: 0,
        ratePct: st.commissionPct,
        commission: 0,
      });
    });
    completedTx.forEach((tx) => {
      const key = tx.staffName || tx.cashierName || 'Umum';
      const prev = map.get(key) || {
        name: key,
        role: 'Petugas',
        txCount: 0,
        omzet: 0,
        ratePct: tx.commissionRatePct || 0,
        commission: 0,
      };
      prev.txCount += 1;
      prev.omzet += tx.subtotal - tx.discount;
      prev.commission += tx.commissionAmount || 0;
      map.set(key, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.commission - a.commission);
  }, [completedTx, state.staff]);

  const paymentStats = useMemo(() => {
    const methods: ('cash' | 'qris' | 'transfer')[] = ['cash', 'qris', 'transfer'];
    return methods.map((m) => {
      const list = completedTx.filter((t) => t.paymentMethod === m);
      return {
        method: m.toUpperCase(),
        count: list.length,
        total: list.reduce((s, t) => s + t.total, 0),
      };
    });
  }, [completedTx]);

  const channelStats = useMemo(() => {
    return SALES_CHANNELS.map(({ id, label }) => {
      const list = completedTx.filter((t) => t.channel === (id as SalesChannel));
      return {
        channel: label,
        count: list.length,
        total: list.reduce((s, t) => s + t.total, 0),
      };
    });
  }, [completedTx]);

  const handleExportCurrentTab = () => {
    const suffix = `${dateFrom}_sd_${dateTo}_${sortOrder}`;
    if (tab === 'global_ledger' || tab === 'performance') {
      exportRowsToCsv(
        `${tab === 'global_ledger' ? 'riwayat_global' : 'laporan_performa'}_${suffix}.csv`,
        ['No Order', 'Waktu', 'Channel', 'Metode Bayar', 'Kasir', 'Petugas', 'Subtotal', 'Pajak', 'Total'],
        completedTx.map((t) => [
          t.orderNo,
          formatDateTime(t.createdAt),
          channelLabel(t.channel),
          t.paymentMethod.toUpperCase(),
          t.cashierName,
          t.staffName || t.cashierName,
          t.subtotal,
          t.taxAmount || 0,
          t.total,
        ])
      );
      return;
    }
    if (tab === 'visitors') {
      exportRowsToCsv(
        `grafik_pengunjung_${visitorGranularity}_${suffix}.csv`,
        ['Periode', 'Jumlah Pengunjung', 'Jumlah Transaksi', 'Omzet (Rp)'],
        visitorSeries.map((d) => [d.label, d.visitors, d.txCount, d.revenue])
      );
      return;
    }
    if (tab === 'items') {
      exportRowsToCsv(
        `laporan_barang_kategori_${suffix}.csv`,
        ['Barang', 'Kategori', 'Qty', 'Omzet', 'HPP', 'Laba Kotor'],
        itemStats.map((r) => [r.name, r.category, r.qty, r.revenue, r.hpp, r.revenue - r.hpp])
      );
      return;
    }
    if (tab === 'profit_loss') {
      exportRowsToCsv(
        `laporan_laba_rugi_${suffix}.csv`,
        ['Komponen', 'Nominal (Rp)'],
        [
          ['Omzet Kotor (Termasuk Pajak)', totalRevenue],
          ['Pajak Terkumpul', -totalTax],
          ['HPP Snapshot', -totalHppSnapshot],
          ['Laba Kotor', grossProfit],
          ['Pemasukan Lainnya', totalOtherIncome],
          ['Pengeluaran Operasional', -totalExpense],
          ['Laba Bersih', netProfit],
          ['Info Arus Kas: Pembelian Supplier / Konsinyasi', -supplierAndConsignmentOut],
        ]
      );
      return;
    }
    if (tab === 'stock_valuation') {
      exportRowsToCsv(
        `modal_stok_${suffix}.csv`,
        ['Jenis', 'Nama Item', 'Stok', 'Satuan', 'HPP / Satuan (Rp)', 'Nilai Modal (Rp)'],
        stockValuationRows.map((r) => [
          r.group,
          r.name,
          r.stock,
          r.unit,
          Math.round(r.unitCost),
          Math.round(r.value),
        ])
      );
      return;
    }
    if (tab === 'tax') {
      exportRowsToCsv(
        `laporan_pajak_${suffix}.csv`,
        ['No Order', 'Waktu', 'Nama Pajak', 'Tarif %', 'DPP (Rp)', 'Pajak (Rp)', 'Total (Rp)'],
        completedTx.map((t) => [
          t.orderNo,
          formatDateTime(t.createdAt),
          t.taxName || state.settings.taxName,
          t.taxRatePct || 0,
          t.dppAmount ?? Math.max(0, t.total - (t.taxAmount || 0)),
          t.taxAmount || 0,
          t.total,
        ])
      );
      return;
    }
    if (tab === 'commissions') {
      exportRowsToCsv(
        `komisi_staf_${suffix}.csv`,
        ['Nama Staf', 'Jabatan', 'Transaksi', 'Omzet (Rp)', 'Rate Komisi %', 'Total Komisi (Rp)'],
        commissionStats.map((c) => [c.name, c.role, c.txCount, c.omzet, c.ratePct, c.commission])
      );
      return;
    }
    if (tab === 'payments') {
      exportRowsToCsv(
        `laporan_metode_channel_${suffix}.csv`,
        ['Grup', 'Nama', 'Transaksi', 'Total (Rp)'],
        [
          ...paymentStats.map((p) => ['Metode', p.method, p.count, p.total]),
          ...channelStats.map((c) => ['Channel', c.channel, c.count, c.total]),
        ]
      );
      return;
    }
    if (tab === 'shift_variance') {
      exportRowsToCsv(
        `selisih_shift_${suffix}.csv`,
        [
          'Tanggal & Jam Tutup',
          'Kasir / Petugas',
          'Kas Sistem (Rp)',
          'Kas Fisik (Rp)',
          'Selisih (Rp)',
          'Alasan Kasir',
          'Status',
          'Direview Oleh',
        ],
        shiftOnlyVarianceRows.map((sh) => [
          formatDateTime(sh.closedAt || sh.openedAt),
          sh.cashierName,
          sh.expectedCash ?? 0,
          sh.actualCash ?? 0,
          sh.cashDiff ?? 0,
          sh.diffReason || sh.note || '',
          sh.needsReview ? 'Perlu Review' : 'Sudah Dicek',
          sh.reviewedBy || '',
        ])
      );
      return;
    }
    if (tab === 'variance_audit') {
      exportRowsToCsv(
        `selisih_audit_${suffix}.csv`,
        [
          'Jenis',
          'Waktu',
          'Petugas / Kasir',
          'Referensi / Item',
          'Sistem / Saldo Awal',
          'Fisik / Saldo Akhir',
          'Selisih',
          'Alasan / Catatan',
          'Status',
        ],
        [
          ...shiftVarianceRows.map((sh) => [
            'Tutup Shift',
            formatDateTime(sh.closedAt || sh.openedAt),
            sh.cashierName,
            sh.id,
            sh.expectedCash ?? 0,
            sh.actualCash ?? 0,
            sh.cashDiff ?? 0,
            sh.diffReason || sh.note || '',
            sh.needsReview ? 'PERLU REVIEW' : (sh.cashDiff || 0) !== 0 ? 'SELESAI' : 'OK',
          ]),
          ...opnameVarianceLogs.map((l) => [
            'Stok Opname',
            formatDateTime(l.createdAt),
            l.actor,
            `${l.targetName} (${l.unit})`,
            l.balanceAfter - l.qtyChange,
            l.balanceAfter,
            l.qtyChange,
            l.note,
            l.qtyChange === 0 ? 'SESUAI' : 'SELISIH',
          ]),
        ]
      );
      return;
    }
    exportRowsToCsv(
      `arus_stok_${suffix}.csv`,
      ['Waktu', 'Item', 'Alasan', 'Perubahan', 'Sisa', 'Catatan'],
      filteredStockLogs.map((l) => [
        formatDateTime(l.createdAt),
        l.targetName,
        l.reason,
        l.qtyChange,
        l.balanceAfter,
        l.note,
      ])
    );
  };

  // Hitung koordinat SVG Line Chart untuk tab Grafik Pengunjung
  const chartW = 760;
  const chartH = 220;
  const padL = 36;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const chartPoints = visitorSeries.map((d, idx) => {
    const x =
      visitorSeries.length <= 1
        ? padL + plotW / 2
        : padL + (idx / (visitorSeries.length - 1)) * plotW;
    const y = padT + plotH - (d.visitors / maxVisitors) * plotH;
    return { ...d, x, y };
  });
  const linePath = chartPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    chartPoints.length > 0
      ? `${linePath} L ${chartPoints[chartPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(
          1
        )} L ${chartPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';
  const activePoint = hoveredIdx !== null ? chartPoints[hoveredIdx] : peakPoint ? chartPoints.find((p) => p.key === peakPoint.key) : null;

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-6xl mx-auto pb-16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-[#141715]">Laporan Lengkap</h1>
          <p className="text-[13px] text-[#565E59]">
            Filter harian, mingguan, bulanan, atau rentang tanggal bebas dengan sort tanggal & ekspor CSV.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCurrentTab}
          className="min-h-[38px] px-3.5 rounded-xl bg-white border border-accent text-accent text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Ekspor CSV</span>
        </button>
      </div>

      <div role="tablist" aria-label="Tab Laporan Lengkap" className="flex flex-wrap gap-1.5 pb-1">
        {TABS.map((t) => {
          const badge =
            (t.id === 'shift_variance' || t.id === 'variance_audit') &&
            allPendingShiftReviewCount > 0
              ? allPendingShiftReviewCount
              : 0;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`shrink-0 px-3 py-2 rounded-xl text-[13px] font-semibold whitespace-nowrap border transition-colors flex items-center gap-1.5 cursor-pointer ${
                active
                  ? 'bg-accent text-white border-accent shadow-xs'
                  : 'bg-white text-[#141715] border-[#E4E6E2] hover:bg-[#EEF0EC]'
              }`}
            >
              <span>{t.label}</span>
              {badge > 0 && (
                <span
                  title={`${badge} shift berstatus Perlu Review`}
                  aria-label={`${badge} shift perlu review`}
                  className={`min-w-[18px] px-1.5 py-0.5 text-[10px] font-bold rounded-full tabular-nums leading-none text-center ${
                    active ? 'bg-white text-[#991B1B]' : 'bg-[#DC2626] text-white'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Bar Filter Tanggal + Preset Harian/Mingguan/Bulanan + Sort Tanggal */}
      <div className="bg-white rounded-2xl border border-[#E4E6E2] p-3 flex flex-wrap items-center gap-2 text-[12px]">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-[#565E59]">Dari</span>
          <input
            type="date"
            aria-label="Tanggal mulai"
            value={draftFrom}
            onChange={(e) => {
              setDraftFrom(e.target.value);
              setActivePreset('custom');
            }}
            className="h-9 px-2.5 rounded-lg border border-[#D4D8D1] bg-white tabular-nums"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-[#565E59]">Sampai</span>
          <input
            type="date"
            aria-label="Tanggal akhir"
            value={draftTo}
            onChange={(e) => {
              setDraftTo(e.target.value);
              setActivePreset('custom');
            }}
            className="h-9 px-2.5 rounded-lg border border-[#D4D8D1] bg-white tabular-nums"
          />
        </div>
        <button
          type="button"
          onClick={applyManualRange}
          className={`h-9 px-3.5 rounded-lg font-bold transition-colors cursor-pointer ${
            isDirtyDate
              ? 'bg-accent text-white shadow-xs'
              : 'bg-[#EBF3EE] text-accent border border-[#D1E3D8] hover:bg-[#DDECE3]'
          }`}
        >
          Terapkan
        </button>
        {isDirtyDate && (
          <span className="text-[11px] text-[#92400E] font-medium">
            Klik Terapkan untuk memfilter
          </span>
        )}
        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
          {(
            [
              { id: 'today', label: 'Harian' },
              { id: 'weekly', label: 'Mingguan' },
              { id: 'month', label: 'Bulanan' },
            ] as const
          ).map((p) => {
            const active = activePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => applyPreset(p.id)}
                className={`px-3 h-8 rounded-lg border font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent text-white border-accent'
                    : 'bg-[#F6F7F5] text-[#141715] border-[#E4E6E2] hover:bg-[#EEF0EC]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="px-3 h-8 rounded-lg border border-[#D4D8D1] bg-white text-[#141715] font-semibold inline-flex items-center gap-1 hover:bg-[#F6F7F5] cursor-pointer"
            title="Urutkan tanggal"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-accent" />
            <span>{sortOrder === 'desc' ? 'Terbaru' : 'Terlama'}</span>
          </button>
        </div>
      </div>

      {tab === 'global_ledger' && (
        <FinanceReportsViews
          mode="reports"
          state={state}
          dateFrom={dateFrom}
          dateTo={dateTo}
          sortOrder={sortOrder}
        />
      )}

      {tab === 'performance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Omzet (Termasuk Pajak)</div>
              <div className="text-[19px] font-bold text-accent tabular-nums mt-1">
                {formatRupiah(totalRevenue)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Transaksi</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">{totalTx} nota</div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Pengunjung</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">{totalVisitors} orang</div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Rata-rata Nota</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">{formatRupiah(avgTicket)}</div>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[680px] text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-3 px-4">Order</th>
                    <th className="py-3 px-3">Waktu</th>
                    <th className="py-3 px-3">Channel</th>
                    <th className="py-3 px-3">Kasir / Petugas</th>
                    <th className="py-3 px-3">Bayar</th>
                    <th className="py-3 px-4 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {completedTx.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 px-4 font-semibold">{tx.orderNo}</td>
                      <td className="py-2.5 px-3 tabular-nums text-[#565E59]">
                        {formatDateTime(tx.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">{channelLabel(tx.channel)}</td>
                      <td className="py-2.5 px-3">
                        {tx.cashierName}
                        {tx.staffName && tx.staffName !== tx.cashierName ? ` · ${tx.staffName}` : ''}
                      </td>
                      <td className="py-2.5 px-3 uppercase">{tx.paymentMethod}</td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums">
                        {formatRupiah(tx.total)}
                      </td>
                    </tr>
                  ))}
                  {completedTx.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#565E59]">
                        Belum ada transaksi pada rentang tanggal ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'visitors' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Pengunjung</div>
              <div className="text-[20px] font-bold text-accent tabular-nums mt-1">
                {totalVisitors} orang
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">
                Rata-rata /{' '}
                {visitorGranularity === 'hourly'
                  ? 'Jam'
                  : visitorGranularity === 'daily'
                    ? 'Hari'
                    : visitorGranularity === 'weekly'
                      ? 'Minggu'
                      : 'Bulan'}
              </div>
              <div className="text-[20px] font-bold tabular-nums mt-1">
                {visitorSeries.length > 0
                  ? (totalVisitors / visitorSeries.length).toFixed(1)
                  : '0'}{' '}
                orang
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4 col-span-2 sm:col-span-1">
              <div className="text-[12px] text-[#565E59]">Waktu Teramai</div>
              <div className="text-[16px] font-bold tabular-nums mt-1">
                {peakPoint ? `${peakPoint.label} (${peakPoint.visitors} org)` : '-'}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-[15px] text-[#141715]">
                  Grafik Garis Pengunjung
                </h3>
                {activePoint && (
                  <p className="text-[12px] text-[#565E59] tabular-nums">
                    Titik aktif: <strong className="text-[#141715]">{activePoint.label}</strong> ·{' '}
                    {activePoint.visitors} pengunjung · {activePoint.txCount} nota ·{' '}
                    {formatRupiah(activePoint.revenue)}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 text-[12px]">
                {(
                  [
                    ['hourly', 'Per Jam'],
                    ['daily', 'Harian'],
                    ['weekly', 'Mingguan'],
                    ['monthly', 'Bulanan'],
                  ] as const
                ).map(([g, label]) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setVisitorGranularity(g);
                      setHoveredIdx(null);
                    }}
                    className={`px-3 h-8 rounded-lg border font-semibold cursor-pointer ${
                      visitorGranularity === g
                        ? 'bg-accent text-white border-accent'
                        : 'bg-[#F6F7F5] text-[#141715] border-[#E4E6E2]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {chartPoints.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[#565E59]">
                Belum ada data pengunjung pada rentang tanggal ini.
              </div>
            ) : (
              <div className="overflow-x-auto pb-1">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full min-w-[520px] h-auto select-none"
                  role="img"
                  aria-label="Grafik garis pengunjung"
                >
                  {/* Garis grid horizontal */}
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                    const y = padT + plotH - frac * plotH;
                    const val = Math.round(maxVisitors * frac);
                    return (
                      <g key={frac}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="#E4E6E2"
                          strokeDasharray={frac === 0 ? undefined : '4 4'}
                        />
                        <text
                          x={padL - 8}
                          y={y + 4}
                          textAnchor="end"
                          fontSize="10"
                          fill="#565E59"
                        >
                          {val}
                        </text>
                      </g>
                    );
                  })}

                  {/* Area tipis di bawah garis */}
                  <path d={areaPath} fill="#1B4332" fillOpacity="0.1" />
                  {/* Garis utama */}
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#1B4332"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />

                  {/* Titik & label sumbu X */}
                  {chartPoints.map((p, idx) => {
                    const step = Math.max(1, Math.ceil(chartPoints.length / 12));
                    const showLabel = idx % step === 0 || idx === chartPoints.length - 1;
                    const isActive = hoveredIdx === idx;
                    return (
                      <g
                        key={p.key}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onClick={() => setHoveredIdx(idx)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={isActive ? 5.5 : 3.5}
                          fill={isActive ? '#1B4332' : '#FFFFFF'}
                          stroke="#1B4332"
                          strokeWidth="2"
                        />
                        {showLabel && (
                          <text
                            x={p.x}
                            y={chartH - 10}
                            textAnchor="middle"
                            fontSize="10"
                            fill="#565E59"
                          >
                            {p.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'items' && (
        <div className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Peringkat Barang Terlaris
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[480px] text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Item</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Omzet</th>
                    <th className="py-2.5 px-4 text-right">Laba Kotor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {itemStats.map((it) => (
                    <tr key={it.name}>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold">{it.name}</div>
                        <div className="text-[11px] text-[#565E59]">{it.category}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{it.qty}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                        {formatRupiah(it.revenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-[#166534]">
                        {formatRupiah(it.revenue - it.hpp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden h-fit">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Ringkasan per Kategori
            </div>
            <div className="divide-y divide-[#E4E6E2] text-[13px]">
              {categoryStats.map((c) => (
                <div key={c.category} className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <div className="font-semibold uppercase text-[12px]">{c.category}</div>
                    <div className="text-[11px] text-[#565E59] tabular-nums">{c.qty} terjual</div>
                  </div>
                  <div className="font-bold tabular-nums">{formatRupiah(c.revenue)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'profit_loss' && (
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 max-w-xl space-y-3 text-[14px] tabular-nums">
          <div className="flex justify-between py-2 border-b border-[#F0F1EE]">
            <span className="text-[#565E59]">Omzet Penjualan (Termasuk Pajak)</span>
            <span className="font-bold">{formatRupiah(totalRevenue)}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#F0F1EE]">
            <span className="text-[#565E59]">Pajak Terkumpul ({state.settings.taxName})</span>
            <span className="font-semibold text-[#92400E]">-{formatRupiah(totalTax)}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#F0F1EE]">
            <span className="text-[#565E59]">Total HPP (Snapshot)</span>
            <span className="font-bold text-[#991B1B]">-{formatRupiah(totalHppSnapshot)}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#E4E6E2] font-bold">
            <span>Laba Kotor</span>
            <span className={grossProfit >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'}>
              {formatRupiah(grossProfit)}
            </span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#F0F1EE]">
            <span className="text-[#565E59]">Pemasukan Lainnya</span>
            <span className="font-semibold text-[#166534]">+{formatRupiah(totalOtherIncome)}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#E4E6E2]">
            <span className="text-[#565E59]">Pengeluaran Operasional</span>
            <span className="font-semibold text-[#991B1B]">-{formatRupiah(totalExpense)}</span>
          </div>
          <div className="flex justify-between pt-3 text-[18px] font-bold">
            <span>Laba Bersih</span>
            <span className={netProfit >= 0 ? 'text-accent' : 'text-[#991B1B]'}>
              {formatRupiah(netProfit)}
            </span>
          </div>
          <div className="pt-2 border-t border-dashed border-[#E4E6E2] text-[12px] text-[#565E59] flex justify-between gap-3">
            <span>Kas Keluar Pembelian Supplier / Konsinyasi (Info Arus Kas)</span>
            <span className="font-semibold tabular-nums shrink-0">
              {formatRupiah(supplierAndConsignmentOut)}
            </span>
          </div>
        </div>
      )}

      {tab === 'stock_valuation' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Modal Tertahan</div>
              <div className="text-[19px] font-bold text-accent tabular-nums mt-1">
                {formatRupiah(totalStockCapital)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Modal Bahan Baku</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">
                {formatRupiah(ingredientCapital)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Modal Barang Jadi</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">
                {formatRupiah(finishedCapital)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Item Kritis / Habis</div>
              <div className="text-[19px] font-bold text-[#991B1B] tabular-nums mt-1">
                {criticalStockCount} item
              </div>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[14px]">Rincian Modal per Item</span>
              <span className="text-[11px] text-[#565E59]">
                Valuasi: {state.settings.costMethod === 'latest' ? 'Harga Baru' : 'Moving Average'} (estimasi stok saat ini)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[640px] text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Item</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3 text-right">Stok</th>
                    <th className="py-2.5 px-3 text-right">HPP / Satuan</th>
                    <th className="py-2.5 px-4 text-right">Nilai Modal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {stockValuationRows.map((r) => {
                    const isCritical = r.stock <= r.minStock;
                    return (
                      <tr key={`${r.group}_${r.id}`}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-[#141715]">{r.name}</div>
                          {isCritical && (
                            <span className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEE2E2] text-[#991B1B]">
                              {r.stock <= 0 ? 'Habis' : 'Kritis'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[#565E59]">{r.group}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {Number(r.stock.toFixed(3))} {r.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatRupiah(r.unitCost)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums font-bold">
                          {formatRupiah(r.value)}
                        </td>
                      </tr>
                    );
                  })}
                  {stockValuationRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#565E59]">
                        Belum ada data bahan baku atau barang jadi.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'tax' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Dasar Pengenaan Pajak (DPP)</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">{formatRupiah(totalDpp)}</div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">
                Total Pajak ({state.settings.taxName} {state.settings.taxRatePct}%)
              </div>
              <div className="text-[19px] font-bold text-[#92400E] tabular-nums mt-1">
                {formatRupiah(totalTax)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4 col-span-2 sm:col-span-1">
              <div className="text-[12px] text-[#565E59]">Total Nota Setelah Pajak</div>
              <div className="text-[19px] font-bold text-accent tabular-nums mt-1">
                {formatRupiah(totalRevenue)}
              </div>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[600px] text-[13px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-3 px-4">Order</th>
                    <th className="py-3 px-3">Waktu</th>
                    <th className="py-3 px-3 text-right">DPP</th>
                    <th className="py-3 px-3 text-right">Pajak</th>
                    <th className="py-3 px-4 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {completedTx.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-4 font-semibold">{t.orderNo}</td>
                      <td className="py-2.5 px-3 tabular-nums text-[#565E59]">
                        {formatDateTime(t.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {formatRupiah(t.dppAmount ?? Math.max(0, t.total - (t.taxAmount || 0)))}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[#92400E]">
                        {formatRupiah(t.taxAmount || 0)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-bold">
                        {formatRupiah(t.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'commissions' && (
        <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
            Rekap Komisi Staf ({dateFrom} s/d {dateTo})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px] text-[13px]">
              <thead>
                <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                  <th className="py-3 px-4">Nama Staf</th>
                  <th className="py-3 px-3">Jabatan</th>
                  <th className="py-3 px-3 text-right">Nota</th>
                  <th className="py-3 px-3 text-right">Omzet</th>
                  <th className="py-3 px-3 text-right">Rate</th>
                  <th className="py-3 px-4 text-right">Komisi (Rp)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E6E2]/80">
                {commissionStats.map((c) => (
                  <tr key={c.name}>
                    <td className="py-2.5 px-4 font-bold">{c.name}</td>
                    <td className="py-2.5 px-3 text-[#565E59]">{c.role}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{c.txCount}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{formatRupiah(c.omzet)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{c.ratePct}%</td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-bold text-accent">
                      {formatRupiah(c.commission)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Metode Pembayaran
            </div>
            <div className="divide-y divide-[#E4E6E2] text-[13px]">
              {paymentStats.map((p) => (
                <div key={p.method} className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold">{p.method}</div>
                    <div className="text-[12px] text-[#565E59] tabular-nums">{p.count} transaksi</div>
                  </div>
                  <div className="font-bold tabular-nums">{formatRupiah(p.total)}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Breakdown Channel Penjualan
            </div>
            <div className="divide-y divide-[#E4E6E2] text-[13px]">
              {channelStats.map((c) => (
                <div key={c.channel} className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold">{c.channel}</div>
                    <div className="text-[12px] text-[#565E59] tabular-nums">{c.count} transaksi</div>
                  </div>
                  <div className="font-bold tabular-nums">{formatRupiah(c.total)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'stock_flow' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Mutasi Arus Stok ({filteredStockLogs.length})
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left border-collapse min-w-[680px] text-[12px]">
                <thead className="sticky top-0 bg-[#FAFBFA]">
                  <tr className="border-b border-[#E4E6E2] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Waktu</th>
                    <th className="py-2.5 px-3">Item</th>
                    <th className="py-2.5 px-3">Alasan</th>
                    <th className="py-2.5 px-3 text-right">Perubahan</th>
                    <th className="py-2.5 px-3 text-right">Sisa</th>
                    <th className="py-2.5 px-4">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {filteredStockLogs.slice(0, 120).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-4 tabular-nums text-[#565E59]">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-semibold">{log.targetName}</td>
                      <td className="py-2 px-3 uppercase">{log.reason}</td>
                      <td
                        className={`py-2 px-3 text-right tabular-nums font-bold ${
                          log.qtyChange >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'
                        }`}
                      >
                        {log.qtyChange > 0 ? '+' : ''}
                        {log.qtyChange} {log.unit}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {log.balanceAfter} {log.unit}
                      </td>
                      <td className="py-2 px-4 text-[#565E59]">{log.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Pembelian Supplier ({filteredPurchases.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[600px] text-[12px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Waktu</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Item</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {filteredPurchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 px-4 tabular-nums text-[#565E59]">
                        {formatDateTime(p.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-semibold">{p.supplierName}</td>
                      <td className="py-2 px-3">
                        {p.targetName} ({p.qty} {p.unit})
                      </td>
                      <td className="py-2 px-4 text-right tabular-nums font-bold">
                        {formatRupiah(p.totalCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'variance_audit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Shift Perlu Review</div>
              <div
                className={`text-[19px] font-bold tabular-nums mt-1 ${
                  pendingShiftReviewInRange > 0 ? 'text-[#991B1B]' : 'text-[#166534]'
                }`}
              >
                {pendingShiftReviewInRange} shift
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Shift Ditutup</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">
                {shiftVarianceRows.length} shift
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4 col-span-2 lg:col-span-1">
              <div className="text-[12px] text-[#565E59]">Catatan Selisih Opname</div>
              <div className="text-[19px] font-bold tabular-nums mt-1">
                {opnameVarianceLogs.length} item
              </div>
            </div>
          </div>
          {allPendingShiftReviewCount > 0 && (
            <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[12px] text-[#991B1B] flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Terdapat {allPendingShiftReviewCount} laporan tutup shift berstatus PERLU REVIEW.
              </span>
            </div>
          )}
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Rekap Selisih Tutup Shift ({dateFrom} s/d {dateTo})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px] text-[12px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Tanggal</th>
                    <th className="py-2.5 px-3">Kasir</th>
                    <th className="py-2.5 px-3 text-right">Kas Sistem</th>
                    <th className="py-2.5 px-3 text-right">Kas Fisik</th>
                    <th className="py-2.5 px-3 text-right">Selisih</th>
                    <th className="py-2.5 px-3">Alasan Kasir</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {shiftVarianceRows.map((sh) => {
                    const diff = sh.cashDiff || 0;
                    const needsReview = Boolean(sh.needsReview);
                    const statusLabel = needsReview
                      ? 'PERLU REVIEW'
                      : diff !== 0
                        ? 'SELESAI'
                        : 'OK';
                    return (
                      <tr key={sh.id} className={needsReview ? 'bg-[#FEF2F2]/60' : undefined}>
                        <td className="py-2.5 px-4 tabular-nums text-[#565E59]">
                          {formatDateTime(sh.closedAt || sh.openedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#141715]">
                          {sh.cashierName}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatRupiah(sh.expectedCash || 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatRupiah(sh.actualCash || 0)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right tabular-nums font-bold ${
                            diff === 0
                              ? 'text-[#166534]'
                              : diff < 0
                                ? 'text-[#991B1B]'
                                : 'text-[#92400E]'
                          }`}
                        >
                          {diff > 0 ? '+' : ''}
                          {formatRupiah(diff)}
                        </td>
                        <td className="py-2.5 px-3 text-[#565E59] max-w-[200px]">
                          {sh.diffReason || sh.note || '-'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                              needsReview
                                ? 'bg-[#FEE2E2] text-[#991B1B]'
                                : diff !== 0
                                  ? 'bg-[#DCFCE7] text-[#166534]'
                                  : 'bg-[#EEF0EC] text-[#565E59]'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {needsReview && mode === 'owner' ? (
                            <button
                              type="button"
                              onClick={() => onMarkShiftReviewed(sh.id)}
                              className="min-h-[30px] px-2.5 rounded-lg bg-accent text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Tandai Sudah Direview</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#7A827D]">
                              {sh.reviewedBy ? `Oleh ${sh.reviewedBy}` : '-'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {shiftVarianceRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#565E59]">
                        Belum ada data tutup shift pada rentang tanggal ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Rekap Selisih Stok Opname ({opnameVarianceLogs.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[680px] text-[12px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Tanggal</th>
                    <th className="py-2.5 px-3">Item</th>
                    <th className="py-2.5 px-3 text-right">Sistem</th>
                    <th className="py-2.5 px-3 text-right">Fisik</th>
                    <th className="py-2.5 px-3 text-right">Selisih</th>
                    <th className="py-2.5 px-3">Petugas</th>
                    <th className="py-2.5 px-4">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {opnameVarianceLogs.map((log) => {
                    const beforeQty = log.balanceAfter - log.qtyChange;
                    return (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4 tabular-nums text-[#565E59]">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#141715]">
                          {log.targetName}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {beforeQty} {log.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {log.balanceAfter} {log.unit}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right tabular-nums font-bold ${
                            log.qtyChange === 0
                              ? 'text-[#166534]'
                              : log.qtyChange < 0
                                ? 'text-[#991B1B]'
                                : 'text-[#92400E]'
                          }`}
                        >
                          {log.qtyChange > 0 ? '+' : ''}
                          {log.qtyChange} {log.unit}
                        </td>
                        <td className="py-2.5 px-3 text-[#565E59]">{log.actor}</td>
                        <td className="py-2.5 px-4 text-[#565E59]">{log.note || '-'}</td>
                      </tr>
                    );
                  })}
                  {opnameVarianceLogs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#565E59]">
                        Belum ada catatan selisih stok opname pada rentang tanggal ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'shift_variance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Shift Berselisih</div>
              <div className="text-[20px] font-bold text-[#141715] tabular-nums mt-1">
                {shiftOnlyVarianceRows.length} shift
              </div>
              <div className="text-[11px] text-[#7A827D] mt-0.5">
                Periode {dateFrom} s/d {dateTo}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Total Nominal Selisih</div>
              <div
                className={`text-[20px] font-bold tabular-nums mt-1 ${
                  totalShiftDiffNet === 0
                    ? 'text-[#166534]'
                    : totalShiftDiffNet < 0
                      ? 'text-[#991B1B]'
                      : 'text-[#92400E]'
                }`}
              >
                {totalShiftDiffNet > 0 ? '+' : ''}
                {formatRupiah(totalShiftDiffNet)}
              </div>
              <div className="text-[11px] text-[#7A827D] tabular-nums mt-0.5">
                Lebih {formatRupiah(totalShiftDiffPlus)} · Kurang{' '}
                {formatRupiah(Math.abs(totalShiftDiffMinus))}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
              <div className="text-[12px] text-[#565E59]">Menunggu Review</div>
              <div
                className={`text-[20px] font-bold tabular-nums mt-1 ${
                  pendingShiftReviewInRange > 0 ? 'text-[#991B1B]' : 'text-[#166534]'
                }`}
              >
                {pendingShiftReviewInRange} shift
              </div>
              <div className="text-[11px] text-[#7A827D] mt-0.5">
                {pendingShiftReviewInRange > 0 ? 'Status: Perlu Review' : 'Semua sudah dicek'}
              </div>
            </div>
          </div>
          {allPendingShiftReviewCount > 0 && (
            <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[12px] text-[#991B1B] flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Ada {allPendingShiftReviewCount} tutup shift berstatus Perlu Review.</span>
            </div>
          )}
          <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
              Daftar Shift Berselisih ({dateFrom} s/d {dateTo})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[840px] text-[12px]">
                <thead>
                  <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                    <th className="py-2.5 px-4">Tanggal & Jam Tutup</th>
                    <th className="py-2.5 px-3">Kasir / Petugas</th>
                    <th className="py-2.5 px-3 text-right">Kas Sistem</th>
                    <th className="py-2.5 px-3 text-right">Kas Fisik</th>
                    <th className="py-2.5 px-3 text-right">Selisih (Rp)</th>
                    <th className="py-2.5 px-3">Alasan Kasir</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E6E2]/80">
                  {shiftOnlyVarianceRows.map((sh) => {
                    const diff = sh.cashDiff || 0;
                    const needsReview = Boolean(sh.needsReview);
                    return (
                      <tr key={sh.id} className={needsReview ? 'bg-[#FEF2F2]/60' : undefined}>
                        <td className="py-2.5 px-4 tabular-nums text-[#565E59]">
                          {formatDateTime(sh.closedAt || sh.openedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#141715]">
                          {sh.cashierName}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatRupiah(sh.expectedCash || 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatRupiah(sh.actualCash || 0)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right tabular-nums font-bold ${
                            diff < 0 ? 'text-[#991B1B]' : 'text-[#92400E]'
                          }`}
                        >
                          {diff > 0 ? '+' : ''}
                          {formatRupiah(diff)}
                        </td>
                        <td className="py-2.5 px-3 text-[#565E59] max-w-[210px]">
                          {sh.diffReason || sh.note || '-'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                              needsReview
                                ? 'bg-[#FEE2E2] text-[#991B1B]'
                                : 'bg-[#DCFCE7] text-[#166534]'
                            }`}
                          >
                            {needsReview ? 'Perlu Review' : 'Sudah Dicek'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {needsReview && mode === 'owner' ? (
                            <button
                              type="button"
                              onClick={() => onMarkShiftReviewed(sh.id)}
                              className="min-h-[30px] px-2.5 rounded-lg bg-accent text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Tandai Sudah Dicek</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#7A827D]">
                              {sh.reviewedBy ? `Oleh ${sh.reviewedBy}` : '-'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {shiftOnlyVarianceRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#565E59]">
                        Tidak ada shift berselisih pada rentang tanggal ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
