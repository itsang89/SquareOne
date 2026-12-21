import React, { useState } from 'react';
import { AvatarSize } from '../types/components';

interface AvatarProps {
  src: string;
  alt: string;
  size?: AvatarSize;
  className?: string;
}

const SIZES: Record<AvatarSize, { box: string; text: string }> = {
  sm: { box: 'w-8 h-8', text: 'text-xs' },
  md: { box: 'w-12 h-12', text: 'text-base' },
  lg: { box: 'w-16 h-16', text: 'text-xl' },
  xl: { box: 'w-24 h-24', text: 'text-3xl' },
};

const PALETTE = [
  'bg-neo-yellow',
  'bg-neo-blue',
  'bg-neo-green',
  'bg-neo-pink',
  'bg-neo-purple',
  'bg-neo-orange',
];

function colorFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const Avatar: React.FC<AvatarProps> = ({
  src,
  alt,
  size = 'md',
  className = '',
}) => {
  const [hasError, setHasError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const s = SIZES[size];

  return (
    <div
      className={`relative shrink-0 ${s.box} rounded-full border-2 border-black overflow-hidden ${colorFor(alt)} ${className}`}
    >
      <div
        className={`w-full h-full flex items-center justify-center font-black tracking-tight text-black select-none ${s.text}`}
        aria-hidden={Boolean(src && !hasError && loaded)}
      >
        {initialsFor(alt)}
      </div>
      {src && !hasError && (
        <img
          src={src}
          alt={alt}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
          onError={() => setHasError(true)}
        />
      )}
    </div>
  );
};
