import React, { useState } from 'react';

function extractYouTubeId(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

export default function VideoThumbnail({
  sourceType = 'file',
  sourceUrl = '',
  title = 'Video',
  badgeText = '',
  showPlayOverlay = false,
  className = '',
}) {
  const [imgError, setImgError] = useState(false);
  const ytId = sourceType === 'youtube' ? extractYouTubeId(sourceUrl) : null;
  const thumbUrl = ytId && !imgError ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null;

  return (
    <div
      className={`relative rounded overflow-hidden border border-border-subtle aspect-video bg-background flex items-center justify-center ${className}`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={title}
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full bg-gradient-to-br from-surface via-background to-primary-container/40 flex flex-col items-center justify-center gap-2 p-4">
          <div className="w-11 h-11 rounded-lg bg-surface-elevated border border-border-strong flex items-center justify-center text-primary">
            <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
              {sourceType === 'youtube' ? 'smart_display' : 'audio_file'}
            </span>
          </div>
          <span className="font-mono text-mono-sm text-on-surface-muted uppercase tracking-wider">
            {sourceType === 'youtube' ? 'YouTube Media' : 'Local Media'}
          </span>
        </div>
      )}

      {showPlayOverlay && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/25 pointer-events-none">
          <span className="w-11 h-11 rounded-full bg-surface-elevated/95 border border-border-strong flex items-center justify-center text-on-surface">
            <span
              className="material-symbols-outlined text-[24px]"
              style={{ fontVariationSettings: "'FILL' 1" }}
              aria-hidden="true"
            >
              play_arrow
            </span>
          </span>
        </div>
      )}

      {badgeText && (
        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-xs bg-background/90 border border-border-subtle font-mono text-mono-sm text-on-surface tabular-nums">
          {badgeText}
        </span>
      )}
    </div>
  );
}
