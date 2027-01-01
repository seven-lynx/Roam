/**
 * Owner editing on the collection detail page (#165 10.15): remove an item,
 * rename a collection, delete a collection.
 *
 * Each mutation goes through the existing `collection` Edge Function action
 * rather than writing the table from the client, so the function's ownership
 * checks stay the single gate.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  CollectionEdit,
  CollectionItemsList,
} from '@/app/collections/[slug]/CollectionItemsClient';
import type { CollectionItem } from '@/app/collections/[slug]/types';

jest.mock('next/navigation', () => ({ useRouter: jest.fn() }));
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }));

const mockUseRouter = useRouter as jest.Mock;
const mockCreateClient = createClient as jest.Mock;

const item: CollectionItem = {
  id: 'item-1',
  added_at: '2026-12-01T00:00:00Z',
  urls: {
    id: 'url-1',
    title: 'A page worth keeping',
    original_url: 'https://example.com/article',
    description: 'What it is about',
    og_image_url: null,
    upvotes: 3,
    downvotes: 0,
  },
};

describe('CollectionItemsList', () => {
  it('renders no remove control when the viewer is not the owner', () => {
    render(<CollectionItemsList items={[item]} />);
    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it('renders the remove control when a remove handler is supplied', () => {
    render(<CollectionItemsList items={[item]} onRemove={jest.fn()} />);
    expect(screen.getByRole('button', { name: /remove/i })).toBeInTheDocument();
  });
});

describe('CollectionEdit', () => {
  let mockRefresh: jest.Mock;
  let mockPush: jest.Mock;
  let mockInvoke: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRefresh = jest.fn();
    mockPush = jest.fn();
    mockUseRouter.mockReturnValue({ refresh: mockRefresh, push: mockPush });
    mockInvoke = jest.fn();
    mockCreateClient.mockReturnValue({ functions: { invoke: mockInvoke } });
  });

  function renderEdit() {
    return render(
      <CollectionEdit
        collectionId="col-1"
        collectionName="Reading list"
        items={[item]}
      />,
    );
  }

  it('removes an item through the collection function, not the table', async () => {
    mockInvoke.mockResolvedValue({ data: { success: true }, error: null });
    const user = userEvent.setup();
    renderEdit();

    await user.click(screen.getByRole('button', { name: /remove/i }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('collection', {
        body: {
          action: 'remove_item',
          collection_id: 'col-1',
          url_id: 'url-1',
        },
      });
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('disables the row while its removal is pending, so a second click cannot fire', async () => {
    let resolve: (v: unknown) => void = () => {};
    mockInvoke.mockReturnValue(new Promise(r => { resolve = r; }));
    const user = userEvent.setup();
    renderEdit();

    const button = screen.getByRole('button', { name: /remove/i });
    await user.click(button);

    expect(button).toBeDisabled();

    resolve({ data: { success: true }, error: null });
    await waitFor(() => expect(button).not.toBeDisabled());
  });

  it('surfaces the function message when the removal is refused', async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: { context: { json: async () => ({ error: 'Collection not found' }) } },
    });
    const user = userEvent.setup();
    renderEdit();

    await user.click(screen.getByRole('button', { name: /remove/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Collection not found');
  });

  it('renames through the update action and refreshes', async () => {
    mockInvoke.mockResolvedValue({ data: { id: 'col-1' }, error: null });
    const user = userEvent.setup();
    renderEdit();

    const field = screen.getByLabelText(/collection name/i);
    await user.clear(field);
    await user.type(field, 'Reading list 2027');
    await user.click(screen.getByRole('button', { name: /save name/i }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('collection', {
        body: { action: 'update', id: 'col-1', name: 'Reading list 2027' },
      });
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('names the collection "delete" button unambiguously and asks once before deleting', async () => {
    mockInvoke.mockResolvedValue({ data: { success: true }, error: null });
    const user = userEvent.setup();
    renderEdit();

    const del = screen.getByRole('button', { name: /delete collection/i });
    await user.click(del);

    // A first press only arms the confirmation; nothing is deleted yet.
    expect(mockInvoke).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /yes, delete/i }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('collection', {
        body: { action: 'delete', id: 'col-1' },
      });
    });
    expect(mockPush).toHaveBeenCalledWith('/collections');
  });
});
