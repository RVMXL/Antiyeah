[Русский](RELEASE-v1.3.3.ru.md) | English

# Release 1.3.3 — one create screen, join by code, nicknames, and the join that finally lands

## The create screen

Multiplayer used to offer two separate host buttons — "Host a public game" and "Private game by code" — each opening its own screen. Now there is a single "Create game" screen with a Public / By-code switch at the top: the game name field appears for public rooms, the room code field for private ones. The settings form (players, bots, map, difficulty, fog, diplomacy, color) stays the same under either mode.

## Joining

The public-games screen carries two new things: a room code field with a "Join by code" button (the button stays disabled until a code is typed), and a nickname field. The nickname is typed once, saved between sessions, travels with every hello and shows up on lobby seats and in-game labels; the default fallback is still "Player" / "Игрок".

## The join that never landed

While re-testing discovery end to end we found why some joins froze forever: the app registered its own handlers on the transport and then the menu layer replaced them with its own single-slot callbacks. The session's join handler was gone, so the client's hello was sent only once — immediately, before the peer channel opened — and dropped. The host never learned about the joiner; no seat was assigned; the lobby waited forever. Both LAN and Trystero transports now keep every registration and fire all of them, and a unit test locks the behavior in. Verified live across three browser tabs: a joiner opens the public list, clicks an ad, and lands in the host's seat list.

## Why a phone could not see a PC-hosted game

Discovery (1.3.2) was only half of the story. The other half is the peer connection itself: both sides reached the MQTT brokers, exchanged offers, and then WebRTC died behind carrier-grade NAT — a phone on LTE and a PC at home cannot usually punch a direct hole with STUN alone. The transport now passes a TURN relay configuration to every room; ICE ignores a dead relay and uses a live one when direct paths fail. For completeness: the rejoin identity is a per-browser token in localStorage — nothing ties a phone and a PC into one seat, and no GitHub account is involved anywhere in multiplayer.
