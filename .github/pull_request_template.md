## What

<!-- One bullet per step the branch carries: `<id>: <title>`. Then one sentence on what a
user sees that they did not see before. Files are named under Docs, not here. -->

## Why

<!-- The segment page's opening prose, and only when every step of that segment is finished.
Half a segment's reason is a claim the branch does not carry. Otherwise one line:
Owed: Why - <what is still open>. -->

## Steps

<!-- The commits the branch carries, in order, each with the id it ended:
- 45-body/01-skeleton: The body is the steps, and the proof under each -->

## Verification

<!-- Each step's Verify: command, its exit, and the counts it printed, copied from the done
event's evidence. Red-first counts belong here too. A check not run - a device, a release-time
proof - says so and says why. -->

## Behavior

<!-- What a user or caller sees differently, stated so a reviewer can try it. Where the show
cannot prove it: Owed: Behavior - <what was not exercised, and how a person would>. -->

## Docs

<!-- The .md paths under origin/<base>..HEAD, or `none`. A doc the change made stale that is not
in this diff: Owed: Docs - <path> - <what it still says>. -->

## Refs

<!-- Issues this closes (`Closes #123`), the lane a project uses (`Lane: fork`), and a stacked
PR's base (`Stacked on #263`). -->

## Roam checklist

<!-- Repo-specific gates a Roam PR must pass before merge. Tick what applies. -->

- [ ] Type of change noted: bug fix / new feature / breaking change / refactor / docs / migration-SQL / edge function
- [ ] Env var changed -> `.env.example` updated in the same PR
- [ ] New edge function -> test in `supabase/functions/_tests/`
- [ ] New React component -> test in `web/src/__tests__/`
- [ ] New SQL function or RPC -> `scripts/verify-roam-rpc.mjs` extended
- [ ] Migration adds a trigger -> rollback documented in `RUNBOOK.md`
- [ ] New RLS policy -> test in `web/src/__tests__/security.test.ts`
- [ ] New manifest permission -> documented in the extension permissions table

Local CI loop (run before pushing):

```bash
node scripts/check-rules.mjs
node scripts/validate-env.mjs
(cd web && pnpm lint && pnpm tsc --noEmit && pnpm test:ci)
(cd extension && pnpm build && pnpm test)
(cd android && ./gradlew test)
```

## Ruling

<!-- A question the plan left open, quoted from the last note that asked for one. A body that
carries this line is refused by `gate --merge` until a person answers it. -->
