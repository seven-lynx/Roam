/**
 * Owner add-URL form on the collection detail page (#165 10.14).
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { CollectionAddUrl } from '@/app/collections/[slug]/CollectionAddUrl';
import { normalizeUrl } from '@/lib/url-utils';

jest.mock('next/navigation', () => ({ useRouter: jest.fn() }));
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }));

const mockUseRouter = useRouter as jest.Mock;
const mockCreateClient = createClient as jest.Mock;

describe('normalizeUrl', () => {
  it('matches the backend canonical URL shape', () => {
    expect(normalizeUrl('http://www.Example.com/Path/?utm_source=x&ref=y#top'))
      .toBe('https://example.com/Path');
  });

  it('rejects non-http URLs and junk', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
});

describe('CollectionAddUrl', () => {
  let mockRefresh: jest.Mock;
  let mockMaybeSingle: jest.Mock;
  let mockMaybeEq: jest.Mock;
  let mockFrom: jest.Mock;
  let mockInvoke: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRefresh = jest.fn();
    mockUseRouter.mockReturnValue({ refresh: mockRefresh });
    mockMaybeSingle = jest.fn();
    const maybeChain = { maybeSingle: mockMaybeSingle };
    mockMaybeEq = jest.fn(() => maybeChain);
    const firstEq = jest.fn(() => ({ eq: mockMaybeEq }));
    const select = jest.fn(() => ({ eq: firstEq }));
    mockFrom = jest.fn(() => ({ select }));
    mockInvoke = jest.fn();
    mockCreateClient.mockReturnValue({
      from: mockFrom,
      functions: { invoke: mockInvoke },
    });
  });

  it('rejects a value that is not a URL without querying', async () => {
    const user = userEvent.setup();
    render(<CollectionAddUrl collectionId="col-1" />);

    await user.type(screen.getByLabelText('URL to add'), 'not a url');
    await user.click(screen.getByRole('button', { name: 'Add URL' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid http(s) URL.');
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('adds an approved catalog URL to the collection', async () => {
    const user = userEvent.setup();
    mockMaybeSingle.mockResolvedValue({ data: { id: 'url-1' }, error: null });
    mockInvoke.mockResolvedValue({ data: { success: true }, error: null });
    render(<CollectionAddUrl collectionId="col-1" />);

    await user.type(
      screen.getByLabelText('URL to add'),
      'https://www.Example.com/article/?utm_source=feed#top',
    );
    await user.click(screen.getByRole('button', { name: 'Add URL' }));

    await waitFor(() => {
      expect(screen.getByText('Added to this collection.')).toBeInTheDocument();
    });
    expect(mockFrom).toHaveBeenCalledWith('urls');
    expect(mockMaybeEq).toHaveBeenCalledWith('approved', true);
    expect(mockInvoke).toHaveBeenCalledWith('collection', {
      body: { action: 'add_item', collection_id: 'col-1', url_id: 'url-1' },
    });
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByLabelText('URL to add')).toHaveValue('');
  });

  it('points a missing catalog page at submit', async () => {
    const user = userEvent.setup();
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    render(<CollectionAddUrl collectionId="col-1" />);

    await user.type(screen.getByLabelText('URL to add'), 'https://unknown.example/page');
    await user.click(screen.getByRole('button', { name: 'Add URL' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/not in the Roam catalog/);
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('surfaces the edge-function error body', async () => {
    const user = userEvent.setup();
    mockMaybeSingle.mockResolvedValue({ data: { id: 'url-1' }, error: null });
    mockInvoke.mockResolvedValue({
      data: null,
      error: {
        context: {
          json: async () => ({ error: 'Collection limit reached (200 items)' }),
        },
      },
    });
    render(<CollectionAddUrl collectionId="col-1" />);

    await user.type(screen.getByLabelText('URL to add'), 'https://example.com/page');
    await user.click(screen.getByRole('button', { name: 'Add URL' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Collection limit reached (200 items)');
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
