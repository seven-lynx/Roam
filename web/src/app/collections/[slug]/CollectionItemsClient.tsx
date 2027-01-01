'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShareUrlButton } from '@/components/ShareUrlButton';
import { createClient } from '@/lib/supabase/client';
import { invokeErrorMessage } from './errors';
import type { CollectionItem } from './types';

export function CollectionItemsHeader({
  name,
  itemCount,
  owner,
}: {
  name: string;
  itemCount: number;
  owner: { username: string; display_name: string } | null;
}) {
  return (
    <div>
      <h1 className="text-2xl font-bold text-ink">{name}</h1>
      <p className="mt-1 text-sm text-muted">
        {itemCount} website{itemCount !== 1 ? 's' : ''}{owner && (
          <>
            {' · by '}
            <Link
              href={`/u/${owner.username}`}
              className="hover:text-ink transition-colors"
            >
              {owner.display_name || owner.username}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

export function CollectionItemsList({
  items,
  onRemove,
  removingId,
}: {
  items: CollectionItem[];
  onRemove?: (item: CollectionItem) => void;
  removingId?: string | null;
}) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map(item => {
        const url = item.urls;
        if (!url) return null;
        const domain = (() => {
          try { return new URL(url.original_url).hostname.replace(/^www\./, ''); }
          catch { return url.original_url; }
        })();
        return (
          <li key={item.id} className="flex gap-3 group">
            <a
              href={url.original_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 flex gap-3 px-4 py-3 rounded-lg border border-line hover:bg-panel-2 transition-colors"
            >
              {url.og_image_url && (
                // eslint-disable-next-line @next/next/no-img-element -- external OG images cannot use next/image
                <img
                  src={url.og_image_url}
                  alt=""
                  loading="lazy"
                  className="w-14 h-14 rounded-lg object-cover bg-panel-2 shrink-0"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              )}
              <div className="flex flex-col gap-1 min-w-0 flex-1">
                <span className="text-sm font-medium text-ink group-hover:underline truncate">
                  {url.title || url.original_url}
                </span>
                {url.description && (
                  <span className="text-xs text-muted line-clamp-2">{url.description}</span>
                )}
                <span className="text-xs text-muted flex items-center gap-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- favicons are 14x14 and don't benefit from next/image */}
                  <img
                    src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
                    alt=""
                    width={14}
                    height={14}
                    className="shrink-0"
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                  {domain}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0 text-xs text-muted">
                <span className="text-ok">↑</span>
                <span>{url.upvotes}</span>
              </div>
            </a>
            <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
              <ShareUrlButton
                urlId={url.id}
                urlTitle={url.title || url.original_url}
                className="text-xs"
              />
              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(item)}
                  disabled={removingId === item.id}
                  aria-label={`Remove ${url.title || url.original_url} from this collection`}
                  className="text-xs px-2 py-1 rounded-lg border border-line text-muted hover:text-danger hover:border-danger disabled:opacity-50 transition-colors"
                >
                  {removingId === item.id ? 'Removing...' : 'Remove'}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function CollectionItemsEmpty() {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <p className="text-sm text-muted">This collection is empty yet.</p>
      <p className="text-xs text-muted">
        Browse the web and save URLs to this collection to get started.
      </p>
    </div>
  );
}

/**
 * The owner-only editing surface for a collection: remove an item, rename the
 * collection, delete it. Every edit goes through the `collection` Edge
 * Function action so its ownership check stays the single gate - the client
 * never writes `collections` or `collection_items` directly (#165 10.15).
 */
export function CollectionEdit({
  collectionId,
  collectionName,
  items,
}: {
  collectionId: string;
  collectionName: string;
  items: CollectionItem[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const [name, setName] = useState(collectionName);
  const [savingName, setSavingName] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function invoke(body: Record<string, unknown>, fallback: string) {
    const { data, error: invokeError } = await supabase.functions.invoke('collection', { body });
    if (invokeError) {
      setError(await invokeErrorMessage(invokeError, fallback));
      return false;
    }
    if (data?.error) {
      setError(data.error);
      return false;
    }
    return true;
  }

  async function handleRemove(item: CollectionItem) {
    const urlId = item.urls?.id;
    if (!urlId) return;
    setError(null);
    setRemovingId(item.id);
    try {
      const ok = await invoke(
        { action: 'remove_item', collection_id: collectionId, url_id: urlId },
        'Could not remove that page.',
      );
      if (ok) router.refresh();
    } finally {
      setRemovingId(null);
    }
  }

  async function handleRename(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSavingName(true);
    try {
      const ok = await invoke(
        { action: 'update', id: collectionId, name },
        'Could not rename this collection.',
      );
      if (ok) router.refresh();
    } finally {
      setSavingName(false);
    }
  }

  async function handleDelete() {
    setError(null);
    setDeleting(true);
    try {
      const ok = await invoke({ action: 'delete', id: collectionId }, 'Could not delete this collection.');
      if (ok) {
        router.push('/collections');
        router.refresh();
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="rounded-xl border border-line p-4 flex flex-col gap-4">
      <form onSubmit={handleRename} className="flex flex-col gap-2">
        <label htmlFor="collection-name" className="text-sm font-medium text-ink">
          Collection name
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="collection-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={savingName}
            className="flex-1 rounded-lg border border-line px-3 py-2 text-sm bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line"
          />
          <button
            type="submit"
            disabled={savingName || !name.trim() || name === collectionName}
            className="shrink-0 bg-panel-2 text-ink px-4 py-2 rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {savingName ? 'Saving...' : 'Save name'}
          </button>
        </div>
      </form>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        {confirmingDelete ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted flex-1">
              Delete this collection and its {items.length} saved page
              {items.length !== 1 ? 's' : ''}? The pages stay in the catalog.
            </p>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="text-xs px-3 py-1.5 rounded-lg border border-danger text-danger hover:bg-danger hover:text-screen disabled:opacity-50 transition-colors"
            >
              {deleting ? 'Deleting...' : 'Yes, delete'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              disabled={deleting}
              className="text-xs px-3 py-1.5 rounded-lg border border-line text-muted hover:text-ink transition-colors"
            >
              Keep it
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <p className="text-xs text-muted flex-1">
              Deleting the collection does not remove its pages from the Roam catalog.
            </p>
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="shrink-0 text-xs px-3 py-1.5 rounded-lg border border-line text-muted hover:text-danger hover:border-danger transition-colors"
            >
              Delete collection
            </button>
          </div>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-danger">{error}</p>}

      {items.length > 0 ? (
        <CollectionItemsList items={items} onRemove={handleRemove} removingId={removingId} />
      ) : (
        <CollectionItemsEmpty />
      )}
    </div>
  );
}