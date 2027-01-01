'use client';

import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';
import { Avatar } from '@/components/UI';

interface FollowUser {
  id: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
}

interface FollowSectionProps {
  profileId: string;
  followerCount: number;
  followingCount: number;
  followVersion?: number;
}

type ViewMode = 'stats' | 'followers' | 'following';

export function FollowSection({ profileId, followerCount: initialFollowerCount, followingCount: initialFollowingCount, followVersion = 0 }: FollowSectionProps) {
  const supabase = createClient();
  const [viewMode, setViewMode] = useState<ViewMode>('stats');
  const [users, setUsers] = useState<FollowUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [followerCount, setFollowerCount] = useState(initialFollowerCount);
  const [followingCount, setFollowingCount] = useState(initialFollowingCount);

  // Re-fetch live counts whenever followVersion increments (after follow/unfollow)
  useEffect(() => {
    if (followVersion === 0) return;
    void (async () => {
      const [{ count: fc }, { count: ing }] = await Promise.all([
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('following_id', profileId),
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', profileId),
      ]);
      if (fc !== null) setFollowerCount(fc);
      if (ing !== null) setFollowingCount(ing);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followVersion]);

  async function showList(mode: 'followers' | 'following') {
    if (viewMode === mode) {
      setViewMode('stats');
      return;
    }

    setViewMode(mode);
    setLoading(true);

    const filterColumn = mode === 'followers' ? 'following_id' : 'follower_id';
    const selectColumn = mode === 'followers' ? 'follower_id' : 'following_id';

    const { data: followRows } = await supabase
      .from('follows')
      .select(selectColumn)
      .eq(filterColumn, profileId)
      .order('created_at', { ascending: false });

    const userIds = (followRows ?? []).map((r: Record<string, string>) => r[selectColumn]).filter(Boolean);

    if (userIds.length === 0) {
      setUsers([]);
      setLoading(false);
      return;
    }

    const { data: profileRows } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_url')
      .in('id', userIds);

    setUsers((profileRows ?? []) as FollowUser[]);
    setLoading(false);
  }

  return (
    <div>
      {viewMode === 'stats' && (
        <div className="flex items-center gap-6 text-sm">
          <button
            onClick={() => showList('followers')}
            className="text-center hover:opacity-70 transition-opacity"
          >
            <p className="font-semibold text-ink">{followerCount}</p>
            <p className="text-muted">followers</p>
          </button>
          <button
            onClick={() => showList('following')}
            className="text-center hover:opacity-70 transition-opacity"
          >
            <p className="font-semibold text-ink">{followingCount}</p>
            <p className="text-muted">following</p>
          </button>
        </div>
      )}

      {(viewMode === 'followers' || viewMode === 'following') && (
        <div>
          <div className="flex items-center gap-2 mb-4">
            <button
              onClick={() => setViewMode('stats')}
              className="text-sm text-muted hover:text-ink hover:text-s => s >= 800 ? 'ink' : 'muted' transition-colors"
            >
              ← Back
            </button>
            <h3 className="text-base font-semibold text-ink">
              {viewMode === 'followers' ? 'Followers' : 'Following'}
            </h3>
          </div>

          {loading ? (
            <p className="py-4 text-sm text-muted text-center">Loading…</p>
          ) : users.length === 0 ? (
            <p className="py-4 text-sm text-muted text-center">
              {viewMode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-line divide-line">
              {users.map((user) => (
                <li key={user.id}>
                  <Link
                    href={`/u/${user.username}`}
                    className="flex items-center gap-3 px-1 py-3 hover:bg-panel-2 rounded-lg transition-colors"
                  >
                    <Avatar name={user.display_name || user.username} seed={user.id} url={user.avatar_url} size="md" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink truncate">
                        {user.display_name || user.username}
                      </p>
                      <p className="text-xs text-muted truncate">@{user.username}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}