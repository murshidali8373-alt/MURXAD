import React, { useEffect, useState } from 'react';
import { Bell, Film, Home, MessageCircle, User } from 'lucide-react';
import { ActivityScreen } from './components/ActivityScreen.tsx';
import { DownloadScreen } from './components/DownloadScreen.tsx';
import { HomeFeedScreen } from './components/HomeFeedScreen.tsx';
import {
  BusinessDashboardScreen,
  MeSettingsScreen,
  PlansScreen,
} from './components/MeAndBusinessScreens.tsx';
import { MessagesScreen } from './components/MessagesScreen.tsx';
import { OnboardingFlow } from './components/OnboardingFlow.tsx';
import { ReelsScreen, SearchScreen } from './components/ReelsAndSearchScreens.tsx';
import { AppTab, InboxyProvider, useInboxy } from './context/InboxyContext.tsx';
import { OfflineBanner, UpdateBanner } from './lib/pwa.tsx';

function MobileShell() {
  const {
    authChecking,
    screenMode,
    activeTab,
    setActiveTab,
    subView,
    setSubView,
    conversations,
    notifications,
    activeThread,
    closeThread,
    toast,
  } = useInboxy();

  const unreadMessages = conversations.reduce((sum, c) => sum + c.unread, 0);
  const unreadNotifs = notifications.filter((n) => n.read === 0).length;

  const navTabs: {
    id: AppTab;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'messages', label: 'Messages', Icon: MessageCircle, badge: unreadMessages },
    { id: 'reels', label: 'Reels', Icon: Film },
    { id: 'activity', label: 'Activity', Icon: Bell, badge: unreadNotifs },
    { id: 'me', label: 'Me', Icon: User },
  ];

  const [isDownloadRoute, setIsDownloadRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === '/download'
  );

  useEffect(() => {
    const onPop = () => {
      setIsDownloadRoute(window.location.pathname.replace(/\/+$/, '') === '/download');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigateRoute = (path: '/' | '/download') => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setIsDownloadRoute(path === '/download');
  };

  const isApp = screenMode === 'app';
  const showBottomNav =
    !isDownloadRoute &&
    isApp &&
    subView === 'none' &&
    !(activeTab === 'messages' && activeThread !== null);

  return (
    <div className="min-h-screen w-full bg-[#e6e8f2] dark:bg-[#05060b] flex items-center justify-center sm:p-5">
      {/* Mobile-first 360-440px viewport (centered Android-style phone frame on desktop) */}
      <div className="relative w-full max-w-[430px] h-dvh sm:h-[844px] sm:max-h-[92vh] bg-[var(--inb-bg)] text-[var(--inb-text)] sm:rounded-[38px] sm:border sm:border-[var(--inb-line)] sm:shadow-[0_24px_80px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col">
        <OfflineBanner />
        {!isDownloadRoute && (
          <UpdateBanner onOpenDownload={() => navigateRoute('/download')} />
        )}

        {/* Main Scrollable Viewport */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden inb-scroll relative">
          {isDownloadRoute ? (
            <DownloadScreen onOpenApp={() => navigateRoute('/')} />
          ) : authChecking ? (
            <div className="min-h-full flex flex-col items-center justify-center p-6 inb-top-gradient gap-4">
              <div className="w-14 h-14 rounded-[20px] bg-[#8b7bff] flex items-center justify-center text-white font-extrabold text-2xl inb-primary-glow animate-pulse">
                I
              </div>
              <div className="text-center space-y-1">
                <div className="text-base font-extrabold text-[var(--inb-text)] tracking-tight">
                  INBOXY
                </div>
                <div className="text-xs text-[var(--inb-muted)]">Restoring session...</div>
              </div>
            </div>
          ) : !isApp ? (
            <OnboardingFlow />
          ) : subView === 'search' ? (
            <SearchScreen />
          ) : subView === 'business' ? (
            <BusinessDashboardScreen />
          ) : subView === 'plans' ? (
            <PlansScreen />
          ) : activeTab === 'home' ? (
            <HomeFeedScreen />
          ) : activeTab === 'messages' ? (
            <MessagesScreen />
          ) : activeTab === 'reels' ? (
            <ReelsScreen />
          ) : activeTab === 'activity' ? (
            <ActivityScreen />
          ) : (
            <MeSettingsScreen />
          )}
        </main>

        {/* Floating Bottom Navigation Bar with Blur (rounded 26px) */}
        {showBottomNav && (
          <nav
            aria-label="Primary navigation"
            className="absolute bottom-3 inset-x-3 z-30 h-16 rounded-[26px] bg-[var(--inb-surface)]/85 backdrop-blur-xl border border-[var(--inb-line)] shadow-lg grid grid-cols-5 items-center px-1"
          >
            {navTabs.map(({ id, label, Icon, badge }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSubView('none');
                    setActiveTab(id);
                    if (id !== 'messages') closeThread();
                  }}
                  className={`relative min-h-11 flex flex-col items-center justify-center gap-0.5 rounded-[20px] transition-colors focus-visible:outline-2 focus-visible:outline-[#8b7bff] ${
                    active ? 'text-[#8b7bff]' : 'text-[var(--inb-muted)] hover:text-[var(--inb-text)]'
                  }`}
                >
                  <div className="relative">
                    <Icon className="w-5 h-5" />
                    {typeof badge === 'number' && badge > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-4 h-4 px-1 rounded-full bg-[#ff7ab6] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                        {badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-semibold tracking-tight">{label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Toast Notification */}
        {toast && (
          <div
            role="status"
            className={`absolute ${showBottomNav ? 'bottom-22' : 'bottom-6'} left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full text-xs font-semibold shadow-lg whitespace-nowrap max-w-[90%] truncate border ${
              toast.tone === 'error'
                ? 'bg-[#ff7ab6] text-[#0b0c14] border-transparent'
                : toast.tone === 'success'
                  ? 'bg-[#3ddc97] text-[#0b0c14] border-transparent'
                  : 'bg-[var(--inb-surface2)] text-[var(--inb-text)] border-[var(--inb-line)]'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <InboxyProvider>
      <MobileShell />
    </InboxyProvider>
  );
}
