import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import RichText from '../components/RichText';
import StatusBadge from '../components/StatusBadge';
import VideoThumbnail from '../components/VideoThumbnail';
import { useWorkspace } from '../context/WorkspaceContext';
import { askQuestion, getChatHistory, getProcessResults } from '../services/api';

function formatDate(isoString) {
  if (!isoString) return 'Today';
  try {
    return new Date(isoString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return 'Today';
  }
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return 'Media';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

function formatClock(seconds) {
  if (!seconds || seconds <= 0) return '';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function parseNumberedBlocks(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const trimmed = rawText.trim();
  if (!trimmed || /^no\s+(action items|key decisions|open questions)\s+found\.?$/i.test(trimmed)) {
    return [];
  }

  // Split on numbered list items like "1. " or "1) " at start of line
  const parts = trimmed.split(/\n(?=\d+[\.\)]\s+)/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    return parts.map((p) => p.replace(/^\d+[\.\)]\s+/, '').trim());
  }
  return trimmed
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s+/, '').replace(/^\d+[\.\)]\s+/, '').trim())
    .filter(Boolean);
}

function parseActionItems(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const trimmed = rawText.trim();
  if (!trimmed || /^no action items found\.?$/i.test(trimmed)) {
    return [];
  }

  const blocks = trimmed.split(/\n(?=\d+[\.\)]\s+)/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block) => {
    const clean = block.replace(/^\d+[\.\)]\s+/, '').trim();
    const lines = clean.split('\n').map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);

    let task = '';
    let owner = '';
    let deadline = '';

    for (const line of lines) {
      const taskMatch = line.match(/^(?:\*\*)?Task(?:\s+description)?(?:\*\*)?\s*:\s*(.+)$/i);
      const ownerMatch = line.match(/^(?:\*\*)?Owner(?:\*\*)?\s*:\s*(.+)$/i);
      const deadlineMatch = line.match(/^(?:\*\*)?Deadline(?:\*\*)?\s*:\s*(.+)$/i);
      if (taskMatch) {
        task = taskMatch[1].replace(/\*\*/g, '').trim();
      } else if (ownerMatch) {
        owner = ownerMatch[1].replace(/\*\*/g, '').trim();
      } else if (deadlineMatch) {
        deadline = deadlineMatch[1].replace(/\*\*/g, '').trim();
      } else if (!task) {
        task = line.replace(/\*\*/g, '').trim();
      } else {
        task += ` ${line.replace(/\*\*/g, '').trim()}`;
      }
    }

    return {
      task: task || clean,
      owner: owner || 'Not specified',
      deadline: deadline || 'Not specified',
    };
  });
}

function splitTranscriptSegments(transcript) {
  if (!transcript || typeof transcript !== 'string') return [];
  const trimmed = transcript.trim();
  if (!trimmed) return [];

  // Split long single-block Whisper transcripts into readable ~400-char sentence groups
  const sentences = trimmed.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [trimmed];
  const segments = [];
  let current = '';

  for (const sentence of sentences) {
    if ((current + ' ' + sentence).trim().length > 420 && current.trim()) {
      segments.push(current.trim());
      current = sentence;
    } else {
      current = (current + ' ' + sentence).trim();
    }
  }
  if (current.trim()) {
    segments.push(current.trim());
  }
  return segments;
}

