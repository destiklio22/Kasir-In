import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Boxes,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  Handshake,
  Layers,
  Lock,
  LockOpen,
  LogOut,
  Package,
  Pencil,
  Percent,
  RefreshCw,
  Settings,
  ShoppingCart,
  Tag,
  Truck,
  Upload,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import type { SidebarRoute, UserMode } from '../lib/types';

interface SidebarNavProps {
  activeRoute: SidebarRoute;
  mode: UserMode;
  outletName: string;
  logoDataUrl?: string;
  cashierName: string;
  staffRoleLabel?: string;
  allowedRoutes?: SidebarRoute[];
  autoLockLabel: string | null;
  criticalStockCount: number;
  shiftReviewCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (route: SidebarRoute) => void;
  onBlockedNavigate?: (label: string) => void;
  onLockOrUnlockOwner: () => void;
  onStaffLogout?: () => void;
  onRefreshData?: () => void;
  isRefreshing?: boolean;
  onExportData?: (context: 'reports' | 'settings' | 'all') => void;
  onImportData?: (file: File, context: 'catalog' | 'settings') => void;
  canImportData?: boolean;
  onEditStock?: () => void;
  canEditStock?: boolean;
}

interface NavItemConfig {
  id: SidebarRoute;
  label: string;
  icon: React.FC<{ className?: string }>;
  requiresOwner: boolean;
  badgeKey?: 'criticalStock' | 'shiftReview';
}

interface NavGroupConfig {
  key: 'ops' | 'catalog' | 'stock' | 'finance' | 'system';
  title: string;
  items: NavItemConfig[];
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    key: 'ops',
    title: 'Operasional',
    items: [
      { id: 'pos', label: 'Transaksi Penjualan', icon: ShoppingCart, requiresOwner: false },
      { id: 'shift', label: 'Shift & Kas', icon: Clock, requiresOwner: false, badgeKey: 'shiftReview' },
      { id: 'purchases', label: 'Pembelian Supplier', icon: Truck, requiresOwner: true },
      { id: 'consignment', label: 'Titip Barang', icon: Handshake, requiresOwner: false },
    ],
  },
  {
    key: 'catalog',
    title: 'Katalog & Promo',
    items: [
      { id: 'mgmt_items', label: 'Barang / Jasa', icon: Package, requiresOwner: true },
      { id: 'mgmt_categories', label: 'Kategori', icon: Tag, requiresOwner: true },
      { id: 'mgmt_bundles', label: 'Bundling', icon: Layers, requiresOwner: true },
      { id: 'mgmt_promos', label: 'Promo', icon: Percent, requiresOwner: true },
    ],
  },
  {
    key: 'stock',
    title: 'Stok & Produksi',
    items: [
      { id: 'mgmt_stock', label: 'Stok Bahan', icon: Boxes, requiresOwner: true, badgeKey: 'criticalStock' },
      { id: 'mgmt_recipes', label: 'Resep', icon: UtensilsCrossed, requiresOwner: true },
      { id: 'mgmt_opname', label: 'Opname', icon: ClipboardCheck, requiresOwner: true },
    ],
  },
  {
    key: 'finance',
    title: 'Keuangan & Laporan',
    items: [
      { id: 'finance', label: 'Keuangan', icon: Wallet, requiresOwner: false },
      { id: 'reports', label: 'Laporan', icon: BarChart3, requiresOwner: true },
    ],
  },
  {
    key: 'system',
    title: 'Akses & Sistem',
    items: [
      { id: 'mgmt_staff', label: 'Staf & Akses', icon: Users, requiresOwner: true },
      { id: 'settings', label: 'Pengaturan', icon: Settings, requiresOwner: true },
    ],
  },
];

const ALL_ROUTE_IDS: SidebarRoute[] = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));

const findGroupByRoute = (route: SidebarRoute): NavGroupConfig['key'] => {
  for (const group of NAV_GROUPS) {
    if (group.items.some((item) => item.id === route)) return group.key;
  }
  return 'ops';
};

