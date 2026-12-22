/**
 * Hooks expose load failures instead of returning success-shaped empty data (#165 10.21).
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AuthProvider } from '@/components/AuthProvider';
import { useProfile, useUserCategories } from '@/lib/hooks';
import { createClient } from '@/lib/supabase/client';

jest.mock('@/lib/supabase/client', () => {
  const client = {
    auth: {
      onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
    },
    from: jest.fn(),
  };
  return { createClient: jest.fn(() => client) };
});

const mockClient = createClient() as unknown as { from: jest.Mock };

function ProfileProbe() {
  const { profile, loading, error } = useProfile();
  return (
    <div data-testid="profile">
      {profile ? profile.id : 'none'}|{loading ? 'loading' : 'idle'}|{error ?? 'no-error'}
    </div>
  );
}

function CategoriesProbe() {
  const { categories, loading, error } = useUserCategories();
  return (
    <div data-testid="categories">
      {categories.join(',') || 'none'}|{loading ? 'loading' : 'idle'}|{error ?? 'no-error'}
    </div>
  );
}

const SESSION = { user: { id: 'user-1' } } as never;

function mockCategoryQuery(result: { data: unknown; error: { message: string } | null }) {
  const chain = { eq: jest.fn(() => result) };
  return { select: jest.fn(() => chain) };
}

describe('profile and category hook errors', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.from.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              single: jest.fn(() => Promise.resolve({ data: null, error: { message: 'profile read failed' } })),
            })),
          })),
        };
      }
      return mockCategoryQuery({ data: null, error: { message: 'category read failed' } });
    });
  });

  it('useProfile surfaces the profile read error', async () => {
    render(
      <AuthProvider initialSession={SESSION}>
        <ProfileProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('profile')).toHaveTextContent('none|idle|profile read failed');
    });
  });

  it('useUserCategories surfaces the category read error', async () => {
    render(
      <AuthProvider initialSession={SESSION}>
        <CategoriesProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('categories')).toHaveTextContent('none|idle|category read failed');
    });
  });
});
