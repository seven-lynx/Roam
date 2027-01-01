import { useState } from 'react';
import { googlePictureUrl, proceduralAvatar } from '@/lib/procedural-avatar';

export function Spinner() {
  return (
    <div className="inline-block animate-spin text-phosphor">
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24">
        <circle
          className="opacity-25"
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          strokeWidth="4"
        />
        <path
          className="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
        />
      </svg>
    </div>
  );
}

export function LoadingPage() {
  return (
    <div className="min-h-full flex items-center justify-center">
      <Spinner />
    </div>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`panel p-6 ${className}`}>
      {children}
    </div>
  );
}

export function Button({
  children,
  className = '',
  variant = 'primary',
  ...props
}: {
  children: React.ReactNode;
  className?: string;
  variant?: 'primary' | 'secondary' | 'danger';
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const variantClass = {
    primary: 'btn-primary',
    secondary: 'btn-secondary',
    danger: 'btn-danger',
  }[variant];

  return (
    <button className={`btn ${variantClass} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Input({
  label,
  error,
  className = '',
  ...props
}: {
  label?: string;
  error?: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="flex flex-col gap-1">
      {label && <label className="font-mono text-xs uppercase tracking-wide text-muted">{label}</label>}
      <input
        className={`field ${className} ${error ? 'field-error' : ''}`}
        {...props}
      />
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

export function Avatar({ name, seed, url, size = 'md' }: { name: string; seed?: string | null; url?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const sizeClass = {
    sm: 'w-8 h-8',
    md: 'w-10 h-10',
    lg: 'w-16 h-16',
  }[size];
  const label = name || '?';
  const picture = googlePictureUrl(url);
  // A URL Google issued can still die: a 404, a rotated or revoked picture, or a request its CDN
  // blocks. Once it has failed, this mount draws the mark instead of a broken image, and does not
  // retry the same URL on a later render.
  const [pictureFailed, setPictureFailed] = useState(false);

  // A Google picture is an <img> straight from Google's CDN; nothing is proxied or stored here.
  if (picture && !pictureFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={picture}
        alt={label}
        // no-referrer: the CDN can reject a request carrying a foreign referrer, and this also stops
        // the page URL being sent to Google. lazy/async: an avatar is never worth blocking a render for.
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setPictureFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-line shrink-0`}
      />
    );
  }

  // Otherwise the id-seeded mark. `seed` falls back to the name so a surface that has no id still
  // draws something stable; the mark is decoration, so its SVG carries aria-hidden and the name is
  // announced by the surrounding text, not by the image.
  return (
    <span
      className={`${sizeClass} rounded-full overflow-hidden inline-flex shrink-0`}
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: proceduralAvatar(seed || label) }}
    />
  );
}

export function Toast({ message, variant = 'error', onDismiss }: { message: string; variant?: 'error' | 'success' | 'info'; onDismiss: () => void }) {
  const variantClass = {
    error: 'toast-error',
    success: 'toast-ok',
    info: 'toast-info',
  }[variant];

  return (
    <div className={`fixed bottom-4 right-4 p-4 panel border-l-4 max-w-sm z-50 flex items-start gap-3 ${variantClass}`}>
      <div className="flex-1">{message}</div>
      <button
        onClick={onDismiss}
        className="text-current opacity-70 hover:opacity-100 transition-opacity"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  );
}