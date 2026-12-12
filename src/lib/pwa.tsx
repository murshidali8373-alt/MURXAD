import React, { useEffect, useState } from 'react';
import { Check, Download, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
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
    promptInstall,
  };
}

export function PWAInstallButton() {
  const { canInstall, installed, promptInstall } = usePWAInstall();

  if (installed) {
    return (
      <div className="w-full min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[#3ddc97] flex items-center gap-2">
        <Check className="w-4 h-4" />
        <span>Installed as App</span>
      </div>
    );
  }

  if (!canInstall) {
    return (
      <div className="w-full p-3 rounded-[16px] bg-[var(--inb-surface2)] text-[11px] text-[var(--inb-muted)] leading-relaxed">
        Install on phone: open browser menu → <span className="font-semibold text-[var(--inb-text)]">Add to Home screen</span> (Chrome / Safari).
      </div>
    );
  }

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
