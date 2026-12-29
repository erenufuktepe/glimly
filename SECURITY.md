# Security

## Report a vulnerability

Please report it privately through
[GitHub security advisories](https://github.com/erenufuktepe/glimly/security/advisories/new), not in a public issue
or pull request. Say what you found, how to reproduce it and which version you run. Leave your own calendar links,
photos and other personal data out of the report.

## Calendar links are secrets

An iCloud public calendar link or a Google secret iCal address needs no password: anyone who has it can read that
calendar.

- Keep them in `glimly.yaml` only. Do not paste them into issues, logs, screenshots or commits.
- With `share.configShare: true`, whoever knows the `glimly` share password can read them.
- If a link gets out, replace it: in Google Calendar reset the secret address; in iCloud turn **Public Calendar** off
  and on again. Then put the new link in `glimly.yaml`.

## What is exposed

The server listens on `127.0.0.1` only and has no logins, because only the Pi itself can reach it. Do not forward or
proxy it to your network or the internet. The network share is for your home network; with `share.guest: true`
anyone on it can change your photos.
