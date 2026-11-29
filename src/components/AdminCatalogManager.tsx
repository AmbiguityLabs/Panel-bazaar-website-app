import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronRight,
  ArrowLeft,
  Layers,
  Tag,
  Package as PkgIcon,
  Wrench,
  Plus,
  Edit2,
  Trash2,
  Download,
  ExternalLink,
  Save,
  Search,
  Smartphone,
  CheckCircle,
  AlertTriangle,
  Upload,
  Cloud,
  Link2,
} from 'lucide-react';
import type { Category, Package, Product, ProductResource } from '../types';
import { isSafeActionUrl, normalizeProductResources } from '../utils/maintenance';
import { formatDurationFull, sortPackagesByDuration } from '../utils/duration';

export interface UploadedResourceResult {
  url: string;
  fileName: string;
  bytes?: number;
  storage?: string;
}

interface AdminCatalogManagerProps {
  isBn: boolean;
  categories: Category[];
  products: Product[];
  packages: Package[];
  stockCountByPkg: Record<string, number>;
  selectedCategoryId?: string;
  selectedProductId?: string;
  storageInfo?: {
    configured: boolean;
    mode?: 'worker' | 'r2' | 'local';
    bucket: string;
    hasPublicUrl: boolean;
  } | null;
  onUploadResource: (file: File) => Promise<UploadedResourceResult | null>;
  onNavigateCatalogRoot: () => void;
  onNavigateCategory: (categoryId: string) => void;
  onNavigateProduct: (productId: string) => void;
  onAddCategory: () => void;
  onToggleCategoryActive: (id: string, cur: boolean) => void;
  onToggleCategoryMaintenance: (cat: Category, nextState: boolean, note?: string) => Promise<void>;
  onDeleteCategory: (id: string) => void;
  onAddProduct: (defaultCategoryName?: string) => void;
  onEditProduct: (p: Product) => void;
  onToggleProductActive: (id: string, cur: boolean) => void;
  onToggleProductMaintenance: (p: Product, nextState: boolean, note?: string) => Promise<void>;
  onSaveProductResources: (
    productId: string,
    payload: {
      app_download_url: string;
      app_download_label: string;
      setup_guide: string;
      resources: ProductResource[];
    }
  ) => Promise<void>;
  onDeleteProduct: (id: string) => void;
  onAddPackage: (productId?: string) => void;
  onEditPackage: (pk: Package) => void;
  onTogglePackageActive: (id: string, cur: boolean) => void;
  onTogglePackageMaintenance: (pk: Package, nextState: boolean, note?: string) => Promise<void>;
  onDeletePackage: (id: string) => void;
  onAddStock: (packageId: string) => void;
}

const fieldInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.6rem 0.82rem',
  background: 'var(--input-bg)',
  border: '1px solid var(--line-2)',
  borderRadius: 10,
  color: 'var(--text)',
  fontSize: '0.82rem',
  outline: 'none',
};

function isSafeImg(url?: string | null): boolean {
  if (!url) return false;
  return isSafeActionUrl(url);
}

