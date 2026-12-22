import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { normalizeHistoryRows, type RawHistoryRow } from '@/lib/history';
import { HistoryList } from './HistoryList';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Browsing history',
};

interface Props {
  params: Promise<{ username: string }>;
}

export default async function HistoryPage({ params }: Props) {
  const { username } = await params;
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/join?mode=signin');

  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle();

  if (!profile || profile.id !== user.id) notFound();

  const { data: rows } = await supabase
    .from('seen_urls')
    .select('seen_at, urls(id, original_url, title, description, og_image_url)')
    .eq('user_id', user.id)
    .order('seen_at', { ascending: false })
    .limit(200);

  const items = normalizeHistoryRows((rows ?? []) as unknown as RawHistoryRow[]);

  return (
    <div className="min-h-full bg-screen">
      <div className="max-w-2xl mx-auto px-6 py-12">
        <HistoryList username={username} items={items} />
      </div>
    </div>
  );
}
