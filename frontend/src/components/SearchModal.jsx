import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import StatusBadge from './StatusBadge';

export default function SearchModal() {
  const { searchOpen, setSearchOpen, sessions } = useWorkspace();
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (searchOpen) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, setSearchOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions.slice(0, 8);
    return sessions.filter((s) => {
      const haystack = `${s.title || ''} ${s.source_label || ''} ${s.summary_preview || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [sessions, query]);

  if (!searchOpen) return null;

  const handleSelect = (session) => {
    setSearchOpen(false);
    if (session.status === 'completed') {
      navigate(`/analysis/${session.session_id}`);
    } else {
      navigate(`/processing/${session.session_id}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Search videos and transcripts"
    >
      <div
        className="fixed inset-0 bg-background/80"
        onClick={() => setSearchOpen(false)}
      />
      <div className="relative z-10 w-full max-w-xl bg-surface border border-border-strong rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border-subtle">
          <span className="material-symbols-outlined text-[18px] text-on-surface-muted" aria-hidden="true">
            search
          </span>
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search processed videos by title or source..."
            className="flex-1 bg-transparent border-0 focus:ring-0 text-on-surface placeholder:text-on-surface-subtle font-body text-body-md"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="px-1.5 py-0.5 rounded-xs bg-surface-elevated border border-border-subtle font-mono text-mono-sm text-on-surface-muted hover:text-on-surface"
          >
            ESC
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-border-subtle">
          {filtered.length === 0 ? (
            <div className="p-6 text-center font-body text-body-sm text-on-surface-muted">
              {sessions.length === 0
                ? 'No videos have been processed yet.'
                : 'No matching videos found.'}
            </div>
          ) : (
            filtered.map((session) => (
              <button
                key={session.session_id}
                type="button"
                onClick={() => handleSelect(session)}
                className="w-full text-left px-4 py-3 hover:bg-surface-elevated flex items-center justify-between gap-3 transition-colors duration-state-change"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="material-symbols-outlined text-[18px] text-primary shrink-0" aria-hidden="true">
                    {session.source_type === 'youtube' ? 'smart_display' : 'movie'}
                  </span>
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-title-sm text-on-surface truncate">
                      {session.title || session.source_label || 'Untitled Video'}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-muted truncate">
                      {session.source_label || session.source_type}
                    </span>
                  </div>
                </div>
                <StatusBadge status={session.status} />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