const createClosedGroupsWithActive = (
  activeKey: NavGroupConfig['key']
): Record<NavGroupConfig['key'], boolean> => ({
  ops: activeKey === 'ops',
  catalog: activeKey === 'catalog',
  stock: activeKey === 'stock',
  finance: activeKey === 'finance',
  system: activeKey === 'system',
});

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeRoute,
  mode,
  outletName,
  logoDataUrl,
  cashierName,
  staffRoleLabel,
  allowedRoutes,
  autoLockLabel,
  criticalStockCount,
  shiftReviewCount = 0,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onBlockedNavigate,
  onLockOrUnlockOwner,
  onStaffLogout,
  onRefreshData,
  isRefreshing = false,
  onExportData,
  onImportData,
  canImportData,
  onEditStock,
  canEditStock,
}) => {
  const [openGroups, setOpenGroups] = useState<Record<NavGroupConfig['key'], boolean>>(() =>
    createClosedGroupsWithActive(findGroupByRoute(activeRoute))
  );

  useEffect(() => {
    const activeKey = findGroupByRoute(activeRoute);
    setOpenGroups((prev) => (prev[activeKey] ? prev : { ...prev, [activeKey]: true }));
  }, [activeRoute]);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [importContext, setImportContext] = useState<'catalog' | 'settings'>('settings');

  const isStaffRestrictedView = mode !== 'owner' && Boolean(allowedRoutes);
  const allowImport = canImportData ?? mode === 'owner';

  const hasAccess = (route: SidebarRoute, requiresOwner: boolean) => {
    if (mode === 'owner') return true;
    if (allowedRoutes) return allowedRoutes.includes(route);
    return !requiresOwner;
  };

  const toggleGroup = (key: NavGroupConfig['key']) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelect = (route: SidebarRoute, label: string, locked: boolean) => {
    if (locked) {
      onBlockedNavigate?.(label);
      return;
    }
    onNavigate(route);
    onCloseMobile();
  };

  const triggerImport = (context: 'catalog' | 'settings') => {
    if (!allowImport) {
      onBlockedNavigate?.('Impor Data');
      return;
    }
    setImportContext(context);
    importInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onImportData) {
      onImportData(file, importContext);
      onCloseMobile();
    }
    e.target.value = '';
  };

  const getBadgeValue = (badgeKey?: NavItemConfig['badgeKey']) => {
    if (badgeKey === 'criticalStock') return criticalStockCount;
    if (badgeKey === 'shiftReview') return shiftReviewCount;
    return undefined;
  };

  const getGroupAlertBadge = (key: NavGroupConfig['key']): number => {
    if (key === 'stock') return criticalStockCount;
    if (key === 'ops') return shiftReviewCount;
    return 0;
  };

  const hasRestrictedNotice = useMemo(() => {
    if (!isStaffRestrictedView || !allowedRoutes) return false;
    return ALL_ROUTE_IDS.some((route) => !allowedRoutes.includes(route));
  }, [isStaffRestrictedView, allowedRoutes]);

  const navContent = (
    <div className="h-full flex flex-col bg-white border-r border-[#E4E6E2]">
      {/* Profile & Role Header */}
      <div className="px-4 py-4 border-b border-[#E4E6E2]">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt={outletName}
                className="w-10 h-10 rounded-xl object-cover border border-[#E4E6E2] bg-white shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-accent text-white flex items-center justify-center font-bold text-sm shrink-0">
                {outletName
                  .split(' ')
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join('')
                  .toUpperCase() || 'IK'}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-bold text-[14px] text-[#141715] truncate leading-tight">
                {outletName}
              </div>
              <div className="text-[11px] text-[#565E59] truncate mt-0.5">
                {mode === 'owner'
                  ? 'Mode Owner'
                  : `${staffRoleLabel || 'Petugas'} · ${cashierName}`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center text-[#565E59] hover:bg-[#EEF0EC]"
            aria-label="Tutup menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Owner Session Button */}
        <button
          type="button"
          onClick={() => {
            onLockOrUnlockOwner();
            onCloseMobile();
          }}
          className={`mt-3 w-full min-h-[40px] px-3 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-2 border transition-colors ${
            mode === 'owner'
              ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA] hover:bg-[#FEE2E2]'
              : 'bg-[#F6F7F5] text-[#141715] border-[#E4E6E2] hover:bg-[#EEF0EC]'
          }`}
        >
          {mode === 'owner' ? (
            <>
              <Lock className="w-3.5 h-3.5" />
              <span>Kunci / Keluar Owner</span>
            </>
          ) : (
            <>
              <LockOpen className="w-3.5 h-3.5 text-accent" />
              <span>Masuk Mode Owner</span>
            </>
          )}
        </button>

        {mode !== 'owner' && onStaffLogout && (
          <button
            type="button"
            onClick={() => {
              onStaffLogout();
              onCloseMobile();
            }}
            className="mt-1.5 w-full min-h-[36px] px-3 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5 border border-[#E4E6E2] bg-white text-[#565E59] hover:bg-[#F6F7F5]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar / Ganti Staf</span>
          </button>
        )}

        {mode === 'owner' && autoLockLabel && (
          <div className="mt-1.5 text-center text-[11px] text-[#565E59] tabular-nums">
            Kunci otomatis: {autoLockLabel}
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
        {NAV_GROUPS.map((group, groupIndex) => {
          const visibleItems = isStaffRestrictedView
            ? group.items.filter((item) => hasAccess(item.id, item.requiresOwner))
            : group.items;

          if (visibleItems.length === 0) return null;

          const isGroupActive = visibleItems.some((item) => item.id === activeRoute);
          const isOpen = openGroups[group.key] ?? false;
          const groupLockedForStaff =
            mode !== 'owner' &&
            visibleItems.every((item) => !hasAccess(item.id, item.requiresOwner));
          const collapsedAlert = !isOpen ? getGroupAlertBadge(group.key) : 0;

          return (
            <div
              key={group.key}
              className={groupIndex > 0 ? 'pt-2 border-t border-[#E4E6E2]' : ''}
            >
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                className={`w-full min-h-[36px] px-2.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider rounded-lg transition-colors ${
                  isGroupActive
                    ? 'bg-[#EEF4F0] text-accent'
                    : 'text-[#565E59] hover:bg-[#F6F7F5]'
                }`}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{group.title}</span>
                  {groupLockedForStaff && <Lock className="w-3 h-3 shrink-0 text-[#848C86]" />}
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {collapsedAlert > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md tabular-nums bg-[#FEE2E2] text-[#991B1B]">
                      {collapsedAlert}
                    </span>
                  )}
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {isOpen && (
                <div className="mt-1 space-y-0.5 pl-2 border-l border-[#E4E6E2] ml-2.5">
                  {visibleItems.map((item) => {
                    const { id, label, icon: Icon, requiresOwner, badgeKey } = item;
                    const active = activeRoute === id;
                    const locked = mode !== 'owner' && !hasAccess(id, requiresOwner);
                    const badge = getBadgeValue(badgeKey);
                    const allowEditStock =
                      id === 'mgmt_stock' && (canEditStock ?? !locked) && Boolean(onEditStock);

                    if (id === 'mgmt_stock' && onEditStock) {
                      return (
                        <div
                          key={id}
                          className={`group flex items-center gap-1 rounded-lg transition-colors ${
                            locked
                              ? 'opacity-55'
                              : active
                                ? 'bg-accent text-white'
                                : 'hover:bg-[#EEF0EC]'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={locked}
                            aria-disabled={locked}
                            title={locked ? 'Akses dibatasi oleh Owner' : label}
                            onClick={() => handleSelect(id, label, locked)}
                            className={`flex-1 min-w-0 min-h-[38px] flex items-center gap-2.5 px-2.5 rounded-lg text-left text-[13px] ${
                              locked
                                ? 'text-[#848C86] cursor-not-allowed'
                                : active
                                  ? 'text-white font-semibold'
                                  : 'text-[#141715] font-medium'
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                locked
                                  ? 'text-[#9AA19C]'
                                  : active
                                    ? 'text-white'
                                    : 'text-[#565E59]'
                              }`}
                            />
                            <span className="flex-1 truncate">{label}</span>
                            {badge !== undefined && badge > 0 && !locked && (
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-bold rounded-md tabular-nums ${
                                  active
                                    ? 'bg-white/20 text-white'
                                    : 'bg-[#FEE2E2] text-[#991B1B]'
                                }`}
                              >
                                {badge}
                              </span>
                            )}
                            {locked && (
                              <Lock
                                aria-label="Akses dibatasi oleh Owner"
                                className="w-3 h-3 shrink-0 text-[#848C86]"
                              />
                            )}
                          </button>

                          {allowEditStock && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditStock?.();
                                onCloseMobile();
                              }}
                              title="Edit Stok Bahan"
                              aria-label="Edit Stok Bahan"
                              className={`mr-1.5 w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                                active
                                  ? 'text-white/90 hover:bg-white/15'
                                  : 'text-[#565E59] hover:bg-white hover:text-[#141715]'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={locked}
                        aria-disabled={locked}
                        title={locked ? 'Akses dibatasi oleh Owner' : label}
                        onClick={() => handleSelect(id, label, locked)}
                        className={`w-full min-h-[38px] flex items-center gap-2.5 px-2.5 rounded-lg text-left text-[13px] transition-colors ${
                          locked
                            ? 'text-[#848C86] opacity-55 cursor-not-allowed hover:bg-transparent'
                            : active
                              ? 'bg-accent text-white font-semibold'
                              : 'text-[#141715] font-medium hover:bg-[#EEF0EC]'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            locked
                              ? 'text-[#9AA19C]'
                              : active
                                ? 'text-white'
                                : 'text-[#565E59]'
                          }`}
                        />
                        <span className="flex-1 truncate">{label}</span>
                        {badge !== undefined && badge > 0 && !locked && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold rounded-md tabular-nums ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-[#FEE2E2] text-[#991B1B]'
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                        {locked && (
                          <Lock
                            aria-label="Akses dibatasi oleh Owner"
                            className="w-3 h-3 shrink-0 text-[#848C86]"
                          />
                        )}
                      </button>
                    );
                  })}

                  {/* Contextual sub-actions */}
                  {group.key === 'catalog' && onImportData && (
                    <button
                      type="button"
                      disabled={!allowImport}
                      title={allowImport ? 'Impor Katalog (CSV/JSON)' : 'Khusus Mode Owner'}
                      onClick={() => triggerImport('catalog')}
                      className={`w-full min-h-[34px] flex items-center gap-2 px-2.5 rounded-lg text-left text-[12px] font-medium transition-colors ${
                        allowImport
                          ? 'text-[#565E59] hover:bg-[#F6F7F5] hover:text-[#141715]'
                          : 'text-[#9AA19C] opacity-55 cursor-not-allowed'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span className="flex-1 truncate">Impor Katalog</span>
                      {!allowImport && <Lock className="w-3 h-3 shrink-0" />}
                    </button>
                  )}

                  {group.key === 'finance' && onExportData && (
                    <button
                      type="button"
                      onClick={() => {
                        onExportData('reports');
                        onCloseMobile();
                      }}
                      className="w-full min-h-[34px] flex items-center gap-2 px-2.5 rounded-lg text-left text-[12px] font-medium text-[#565E59] hover:bg-[#F6F7F5] hover:text-[#141715] transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span className="flex-1 truncate">Ekspor Laporan</span>
                    </button>
                  )}

                  {group.key === 'system' && mode === 'owner' && (
                    <div className="pt-1 flex items-center gap-1.5 px-1">
                      {onExportData && (
                        <button
                          type="button"
                          onClick={() => {
                            onExportData('settings');
                            onCloseMobile();
                          }}
                          className="flex-1 h-8 rounded-lg border border-[#E4E6E2] bg-[#FAFBF9] hover:bg-[#EEF0EC] text-[11px] font-semibold text-[#141715] flex items-center justify-center gap-1"
                        >
                          <Download className="w-3 h-3" />
                          <span>Backup</span>
                        </button>
                      )}
                      {onImportData && (
                        <button
                          type="button"
                          onClick={() => triggerImport('settings')}
                          className="flex-1 h-8 rounded-lg border border-[#E4E6E2] bg-[#FAFBF9] hover:bg-[#EEF0EC] text-[11px] font-semibold text-[#141715] flex items-center justify-center gap-1"
                        >
                          <Upload className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {hasRestrictedNotice && (
          <div className="mt-2 px-3 py-2 rounded-lg bg-[#F6F7F5] text-[11px] text-[#565E59] flex items-center gap-1.5">
            <Lock className="w-3 h-3 shrink-0 text-[#848C86]" />
            <span>Menu lain dibatasi oleh Owner.</span>
          </div>
        )}
      </nav>

      {/* Bottom Quick Utilities */}
      <div className="px-3 py-2.5 border-t border-[#E4E6E2] bg-[#FAFBF9] space-y-1.5">
        <div className="flex items-center gap-1.5">
          {onRefreshData && (
            <button
              type="button"
              disabled={isRefreshing}
              onClick={onRefreshData}
              className="flex-1 h-9 rounded-lg border border-[#E4E6E2] bg-white hover:bg-[#EEF0EC] text-[12px] font-semibold text-[#141715] flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Sync...' : 'Refresh'}</span>
            </button>
          )}
          {onExportData && (
            <button
              type="button"
              onClick={() => {
                onExportData('all');
                onCloseMobile();
              }}
              className="h-9 px-3 rounded-lg border border-[#E4E6E2] bg-white hover:bg-[#EEF0EC] text-[12px] font-semibold text-[#141715] flex items-center justify-center gap-1"
              title="Ekspor Data"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Ekspor</span>
            </button>
          )}
          {onImportData && (
            <button
              type="button"
              disabled={!allowImport}
              onClick={() => triggerImport('settings')}
              title={allowImport ? 'Impor Data' : 'Khusus Mode Owner'}
              className="h-9 px-3 rounded-lg border border-[#E4E6E2] bg-white hover:bg-[#EEF0EC] text-[12px] font-semibold text-[#141715] flex items-center justify-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Impor</span>
            </button>
          )}
        </div>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,.csv"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[244px] shrink-0 h-screen sticky top-0 z-30">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <button
            type="button"
            aria-label="Tutup navigasi"
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside className="relative w-[272px] max-w-[85vw] h-full shadow-2xl z-10">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
};
