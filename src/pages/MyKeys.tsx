/**
 * @license SPDX-License-Identifier: Apache-2.0
 * LUMEN MyKeys — glass key vault display
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Key, ShieldCheck, Copy, Check, ExternalLink, Loader2, RefreshCw, Layers } from 'lucide-react';
import { formatDurationShort } from '../utils/duration';

export default function MyKeys() {
  const { user } = useAuth();
  const { showError, showSuccess } = useToast();

  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchPurchasedCodes = async () => {
    if (!user) return;
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('orders')
        .select(`
          id,
          created_at,
          amount_paid,
          stat,
          packages:package_id (
            *,
            products:product_id (
              name
            )
          ),
          custom_bundles:bundle_id (
            name
          ),
          order_items (
            stock_items:stock_item_id (
              id,
              item_type,
              key_value,
              username,
              password
            )
          )
        `)
        .eq('user_id', user.id)
        .in('stat', ['delivered', 'completed'])
        .order('created_at', { ascending: false });

      if (error) throw error;
      setItems(data || []);
    } catch (err: any) {
      console.error('Error loading purchased items:', err);
      showError('Failed to load purchased keys and codes');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchPurchasedCodes(); }, [user]);

  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    try {
      const d = new Date(dateString);
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    } catch { return dateString; }
  };

  const getDeliverableContent = (stockItem: any) => {
    if (!stockItem) return 'No license data available';
    if (stockItem.item_type === 'key') return stockItem.key_value || 'Key not found';
    if (stockItem.item_type === 'credential') return `USER: ${stockItem.username || ''} PASS: ${stockItem.password || ''}`;
    if (stockItem.item_type === 'custom') return stockItem.key_value || 'No info available';
    return stockItem.key_value || '';
  };

  const handleCopy = (itemId: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedId(itemId);
    showSuccess('Code copied to clipboard');
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (loading) {
    return (
      <div className="page-enter" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <Loader2 size={32} color="var(--accent)" style={{ animation: 'spin 1s linear infinite', marginBottom: 12 }} />
          <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--text-mute)' }}>
            Loading keys…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter" style={{ minHeight: '100vh', paddingBottom: '6rem' }}>
      <div style={{ maxWidth: 768, margin: '0 auto', padding: '5.5rem 1.25rem 2rem' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '1rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--line)' }}>
          <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--text)' }}>
            My keys
          </h1>
          <button
            onClick={fetchPurchasedCodes}
            style={{
              width: 34, height: 34,
              background: 'var(--bg-1)',
              border: '1px solid var(--line-2)',
              borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', color: 'var(--text-mute)',
            }}
            title="Refresh"
          >
            <RefreshCw size={15} />
          </button>
        </div>

        {items.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {items.map((order) => {
              let packLabel = '';
              let productName = '';
              let pkgDays: number | null = null;

              if (order.packages) {
                const pkg = order.packages;
                productName = pkg.products?.name || 'Product';
                pkgDays = pkg.days;
                packLabel = `${productName} · ${formatDurationShort(pkg)}`;
              } else if (order.custom_bundles) {
                productName = order.custom_bundles.name || 'Bundle';
                packLabel = `${productName} · Bundle`;
              } else {
                productName = 'License';
                packLabel = 'License';
              }

              const orderItemsList = order.order_items || [];

              return (
                <div key={order.id} style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 12,
                  boxShadow: 'var(--shadow-card)',
                  padding: '1.25rem',
                }}>
                  {/* Order meta header */}
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
                    paddingBottom: '1rem', marginBottom: '1rem',
                    borderBottom: '1px solid var(--line)',
                    flexWrap: 'wrap', gap: '0.75rem',
                  }}>
                    <div>
                      <h3 style={{ margin: 0, fontWeight: 600, fontSize: '0.95rem', color: 'var(--text)' }}>
                        {packLabel}
                      </h3>
                      <div style={{
                        marginTop: '0.25rem',
                        fontSize: '0.72rem',
                        fontFamily: 'var(--font-mono)',
                        fontVariantNumeric: 'tabular-nums',
                        color: 'var(--text-faint)',
                      }}>
                        {formatDate(order.created_at)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <span className="badge badge-green" style={{ display: 'inline-flex', marginBottom: 4 }}>
                        <ShieldCheck size={10} /> Delivered
                      </span>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums', color: 'var(--text-mute)', marginTop: 2 }}>
                        ৳{Number(order.amount_paid).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Keys */}
                  {orderItemsList.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {orderItemsList.map((itemObj: any, index: number) => {
                        const stockItem = itemObj.stock_items;
                        if (!stockItem) return null;
                        const deliveryVal = getDeliverableContent(stockItem);
                        const keyId = `${order.id}-${stockItem.id}`;
                        const isCopied = copiedId === keyId;
                        const displayIdx = orderItemsList.length > 1 ? ` (Item ${index + 1})` : '';

                        return (
                          <div key={stockItem.id}>
                            <div style={{ fontSize: '0.72rem', fontWeight: 500, color: 'var(--text-mute)', marginBottom: '0.4rem', fontFamily: 'var(--font-mono)' }}>
                              Activation code{displayIdx} · {stockItem.item_type}
                            </div>
                            <div style={{
                              display: 'flex', alignItems: 'center', gap: '0.75rem',
                              background: 'var(--code-bg)',
                              border: '1px solid var(--code-border)',
                              borderRadius: 14, padding: '0.875rem 1rem',
                            }}>
                              <code style={{
                                flex: 1, fontFamily: 'var(--font-mono)', fontSize: '0.8125rem',
                                fontWeight: 600, color: 'var(--accent)', wordBreak: 'break-all',
                                userSelect: 'all',
                              }}>
                                {deliveryVal}
                              </code>
                              <button
                                onClick={() => handleCopy(keyId, deliveryVal)}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 5,
                                  padding: '0.45rem 0.85rem',
                                  background: isCopied ? 'var(--accent-s)' : 'var(--glass)',
                                  border: `1px solid ${isCopied ? 'var(--accent-g)' : 'var(--line-2)'}`,
                                  borderRadius: 8, cursor: 'pointer',
                                  color: isCopied ? 'var(--accent)' : 'var(--text-mute)',
                                  fontSize: '0.72rem', fontWeight: 600,
                                  transition: 'background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms cubic-bezier(0.22, 1, 0.36, 1)', flexShrink: 0,
                                }}
                              >
                                {isCopied ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{
                      padding: '1rem', textAlign: 'center',
                      background: 'var(--code-bg)', border: '1px solid var(--code-border)', borderRadius: 12,
                      fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--text-mute)',
                    }}>
                      No delivery content available.
                    </div>
                  )}

                  {/* Feedback row */}
                  <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'flex-end' }}>
                    <a href="https://m.me/" target="_blank" rel="noopener noreferrer" style={{
                      fontSize: '0.72rem', fontWeight: 500, color: 'var(--text-mute)',
                      textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4,
                    }}>
                      Write review
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <Key size={32} color="var(--text-faint)" />
            <div>
              <h3 style={{ margin: 0, fontWeight: 600, fontSize: '1rem', color: 'var(--text-dim)' }}>
                No keys yet
              </h3>
            </div>
            <Link to="/" className="btn-accent" style={{ textDecoration: 'none', fontSize: '0.8rem' }}>
              Store
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
