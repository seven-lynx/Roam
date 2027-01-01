# Launch plan - Roam for Android 1.7.2 (39)

**Status:** draft

Every field marked **owner to set** is a decision the plan does not make, and a draft
that ships without one is a plan nobody agreed to. Everything else here is drawn from the tree and
can be checked against it.

## What is launching

Roam for Android, `versionName 1.7.2`, `versionCode 39`. Per `android/CHANGELOG.md`, this release
changes one thing a person can see - the launcher icon is Roam's original compass again - and gives
the app a new `versionCode` so the next Play upload is possible. Every other change since 1.7.1 is
build tooling. The honest framing is a maintenance release, not a feature launch.

What is already true, as of 2026-12-31, in the owner's words:

- 1.7.2 (39) is tested and approved on Play.
- The Firefox extension 0.7.0 update is uploaded to AMO and pending review.
- The icon is the original compass again.
- The owner answers support.

## Audience

**Owner to set.** Who this release is spoken to, in one of these, or in the owner's own words:

- existing users only - the update arrives through Play and the note in the changelog is the whole
  announcement;
- waitlist and beta sign-ups - the beta signup flow exists (`beta-signup` Edge Function), and this is
  the audience most likely to act on a note;
- an open call - a public post that invites anyone to install, which needs the store listing to be
  ready for a first-time visitor.

## Channel

**Owner to set.** Which of these carries the announcement, and whether more than one does:

- the in-app changelog page (`web/src/app/changelog/`), which every user already sees - this is the
  only channel that needs no decision beyond publishing;
- a post on the account the project already has, if one exists;
- an email to the beta and waitlist list (`send-bulk-email` is wired, and the runbook's rate-limit
  caution applies);
- nothing public - the release is a maintenance release and a public announcement would be more
  noise than signal.

## Date

**Owner to set.** No launch date is set and none is implied by this document. Constraints a date
must respect:

- the Play release is approved, so the date is a choice rather than a wait;
- the AMO review is pending and its date is not ours, so a date that names the extension must be
  phrased as "when it clears review";
- the runbook's Play rollback path is the fallback for a bad date, so the date does not need to carry
  a schedule buffer.

## Assets

Ready now, with their paths:

- store icon: `android/app/src/main/ic_launcher/play-store-icon-512.png`, 512x512, the compass.
- brand: `docs/branding/` - `mark.svg`, `logo.svg`, `social-card.png` (1200x630).
- screenshots: `docs/screenshots/desktop.png`, `mobile.png`, captured 2026-12-23. **Owner to set**
  whether the Android store screenshots are retaken for this release - the guide asks for 1080x1920
  phone shots and none are in the tree.
- user notes: `releases/extension-0.7.0.md` and `releases/web-2026-12-31.md` are written;
  `android/release-notes/1.7.2.txt` is what Play shows.
- a changelog entry: `android/CHANGELOG.md` `[1.7.2] - 2026-12-31`.

## Success measure

**Owner to set** - the number and the window. What can be measured from this tree or its services:

| Measure | Where it comes from | A reading needs |
|---|---|---|
| Install count on 1.7.2 versus 1.7.1 | Play Console | the owner to read it |
| Crash-free sessions for the `ROAM-ANDROID` Sentry project | Sentry | the project key, which is not in the tree |
| Error volume of new groups after the release | Sentry | same |
| Serves per active user, unchanged or better | `serve_counter` / `seen_urls` via the database | a read-only query |

A measure without a number is not a measure. The plan proposes one shape and the owner sets the
value: "in the seven days after the release, the crash-free session rate for the `ROAM-ANDROID`
project is no lower than it was in the seven days before, and installs on 39 reach **owner to set**
per cent of the active install base."

## Rollback

Written and ready: `RUNBOOK.md` "Store rollback: Play (Android)" covers halting a rollout in flight,
lowering a staged percentage, withdrawing a release, and why a 1.7.0 device keeps working against the
same server (no migration has landed since 2026-11-27, and the Android RPC surface did not change
after the 1.7.0 bump). The decision point is simple: a crash group that is new in 1.7.2 and not
explained within a day means halt, not patch-forward blind.

## Support coverage

**Owner to set.** A named person and a window for the first days after the release. The review that
raised this noted the owner answers support and has not set a launch date or channel; that is
consistent with one person covering support, but the plan needs the window in writing so a quiet day
is distinguishable from an unanswered one.

## What is not this plan

- The extension 0.7.0 launch. It is on AMO's clock and its notes are written; a separate plan can
  give it a date once the review clears.
- Any version bump or release action. This document is the plan, not the release.
