# Roam for browsers 0.7.0

Released: 2026-12-31. Firefox 0.7.0 is uploaded to AMO and pending review; the Chrome build shares
the version and ships from the same package.

This release is about one thing: when Roam breaks, you can now tell it - and you choose whether it
does. Every feature works exactly as it did in 0.6.0.

## What's new

- **Error reports from Firefox.** When Roam hits an error, the error now reaches the people who can
  fix it instead of vanishing into a console you never see. Only the error type, its message, the
  stack trace, the extension version and the build platform are sent - never the page you were on,
  your account, or any identifier for you.
- **Your choice, one click.** The first time the popup opens after the update, Roam asks whether to
  send error reports. After that it is one switch: **Settings -> Privacy -> "Send error reports"**.
  Removing Roam's optional data permission in your browser's add-on settings does the same thing,
  and either path stops reports immediately.
- **No remote code.** The error-reporting library is compiled into the package, starts only after you
  agree, and loads nothing from the network.
- **Fewer details in a report.** URLs, account data and page titles are stripped before an event
  leaves the browser - including text that only looks like a URL.

## Installing or updating

Both stores update an installed copy on their own. To install it fresh, use the listing for your
browser; to check you have this version, open the add-on's details page and read `0.7.0`.

## What you do not need to do

Nothing. If you never open the popup, nothing is sent; the permission is only requested once you
answer the question.

## Known limits

- If the extension cannot reach the network at all, an error cannot be reported either - a report
  needs the same connection the request did.
- Reports are sent to Sentry, whose project is configured not to store IP addresses. The privacy
  policy at https://roamtheweb.app/privacy names Sentry and describes this.

## The Android app

Unrelated to this update. Roam for Android is at 1.7.2; its own notes are in
`android/release-notes/`.
