/**
 * Browsing history helpers: row normalization, search and day grouping.
 */
import {
  normalizeHistoryRows,
  filterHistory,
  groupHistoryByDay,
  type HistoryItem,
} from '@/lib/history';

function localIso(year: number, month: number, day: number, hour = 12): string {
  return new Date(year, month - 1, day, hour, 0, 0).toISOString();
}

const item: HistoryItem = {
  id: 'u-1',
  url: 'https://www.example.com/a',
  title: 'Example A',
  description: 'A design article',
  ogImageUrl: null,
  domain: 'example.com',
  seenAt: localIso(2026, 12, 21, 9),
};

describe('normalizeHistoryRows', () => {
  it('normalizes an object urls embed and strips www', () => {
    const rows = normalizeHistoryRows([
      {
        seen_at: '2026-12-21T14:00:00.000Z',
        urls: {
          id: 'u-1',
          original_url: 'https://www.example.com/a',
          title: 'Example A',
          description: 'A design article',
          og_image_url: 'https://example.com/a.png',
        },
      },
    ]);

    expect(rows).toEqual([
      {
        id: 'u-1',
        url: 'https://www.example.com/a',
        title: 'Example A',
        description: 'A design article',
        ogImageUrl: 'https://example.com/a.png',
        domain: 'example.com',
        seenAt: '2026-12-21T14:00:00.000Z',
      },
    ]);
  });

  it('normalizes an array urls embed', () => {
    const rows = normalizeHistoryRows([
      {
        seen_at: '2026-12-21T14:00:00.000Z',
        urls: [{ id: 'u-2', original_url: 'https://docs.example.org/b', title: null }],
      },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'u-2',
      url: 'https://docs.example.org/b',
      title: null,
      description: null,
      ogImageUrl: null,
      domain: 'docs.example.org',
    });
  });

  it('skips rows with a null or missing URL', () => {
    const rows = normalizeHistoryRows([
      { seen_at: '2026-12-21T14:00:00.000Z', urls: null },
      { seen_at: '2026-12-21T13:00:00.000Z', urls: [] },
      { seen_at: '2026-12-21T12:00:00.000Z', urls: { id: 'u-3', original_url: null } },
    ]);

    expect(rows).toEqual([]);
  });

  it('falls back to the raw string when the URL cannot be parsed', () => {
    const rows = normalizeHistoryRows([
      { seen_at: '2026-12-21T14:00:00.000Z', urls: { id: 'u-4', original_url: 'not a url' } },
    ]);

    expect(rows[0].domain).toBe('not a url');
  });
});

describe('filterHistory', () => {
  const items: HistoryItem[] = [
    item,
    { ...item, id: 'u-2', title: 'Cooking notes', description: null, domain: 'food.example.com' },
    { ...item, id: 'u-3', title: null, description: 'A deep dive on typography', domain: 'type.example' },
  ];

  it('returns every item for an empty query', () => {
    expect(filterHistory(items, '')).toHaveLength(3);
    expect(filterHistory(items, '   ')).toHaveLength(3);
  });

  it('matches title, description and domain case-insensitively', () => {
    expect(filterHistory(items, 'DESIGN').map((i) => i.id)).toEqual(['u-1']);
    expect(filterHistory(items, 'typography').map((i) => i.id)).toEqual(['u-3']);
    expect(filterHistory(items, 'food.example').map((i) => i.id)).toEqual(['u-2']);
  });

  it('returns an empty list when nothing matches', () => {
    expect(filterHistory(items, 'no-such-term')).toEqual([]);
  });
});

describe('groupHistoryByDay', () => {
  const now = new Date(2026, 11, 21, 15, 0, 0);
  const items: HistoryItem[] = [
    { ...item, id: 'today-1', seenAt: localIso(2026, 12, 21, 14) },
    { ...item, id: 'today-2', seenAt: localIso(2026, 12, 21, 9) },
    { ...item, id: 'yesterday', seenAt: localIso(2026, 12, 20, 18) },
    { ...item, id: 'older', seenAt: localIso(2026, 12, 18, 12) },
  ];

  it('groups items by local day in input order', () => {
    const groups = groupHistoryByDay(items, now);

    expect(groups.map((g) => g.label)).toEqual([
      'Today',
      'Yesterday',
      new Date(2026, 11, 18, 12).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
    ]);
    expect(groups[0].items.map((i) => i.id)).toEqual(['today-1', 'today-2']);
    expect(groups[1].items.map((i) => i.id)).toEqual(['yesterday']);
    expect(groups[2].items.map((i) => i.id)).toEqual(['older']);
  });

  it('returns no groups for an empty list', () => {
    expect(groupHistoryByDay([], now)).toEqual([]);
  });
});