function renderTranscriptMatch(segment, query) {
  const search = query.trim();
  if (!search) return segment;
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return segment.split(new RegExp(`(${escaped})`, 'ig')).map((part, index) =>
    part.toLowerCase() === search.toLowerCase() ? (
      <mark key={`${part}-${index}`} className="rounded-sm bg-primary/25 text-on-surface px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function VideoAnalysisPage() {
  const { sessionId: paramSessionId } = useParams();
  const navigate = useNavigate();
  const {
    sessions,
    chatHistoryBySession,
    appendChatMessages,
    replaceChatMessages,
  } = useWorkspace();

  const completedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'completed'),
    [sessions]
  );

  const resolvedSessionId =
    paramSessionId || completedSessions[0]?.session_id || sessions[0]?.session_id || null;

  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(Boolean(resolvedSessionId));
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [transcriptCopied, setTranscriptCopied] = useState(false);

  // Quick chat state
  const [quickQuestion, setQuickQuestion] = useState('');
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickError, setQuickError] = useState('');

  const fetchResults = useCallback(async () => {
    if (!resolvedSessionId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await getProcessResults(resolvedSessionId);
      setResults(data);
    } catch (err) {
      setError(err.message || 'Failed to load video analysis results.');
      setResults(null);
    } finally {
      setLoading(false);
    }
  }, [resolvedSessionId]);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  useEffect(() => {
    if (!resolvedSessionId) return undefined;
    let active = true;
    getChatHistory(resolvedSessionId)
      .then((data) => {
        if (active) replaceChatMessages(resolvedSessionId, data.messages || []);
      })
      .catch((err) => {
        if (active) setQuickError(err.message || 'Failed to load chat history.');
      });
    return () => {
      active = false;
    };
  }, [resolvedSessionId, replaceChatMessages]);

  const actionItems = useMemo(
    () => parseActionItems(results?.action_items),
    [results?.action_items]
  );
  const keyDecisions = useMemo(
    () => parseNumberedBlocks(results?.key_decisions),
    [results?.key_decisions]
  );
  const openQuestions = useMemo(
    () => parseNumberedBlocks(results?.open_questions),
    [results?.open_questions]
  );
  const transcriptSegments = useMemo(
    () => splitTranscriptSegments(results?.transcript),
    [results?.transcript]
  );
  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return transcriptSegments;
    return transcriptSegments.filter((seg) => seg.toLowerCase().includes(q));
  }, [transcriptSegments, transcriptQuery]);

  const chatMessages = useMemo(
    () => (resolvedSessionId ? chatHistoryBySession[resolvedSessionId] || [] : []),
    [chatHistoryBySession, resolvedSessionId]
  );

  const handleQuickChatSubmit = async (e) => {
    e.preventDefault();
    const q = quickQuestion.trim();
    if (!q || !resolvedSessionId || quickLoading) return;

    setQuickError('');
    setQuickQuestion('');
    appendChatMessages(resolvedSessionId, [
      { id: `${Date.now()}-u`, role: 'user', text: q },
    ]);
    setQuickLoading(true);

    try {
      const res = await askQuestion(resolvedSessionId, q);
      appendChatMessages(resolvedSessionId, [
        {
          id: `${Date.now()}-a`,
          role: 'assistant',
          text: res.answer,
          elapsedSeconds: res.elapsed_seconds,
        },
      ]);
    } catch (err) {
      setQuickError(err.message || 'Failed to get answer from AI.');
    } finally {
      setQuickLoading(false);
    }
  };

  const copyTranscript = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(results?.transcript || '');
      setTranscriptCopied(true);
      window.setTimeout(() => setTranscriptCopied(false), 1400);
    } catch (err) {
      setQuickError(err.message || 'Could not copy the transcript.');
    }
  };

  return (
    <AppShell title="Video Analysis">
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto flex flex-col gap-6">
        {completedSessions.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-label text-label-md text-on-surface-muted">
              Switch analyzed video
            </span>
            <select
              aria-label="Select processed video"
              value={resolvedSessionId || ''}
              onChange={(e) => navigate(`/analysis/${e.target.value}`)}
              className="px-3 py-1.5 rounded bg-surface text-on-surface border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary font-body text-body-sm max-w-sm"
            >
              {completedSessions.map((s) => (
                <option key={s.session_id} value={s.session_id}>
                  {s.title || s.source_label || s.session_id}
                </option>
              ))}
            </select>
          </div>
        )}

        {!resolvedSessionId && !loading ? (
          <section className="bg-surface border border-border-subtle rounded-lg p-8 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-border-subtle flex items-center justify-center text-on-surface-muted">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                video_library
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-headline text-headline-md text-on-surface">
                No analyzed videos yet
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted max-w-md">
                Process a video on the Dashboard to inspect its Whisper transcript, Groq summary, action items, and key decisions.
              </p>
            </div>
            <Link
              to="/"
              className="px-4 py-2 rounded bg-primary hover:bg-primary-hover text-on-primary font-label text-label-lg transition-colors"
            >
              Upload or Paste URL
            </Link>
          </section>
        ) : loading ? (
          <section className="bg-surface border border-border-subtle rounded-lg p-6 flex flex-col gap-4 animate-pulse">
            <div className="h-32 w-full rounded bg-background" />
            <div className="h-6 w-1/3 rounded bg-surface-elevated" />
            <div className="h-24 w-full rounded bg-background" />
          </section>
        ) : error ? (
          <section className="bg-surface border border-error/40 rounded-lg p-6 flex flex-col items-start gap-4">
            <div className="flex items-center gap-2 text-on-error-container">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                error
              </span>
              <h2 className="font-headline text-headline-md">Unable to load analysis</h2>
            </div>
            <p className="font-body text-body-md text-on-surface-muted">{error}</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={fetchResults}
                className="px-4 py-2 rounded bg-surface-elevated hover:bg-surface-hover border border-border-strong font-label text-label-md text-on-surface"
              >
                Retry
              </button>
              <Link
                to={`/processing/${resolvedSessionId}`}
                className="px-4 py-2 rounded bg-surface border border-border-subtle font-label text-label-md text-on-surface-muted hover:text-on-surface"
              >
                Check Processing Status
              </Link>
            </div>
          </section>
        ) : results ? (
          <>
            {/* Video Header Card */}
            <section className="bg-surface border border-border-subtle rounded-lg p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
              <div className="md:col-span-5 lg:col-span-4">
                <VideoThumbnail
                  sourceType={results.source_type}
                  sourceUrl={results.source_label}
                  title={results.title}
                  badgeText={formatClock(results.duration_seconds)}
                  showPlayOverlay
                />
              </div>

              <div className="md:col-span-7 lg:col-span-8 flex flex-col gap-3 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status="ready" label="Indexed & Ready" />
                  <span className="font-mono text-mono-sm text-on-surface-muted bg-surface-elevated border border-border-subtle px-2 py-0.5 rounded-sm">
                    Groq · PostgreSQL search
                  </span>
                </div>

                <h2 className="font-headline text-headline-lg text-on-surface text-balance">
                  {results.title || 'Untitled Video'}
                </h2>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-on-surface-muted font-body text-body-sm">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      schedule
                    </span>
                    {formatDuration(results.duration_seconds)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      calendar_today
                    </span>
                    Processed {formatDate(results.created_at)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      task_alt
                    </span>
                    {actionItems.length} action items
                  </span>
                </div>
              </div>
            </section>

            {/* Workspace Tabs */}
            <div className="flex flex-col gap-6">
              <div
                role="tablist"
                aria-label="Video analysis sections"
                className="flex items-center gap-6 border-b border-border-subtle overflow-x-auto"
              >
                {[
                  { id: 'overview', label: 'Overview' },
                  { id: 'transcript', label: 'Transcript' },
                  { id: 'actions', label: 'Action Items' },
                  { id: 'chat', label: 'AI Chat' },
                ].map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={selected}
                      onClick={() => setActiveTab(tab.id)}
                      className={`pb-3 border-b-2 font-label text-label-lg whitespace-nowrap transition-colors duration-state-change ${
                        selected
                          ? 'border-primary text-on-surface'
                          : 'border-transparent text-on-surface-muted hover:text-on-surface'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* TAB PANEL 1: Overview */}
              {activeTab === 'overview' && (
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-8 flex flex-col gap-6">
                    {/* AI-Generated Summary */}
                    <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-3">
                      <header className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">
                          summarize
                        </span>
                        <h3 className="font-title text-title-sm text-on-surface">
                          AI-Generated Summary
                        </h3>
                      </header>
                      <div className="font-body text-body-md text-on-surface-muted whitespace-pre-line leading-relaxed">
                        {results.summary || 'No summary was generated for this video.'}
                      </div>
                    </article>

                    {/* Open Questions */}
                    <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-4">
                      <header className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px] text-secondary" aria-hidden="true">
                          help_outline
                        </span>
                        <h3 className="font-title text-title-sm text-on-surface">
                          Open Questions &amp; Follow-ups
                        </h3>
                      </header>
                      {openQuestions.length === 0 ? (
                        <p className="font-body text-body-sm text-on-surface-muted">
                          No open questions found.
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-3">
                          {openQuestions.map((q, idx) => (
                            <li key={idx} className="flex items-start gap-3">
                              <span className="font-mono text-mono-sm text-on-secondary-container bg-secondary-container px-2 py-0.5 rounded-sm tabular-nums shrink-0 mt-0.5">
                                Q{idx + 1}
                              </span>
                              <span className="font-body text-body-md text-on-surface-muted">
                                {q}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  </div>

                  <div className="lg:col-span-4 flex flex-col gap-6">
                    {/* Key Decisions */}
                    <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-3">
                      <h3 className="font-title text-title-sm text-on-surface">
                        Key Decisions
                      </h3>
                      {keyDecisions.length === 0 ? (
                        <p className="font-body text-body-sm text-on-surface-muted">
                          No key decisions found.
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-3">
                          {keyDecisions.map((decision, idx) => (
                            <li
                              key={idx}
                              className="p-3 rounded bg-background border border-border-subtle flex flex-col gap-1"
                            >
                              <span className="font-body text-body-sm text-on-surface">
                                {decision}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>

                    {/* Source Metadata */}
                    <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-3">
                      <h3 className="font-title text-title-sm text-on-surface">
                        Source Metadata
                      </h3>
                      <div className="flex flex-col gap-2 font-body text-body-sm text-on-surface-muted">
                        <div className="flex justify-between gap-2">
                          <span>Type</span>
                          <span className="font-mono text-mono-sm text-on-surface">
                            {results.source_type === 'youtube' ? 'YouTube URL' : 'Local File'}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Language</span>
                          <span className="font-mono text-mono-sm text-on-surface capitalize">
                            {results.language || 'english'}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Transcript words</span>
                          <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                            {results.transcript
                              ? results.transcript.trim().split(/\s+/).length
                              : 0}
                          </span>
                        </div>
                      </div>
                    </article>
                  </div>
                </section>
              )}

              {/* TAB PANEL 2: Transcript */}
              {activeTab === 'transcript' && (
                <section className="flex flex-col gap-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border border-border-subtle rounded-lg p-4">
                    <div className="relative flex-1 max-w-md flex items-center">
                      <span
                        className="material-symbols-outlined text-[18px] text-on-surface-muted absolute left-3 pointer-events-none"
                        aria-hidden="true"
                      >
                        search
                      </span>
                      <input
                        id="transcript-search"
                        type="search"
                        value={transcriptQuery}
                        onChange={(e) => setTranscriptQuery(e.target.value)}
                        placeholder="Search transcript keywords..."
                        className="w-full pl-10 pr-3.5 py-2 rounded bg-background text-on-surface placeholder:text-on-surface-subtle border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {filteredSegments.length} of {transcriptSegments.length} segments
                      </span>
                      <button
                        type="button"
                        onClick={copyTranscript}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle px-2.5 py-1.5 font-label text-label-sm text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated"
                      >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                          {transcriptCopied ? 'check' : 'content_copy'}
                        </span>
                        {transcriptCopied ? 'Copied' : 'Copy transcript'}
                      </button>
                    </div>
                  </div>

                  {transcriptSegments.length === 0 ? (
                    <div className="bg-surface border border-border-subtle rounded-lg p-8 text-center font-body text-body-md text-on-surface-muted">
                      No transcript text was produced for this media.
                    </div>
                  ) : filteredSegments.length === 0 ? (
                    <div className="bg-surface border border-border-subtle rounded-lg p-8 text-center font-body text-body-md text-on-surface-muted">
                      No transcript segments matched &ldquo;{transcriptQuery}&rdquo;.
                    </div>
                  ) : (
                    <div className="bg-surface border border-border-subtle rounded-lg divide-y divide-border-subtle">
                      {filteredSegments.map((segment, idx) => (
                        <div
                          key={idx}
                          className="p-4 sm:p-5 flex flex-col sm:flex-row gap-3 sm:gap-5"
                        >
                          <span className="font-mono text-mono-md text-secondary tabular-nums shrink-0">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <p className="font-body text-body-md text-on-surface-muted text-pretty leading-relaxed">
                            {renderTranscriptMatch(segment, transcriptQuery)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* TAB PANEL 3: Action Items */}
              {activeTab === 'actions' && (
                <section className="bg-surface border border-border-subtle rounded-lg overflow-hidden">
                  {actionItems.length === 0 ? (
                    <div className="p-8 text-center font-body text-body-md text-on-surface-muted">
                      No action items found in this video transcript.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-border-subtle bg-surface-elevated">
                            <th className="py-3 px-4 font-label text-label-md text-on-surface-muted">
                              #
                            </th>
                            <th className="py-3 px-4 font-label text-label-md text-on-surface-muted">
                              Task Description
                            </th>
                            <th className="py-3 px-4 font-label text-label-md text-on-surface-muted">
                              Owner
                            </th>
                            <th className="py-3 px-4 font-label text-label-md text-on-surface-muted">
                              Deadline
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {actionItems.map((item, idx) => (
                            <tr
                              key={idx}
                              className="hover:bg-surface-hover transition-colors"
                            >
                              <td className="py-3.5 px-4 font-mono text-mono-sm text-on-surface-muted tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="py-3.5 px-4 font-body text-body-md text-on-surface">
                                {item.task}
                              </td>
                              <td className="py-3.5 px-4 font-body text-body-sm text-on-surface-muted">
                                {item.owner}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-mono-sm text-on-surface-muted tabular-nums">
                                {item.deadline}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* TAB PANEL 4: AI Chat (Video-scoped quick preview) */}
              {activeTab === 'chat' && (
                <section className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <h3 className="font-title text-title-sm text-on-surface">
                        Ask about this video
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-muted">
                        Answers use transcript passages matched with lexical full-text search.
                      </p>
                    </div>
                    <Link
                      to={`/chat/${resolvedSessionId}`}
                      className="px-3 py-1.5 rounded bg-surface-elevated hover:bg-surface-hover border border-border-strong font-label text-label-md text-on-surface"
                    >
                      Open Full Chat
                    </Link>
                  </div>

                  <div className="flex flex-col gap-3 max-h-80 overflow-y-auto">
                    {chatMessages.length === 0 ? (
                      <div className="p-4 rounded bg-background border border-border-subtle flex flex-col gap-2">
                        <span className="font-label text-label-md text-primary">
                          Elvar
                        </span>
                        <p className="font-body text-body-md text-on-surface-muted">
                          Ready to answer questions on{' '}
                          <strong className="text-on-surface">{results.title}</strong>.
                        </p>
                      </div>
                    ) : (
                      chatMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`p-3.5 rounded border ${
                            msg.role === 'user'
                              ? 'bg-surface-elevated border-border-strong ml-8'
                              : 'bg-background border-border-subtle mr-8'
                          }`}
                        >
                          <div className="font-label text-label-sm text-on-surface-muted mb-1">
                            {msg.role === 'user' ? 'You' : 'Elvar'}
                          </div>
                          {msg.role === 'assistant' ? (
                            <RichText>{msg.text}</RichText>
                          ) : (
                            <p className="font-body text-body-md text-on-surface whitespace-pre-line">
                              {msg.text}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                    {quickLoading && (
                      <div className="p-3.5 rounded bg-background border border-border-subtle text-on-surface-muted font-body text-body-sm">
                        Searching transcript and generating answer...
                      </div>
                    )}
                  </div>

                  {quickError && (
                    <p className="font-body text-body-sm text-on-error-container">
                      {quickError}
                    </p>
                  )}

                  <form
                    onSubmit={handleQuickChatSubmit}
                    className="bg-background border border-border-subtle focus-within:border-primary rounded-lg p-2 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={quickQuestion}
                      onChange={(e) => setQuickQuestion(e.target.value)}
                      disabled={quickLoading}
                      placeholder="Ask a question about this video..."
                      className="flex-1 bg-transparent border-0 focus:ring-0 text-on-surface placeholder:text-on-surface-subtle font-body text-body-md px-2 py-1"
                    />
                    <button
                      type="submit"
                      disabled={quickLoading || !quickQuestion.trim()}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-label text-label-md transition-colors"
                    >
                      Ask AI
                    </button>
                  </form>
                </section>
              )}
            </div>
          </>
        ) : null}
      </main>
    </AppShell>
  );
}
