import React, { useEffect } from 'react';
import { Cloud, Settings } from 'lucide-react';
import { AuthFlow } from './components/AuthFlow';
import { ChannelOnboarding } from './components/ChannelOnboarding';
import { DashboardView } from './components/DashboardView';
import { FilePreviewModal } from './components/FilePreviewModal';
import { FilesView } from './components/FilesView';
import { MobileTabBar, SidebarNav } from './components/NavigationShell';
import { ObjectInspectorDrawer } from './components/ObjectInspectorDrawer';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { SyncStatusView } from './components/SyncStatusView';
import { UploadsView } from './components/UploadsView';
import { useCloudDriveStore } from './stores/useCloudDriveStore';

export default function App() {
  const { authStep, activeTab, setActiveTab, bootstrapApp } = useCloudDriveStore();

  useEffect(() => {
    bootstrapApp();
  }, [bootstrapApp]);

  if (authStep === 'booting') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-6">
        <div className="w-14 h-14 rounded-2xl bg-sky-600 text-white flex items-center justify-center mb-4">
          <Cloud className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">TeleVault Cloud</h1>
        <p className="text-sm text-slate-500 mt-1">Unlocking encrypted local storage...</p>
      </div>
    );
  }

  if (
    authStep === 'welcome' ||
    authStep === 'phone' ||
    authStep === 'otp' ||
    authStep === 'two_factor' ||
    authStep === 'auth_success'
  ) {
    return <AuthFlow />;
  }

  if (authStep === 'channel_onboarding') {
    return <ChannelOnboarding />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <SidebarNav />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-30 h-13 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-sky-600 text-white flex items-center justify-center">
              <Cloud className="w-4 h-4" />
            </div>
            <span className="text-sm font-bold text-slate-900 whitespace-nowrap">TeleVault Cloud</span>
          </div>
          <button
            type="button"
            aria-label="Open settings"
            onClick={() => setActiveTab('settings')}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          {activeTab === 'dashboard' && <DashboardView />}
          {activeTab === 'files' && <FilesView />}
          {activeTab === 'uploads' && <UploadsView />}
          {activeTab === 'search' && <SearchView />}
          {activeTab === 'sync' && <SyncStatusView />}
          {activeTab === 'settings' && <SettingsView />}
        </main>
      </div>

      <MobileTabBar />
      <FilePreviewModal />
      <ObjectInspectorDrawer />
    </div>
  );
}
