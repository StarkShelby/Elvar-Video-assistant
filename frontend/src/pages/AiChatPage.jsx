import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import RichText from '../components/RichText';
import { useWorkspace } from '../context/WorkspaceContext';
import { askQuestion, getChatHistory } from '../services/api';

const SUGGESTED_PROMPTS = [
  'What are the main concepts discussed?',
  'Explain the important points.',
  'What are the action items?',
];

export default function AiChatPage() {
  const { sessionId: paramSessionId } = useParams();
  const navigate = useNavigate();
  const {
    sessions,
    chatHistoryBySession,
    appendChatMessages,
    replaceChatMessages,
    clearChatHistory,
  } = useWorkspace();

  const completedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'completed'),
    [sessions]
  );

  const activeSession = useMemo(() => {
    if (paramSessionId) {
      return (
        sessions.find((s) => s.session_id === paramSessionId) || {
          session_id: paramSessionId,
          title: 'Video Session',
          status: 'completed',
        }
      );
    }
    return completedSessions[0] || null;
  }, [paramSessionId, sessions, completedSessions]);

  const activeSessionId = activeSession?.session_id || null;
  const messages = useMemo(
    () => (activeSessionId ? chatHistoryBySession[activeSessionId] || [] : []),
    [chatHistoryBySession, activeSessionId]
  );

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [copiedMessageId, setCopiedMessageId] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!activeSessionId) return undefined;
    let active = true;
    getChatHistory(activeSessionId)
      .then((data) => {
        if (active) replaceChatMessages(activeSessionId, data.messages || []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load chat history.');
      });
    return () => {
      active = false;
    };
  }, [activeSessionId, replaceChatMessages]);

  const sendQuestion = async (questionText) => {
    const trimmed = questionText.trim();
    if (!trimmed || !activeSessionId || loading) return;

    setError('');
    setLastFailedQuestion('');
    setInput('');
    appendChatMessages(activeSessionId, [
      { id: `${Date.now()}-user`, role: 'user', text: trimmed },
    ]);

    setLoading(true);
    try {
      const response = await askQuestion(activeSessionId, trimmed);
      appendChatMessages(activeSessionId, [
        {
          id: `${Date.now()}-ai`,
          role: 'assistant',
          text: response.answer,
          elapsedSeconds: response.elapsed_seconds,
        },
      ]);
    } catch (err) {
      setError(err.message || 'Failed to get an answer from the RAG backend.');
      setLastFailedQuestion(trimmed);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendQuestion(input);
  };

  const handleClearHistory = async () => {
    setError('');
    try {
      await clearChatHistory(activeSessionId);
    } catch (err) {
      setError(err.message || 'Failed to clear chat history.');
    }
  };

  const copyAnswer = async (message) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(message.text);
      setCopiedMessageId(message.id);
      window.setTimeout(() => setCopiedMessageId(null), 1400);
    } catch (err) {
      setError(err.message || 'Could not copy this response.');
    }
  };

  return (
    <AppShell title="AI Chat">
      <main className="chat-workspace flex-1 flex flex-col max-w-4xl w-full mx-auto p-4 sm:p-6 gap-5 justify-between min-h-[calc(100vh-3.5rem)]">
        {!activeSessionId ? (
          <section className="bg-surface border border-border-subtle rounded-lg p-8 flex flex-col items-center justify-center text-center gap-4 my-auto">
            <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-border-subtle flex items-center justify-center text-primary">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                forum
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-headline text-headline-md text-on-surface">
                No indexed video selected
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted max-w-md">
                Process a video on the Dashboard first so Elvar can index its transcript for your questions.
              </p>
            </div>
            <Link
              to="/"
              className="px-4 py-2 rounded bg-primary hover:bg-primary-hover text-on-primary font-label text-label-lg transition-colors"
            >
              Go to Dashboard
            </Link>
          </section>
        ) : (
          <>
            {/* Context Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-surface border border-border-subtle">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span
                  className="material-symbols-outlined text-[18px] text-primary shrink-0"
                  aria-hidden="true"
                >
                  smart_toy
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-label text-label-md text-on-surface truncate">
                    Context: {activeSession.title || activeSession.source_label || activeSessionId}
                  </span>
                  <span className="font-body text-body-sm text-on-surface-muted">
                    Grounded in transcript passages via lexical full-text search (not semantic vectors), answered by Groq.
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {completedSessions.length > 1 && (
                  <select
                    aria-label="Select video context"
                    value={activeSessionId}
                    onChange={(e) => navigate(`/chat/${e.target.value}`)}
                    className="px-2.5 py-1 rounded bg-background text-on-surface border border-border-subtle font-body text-body-sm max-w-[200px]"
                  >
                    {completedSessions.map((s) => (
                      <option key={s.session_id} value={s.session_id}>
                        {s.title || s.source_label || s.session_id}
                      </option>
                    ))}
                  </select>
                )}
                <span className="px-2 py-0.5 rounded-sm bg-primary-container text-on-primary-container font-mono text-mono-sm">
                  RAG Active
                </span>
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    title="Clear conversation"
                    className="px-2 py-0.5 rounded-sm bg-surface-elevated hover:bg-surface-hover border border-border-subtle font-label text-label-sm text-on-surface-muted hover:text-on-surface"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Conversation Area */}
            <div id="chat-messages" aria-live="polite" className="chat-transcript flex-1 min-h-64 max-h-[calc(100vh-22rem)] overflow-y-auto flex flex-col gap-5 pr-1">
              {messages.length === 0 && (
                <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-3">
                  <header className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded bg-primary-container border border-border-strong flex items-center justify-center text-primary">
                      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                        auto_awesome
                      </span>
                    </span>
                    <span className="font-label text-label-md text-on-surface">
                      Elvar
                    </span>
                  </header>
                  <p className="font-body text-body-md text-on-surface-muted text-pretty">
                    Ask any question about{' '}
                    <strong className="text-on-surface">
                      {activeSession.title || activeSession.source_label}
                    </strong>
                    . Responses are grounded in passages retrieved from this video&apos;s transcript.
                  </p>
                </article>
              )}

              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-xl rounded-lg bg-surface-elevated border border-border-strong px-4 py-3">
                      <p className="font-body text-body-md text-on-surface whitespace-pre-line">
                        {msg.text}
                      </p>
                    </div>
                  </div>
                ) : (
                  <article
                    key={msg.id}
                    className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-4"
                  >
                    <header className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded bg-primary-container border border-border-strong flex items-center justify-center text-primary">
                          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                            auto_awesome
                          </span>
                        </span>
                        <span className="font-label text-label-md text-on-surface">
                          Elvar
                        </span>
                      </div>
                      {typeof msg.elapsedSeconds === 'number' && (
                        <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                          Groq · {msg.elapsedSeconds.toFixed(2)}s
                        </span>
                      )}
                    </header>

                    <RichText>{msg.text}</RichText>

                    <footer className="pt-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => copyAnswer(msg)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border border-border-subtle text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated font-label text-label-sm transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                          {copiedMessageId === msg.id ? 'check' : 'content_copy'}
                        </span>
                        {copiedMessageId === msg.id ? 'Copied' : 'Copy response'}
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                      <span className="font-label text-label-sm text-on-surface-muted mr-1">
                        Source:
                      </span>
                      <Link
                        to={`/analysis/${activeSessionId}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm hover:opacity-90 transition-opacity"
                      >
                        <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                          article
                        </span>
                        View Transcript &amp; Analysis
                      </Link>
                      </div>
                    </footer>
                  </article>
                )
              )}

              {loading && (
                <article className="bg-surface border border-border-subtle rounded-lg p-5 flex items-center gap-3">
                  <span className="w-6 h-6 rounded bg-primary-container border border-border-strong flex items-center justify-center text-primary">
                    <span className="material-symbols-outlined text-[14px] animate-spin" aria-hidden="true">
                      progress_activity
                    </span>
                  </span>
                  <span className="font-body text-body-md text-on-surface-muted">
                    Retrieving transcript context and generating answer...
                  </span>
                </article>
              )}

              {error && (
                <div
                  role="alert"
                  className="p-4 rounded-lg bg-error-container border border-error/30 flex items-center justify-between gap-3 text-on-error-container"
                >
                  <div className="flex items-center gap-2 font-body text-body-sm">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      error
                    </span>
                    <span>{error}</span>
                  </div>
                  {lastFailedQuestion && (
                    <button
                      type="button"
                      onClick={() => sendQuestion(lastFailedQuestion)}
                      className="px-3 py-1 rounded bg-surface border border-border-strong font-label text-label-md text-on-surface shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Suggested Questions + Input Box */}
            <div className="flex flex-col gap-3 pt-2">
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setInput(prompt);
                      inputRef.current?.focus();
                    }}
                    className="px-3 py-1.5 rounded bg-surface hover:bg-surface-elevated border border-border-subtle hover:border-border-strong font-body text-body-sm text-on-surface-muted hover:text-on-surface transition-colors duration-state-change"
                  >
                    {prompt}
                  </button>
                ))}
              </div>

              <form
                id="chat-form"
                onSubmit={handleSubmit}
                className="bg-surface border border-border-subtle focus-within:border-primary rounded-lg p-2 flex items-center gap-2 transition-colors"
              >
                <input
                  ref={inputRef}
                  id="chat-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading}
                  placeholder="Ask anything about the video transcript..."
                  aria-label="Chat message"
                  className="flex-1 bg-transparent border-0 focus:ring-0 text-on-surface placeholder:text-on-surface-subtle font-body text-body-md px-2 py-1.5"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-on-primary transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0"
                >
                  <span className="font-label text-label-lg">Send</span>
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    arrow_upward
                  </span>
                </button>
              </form>
            </div>
          </>
        )}
      </main>
    </AppShell>
  );
}
