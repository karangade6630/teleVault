import React from 'react';
import {
  Cloud,
  FolderOpen,
  LayoutDashboard,
  RefreshCw,
  Search,
  Settings,
  UploadCloud,
} from 'lucide-react';
import { NavTab, useCloudDriveStore } from '../stores/useCloudDriveStore';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'uploads', label: 'Uploads', icon: UploadCloud },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'sync', label: 'Sync Status', icon: RefreshCw },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function SidebarNav() {
  const { activeTab, setActiveTab, session, transfers } = useCloudDriveStore();
  const activeUploads = transfers.filter((t) => t.status === 'active' || t.status === 'paused').length;

  return (
    <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 min-h-screen px-4 py-5 justify-between">
      <div>
        <div className="flex items-center gap-2.5 px-2 pb-5 border-b border-slate-100">
          <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <span className="text-base font-bold text-slate-900 whitespace-nowrap">TeleVault Cloud</span>
        </div>

        <nav aria-label="Main navigation" className="mt-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 text-sky-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3 whitespace-nowrap">
                  <Icon className={`w-4 h-4 ${active ? 'text-sky-600' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                </span>
                {item.id === 'uploads' && activeUploads > 0 && (
                  <span className="text-xs font-mono font-semibold text-sky-700 tabular-nums">
                    {activeUploads}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-slate-100 px-2">
        <div className="text-xs font-semibold text-slate-900 truncate">
          {session?.firstName || 'Telegram User'}
        </div>
        <div className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
          {session?.phone || ''}
        </div>
      </div>
    </aside>
  );
}

export function MobileTabBar() {
  const { activeTab, setActiveTab } = useCloudDriveStore();
  const mobileItems = NAV_ITEMS.slice(0, 5);

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 h-16"
    >
      {mobileItems.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center justify-center min-h-[44px] cursor-pointer ${
              active ? 'text-sky-600' : 'text-slate-500'
            }`}
          >
            <Icon className="w-5 h-5" />
            <span className="text-[11px] font-medium mt-1 whitespace-nowrap">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
