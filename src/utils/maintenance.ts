import type { Category, Package, Product, ProductResource } from '../types';

export interface MaintenanceResolution {
  inMaintenance: boolean;
  scope: 'category' | 'product' | 'package' | null;
  note: string;
}

export function findProductCategory(
  product: Pick<Product, 'category' | 'category_id'> | null | undefined,
  categories: Category[]
): Category | undefined {
  if (!product || !categories.length) return undefined;
  if (product.category_id) {
    const byId = categories.find((c) => c.id === product.category_id);
    if (byId) return byId;
  }
  const catName = (product.category || '').trim().toLowerCase();
  if (!catName) return undefined;
  return categories.find((c) => c.name.trim().toLowerCase() === catName);
}

export function getEffectiveMaintenance(params: {
  category?: Category | null;
  product?: Product | null;
  pkg?: Package | null;
}): MaintenanceResolution {
  const { category, product, pkg } = params;

  if (category?.is_maintenance) {
    return {
      inMaintenance: true,
      scope: 'category',
      note: (category.maintenance_note || '').trim(),
    };
  }
  if (product?.is_maintenance) {
    return {
      inMaintenance: true,
      scope: 'product',
      note: (product.maintenance_note || '').trim(),
    };
  }
  if (pkg?.is_maintenance) {
    return {
      inMaintenance: true,
      scope: 'package',
      note: (pkg.maintenance_note || '').trim(),
    };
  }
  return { inMaintenance: false, scope: null, note: '' };
}

export function isSafeActionUrl(url?: string | null): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('/api/media/') ||
    trimmed.startsWith('/api/files/') ||
    trimmed.startsWith('/downloads/')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeProductResources(raw: unknown): ProductResource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      label: String(item.label || '').trim(),
      url: String(item.url || '').trim(),
      kind: (['app', 'setup', 'config', 'video', 'other'].includes(String(item.kind))
        ? item.kind
        : 'other') as ProductResource['kind'],
      note: item.note ? String(item.note).trim() : undefined,
    }))
    .filter((item) => item.label && isSafeActionUrl(item.url));
}

export function formatMissingMigrationError(err: any, fallback: string): string {
  const msg = String(err?.message || err || '');
  if (
    /column .* does not exist/i.test(msg) ||
    /schema cache/i.test(msg) ||
    /PGRST204/i.test(String(err?.code || ''))
  ) {
    return 'Database schema update needed: please run supabase_maintenance_resources_migration.sql in Supabase SQL Editor.';
  }
  return msg || fallback;
}
