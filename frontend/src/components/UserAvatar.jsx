import React, { useState } from 'react';

export default function UserAvatar({ name = '', avatarUrl = '', className = 'w-8 h-8' }) {
  const [imgError, setImgError] = useState(false);

  if (avatarUrl && !imgError) {
    return (
      <img
        src={avatarUrl}
        alt={name || 'User avatar'}
        onError={() => setImgError(true)}
        className={`${className} rounded-full object-cover border border-border-strong shrink-0`}
      />
    );
  }

  const initials = (name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  return (
    <div
      aria-label={name || 'User'}
      className={`${className} rounded-full bg-primary-container border border-border-strong flex items-center justify-center shrink-0 font-label text-label-md text-on-primary-container select-none`}
    >
      {initials || 'U'}
    </div>
  );
}