export default function AdminCatalogManager({
  isBn,
  categories,
  products,
  packages,
  stockCountByPkg,
  selectedCategoryId,
  selectedProductId,
  storageInfo,
  onUploadResource,
  onNavigateCatalogRoot,
  onNavigateCategory,
  onNavigateProduct,
  onAddCategory,
  onToggleCategoryActive,
  onToggleCategoryMaintenance,
  onDeleteCategory,
  onAddProduct,
  onEditProduct,
  onToggleProductActive,
  onToggleProductMaintenance,
  onSaveProductResources,
  onDeleteProduct,
  onAddPackage,
  onEditPackage,
  onTogglePackageActive,
  onTogglePackageMaintenance,
  onDeletePackage,
  onAddStock,
}: AdminCatalogManagerProps) {
  const [search, setSearch] = useState('');

  // Resolve current product & category from route params
  const selectedProduct = useMemo(
    () => (selectedProductId ? products.find((p) => p.id === selectedProductId) : undefined),
    [selectedProductId, products]
  );

  const selectedCategory = useMemo(() => {
    if (selectedCategoryId) {
      if (selectedCategoryId === '__uncategorized__') return null;
      return categories.find((c) => c.id === selectedCategoryId);
    }
    if (selectedProduct) {
      if (selectedProduct.category_id) {
        const byId = categories.find((c) => c.id === selectedProduct.category_id);
        if (byId) return byId;
      }
      return categories.find(
        (c) => c.name.trim().toLowerCase() === (selectedProduct.category || '').trim().toLowerCase()
      );
    }
    return undefined;
  }, [selectedCategoryId, selectedProduct, categories]);

  // Inline maintenance note drafts
  const [catMaintNote, setCatMaintNote] = useState('');
  const [prodMaintNote, setProdMaintNote] = useState('');
  const [savingMaint, setSavingMaint] = useState(false);

  // Inline product resources/app download state
  const [appUrl, setAppUrl] = useState('');
  const [appLabel, setAppLabel] = useState('');
  const [setupGuide, setSetupGuide] = useState('');
  const [resources, setResources] = useState<ProductResource[]>([]);
  const [savingRes, setSavingRes] = useState(false);
  const [uploadingApp, setUploadingApp] = useState(false);
  const [uploadingResIdx, setUploadingResIdx] = useState<number | 'new' | null>(null);
  const [showAppBackupUrl, setShowAppBackupUrl] = useState(false);
  const [expandedBackupRows, setExpandedBackupRows] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setSearch('');
  }, [selectedCategoryId, selectedProductId]);

  useEffect(() => {
    setCatMaintNote(selectedCategory?.maintenance_note || '');
  }, [selectedCategory?.id, selectedCategory?.maintenance_note]);

  useEffect(() => {
    if (selectedProduct) {
      setProdMaintNote(selectedProduct.maintenance_note || '');
      setAppUrl(selectedProduct.app_download_url || '');
      setAppLabel(selectedProduct.app_download_label || '');
      setSetupGuide(selectedProduct.setup_guide || '');
      setResources(normalizeProductResources(selectedProduct.resources));
      setShowAppBackupUrl(false);
      setExpandedBackupRows({});
    }
  }, [
    selectedProduct?.id,
    selectedProduct?.maintenance_note,
    selectedProduct?.app_download_url,
    selectedProduct?.app_download_label,
    selectedProduct?.setup_guide,
    selectedProduct?.resources,
  ]);

  const uncategorizedProducts = useMemo(() => {
    const catIds = new Set(categories.map((c) => c.id));
    const catNames = new Set(categories.map((c) => c.name.trim().toLowerCase()));
    return products.filter(
      (p) =>
        !(p.category_id && catIds.has(p.category_id)) &&
        !catNames.has((p.category || '').trim().toLowerCase())
    );
  }, [products, categories]);

  const getProductsForCategory = (cat: Category) => {
    const targetName = cat.name.trim().toLowerCase();
    return products.filter(
      (p) =>
        (p.category_id && p.category_id === cat.id) ||
        (p.category || '').trim().toLowerCase() === targetName
    );
  };

  // ── LEVEL 3: PRODUCT DETAIL (Packages + Maintenance + App Resources) ──
  if (selectedProductId) {
    if (!selectedProduct) {
      return (
        <div
          className="p-8 rounded-xl text-center flex flex-col items-center gap-3"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <AlertTriangle size={28} color="#f59e0b" />
          <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
            {isBn ? 'প্রোডাক্ট পাওয়া যায়নি' : 'Product not found'}
          </div>
          <button type="button" onClick={onNavigateCatalogRoot} className="btn-ghost text-xs">
            <ArrowLeft size={13} /> {isBn ? 'ক্যাটাগরিতে ফিরুন' : 'Back to Categories'}
          </button>
        </div>
      );
    }

    const prodPackages = sortPackagesByDuration(
      packages.filter((pk) => pk.product_id === selectedProduct.id)
    );
    const parentCatMaint = Boolean(selectedCategory?.is_maintenance);
    const totalStock = prodPackages.reduce((sum, pk) => sum + (stockCountByPkg[pk.id] || 0), 0);

    const handleSaveResources = async (e: React.FormEvent) => {
      e.preventDefault();
      setSavingRes(true);
      try {
        await onSaveProductResources(selectedProduct.id, {
          app_download_url: appUrl.trim(),
          app_download_label: appLabel.trim(),
          setup_guide: setupGuide,
          resources: resources
            .map((r) => ({
              label: r.label.trim(),
              url: r.url.trim(),
              kind: r.kind || 'other',
              note: r.note?.trim() || undefined,
            }))
            .filter((r) => r.label && r.url),
        });
      } finally {
        setSavingRes(false);
      }
    };

    return (
      <div className="flex flex-col gap-5">
        {/* Clickable Routed Breadcrumb */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0">
            <button
              type="button"
              onClick={onNavigateCatalogRoot}
              className="inline-flex items-center gap-1 font-medium cursor-pointer hover:underline bg-transparent border-none p-0"
              style={{ color: 'var(--text-mute)' }}
            >
              <Tag size={12} />
              {isBn ? 'ক্যাটাগরি' : 'Categories'}
            </button>
            <ChevronRight size={13} style={{ color: 'var(--text-faint)' }} />
            <button
              type="button"
              onClick={() =>
                selectedCategory
                  ? onNavigateCategory(selectedCategory.id)
                  : onNavigateCategory('__uncategorized__')
              }
              className="font-medium cursor-pointer hover:underline bg-transparent border-none p-0 truncate max-w-[160px]"
              style={{ color: 'var(--text-dim)' }}
            >
              {selectedCategory?.name || selectedProduct.category || (isBn ? 'অন্যান্য' : 'Uncategorized')}
            </button>
            <ChevronRight size={13} style={{ color: 'var(--text-faint)' }} />
            <span className="font-semibold truncate max-w-[220px]" style={{ color: 'var(--accent)' }}>
              {selectedProduct.name}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to={`/topup/${selectedProduct.id}`}
              target="_blank"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium no-underline"
              style={{
                background: 'var(--glass)',
                border: '1px solid var(--line)',
                color: 'var(--text-dim)',
              }}
            >
              <ExternalLink size={11} />
              {isBn ? 'প্রিভিউ' : 'Store Page'}
            </Link>
            <button
              type="button"
              onClick={() =>
                selectedCategory
                  ? onNavigateCategory(selectedCategory.id)
                  : onNavigateCatalogRoot()
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
              style={{
                background: 'var(--glass)',
                border: '1px solid var(--line)',
                color: 'var(--text-dim)',
              }}
            >
              <ArrowLeft size={12} />
              {isBn ? 'ফিরুন' : 'Back'}
            </button>
          </div>
        </div>

        {/* Product Summary + Maintenance Control */}
        <div
          className="p-4 sm:p-5 rounded-xl flex flex-col gap-4"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {isSafeImg(selectedProduct.image_url) ? (
                <img
                  src={selectedProduct.image_url}
                  alt={selectedProduct.name}
                  className="w-14 h-11 rounded-lg object-cover shrink-0"
                  style={{ background: 'var(--bg-2)', border: '1px solid var(--line)' }}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div
                  className="w-14 h-11 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: 'var(--bg-2)', border: '1px solid var(--line)' }}
                >
                  <Layers size={18} style={{ color: 'var(--text-faint)' }} />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold truncate m-0" style={{ color: 'var(--text)' }}>
                    {selectedProduct.name}
                  </h2>
                  {(selectedProduct.is_maintenance || parentCatMaint) && (
                    <span className="badge badge-yellow">
                      <Wrench size={11} />
                      {parentCatMaint
                        ? isBn
                          ? 'ক্যাটাগরি মেইনটেন্যান্স'
                          : 'Category Maintenance'
                        : isBn
                          ? 'মেইনটেন্যান্স'
                          : 'Maintenance'}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs mt-1 font-mono" style={{ color: 'var(--text-mute)' }}>
                  <span>{prodPackages.length} pkgs</span>
                  <span style={{ color: totalStock > 0 ? 'var(--accent)' : '#ef4444' }}>
                    {totalStock} in stock
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onToggleProductActive(selectedProduct.id, selectedProduct.is_active)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  background: selectedProduct.is_active ? 'var(--accent-s)' : 'var(--glass)',
                  color: selectedProduct.is_active ? 'var(--accent)' : 'var(--text-mute)',
                  border: '1px solid var(--line)',
                }}
              >
                {selectedProduct.is_active ? (isBn ? 'সক্রিয়' : 'Active') : isBn ? 'লুকানো' : 'Hidden'}
              </button>
              <button
                type="button"
                onClick={() => onEditProduct(selectedProduct)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                style={{
                  background: 'var(--glass)',
                  border: '1px solid var(--line-2)',
                  color: 'var(--text-dim)',
                }}
              >
                <Edit2 size={12} /> {isBn ? 'এডিট' : 'Edit Info'}
              </button>
              <button
                type="button"
                onClick={() => onDeleteProduct(selectedProduct.id)}
                className="px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-center cursor-pointer"
                style={{
                  background: 'rgba(239,68,68,0.08)',
                  border: '1px solid rgba(239,68,68,0.2)',
                  color: '#ef4444',
                }}
                aria-label="Delete product"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>

          {/* Admin-only Maintenance Toggle + Note */}
          <div
            className="p-3.5 rounded-xl flex flex-col gap-3"
            style={{
              background: selectedProduct.is_maintenance ? 'rgba(245,158,11,0.08)' : 'var(--input-bg)',
              border: `1px solid ${selectedProduct.is_maintenance ? 'rgba(245,158,11,0.32)' : 'var(--line)'}`,
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <Wrench
                  size={16}
                  className="shrink-0 mt-0.5"
                  style={{ color: selectedProduct.is_maintenance ? '#f59e0b' : 'var(--text-mute)' }}
                />
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text)' }}>
                    {isBn ? 'প্রোডাক্ট মেইনটেন্যান্স কন্ট্রোল' : 'Product Maintenance Control'}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-mute)' }}>
                    {selectedProduct.is_maintenance
                      ? isBn
                        ? 'চালু আছে — ক্রেতারা এখন এই প্রোডাক্ট বা এর কোনো প্যাকেজ কিনতে পারবে না।'
                        : 'Enabled — purchases for this product and all its packages are paused.'
                      : isBn
                        ? 'বন্ধ আছে — এই প্রোডাক্ট এখন স্বাভাবিক নিয়মে কেনা যাবে।'
                        : 'Normal — customers can purchase available packages.'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={savingMaint}
                onClick={async () => {
                  setSavingMaint(true);
                  try {
                    await onToggleProductMaintenance(
                      selectedProduct,
                      !selectedProduct.is_maintenance,
                      prodMaintNote
                    );
                  } finally {
                    setSavingMaint(false);
                  }
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
                style={{
                  background: selectedProduct.is_maintenance ? 'var(--accent)' : 'rgba(245,158,11,0.16)',
                  color: selectedProduct.is_maintenance ? 'var(--btn-accent-fg, #fff)' : '#f59e0b',
                  border: selectedProduct.is_maintenance ? 'none' : '1px solid rgba(245,158,11,0.35)',
                }}
              >
                {selectedProduct.is_maintenance ? (
                  <>
                    <CheckCircle size={13} />
                    {isBn ? 'মেইনটেন্যান্স বন্ধ করুন' : 'End Maintenance'}
                  </>
                ) : (
                  <>
                    <Wrench size={13} />
                    {isBn ? 'মেইনটেন্যান্স চালু করুন' : 'Put in Maintenance'}
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={prodMaintNote}
                onChange={(e) => setProdMaintNote(e.target.value)}
                aria-label={isBn ? 'মেইনটেন্যান্স বার্তা' : 'Maintenance message'}
                style={{ ...fieldInputStyle, flex: 1 }}
              />
              <button
                type="button"
                disabled={savingMaint}
                onClick={async () => {
                  setSavingMaint(true);
                  try {
                    await onToggleProductMaintenance(
                      selectedProduct,
                      Boolean(selectedProduct.is_maintenance),
                      prodMaintNote
                    );
                  } finally {
                    setSavingMaint(false);
                  }
                }}
                className="btn-ghost text-xs py-2 px-3.5 shrink-0"
              >
                <Save size={13} /> {isBn ? 'মেসেজ সেভ' : 'Save Note'}
              </button>
            </div>
          </div>
        </div>

        {/* Packages under this Product */}
        <div
          className="rounded-xl overflow-hidden"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <div
            className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2"
            style={{ borderBottom: '1px solid var(--line)' }}
          >
            <div className="flex items-center gap-2">
              <PkgIcon size={15} color="var(--accent)" />
              <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                {isBn ? 'প্রোডাক্টের প্যাকেজসমূহ' : 'Packages'}
              </span>
              <span className="font-mono text-xs" style={{ color: 'var(--text-mute)' }}>
                {prodPackages.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAddPackage(selectedProduct.id)}
              className="btn-accent text-xs py-1.5 px-3"
            >
              <Plus size={13} /> {isBn ? 'নতুন প্যাকেজ' : 'Add Package'}
            </button>
          </div>

          {prodPackages.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-xs mb-3" style={{ color: 'var(--text-mute)' }}>
                {isBn ? 'এই প্রোডাক্টে এখনো কোনো প্যাকেজ নেই।' : 'No packages under this product yet.'}
              </p>
              <button
                type="button"
                onClick={() => onAddPackage(selectedProduct.id)}
                className="btn-accent text-xs py-2 px-4"
              >
                <Plus size={13} /> {isBn ? 'প্যাকেজ যোগ করুন' : 'Create First Package'}
              </button>
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--line)' }}>
              {prodPackages.map((pk) => {
                const avail = stockCountByPkg[pk.id] || 0;
                const pkgMaint = Boolean(pk.is_maintenance);
                return (
                  <div
                    key={pk.id}
                    className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{ borderBottom: '1px solid var(--line)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                          {formatDurationFull(pk, isBn)}
                        </span>
                        <span className="font-mono text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                          ৳{Number(pk.price).toLocaleString()}
                        </span>
                        <span
                          className="font-mono text-xs font-semibold"
                          style={{ color: avail > 0 ? 'var(--accent)' : '#ef4444' }}
                        >
                          {avail} {isBn ? 'স্টকে' : 'in stock'}
                        </span>
                        {pkgMaint && (
                          <span className="badge badge-yellow">
                            <Wrench size={10} /> {isBn ? 'মেইনটেন্যান্স' : 'Maintenance'}
                          </span>
                        )}
                      </div>
                      {pk.maintenance_note && (
                        <div className="text-[11px] mt-1" style={{ color: '#f59e0b' }}>
                          {pk.maintenance_note}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onAddStock(pk.id)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        style={{
                          background: 'var(--accent-s)',
                          border: '1px solid var(--accent-g)',
                          color: 'var(--accent)',
                        }}
                      >
                        + {isBn ? 'স্টক' : 'Stock'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onTogglePackageMaintenance(pk, !pkgMaint, pk.maintenance_note)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                        style={{
                          background: pkgMaint ? 'rgba(245,158,11,0.16)' : 'var(--glass)',
                          border: `1px solid ${pkgMaint ? 'rgba(245,158,11,0.35)' : 'var(--line-2)'}`,
                          color: pkgMaint ? '#f59e0b' : 'var(--text-dim)',
                        }}
                        title={pkgMaint ? 'Disable package maintenance' : 'Put package in maintenance'}
                      >
                        <Wrench size={12} />
                        <span>{pkgMaint ? (isBn ? 'চালু করুন' : 'Resume') : isBn ? 'মেইনটেন্যান্স' : 'Maint.'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onTogglePackageActive(pk.id, pk.is_active)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        style={{
                          background: pk.is_active ? 'var(--accent-s)' : 'var(--glass)',
                          color: pk.is_active ? 'var(--accent)' : 'var(--text-mute)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        {pk.is_active ? 'Active' : 'Inactive'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onEditPackage(pk)}
                        aria-label="Edit package"
                        className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
                        style={{
                          background: 'var(--glass)',
                          border: '1px solid var(--line-2)',
                          color: 'var(--text-dim)',
                        }}
                      >
                        <Edit2 size={12} />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeletePackage(pk.id)}
                        aria-label="Delete package"
                        className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
                        style={{
                          background: 'rgba(239,68,68,0.08)',
                          border: '1px solid rgba(239,68,68,0.2)',
                          color: '#ef4444',
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* App Download, Setup Guide & Product Resources Configuration (R2 Connected) */}
        <form
          onSubmit={handleSaveResources}
          className="p-4 sm:p-5 rounded-xl flex flex-col gap-4"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone size={16} color="var(--accent)" />
              <div>
                <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                  {isBn ? 'অ্যাপ ও প্রোডাক্ট রিসোর্স (R2 স্টোরেজ)' : 'App & Product Resources (R2 Storage)'}
                </div>
                <div className="text-[11px] flex items-center gap-1.5 mt-0.5" style={{ color: 'var(--text-mute)' }}>
                  <Cloud size={11} style={{ color: 'var(--accent)' }} />
                  <span>
                    {storageInfo?.configured
                      ? `Connected · ${storageInfo.mode === 'worker' ? 'Cloudflare Worker' : 'Cloudflare R2'}: ${storageInfo.bucket}`
                      : 'R2 storage ready (preview fallback active when secrets unset)'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingRes || uploadingApp || uploadingResIdx !== null}
              className="btn-accent text-xs py-2 px-4"
            >
              <Save size={13} /> {savingRes ? (isBn ? 'সেভ হচ্ছে...' : 'Saving...') : isBn ? 'রিসোর্স সেভ করুন' : 'Save Resources'}
            </button>
          </div>

          {/* Primary App Upload to R2 + Button Label */}
          <div
            className="p-3.5 rounded-xl flex flex-col gap-3"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--line)' }}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-mute)' }}>
                  {isBn ? 'অ্যাপ / ফাইল R2-তে আপলোড করুন' : 'Primary App / File (R2 Storage)'}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                    style={{
                      background: 'var(--accent-s)',
                      border: '1px solid var(--accent-g)',
                      color: 'var(--accent)',
                    }}
                  >
                    <Upload size={13} />
                    <span>
                      {uploadingApp
                        ? isBn
                          ? 'আপলোড হচ্ছে...'
                          : 'Uploading...'
                        : appUrl
                          ? isBn
                            ? 'নতুন ফাইল রিপ্লেস করুন'
                            : 'Replace File in R2'
                          : isBn
                            ? 'R2-তে ফাইল আপলোড'
                            : 'Upload App to R2'}
                    </span>
                    <input
                      type="file"
                      accept=".apk,.ipa,.zip,.rar,.7z,.exe,.msi,.dmg,.deb,.pdf,.txt,.json,.cfg,.conf,.ini,.bin,.png,.jpg,.jpeg,.webp,.mp4,.webm"
                      className="hidden"
                      disabled={uploadingApp}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setUploadingApp(true);
                        try {
                          const uploaded = await onUploadResource(file);
                          if (uploaded?.url) {
                            setAppUrl(uploaded.url);
                            if (!appLabel.trim()) {
                              setAppLabel(uploaded.fileName);
                            }
                          }
                        } finally {
                          setUploadingApp(false);
                        }
                      }}
                    />
                  </label>

                  {appUrl && (
                    <button
                      type="button"
                      onClick={() => setAppUrl('')}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                      style={{
                        background: 'var(--glass)',
                        border: '1px solid var(--line-2)',
                        color: 'var(--text-mute)',
                      }}
                    >
                      {isBn ? 'মুছুন' : 'Clear'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowAppBackupUrl((prev) => !prev)}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                    style={{
                      background: 'transparent',
                      border: '1px dashed var(--line-2)',
                      color: 'var(--text-mute)',
                    }}
                  >
                    <Link2 size={12} />
                    <span>{isBn ? 'ব্যাকআপ URL' : 'Backup URL'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-mute)' }}>
                  {isBn ? 'ডাউনলোড বাটন টেক্সট' : 'Download Button Label'}
                </label>
                <input
                  type="text"
                  value={appLabel}
                  onChange={(e) => setAppLabel(e.target.value)}
                  aria-label="Primary download button label"
                  style={fieldInputStyle}
                />
              </div>
            </div>

            {appUrl && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs" style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}>
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate font-mono" style={{ color: 'var(--accent)' }}>
                  <CheckCircle size={13} className="shrink-0" />
                  <span className="truncate">{appUrl.split('/').pop() || appUrl}</span>
                </span>
                <a
                  href={appUrl}
                  target={appUrl.startsWith('/api/') ? undefined : '_blank'}
                  rel={appUrl.startsWith('/api/') ? undefined : 'noopener noreferrer'}
                  download
                  className="inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 no-underline"
                  style={{ color: 'var(--text-dim)' }}
                >
                  <Download size={12} /> {isBn ? 'টেস্ট' : 'Test'}
                </a>
              </div>
            )}

            {showAppBackupUrl && (
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium" style={{ color: 'var(--text-faint)' }}>
                  {isBn ? 'ঐচ্ছিক ব্যাকআপ / এক্সটার্নাল URL' : 'Optional Backup / External URL'}
                </label>
                <input
                  type="text"
                  value={appUrl}
                  onChange={(e) => setAppUrl(e.target.value)}
                  aria-label="Optional backup app URL"
                  style={fieldInputStyle}
                />
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-mute)' }}>
              {isBn ? 'অ্যাপ ও সেটআপ গাইড (Description-এর App ট্যাবে দেখাবে)' : 'Setup & App Instructions (Shown in App & Setup tab)'}
            </label>
            <textarea
              value={setupGuide}
              onChange={(e) => setSetupGuide(e.target.value)}
              rows={4}
              style={{ ...fieldInputStyle, resize: 'vertical', lineHeight: 1.55 }}
            />
          </div>

          {/* Extra Resources List (R2 Upload First, Backup URL Optional) */}
          <div className="flex flex-col gap-2.5 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-dim)' }}>
                {isBn ? 'অতিরিক্ত রিসোর্স ফাইল (R2)' : 'Additional Resource Files (R2)'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <label
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  style={{
                    background: 'var(--accent-s)',
                    border: '1px solid var(--accent-g)',
                    color: 'var(--accent)',
                  }}
                >
                  <Upload size={12} />
                  <span>
                    {uploadingResIdx === 'new'
                      ? isBn
                        ? 'আপলোড হচ্ছে...'
                        : 'Uploading...'
                      : isBn
                        ? '+ R2 ফাইল যোগ করুন'
                        : '+ Upload File to R2'}
                  </span>
                  <input
                    type="file"
                    accept=".apk,.ipa,.zip,.rar,.7z,.exe,.msi,.dmg,.deb,.pdf,.txt,.json,.cfg,.conf,.ini,.bin,.png,.jpg,.jpeg,.webp,.mp4,.webm"
                    className="hidden"
                    disabled={uploadingResIdx !== null}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setUploadingResIdx('new');
                      try {
                        const uploaded = await onUploadResource(file);
                        if (uploaded?.url) {
                          const ext = file.name.split('.').pop()?.toLowerCase() || '';
                          const kind: ProductResource['kind'] =
                            ext === 'apk' || ext === 'ipa' || ext === 'exe' || ext === 'msi'
                              ? 'app'
                              : ext === 'cfg' || ext === 'conf' || ext === 'ini' || ext === 'json'
                                ? 'config'
                                : ext === 'mp4' || ext === 'webm'
                                  ? 'video'
                                  : ext === 'pdf' || ext === 'txt'
                                    ? 'setup'
                                    : 'other';
                          setResources((prev) => [
                            ...prev,
                            {
                              label: uploaded.fileName,
                              url: uploaded.url,
                              kind,
                              note: '',
                            },
                          ]);
                        }
                      } finally {
                        setUploadingResIdx(null);
                      }
                    }}
                  />
                </label>

                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = resources.length;
                    setResources((prev) => [
                      ...prev,
                      { label: '', url: '', kind: 'app', note: '' },
                    ]);
                    setExpandedBackupRows((prev) => ({ ...prev, [nextIdx]: true }));
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                  style={{
                    background: 'var(--glass)',
                    border: '1px solid var(--line-2)',
                    color: 'var(--text-dim)',
                  }}
                >
                  <Link2 size={12} /> {isBn ? 'ব্যাকআপ লিংক' : 'Backup Link'}
                </button>
              </div>
            </div>

            {resources.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--text-faint)' }}>
                {isBn ? 'কোনো অতিরিক্ত রিসোর্স ফাইল যোগ করা হয়নি।' : 'No extra R2 resource files added yet.'}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {resources.map((res, idx) => {
                  const showRowUrl = Boolean(expandedBackupRows[idx] || !res.url);
                  return (
                    <div
                      key={idx}
                      className="p-3 rounded-xl flex flex-col gap-2"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--line)' }}
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          aria-label="Resource label"
                          value={res.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            setResources((prev) => prev.map((item, i) => (i === idx ? { ...item, label: val } : item)));
                          }}
                          className="md:col-span-4"
                          style={fieldInputStyle}
                        />
                        <select
                          value={res.kind || 'app'}
                          onChange={(e) => {
                            const val = e.target.value as ProductResource['kind'];
                            setResources((prev) => prev.map((item, i) => (i === idx ? { ...item, kind: val } : item)));
                          }}
                          className="md:col-span-2"
                          style={fieldInputStyle}
                        >
                          <option value="app">App</option>
                          <option value="config">Config</option>
                          <option value="setup">Setup</option>
                          <option value="video">Video</option>
                          <option value="other">Other</option>
                        </select>
                        <input
                          type="text"
                          aria-label="Resource note"
                          value={res.note || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setResources((prev) => prev.map((item, i) => (i === idx ? { ...item, note: val } : item)));
                          }}
                          className="md:col-span-3"
                          style={fieldInputStyle}
                        />
                        <div className="md:col-span-3 flex items-center justify-end gap-1.5">
                          <label
                            className="px-2.5 h-9 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                            style={{
                              background: 'var(--accent-s)',
                              border: '1px solid var(--accent-g)',
                              color: 'var(--accent)',
                            }}
                          >
                            <Upload size={11} />
                            <span>{uploadingResIdx === idx ? '...' : res.url ? 'R2' : 'Upload'}</span>
                            <input
                              type="file"
                              accept=".apk,.ipa,.zip,.rar,.7z,.exe,.msi,.dmg,.deb,.pdf,.txt,.json,.cfg,.conf,.ini,.bin,.png,.jpg,.jpeg,.webp,.mp4,.webm"
                              className="hidden"
                              disabled={uploadingResIdx !== null}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setUploadingResIdx(idx);
                                try {
                                  const uploaded = await onUploadResource(file);
                                  if (uploaded?.url) {
                                    setResources((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? {
                                              ...item,
                                              url: uploaded.url,
                                              label: item.label.trim() ? item.label : uploaded.fileName,
                                            }
                                          : item
                                      )
                                    );
                                  }
                                } finally {
                                  setUploadingResIdx(null);
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedBackupRows((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            title="Toggle backup URL"
                            className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer shrink-0"
                            style={{
                              background: 'var(--glass)',
                              border: '1px solid var(--line-2)',
                              color: 'var(--text-mute)',
                            }}
                          >
                            <Link2 size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setResources((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label="Remove resource"
                            className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer shrink-0"
                            style={{
                              background: 'rgba(239,68,68,0.08)',
                              border: '1px solid rgba(239,68,68,0.2)',
                              color: '#ef4444',
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {res.url && !showRowUrl && (
                        <div className="text-[11px] font-mono truncate flex items-center gap-1.5" style={{ color: 'var(--accent)' }}>
                          <CheckCircle size={11} className="shrink-0" />
                          <span className="truncate">{res.url.split('/').pop() || res.url}</span>
                        </div>
                      )}

                      {showRowUrl && (
                        <input
                          type="text"
                          aria-label="Backup resource URL"
                          value={res.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            setResources((prev) => prev.map((item, i) => (i === idx ? { ...item, url: val } : item)));
                          }}
                          style={fieldInputStyle}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </form>
      </div>
    );
  }

  // ── LEVEL 2: CATEGORY DETAIL -> PRODUCTS ──
  if (selectedCategoryId) {
    const isUncat = selectedCategoryId === '__uncategorized__';
    if (!isUncat && !selectedCategory) {
      return (
        <div
          className="p-8 rounded-xl text-center flex flex-col items-center gap-3"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <AlertTriangle size={28} color="#f59e0b" />
          <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
            {isBn ? 'ক্যাটাগরি পাওয়া যায়নি' : 'Category not found'}
          </div>
          <button type="button" onClick={onNavigateCatalogRoot} className="btn-ghost text-xs">
            <ArrowLeft size={13} /> {isBn ? 'সব ক্যাটাগরি' : 'All Categories'}
          </button>
        </div>
      );
    }

    const catProducts = (isUncat ? uncategorizedProducts : getProductsForCategory(selectedCategory!))
      .filter((p) => !search.trim() || p.name.toLowerCase().includes(search.toLowerCase()));

    return (
      <div className="flex flex-col gap-4">
        {/* Clickable Breadcrumb */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <div className="flex items-center gap-1.5 text-xs min-w-0">
            <button
              type="button"
              onClick={onNavigateCatalogRoot}
              className="inline-flex items-center gap-1 font-medium cursor-pointer hover:underline bg-transparent border-none p-0"
              style={{ color: 'var(--text-mute)' }}
            >
              <Tag size={12} />
              {isBn ? 'ক্যাটাগরি' : 'Categories'}
            </button>
            <ChevronRight size={13} style={{ color: 'var(--text-faint)' }} />
            <span className="font-semibold truncate" style={{ color: 'var(--accent)' }}>
              {isUncat ? (isBn ? 'অন্যান্য' : 'Uncategorized') : selectedCategory!.name}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateCatalogRoot}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
              style={{
                background: 'var(--glass)',
                border: '1px solid var(--line)',
                color: 'var(--text-dim)',
              }}
            >
              <ArrowLeft size={12} /> {isBn ? 'ক্যাটাগরি তালিকা' : 'All Categories'}
            </button>
            <button
              type="button"
              onClick={() => onAddProduct(isUncat ? undefined : selectedCategory!.name)}
              className="btn-accent text-xs py-1.5 px-3"
            >
              <Plus size={13} /> {isBn ? 'নতুন প্রোডাক্ট' : 'Add Product'}
            </button>
          </div>
        </div>

        {/* Category Maintenance Control Bar */}
        {!isUncat && selectedCategory && (
          <div
            className="p-4 rounded-xl flex flex-col gap-3"
            style={{
              background: selectedCategory.is_maintenance ? 'rgba(245,158,11,0.08)' : 'var(--bg-1)',
              border: `1px solid ${selectedCategory.is_maintenance ? 'rgba(245,158,11,0.34)' : 'var(--line)'}`,
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <Wrench
                  size={16}
                  className="shrink-0 mt-0.5"
                  style={{ color: selectedCategory.is_maintenance ? '#f59e0b' : 'var(--text-mute)' }}
                />
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text)' }}>
                    {selectedCategory.name} — {isBn ? 'ক্যাটাগরি মেইনটেন্যান্স' : 'Category Maintenance'}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-mute)' }}>
                    {selectedCategory.is_maintenance
                      ? isBn
                        ? 'চালু আছে — এই ক্যাটাগরির সব প্রোডাক্টের ক্রয় এখন বন্ধ রয়েছে।'
                        : 'Enabled — all products inside this category are paused for purchase.'
                      : isBn
                        ? 'বন্ধ আছে — চালু করলে এই ক্যাটাগরির সব প্রোডাক্ট মেইনটেন্যান্সে চলে যাবে।'
                        : 'Normal — enable to put every product in this category into maintenance.'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleCategoryActive(selectedCategory.id, selectedCategory.is_active)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                  style={{
                    background: selectedCategory.is_active ? 'var(--accent-s)' : 'var(--glass)',
                    color: selectedCategory.is_active ? 'var(--accent)' : 'var(--text-mute)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {selectedCategory.is_active ? 'Active' : 'Disabled'}
                </button>
                <button
                  type="button"
                  disabled={savingMaint}
                  onClick={async () => {
                    setSavingMaint(true);
                    try {
                      await onToggleCategoryMaintenance(
                        selectedCategory,
                        !selectedCategory.is_maintenance,
                        catMaintNote
                      );
                    } finally {
                      setSavingMaint(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  style={{
                    background: selectedCategory.is_maintenance ? 'var(--accent)' : 'rgba(245,158,11,0.16)',
                    color: selectedCategory.is_maintenance ? 'var(--btn-accent-fg, #fff)' : '#f59e0b',
                    border: selectedCategory.is_maintenance ? 'none' : '1px solid rgba(245,158,11,0.35)',
                  }}
                >
                  <Wrench size={12} />
                  {selectedCategory.is_maintenance
                    ? isBn
                      ? 'মেইনটেন্যান্স বন্ধ করুন'
                      : 'End Maintenance'
                    : isBn
                      ? 'মেইনটেন্যান্স চালু'
                      : 'Enable Maintenance'}
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={catMaintNote}
                onChange={(e) => setCatMaintNote(e.target.value)}
                aria-label="Category maintenance note"
                style={{ ...fieldInputStyle, flex: 1 }}
              />
              <button
                type="button"
                disabled={savingMaint}
                onClick={async () => {
                  setSavingMaint(true);
                  try {
                    await onToggleCategoryMaintenance(
                      selectedCategory,
                      Boolean(selectedCategory.is_maintenance),
                      catMaintNote
                    );
                  } finally {
                    setSavingMaint(false);
                  }
                }}
                className="btn-ghost text-xs py-2 px-3.5 shrink-0"
              >
                <Save size={13} /> {isBn ? 'নোট সেভ' : 'Save Note'}
              </button>
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="relative w-full sm:max-w-sm">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-faint)' }}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter products in category"
            style={{ ...fieldInputStyle, paddingLeft: '2.1rem' }}
          />
        </div>

        {/* Clickable Product Grid -> Drill down to Packages & Resources */}
        {catProducts.length === 0 ? (
          <div
            className="p-10 rounded-xl text-center"
            style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
          >
            <p className="text-sm font-medium mb-3" style={{ color: 'var(--text-mute)' }}>
              {isBn ? 'এই ক্যাটাগরিতে কোনো প্রোডাক্ট নেই।' : 'No products in this category yet.'}
            </p>
            <button
              type="button"
              onClick={() => onAddProduct(isUncat ? undefined : selectedCategory!.name)}
              className="btn-accent text-xs py-2 px-4"
            >
              <Plus size={13} /> {isBn ? 'প্রোডাক্ট যোগ করুন' : 'Add Product'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {catProducts.map((p) => {
              const prodPkgs = packages.filter((pk) => pk.product_id === p.id);
              const prodStock = prodPkgs.reduce((sum, pk) => sum + (stockCountByPkg[pk.id] || 0), 0);
              const hasAppLink = isSafeActionUrl(p.app_download_url) || normalizeProductResources(p.resources).length > 0;
              const isMaint = Boolean(p.is_maintenance || selectedCategory?.is_maintenance);
              return (
                <div
                  key={p.id}
                  className="p-4 rounded-xl flex flex-col gap-3 transition-colors"
                  style={{
                    background: 'var(--bg-1)',
                    border: `1px solid ${isMaint ? 'rgba(245,158,11,0.34)' : 'var(--line)'}`,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onNavigateProduct(p.id)}
                    className="flex items-start gap-3 text-left bg-transparent border-none p-0 cursor-pointer w-full"
                  >
                    {isSafeImg(p.image_url) ? (
                      <img
                        src={p.image_url}
                        alt={p.name}
                        className="w-14 h-11 rounded-lg object-cover shrink-0"
                        style={{ background: 'var(--bg-2)', border: '1px solid var(--line)' }}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div
                        className="w-14 h-11 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: 'var(--bg-2)', border: '1px solid var(--line)' }}
                      >
                        <Layers size={16} style={{ color: 'var(--text-faint)' }} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm truncate" style={{ color: 'var(--text)' }}>
                          {p.name}
                        </span>
                        <ChevronRight size={15} className="shrink-0" style={{ color: 'var(--text-faint)' }} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs mt-1 font-mono" style={{ color: 'var(--text-mute)' }}>
                        <span>{prodPkgs.length} pkgs</span>
                        <span style={{ color: prodStock > 0 ? 'var(--accent)' : '#ef4444' }}>
                          {prodStock} stock
                        </span>
                        {hasAppLink && (
                          <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--accent)' }}>
                            <Download size={11} /> App
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
                    <button
                      type="button"
                      onClick={() => onNavigateProduct(p.id)}
                      className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1"
                      style={{
                        background: 'var(--accent-s)',
                        border: '1px solid var(--accent-g)',
                        color: 'var(--accent)',
                      }}
                    >
                      <PkgIcon size={12} />
                      {isBn ? 'প্যাকেজ ও রিসোর্স' : 'Packages & App'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleProductMaintenance(p, !p.is_maintenance, p.maintenance_note)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                      style={{
                        background: p.is_maintenance ? 'rgba(245,158,11,0.16)' : 'var(--glass)',
                        border: `1px solid ${p.is_maintenance ? 'rgba(245,158,11,0.35)' : 'var(--line-2)'}`,
                        color: p.is_maintenance ? '#f59e0b' : 'var(--text-dim)',
                      }}
                      title="Toggle product maintenance"
                    >
                      <Wrench size={12} />
                      <span>{p.is_maintenance ? (isBn ? 'বন্ধ' : 'On') : isBn ? 'মেইনট.' : 'Maint.'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleProductActive(p.id, p.is_active)}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                      style={{
                        background: p.is_active ? 'var(--accent-s)' : 'var(--glass)',
                        color: p.is_active ? 'var(--accent)' : 'var(--text-mute)',
                        border: '1px solid var(--line)',
                      }}
                    >
                      {p.is_active ? 'Active' : 'Hidden'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditProduct(p)}
                      aria-label="Edit product"
                      className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
                      style={{
                        background: 'var(--glass)',
                        border: '1px solid var(--line-2)',
                        color: 'var(--text-dim)',
                      }}
                    >
                      <Edit2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── LEVEL 1: CATEGORIES AT TOP ──
  const filteredCats = categories.filter(
    (c) =>
      !search.trim() ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.slug.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col gap-4">
      <div
        className="p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
      >
        <div>
          <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
            {isBn ? 'ক্যাটাগরি → প্রোডাক্ট → প্যাকেজ ম্যানেজমেন্ট' : 'Categories → Products → Packages'}
          </div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--text-mute)' }}>
            {isBn
              ? 'যেকোনো ক্যাটাগরিতে ক্লিক করে ভেতরের প্রোডাক্ট, প্যাকেজ, অ্যাপ লিংক ও মেইনটেন্যান্স নিয়ন্ত্রণ করুন'
              : 'Click any category to manage its products, packages, app downloads, and maintenance status'}
          </div>
        </div>
        <button type="button" onClick={onAddCategory} className="btn-accent text-xs py-2 px-4 shrink-0">
          <Plus size={13} /> {isBn ? 'নতুন ক্যাটাগরি' : 'Add Category'}
        </button>
      </div>

      <div className="relative w-full sm:max-w-sm">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          style={{ color: 'var(--text-faint)' }}
        />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search categories"
          style={{ ...fieldInputStyle, paddingLeft: '2.1rem' }}
        />
      </div>

      {filteredCats.length === 0 && uncategorizedProducts.length === 0 ? (
        <div
          className="p-10 rounded-xl text-center"
          style={{ background: 'var(--bg-1)', border: '1px solid var(--line)' }}
        >
          <p className="text-sm font-medium mb-3" style={{ color: 'var(--text-mute)' }}>
            {isBn ? 'কোনো ক্যাটাগরি পাওয়া যায়নি।' : 'No categories found.'}
          </p>
          <button type="button" onClick={onAddCategory} className="btn-accent text-xs py-2 px-4">
            <Plus size={13} /> {isBn ? 'প্রথম ক্যাটাগরি তৈরি করুন' : 'Create Category'}
          </button>
        </div>
      ) : (
        <div className="admin-cat-grid">
          {filteredCats.map((cat) => {
            const catProds = getProductsForCategory(cat);
            const catProdIds = new Set(catProds.map((p) => p.id));
            const catPkgs = packages.filter((pk) => catProdIds.has(pk.product_id));
            const catStock = catPkgs.reduce((sum, pk) => sum + (stockCountByPkg[pk.id] || 0), 0);
            const isMaint = Boolean(cat.is_maintenance);
            return (
              <div
                key={cat.id}
                className="admin-cat-card"
                style={{
                  borderColor: isMaint ? 'rgba(245,158,11,0.42)' : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => onNavigateCategory(cat.id)}
                  className="flex items-start justify-between gap-2 text-left bg-transparent border-none p-0 cursor-pointer w-full"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-base truncate" style={{ color: 'var(--text)' }}>
                        {cat.name}
                      </span>
                      {isMaint && (
                        <span className="badge badge-yellow shrink-0">
                          <Wrench size={10} /> {isBn ? 'মেইনটেন্যান্স' : 'Maint.'}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-xs mt-0.5" style={{ color: 'var(--text-mute)' }}>
                      /{cat.slug}
                    </div>
                  </div>
                  <ChevronRight size={17} className="shrink-0 mt-1" style={{ color: 'var(--text-faint)' }} />
                </button>

                <div className="admin-stat-bar">
                  <div className="admin-stat-bar__cell">
                    <span className="text-[11px]" style={{ color: 'var(--text-mute)' }}>
                      {isBn ? 'প্রোডাক্ট' : 'Products'}
                    </span>
                    <span className="font-mono text-sm font-semibold" style={{ color: 'var(--text)' }}>
                      {catProds.length}
                    </span>
                  </div>
                  <div className="admin-stat-bar__cell">
                    <span className="text-[11px]" style={{ color: 'var(--text-mute)' }}>
                      {isBn ? 'প্যাকেজ' : 'Packages'}
                    </span>
                    <span className="font-mono text-sm font-semibold" style={{ color: 'var(--text)' }}>
                      {catPkgs.length}
                    </span>
                  </div>
                  <div className="admin-stat-bar__cell">
                    <span className="text-[11px]" style={{ color: 'var(--text-mute)' }}>
                      {isBn ? 'স্টক' : 'Stock'}
                    </span>
                    <span
                      className="font-mono text-sm font-semibold"
                      style={{ color: catStock > 0 ? 'var(--accent)' : '#ef4444' }}
                    >
                      {catStock}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigateCategory(cat.id)}
                    className="flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1"
                    style={{
                      background: 'var(--accent-s)',
                      border: '1px solid var(--accent-g)',
                      color: 'var(--accent)',
                    }}
                  >
                    <span>{isBn ? 'প্রোডাক্ট খুলুন' : 'Open Products'}</span>
                    <ChevronRight size={13} />
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleCategoryMaintenance(cat, !isMaint, cat.maintenance_note)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                    style={{
                      background: isMaint ? 'rgba(245,158,11,0.16)' : 'var(--glass)',
                      border: `1px solid ${isMaint ? 'rgba(245,158,11,0.35)' : 'var(--line-2)'}`,
                      color: isMaint ? '#f59e0b' : 'var(--text-dim)',
                    }}
                    title="Toggle category maintenance"
                  >
                    <Wrench size={12} />
                    <span>{isMaint ? (isBn ? 'চালু' : 'On') : isBn ? 'মেইনট.' : 'Maint.'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleCategoryActive(cat.id, cat.is_active)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                    style={{
                      background: cat.is_active ? 'var(--accent-s)' : 'var(--glass)',
                      color: cat.is_active ? 'var(--accent)' : 'var(--text-mute)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    {cat.is_active ? 'Active' : 'Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteCategory(cat.id)}
                    aria-label="Delete category"
                    className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
                    style={{
                      background: 'rgba(239,68,68,0.08)',
                      border: '1px solid rgba(239,68,68,0.2)',
                      color: '#ef4444',
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}

          {uncategorizedProducts.length > 0 && (
            <div className="admin-cat-card">
              <button
                type="button"
                onClick={() => onNavigateCategory('__uncategorized__')}
                className="flex items-start justify-between gap-2 text-left bg-transparent border-none p-0 cursor-pointer w-full"
              >
                <div>
                  <div className="font-semibold text-base" style={{ color: 'var(--text)' }}>
                    {isBn ? 'অন্যান্য প্রোডাক্ট' : 'Uncategorized'}
                  </div>
                  <div className="font-mono text-xs mt-0.5" style={{ color: 'var(--text-mute)' }}>
                    {uncategorizedProducts.length} {isBn ? 'টি প্রোডাক্ট' : 'products'}
                  </div>
                </div>
                <ChevronRight size={17} style={{ color: 'var(--text-faint)' }} />
              </button>
              <button
                type="button"
                onClick={() => onNavigateCategory('__uncategorized__')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1"
                style={{
                  background: 'var(--accent-s)',
                  border: '1px solid var(--accent-g)',
                  color: 'var(--accent)',
                }}
              >
                <span>{isBn ? 'প্রোডাক্ট দেখুন' : 'Open Products'}</span>
                <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
