import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Product } from '../types';
import { useLang } from '../context/LangContext';

interface ProductCardProps {
  product: Product;
  minPrice: number | null;
  hasStock: boolean;
  demoUrl: string | null;
  inMaintenance?: boolean;
}

export default function ProductCard({ product, minPrice, hasStock, inMaintenance = false }: ProductCardProps) {
  const { lang } = useLang();
  const isBn = lang === 'bn';
  const [imgError, setImgError] = useState(false);

  const showImage = Boolean(product.image_url && !imgError);
  const initials = (product.name || 'PB')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');

  const statusDotColor = inMaintenance ? '#f59e0b' : hasStock ? 'var(--accent)' : '#ef4444';
  const statusLabel = inMaintenance
    ? isBn
      ? 'মেইনটেন্যান্স'
      : 'Maintenance'
    : hasStock
      ? isBn
        ? 'স্টক আছে'
        : 'In stock'
      : isBn
        ? 'স্টক শেষ'
        : 'Out of stock';

  return (
    <Link
      to={`/topup/${product.id}`}
      className="product-card"
      style={{ display: 'flex', flexDirection: 'column', textDecoration: 'none' }}
    >
      {/* 4:3 Product Thumbnail — zero corner badge overlays */}
      <div
        style={{
          position: 'relative',
          aspectRatio: '4/3',
          overflow: 'hidden',
          background: 'var(--bg-2)',
          flexShrink: 0,
          borderBottom: '1px solid var(--line)',
        }}
      >
        {showImage ? (
          <img
            src={product.image_url}
            alt={product.name}
            onError={() => setImgError(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: inMaintenance ? 0.72 : 1 }}
            referrerPolicy="no-referrer"
            loading="lazy"
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.35rem',
              background:
                'radial-gradient(circle at 30% 25%, var(--accent-s) 0%, transparent 60%), var(--bg-2)',
            }}
          >
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '1.35rem',
                fontWeight: 600,
                letterSpacing: '-0.02em',
                color: 'var(--text-dim)',
              }}
            >
              {initials}
            </span>
            {product.category && (
              <span style={{ fontSize: '0.7rem', color: 'var(--text-mute)' }}>
                {product.category}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Product Info */}
      <div
        style={{
          padding: '12px 14px',
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        {/* Quiet unboxed category & availability line */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.75rem',
            color: inMaintenance ? '#f59e0b' : 'var(--text-mute)',
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              flexShrink: 0,
              background: statusDotColor,
            }}
          />
          <span className="truncate">
            {product.category ? `${product.category} · ` : ''}
            {statusLabel}
          </span>
        </div>

        {/* Product Title */}
        <div
          style={{
            fontWeight: 600,
            fontSize: '0.9rem',
            color: 'var(--text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            lineHeight: 1.35,
          }}
        >
          {product.name}
        </div>

        {/* Price Row */}
        <div
          style={{
            marginTop: 'auto',
            paddingTop: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.95rem',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: !inMaintenance && hasStock ? 'var(--text)' : 'var(--text-faint)',
            }}
          >
            {minPrice !== null ? `৳${minPrice.toLocaleString()}` : '--'}
          </span>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              fontSize: '0.75rem',
              fontWeight: 500,
              color: inMaintenance ? '#f59e0b' : hasStock ? 'var(--accent)' : 'var(--text-faint)',
            }}
          >
            {inMaintenance
              ? isBn
                ? 'বন্ধ'
                : 'Paused'
              : isBn
                ? 'কিনুন'
                : 'Buy'}
            <ArrowUpRight size={13} />
          </span>
        </div>
      </div>
    </Link>
  );
}
