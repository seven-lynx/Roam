'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { normalizeUrl } from '@/lib/url-utils';

type FnHttpError = { context?: Response };

async function invokeErrorMessage(err: unknown): Promise<string> {
  const ctx = (err as FnHttpError).context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = (await ctx.json()) as { error?: string; message?: string };
      return body.error ?? body.message ?? 'Could not add the URL.';
    } catch {
      // Non-JSON error body; fall through to the generic message.
    }
  }
  return err instanceof Error ? err.message : 'Could not add the URL.';
}

/**
 * Owner-only form on the collection detail page: add a URL that already
 * exists in the Roam catalog to this collection.
 */
export function CollectionAddUrl({ collectionId }: { collectionId: string }) {
  const supabase = createClient();
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setAdded(false);

    const normalized = normalizeUrl(url);
    if (!normalized) {
      setError('Enter a valid http(s) URL.');
      return;
    }

    setAdding(true);
    try {
      const { data: existing, error: lookupError } = await supabase
        .from('urls')
        .select('id')
        .eq('url', normalized)
        .eq('approved', true)
        .maybeSingle();

      if (lookupError) {
        setError(lookupError.message);
        return;
      }
      if (!existing) {
        setError('That page is not in the Roam catalog yet. Submit it first, then add it here.');
        return;
      }

      const { data: result, error: invokeError } = await supabase.functions.invoke('collection', {
        body: { action: 'add_item', collection_id: collectionId, url_id: existing.id },
      });

      if (invokeError) {
        setError(await invokeErrorMessage(invokeError));
        return;
      }
      if (result?.error) {
        setError(result.error);
        return;
      }

      setUrl('');
      setAdded(true);
      router.refresh();
    } finally {
      setAdding(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-line p-4 flex flex-col gap-2">
      <label htmlFor="collection-add-url" className="text-sm font-medium text-ink">
        Add a URL to this collection
      </label>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          id="collection-add-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/article"
          aria-label="URL to add"
          inputMode="url"
          disabled={adding}
          className="flex-1 rounded-lg border border-line px-3 py-2 text-sm bg-panel text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line"
        />
        <button
          type="submit"
          disabled={adding || !url.trim()}
          className="shrink-0 bg-panel-2 text-ink px-4 py-2 rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
        >
          {adding ? 'Adding...' : 'Add URL'}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {added && <p className="text-xs text-ok">Added to this collection.</p>}
    </form>
  );
}
