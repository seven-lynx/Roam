'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

export interface PublicCollection {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  ownerName: string | null;
  itemCount: number;
}

type SortKey = 'newest' | 'oldest' | 'name' | 'size';

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

export function CollectionsBrowser({ collections }: { collections: PublicCollection[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? collections.filter((col) =>
          col.name.toLowerCase().includes(q) ||
          (col.ownerName ?? '').toLowerCase().includes(q))
      : collections;

    return [...filtered].sort((a, b) => {
      switch (sort) {
        case 'oldest':
          return a.createdAt.localeCompare(b.createdAt) || compareNames(a.name, b.name);
        case 'name':
          return compareNames(a.name, b.name);
        case 'size':
          return b.itemCount - a.itemCount || compareNames(a.name, b.name);
        default:
          return b.createdAt.localeCompare(a.createdAt) || compareNames(a.name, b.name);
      }
    });
  }, [collections, query, sort]);

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search collections"
          placeholder="Search collections by name or owner…"
          className="flex-1 rounded-lg border border-line px-3 py-2 text-sm bg-panel text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label="Sort collections"
          className="rounded-lg border border-line px-3 py-2 text-sm bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A–Z</option>
          <option value="size">Largest first</option>
        </select>
      </div>

      {visible.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((col) => (
            <Link
              key={col.id}
              href={`/collections/${col.slug}`}
              className="flex flex-col justify-between rounded-xl border border-line p-5 hover:bg-panel-2 transition-colors group"
            >
              <div>
                <h2 className="text-base font-semibold text-ink group-hover:underline">
                  {col.name}
                </h2>
                {col.ownerName && (
                  <p className="text-xs text-muted mt-1">by {col.ownerName}</p>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 mt-3">
                <p className="text-xs text-muted">
                  {new Date(col.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short' })}
                </p>
                <p className="text-xs text-muted">
                  {col.itemCount} {col.itemCount === 1 ? 'site' : 'sites'}
                </p>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="text-sm text-muted">No collections match your search.</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-xs text-ink underline hover:no-underline"
          >
            Clear search
          </button>
        </div>
      )}
    </>
  );
}
