/**
 * Owner-only browsing history page: server guard, query shape, and HistoryList rendering.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import HistoryPage from '@/app/u/[username]/history/page';

jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }));
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

import { createClient } from '@/lib/supabase/server';
import { redirect, notFound } from 'next/navigation';

const mockedCreateClient = createClient as unknown as jest.Mock;
const mockedRedirect = redirect as unknown as jest.Mock;
const mockedNotFound = notFound as unknown as jest.Mock;

type Row = {
  seen_at: string;
  urls: {
    id: string;
    original_url: string;
    title: string | null;
    description: string | null;
    og_image_url: string | null;
  } | null;
};

function localIso(daysAgo: number, hour = 12): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function makeRows(): Row[] {
  return [
    {
      seen_at: localIso(0, 14),
      urls: {
        id: 'url-1',
        original_url: 'https://www.example.com/design',
        title: 'Design Systems',
        description: 'A guide',
        og_image_url: null,
      },
    },
    {
      seen_at: localIso(1, 10),
      urls: {
        id: 'url-2',
        original_url: 'https://cooking.example.org/pasta',
        title: 'Cooking Notes',
        description: null,
        og_image_url: null,
      },
    },
  ];
}

function makeClient(opts: { user: { id: string } | null; profile: { id: string } | null; rows?: Row[] }) {
  const seenLimit = jest.fn().mockResolvedValue({ data: opts.rows ?? [], error: null });
  const seenOrder = jest.fn(() => ({ limit: seenLimit }));
  const seenEq = jest.fn(() => ({ order: seenOrder }));
  const seenSelect = jest.fn(() => ({ eq: seenEq }));
  const profileMaybeSingle = jest.fn().mockResolvedValue({ data: opts.profile, error: null });
  const profileEq = jest.fn(() => ({ maybeSingle: profileMaybeSingle }));
  const profileSelect = jest.fn(() => ({ eq: profileEq }));
  const from = jest.fn((table: string) => {
    if (table === 'profiles') return { select: profileSelect };
    if (table === 'seen_urls') return { select: seenSelect };
    throw new Error(`unexpected table ${table}`);
  });
  const auth = {
    getUser: jest.fn().mockResolvedValue({ data: { user: opts.user }, error: null }),
  };
  return {
    client: { from, auth },
    from,
    seenSelect,
    seenEq,
    seenOrder,
    seenLimit,
  };
}

function renderPage(username = 'alice') {
  return HistoryPage({ params: Promise.resolve({ username }) });
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('HistoryPage owner guard', () => {
  it('redirects an anonymous visitor to sign in', async () => {
    const fake = makeClient({ user: null, profile: null });
    mockedCreateClient.mockReturnValue(fake.client);

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT:/join?mode=signin');
    expect(mockedRedirect).toHaveBeenCalledWith('/join?mode=signin');
    expect(fake.from).not.toHaveBeenCalledWith('seen_urls');
  });

  it('returns not-found when the username belongs to another user', async () => {
    const fake = makeClient({ user: { id: 'user-1' }, profile: { id: 'user-2' } });
    mockedCreateClient.mockReturnValue(fake.client);

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockedNotFound).toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalledWith('seen_urls');
  });

  it('returns not-found when the username does not exist', async () => {
    const fake = makeClient({ user: { id: 'user-1' }, profile: null });
    mockedCreateClient.mockReturnValue(fake.client);

    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(fake.from).not.toHaveBeenCalledWith('seen_urls');
  });
});

describe('HistoryPage owner view', () => {
  it('queries seen_urls for the owner and renders grouped history', async () => {
    const fake = makeClient({ user: { id: 'user-1' }, profile: { id: 'user-1' }, rows: makeRows() });
    mockedCreateClient.mockReturnValue(fake.client);

    const ui = await renderPage();
    render(ui);

    expect(fake.seenSelect).toHaveBeenCalledWith(
      'seen_at, urls(id, original_url, title, description, og_image_url)',
    );
    expect(fake.seenEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(fake.seenOrder).toHaveBeenCalledWith('seen_at', { ascending: false });
    expect(fake.seenLimit).toHaveBeenCalledWith(200);

    expect(screen.getByRole('heading', { name: 'Browsing history' })).toBeInTheDocument();
    expect(screen.getByText('2 URLs you were served in the last 30 days.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Design Systems/ })).toHaveAttribute(
      'href',
      'https://www.example.com/design',
    );
    expect(screen.getByText(/example\.com/)).toBeInTheDocument();
    expect(screen.getByText('Cooking Notes')).toBeInTheDocument();
  });

  it('filters the list with the search field and shows a no-matches state', async () => {
    const fake = makeClient({ user: { id: 'user-1' }, profile: { id: 'user-1' }, rows: makeRows() });
    mockedCreateClient.mockReturnValue(fake.client);

    render(await renderPage());

    const search = screen.getByRole('searchbox', { name: 'Search history' });
    await userEvent.type(search, 'cooking');

    expect(screen.getByText('Cooking Notes')).toBeInTheDocument();
    expect(screen.queryByText('Design Systems')).not.toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, 'nothing-matches');
    await waitFor(() => {
      expect(screen.getByText(/No history matches/)).toBeInTheDocument();
    });
  });

  it('shows the empty state when the owner has no served URLs', async () => {
    const fake = makeClient({ user: { id: 'user-1' }, profile: { id: 'user-1' }, rows: [] });
    mockedCreateClient.mockReturnValue(fake.client);

    render(await renderPage());

    expect(screen.getByText('No browsing history yet.')).toBeInTheDocument();
    expect(screen.getByText(/appear here for 30 days/)).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });
});
