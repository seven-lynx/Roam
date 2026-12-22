'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { filterHistory, groupHistoryByDay, type HistoryItem } from '@/lib/history';

interface Props {
  username: string;
  items: HistoryItem[];
}

export function HistoryList({ username, items }: Props) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => filterHistory(items, query), [items, query]);
  const groups = useMemo(() => groupHistoryByDay(filtered), [filtered]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href={`/u/${username}`}
          className="text-xs text-muted hover:text-ink transition-colors"
        >
          &larr; Back to profile
        </Link>
        <h1 className="mt-3 text-2xl font-bold text-ink">Browsing history</h1>
        <p className="mt-1 text-sm text-muted">
          {items.length} URL{items.length === 1 ? '' : 's'} you were served in the last 30 days.
        </p>
      </div>

      {items.length > 0 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search history..."
          aria-label="Search history"
          className="w-full rounded-lg border border-line px-4 py-2.5 text-sm bg-panel text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line"
        />
      )}

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-sm text-muted">No browsing history yet.</p>
          <p className="text-xs text-muted max-w-sm">
            URLs you are served in the extension or Android app appear here for 30 days.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted">
          No history matches &ldquo;{query.trim()}&rdquo;.
        </p>
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map((group) => (
            <section key={group.key}>
              <h2 className="text-sm font-semibold text-ink mb-2">{group.label}</h2>
              <ul className="flex flex-col gap-2">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 rounded-xl border border-line px-4 py-3 hover:bg-panel-2 transition-colors"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{item.title || item.url}</p>
                        <p className="text-xs text-muted truncate">
                          {item.domain} &middot; {formatSeenAt(item.seenAt)}
                        </p>
                      </div>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function formatSeenAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
