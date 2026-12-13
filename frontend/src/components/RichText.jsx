import React, { Suspense, lazy } from 'react';

const ReactMarkdown = lazy(() => import('react-markdown'));

export default function RichText({ children }) {
  return (
    <div className="assistant-markdown">
      <Suspense fallback={<div className="whitespace-pre-line">{children}</div>}>
        <ReactMarkdown
          components={{
            a: ({ href, children: linkChildren }) => (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {linkChildren}
              </a>
            ),
            pre: ({ children: code }) => <pre>{code}</pre>,
          }}
        >
          {children || ''}
        </ReactMarkdown>
      </Suspense>
    </div>
  );
}
