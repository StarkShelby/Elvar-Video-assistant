import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  getCurrentUser,
  getHealth,
  listSessions,
  deleteChatHistory as deleteChatHistoryRequest,
  logoutUser,
} from '../services/api';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState(null);
  const [backendStatus, setBackendStatus] = useState({
    checked: false,
    online: false,
    transcriptionProvider: 'Groq hosted',
    transcriptionModel: 'whisper-large-v3-turbo',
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
        transcriptionProvider: data?.transcription_provider || 'Groq hosted',
        transcriptionModel: data?.transcription_model || 'whisper-large-v3-turbo',
        groqConfigured: Boolean(data?.groq_configured),
      });
      return true;
    } catch {
      setBackendStatus((prev) => ({ ...prev, checked: true, online: false }));
      return false;
    }
  }, []);

  const refreshSessions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setSessionsLoading(true);
    try {
      const data = await listSessions();
      setSessions(Array.isArray(data?.sessions) ? data.sessions : []);
      setSessionsError(null);
      setBackendStatus((prev) => ({ ...prev, checked: true, online: true }));
    } catch (err) {
      setSessionsError(err.message || 'Failed to load sessions');
      if (err.status === 401) setSessions([]);
    } finally {
      if (!silent) setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
    checkHealth();
  }, [refreshAuth, checkHealth]);

  // Only fetch a library after authentication has been resolved.
  // Changing accounts triggers a fresh request for that account's videos.
  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setSessions([]);
      setSessionsError(null);
      setSessionsLoading(false);
      setChatHistoryBySession({});
      return;
    }

    refreshSessions();
  }, [authLoading, user, refreshSessions]);

  // Poll only the authenticated user's active processing jobs.
  useEffect(() => {
    if (!user) return undefined;

    const hasActive = sessions.some(
      (session) => session.status === 'queued' || session.status === 'processing'
    );
    if (!hasActive) return undefined;

    const timer = setInterval(() => refreshSessions({ silent: true }), 2500);
    return () => clearInterval(timer);
  }, [sessions, refreshSessions, user]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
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
      // Clear local state even if the logout request fails.
    }
    setUser(null);
    setSessions([]);
    setChatHistoryBySession({});
  }, []);

  const appendChatMessages = useCallback((sessionId, newMessages) => {
    setChatHistoryBySession((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] || []), ...newMessages],
    }));
  }, []);

  const replaceChatMessages = useCallback((sessionId, messages) => {
    setChatHistoryBySession((prev) => ({
      ...prev,
      [sessionId]: messages,
    }));
  }, []);

  const clearChatHistory = useCallback(async (sessionId) => {
    await deleteChatHistoryRequest(sessionId);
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
        replaceChatMessages,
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
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
}
