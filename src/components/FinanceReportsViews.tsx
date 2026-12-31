import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Search, Wallet } from 'lucide-react';
import type {
  AppState,
  GlobalCashflowSummary,
  LedgerDirection,
  LedgerSourceType,
  UnifiedLedgerRow,
} from '../lib/types';
import { exportRowsToCsv, formatDateTime, formatRupiah } from '../lib/format';
import { isDateInRange } from '../lib/image';

interface FinanceReportsViewsProps {
  mode: 'finance' | 'reports';
  state: AppState;
  dateFrom?: string;
  dateTo?: string;
  sortOrder?: 'desc' | 'asc';
}

export function buildUnifiedLedger(
  state: AppState,
  options?: { dateFrom?: string; dateTo?: string; sortOrder?: 'desc' | 'asc' }
): {
  rows: UnifiedLedgerRow[];
  summary: GlobalCashflowSummary;
} {
  const dateFrom = options?.dateFrom || '';
  const dateTo = options?.dateTo || '';
  const sortOrder = options?.sortOrder || 'desc';
  const matchDate = (iso: string) => {
    if (!dateFrom && !dateTo) return true;
    return isDateInRange(iso, dateFrom, dateTo);
  };

  const rows: UnifiedLedgerRow[] = [];
  let posCompletedTotal = 0;
  let posVoidedTotal = 0;
  let financeIncomeTotal = 0;
  let financeExpenseTotal = 0;
  let supplierPurchaseTotal = 0;
  let consignmentPaidTotal = 0;
  let cashMovementInTotal = 0;
  let cashMovementOutTotal = 0;

  for (const tx of state.transactions) {
    if (!matchDate(tx.createdAt)) continue;
    const isVoided = tx.status === 'voided';
    if (isVoided) posVoidedTotal += tx.total;
    else posCompletedTotal += tx.total;
    rows.push({
      id: `pos:${tx.id}`,
      source: 'pos_sale',
      sourceLabel: 'Penjualan POS',
      refNo: tx.orderNo,
      title: `${tx.items.length} item · ${tx.tableOrQueue || tx.channel}`,
      subtitle: tx.voidReason ? `Void: ${tx.voidReason}` : `Bayar: ${tx.paymentMethod.toUpperCase()}`,
      direction: isVoided ? 'neutral' : 'in',
      amount: tx.total,
      channel: tx.channel,
      paymentMethod: tx.paymentMethod,
      actor: tx.cashierName || tx.staffName || 'Kasir',
      shiftId: tx.shiftId,
      status: isVoided ? 'voided' : 'completed',
      createdAt: tx.createdAt,
      rawId: tx.id,
    });
  }

  for (const fe of state.financeEntries) {
    if (!matchDate(fe.createdAt)) continue;
    const isIn = fe.type === 'income';
    if (isIn) financeIncomeTotal += fe.amount;
    else financeExpenseTotal += fe.amount;
    rows.push({
      id: `fin:${fe.id}`,
      source: 'finance_entry',
      sourceLabel: 'Jurnal Keuangan',
      refNo: fe.id.slice(0, 8).toUpperCase(),
      title: fe.category,
      subtitle: fe.note || (fe.includeInCashDrawer ? 'Masuk laci kas' : 'Non-kas'),
      direction: isIn ? 'in' : 'out',
      amount: fe.amount,
      channel: 'internal',
      actor: fe.staffName || fe.actor || 'Owner',
      status: 'completed',
      createdAt: fe.createdAt,
      rawId: fe.id,
    });
  }

  for (const cm of state.cashMovements) {
    if (!matchDate(cm.createdAt)) continue;
    const isIn = cm.type === 'in';
    if (isIn) cashMovementInTotal += cm.amount;
    else cashMovementOutTotal += cm.amount;
    rows.push({
      id: `cm:${cm.id}`,
      source: 'cash_movement',
      sourceLabel: 'Kas Shift',
      refNo: cm.id.slice(0, 8).toUpperCase(),
      title: cm.category || (isIn ? 'Kas Masuk' : 'Kas Keluar'),
      subtitle: cm.note,
      direction: isIn ? 'in' : 'out',
      amount: cm.amount,
      channel: 'internal',
      actor: cm.actor || 'Kasir',
      shiftId: cm.shiftId,
      status: 'completed',
      createdAt: cm.createdAt,
      rawId: cm.id,
    });
  }

  for (const sp of state.supplierPurchases) {
    if (!matchDate(sp.createdAt)) continue;
    supplierPurchaseTotal += sp.totalCost;
    rows.push({
      id: `sup:${sp.id}`,
      source: 'supplier_purchase',
      sourceLabel: 'Belanja Supplier',
      refNo: sp.id.slice(0, 8).toUpperCase(),
      title: `${sp.targetName} (${sp.qty} ${sp.unit})`,
      subtitle: sp.supplierName || sp.note,
      direction: 'out',
      amount: sp.totalCost,
      channel: 'internal',
      actor: sp.staffName || sp.actor || 'Owner',
      status: 'completed',
      createdAt: sp.createdAt,
      rawId: sp.id,
    });
  }

  for (const c of state.consignments) {
    const rawDate = c.updatedAt || c.createdAt;
    if (!matchDate(rawDate)) continue;
    const paid = Math.max(0, c.paidAmount || 0);
    consignmentPaidTotal += paid;
    const isSettled = c.status === 'settled' || (paid > 0 && paid >= c.qtySold * c.unitCost);
    rows.push({
      id: `con:${c.id}`,
      source: 'consignment',
      sourceLabel: 'Konsinyasi',
      refNo: c.id.slice(0, 8).toUpperCase(),
      title: `${c.itemName} · ${c.consignorName}`,
      subtitle: `Terjual ${c.qtySold}/${c.qtyInitial} · Dibayar ${formatRupiah(paid)}`,
      direction: paid > 0 ? 'out' : 'neutral',
      amount: paid > 0 ? paid : c.qtySold * c.unitCost,
      channel: 'internal',
      paymentMethod: c.paymentMethod,
      actor: c.actor || 'Owner',
      status: isSettled ? 'settled' : 'unpaid',
      createdAt: rawDate,
      rawId: c.id,
    });
  }

  rows.sort((a, b) => {
    const ta = Date.parse(a.createdAt || '') || 0;
    const tb = Date.parse(b.createdAt || '') || 0;
    return sortOrder === 'asc' ? ta - tb : tb - ta;
  });

  const totalIn = posCompletedTotal + financeIncomeTotal + cashMovementInTotal;
  const totalOut =
    financeExpenseTotal +
    cashMovementOutTotal +
    supplierPurchaseTotal +
    consignmentPaidTotal;

  return {
    rows,
    summary: {
      totalIn,
      totalOut,
      netFlow: totalIn - totalOut,
      posCompletedTotal,
      posVoidedTotal,
      financeIncomeTotal,
      financeExpenseTotal,
      supplierPurchaseTotal,
      consignmentPaidTotal,
      cashMovementInTotal,
      cashMovementOutTotal,
    },
  };
}

