'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/lib/hooks';
import { Toast } from '@/components/UI';
import { UsernamePrompt } from '@/components/UsernamePrompt';
import { CollectionsManager } from './CollectionsManager';
import type { CollectionRow } from './CollectionsManager';
import { SavedUrlsManager } from './SavedUrlsManager';
import type { SavedUrlRow } from './SavedUrlsManager';
import { InterestPicker } from '@/components/InterestPicker';
import type { Subcategory } from '@/components/InterestPicker';
import { saveUserInterests, selectAllCategories, type InterestMode } from '@/lib/interests';
import { LevelProgress } from '@/components/badges/LevelProgress';
import { BadgeDisplay } from '@/components/badges/BadgeDisplay';
import type { BadgeData } from '@/components/badges/BadgeDisplay';
import { BadgeUnlockProvider, useBadgeUnlock } from '@/components/badges/BadgeUnlockToast';
import { FollowList } from './FollowList';

type Category = { id: string; label: string; emoji: string };
export type Profile = {
  id: string;
  username: string | null;
  email?: string;
  bio?: string | null;
  avatar_url?: string | null;
  is_public?: boolean;
  xp_total?: number;
  level?: number;
  streak_days?: number;
  max_streak?: number;
  badge_count?: number;
} | null;

interface ProfileClientProps {
  userId: string;
  email: string;
  profile: Profile;
  allCategories: Category[];
  allSubcategories: Subcategory[];
  initialCategoryIds: string[];
  initialTopicIds: string[];
  /** Persisted mode from `user_settings.interest_mode` (issue #121). */
  initialMode: InterestMode;
  initialCollections: CollectionRow[];
  initialSavedUrls: SavedUrlRow[];
  initialBadges?: Record<string, unknown>[];
  followerCount: number;
  followingCount: number;
}

type Tab = 'collections' | 'saved' | 'badges' | 'following' | 'about';

