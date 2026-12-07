import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import DashboardPage from './pages/DashboardPage';
import ProcessingPage from './pages/ProcessingPage';
import VideoAnalysisPage from './pages/VideoAnalysisPage';
import AiChatPage from './pages/AiChatPage';
import SignInPage from './pages/SignInPage';

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen bg-background text-on-surface flex items-center justify-center">
      <div className="flex items-center gap-3 font-body text-body-md text-on-surface-muted">
        <span className="material-symbols-outlined text-[20px] text-primary animate-spin" aria-hidden="true">
          progress_activity
        </span>
        <span>Loading workspace...</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }) {
  const { user, authLoading } = useWorkspace();
  if (authLoading) return <AuthLoadingScreen />;
  if (!user) return <Navigate to="/signin" replace />;
  return children;
}

function PublicOnly({ children }) {
  const { user, authLoading } = useWorkspace();
  if (authLoading) return <AuthLoadingScreen />;
  if (user) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <WorkspaceProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/signin"
            element={
              <PublicOnly>
                <SignInPage />
              </PublicOnly>
            }
          />
          <Route
            path="/"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/processing"
            element={
              <RequireAuth>
                <ProcessingPage />
              </RequireAuth>
            }
          />
          <Route
            path="/processing/:sessionId"
            element={
              <RequireAuth>
                <ProcessingPage />
              </RequireAuth>
            }
          />
          <Route
            path="/analysis"
            element={
              <RequireAuth>
                <VideoAnalysisPage />
              </RequireAuth>
            }
          />
          <Route
            path="/analysis/:sessionId"
            element={
              <RequireAuth>
                <VideoAnalysisPage />
              </RequireAuth>
            }
          />
          <Route
            path="/chat"
            element={
              <RequireAuth>
                <AiChatPage />
              </RequireAuth>
            }
          />
          <Route
            path="/chat/:sessionId"
            element={
              <RequireAuth>
                <AiChatPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </WorkspaceProvider>
  );
}
