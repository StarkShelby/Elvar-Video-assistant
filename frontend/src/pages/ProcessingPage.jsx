import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import StatusBadge from '../components/StatusBadge';
import VideoThumbnail from '../components/VideoThumbnail';
import { useWorkspace } from '../context/WorkspaceContext';
import { getProcessStatus } from '../services/api';

const PIPELINE_STAGES = [
  {
    id: 1,
    title: 'Downloading media',
    description: 'Fetching video or validating uploaded media stream',
    icon: 'cloud_download',
  },
  {
    id: 2,
    title: 'Extracting audio',
    description: 'Preparing small 16kHz mono chunks on disk',
    icon: 'graphic_eq',
  },
  {
    id: 3,
    title: 'Transcribing audio',
    description: 'Transcribing audio chunks sequentially with hosted Groq Whisper',
    icon: 'subtitles',
  },
  {
    id: 4,
    title: 'Generating summary',
    description: 'Synthesizing title and executive summary via Groq',
    icon: 'auto_awesome',
  },
  {
    id: 5,
    title: 'Extracting insights',
    description: 'Identifying action items, key decisions, and open questions',
    icon: 'checklist',
  },
  {
    id: 6,
    title: 'Indexing transcript chunks',
    description: 'Splitting the transcript into searchable passages',
    icon: 'memory',
  },
  {
    id: 7,
    title: 'Building searchable knowledge base',
    description: 'Preparing PostgreSQL full-text search for transcript chat',
    icon: 'hub',
  },
  {
    id: 8,
    title: 'Completed',
    description: 'All insights and RAG chat are ready',
    icon: 'check_circle',
  },
];

