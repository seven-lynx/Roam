import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { CollectionsBrowser, type PublicCollection } from './CollectionsBrowser';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Collections',
  description: 'Browse community-curated collections of the best websites on Roam.',
};

export default async function CollectionsPage() {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return <CollectionsError />;
  }

  const { data: collections } = await supabase
    .from('collections')
    .select('id, name, slug, created_at, item_count:collection_items(count), profiles(username, display_name)')
    .eq('is_public', true)
    .order('created_at', { ascending: false })
    .limit(50);

  const items: PublicCollection[] = (collections ?? []).map((col) => {
    const owner = col.profiles as unknown as { username: string; display_name: string } | null;
    const countRow = Array.isArray(col.item_count)
      ? (col.item_count as unknown as { count?: number }[])[0]
      : null;
    return {
      id: col.id,
      name: col.name,
      slug: col.slug,
      createdAt: col.created_at,
      ownerName: owner ? owner.display_name || owner.username : null,
      itemCount: Number(countRow?.count ?? 0),
    };
  });

  return (
    <div className="min-h-full bg-screen">
      <div className="max-w-4xl mx-auto px-6 py-12 flex flex-col gap-8">
        {/* Header */}
        <div>
          <h1 className="text-3xl font-bold text-ink">Collections</h1>
          <p className="mt-2 text-muted">
            Community-curated collections of the best websites on the web.
          </p>
        </div>

        {items.length > 0 ? (
          <CollectionsBrowser collections={items} />
        ) : (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <p className="text-sm text-muted">No collections yet.</p>
            <p className="text-xs text-muted">
              Collections will appear here once users start creating them.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function CollectionsError() {
  return (
    <div className="min-h-full bg-screen flex flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-3xl font-bold text-ink">Collections</h1>
      <p className="mt-3 text-muted max-w-md">
        Could not load collections right now. Please try again later.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex items-center rounded-full bg-panel bg-panel text-ink text-ink px-5 py-2.5 text-sm font-semibold hover:opacity-90 transition-opacity"
      >
        Go home
      </Link>
    </div>
  );
}