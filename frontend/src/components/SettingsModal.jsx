import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';

export default function SettingsModal() {
  const {
    settingsOpen,
    setSettingsOpen,
    language,
    setLanguage,
    backendStatus,
    checkHealth,
    user,
    logout,
  } = useWorkspace();
  const navigate = useNavigate();

  if (!settingsOpen) return null;

  const handleSignOut = async () => {
    await logout();
    setSettingsOpen(false);
    navigate('/signin');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Settings"
    >
      <div
        className="fixed inset-0 bg-background/80"
        onClick={() => setSettingsOpen(false)}
      />
      <div className="relative z-10 w-full max-w-lg bg-surface border border-border-strong rounded-lg p-6 flex flex-col gap-5">
        <header className="flex items-center justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              settings
            </span>
            <h2 className="font-headline text-headline-md text-on-surface">
              Workspace Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
            className="w-8 h-8 rounded flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </header>

        <div className="flex flex-col gap-4">
          {user && (
            <div className="p-4 rounded bg-background border border-border-subtle flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="font-label text-label-md text-on-surface">
                  Signed in ({user.provider === 'local' ? 'Email' : user.provider})
                </span>
                <span className="font-body text-body-sm text-on-surface-muted truncate">
                  {user.name} · {user.email}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="px-3 py-1.5 rounded bg-error-container hover:opacity-90 border border-error/30 font-label text-label-md text-on-error-container shrink-0"
              >
                Sign out
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <label htmlFor="default-language-select" className="font-label text-label-md text-on-surface">
              Default Transcription Language
            </label>
            <select
              id="default-language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded bg-background text-on-surface border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md"
            >
              <option value="english">English (Whisper en)</option>
              <option value="hinglish">Hinglish / Hindi (Whisper hi)</option>
            </select>
            <p className="font-body text-body-sm text-on-surface-muted">
              Sent to hosted Groq Whisper when an uploaded media file is transcribed.
            </p>
          </div>

          <div className="p-4 rounded bg-background border border-border-subtle flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-on-surface">Backend Pipeline Status</span>
              <button
                type="button"
                onClick={checkHealth}
                className="font-label text-label-md text-on-primary-container hover:underline"
              >
                Refresh
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 font-body text-body-sm">
              <div className="flex items-center gap-2 text-on-surface-muted">
                <span
                  className={`w-2 h-2 rounded-full ${
                    backendStatus.online ? 'bg-success' : 'bg-error'
                  }`}
                />
                <span>API: {backendStatus.online ? 'Connected' : 'Offline'}</span>
              </div>
              <div className="text-on-surface-muted font-mono text-mono-sm">
                Transcription: {backendStatus.transcriptionProvider || 'Groq hosted'}
              </div>
              <div className="col-span-2 text-on-surface-muted font-mono text-mono-sm">
                Groq API Key: {backendStatus.groqConfigured ? 'Configured' : 'Missing'}
              </div>
            </div>
          </div>
        </div>

        <footer className="flex justify-end pt-2 border-t border-border-subtle">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="px-4 py-2 rounded bg-primary hover:bg-primary-hover text-on-primary font-label text-label-lg transition-colors duration-state-change"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
