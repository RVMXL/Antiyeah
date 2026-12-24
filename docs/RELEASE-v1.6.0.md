[Русский](RELEASE-v1.6.0.ru.md) | English

# Release 1.6.0 — multiplayer behind firewalls: the relays carry the game

## The network you described, and what it breaks

Your setup — phone hotspot, mobile internet behind a VPN running as a system proxy with a domain whitelist — is exactly the case where signaling and data take different roads. The lobby advertisement reaches both devices over WSS (Nostr relays), so joining "works": the lobby screen opens. But the game data rides on WebRTC, whose UDP candidates and the public TURN relay (`openrelay.metered.ca`) never pass the proxy whitelist. The data channel stays half-open, one hello dies in it, and every symptom you listed follows: the joiner sees the default P1..P8 roster and themselves as P1, the host sees nobody, and the color circles do nothing because they send requests into a dead channel.

## The fix: the same relay room carries the game

A joiner now tries WebRTC for 12 seconds. If the welcome has not come back, the game silently switches to the Nostr relay room that already carried the lobby and plays entirely over WSS — hello, welcome, lobby colors, the start message, every command, diplomacy. The host listens on both paths simultaneously (a composite transport), so a relay joiner and a direct WebRTC joiner sit in the same match without any setup. A toast announces the switch ("Direct connection failed — playing through relays").

Relay messages are signed ephemeral events; the signing pubkey is the peer id, so seat bookkeeping, tokens and reconnects work exactly as on the WebRTC path. Joiners announce a goodbye when the session tears down, and a 10-second heartbeat lets the host return a silent seat (35 s) to the AI even when the goodbye never leaves a closing tab.

## Verified

- Unit tests (62 passing) cover relay routing, addressed messages, echo deduplication, the composite host transport and the goodbye/timeout seat release.
- E2E with `RTCPeerConnection` deliberately removed from the joiner's browser: welcome over relays, green color picked **in the lobby** by the joiner and seen by the host instantly, the host's start reaching the relay joiner, turns played in both directions, and a killed joiner browser returning to AI after the timeout.
- A two-agent playtest (host: test42 / bratyxa / orange; joiner: sorokdva / green, WebRTC disabled) ran the whole flow over relays: both saw both nicks and colors, the match started, and both sides made turns.
