/**
 * Collections browser: search and sort on the public collections page (#165 10.19).
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { CollectionsBrowser, type PublicCollection } from '@/app/collections/CollectionsBrowser';

const COLLECTIONS: PublicCollection[] = [
  { id: '1', name: 'Alpha', slug: 'alpha', createdAt: '2026-01-01T00:00:00Z', ownerName: 'alice', itemCount: 2 },
  { id: '2', name: 'Beta', slug: 'beta', createdAt: '2026-03-01T00:00:00Z', ownerName: 'bob', itemCount: 5 },
  { id: '3', name: 'Gamma', slug: 'gamma', createdAt: '2026-02-01T00:00:00Z', ownerName: 'alice', itemCount: 1 },
];

function cardNames(): string[] {
  return screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
}

describe('CollectionsBrowser', () => {
  it('defaults to newest first', () => {
    render(<CollectionsBrowser collections={COLLECTIONS} />);
    expect(cardNames()).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  it('filters by collection name or owner', async () => {
    const user = userEvent.setup();
    render(<CollectionsBrowser collections={COLLECTIONS} />);

    await user.type(screen.getByRole('textbox', { name: 'Search collections' }), 'alice');
    expect(cardNames()).toEqual(['Gamma', 'Alpha']);

    await user.clear(screen.getByRole('textbox', { name: 'Search collections' }));
    await user.type(screen.getByRole('textbox', { name: 'Search collections' }), 'beta');
    expect(cardNames()).toEqual(['Beta']);
  });

  it('offers a way out when nothing matches', async () => {
    const user = userEvent.setup();
    render(<CollectionsBrowser collections={COLLECTIONS} />);

    await user.type(screen.getByRole('textbox', { name: 'Search collections' }), 'zzz');
    expect(screen.getByText('No collections match your search.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(cardNames()).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  it('sorts by size, name and oldest', async () => {
    const user = userEvent.setup();
    render(<CollectionsBrowser collections={COLLECTIONS} />);
    const select = screen.getByRole('combobox', { name: 'Sort collections' });

    await user.selectOptions(select, 'size');
    expect(cardNames()).toEqual(['Beta', 'Alpha', 'Gamma']);

    await user.selectOptions(select, 'name');
    expect(cardNames()).toEqual(['Alpha', 'Beta', 'Gamma']);

    await user.selectOptions(select, 'oldest');
    expect(cardNames()).toEqual(['Alpha', 'Gamma', 'Beta']);
  });
});
