import React, { useEffect, useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Product, Package, Category, CustomBundle } from '../types';
import ProductCard from '../components/ProductCard';
import UnifiedStoreSearch from '../components/UnifiedStoreSearch';
import { useToast } from '../context/ToastContext';
import { useLang } from '../context/LangContext';
import { useAuth } from '../context/AuthContext';
import { AlertCircle, Phone, Package as PackageIcon, MessageCircle, Send } from 'lucide-react';
import { findProductCategory } from '../utils/maintenance';
import { getDurationSearchTokens } from '../utils/duration';
import { buildSupportContactLinks } from '../utils/supportContact';

const CATALOG_CACHE_KEY = 'pb_catalog_snapshot_v1';

interface CatalogSnapshot {
  categories?: Category[];
  products?: Product[];
  packages?: Package[];
  bundles?: CustomBundle[];
  stockCounts?: { [k: string]: number };
}

function readCatalogSnapshot(): CatalogSnapshot | null {
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CatalogSnapshot) : null;
  } catch {
    return null;
  }
}

function writeCatalogSnapshot(patch: CatalogSnapshot) {
  try {
    const prev = readCatalogSnapshot() || {};
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Ignore storage quota errors
  }
}

function warmProductImageCache(productsList: Product[]) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const urls = productsList
    .map((p) => (typeof p.image_url === 'string' ? p.image_url.trim() : ''))
    .filter(Boolean);
  if (!urls.length) return;

  navigator.serviceWorker.ready
    .then((reg) => {
      const target = reg.active || navigator.serviceWorker.controller;
      target?.postMessage({ type: 'CACHE_PRODUCT_IMAGES', urls });
    })
    .catch(() => {});
}

