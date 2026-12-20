# Security

## Reporting a problem

Please report a vulnerability privately, through this repository's **Security › Report a vulnerability** page on
GitHub (a private security advisory), not in a public issue. Say what is affected (the web app or `pajaritos.app`),
the version, and how to reproduce it. You will get an answer within a week; a fix is released as a new version, and
the advisory is published with it, crediting you if you wish.

Only the latest release is supported.

## What the design protects

**The app keeps everything on the device.** The web app on the public site fetches only its own files, and sends no
picture, recording or setting to any server of Pajaritos; the one thing it sends to the site is the address a person
types into the optional sign-up. Code that talks to a home computer runs only in home-network mode or, in the direct
mode, with the computer whose code the person scanned, over a data channel on the home network; each such function
checks that itself.

**Releases.** The web app installs a version only when every file matches the SHA-256 its service worker lists
([docs/UPDATES.md](docs/UPDATES.md)).

## Out of scope

- A person or a program already inside the home network or on the device.
- Detection mistakes: a person, pet or bird that the models miss is a quality problem, not a vulnerability; please
  open an issue.
