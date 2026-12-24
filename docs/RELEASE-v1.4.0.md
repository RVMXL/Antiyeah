[Русский](RELEASE-v1.4.0.ru.md) | English

# Release 1.4.0 — our own multiplayer stack, and LAN like in Minecraft

## Why the architecture changed

Three user reports said the same thing: public games never appear. We reproduced the failure chain ourselves — with two isolated browser contexts the old stack sometimes connected, but a repeatable playtest (three runs) showed the joiner's hello silently dropped at the fork's relay layer, so the host never seated anyone and started a bot game instead. On top of that, the stack depended on four public MQTT brokers; at least one is dead at any time and whole sets are unreachable from some networks. Per the project's own rule — repeated failure means change the architecture — the stack was replaced.

## The new online stack

Signaling is now a part of the game, not a third-party library:

- **Nostr relays carry discovery and signaling.** Eight public relays are used by default; users can add their own (localStorage `antiyeah.nostrRelays`). Events are ephemeral (kind 20104), tagged per room, and properly signed — the game embeds its own SHA-256 and BIP-340 Schnorr implementations (verified against the official test vector), so no third-party crypto dependency either.
- **WebRTC carries the game.** The joiner sends one complete (non-trickle) offer, the host answers; the data channel opens within seconds of clicking an ad. TURN relays are configured as a fallback for carrier-grade NAT.
- **Reliability details that matter:** payloads published before any relay socket opens are queued and flushed on first connect; the joiner re-sends its offer until the channel opens; stale half-open host attempts are torn down and re-answered; rejected events no longer kill the connection set.

Live verification: two isolated browser contexts — advertisement visible in ~5 seconds, join seated in ~5 more, host and joiner both see each other in the lobby. 44 unit tests green, including the BIP-340 vector and the transport listener regression.

## LAN / Radmin, Minecraft-style

A browser cannot listen on a port, so LAN play runs through `antiyeah-host.py` — a single python file, standard library only, no packages:

1. Put `antiyeah-host.py` and `antiyeah-lan.html` in one folder (or grab `Antiyeah-LAN.zip`).
2. Run `python antiyeah-host.py`. It prints the links for every local IP, including the Radmin VPN `26.x.x.x` address.
3. Open the link on the host computer, press "Host a LAN game".
4. Everyone else opens the same link and presses "Join the host game".

The helper is a dumb message pump: it assigns ids, routes frames in a star topology (host → N joiners), broadcasts the roster, and serves the page. The join-by-IP flow is exactly Minecraft's Direct Connect; no internet, no signaling servers, no NAT tricks needed — Radmin VPN provides the IP.

## Also in this release

- "Join a public game" → "Join game": one join screen for public ads and private rooms by code (the user asked for this wording since the private-code join lives there now).
- Nicknames apply on the LAN screens too.
- Menu footer shows the real version from package.json (now 1.4.0).
