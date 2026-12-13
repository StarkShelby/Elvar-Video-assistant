import React from 'react';
import { Link } from 'react-router-dom';

export function ElvarIcon({ size = 32 }) {
  return (
    <img
      src="/favicon.svg"
      alt="Elvar logo"
      width={size}
      height={size}
      className="shrink-0 rounded-md"
    />
  );
}

export default function BrandMark({ showBeta = true, to = '/', compact = false }) {
  return (
    <Link
      to={to}
      className={`flex items-center ${compact ? 'justify-center' : 'gap-2.5 px-2'} pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded`}
    >
      <ElvarIcon size={32} />
      {!compact && (
        <div className="flex items-center gap-2">
          <span className="font-headline text-title-sm text-on-sidebar tracking-tight">
            Elvar
          </span>
          {showBeta && (
            <span className="px-1.5 py-0.5 rounded-xs bg-surface-elevated border border-border-subtle font-mono text-mono-sm text-on-surface-muted">
              BETA
            </span>
          )}
        </div>
      )}
    </Link>
  );
}
