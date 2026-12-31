import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { AppState } from '../lib/types';
import { exportRowsToCsv, formatRupiah } from '../lib/format';
import { isDateInRange } from '../lib/image';
import { buildUnifiedLedger, FinanceReportsViews } from './FinanceReportsViews';

interface ReportsViewProps {
  state: AppState;
}

type ReportTab = 'global_ledger' | 'profit_loss' | 'products' | 'shifts';

export const ReportsView: React.FC<ReportsViewProps> = ({ state }) => {
  const [tab, setTab] = useState<ReportTab>('global_ledger');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  const { rows, summary } = useMemo(
    () => buildUnifiedLedger(state, { dateFrom, dateTo, sortOrder }),
    [state, dateFrom, dateTo, sortOrder]
  );

  const profitLoss = useMemo(() => {
    const matchDate = (iso: string) => {
      if (!dateFrom && !dateTo) return true;
      return isDateInRange(iso, dateFrom, dateTo);
    };

    const completedTx = state.transactions.filter(
      (t) => t.status === 'completed' && matchDate(t.createdAt)
    );
    const grossSales = completedTx.reduce((s, t) => s + t.total, 0);
    const cogs = completedTx.reduce(
      (s, t) =>
        s +
        t.items.reduce(
          (itemSum, item) => itemSum + (item.costPrice ?? item.price * 0.6) * item.qty,
          0
        ),
      0
    );

    const operationalExpense = state.financeEntries
      .filter(
        (fe) =>
          matchDate(fe.createdAt) &&
          fe.type === 'expense' &&
          fe.category !== 'Pembelian Supplier' &&
          fe.category !== 'Setor Konsinyasi'
      )
      .reduce((s, fe) => s + fe.amount, 0);

    const supplierAndConsignmentOut =
      summary.supplierPurchaseTotal + summary.consignmentPaidTotal;

    const grossProfit = grossSales - cogs;
    const netProfit = grossProfit - operationalExpense;

    return {
      grossSales,
      cogs,
      grossProfit,
      operationalExpense,
      supplierAndConsignmentOut,
      netProfit,
    };
  }, [state.transactions, state.financeEntries, dateFrom, dateTo, summary]);

  const productSummary = useMemo(() => {
    const matchDate = (iso: string) => {
      if (!dateFrom && !dateTo) return true;
      return isDateInRange(iso, dateFrom, dateTo);
    };

    const map = new Map<
      string,
      { name: string; qty: number; revenue: number; cost: number }
    >();

    for (const tx of state.transactions) {
      if (tx.status !== 'completed' || !matchDate(tx.createdAt)) continue;
      for (const item of tx.items) {
        const prev = map.get(item.productId) || {
          name: item.name,
          qty: 0,
          revenue: 0,
          cost: 0,
        };
        prev.qty += item.qty;
        prev.revenue += item.price * item.qty;
        prev.cost += (item.costPrice ?? item.price * 0.6) * item.qty;
        map.set(item.productId, prev);
      }
    }

    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [state.transactions, dateFrom, dateTo]);

  const handleExportProfitLoss = () => {
    exportRowsToCsv(
      'laba_rugi_operasional.csv',
      ['Komponen', 'Nominal'],
      [
        ['Penjualan Kotor POS', profitLoss.grossSales],
        ['Estimasi HPP (COGS)', profitLoss.cogs],
        ['Laba Kotor', profitLoss.grossProfit],
        ['Beban Operasional Non-Modal', profitLoss.operationalExpense],
        ['Modal Stok (Supplier + Konsinyasi)', profitLoss.supplierAndConsignmentOut],
        ['Laba Bersih Operasional', profitLoss.netProfit],
      ]
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-[#141715]">Pusat Laporan</h1>
          <p className="text-[13px] text-[#565E59]">
            Buku besar terpadu, laba rugi operasional (terpisah dari modal stok), produk, dan shift.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-9 px-2.5 rounded-xl bg-white border border-[#E4E6E2] text-[12px]"
          />
          <span className="text-[12px] text-[#565E59]">s/d</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-9 px-2.5 rounded-xl bg-white border border-[#E4E6E2] text-[12px]"
          />
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as 'desc' | 'asc')}
            className="h-9 px-2.5 rounded-xl bg-white border border-[#E4E6E2] text-[12px] font-semibold"
          >
            <option value="desc">Terbaru</option>
            <option value="asc">Terlama</option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['global_ledger', 'Buku Besar Global'],
            ['profit_loss', 'Laba Rugi'],
            ['products', 'Performa Produk'],
            ['shifts', 'Rekap Shift'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`h-9 px-3.5 rounded-xl text-[12px] font-semibold cursor-pointer ${
              tab === key
                ? 'bg-[#1B4332] text-white'
                : 'bg-white border border-[#E4E6E2] text-[#141715] hover:bg-[#F6F7F5]'
            }`}
          >
            {label}
          </button>
        ))}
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

      {tab === 'profit_loss' && (
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold text-[#141715]">Ringkasan Laba Rugi</h2>
            <button
              type="button"
              onClick={handleExportProfitLoss}
              className="h-9 px-3 rounded-xl border border-[#D4D8D1] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Ekspor CSV</span>
            </button>
          </div>
          <div className="divide-y divide-[#E4E6E2] text-[13px]">
            <div className="py-2.5 flex justify-between">
              <span>Penjualan Kotor POS</span>
              <span className="font-semibold tabular-nums">{formatRupiah(profitLoss.grossSales)}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span>Estimasi HPP (COGS)</span>
              <span className="font-semibold tabular-nums text-[#991B1B]">
                -{formatRupiah(profitLoss.cogs)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="font-semibold">Laba Kotor</span>
              <span className="font-bold tabular-nums">{formatRupiah(profitLoss.grossProfit)}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span>Beban Operasional Non-Modal</span>
              <span className="font-semibold tabular-nums text-[#991B1B]">
                -{formatRupiah(profitLoss.operationalExpense)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between text-[#565E59]">
              <span>Modal Stok (Supplier + Konsinyasi — informasi arus kas)</span>
              <span className="tabular-nums">{formatRupiah(profitLoss.supplierAndConsignmentOut)}</span>
            </div>
            <div className="py-3 flex justify-between text-[15px]">
              <span className="font-bold text-[#141715]">Laba Bersih Operasional</span>
              <span
                className={`font-bold tabular-nums ${
                  profitLoss.netProfit >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'
                }`}
              >
                {formatRupiah(profitLoss.netProfit)}
              </span>
            </div>
          </div>
        </div>
      )}

      {tab === 'products' && (
        <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase text-[#565E59]">
                <th className="py-3 px-4">Produk</th>
                <th className="py-3 px-3 text-right">Qty</th>
                <th className="py-3 px-3 text-right">Omzet</th>
                <th className="py-3 px-4 text-right">Estimasi Laba</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E6E2]/80">
              {productSummary.map((p) => (
                <tr key={p.name}>
                  <td className="py-2.5 px-4 font-semibold text-[#141715]">{p.name}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{p.qty}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{formatRupiah(p.revenue)}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-[#166534]">
                    {formatRupiah(p.revenue - p.cost)}
                  </td>
                </tr>
              ))}
              {productSummary.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[#565E59]">
                    Belum ada data penjualan produk pada rentang ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'shifts' && (
        <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase text-[#565E59]">
                <th className="py-3 px-4">Kasir</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Modal Awal</th>
                <th className="py-3 px-4 text-right">Saldo Akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E6E2]/80">
              {state.shifts.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-4 font-semibold text-[#141715]">{s.cashierName}</td>
                  <td className="py-2.5 px-3">{s.status}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{formatRupiah(s.openingCash)}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">
                    {s.closingCash != null ? formatRupiah(s.closingCash) : '-'}
                  </td>
                </tr>
              ))}
              {state.shifts.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[#565E59]">
                    Belum ada riwayat shift.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="text-[11px] text-[#565E59]">
        Total baris buku besar terfilter: {rows.length}
      </div>
    </div>
  );
};
