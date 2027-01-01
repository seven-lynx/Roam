'use client';

/**
 * Avatar upload on the profile header (#165 10.16 / 11.24).
 *
 * The header renders a gradient initial when `avatar_url` is empty, so this control is the one path
 * that writes that column. The object path is `<userId>/avatar.png`, which is what the bucket's owner
 * policy matches on; validation mirrors the bucket's type list and size cap.
 */
import { useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  AVATAR_BUCKET,
  avatarObjectPath,
  avatarPublicUrl,
  validateAvatarFile,
} from '@/lib/avatar';

interface AvatarUploadProps {
  userId: string;
  displayName: string;
  initialUrl: string | null;
  onUploaded: (url: string) => void;
}

export function AvatarUpload({ userId, displayName, initialUrl, onUploaded }: AvatarUploadProps) {
  const supabase = createClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(initialUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = (displayName || '?')[0].toUpperCase();

  async function handleFile(file: File | null) {
    const problem = validateAvatarFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    const objectPath = avatarObjectPath(userId);
    const { error: uploadError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(objectPath, file!, { upsert: true, contentType: file!.type });

    if (uploadError) {
      setBusy(false);
      setError(uploadError.message || 'The upload failed. Try again.');
      return;
    }

    const publicUrl = avatarPublicUrl(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      objectPath,
      Date.now(),
    );
    const { error: profileError } = await supabase
      .from('profiles')
      .update({ avatar_url: publicUrl })
      .eq('id', userId);

    setBusy(false);
    if (profileError) {
      setError(profileError.message || 'The avatar uploaded but the profile did not save.');
      return;
    }
    setUrl(publicUrl);
    onUploaded(publicUrl);
  }

  return (
    <div className="flex flex-col items-center gap-1 shrink-0">
      <div className="relative w-16 h-16">
        {url ? (
          // A plain img keeps the bucket host out of next/image's remote-pattern config.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={`${displayName} avatar`}
            className="w-16 h-16 rounded-full object-cover border border-line"
          />
        ) : (
          <div className="flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-accent to-accent text-ink text-2xl font-bold">
            {initial}
          </div>
        )}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="absolute -bottom-1 -right-1 rounded-full border border-line bg-panel px-2 py-0.5 text-[10px] text-muted hover:text-ink transition-colors disabled:opacity-50"
        >
          {busy ? '…' : 'Edit'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.target.value = '';
            void handleFile(file);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-[11px] text-oxide-3 max-w-[9rem] text-center">
          {error}
        </p>
      )}
    </div>
  );
}
