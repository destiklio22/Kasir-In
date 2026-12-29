import { useMemo, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import type { StaffMember } from '../lib/types';
import { verifyStaffAccessCode } from '../lib/security';

interface StaffLoginGateProps {
  outletName: string;
  logoDataUrl?: string;
  staff: StaffMember[];
  onStaffAuthenticated: (staff: StaffMember) => void;
  onFailedAttempt?: (staffName: string, attemptsLeft: number, locked: boolean) => void;
  onRequestOwnerMode: () => void;
}

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 30;

export function StaffLoginGate({
  outletName,
  logoDataUrl,
  staff,
  onStaffAuthenticated,
  onFailedAttempt,
  onRequestOwnerMode,
}: StaffLoginGateProps) {
  const activeStaff = useMemo(() => staff.filter((s) => s.active), [staff]);
  const [selectedId, setSelectedId] = useState<string>(() => activeStaff[0]?.id || '');
  const [accessCode, setAccessCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [failedCount, setFailedCount] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);

  const selectedStaff =
    activeStaff.find((s) => s.id === selectedId) || activeStaff[0] || null;

  const isLocked = lockedUntil > Date.now();
  const remainingLockSec = isLocked ? Math.ceil((lockedUntil - Date.now()) / 1000) : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaff || isLocked || submitting) return;

    const trimmed = accessCode.trim();
    if (!trimmed) {
      setErrorMsg('Masukkan kode akses terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');

    try {
      const valid = await verifyStaffAccessCode(selectedStaff, trimmed);
      if (valid) {
        setFailedCount(0);
        setAccessCode('');
        onStaffAuthenticated(selectedStaff);
        return;
      }

      const nextFailed = failedCount + 1;
      setFailedCount(nextFailed);

      if (nextFailed >= MAX_ATTEMPTS) {
        const until = Date.now() + LOCK_SECONDS * 1000;
        setLockedUntil(until);
        setFailedCount(0);
        setErrorMsg(`Terlalu banyak percobaan gagal. Tunggu ${LOCK_SECONDS} detik.`);
        onFailedAttempt?.(selectedStaff.name, 0, true);
      } else {
        const left = MAX_ATTEMPTS - nextFailed;
        setErrorMsg(`Kode akses tidak sesuai. Sisa percobaan: ${left}.`);
        onFailedAttempt?.(selectedStaff.name, left, false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] grid lg:grid-cols-[1.05fr_1fr] bg-[#F6F7F5] text-[#141715] overflow-y-auto">
      {/* Panel Brand */}
      <aside className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-[#0F241B] via-[#1B4332] to-[#264E3B] text-white">
        <div className="flex items-center gap-3">
          {logoDataUrl ? (
            <img
              src={logoDataUrl}
              alt={outletName}
              className="w-12 h-12 rounded-2xl object-cover bg-white border border-white/20"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-white/12 border border-white/15 flex items-center justify-center font-semibold tracking-tight">
              IK
            </div>
          )}
          <div>
            <div className="text-lg font-semibold tracking-tight">{outletName}</div>
            <div className="text-xs text-white/70">Kasir-In · Order Sync</div>
          </div>
        </div>

        <div className="space-y-3 max-w-sm">
          <p className="text-3xl font-semibold leading-snug tracking-tight">
            Kasir cepat, sinkronisasi pesanan tetap tenang.
          </p>
          <p className="text-sm text-white/75 leading-relaxed">
            Pilih posisi bertugas untuk membuka terminal transaksi dan antrean cetak.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-white/65">
          <ShieldCheck className="w-4 h-4 text-emerald-300" />
          <span>Offline-first IndexedDB · Firestore Orders</span>
        </div>
      </aside>

      {/* Panel Form */}
      <main className="flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-md rounded-3xl bg-white border border-[#E4E6E2] p-6 sm:p-8 shadow-[0_12px_40px_-16px_rgba(20,23,21,0.12)] space-y-6">
          <div className="flex items-center gap-3">
            {logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt={outletName}
                className="lg:hidden w-11 h-11 rounded-2xl object-cover border border-[#E4E6E2] shrink-0"
              />
            ) : (
              <div className="lg:hidden w-11 h-11 rounded-2xl bg-[#1B4332] text-white flex items-center justify-center font-semibold shrink-0">
                IK
              </div>
            )}
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Masuk Bertugas</h1>
              <p className="text-xs text-[#565E59] mt-0.5">
                {outletName} · Verifikasi kode akses
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Role Pills */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-[#565E59] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5" />
                Posisi &amp; Nama Staf
              </label>
              <div className="grid grid-cols-2 gap-2">
                {activeStaff.map((member) => {
                  const active = selectedStaff?.id === member.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(member.id);
                        setErrorMsg('');
                      }}
                      className={`text-left px-3.5 py-2.5 rounded-2xl border transition-all cursor-pointer ${
                        active
                          ? 'bg-[#EEF4F0] border-[#1B4332] text-[#141715] shadow-xs'
                          : 'bg-[#FAFBF9] border-[#E4E6E2] text-[#565E59] hover:border-[#C8CFC8]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#1B4332]">
                        {member.role}
                      </div>
                      <div className="text-sm font-medium text-[#141715] truncate">
                        {member.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Access Code Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="staff-access-code"
                className="text-xs font-medium text-[#565E59] flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Kode Akses {selectedStaff ? `(${selectedStaff.name})` : ''}
              </label>
              <input
                id="staff-access-code"
                type="password"
                autoComplete="current-password"
                value={accessCode}
                disabled={isLocked || submitting || !selectedStaff}
                onChange={(e) => {
                  setAccessCode(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Masukkan kode akses"
                className="w-full h-11 rounded-xl border border-[#D4D8D1] bg-[#FAFBF9] px-3.5 text-sm text-[#141715] outline-none focus:border-[#1B4332] focus:bg-white transition-colors disabled:opacity-60"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#991B1B]">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={isLocked || submitting || !selectedStaff}
              className="w-full h-11 rounded-xl bg-[#1B4332] hover:bg-[#153628] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLocked
                ? `Terkunci (${remainingLockSec}d)`
                : submitting
                  ? 'Memverifikasi...'
                  : 'Masuk Aplikasi'}
            </button>
          </form>

          <div className="pt-3 border-t border-[#ECEEE9] space-y-3">
            <button
              type="button"
              onClick={onRequestOwnerMode}
              className="w-full h-10 rounded-xl border border-[#D4D8D1] bg-white hover:bg-[#F6F7F5] text-xs font-semibold text-[#141715] flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-[#1B4332]" />
              Masuk Mode Owner (PIN)
            </button>
            <p className="text-[11px] text-center text-[#7A827D]">
              Hak akses menyesuaikan posisi yang terverifikasi.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