function formatElapsed(seconds) {
  if (seconds == null || seconds < 0) return '0s';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export default function ProcessingPage() {
  const { sessionId: paramSessionId } = useParams();
  const { sessions, refreshSessions } = useWorkspace();

  const resolvedSessionId =
    paramSessionId ||
    sessions.find((s) => s.status === 'processing' || s.status === 'queued')
      ?.session_id ||
    sessions[0]?.session_id ||
    null;

  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(Boolean(resolvedSessionId));
  const [error, setError] = useState('');

  const fetchStatus = useCallback(async () => {
    if (!resolvedSessionId) {
      setLoading(false);
      return;
    }
    try {
      const data = await getProcessStatus(resolvedSessionId);
      setJob(data);
      setError('');
      if (data.status === 'completed' || data.status === 'failed') {
        refreshSessions({ silent: true });
      }
    } catch (err) {
      setError(err.message || 'Unable to fetch processing status.');
    } finally {
      setLoading(false);
    }
  }, [resolvedSessionId, refreshSessions]);

  useEffect(() => {
    setLoading(Boolean(resolvedSessionId));
    fetchStatus();
  }, [resolvedSessionId, fetchStatus]);

  useEffect(() => {
    if (!resolvedSessionId) return undefined;
    if (job && (job.status === 'completed' || job.status === 'failed')) {
      return undefined;
    }
    const timer = setInterval(fetchStatus, 1500);
    return () => clearInterval(timer);
  }, [resolvedSessionId, job, fetchStatus]);

  const currentStage = job?.stage || 1;
  const isCompleted = job?.status === 'completed';
  const isFailed = job?.status === 'failed';
  const isRunning = !isCompleted && !isFailed;
  const hasExactProgress = typeof job?.progress === 'number';

  return (
    <AppShell title="Processing Pipeline">
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-4xl w-full mx-auto flex flex-col gap-6">
        {!resolvedSessionId && !loading ? (
          <section className="bg-surface border border-border-subtle rounded-lg p-8 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-border-subtle flex items-center justify-center text-on-surface-muted">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                history
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-headline text-headline-md text-on-surface">
                No active processing jobs
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted max-w-md">
                Upload a video or paste a YouTube URL on the Dashboard to watch the AI pipeline execute in real time.
              </p>
            </div>
            <Link
              to="/"
              className="px-4 py-2 rounded bg-primary hover:bg-primary-hover text-on-primary font-label text-label-lg transition-colors"
            >
              Go to Dashboard
            </Link>
          </section>
        ) : loading && !job ? (
          <section className="bg-surface border border-border-subtle rounded-lg p-6 flex flex-col gap-4 animate-pulse">
            <div className="h-6 w-1/2 rounded bg-surface-elevated" />
            <div className="h-2 w-full rounded-full bg-background" />
            <div className="h-40 w-full rounded bg-background" />
          </section>
        ) : error && !job ? (
          <section className="bg-surface border border-error/40 rounded-lg p-6 flex flex-col items-start gap-4">
            <div className="flex items-center gap-2 text-on-error-container">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                error
              </span>
              <h2 className="font-headline text-headline-md">Status unavailable</h2>
            </div>
            <p className="font-body text-body-md text-on-surface-muted">{error}</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={fetchStatus}
                className="px-4 py-2 rounded bg-surface-elevated hover:bg-surface-hover border border-border-strong font-label text-label-md text-on-surface"
              >
                Retry
              </button>
              <Link
                to="/"
                className="px-4 py-2 rounded bg-surface border border-border-subtle font-label text-label-md text-on-surface-muted hover:text-on-surface"
              >
                Back to Dashboard
              </Link>
            </div>
          </section>
        ) : (
          <>
            {/* Active Job Header Card */}
            <section className="bg-surface border border-border-subtle rounded-lg p-5 sm:p-6 flex flex-col gap-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-24 shrink-0">
                    <VideoThumbnail
                      sourceType={job?.source_type}
                      sourceUrl={job?.source_label}
                      title={job?.title || job?.source_label}
                    />
                  </div>
                  <div className="flex flex-col gap-1 min-w-0">
                    <h2 className="font-headline text-headline-md text-on-surface truncate">
                      {job?.title || job?.source_label || 'Processing Video'}
                    </h2>
                    <p className="font-body text-body-sm text-on-surface-muted tabular-nums truncate">
                      {job?.source_type === 'youtube' ? 'YouTube Source' : 'Uploaded Media'} · Elapsed{' '}
                      {formatElapsed(job?.elapsed_seconds)}
                    </p>
                  </div>
                </div>

                <StatusBadge
                  status={job?.status || 'processing'}
                  label={
                    isCompleted
                      ? 'Completed'
                      : isFailed
                        ? 'Failed'
                        : hasExactProgress
                          ? `In Progress · ${job.progress}%`
                          : 'In Progress'
                  }
                  className="self-start sm:self-center py-1"
                />
              </div>

              {/* Overall Progress Bar */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  <span>
                    Stage {currentStage} of {PIPELINE_STAGES.length} ·{' '}
                    {job?.stage_label || PIPELINE_STAGES[currentStage - 1]?.title}
                  </span>
                  <span>
                    {isCompleted
                      ? '100%'
                      : isFailed
                        ? 'Stopped'
                        : hasExactProgress
                          ? `${job.progress}%`
                          : 'Working...'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-background border border-border-subtle overflow-hidden relative">
                  {isCompleted ? (
                    <div className="h-full bg-success rounded-full w-full transition-all duration-300" />
                  ) : isFailed ? (
                    <div
                      className="h-full bg-error rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(10, (currentStage / PIPELINE_STAGES.length) * 100)}%` }}
                    />
                  ) : hasExactProgress ? (
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{ width: `${job.progress}%` }}
                    />
                  ) : (
                    <div className="h-full w-1/3 bg-primary rounded-full animate-indeterminate" />
                  )}
                </div>
              </div>

              <div className={`process-visual ${isRunning ? 'process-visual-active' : ''}`}>
                <div className="process-visual-icon">
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {isCompleted ? 'task_alt' : isFailed ? 'error' : PIPELINE_STAGES[currentStage - 1]?.icon}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-label text-label-sm uppercase tracking-[0.14em] text-on-surface-muted">
                    {isCompleted ? 'Workspace ready' : isFailed ? 'Needs attention' : 'Currently working'}
                  </p>
                  <p className="mt-1 font-title text-title-sm text-on-surface truncate">
                    {isFailed ? 'Processing stopped' : isCompleted ? 'Your video is ready to explore' : job?.stage_label || PIPELINE_STAGES[currentStage - 1]?.title}
                  </p>
                  <p className="mt-1 font-body text-body-sm text-on-surface-muted line-clamp-2">
                    {job?.stage_detail || PIPELINE_STAGES[currentStage - 1]?.description}
                  </p>
                </div>
                <div
                  className={`process-wave ${isRunning ? '' : 'process-wave-static'}`}
                  aria-hidden="true"
                >
                  {[18, 30, 22, 38, 26, 34, 16, 29, 21, 36, 24, 31, 17, 27, 20, 33].map((height, index) => (
                    <span key={index} style={{ '--wave-height': `${height}px`, '--wave-delay': `${index * 55}ms` }} />
                  ))}
                </div>
              </div>

              {isFailed && job?.error && (
                <div
                  role="alert"
                  className="p-3.5 rounded bg-error-container border border-error/30 flex items-start gap-2.5 text-on-error-container font-body text-body-sm"
                >
                  <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">
                    error
                  </span>
                  <span>{job.error}</span>
                </div>
              )}
            </section>

            {/* 8-Stage Pipeline Stepper */}
            <section className="bg-surface border border-border-subtle rounded-lg divide-y divide-border-subtle">
              {PIPELINE_STAGES.map((stage) => {
                const done = isCompleted || currentStage > stage.id;
                const active = isRunning && currentStage === stage.id;
                const failedHere = isFailed && currentStage === stage.id;

                return (
                  <div
                    key={stage.id}
                    className={`p-4 sm:p-5 flex items-center justify-between gap-4 ${
                      active
                        ? 'bg-primary-container/25'
                        : failedHere
                          ? 'bg-error-container/20'
                          : ''
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      {done ? (
                        <span className="w-8 h-8 rounded bg-success-container text-on-success-container flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            check
                          </span>
                        </span>
                      ) : failedHere ? (
                        <span className="w-8 h-8 rounded bg-error-container text-on-error-container flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            close
                          </span>
                        </span>
                      ) : active ? (
                        <span className="w-8 h-8 rounded bg-primary-container text-on-primary-container border border-primary/40 flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[18px] animate-pulse" aria-hidden="true">
                            {stage.icon}
                          </span>
                        </span>
                      ) : (
                        <span className="w-8 h-8 rounded bg-surface-elevated text-on-surface-muted border border-border-subtle flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            {stage.icon}
                          </span>
                        </span>
                      )}

                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-title-sm text-on-surface">
                          {stage.title}
                        </span>
                        <span className="font-body text-body-sm text-on-surface-muted">
                          {active && job?.stage_detail ? job.stage_detail : stage.description}
                        </span>
                      </div>
                    </div>

                    {done ? (
                      <span className="font-mono text-mono-sm text-on-success-container tabular-nums shrink-0">
                        Completed
                      </span>
                    ) : failedHere ? (
                      <span className="font-mono text-mono-sm text-on-error-container shrink-0">
                        Failed
                      </span>
                    ) : active ? (
                      <span className="font-mono text-mono-sm text-on-primary-container tabular-nums shrink-0">
                        Running
                      </span>
                    ) : (
                      <span className="font-mono text-mono-sm text-on-surface-muted shrink-0">
                        Queued
                      </span>
                    )}
                  </div>
                );
              })}
            </section>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <Link
                to="/"
                className="px-4 py-2 rounded bg-surface hover:bg-surface-elevated border border-border-subtle font-label text-label-md text-on-surface-muted hover:text-on-surface transition-colors"
              >
                Back to Dashboard
              </Link>

              <div className="flex items-center gap-3">
                {isCompleted && resolvedSessionId && (
                  <>
                    <Link
                      to={`/chat/${resolvedSessionId}`}
                      className="px-4 py-2 rounded bg-surface-elevated hover:bg-surface-hover border border-border-strong font-label text-label-md text-on-surface transition-colors"
                    >
                      Open AI Chat
                    </Link>
                    <Link
                      to={`/analysis/${resolvedSessionId}`}
                      className="px-4 py-2 rounded bg-primary hover:bg-primary-hover text-on-primary font-label text-label-lg transition-colors"
                    >
                      Inspect Completed Workspace
                    </Link>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </AppShell>
  );
}
