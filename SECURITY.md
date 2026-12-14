# Security policy

This project controls physical access to a home, so security reports are welcome and taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting instead:
[Report a vulnerability](https://github.com/Fiamoncini/esp32-cloud-gate/security/advisories/new).

Include what you found, how to reproduce it and what an attacker could do with it. I will acknowledge the report within a few days and keep you posted until it is fixed.

## Scope

- The server (`server/`): authentication, authorization, rate limiting, input handling
- The firmware (`firmware/`): the cloud protocol, OTA updates, the local web page
- The PWA (`server/public/`)

Known, documented limits (shared per-person tokens, unsigned OTA images, optional certificate pinning) are listed in the README's Security section; ideas to close them are welcome too.
