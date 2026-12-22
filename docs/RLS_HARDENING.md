# RLS Hardening

**Status:** current
**Last Updated:** 2026-12-22

Row Level Security is the access boundary for the data clients reach through PostgREST. The
migration corpus is the source of truth for it, and this page records the rules plus the offline
check that proves the corpus follows them.

## Rules

| Area | Rule |
|---|---|
| RLS enabled | Every live table in `public` must enable row level security. A table without it is readable and writable by any role that holds a grant. |
| Policies | Every client-visible table needs at least one policy. A table that is deliberately service-role only keeps RLS enabled with no client policy (default deny) and is named in `SERVICE_ROLE_ONLY` in the audit script. |
| Policy shape | Per-operation policies use `to authenticated` and `(select auth.uid()) = user_id` (or the row's owner column), with both `using` and `with check` on UPDATE. Never add `or auth.uid() is null`, and always name `to authenticated` so a policy does not apply to `anon`. |
| Grants | Revoke default access from `anon` and `PUBLIC` on user tables, then grant only the operations the policies allow. Grants decide whether a role can run an operation; policies decide which rows it sees. |
| Indexes | Index the columns policies filter on, starting with `user_id` on owner-scoped tables. |
| Views | Create views with `WITH (security_invoker = true)` so the caller's RLS applies underneath the view. |
| Secret key | The service-role key bypasses RLS and belongs only in servers, Edge Functions and cron, never in a shipped client or a `NEXT_PUBLIC_` variable. |

## Offline audit

```bash
node supabase/scripts/check-migrations.mjs --rls
```

The audit walks `supabase/migrations/` in filename order, tracks created, altered and dropped
tables, policies and views, and fails when:

- a live public table has RLS disabled;
- a live public table has RLS enabled, no policy and is not in `SERVICE_ROLE_ONLY`;
- a live public view does not set `security_invoker = true`.

It needs no access token and makes no network call. Before printing a pass it audits a synthetic
table without RLS and fails if that control is accepted, so the check itself is proved red on the
case it exists to catch. `node --test supabase/scripts/check-migrations.test.mjs` covers the
audit rules (missing RLS, a DO-block policy, dropped tables, views, and function bodies that must
not be read as executed DDL).

The default invocation without `--rls` stays the production migration-drift check.

## Limits

The audit reads the migration files statically; it does not replay PostgreSQL. Policy semantics
staged under real JWTs are covered by `web/src/__tests__/rls.integration.test.ts` against a local
Supabase stack in the migration-validation job. A policy change is not done until that suite and
the offline audit agree.

## Template

```sql
alter table public.items enable row level security;
revoke all on table public.items from anon, authenticated;
grant select, insert, update, delete on table public.items to authenticated;

create index if not exists idx_items_user_id on public.items (user_id);

create policy "items: owner select" on public.items for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "items: owner insert" on public.items for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "items: owner update" on public.items for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "items: owner delete" on public.items for delete to authenticated
  using ((select auth.uid()) = user_id);
```
