import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Download,
  Loader2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { formatMsToLocalRelative, useInboxy } from '../context/InboxyContext.tsx';
import { PLATFORM_BY_ID } from '../lib/api.ts';
import { PWAInstallButton } from '../lib/pwa.tsx';
import { RealAccount } from '../types/inboxy.ts';
import { PlatformBadge } from './PlatformLogo.tsx';

export function BusinessDashboardScreen() {
  const { summary, summaryLoading, summaryError, refreshSummary, setSubView } = useInboxy();

  useEffect(() => {
    void refreshSummary();
  }, [refreshSummary]);

  const platformStats = summary?.accounts || [];
  const maxBar = Math.max(1, ...platformStats.map((s) => s.total));

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 h-14 flex items-center justify-between gap-2 bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('none')}
            aria-label="Back to Me"
            className="min-w-11 min-h-11 -ml-2 flex items-center justify-center rounded-full text-[var(--inb-text)]"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-lg font-extrabold text-[var(--inb-text)]">Account Summary</h1>
        </div>
        <button
          type="button"
          onClick={() => void refreshSummary()}
          disabled={summaryLoading}
          aria-label="Refresh summary"
          className="min-w-9 min-h-9 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center justify-center text-[var(--inb-text)]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${summaryLoading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="p-4 space-y-4">
        {summaryError && (
          <div
            role="alert"
            className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{summaryError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshSummary()}
              className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {[
            { label: 'Connected accounts', val: summary?.totalAccounts ?? 0 },
            { label: 'Unread messages', val: summary?.unreadMessages ?? 0 },
            { label: 'Unread activity', val: summary?.unreadNotifications ?? 0 },
            { label: 'Pending replies', val: summary?.pendingReplies ?? 0 },
            { label: 'Synced today', val: summary?.itemsSyncedToday ?? 0 },
            { label: 'Total posts', val: summary?.totalPosts ?? 0 },
          ].map((stat) => (
            <div
              key={stat.label}
              className="p-3.5 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)]"
            >
              <div className="text-[11px] font-medium text-[var(--inb-muted)]">{stat.label}</div>
              <div className="mt-1 text-2xl font-extrabold text-[var(--inb-text)] tabular-nums">
                {summaryLoading && !summary ? '—' : stat.val}
              </div>
            </div>
          ))}
        </div>

        <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-3">
          <h2 className="text-sm font-bold text-[var(--inb-text)]">Synced items per account</h2>
          {summaryLoading && !summary ? (
            <div className="h-20 rounded-2xl bg-[var(--inb-surface2)] animate-pulse" />
          ) : platformStats.length === 0 ? (
            <p className="text-xs text-[var(--inb-muted)]">No accounts linked yet.</p>
          ) : (
            <div className="space-y-3">
              {platformStats.map((s) => (
                <div key={s.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <PlatformBadge platformId={s.platform} size="xs" />
                      <span className="font-semibold text-[var(--inb-text)] truncate">
                        {s.handle}
                      </span>
                    </div>
                    <span className="tabular-nums text-[var(--inb-muted)] font-semibold shrink-0">
                      {s.total}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--inb-surface2)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#8b7bff]"
                      style={{ width: `${Math.round((s.total / maxBar) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--inb-muted)] tabular-nums">
                    <span>
                      {s.posts} posts · {s.messages} msgs · {s.notifications} activity
                    </span>
                    <span>Synced {formatMsToLocalRelative(s.last_sync)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function PlansScreen() {
  const { plans, updatePlanPrice, setSubView, showToast } = useInboxy();
  const [selectedPlan, setSelectedPlan] = useState('free');

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 h-14 flex items-center gap-2 bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)]">
        <button
          type="button"
          onClick={() => setSubView('none')}
          aria-label="Back to Me"
          className="min-w-11 min-h-11 -ml-2 flex items-center justify-center rounded-full text-[var(--inb-text)]"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-extrabold text-[var(--inb-text)]">Plans (Draft Pricing)</h1>
      </header>

      <div className="p-4 space-y-3">
        <p className="text-xs text-[var(--inb-muted)]">
          Placeholder pricing tiers — tap any label to adjust unit economics before billing launch.
        </p>

        {plans.map((p) => {
          const active = selectedPlan === p.id;
          return (
            <div
              key={p.id}
              onClick={() => setSelectedPlan(p.id)}
              className={`p-4 rounded-[24px] bg-[var(--inb-surface)] border space-y-2.5 transition-colors cursor-pointer ${
                active ? 'border-[#8b7bff] ring-1 ring-[#8b7bff]/40' : 'border-[var(--inb-line)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-extrabold text-[var(--inb-text)]">{p.name}</span>
                <input
                  value={p.editablePriceLabel}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updatePlanPrice(p.id, e.target.value)}
                  aria-label={`${p.name} price placeholder`}
                  className="w-36 px-2.5 py-1 text-right text-xs font-bold rounded-xl bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-[#8b7bff]"
                />
              </div>
              <div className="text-xs text-[var(--inb-muted)]">
                {p.accountLimit} · {p.historyWindow} · {p.notes}
              </div>
              {active && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    showToast(`Selected ${p.name} placeholder`, 'success');
                  }}
                  className="w-full min-h-10 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold inb-primary-glow"
                >
                  Select {p.name}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MeSettingsScreen() {
  const {
    theme,
    toggleTheme,
    userEmail,
    accounts,
    accountsLoading,
    accountsError,
    summary,
    refreshSummary,
    platforms,
    openConnectScreen,
    disconnectAccount,
    syncAllAccounts,
    exportUserData,
    deleteUserAccount,
    logout,
    setSubView,
    showToast,
  } = useInboxy();

  useEffect(() => {
    void refreshSummary();
  }, [refreshSummary]);

  const [disconnectTarget, setDisconnectTarget] = useState<RealAccount | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [legalSheet, setLegalSheet] = useState<'privacy' | 'terms' | null>(null);

  const unapprovedPlatforms = platforms.filter((p) => !p.liveSupported);

  const handleConfirmDisconnect = async () => {
    if (!disconnectTarget) return;
    setDisconnectBusy(true);
    try {
      await disconnectAccount(disconnectTarget.id);
      setDisconnectTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Disconnect failed', 'error');
    } finally {
      setDisconnectBusy(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteTyped.trim().toUpperCase() !== 'DELETE') return;
    setDeleteBusy(true);
    try {
      await deleteUserAccount();
      setDeleteModalOpen(false);
      setDeleteTyped('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete account', 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 h-14 flex items-center justify-between bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)]">
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold text-[var(--inb-text)] truncate">Me &amp; Settings</h1>
          {userEmail && (
            <p className="text-[11px] text-[var(--inb-muted)] truncate">{userEmail}</p>
          )}
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle light or dark theme"
          className="min-w-11 min-h-11 flex items-center justify-center rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-text)] shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <div className="p-4 space-y-4">
        {/* Quick Entry Cards */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setSubView('business')}
            className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-left space-y-1.5"
          >
            <BarChart3 className="w-5 h-5 text-[#8b7bff]" />
            <div className="text-sm font-bold text-[var(--inb-text)]">Summary</div>
            <div className="text-[11px] text-[var(--inb-muted)] tabular-nums">
              {summary
                ? `${summary.unreadMessages} unread · ${summary.pendingReplies} pending · ${summary.itemsSyncedToday} today`
                : 'Live counts & usage'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubView('plans')}
            className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-left space-y-1.5"
          >
            <CreditCard className="w-5 h-5 text-[#ff7ab6]" />
            <div className="text-sm font-bold text-[var(--inb-text)]">Plans</div>
            <div className="text-[11px] text-[var(--inb-muted)]">Pricing drafts</div>
          </button>
        </div>

        {/* Connected Accounts Health */}
        <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--inb-text)]">Connected Accounts</h2>
              <span className="text-[11px] text-[var(--inb-muted)] tabular-nums">
                {summary?.totalAccounts ?? accounts.length} linked
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={syncBusy || accounts.length === 0}
                onClick={async () => {
                  setSyncBusy(true);
                  try {
                    await syncAllAccounts();
                  } finally {
                    setSyncBusy(false);
                  }
                }}
                className="min-h-9 px-3 rounded-xl bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={() => openConnectScreen(null)}
                className="min-h-9 px-3 rounded-xl bg-[#8b7bff] text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add account</span>
              </button>
            </div>
          </div>

          {accountsError && (
            <div className="p-3 rounded-[16px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 text-xs text-[#ff7ab6] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{accountsError}</span>
            </div>
          )}

          {accountsLoading && accounts.length === 0 ? (
            <div className="h-16 rounded-[18px] bg-[var(--inb-surface2)] animate-pulse" />
          ) : accounts.length === 0 ? (
            <div className="p-3.5 rounded-[18px] bg-[var(--inb-surface2)] text-xs text-[var(--inb-muted)] text-center">
              No live accounts connected. Tap <span className="font-semibold text-[var(--inb-text)]">Add account</span> to link Bluesky, Mastodon, or Telegram.
            </div>
          ) : (
            <div className="space-y-2.5">
              {accounts.map((acct) => {
                const needsFix = acct.status === 'needs_reauth' || acct.status === 'error';
                const acctSummary = summary?.accounts.find((s) => s.id === acct.id);
                const lastSync = acctSummary ? acctSummary.last_sync : acct.last_sync;
                return (
                  <div
                    key={acct.id}
                    className="p-3 rounded-[18px] bg-[var(--inb-surface2)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PlatformBadge platformId={acct.platform} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--inb-text)] truncate">
                            {acct.handle}
                          </div>
                          <div className="text-[11px] text-[var(--inb-muted)] truncate tabular-nums">
                            {PLATFORM_BY_ID[acct.platform]?.name} · Synced{' '}
                            {formatMsToLocalRelative(lastSync)} ·{' '}
                            {acct.status === 'ok' ? (
                              <span className="text-[#3ddc97] font-semibold">ok</span>
                            ) : acct.status === 'needs_reauth' ? (
                              <span className="text-[#ff7ab6] font-semibold">needs_reauth</span>
                            ) : (
                              <span className="text-[#ff7ab6] font-semibold">error</span>
                            )}
                          </div>
                          {acctSummary && (
                            <div className="text-[10px] text-[var(--inb-muted)] truncate tabular-nums">
                              {acctSummary.posts} posts · {acctSummary.messages} msgs ·{' '}
                              {acctSummary.notifications} activity
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {needsFix && (
                          <button
                            type="button"
                            onClick={() => openConnectScreen(acct.platform)}
                            className="min-h-9 px-3 rounded-xl bg-[#8b7bff] text-white text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Wrench className="w-3 h-3" />
                            <span>Fix</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDisconnectTarget(acct)}
                          className="min-h-9 px-3 rounded-xl bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[#ff7ab6]"
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>

                    {acct.platform === 'bluesky' &&
                      acct.dm_status === 'no_permission' &&
                      acct.status !== 'error' && (
                        <div className="p-2.5 rounded-xl bg-[#8b7bff]/10 border border-[#8b7bff]/40 space-y-2">
                          <p className="text-[11px] text-[var(--inb-text)] leading-snug">
                            Direct messages are off for this Bluesky account. Create a new app password with &apos;Allow access to your direct messages&apos; and reconnect.
                          </p>
                          <button
                            type="button"
                            onClick={() => openConnectScreen('bluesky')}
                            className="min-h-8 px-3 rounded-lg bg-[#8b7bff] text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            Reconnect
                          </button>
                        </div>
                      )}

                    {acct.last_error && (
                      <div className="px-2.5 py-1.5 rounded-xl bg-[#ff7ab6]/10 border border-[#ff7ab6]/30 text-[11px] text-[#ff7ab6] flex items-center justify-between gap-2 break-words">
                        <span>{acct.last_error}</span>
                        {acct.status === 'error' && (
                          <button
                            type="button"
                            disabled={syncBusy}
                            onClick={async () => {
                              setSyncBusy(true);
                              try {
                                await syncAllAccounts();
                              } finally {
                                setSyncBusy(false);
                              }
                            }}
                            className="min-h-7 px-2.5 rounded-lg bg-[#ff7ab6] text-[#0b0c14] text-[10px] font-bold shrink-0"
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Honest Platform Limits for Unapproved Networks */}
        <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--inb-text)]">Platforms awaiting approval</h2>
            <span className="text-[10px] font-semibold text-[var(--inb-muted)]">Not connected</span>
          </div>
          <div className="space-y-2">
            {unapprovedPlatforms.map((p) => (
              <div
                key={p.id}
                className="p-2.5 rounded-[16px] bg-[var(--inb-surface2)] opacity-75 flex items-start gap-2.5"
              >
                <PlatformBadge platformId={p.id} size="xs" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--inb-text)]">{p.name}</span>
                    <span className="text-[10px] text-[var(--inb-muted)]">
                      Needs platform approval
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--inb-muted)] leading-snug mt-0.5">
                    {p.honestLimitNotice}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* PWA Install + Export + Auth + Delete Account */}
        <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-2.5">
          <PWAInstallButton />

          <button
            type="button"
            disabled={exportBusy}
            onClick={async () => {
              setExportBusy(true);
              try {
                await exportUserData();
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Export failed', 'error');
              } finally {
                setExportBusy(false);
              }
            }}
            className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[var(--inb-text)] flex items-center justify-between"
          >
            <span className="flex items-center gap-2.5">
              {exportBusy ? (
                <Loader2 className="w-4 h-4 text-[#8b7bff] animate-spin" />
              ) : (
                <Download className="w-4 h-4 text-[#8b7bff]" />
              )}
              <span>Export all my data (JSON)</span>
            </span>
          </button>

          <button
            type="button"
            onClick={logout}
            className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[var(--inb-text)] flex items-center gap-2.5"
          >
            <LogOut className="w-4 h-4 text-[var(--inb-muted)]" />
            <span>Sign out</span>
          </button>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setLegalSheet('privacy')}
              className="min-h-10 rounded-[14px] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-muted)]"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => setLegalSheet('terms')}
              className="min-h-10 rounded-[14px] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-muted)]"
            >
              Terms of Use
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setDeleteTyped('');
              setDeleteModalOpen(true);
            }}
            className="w-full min-h-11 px-3.5 rounded-[16px] bg-[#ff7ab6]/10 border border-[#ff7ab6]/35 text-xs font-bold text-[#ff7ab6] flex items-center justify-center gap-2 mt-1"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete account</span>
          </button>
        </section>
      </div>

      {/* Disconnect Account In-Page Confirm Dialog (no window.confirm) */}
      {disconnectTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !disconnectBusy && setDisconnectTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Disconnect account confirmation"
            className="w-full max-w-[360px] bg-[var(--inb-surface)] border border-[var(--inb-line)] rounded-[24px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <PlatformBadge platformId={disconnectTarget.platform} size="sm" />
              <div className="text-sm font-bold text-[var(--inb-text)] truncate">
                Disconnect {disconnectTarget.handle}?
              </div>
            </div>
            <p className="text-xs text-[var(--inb-muted)] leading-relaxed">
              This removes the encrypted credentials and all synced posts, notifications, and messages for this account from your INBOXY database.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={disconnectBusy}
                onClick={() => setDisconnectTarget(null)}
                className="min-h-10 rounded-[14px] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={disconnectBusy}
                onClick={() => void handleConfirmDisconnect()}
                className="min-h-10 rounded-[14px] bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {disconnectBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Disconnect</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Privacy / Terms Sheet */}
      {legalSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end justify-center"
          onClick={() => setLegalSheet(null)}
        >
          <div
            className="w-full max-w-[430px] bg-[var(--inb-surface)] border-t border-[var(--inb-line)] rounded-t-[28px] p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--inb-text)]">
                <Shield className="w-4 h-4 text-[#3ddc97]" />
                <span>{legalSheet === 'privacy' ? 'Privacy Policy' : 'Terms of Use'}</span>
              </div>
              <button type="button" onClick={() => setLegalSheet(null)} className="p-2">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--inb-muted)] leading-relaxed">
              {legalSheet === 'privacy'
                ? 'INBOXY encrypts platform tokens with AES-256-GCM at rest in SQLite. Your credentials are never stored in browser storage, never shared with third parties, and AI features only generate reply drafts when you tap AI Draft.'
                : 'You connect only accounts and bots you own or administer via official APIs (Bluesky App Passwords, Mastodon OAuth tokens, Telegram Bot API). Sending messages always requires tapping Send.'}
            </p>
            <button
              type="button"
              onClick={() => setLegalSheet(null)}
              className="w-full min-h-11 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Typed Delete Account Confirmation (DELETE /api/me) */}
      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !deleteBusy && setDeleteModalOpen(false)}
        >
          <form
            onSubmit={handleConfirmDeleteAccount}
            role="dialog"
            aria-modal="true"
            aria-label="Delete INBOXY account"
            className="w-full max-w-[360px] bg-[var(--inb-surface)] border border-[var(--inb-line)] rounded-[24px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--inb-text)]">
              <CheckCircle2 className="w-4 h-4 text-[#ff7ab6]" />
              <span>Delete INBOXY account?</span>
            </div>
            <p className="text-xs text-[var(--inb-muted)] leading-relaxed">
              This permanently deletes your user record, encrypted platform tokens, Telegram webhooks, and synced history. Type{' '}
              <span className="font-mono font-bold text-[var(--inb-text)]">DELETE</span> to confirm.
            </p>
            <input
              type="text"
              value={deleteTyped}
              onChange={(e) => setDeleteTyped(e.target.value)}
              placeholder="Type DELETE"
              aria-label="Type DELETE to confirm"
              className="w-full min-h-11 px-3.5 rounded-[14px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-sm font-mono text-[var(--inb-text)] focus:outline-none focus:ring-2 focus:ring-[#ff7ab6]"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteModalOpen(false)}
                className="min-h-10 rounded-[14px] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deleteBusy || deleteTyped.trim().toUpperCase() !== 'DELETE'}
                className="min-h-10 rounded-[14px] bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
              >
                {deleteBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete forever</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
