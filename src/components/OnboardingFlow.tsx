import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useInboxy } from '../context/InboxyContext.tsx';
import { RealPlatformId } from '../types/inboxy.ts';
import { PlatformBadge } from './PlatformLogo.tsx';

export function OnboardingFlow() {
  const {
    screenMode,
    setScreenMode,
    accounts,
    platforms,
    connectPrefillPlatform,
    loginWithEmail,
    registerWithEmail,
    connectRealAccount,
  } = useInboxy();

  // Auth form state
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Real connector sheet state
  const [activeConnector, setActiveConnector] = useState<RealPlatformId | null>(
    connectPrefillPlatform
  );
  const [identifier, setIdentifier] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [instance, setInstance] = useState('mastodon.social');
  const [mastodonToken, setMastodonToken] = useState('');
  const [botToken, setBotToken] = useState('');
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  useEffect(() => {
    setActiveConnector(connectPrefillPlatform);
    setConnectError(null);
  }, [connectPrefillPlatform]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      if (isRegister) {
        await registerWithEmail(email.trim(), password);
      } else {
        await loginWithEmail(email.trim(), password);
      }
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const resetConnectorSecrets = () => {
    setAppPassword('');
    setMastodonToken('');
    setBotToken('');
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConnector) return;
    setConnectError(null);
    setConnectBusy(true);
    try {
      if (activeConnector === 'bluesky') {
        await connectRealAccount('bluesky', {
          identifier: identifier.trim(),
          appPassword: appPassword.trim(),
        });
      } else if (activeConnector === 'mastodon') {
        await connectRealAccount('mastodon', {
          instance: instance.trim(),
          token: mastodonToken.trim(),
        });
      } else if (activeConnector === 'telegram') {
        await connectRealAccount('telegram', {
          botToken: botToken.trim(),
        });
      }
      resetConnectorSecrets();
      setActiveConnector(null);
    } catch (err) {
      resetConnectorSecrets();
      setConnectError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setConnectBusy(false);
    }
  };

  if (screenMode === 'login') {
    return (
      <div className="min-h-full flex flex-col justify-between p-5 inb-top-gradient">
        <div className="pt-6 space-y-5">
          <div className="inline-flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#8b7bff] flex items-center justify-center text-white font-extrabold text-lg inb-primary-glow">
              I
            </div>
            <span className="text-xl font-extrabold tracking-tight text-[var(--inb-text)]">
              INBOXY
            </span>
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl font-extrabold tracking-tight text-[var(--inb-text)] leading-tight">
              All your socials. One inbox.
            </h1>
            <p className="text-sm text-[var(--inb-muted)] leading-relaxed">
              Everything connected. Nothing missed. Sign in or create an INBOXY account to link Bluesky, Mastodon, and Telegram.
            </p>
          </div>

          {/* Email + Password Auth Form */}
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authError && (
              <div
                role="alert"
                className="p-3 rounded-[16px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 text-xs font-semibold text-[#ff7ab6] flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5 bg-[var(--inb-surface)] border border-[var(--inb-line)] rounded-[16px] px-3.5 min-h-12">
              <Mail className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                aria-label="Email address"
                className="w-full bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2.5 bg-[var(--inb-surface)] border border-[var(--inb-line)] rounded-[16px] px-3.5 min-h-12">
              <Lock className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 8 chars)"
                aria-label="Password"
                className="w-full min-w-0 bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="min-w-9 min-h-9 -mr-1 flex items-center justify-center rounded-full text-[var(--inb-muted)] hover:text-[var(--inb-text)]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full min-h-12 px-5 rounded-[16px] bg-[#8b7bff] hover:bg-[#7b69ff] text-white font-semibold text-sm inb-primary-glow transition-transform active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {authSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isRegister ? 'Create account' : 'Sign in'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsRegister((v) => !v);
                setAuthError(null);
              }}
              className="w-full min-h-11 text-xs font-semibold text-[#8b7bff] hover:underline"
            >
              {isRegister
                ? 'Already have an account? Sign in'
                : 'New to INBOXY? Create account'}
            </button>
          </form>

          {/* Honest Coming Soon placeholders for Google & Phone OTP */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-[var(--inb-line)]" />
              <span className="text-[11px] text-[var(--inb-muted)]">other sign-in options</span>
              <div className="h-px flex-1 bg-[var(--inb-line)]" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="min-h-11 px-3 rounded-[16px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-muted)] opacity-55 cursor-not-allowed flex flex-col items-center justify-center"
              >
                <span>Google</span>
                <span className="text-[10px]">Coming soon</span>
              </button>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="min-h-11 px-3 rounded-[16px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-muted)] opacity-55 cursor-not-allowed flex flex-col items-center justify-center"
              >
                <span>Phone OTP</span>
                <span className="text-[10px]">Coming soon</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="pt-6 pb-2 flex items-center justify-between text-[11px] text-[var(--inb-muted)]">
          <span>AES-256 encrypted tokens · No passwords sold</span>
          <span className="px-2 py-0.5 rounded-full bg-[var(--inb-surface2)] border border-[var(--inb-line)] font-bold text-[10px] text-[#3ddc97]">
            LIVE API
          </span>
        </footer>
      </div>
    );
  }

  // CONNECT SCREEN (after login when 0 accounts OR from Me > Add account / Fix)
  return (
    <div className="min-h-full flex flex-col justify-between p-5 inb-top-gradient">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          {accounts.length > 0 ? (
            <button
              type="button"
              onClick={() => setScreenMode('app')}
              className="min-w-11 min-h-11 -ml-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--inb-text)]"
            >
              <ArrowLeft className="w-5 h-5" />
              <span>Inbox</span>
            </button>
          ) : (
            <span className="text-xs font-bold text-[#3ddc97]">Step 2 · Connect apps</span>
          )}

          <button
            type="button"
            onClick={() => setScreenMode('app')}
            className="min-h-10 px-3 rounded-full bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-muted)]"
          >
            {accounts.length > 0 ? 'Done' : 'Skip for now'}
          </button>
        </div>

        <div>
          <h2 className="text-2xl font-extrabold text-[var(--inb-text)]">
            Connect your accounts
          </h2>
          <p className="mt-1 text-xs text-[var(--inb-muted)] leading-relaxed">
            Bluesky, Mastodon, and Telegram are live today. Other platforms require official business/app approvals.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {platforms.map((p) => {
            const linked = accounts.some((a) => a.platform === p.id);
            if (!p.liveSupported) {
              return (
                <div
                  key={p.id}
                  aria-disabled="true"
                  className="p-3 rounded-[20px] border border-[var(--inb-line)] bg-[var(--inb-surface)]/55 opacity-55 flex flex-col justify-between gap-1.5 min-h-[76px]"
                >
                  <div className="flex items-center gap-2">
                    <PlatformBadge platformId={p.id} size="sm" />
                    <span className="text-xs font-bold text-[var(--inb-text)] truncate">
                      {p.name}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-[var(--inb-muted)]">
                    Needs platform approval
                  </div>
                </div>
              );
            }

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setConnectError(null);
                  resetConnectorSecrets();
                  setActiveConnector(p.id as RealPlatformId);
                }}
                className={`p-3 rounded-[20px] border text-left transition-all flex flex-col justify-between gap-1.5 min-h-[76px] ${
                  linked
                    ? 'bg-[var(--inb-surface)] border-[#3ddc97]/60'
                    : 'bg-[var(--inb-surface)] border-[#8b7bff] ring-1 ring-[#8b7bff]/30 hover:opacity-95'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2 min-w-0">
                    <PlatformBadge platformId={p.id} size="sm" />
                    <span className="text-xs font-bold text-[var(--inb-text)] truncate">
                      {p.name}
                    </span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                      linked
                        ? 'bg-[#3ddc97]/15 text-[#3ddc97]'
                        : 'bg-[#8b7bff]/15 text-[#8b7bff]'
                    }`}
                  >
                    {linked ? 'Linked' : 'Live'}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--inb-muted)] truncate">
                  {p.honestSubtitle}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Dedicated Connect Form Sheet */}
      {activeConnector && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            if (!connectBusy) {
              resetConnectorSecrets();
              setActiveConnector(null);
            }
          }}
        >
          <form
            onSubmit={handleConnectSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] bg-[var(--inb-surface)] border border-[var(--inb-line)] rounded-t-[28px] sm:rounded-[28px] p-5 space-y-4"
          >
            <div className="w-10 h-1 rounded-full bg-[var(--inb-line)] mx-auto sm:hidden" />

            <div className="flex items-center gap-3">
              <PlatformBadge platformId={activeConnector} size="md" />
              <div>
                <h3 className="text-base font-bold text-[var(--inb-text)] capitalize">
                  Connect {activeConnector}
                </h3>
                <p className="text-[11px] text-[var(--inb-muted)]">
                  Credentials are sent once over HTTPS and encrypted at rest.
                </p>
              </div>
            </div>

            {connectError && (
              <div
                role="alert"
                className="p-3 rounded-[14px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 text-xs font-semibold text-[#ff7ab6] flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{connectError}</span>
              </div>
            )}

            {activeConnector === 'bluesky' && (
              <div className="space-y-3">
                <div className="p-3 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-[11px] text-[var(--inb-muted)] leading-relaxed space-y-1.5">
                  <p>
                    Create a Bluesky App Password (never your main password). Tick{' '}
                    <span className="font-semibold text-[var(--inb-text)]">
                      Allow access to your direct messages
                    </span>{' '}
                    to read and reply to DMs.
                  </p>
                  <a
                    href="https://bsky.app/settings/app-passwords"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#8b7bff] font-bold hover:underline"
                  >
                    <span>How to create an app password</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Handle (e.g. name.bsky.social)"
                  aria-label="Bluesky handle"
                  className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-sm text-[var(--inb-text)] focus:outline-none focus:ring-2 focus:ring-[#8b7bff]"
                />
                <div className="flex items-center gap-2 px-3.5 min-h-11 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)]">
                  <KeyRound className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
                  <input
                    type="password"
                    required
                    value={appPassword}
                    onChange={(e) => setAppPassword(e.target.value)}
                    placeholder="App password (xxxx-xxxx-xxxx-xxxx)"
                    aria-label="Bluesky app password"
                    className="w-full bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeConnector === 'mastodon' && (
              <div className="space-y-3">
                <div className="p-3 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-[11px] text-[var(--inb-muted)] leading-relaxed">
                  On your Mastodon instance go to{' '}
                  <span className="font-semibold text-[var(--inb-text)]">
                    Preferences → Development → New application
                  </span>{' '}
                  with <span className="font-mono">read</span> scope, then paste your access token.
                </div>

                <input
                  type="text"
                  required
                  value={instance}
                  onChange={(e) => setInstance(e.target.value)}
                  placeholder="Instance domain (e.g. mastodon.social)"
                  aria-label="Mastodon instance"
                  className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-sm text-[var(--inb-text)] focus:outline-none focus:ring-2 focus:ring-[#8b7bff]"
                />
                <div className="flex items-center gap-2 px-3.5 min-h-11 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)]">
                  <KeyRound className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
                  <input
                    type="password"
                    required
                    value={mastodonToken}
                    onChange={(e) => setMastodonToken(e.target.value)}
                    placeholder="Access token"
                    aria-label="Mastodon access token"
                    className="w-full bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeConnector === 'telegram' && (
              <div className="space-y-3">
                <div className="p-3 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-[11px] text-[var(--inb-muted)] leading-relaxed">
                  Create a bot via <span className="font-semibold text-[var(--inb-text)]">@BotFather</span>{' '}
                  and paste the bot token. Requires an <span className="font-mono">https://</span> PUBLIC_URL for Telegram webhooks.
                </div>

                <div className="flex items-center gap-2 px-3.5 min-h-11 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)]">
                  <ShieldCheck className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
                  <input
                    type="password"
                    required
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder="Bot token (123456:ABC-DEF...)"
                    aria-label="Telegram bot token"
                    className="w-full bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={connectBusy}
                onClick={() => {
                  resetConnectorSecrets();
                  setActiveConnector(null);
                }}
                className="min-h-11 rounded-[16px] border border-[var(--inb-line)] text-sm font-semibold text-[var(--inb-text)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={connectBusy}
                className="min-h-11 rounded-[16px] bg-[#8b7bff] text-white text-sm font-semibold inb-primary-glow disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {connectBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{connectBusy ? 'Connecting...' : 'Connect'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
