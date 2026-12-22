/**
 * History entry links: owner sees the link on the profile and own public profile;
 * other viewers never see it.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PublicProfileHeader } from '@/app/u/[username]/PublicProfileHeader';
import { ProfileClient } from '@/app/profile/ProfileClient';

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => ({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null } }) },
    from: jest.fn(),
  })),
}));
jest.mock('@/components/UsernamePrompt', () => ({ UsernamePrompt: () => null }));
jest.mock('@/app/profile/CollectionsManager', () => ({ CollectionsManager: () => null }));
jest.mock('@/app/profile/SavedUrlsManager', () => ({ SavedUrlsManager: () => null }));
jest.mock('@/components/InterestPicker', () => ({ InterestPicker: () => null }));
jest.mock('@/components/badges/LevelProgress', () => ({ LevelProgress: () => null }));
jest.mock('@/components/badges/BadgeDisplay', () => ({ BadgeDisplay: () => null }));
jest.mock('@/components/badges/BadgeUnlockToast', () => ({
  BadgeUnlockProvider: ({ children }: { children: React.ReactNode }) => children,
  useBadgeUnlock: () => ({ enqueue: jest.fn() }),
}));
jest.mock('@/app/profile/FollowList', () => ({ FollowList: () => null }));

function renderPublicHeader(viewer: { id: string } | null) {
  return render(
    <PublicProfileHeader
      profile={{ id: 'user-1', username: 'alice', display_name: 'Alice' }}
      viewer={viewer}
      initialStatus="none"
      followerCount={0}
      followingCount={0}
    />,
  );
}

describe('PublicProfileHeader history link', () => {
  it('shows the History link to the owner', () => {
    renderPublicHeader({ id: 'user-1' });

    const link = screen.getByRole('link', { name: 'History' });
    expect(link).toHaveAttribute('href', '/u/alice/history');
  });

  it('hides the History link from other viewers', async () => {
    renderPublicHeader({ id: 'user-2' });

    await waitFor(() => {
      expect(screen.getByText(/Log in to follow|Follow/)).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument();
  });

  it('hides the History link from anonymous visitors', () => {
    renderPublicHeader(null);

    expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument();
  });
});

describe('ProfileClient history link', () => {
  it('links the signed-in user to their browsing history', () => {
    render(
      <ProfileClient
        userId="user-1"
        email="alice@example.com"
        profile={{ id: 'user-1', username: 'alice', bio: null, avatar_url: null, is_public: true, xp_total: 0, level: 1, streak_days: 0, max_streak: 0, badge_count: 0 }}
        allCategories={[]}
        allSubcategories={[]}
        initialCategoryIds={[]}
        initialTopicIds={[]}
        initialMode="pillars"
        initialCollections={[]}
        initialSavedUrls={[]}
        initialBadges={[]}
        followerCount={0}
        followingCount={0}
      />,
    );

    const link = screen.getByRole('link', { name: 'History' });
    expect(link).toHaveAttribute('href', '/u/alice/history');
  });
});
