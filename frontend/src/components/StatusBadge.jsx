import React from 'react';

const STATUS_STYLES = {
  completed: {
    container: 'bg-success-container text-on-success-container',
    dot: 'bg-success',
    defaultLabel: 'Ready',
  },
  ready: {
    container: 'bg-success-container text-on-success-container',
    dot: 'bg-success',
    defaultLabel: 'Indexed & Ready',
  },
  processing: {
    container: 'bg-warning-container text-on-warning-container',
    dot: 'bg-warning animate-pulse',
    defaultLabel: 'Processing',
  },
  queued: {
    container: 'bg-surface-elevated border border-border-subtle text-on-surface-muted',
    dot: 'bg-on-surface-muted',
    defaultLabel: 'Queued',
  },
  failed: {
    container: 'bg-error-container text-on-error-container',
    dot: 'bg-error',
    defaultLabel: 'Failed',
  },
};

export default function StatusBadge({ status = 'queued', label, className = '' }) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.queued;
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-sm font-label text-label-md shrink-0 ${style.container} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
      <span>{label || style.defaultLabel}</span>
    </span>
  );
}
