import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import BrandMark from '../components/BrandMark';
import UserAvatar from '../components/UserAvatar';
import SearchModal from '../components/SearchModal';
import SettingsModal from '../components/SettingsModal';
import { useWorkspace } from '../context/WorkspaceContext';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/analysis', label: 'My Videos', icon: 'video_library', end: false },
  { to: '/chat', label: 'AI Chat', icon: 'forum', end: false },
  { to: '/processing', label: 'Recent Activity', icon: 'history', end: false },
];

export default function AppShell({ title, children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { user, backendStatus, checkHealth, refreshSessions, setSearchOpen, setSettingsOpen } =
    useWorkspace();
  const navigate = useNavigate();

  const renderNavLinks = (onNavigate, collapsed = false) => (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          aria-label={collapsed ? item.label : undefined}
          title={collapsed ? item.label : undefined}
          className={({ isActive }) =>
            isActive
              ? `flex items-center ${collapsed ? 'justify-center' : ''} gap-3 px-3 py-2 rounded bg-surface-elevated text-on-surface border border-border-subtle transition-all duration-state-change`
              : `flex items-center ${collapsed ? 'justify-center' : ''} gap-3 px-3 py-2 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface transition-all duration-state-change`
          }
        >
          {({ isActive }) => (
            <>
              <span
                className={`material-symbols-outlined text-[18px] ${isActive ? 'text-primary' : ''}`}
                aria-hidden="true"
                title={collapsed ? item.label : undefined}
              >
                {item.icon}
              </span>
              {!collapsed && <span className="font-label text-label-lg">{item.label}</span>}
            </>
          )}
        </NavLink>
      ))}
      <button
        type="button"
        onClick={() => {
          if (onNavigate) onNavigate();
          setSettingsOpen(true);
        }}
        title={collapsed ? 'Settings' : undefined}
        aria-label={collapsed ? 'Settings' : undefined}
        className={`flex items-center ${collapsed ? 'justify-center' : ''} gap-3 px-3 py-2 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface transition-colors duration-state-change text-left`}
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
          settings
        </span>
        {!collapsed && <span className="font-label text-label-lg">Settings</span>}
      </button>
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-background text-on-background">
      {/* Persistent Left Sidebar (Desktop/Laptop) */}
      <aside className={`hidden lg:flex lg:flex-col ${sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-60'} lg:shrink-0 bg-sidebar border-r border-border-subtle min-h-screen justify-between p-4 sticky top-0 h-screen transition-[width] duration-200`}>
        <div className="flex flex-col gap-6">
          <div className={`flex ${sidebarCollapsed ? 'flex-col items-center gap-3' : 'items-center justify-between gap-2'}`}>
            <BrandMark showBeta={!sidebarCollapsed} compact={sidebarCollapsed} />
            <button
              type="button"
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-8 h-8 shrink-0 rounded-md text-on-surface-muted hover:text-on-surface hover:bg-surface flex items-center justify-center transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {sidebarCollapsed ? 'left_panel_open' : 'left_panel_close'}
              </span>
            </button>
          </div>
          {renderNavLinks(undefined, sidebarCollapsed)}
        </div>

        {/* Bottom Account & Profile */}
        <div className="flex flex-col gap-2 pt-4 border-t border-border-subtle">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={sidebarCollapsed ? 'Account settings' : undefined}
            aria-label={sidebarCollapsed ? 'Account settings' : undefined}
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : ''} gap-3 px-3 py-2 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface transition-colors duration-state-change text-left`}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              manage_accounts
            </span>
            {!sidebarCollapsed && <span className="font-label text-label-md">Account settings</span>}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={sidebarCollapsed ? user?.name || 'Account' : undefined}
            aria-label={sidebarCollapsed ? user?.name || 'Account' : undefined}
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : ''} gap-3 px-2 py-2 rounded bg-surface hover:bg-surface-elevated border border-border-subtle transition-colors duration-state-change text-left`}
          >
            <UserAvatar name={user?.name} avatarUrl={user?.avatar_url} className="w-8 h-8" />
            {!sidebarCollapsed && <div className="min-w-0 flex flex-col">
              <span className="font-label text-label-md text-on-surface truncate">
                {user?.name || 'Account'}
              </span>
              <span className="font-body text-label-sm text-on-surface-muted truncate">
                {user?.email || ''}
              </span>
            </div>}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          id="mobile-drawer"
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-background/80"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] min-h-screen bg-sidebar border-r border-border-subtle p-4 flex flex-col justify-between z-10">
            <div className="flex flex-col gap-6">
              <div className="flex items-center justify-between px-2">
                <BrandMark showBeta={false} />
                <button
                  type="button"
                  aria-label="Close navigation"
                  onClick={() => setMobileOpen(false)}
                  className="w-8 h-8 rounded flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>
              {renderNavLinks(() => setMobileOpen(false))}
            </div>
            <div className="flex flex-col gap-2 pt-4 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex items-center gap-3 px-3 py-2 rounded text-on-surface-muted hover:text-on-surface text-left"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  manage_accounts
                </span>
                <span className="font-label text-label-md">Account settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex items-center gap-3 px-2 py-2 rounded bg-surface border border-border-subtle text-left"
              >
                <UserAvatar name={user?.name} avatarUrl={user?.avatar_url} className="w-8 h-8" />
                <div className="min-w-0 flex flex-col">
                  <span className="font-label text-label-md text-on-surface truncate">
                    {user?.name || 'Account'}
                  </span>
                  <span className="font-body text-label-sm text-on-surface-muted truncate">
                    {user?.email || ''}
                  </span>
                </div>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Compact Top Navigation Bar */}
        <header className="h-14 border-b border-border-subtle bg-background px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded bg-surface border border-border-subtle text-on-surface-muted hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[20px]">menu</span>
            </button>
            <h1 className="font-headline text-headline-md text-on-background truncate">
              {title}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Global search"
              className="hidden sm:flex items-center relative w-64 pl-9 pr-12 py-1.5 rounded bg-surface text-on-surface-subtle hover:text-on-surface border border-border-subtle hover:border-border-strong font-body text-body-sm text-left transition-colors"
            >
              <span
                className="material-symbols-outlined text-[16px] text-on-surface-muted absolute left-3 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <span className="truncate">Search videos, transcripts...</span>
              <span className="absolute right-2 px-1.5 py-0.5 rounded-xs bg-surface-elevated border border-border-subtle font-mono text-mono-sm text-on-surface-muted">
                ⌘K
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title={user ? `${user.name} (${user.email})` : 'Account'}
              className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <UserAvatar name={user?.name} avatarUrl={user?.avatar_url} className="w-8 h-8" />
            </button>
          </div>
        </header>

        {/* Backend Offline Banner */}
        {backendStatus.checked && !backendStatus.online && (
          <div className="bg-error-container border-b border-error/30 px-4 lg:px-6 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-on-error-container font-body text-body-sm">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                cloud_off
              </span>
              <span>
                Backend API is currently unavailable. Start the FastAPI server on port 8000 to process videos and chat.
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                const ok = await checkHealth();
                if (ok) refreshSessions();
              }}
              className="px-3 py-1 rounded bg-surface border border-border-strong font-label text-label-md text-on-surface hover:bg-surface-elevated shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {children}
      </div>

      <SearchModal />
      <SettingsModal />
    </div>
  );
}
