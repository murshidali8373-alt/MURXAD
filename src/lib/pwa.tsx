import React, { useEffect, useState } from 'react';
import { ArrowUpCircle, Check, Download, WifiOff, X } from 'lucide-react';
import {
  VersionManifest,
  fetchVersionManifest,
  isNewerVersion,
} from './version.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function UpdateBanner({ onOpenDownload }: { onOpenDownload?: () => void }) {
  const [newer, setNewer] = useState<VersionManifest | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchVersionManifest(controller.signal)
      .then((manifest) => {
        if (!controller.signal.aborted && isNewerVersion(manifest)) {
          setNewer(manifest);
        }
      })
      .catch(() => {
        // Non-fatal if offline or version.json unreachable
      });
    return () => controller.abort();
  }, []);

  if (!newer || dismissed) return null;

  return (
    <div
      role="status"
      className="px-3.5 py-2 bg-[#8b7bff] text-white text-xs font-semibold flex items-center justify-between gap-2 shrink-0"
    >
      <a
        href="/download"
        onClick={(e) => {
          if (onOpenDownload) {
            e.preventDefault();
            onOpenDownload();
          }
        }}
        className="flex items-center gap-2 min-w-0 flex-1 hover:underline"
      >
        <ArrowUpCircle className="w-4 h-4 shrink-0" />
        <span className="truncate">
          Update available (v{newer.version}) — Tap to download
        </span>
      </a>
      <button
        type="button"
        aria-label="Dismiss update banner"
        onClick={() => setDismissed(true)}
        className="p-1 rounded-full hover:bg-white/20 shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  return online;
}

export function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div
      role="status"
      className="px-4 py-2 bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold flex items-center justify-center gap-2 shrink-0"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>You are offline. Cached app shell loaded — API sync paused.</span>
    </div>
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
      : false
  );
  const [isIOS] = useState<boolean>(() =>
    typeof navigator !== 'undefined'
      ? /iphone|ipad|ipod/i.test(navigator.userAgent || '')
      : false
  );

  useEffect(() => {
    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const promptInstall = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstalled(true);
    }
    setDeferredPrompt(null);
    return outcome === 'accepted';
  };

  return {
    canInstall: Boolean(deferredPrompt) && !installed,
    installed,
    isIOS,
    promptInstall,
  };
}

export function PWAInstallHeaderButton() {
  const { canInstall, installed, promptInstall } = usePWAInstall();
  if (installed || !canInstall) return null;
  return (
    <button
      type="button"
      onClick={() => void promptInstall()}
      aria-label="Install INBOXY app"
      className="min-h-9 px-2.5 rounded-full bg-[#8b7bff]/15 border border-[#8b7bff]/40 text-[#8b7bff] text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
    >
      <Download className="w-3.5 h-3.5" />
      <span>Install</span>
    </button>
  );
}

export function PWAInstallButton() {
  const { canInstall, installed, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (installed) {
    return (
      <div className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[#3ddc97] flex items-center gap-2">
        <Check className="w-4 h-4" />
        <span>Installed as App</span>
      </div>
    );
  }

  if (canInstall) {
    return (
      <button
        type="button"
        onClick={() => void promptInstall()}
        className="w-full min-h-11 px-3.5 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold flex items-center justify-center gap-2 inb-primary-glow"
      >
        <Download className="w-4 h-4" />
        <span>Install INBOXY App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] flex items-center justify-center gap-2"
        >
          <Download className="w-4 h-4 text-[#8b7bff]" />
          <span>Install on iPhone / iPad</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Install on iPhone or iPad"
              className="w-full max-w-[340px] rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] p-5 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-bold text-[var(--inb-text)]">Install on iPhone / iPad</h3>
              <p className="text-xs text-[var(--inb-muted)] leading-relaxed">
                1. Tap the <span className="font-semibold text-[var(--inb-text)]">Share</span> icon in Safari.<br />
                2. Tap <span className="font-semibold text-[var(--inb-text)]">Add to Home Screen</span>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-10 rounded-[14px] bg-[#8b7bff] text-white text-xs font-bold"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="w-full p-3 rounded-[16px] bg-[var(--inb-surface2)] text-[11px] text-[var(--inb-muted)] leading-relaxed">
      Install on Android: open Chrome menu (⋮) → <span className="font-semibold text-[var(--inb-text)]">Add to Home screen</span> / <span className="font-semibold text-[var(--inb-text)]">Install app</span>.
    </div>
  );
}
