import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useInboxy } from '../context/InboxyContext.tsx';
import { PWAInstallButton } from '../lib/pwa.tsx';
import {
  CURRENT_APP_VERSION,
  VersionManifest,
  fetchVersionManifest,
  safeApkUrl,
} from '../lib/version.ts';

export function DownloadScreen({ onOpenApp }: { onOpenApp?: () => void }) {
  const { theme, toggleTheme } = useInboxy();
  const [manifest, setManifest] = useState<VersionManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchVersionManifest(controller.signal)
      .then((data) => setManifest(data))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to load release info');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const apkHref = safeApkUrl(manifest?.apkUrl);
  const versionLabel = manifest?.version || CURRENT_APP_VERSION;

  return (
    <div className="min-h-full pb-10 inb-top-gradient flex flex-col justify-between">
      <div>
        <header className="sticky top-0 z-20 px-4 h-14 flex items-center justify-between bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)]">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="INBOXY logo"
              className="w-8 h-8 rounded-xl bg-[#8b7bff] p-1"
            />
            <span className="text-base font-extrabold tracking-tight text-[var(--inb-text)]">
              {manifest?.appName || 'INBOXY'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/"
              onClick={(e) => {
                if (onOpenApp) {
                  e.preventDefault();
                  onOpenApp();
                }
              }}
              className="min-h-9 px-3 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center gap-1"
            >
              <span>Open App</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="min-w-9 min-h-9 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center justify-center text-[var(--inb-text)]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <div className="p-4 space-y-4">
          {/* Hero Card */}
          <section className="p-5 rounded-[26px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-4">
            <div className="flex items-center gap-3.5">
              <img
                src="/pwa-192x192.png"
                alt="INBOXY app icon"
                className="w-14 h-14 rounded-[18px] border border-[var(--inb-line)] bg-[#0b0c14]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-extrabold text-[var(--inb-text)]">
                    {manifest?.appName || 'INBOXY'} for Android
                  </h1>
                  <span className="px-2 py-0.5 rounded-full bg-[#3ddc97]/15 text-[#3ddc97] text-[11px] font-bold tabular-nums">
                    v{versionLabel}
                  </span>
                </div>
                <p className="text-xs text-[var(--inb-muted)] mt-0.5">
                  {manifest?.releaseDate
                    ? `Released ${manifest.releaseDate} · Version code ${manifest.versionCode}`
                    : 'All your socials. One unified inbox.'}
                </p>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-[16px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/45 text-xs text-[#ff7ab6] flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Primary CTA: Big Download APK Button */}
            <div className="space-y-2.5">
              {apkHref ? (
                <a
                  href={apkHref}
                  download="inboxy.apk"
                  className="w-full min-h-13 px-5 rounded-[18px] bg-[#8b7bff] hover:bg-[#7b69ff] text-white text-sm font-extrabold flex items-center justify-center gap-2.5 inb-primary-glow transition-transform active:scale-[0.99]"
                >
                  <Download className="w-5 h-5" />
                  <span>Download APK (v{versionLabel})</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="w-full min-h-13 px-5 rounded-[18px] bg-[var(--inb-surface2)] text-[var(--inb-muted)] text-sm font-bold flex items-center justify-center gap-2 opacity-60 cursor-not-allowed"
                >
                  <Download className="w-5 h-5" />
                  <span>{loading ? 'Loading APK link...' : 'APK link unavailable'}</span>
                </button>
              )}

              {/* Secondary CTA: Install as PWA */}
              <PWAInstallButton />
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[var(--inb-muted)]">
              <ShieldCheck className="w-4 h-4 text-[#3ddc97] shrink-0" />
              <span>Signed release TWA build · Opens fullscreen without browser bar</span>
            </div>
          </section>

          {/* Simple Hindi / English Install Steps */}
          <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#8b7bff]" />
              <h2 className="text-sm font-bold text-[var(--inb-text)]">
                Android Install Steps (Hindi / English)
              </h2>
            </div>

            <ol className="space-y-2.5 text-xs text-[var(--inb-muted)] leading-relaxed">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#8b7bff]/15 text-[#8b7bff] font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  <strong className="text-[var(--inb-text)]">Download APK:</strong> Upar{' '}
                  <span className="font-semibold text-[var(--inb-text)]">Download APK</span> button dabakar{' '}
                  <code className="font-mono text-[11px]">inboxy.apk</code> download karein.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#8b7bff]/15 text-[#8b7bff] font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  <strong className="text-[var(--inb-text)]">Allow &ldquo;Install unknown apps&rdquo;:</strong> Agar Android maange to Settings mein{' '}
                  <span className="font-semibold text-[var(--inb-text)]">Allow from this source / Install unknown apps</span> on karein.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#8b7bff]/15 text-[#8b7bff] font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  <strong className="text-[var(--inb-text)]">Open &amp; Install:</strong> Downloaded file kholein aur{' '}
                  <span className="font-semibold text-[var(--inb-text)]">Install</span> par tap karein.
                </span>
              </li>
            </ol>
          </section>

          {/* What's New Changelog */}
          <section className="p-4 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#8b7bff]" />
                <h2 className="text-sm font-bold text-[var(--inb-text)]">What&apos;s new</h2>
              </div>
              <span className="text-[11px] font-semibold text-[var(--inb-muted)] tabular-nums">
                v{versionLabel}
              </span>
            </div>

            {loading ? (
              <div className="h-16 rounded-2xl bg-[var(--inb-surface2)] animate-pulse" />
            ) : manifest?.changelog && manifest.changelog.length > 0 ? (
              <ul className="space-y-2">
                {manifest.changelog.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 text-xs text-[var(--inb-text)] leading-relaxed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#3ddc97] shrink-0 mt-1" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[var(--inb-muted)]">Initial Android release.</p>
            )}
          </section>

          {/* Update In-Place Note */}
          <section className="p-4 rounded-[24px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] flex items-start gap-2.5">
            <RefreshCw className="w-4 h-4 text-[#3ddc97] shrink-0 mt-0.5" />
            <div className="text-xs text-[var(--inb-muted)] leading-relaxed">
              <span className="font-bold text-[var(--inb-text)]">How updates work:</span> Naya update aane par isi{' '}
              <span className="font-mono text-[var(--inb-text)]">/download</span> page se naya APK download karke purane app ke upar install kar dein —{' '}
              <span className="font-semibold text-[var(--inb-text)]">aapka data aur login safe rahega.</span>
            </div>
          </section>
        </div>
      </div>

      <footer className="px-4 pt-2 text-center text-[11px] text-[var(--inb-muted)]">
        INBOXY · Bluesky, Mastodon &amp; Telegram unified inbox
      </footer>
    </div>
  );
}
