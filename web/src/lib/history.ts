export interface HistoryItem {
  id: string;
  url: string;
  title: string | null;
  description: string | null;
  ogImageUrl: string | null;
  domain: string;
  seenAt: string;
}

type RawHistoryUrl = {
  id?: string | null;
  original_url?: string | null;
  title?: string | null;
  description?: string | null;
  og_image_url?: string | null;
};

export type RawHistoryRow = {
  id?: string;
  seen_at: string;
  urls: RawHistoryUrl | RawHistoryUrl[] | null;
};

export interface HistoryDayGroup {
  key: string;
  label: string;
  items: HistoryItem[];
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function normalizeHistoryRows(rows: RawHistoryRow[] | null | undefined): HistoryItem[] {
  const items: HistoryItem[] = [];
  for (const row of rows ?? []) {
    // PostgREST returns the many-to-one `urls` embed as an object (or null), not an
    // array; handle both shapes defensively.
    const url = Array.isArray(row.urls) ? row.urls[0] ?? null : row.urls;
    if (!url || !url.original_url) continue;
    items.push({
      id: url.id ?? row.id ?? `${row.seen_at}:${url.original_url}`,
      url: url.original_url,
      title: url.title ?? null,
      description: url.description ?? null,
      ogImageUrl: url.og_image_url ?? null,
      domain: domainOf(url.original_url),
      seenAt: row.seen_at,
    });
  }
  return items;
}

export function filterHistory(items: HistoryItem[], query: string): HistoryItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter((item) =>
    (item.title ?? '').toLowerCase().includes(q) ||
    (item.description ?? '').toLowerCase().includes(q) ||
    item.domain.toLowerCase().includes(q),
  );
}

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function groupHistoryByDay(items: HistoryItem[], now: Date = new Date()): HistoryDayGroup[] {
  const todayKey = dayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = dayKey(yesterday);

  const groups: HistoryDayGroup[] = [];
  const byKey = new Map<string, HistoryDayGroup>();

  for (const item of items) {
    const date = new Date(item.seenAt);
    const valid = !Number.isNaN(date.getTime());
    const key = valid ? dayKey(date) : 'unknown';
    let group = byKey.get(key);
    if (!group) {
      let label: string;
      if (!valid) label = 'Unknown date';
      else if (key === todayKey) label = 'Today';
      else if (key === yesterdayKey) label = 'Yesterday';
      else label = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
}