export default function Home() {
  const { siteSettings } = useAuth();
  const { showError } = useToast();
  const { lang } = useLang();
  const isBn = lang === 'bn';
  const [searchParams] = useSearchParams();

  const [products, setProducts] = useState<Product[]>(() => readCatalogSnapshot()?.products || []);
  const [packages, setPackages] = useState<Package[]>(() => readCatalogSnapshot()?.packages || []);
  const [bundles, setBundles] = useState<CustomBundle[]>(() => readCatalogSnapshot()?.bundles || []);
  const [stockCounts, setStockCounts] = useState<{ [k: string]: number }>(
    () => readCatalogSnapshot()?.stockCounts || {}
  );
  const [categoryObjs, setCategoryObjs] = useState<Category[]>(
    () => readCatalogSnapshot()?.categories || []
  );
  const [categories, setCategories] = useState<string[]>(() => {
    const cachedCats = readCatalogSnapshot()?.categories;
    return cachedCats && cachedCats.length ? ['All', ...cachedCats.map((c) => c.name)] : ['All'];
  });
  const [isLoading, setIsLoading] = useState(() => !(readCatalogSnapshot()?.products?.length));
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState(() => searchParams.get('category') || 'All');

  useEffect(() => {
    const paramCat = searchParams.get('category');
    if (paramCat) setActiveCategory(paramCat);
  }, [searchParams]);

  useEffect(() => {
    async function loadCategories() {
      try {
        const { data, error } = await supabase
          .from('categories')
          .select('*')
          .eq('is_active', true)
          .order('sort_order');
        if (!error && data) {
          const cats = data as Category[];
          setCategoryObjs(cats);
          setCategories(['All', ...cats.map((c) => c.name)]);
          writeCatalogSnapshot({ categories: cats });
        }
      } catch {
        // Keep cached categories during poor connectivity
      }
    }
    loadCategories();
  }, []);

  useEffect(() => {
    async function load() {
      const hadCached = Boolean(readCatalogSnapshot()?.products?.length);
      try {
        if (!hadCached) setIsLoading(true);
        const [
          { data: p, error: pe },
          { data: pk, error: pke },
          { data: s, error: se },
          { data: bnd },
        ] = await Promise.all([
          supabase.from('products').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
          supabase.from('packages').select('*').eq('is_active', true),
          supabase.rpc('get_stock_counts'),
          supabase.from('custom_bundles').select('*').eq('is_active', true),
        ]);
        if (pe) throw pe;
        if (pke) throw pke;
        if (se) throw se;
        const counts: { [k: string]: number } = {};
        s?.forEach((i: any) => {
          counts[i.package_id] = Number(i.available_count) || 0;
        });
        const nextProducts = (p as Product[]) || [];
        const nextPackages = (pk as Package[]) || [];
        const nextBundles = (bnd as CustomBundle[]) || [];
        setProducts(nextProducts);
        setPackages(nextPackages);
        setBundles(nextBundles);
        setStockCounts(counts);
        writeCatalogSnapshot({
          products: nextProducts,
          packages: nextPackages,
          bundles: nextBundles,
          stockCounts: counts,
        });
        warmProductImageCache(nextProducts);
      } catch {
        if (!hadCached) {
          showError('Failed to load catalog. Please refresh.');
        }
      } finally {
        setIsLoading(false);
      }
    }
    load();
  }, [showError]);

  const productMetrics = useMemo(() => {
    const m: { [id: string]: { minPrice: number | null; hasStock: boolean; inMaintenance: boolean } } = {};
    products.forEach((prod) => {
      const catObj = findProductCategory(prod, categoryObjs);
      const pkgs = packages.filter((pk) => pk.product_id === prod.id);
      let minPrice: number | null = null;
      let hasStock = false;
      pkgs.forEach((pk) => {
        if (minPrice === null || pk.price < minPrice) minPrice = Number(pk.price);
        if ((stockCounts[pk.id] || 0) > 0 && !pk.is_maintenance) hasStock = true;
      });
      const allPkgsInMaint = pkgs.length > 0 && pkgs.every((pk) => Boolean(pk.is_maintenance));
      const inMaintenance = Boolean(catObj?.is_maintenance || prod.is_maintenance || allPkgsInMaint);
      m[prod.id] = { minPrice, hasStock, inMaintenance };
    });
    return m;
  }, [products, packages, stockCounts, categoryObjs]);

  const extractYoutubeLink = (desc: string) => {
    if (!desc) return null;
    const m = desc.match(/(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/\S+)/);
    return m ? m[0] : null;
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const matchCat = activeCategory === 'All' || p.category === activeCategory;
      if (!matchCat) return false;
      if (!q) return true;
      const prodPkgs = packages.filter((pk) => pk.product_id === p.id);
      const pkgHit = prodPkgs.some(
        (pk) => `${getDurationSearchTokens(pk)} ৳${pk.price} ${pk.price}`.toLowerCase().includes(q)
      );
      return (
        p.name.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q)) ||
        pkgHit
      );
    });
  }, [products, packages, searchQuery, activeCategory]);

  return (
    <div className="page-enter page-wrap">
      <div style={{ maxWidth: 1280, margin: '0 auto', padding: '1.25rem 1rem 2.5rem' }}>
        {/* Storefront Title Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4"
          style={{ borderBottom: '1px solid var(--line)' }}
        >
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1
              style={{
                margin: 0,
                fontSize: 'clamp(1.25rem, 2.8vw, 1.65rem)',
                fontWeight: 600,
                letterSpacing: '-0.02em',
                color: 'var(--text)',
              }}
            >
              {activeCategory === 'All'
                ? isBn
                  ? 'সব প্রোডাক্ট'
                  : 'All Products'
                : activeCategory}
            </h1>
            {!isLoading && (
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.8rem',
                  color: 'var(--text-mute)',
                }}
              >
                {filtered.length}
              </span>
            )}
          </div>

          {(() => {
            const support = buildSupportContactLinks(siteSettings?.support_phone);
            return (
              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={support.telHref}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium no-underline"
                  style={{
                    background: 'var(--bg-1)',
                    border: '1px solid var(--line)',
                    color: 'var(--text-dim)',
                  }}
                >
                  <Phone size={12} color="var(--accent)" />
                  <span className="font-mono">{support.displayPhone}</span>
                </a>
                <a
                  href={support.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Support on WhatsApp"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold no-underline"
                  style={{
                    background: 'rgba(37, 211, 102, 0.12)',
                    border: '1px solid rgba(37, 211, 102, 0.3)',
                    color: '#25D366',
                  }}
                >
                  <MessageCircle size={12} />
                  <span>WhatsApp</span>
                </a>
                <a
                  href={support.telegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Support on Telegram"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold no-underline"
                  style={{
                    background: 'rgba(34, 158, 217, 0.12)',
                    border: '1px solid rgba(34, 158, 217, 0.3)',
                    color: '#38bdf8',
                  }}
                >
                  <Send size={12} />
                  <span>Telegram</span>
                </a>
              </div>
            );
          })()}
        </div>

        {/* Search & Category Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center gap-3 mb-6">
          <div className="w-full md:w-[340px] shrink-0">
            <UnifiedStoreSearch
              variant="inline"
              isBn={isBn}
              categories={categoryObjs}
              products={products}
              packages={packages}
              bundles={bundles}
              stockCounts={stockCounts}
              query={searchQuery}
              onQueryChange={setSearchQuery}
              onSelectCategory={(cat) => setActiveCategory(cat)}
            />
          </div>

          <div
            className="flex items-center gap-1.5 overflow-x-auto scrollbar-none flex-1 pb-0.5"
          >
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`cat-pill ${activeCategory === cat ? 'active' : ''}`}
              >
                {cat === 'All' && isBn ? 'সব' : cat}
              </button>
            ))}
            <Link
              to="/bundles"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold no-underline whitespace-nowrap shrink-0 ml-auto"
              style={{
                background: 'var(--accent-s)',
                border: '1px solid var(--accent-g)',
                color: 'var(--accent)',
              }}
            >
              <PackageIcon size={13} />
              {isBn ? 'বান্ডেল' : 'Bundles'}
            </Link>
          </div>
        </div>

        {/* Product Grid */}
        {isLoading ? (
          <div className="prod-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="sk" style={{ borderRadius: 12, aspectRatio: '4/4.3' }} />
            ))}
          </div>
        ) : filtered.length > 0 ? (
          <div className="prod-grid">
            {filtered.map((product) => {
              const m = productMetrics[product.id] || { minPrice: null, hasStock: false, inMaintenance: false };
              return (
                <ProductCard
                  key={product.id}
                  product={product}
                  minPrice={m.minPrice}
                  hasStock={m.hasStock}
                  inMaintenance={m.inMaintenance}
                  demoUrl={extractYoutubeLink(product.description)}
                />
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <AlertCircle size={34} color="var(--text-faint)" />
            <p style={{ margin: 0, fontWeight: 600, color: 'var(--text-dim)', fontSize: '0.9rem' }}>
              {isBn ? 'কিছু পাওয়া যায়নি' : 'Nothing found'}
            </p>
            {(searchQuery || activeCategory !== 'All') && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setActiveCategory('All');
                }}
                className="btn-ghost"
                style={{ fontSize: '0.75rem', padding: '0.5rem 1.1rem' }}
              >
                {isBn ? 'রিসেট' : 'Reset filters'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