export const FinanceReportsViews: React.FC<FinanceReportsViewsProps> = ({
  mode,
  state,
  dateFrom,
  dateTo,
  sortOrder = 'desc',
}) => {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | LedgerSourceType>('all');
  const [dirFilter, setDirFilter] = useState<'all' | LedgerDirection>('all');

  const { rows, summary } = useMemo(
    () => buildUnifiedLedger(state, { dateFrom, dateTo, sortOrder }),
    [state, dateFrom, dateTo, sortOrder]
  );

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
      if (dirFilter !== 'all' && r.direction !== dirFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.refNo.toLowerCase().includes(q) ||
        r.sourceLabel.toLowerCase().includes(q) ||
        r.actor.toLowerCase().includes(q) ||
        (r.subtitle || '').toLowerCase().includes(q)
      );
    });
  }, [rows, query, sourceFilter, dirFilter]);

  const handleExport = () => {
    exportRowsToCsv(
      `riwayat_transaksi_global_${mode}.csv`,
      ['Waktu', 'Sumber', 'Referensi', 'Keterangan', 'Arah', 'Nominal', 'Status', 'Pelaku'],
      filteredRows.map((r) => [
        r.createdAt,
        r.sourceLabel,
        r.refNo,
        `${r.title}${r.subtitle ? ` (${r.subtitle})` : ''}`,
        r.direction === 'in' ? 'Masuk' : r.direction === 'out' ? 'Keluar' : 'Netral',
        r.amount,
        r.status,
        r.actor,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-[#141715]">
            {mode === 'finance' ? 'Arus Keuangan Global' : 'Laporan & Riwayat Transaksi'}
          </h1>
          <p className="text-[13px] text-[#565E59]">
            Rekap total pemasukan, pengeluaran, dan gabungan seluruh riwayat transaksi.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="min-h-[40px] px-3.5 rounded-xl border border-[#D4D8D1] bg-white text-[#141715] text-[12px] font-semibold flex items-center gap-1.5 hover:bg-[#F6F7F5] cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Ekspor CSV</span>
        </button>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="flex items-center justify-between text-[12px] text-[#565E59]">
            <span>Total Pemasukan Global</span>
            <ArrowDownLeft className="w-4 h-4 text-[#166534]" />
          </div>
          <div className="text-[20px] font-bold text-[#166534] tabular-nums mt-1">
            {formatRupiah(summary.totalIn)}
          </div>
          <div className="text-[11px] text-[#565E59] mt-1 tabular-nums">
            POS: {formatRupiah(summary.posCompletedTotal)} · Jurnal:{' '}
            {formatRupiah(summary.financeIncomeTotal)} · Kas:{' '}
            {formatRupiah(summary.cashMovementInTotal)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="flex items-center justify-between text-[12px] text-[#565E59]">
            <span>Total Pengeluaran Global</span>
            <ArrowUpRight className="w-4 h-4 text-[#991B1B]" />
          </div>
          <div className="text-[20px] font-bold text-[#991B1B] tabular-nums mt-1">
            {formatRupiah(summary.totalOut)}
          </div>
          <div className="text-[11px] text-[#565E59] mt-1 tabular-nums">
            Jurnal: {formatRupiah(summary.financeExpenseTotal)} · Supplier:{' '}
            {formatRupiah(summary.supplierPurchaseTotal)} · Konsinyasi:{' '}
            {formatRupiah(summary.consignmentPaidTotal)} · Kas:{' '}
            {formatRupiah(summary.cashMovementOutTotal)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="flex items-center justify-between text-[12px] text-[#565E59]">
            <span>Arus Bersih Global</span>
            <Wallet className="w-4 h-4 text-[#1B4332]" />
          </div>
          <div
            className={`text-[20px] font-bold tabular-nums mt-1 ${
              summary.netFlow >= 0 ? 'text-[#1B4332]' : 'text-[#991B1B]'
            }`}
          >
            {formatRupiah(summary.netFlow)}
          </div>
          <div className="text-[11px] text-[#565E59] mt-1 tabular-nums">
            POS Void (non-arus): {formatRupiah(summary.posVoidedTotal)}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[#565E59] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari no. order, keterangan, sumber, atau pelaku..."
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-[#E4E6E2] text-[13px]"
          />
        </div>
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as 'all' | LedgerSourceType)}
          className="h-10 px-3 rounded-xl bg-white border border-[#E4E6E2] text-[12px] font-semibold"
        >
          <option value="all">Semua Sumber</option>
          <option value="pos_sale">Penjualan POS</option>
          <option value="finance_entry">Jurnal Keuangan</option>
          <option value="cash_movement">Kas Shift</option>
          <option value="supplier_purchase">Belanja Supplier</option>
          <option value="consignment">Konsinyasi</option>
        </select>
        <select
          value={dirFilter}
          onChange={(e) => setDirFilter(e.target.value as 'all' | LedgerDirection)}
          className="h-10 px-3 rounded-xl bg-white border border-[#E4E6E2] text-[12px] font-semibold"
        >
          <option value="all">Semua Arah</option>
          <option value="in">Masuk (+)</option>
          <option value="out">Keluar (-)</option>
          <option value="neutral">Netral / Void</option>
        </select>
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                <th className="py-3 px-4">Waktu</th>
                <th className="py-3 px-3">Sumber</th>
                <th className="py-3 px-3">Referensi & Keterangan</th>
                <th className="py-3 px-3">Pelaku</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-4 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E6E2]/80 text-[13px]">
              {filteredRows.map((r) => (
                <tr key={r.id} className="hover:bg-[#FAFBFA]">
                  <td className="py-2.5 px-4 tabular-nums text-[12px] text-[#565E59] whitespace-nowrap">
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-md bg-[#EEF0EC] text-[#141715] text-[11px] font-semibold">
                      {r.sourceLabel}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#141715]">
                      <span className="text-[#565E59] mr-1.5 tabular-nums">{r.refNo}</span>
                      {r.title}
                    </div>
                    {r.subtitle && <div className="text-[11px] text-[#565E59]">{r.subtitle}</div>}
                  </td>
                  <td className="py-2.5 px-3 text-[12px] text-[#565E59]">{r.actor}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                        r.status === 'voided'
                          ? 'bg-[#FEE2E2] text-[#991B1B]'
                          : r.status === 'unpaid'
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#DCFCE7] text-[#166534]'
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right tabular-nums font-bold whitespace-nowrap ${
                      r.direction === 'in'
                        ? 'text-[#166534]'
                        : r.direction === 'out'
                          ? 'text-[#991B1B]'
                          : 'text-[#565E59]'
                    }`}
                  >
                    {r.direction === 'in' ? '+' : r.direction === 'out' ? '-' : ''}
                    {formatRupiah(r.amount)}
                  </td>
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#565E59]">
                    Belum ada riwayat transaksi yang cocok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
