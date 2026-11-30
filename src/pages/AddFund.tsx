/**
 * LUMEN AddFund — Mobile-first topup page + Add Fund History Ledger Tab
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLang } from '../context/LangContext';
import { supabase } from '../lib/supabase';
import { Coins, ChevronRight, Loader2, ReceiptText } from 'lucide-react';
import FundHistoryLedger, {
  normalizeTopupStatus,
  type TopupWithUser,
  type TransactionWithUser,
} from '../components/FundHistoryLedger';

export default function AddFund() {
  const { user, balance, refreshBalance } = useAuth();
  const { showSuccess, showError } = useToast();
  const { lang } = useLang();
  const isBn = lang === 'bn';

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'history' ? 'history' : 'add';
  const [activeTab, setActiveTab] = useState<'add' | 'history'>(initialTab);

  const [amount, setAmount] = useState<number | ''>('');
  const [loading, setLoading] = useState(false);

  const [topupSessions, setTopupSessions] = useState<TopupWithUser[]>([]);
  const [transactions, setTransactions] = useState<TransactionWithUser[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const presets = [50, 100, 200, 300, 500, 1000];

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'history') setActiveTab('history');
    else if (t === 'add') setActiveTab('add');
  }, [searchParams]);

  const loadHistory = useCallback(async () => {
    if (!user) return;
    setHistoryLoading(true);
    try {
      const [sessRes, txnRes] = await Promise.all([
        supabase
          .from('topup_sessions')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('transactions')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
      ]);
      setTopupSessions((sessRes.data as TopupWithUser[]) || []);
      setTransactions((txnRes.data as TransactionWithUser[]) || []);
    } catch {
      // keep silent non-blocking on background preload
    } finally {
      setHistoryLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const syncPendingTopup = () => {
      if (document.visibilityState === 'hidden') return;
      let pendingTs = 0;
      try {
        pendingTs = Number(sessionStorage.getItem('pb_pending_topup_check') || '0');
      } catch {
        pendingTs = 0;
      }
      if (!pendingTs || Date.now() - pendingTs > 30 * 60 * 1000) return;
      refreshBalance().catch(() => {});
      loadHistory().catch(() => {});
    };

    window.addEventListener('focus', syncPendingTopup);
    document.addEventListener('visibilitychange', syncPendingTopup);
    return () => {
      window.removeEventListener('focus', syncPendingTopup);
      document.removeEventListener('visibilitychange', syncPendingTopup);
    };
  }, [refreshBalance, loadHistory]);

  const switchTab = (tab: 'add' | 'history') => {
    setActiveTab(tab);
    setSearchParams(tab === 'history' ? { tab: 'history' } : {}, { replace: true });
    if (tab === 'history') loadHistory();
  };

  const handleProceedPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || amount < 10) {
      showError(isBn ? 'সর্বনিম্ন রিচার্জ ৳১০' : 'Minimum recharge amount is ৳10');
      return;
    }
    setLoading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('Session expired. Please log in again.');
      const response = await fetch(
        'https://wwtsltimoaqgmbvsfbfv.supabase.co/functions/v1/create-topup-session',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ amount: Number(amount) }),
        }
      );
      if (!response.ok) {
        const e2 = await response.json().catch(() => ({}));
        throw new Error(e2.message || e2.error || `Server error (${response.status})`);
      }
      const data = await response.json();
      if (data?.checkout_url) {
        try {
          sessionStorage.setItem('pb_pending_topup_check', String(Date.now()));
        } catch {}
        const bridge = (window as any).AndroidBridge;
        showSuccess('Redirecting to payment…');
        if (bridge?.openPaymentCheckout) {
          bridge.openPaymentCheckout(data.checkout_url);
        } else {
          try {
            bridge?.preparePaymentCheckout?.(data.checkout_url);
          } catch {}
          window.location.href = data.checkout_url;
        }
      } else throw new Error('Checkout URL not received');
    } catch (err: any) {
      showError(err.message || 'Payment session failed');
    } finally {
      setLoading(false);
    }
  };

  const declinedCount = topupSessions.filter((s) => normalizeTopupStatus(s.status) === 'declined').length;

  return (
    <div className="page-enter page-wrap">
      <div
        style={{
          maxWidth: activeTab === 'history' ? 920 : 480,
          margin: '0 auto',
          padding: '1.25rem 1rem 3rem',
          transition: 'max-width 0.2s ease',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', paddingBottom: '0.85rem', marginBottom: '1rem', borderBottom: '1px solid var(--line)' }}>
          <h1
            style={{
              fontFamily: 'var(--font-sans)',
              fontSize: '1.35rem',
              fontWeight: 600,
              color: 'var(--text)',
              margin: 0,
              letterSpacing: '-0.02em',
            }}
          >
            {activeTab === 'history'
              ? isBn
                ? 'লেনদেন'
                : 'Fund History'
              : isBn
                ? 'ফান্ড যোগ করুন'
                : 'Add Funds'}
          </h1>
          {activeTab === 'add' && (
            <span style={{ color: 'var(--text-mute)', fontSize: '0.75rem' }}>
              bKash · Nagad · Rocket
            </span>
          )}
        </div>

        {/* 2-Tab Switcher: Add Fund vs Fund History */}
        <div
          className="grid grid-cols-2 p-1 rounded-xl mb-4"
          style={{
            background: 'var(--bg-1)',
            border: '1px solid var(--line-2)',
          }}
        >
          <button
            type="button"
            onClick={() => switchTab('add')}
            className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            style={{
              background: activeTab === 'add' ? 'var(--text)' : 'transparent',
              color: activeTab === 'add' ? 'var(--bg)' : 'var(--text-mute)',
              border: 'none',
            }}
          >
            <Coins size={14} />
            <span>{isBn ? 'ফান্ড যোগ করুন' : 'Add Funds'}</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('history')}
            className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            style={{
              background: activeTab === 'history' ? 'var(--text)' : 'transparent',
              color: activeTab === 'history' ? 'var(--bg)' : 'var(--text-mute)',
              border: 'none',
            }}
          >
            <ReceiptText size={14} />
            <span>{isBn ? 'লেনদেনের হিসাব' : 'Fund History'}</span>
            {topupSessions.length > 0 && (
              <span
                className="font-mono text-[11px] px-1.5 rounded tabular-nums"
                style={{
                  background: declinedCount > 0 ? 'rgba(239,68,68,0.14)' : 'var(--bg-2)',
                  color: declinedCount > 0 ? '#ef4444' : 'var(--text-mute)',
                }}
              >
                {topupSessions.length}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'add' ? (
          <>
            {/* Balance */}
            <div
              style={{
                background: 'var(--card-bg)',
                border: '1px solid var(--card-border)',
                borderRadius: 12,
                padding: '1rem 1.25rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '1rem',
              }}
            >
              <span style={{ fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-mute)' }}>
                {isBn ? 'বর্তমান ব্যালেন্স' : 'Current balance'}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '1.35rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--accent)' }}>
                ৳{(balance || 0).toLocaleString()}
              </span>
            </div>

            <form onSubmit={handleProceedPayment}>
              <div className="glass-card--static" style={{ padding: '1.125rem' }}>
                {/* Amount */}
                <div
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 500,
                    color: 'var(--text-mute)',
                    marginBottom: '0.6rem',
                  }}
                >
                  {isBn ? 'পরিমাণ' : 'Amount'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '0.5rem', marginBottom: '0.875rem' }}>
                  {presets.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setAmount(p)}
                      className={`preset-btn ${amount === p ? 'active' : ''}`}
                    >
                      ৳{p}
                    </button>
                  ))}
                </div>

                <div style={{ position: 'relative', marginBottom: '1rem' }}>
                  <span
                    style={{
                      position: 'absolute',
                      left: '0.875rem',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      fontSize: '1rem',
                      fontWeight: 600,
                      color: 'var(--accent)',
                      fontFamily: 'var(--font-mono)',
                      pointerEvents: 'none',
                    }}
                  >
                    ৳
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={10}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value === '' ? '' : Number(e.target.value))}
                    aria-label={isBn ? 'পরিমাণ' : 'Amount'}
                    className="lumen-input-plain"
                    style={{ paddingLeft: '1.75rem' }}
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || !amount || Number(amount) < 10}
                  className="btn-accent"
                  style={{
                    width: '100%',
                    opacity: loading || !amount || Number(amount) < 10 ? 0.5 : 1,
                    fontSize: '0.875rem',
                    padding: '0.875rem',
                  }}
                >
                  {loading ? (
                    <>
                      <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />{' '}
                      {isBn ? 'প্রসেসিং…' : 'Processing…'}
                    </>
                  ) : (
                    <>
                      {isBn ? 'পেমেন্ট করুন' : 'Continue'} <ChevronRight size={15} />
                    </>
                  )}
                  <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
                </button>
              </div>
            </form>
          </>
        ) : (
          <FundHistoryLedger
            isBn={isBn}
            topupSessions={topupSessions}
            transactions={transactions}
            loading={historyLoading}
            onRefresh={async () => {
              await Promise.all([refreshBalance(), loadHistory()]);
            }}
          />
        )}
      </div>
    </div>
  );
}
