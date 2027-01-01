-- Profile avatar storage (#165 10.16 / 11.24)
--
-- `profiles.avatar_url` has existed since the initial schema but nothing could write it: there was no
-- `avatars` bucket and no policy, so the profile header rendered a gradient initial for every user.
--
-- The bucket is public for reads because a public profile shows the avatar to an anonymous visitor;
-- writes stay owner-only through the object path, which is `<auth.uid()>/avatar.png` (see
-- `web/src/lib/avatar.ts`). The same type list and 2 MB cap are validated client-side there, so the
-- bucket is the enforcement and the client helper is the sentence a person reads.
--
-- Reversible: drop the three policies and the bucket row; the objects under it are removed by the
-- bucket delete. No table or column is touched.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Anyone may read: the bucket is public and the URL is the only handle a profile has.
drop policy if exists "avatars are publicly readable" on storage.objects;
create policy "avatars are publicly readable"
  on storage.objects for select
  using (bucket_id = 'avatars');

-- A signed-in user writes only inside their own folder, so one user cannot replace another's avatar.
drop policy if exists "users insert own avatar" on storage.objects;
create policy "users insert own avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users update own avatar" on storage.objects;
create policy "users update own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users delete own avatar" on storage.objects;
create policy "users delete own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
