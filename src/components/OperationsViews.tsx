import React, { useMemo, useState } from 'react';
import type { AppRoute, AppState, CashShift, FinanceEntry } from '../lib/types';
import { formatRupiah } from '../lib/format';
import { FinanceReportsViews } from './FinanceReportsViews';

interface OperationsViewsProps {
  route: AppRoute;
  state: AppState;
  activeShift: CashShift | null;
  onAddFinanceEntry?: (entry: Omit<FinanceEntry, 'id' | 'createdAt'>) => void;
  onOpenShift?: (openingCash: number, cashierName: string) => void;
  onCloseShift?: (closingCash: number, note?: string) => void;
  onAddCashMovement?: (type: 'in' | 'out', amount: number, category: string, note?: string) => void;
  onNavigate?: (route: AppRoute) => void;
}

export const OperationsViews: React.FC<OperationsViewsProps> = ({
  route,
  state,
  activeShift,
  onAddFinanceEntry,
  onOpenShift,
  onCloseShift,
  onAddCashMovement,
  onNavigate,
}) => {
  const [finType, setFinType] = useState<'income' | 'expense'>('expense');
  const [finCategory, setFinCategory] = useState('Listrik & Token');
  const [finAmount, setFinAmount] = useState('');
  const [finNote, setFinNote] = useState('');
  const [includeInCashDrawer, setIncludeInCashDrawer] = useState(false);

  const [openingCash, setOpeningCash] = useState('200000');
  const [cashierName, setCashierName] = useState(state.session?.name || 'Kasir');
  const [closingCash, setClosingCash] = useState('');
  const [shiftNote, setShiftNote] = useState('');

  const [movType, setMovType] = useState<'in' | 'out'>('out');
  const [movAmount, setMovAmount] = useState('');
  const [movCategory, setMovCategory] = useState('Kas Keluar Operasional');
  const [movNote, setMovNote] = useState('');

  const currentActor = state.session?.name || activeShift?.cashierName || 'Owner';

  const shiftSummary = useMemo(() => {
    if (!activeShift) return null;
    const shiftTx = state.transactions.filter(
      (t) => t.shiftId === activeShift.id && t.status === 'completed' && t.paymentMethod === 'cash'
    );
    const cashSales = shiftTx.reduce((s, t) => s + t.total, 0);
    const movements = state.cashMovements.filter((m) => m.shiftId === activeShift.id);
    const cashIn = movements.filter((m) => m.type === 'in').reduce((s, m) => s + m.amount, 0);
    const cashOut = movements.filter((m) => m.type === 'out').reduce((s, m) => s + m.amount, 0);
    const expectedCash = activeShift.openingCash + cashSales + cashIn - cashOut;
    return { cashSales, cashIn, cashOut, expectedCash };
  }, [activeShift, state.transactions, state.cashMovements]);

  const handleAddFinanceEntry = () => {
    const amount = Number(finAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    const category = (finCategory || (finType === 'expense' ? 'Listrik & Token' : 'Pemasukan Lain')).trim();
    onAddFinanceEntry?.({
      type: finType,
      category,
      amount,
      note: finNote.trim() || undefined,
      includeInCashDrawer,
      actor: currentActor,
      staffName: currentActor,
      shiftId: activeShift?.id,
    });
    setFinAmount('');
    setFinNote('');
  };

  if (route === 'shifts') {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-white border border-[#E4E6E2] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold text-[#141715]">Manajemen Shift & Kasir</h1>
            <p className="text-[13px] text-[#47504B]">
              Buka/tutup shift, pantau estimasi saldo laci kas, dan catat kas masuk/keluar mandiri.
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="min-h-[38px] px-3.5 rounded-xl border border-[#D4D8D1] text-[12px] font-semibold text-[#141715] hover:bg-[#F6F7F5] cursor-pointer"
            >
              Ke Keuangan & Cash Drawer
            </button>
          )}
        </div>

        {!activeShift ? (
          <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-4">
            <h2 className="text-[15px] font-bold text-[#141715]">Buka Shift Baru</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Nama Kasir</label>
                <input
                  type="text"
                  value={cashierName}
                  onChange={(e) => setCashierName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Modal Awal Laci (Rp)</label>
                <input
                  type="number"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenShift?.(Math.max(0, Number(openingCash) || 0), cashierName.trim() || 'Kasir')}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-semibold cursor-pointer"
            >
              Buka Shift
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
                <div className="text-[11px] text-[#565E59]">Modal Awal</div>
                <div className="text-[18px] font-bold text-[#141715] tabular-nums mt-1">
                  {formatRupiah(activeShift.openingCash)}
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
                <div className="text-[11px] text-[#565E59]">Penjualan Tunai</div>
                <div className="text-[18px] font-bold text-[#166534] tabular-nums mt-1">
                  {formatRupiah(shiftSummary?.cashSales || 0)}
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
                <div className="text-[11px] text-[#565E59]">Kas Masuk / Keluar</div>
                <div className="text-[18px] font-bold text-[#141715] tabular-nums mt-1">
                  +{formatRupiah(shiftSummary?.cashIn || 0)} / -{formatRupiah(shiftSummary?.cashOut || 0)}
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
                <div className="text-[11px] text-[#565E59]">Estimasi Laci Kas</div>
                <div className="text-[18px] font-bold text-[#1B4332] tabular-nums mt-1">
                  {formatRupiah(shiftSummary?.expectedCash || 0)}
                </div>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-3">
                <h2 className="text-[15px] font-bold text-[#141715]">Catat Kas Masuk / Keluar Shift</h2>
                <div className="grid sm:grid-cols-2 gap-3">
                  <select
                    value={movType}
                    onChange={(e) => setMovType(e.target.value as 'in' | 'out')}
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  >
                    <option value="out">Kas Keluar (-)</option>
                    <option value="in">Kas Masuk (+)</option>
                  </select>
                  <input
                    type="number"
                    value={movAmount}
                    onChange={(e) => setMovAmount(e.target.value)}
                    placeholder="Nominal (Rp)"
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  />
                  <input
                    type="text"
                    value={movCategory}
                    onChange={(e) => setMovCategory(e.target.value)}
                    placeholder="Kategori"
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  />
                  <input
                    type="text"
                    value={movNote}
                    onChange={(e) => setMovNote(e.target.value)}
                    placeholder="Catatan"
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const amt = Number(movAmount);
                    if (!Number.isFinite(amt) || amt <= 0) return;
                    onAddCashMovement?.(movType, amt, movCategory.trim() || 'Kas Shift', movNote.trim() || undefined);
                    setMovAmount('');
                    setMovNote('');
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-[#1B4332] text-white text-[12px] font-semibold cursor-pointer"
                >
                  Simpan Mutasi Kas
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-3">
                <h2 className="text-[15px] font-bold text-[#141715]">Tutup Shift</h2>
                <div className="grid sm:grid-cols-2 gap-3">
                  <input
                    type="number"
                    value={closingCash}
                    onChange={(e) => setClosingCash(e.target.value)}
                    placeholder="Saldo fisik akhir (Rp)"
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  />
                  <input
                    type="text"
                    value={shiftNote}
                    onChange={(e) => setShiftNote(e.target.value)}
                    placeholder="Catatan penutupan"
                    className="h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onCloseShift?.(Math.max(0, Number(closingCash) || 0), shiftNote.trim() || undefined);
                    setClosingCash('');
                    setShiftNote('');
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-[#991B1B] text-white text-[12px] font-semibold cursor-pointer"
                >
                  Tutup Shift
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (route === 'finance') {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-white border border-[#E4E6E2] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold text-[#141715]">Keuangan & Cash Drawer</h1>
            <p className="text-[13px] text-[#47504B]">
              Catat pengeluaran/pemasukan non-modal (token listrik, air PDAM, internet, gaji) terpisah dari Pembelian Supplier.
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold ${
              activeShift ? 'bg-[#DCFCE7] text-[#166534]' : 'bg-[#EEF0EC] text-[#565E59]'
            }`}
          >
            {activeShift ? `Cash Drawer Aktif · ${activeShift.cashierName}` : 'Shift Belum Aktif'}
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-4">
          <h2 className="text-[15px] font-bold text-[#141715]">Catat Jurnal Keuangan (Non-Modal)</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Jenis</label>
              <select
                value={finType}
                onChange={(e) => {
                  const nextType = e.target.value as 'income' | 'expense';
                  setFinType(nextType);
                  if (nextType === 'expense' && !finCategory.trim()) {
                    setFinCategory('Listrik & Token');
                  }
                }}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
              >
                <option value="expense">Pengeluaran Operasional</option>
                <option value="income">Pemasukan Lainnya</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Kategori</label>
              <input
                type="text"
                value={finCategory}
                onChange={(e) => setFinCategory(e.target.value)}
                placeholder="Contoh: Listrik & Token"
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Nominal (Rp)</label>
              <input
                type="number"
                value={finAmount}
                onChange={(e) => setFinAmount(e.target.value)}
                placeholder="0"
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#565E59] mb-1">Catatan</label>
              <input
                type="text"
                value={finNote}
                onChange={(e) => setFinNote(e.target.value)}
                placeholder="Keterangan singkat..."
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFA] border border-[#E4E6E2] text-[13px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-[12px] text-[#141715] cursor-pointer">
              <input
                type="checkbox"
                checked={includeInCashDrawer}
                onChange={(e) => setIncludeInCashDrawer(e.target.checked)}
                className="w-4 h-4 accent-[#1B4332]"
              />
              <span>Masukkan / potong dari laci kas shift aktif (Cash Drawer)</span>
            </label>

            <button
              type="button"
              onClick={handleAddFinanceEntry}
              className="min-h-[40px] px-4 rounded-xl bg-[#1B4332] text-white text-[13px] font-semibold hover:bg-[#163829] cursor-pointer"
            >
              Simpan Jurnal
            </button>
          </div>
        </div>

        <FinanceReportsViews mode="finance" state={state} />
      </div>
    );
  }

  return null;
};
