import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getCurrentUser, getHealth, listSessions, logoutUser } from '../services/api';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState(null);
  const [backendStatus, setBackendStatus] = useState({
    checked: false,
    online: false,
    whisperModel: null,
    groqConfigured: false,
  });
  const [language, setLanguage] = useState('english');
  const [chatHistoryBySession, setChatHistoryBySession] = useState({});
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await getCurrentUser();
      setUser(data?.user || null);
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const checkHealth = useCallback(async () => {
    try {
      const data = await getHealth();
      setBackendStatus({
        checked: true,
        online: data?.status === 'ok',
        whisperModel: data?.whisper_model || 'small',
        groqConfigured: Boolean(data?.groq_configured),
      });
      return true;
    } catch {
      setBackendStatus((prev) => ({
        ...prev,
        checked: true,
        online: false,
      }));
      return false;
    }
  }, []);

  const refreshSessions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setSessionsLoading(true);
    }
    try {
      const data = await listSessions();
      setSessions(Array.isArray(data?.sessions) ? data.sessions : []);
      setSessionsError(null);
      setBackendStatus((prev) => ({ ...prev, checked: true, online: true }));
    } catch (err) {
      setSessionsError(err.message || 'Failed to load sessions');
    } finally {
      if (!silent) {
        setSessionsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    refreshAuth();
    checkHealth();
    refreshSessions();
  }, [refreshAuth, checkHealth, refreshSessions]);

  // Poll sessions if any job is queued or processing
  useEffect(() => {
    const hasActive = sessions.some(
      (s) => s.status === 'queued' || s.status === 'processing'
    );
    if (!hasActive) return undefined;

    const timer = setInterval(() => {
      refreshSessions({ silent: true });
    }, 2500);
    return () => clearInterval(timer);
  }, [sessions, refreshSessions]);

  // Global Cmd+K / Ctrl+K shortcut for search
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutUser();
    } catch {
      // Clear local user state even if request fails
    }
    setUser(null);
  }, []);

  const appendChatMessages = useCallback((sessionId, newMessages) => {
    setChatHistoryBySession((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] || []), ...newMessages],
    }));
  }, []);

  const clearChatHistory = useCallback((sessionId) => {
    setChatHistoryBySession((prev) => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  }, []);

  return (
    <WorkspaceContext.Provider
      value={{
        sessions,
        sessionsLoading,
        sessionsError,
        refreshSessions,
        backendStatus,
        checkHealth,
        language,
        setLanguage,
        chatHistoryBySession,
        appendChatMessages,
        clearChatHistory,
        user,
        setUser,
        authLoading,
        refreshAuth,
        logout,
        searchOpen,
        setSearchOpen,
        settingsOpen,
        setSettingsOpen,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
