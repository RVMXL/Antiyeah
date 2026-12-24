[Русский](RELEASE-v1.3.0.ru.md) | English

# Release 1.3.0 — hot seat and VPN-friendly MQTT signaling

Skirmish now supports a full hot seat: "Players (one screen)" and "Bots" are configured separately, with the total number of sides capped at 8 and auto-clamped like the multiplayer form. Several humans can play on one device and take turns — the first seats are local players and the remaining sides are played by bots. The top bar always shows whose turn it is, and fog of war as well as diplomacy follow the current seat, so each player sees only their own picture of the game. A rematch keeps the hot-seat layout.

WebRTC signaling moved to the official MQTT strategy (`@trystero-p2p/mqtt` — the equivalent of `trystero/mqtt` in the classic package layout). Signaling runs as plain WebSocket (WSS) connections to public MQTT brokers, so there is no registration, no database — and crucially no BitTorrent tracker traffic that would trip anti-torrent filters on VPN connections. The default torrent import is gone from both the source and the built bundle: the game now connects only to MQTT brokers such as broker.emqx.io, broker.hivemq.com, test.mosquitto.org and public.cloud.shiftr.io.

The fully offline multiplayer path is unchanged: the manual SDP copy/paste mode (LAN / Radmin VPN) still works with no internet connection at all, which makes the two modes complementary — MQTT signaling for games over the internet, manual SDP for closed virtual networks.
