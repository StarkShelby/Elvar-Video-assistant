import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import StatusBadge from '../components/StatusBadge';
import VideoThumbnail from '../components/VideoThumbnail';
import HeroSection from '../components/hero/HeroSection';
import { useWorkspace } from '../context/WorkspaceContext';
import { processYoutubeUrl, uploadVideoFile } from '../services/api';

const ACCEPTED_EXTENSIONS = ['.mp4', '.mp3', '.wav', '.mov', '.m4a', '.webm', '.ogg', '.flac'];
const MAX_FILE_BYTES = 100 * 1024 * 1024;

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '0m';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}:${String(secs).padStart(2, '0')}`;
  return `0:${String(secs).padStart(2, '0')}`;
}

function formatTotalTime(totalSeconds) {
  if (!totalSeconds || totalSeconds <= 0) return '0h 0m';
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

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

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const {
    sessions,
    sessionsLoading,
    sessionsError,
    refreshSessions,
    backendStatus,
    language,
    setLanguage,
    user,
  } = useWorkspace();

  const [dragActive, setDragActive] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  const metrics = useMemo(() => {
    const completed = sessions.filter((s) => s.status === 'completed');
    const active = sessions.filter(
      (s) => s.status === 'queued' || s.status === 'processing'
    );
    const totalDuration = sessions.reduce(
      (acc, s) => acc + (Number(s.duration_seconds) || 0),
      0
    );
    return {
      totalCount: sessions.length,
      completedCount: completed.length,
      activeCount: active.length,
      totalDuration,
    };
  }, [sessions]);

  const handleFile = async (file) => {
    if (!file) return;
    setErrorMessage('');

    const name = file.name || '';
    const dotIndex = name.lastIndexOf('.');
    const ext = dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : '';
    if (!ACCEPTED_EXTENSIONS.includes(ext)) {
      setErrorMessage(
        `Unsupported file format "${ext || 'unknown'}". Supported formats: MP4, MP3, WAV, MOV, M4A, WEBM, OGG, FLAC.`
      );
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage('File exceeds the 100 MB maximum upload size.');
      return;
    }

    setSubmitting(true);
    setUploadProgress(0);

    try {
      const result = await uploadVideoFile(file, language, (pct) => {
        setUploadProgress(pct);
      });
      await refreshSessions({ silent: true });
      navigate(`/processing/${result.session_id}`);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to upload file.');
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleYoutubeSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    const trimmed = youtubeUrl.trim();
    if (!trimmed) {
      setErrorMessage('Please paste a YouTube URL before processing.');
      return;
    }
    if (!isValidHttpUrl(trimmed)) {
      setErrorMessage('Please enter a valid http:// or https:// YouTube URL.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await processYoutubeUrl(trimmed, language);
      setYoutubeUrl('');
      await refreshSessions({ silent: true });
      navigate(`/processing/${result.session_id}`);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to start YouTube processing.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell title="Dashboard">
      <main className="dashboard-content flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto flex flex-col gap-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-mono-sm uppercase tracking-[0.16em] text-on-surface-muted">
              Your workspace
            </p>
            <h2 className="mt-1 font-headline text-headline-lg text-on-background">
              Good to see you{user?.name ? `, ${user.name.split(' ')[0]}` : ''}.
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/chat"
              className="inline-flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3.5 py-2 font-label text-label-md text-on-surface hover:bg-surface-elevated transition-colors"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">forum</span>
              Open AI Chat
            </Link>
            <button
              type="button"
              onClick={() => document.getElementById('processing-intake')?.scrollIntoView({ behavior: 'smooth' })}
              className="inline-flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3.5 py-2 font-label text-label-md text-on-surface hover:bg-primary/15 transition-colors"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">add</span>
              Process a video
            </button>
          </div>
        </div>

        <HeroSection />

        {/* Main Upload & YouTube URL Section */}
        <section id="processing-intake" className="intake-panel bg-surface border border-border-subtle rounded-xl p-5 sm:p-6 flex flex-col gap-5 shadow-soft-panel scroll-mt-20">
          {/* Drag-and-Drop Upload Area */}
          <div
            id="dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              if (!submitting) setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (submitting) return;
              const dropped = e.dataTransfer?.files?.[0];
              if (dropped) handleFile(dropped);
            }}
            className={`border border-dashed rounded-lg bg-background p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-4 transition-colors duration-state-change ${
              dragActive
                ? 'border-primary bg-primary-container/20'
                : 'border-border-strong hover:border-primary'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS.join(',')}
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-border-subtle flex items-center justify-center text-primary">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                cloud_upload
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <p className="font-title text-title-sm text-on-surface text-balance">
                Drag and drop video or audio files here
              </p>
              <p className="font-body text-body-sm text-on-surface-muted">
                Supported formats:{' '}
                <span className="font-mono text-mono-sm text-on-surface">
                  MP4, MP3, WAV, MOV, M4A, WEBM, OGG, FLAC
                </span>{' '}
                · Up to 100 MB per file
              </p>
            </div>

            {uploadProgress !== null ? (
              <div className="w-full max-w-xs flex flex-col gap-1.5">
                <div className="flex justify-between font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  <span>Uploading media...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-surface border border-border-subtle overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-on-primary transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  upload_file
                </span>
                <span className="font-label text-label-lg">Upload Video</span>
              </button>
            )}
          </div>

          {/* Divider */}
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-border-subtle" />
            <span className="font-label text-label-sm text-on-surface-muted">
              OR PASTE A YOUTUBE LINK
            </span>
            <div className="h-px flex-1 bg-border-subtle" />
          </div>

          {/* YouTube URL Input + Language + Process Video */}
          <form
            id="youtube-form"
            onSubmit={handleYoutubeSubmit}
            className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <label className="flex-1 flex flex-col gap-1.5">
              <span className="font-label text-label-md text-on-surface">
                YouTube URL
              </span>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined text-[18px] text-on-surface-muted absolute left-3 pointer-events-none"
                  aria-hidden="true"
                >
                  link
                </span>
                <input
                  id="youtube-url-input"
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => {
                    setYoutubeUrl(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  disabled={submitting}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="w-full pl-10 pr-3.5 py-2.5 rounded bg-background text-on-surface placeholder:text-on-surface-subtle border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md transition-colors duration-state-change"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5 sm:w-40">
              <span className="font-label text-label-md text-on-surface">
                Language
              </span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                disabled={submitting}
                className="w-full px-3 py-2.5 rounded bg-background text-on-surface border border-border-subtle focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none font-body text-body-md"
              >
                <option value="english">English</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-on-primary transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                auto_awesome
              </span>
              <span className="font-label text-label-lg">
                {submitting ? 'Starting...' : 'Process Video'}
              </span>
            </button>
          </form>

          {errorMessage && (
            <div
              role="alert"
              className="p-3.5 rounded bg-error-container border border-error/30 flex items-center justify-between gap-3 text-on-error-container font-body text-body-sm"
            >
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  error
                </span>
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage('')}
                aria-label="Dismiss error"
                className="text-on-error-container hover:opacity-80"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          )}
        </section>

        {/* Metrics Strip */}
        <section
          aria-label="Workspace metrics"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch"
        >
          <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col justify-between gap-3 h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-on-surface-muted">
                Total videos processed
              </span>
              <span className="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">
                movie
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                {metrics.completedCount}
              </span>
              <span className="font-mono text-mono-sm text-on-success-container bg-success-container px-2 py-0.5 rounded-sm tabular-nums">
                {metrics.totalCount} total
              </span>
            </div>
          </article>

          <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col justify-between gap-3 h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-on-surface-muted">
                Total transcription time
              </span>
              <span className="material-symbols-outlined text-[18px] text-secondary" aria-hidden="true">
                schedule
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                {formatTotalTime(metrics.totalDuration)}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                Groq {backendStatus.transcriptionModel || 'whisper-large-v3-turbo'}
              </span>
            </div>
          </article>

          <article className="bg-surface border border-border-subtle rounded-lg p-5 flex flex-col justify-between gap-3 h-full sm:col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-on-surface-muted">
                Active processing queue
              </span>
              <span className="material-symbols-outlined text-[18px] text-warning" aria-hidden="true">
                bolt
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                {metrics.activeCount} active
              </span>
              <Link
                to="/processing"
                className="font-label text-label-md text-on-primary-container hover:underline"
              >
                View pipeline
              </Link>
            </div>
          </article>
        </section>

        {/* Recent Videos */}
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="font-headline text-headline-md text-on-background">
              Recent videos
            </h3>
            {sessions.length > 0 && (
              <Link
                to="/analysis"
                className="font-label text-label-md text-on-surface-muted hover:text-on-surface transition-colors"
              >
                View all {sessions.length}
              </Link>
            )}
          </div>

          {sessionsLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col gap-3 animate-pulse"
                >
                  <div className="aspect-video rounded bg-background" />
                  <div className="h-4 w-2/3 rounded bg-surface-elevated" />
                  <div className="h-3 w-1/2 rounded bg-surface-elevated" />
                </div>
              ))}
            </div>
          ) : sessionsError && sessions.length === 0 ? (
            <div className="bg-surface border border-border-subtle rounded-lg p-8 flex flex-col items-center justify-center text-center gap-3">
              <span className="material-symbols-outlined text-[28px] text-error" aria-hidden="true">
                cloud_off
              </span>
              <p className="font-title text-title-sm text-on-surface">
                Could not load processed videos
              </p>
              <p className="font-body text-body-sm text-on-surface-muted max-w-md">
                {sessionsError}
              </p>
              <button
                type="button"
                onClick={() => refreshSessions()}
                className="px-4 py-2 rounded bg-surface-elevated hover:bg-surface-hover border border-border-strong font-label text-label-md text-on-surface"
              >
                Retry
              </button>
            </div>
          ) : sessions.length === 0 ? (
            <div className="bg-surface border border-border-subtle rounded-lg p-8 flex flex-col items-center justify-center text-center gap-3">
              <div className="w-12 h-12 rounded-lg bg-surface-elevated border border-border-subtle flex items-center justify-center text-on-surface-muted">
                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                  video_library
                </span>
              </div>
              <p className="font-title text-title-sm text-on-surface">
                No videos processed yet
              </p>
              <p className="font-body text-body-sm text-on-surface-muted max-w-md">
                Upload a local audio/video file or paste a YouTube URL above to transcribe, summarize, and chat with your video.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
              {sessions.map((session) => {
                const targetPath =
                  session.status === 'completed'
                    ? `/analysis/${session.session_id}`
                    : `/processing/${session.session_id}`;

                return (
                  <Link
                    key={session.session_id}
                    to={targetPath}
                    className="bg-surface hover:bg-surface-elevated border border-border-subtle hover:border-border-strong rounded-lg p-4 flex flex-col gap-3 transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary h-full"
                  >
                    <VideoThumbnail
                      sourceType={session.source_type}
                      sourceUrl={session.source_label}
                      title={session.title || session.source_label}
                      badgeText={
                        session.duration_seconds
                          ? formatDuration(session.duration_seconds)
                          : session.source_type === 'youtube'
                            ? 'YouTube'
                            : 'Media'
                      }
                    />
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-col gap-1 min-w-0">
                        <h4 className="font-title text-title-sm text-on-surface truncate">
                          {session.title || session.source_label || 'Processing Video...'}
                        </h4>
                        <p className="font-body text-body-sm text-on-surface-muted truncate">
                          {session.status === 'completed'
                            ? `${formatDate(session.created_at)} · ${
                                session.language === 'hinglish' ? 'Hinglish' : 'English'
                              }`
                            : session.status === 'failed'
                              ? session.error || 'Processing failed'
                              : `${session.stage_label || 'In progress'}`}
                        </p>
                      </div>
                      <StatusBadge status={session.status} />
                    </div>
                    {session.status === 'completed' && session.summary_preview && (
                      <p className="font-body text-body-sm text-on-surface-muted line-clamp-2">
                        {session.summary_preview}
                      </p>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </AppShell>
  );
}