export function ProfileClient({ userId, email, profile, allCategories, allSubcategories, initialCategoryIds, initialTopicIds, initialMode, initialCollections, initialSavedUrls, initialBadges, followerCount, followingCount }: ProfileClientProps) {
  const supabase = createClient();

  const [activeTab, setActiveTab] = useState<Tab>('collections');

  // Profile privacy
  const [isPublic, setIsPublic] = useState(profile?.is_public ?? true);
  const [privacyLoading, setPrivacyLoading] = useState(false);

  // Toast for copy confirmation
  const { toast, showToast, dismiss } = useToast();

  // Bio editing
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [editingBio, setEditingBio] = useState(false);
  const [bioLoading, setBioLoading] = useState(false);

  // Interest selection. The mode is persisted in `user_settings` (issue #121) and
  // comes in with the server render — it is never inferred from row shape, so a
  // stray topic row can no longer flip the whole picker into topics mode.
  const [interestMode, setInterestMode] = useState<InterestMode>(initialMode);
  const [selectedPillars, setSelectedPillars] = useState<Set<string>>(new Set(initialCategoryIds));
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(new Set(initialTopicIds));
  const [interestsDirty, setInterestsDirty] = useState(false);
  const [interestsSaving, setInterestsSaving] = useState(false);
  const [interestsSaved, setInterestsSaved] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const badges: BadgeData[] = (initialBadges ?? []).map((b: Record<string, unknown>) => ({
    id: b.id as string,
    slug: b.slug as string,
    name: b.name as string,
    description: b.description as string,
    icon: b.icon as string,
    category: b.category as string,
    tier: b.tier as number,
    required_count: b.required_count as number | null,
    is_unlocked: b.is_unlocked as boolean,
    unlocked_at: b.unlocked_at as string | null,
    progress_current: b.progress_current as number,
    is_hidden: b.is_hidden as boolean,
    is_gift_only: b.is_gift_only as boolean,
    xp_reward: b.xp_reward as number,
    parent_badge_slug: b.parent_badge_slug as string | null,
    granted_by: b.granted_by as string | null,
  }));

  const unlockedCount = badges.filter(b => b.is_unlocked).length;

  async function saveBio() {
    setBioLoading(true);
    const { error: err } = await supabase.from('profiles').update({ bio }).eq('id', userId);
    setBioLoading(false);
    if (err) { setError(err.message); return; }
    setEditingBio(false);
  }

  function handlePillarToggle(id: string) {
    setSelectedPillars((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); }
      return next;
    });
    setInterestsDirty(true);
    setInterestsSaved(false);
  }

  function handleTopicToggle(id: string) {
    setSelectedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); }
      return next;
    });
    setInterestsDirty(true);
    setInterestsSaved(false);
  }

  function handleModeChange(next: InterestMode) {
    setInterestMode(next);
    if (next === 'topics') setSelectedPillars(new Set());
    else setSelectedTopics(new Set());
    setInterestsDirty(true);
    setInterestsSaved(false);
  }

  /** "Everything" as a first-class choice: all categories, or all topics. */
  function handleSelectAll() {
    if (interestMode === 'pillars') setSelectedPillars(selectAllCategories(allCategories));
    else setSelectedTopics(new Set(allSubcategories.map((s) => s.id)));
    setInterestsDirty(true);
    setInterestsSaved(false);
  }

  const interestTotal =
    interestMode === 'pillars' ? allCategories.length : allSubcategories.length;
  const interestSelected =
    interestMode === 'pillars' ? selectedPillars.size : selectedTopics.size;

  async function saveInterests() {
    setInterestsSaving(true);
    setError(null);
    try {
      // One RPC: the mode and the rows land in the same transaction, so a failed
      // save can no longer strip the user down to zero or partial rows.
      await saveUserInterests(supabase, interestMode, selectedPillars, selectedTopics);
      setInterestsDirty(false);
      setInterestsSaved(true);
      setTimeout(() => setInterestsSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setInterestsSaving(false);
    }
  }

  async function togglePrivacy() {
    setPrivacyLoading(true);
    setError(null);
    const { error: err } = await supabase.from('profiles').update({ is_public: !isPublic }).eq('id', userId);
    setPrivacyLoading(false);
    if (err) { setError(err.message); return; }
    setIsPublic(prev => !prev);
  }

  function copyProfileLink() {
    const username = profile?.username;
    if (!username) return;
    void navigator.clipboard.writeText(`https://roamtheweb.app/u/${username}`);
    showToast('Profile link copied to clipboard', 'success');
  }

  const initial = email[0]?.toUpperCase() ?? '?';
  const displayName = profile?.username ?? email;

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'collections', label: 'Collections', count: initialCollections.length },
    { key: 'saved', label: 'Saved', count: initialSavedUrls.length },
    { key: 'badges', label: 'Badges', count: unlockedCount },
    { key: 'following', label: 'Following', count: followingCount + followerCount },
    { key: 'about', label: 'About' },
  ];

  // Recently-unlocked badge detection: toast badges unlocked in the last 5 minutes
  // Wrapped in BadgeUnlockProvider so useBadgeUnlock has context access
  const badgeStableKey = badges.map(b => b.id + (b.is_unlocked ? '1' : '0')).join(',');

  return (
    <BadgeUnlockProvider>
    <RecentlyUnlockedToaster badges={badges} stableKey={badgeStableKey} />
    <div className="min-h-full bg-screen">
      {/* Username gate for new OAuth users */}
      {!profile?.username && <UsernamePrompt />}

      <div className="max-w-2xl mx-auto px-6 py-12 flex flex-col gap-8">
        {/* ── Level Progress Card ──────────────────────── */}
        <LevelProgress
          level={profile?.level ?? 1}
          xpTotal={profile?.xp_total ?? 0}
          streakDays={profile?.streak_days ?? 0}
          maxStreak={profile?.max_streak ?? 0}
          badgeCount={unlockedCount}
        />

        {/* ── Profile Header Card ──────────────────────── */}
        <div className="rounded-2xl border border-line p-6 flex flex-col sm:flex-row items-start gap-5">
          {/* Avatar */}
          <div className="flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-accent to-accent text-ink text-2xl font-bold shrink-0">
            {initial}
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-bold text-ink">
              {displayName}
            </h1>
            {profile?.username && (
              <p className="text-sm text-muted">@{profile.username}</p>
            )}
            {bio && !editingBio && (
              <p className="text-sm text-muted mt-2 line-clamp-2">{bio}</p>
            )}

            {/* Stats row */}
            <div className="flex items-center gap-4 mt-4">
              <div className="text-center">
                <div className="text-lg font-bold text-ink tabular-nums">{initialCollections.length}</div>
                <div className="text-xs text-muted">Collections</div>
              </div>
              <div className="w-px h-8 bg-panel-3" />
              <div className="text-center">
                <div className="text-lg font-bold text-ink tabular-nums">{initialSavedUrls.length}</div>
                <div className="text-xs text-muted">Saved URLs</div>
              </div>
              <div className="w-px h-8 bg-panel-3" />
              <div className="text-center">
                <div className="text-lg font-bold text-ink">
                  {isPublic ? '🌐' : '🔒'}
                </div>
                <div className="text-xs text-muted">{isPublic ? 'Public' : 'Private'}</div>
              </div>
            </div>

            {/* Action links */}
            {profile?.username && (
              <div className="flex items-center gap-3 mt-4">
                <Link
                  href={`/u/${profile.username}`}
                  className="text-xs text-muted hover:text-ink transition-colors"
                >
                  View public profile ↗
                </Link>
                <Link
                  href={`/u/${profile.username}/history`}
                  className="text-xs text-muted hover:text-ink transition-colors"
                >
                  History
                </Link>
                <button
                  onClick={copyProfileLink}
                  className="text-xs text-muted hover:text-ink transition-colors"
                >
                  Copy link 🔗
                </button>
              </div>
            )}
          </div>

          {/* Edit actions */}
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/settings"
              className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-muted hover:bg-panel-2 transition-colors"
            >
              Settings
            </Link>
          </div>
        </div>

        {/* ── Tab bar ─────────────────────────────────── */}
        <div className="flex items-center gap-2 border-b border-line overflow-x-auto">
          {tabs.map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-[2px] flex items-center gap-2 whitespace-nowrap ${
                activeTab === tab.key
                  ? 'border-gold text-ink'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span className="text-xs text-muted tabular-nums">({tab.count})</span>
              )}
            </button>
          ))}
        </div>

        {/* ── Tab content ──────────────────────────────── */}
        {activeTab === 'collections' && (
          <CollectionsManager userId={userId} initialCollections={initialCollections} />
        )}

        {activeTab === 'saved' && (
          <SavedUrlsManager userId={userId} initialSavedUrls={initialSavedUrls} />
        )}

        {activeTab === 'badges' && (
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-ink">
                Badges ({unlockedCount} unlocked)
              </h2>
              <Link
                href="/badges"
                className="text-xs text-muted hover:text-ink transition-colors"
              >
                View all badges →
              </Link>
            </div>
            <BadgeDisplay badges={badges} showLocked={true} />
          </div>
        )}

        {activeTab === 'following' && (
          <div className="flex flex-col gap-6">
            <section>
              <h2 className="text-base font-semibold text-ink mb-4">
                Following ({followingCount})
              </h2>
              <FollowList userId={userId} mode="following" />
            </section>
            <section>
              <h2 className="text-base font-semibold text-ink mb-4">
                Followers ({followerCount})
              </h2>
              <FollowList userId={userId} mode="followers" />
            </section>
          </div>
        )}

        {activeTab === 'about' && (
          <div className="flex flex-col gap-8">
            {/* Privacy */}
            <section>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-ink">Profile visibility</h2>
                  <p className="text-xs text-muted mt-0.5">
                    {isPublic ? 'Your profile is visible to everyone.' : 'Only you can see your profile.'}
                  </p>
                </div>
                <button
                  onClick={togglePrivacy}
                  disabled={privacyLoading}
                  className={`shrink-0 relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    isPublic ? 'bg-ok' : 'bg-panel-3'
                  } disabled:opacity-50`}
                  aria-label={isPublic ? 'Make profile private' : 'Make profile public'}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-panel transition-transform ${
                      isPublic ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </section>

            {/* Bio */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-ink">Bio</h2>
                {!editingBio && (
                  <button
                    onClick={() => setEditingBio(true)}
                    className="text-sm text-muted hover:text-ink transition-colors"
                    aria-label="Edit bio"
                  >
                    Edit ✎
                  </button>
                )}
              </div>

              {editingBio ? (
                <div className="flex flex-col gap-2">
                  <textarea
                    value={bio}
                    onChange={e => setBio(e.target.value)}
                    rows={3}
                    maxLength={160}
                    className="w-full rounded-lg border border-line px-4 py-2.5 text-sm bg-panel text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-ink focus:ring-line resize-none"
                    placeholder="Tell the world a bit about yourself…"
                    autoFocus
                  />
                  <div className="flex gap-2 justify-end">
                    <button
                      onClick={() => { setBio(profile?.bio ?? ''); setEditingBio(false); }}
                      className="text-sm text-muted hover:text-ink transition-colors px-3 py-1"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={saveBio}
                      disabled={bioLoading}
                      className="text-sm bg-accent text-ink px-4 py-1.5 rounded-lg font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
                    >
                      {bioLoading ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  {bio || <span className="italic text-muted">No bio yet.</span>}
                </p>
              )}
            </section>

            {/* Interests */}
            <section>
              <h2 className="text-base font-semibold text-ink mb-3">Your interests</h2>
              <div className="mb-4">
                <InterestPicker
                  categories={allCategories}
                  subcategories={allSubcategories}
                  mode={interestMode}
                  selectedPillars={selectedPillars}
                  selectedTopics={selectedTopics}
                  onPillarToggle={handlePillarToggle}
                  onTopicToggle={handleTopicToggle}
                  onModeChange={handleModeChange}
                  scope={{ selected: interestSelected, total: interestTotal }}
                  onSelectAll={handleSelectAll}
                />
              </div>

              {interestsDirty && (
                <div className="flex flex-col gap-2">
                  <button
                    onClick={saveInterests}
                    disabled={interestsSaving || interestSelected === 0}
                    className="self-start text-sm bg-accent text-ink px-5 py-2 rounded-lg font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    {interestsSaving ? 'Saving…' : 'Save interests'}
                  </button>
                  {interestSelected === 0 && (
                    <p className="text-xs text-muted">
                      Pick at least one {interestMode === 'pillars' ? 'category' : 'topic'}, or use
                      &ldquo;Select all&rdquo; to roam everything.
                    </p>
                  )}
                </div>
              )}
              {interestsSaved && (
                <p className="text-sm text-ok mt-2">✓ Interests saved</p>
              )}
            </section>

            {/* Get the app */}
            <section className="rounded-2xl border border-line p-6 card-hover">
              <h2 className="text-base font-semibold text-ink mb-1">Start exploring</h2>
              <p className="text-sm text-muted mb-5">
                Install Roam on your browser or phone to start discovering the web.
              </p>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-muted uppercase tracking-wide">Browser extension</p>
                  <div className="flex gap-3">
                    <a
                      href="https://chromewebstore.google.com/detail/ojgphkdgkefokhjnojkddhalnlbajfpc?utm_source=roam-web"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-muted hover:text-ink transition-colors"
                    >
                      Chrome →
                    </a>
                    <a
                      href="https://addons.mozilla.org/firefox/addon/roam-the-web/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-muted hover:text-ink transition-colors"
                    >
                      Firefox →
                    </a>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-muted uppercase tracking-wide">Android app</p>
                  <Link href="/android" className="text-sm font-medium text-muted hover:text-ink transition-colors">
                    Get the Android app →
                  </Link>
                </div>
              </div>
            </section>
          </div>
        )}

        {error && (
          <p className="text-sm text-danger">{error}</p>
        )}
      </div>

      {/* Toast notification */}
      {toast && (
        <Toast message={toast.message} variant={toast.variant} onDismiss={dismiss} />
      )}
    </div>
    </BadgeUnlockProvider>
  );
}

// Inner component that lives inside BadgeUnlockProvider so it can call useBadgeUnlock
function RecentlyUnlockedToaster({ badges, stableKey }: { badges: BadgeData[]; stableKey: string }) {
  const { enqueue } = useBadgeUnlock();
  useEffect(() => {
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    for (const badge of badges) {
      if (badge.is_unlocked && badge.unlocked_at && !badge.is_hidden) {
        const unlockedTime = new Date(badge.unlocked_at).getTime();
        if (unlockedTime > fiveMinutesAgo) {
          enqueue(badge);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stableKey]);
  return null;
}