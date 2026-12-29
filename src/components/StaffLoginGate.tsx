<div className="min-h-screen grid lg:grid-cols-[1.05fr_1fr] bg-[#F6F7F5] text-[#141715]">
  {/* Panel Brand */}
  <aside className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-[#0F241B] via-[#1B4332] to-[#264E3B] text-white">
    <div className="flex items-center gap-3">
      <div className="w-11 h-11 rounded-2xl bg-white/12 border border-white/15 flex items-center justify-center font-semibold">
        IK
      </div>
      <div>
        <div className="text-lg font-semibold tracking-tight">Irama Kopi</div>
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

    <div className="text-xs text-white/60">Offline-first IndexedDB · Firestore Orders</div>
  </aside>

  {/* Panel Form */}
  <main className="flex items-center justify-center p-6 sm:p-10">
    <div className="w-full max-w-md rounded-3xl bg-white border border-[#E4E6E2] p-7 sm:p-8 shadow-[0_12px_40px_-16px_rgba(20,23,21,0.12)] space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Masuk Bertugas</h1>
          <p className="text-xs text-[#565E59] mt-1">Irama Kopi · Verifikasi kode akses</p>
        </div>
        {demoModeEnabled && (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EEF3F0] text-[#1B4332]">
            Demo
          </span>
        )}
      </div>

      {/* Role pills, input kode, tombol utama & Owner PIN */}
    </div>
  </main>
</div>
