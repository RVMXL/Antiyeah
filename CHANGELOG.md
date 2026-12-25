[Русский](CHANGELOG.ru.md) | English

# Changelog

All notable user-facing changes to this project are documented here. Internal refactoring, file renames and repository structure changes are not listed.

## 1.7.0 — 2026-12-25

### UI polish

- Custom scrollbars everywhere in the interface (diplomacy window, create-game menu, every scrollable panel): a thin amber thumb on a dark track, matching the game palette, replaces the stock browser bars.
- The diplomacy window is wider (430 px desktop, 94vw phone) and no longer shows a stray horizontal scrollbar: alliance offer buttons wrap inside their card instead of poking out of it, and the window itself clips horizontal overflow.
- Long nicknames on the mobile top bar are no longer clipped to "me…": pills and top-bar buttons wrap their text to extra lines (a single long word breaks anywhere), fonts scale down slightly on narrow screens, and top-bar buttons never shrink to zero width — the nickname pills absorb the pressure instead.

### Added

- A banner in the multiplayer screens (create / join / lobby) when `RTCPeerConnection` is missing entirely — a WebRTC-blocking extension such as WebRTC Control, a hardened browser build, or a stripping proxy — explaining that direct play is impossible and the game will fall back to relays in about 12 seconds.

## 1.6.0 — 2026-12-24

### Fixed

- Multiplayer now works on networks where peer-to-peer WebRTC cannot open at all — carrier-grade NAT (phone hotspot), a VPN running as a system proxy, or a firewall that allows only WSS/TCP from a whitelist. Previously the joiner froze on the default P1..P8 lobby (seeing themselves as P1, no host nick, no colors) and the host never saw the joiner, because signaling reached both devices but the UDP/TURN data path did not.
- A player who closes the tab without a goodbye no longer stalls the match: the host now watches a 10-second heartbeat and returns a silent seat (35 s of silence) to the AI, and the explicit goodbye message remains as the fast path.

### Added

- Automatic relay fallback. A joiner tries WebRTC for 12 seconds; if the welcome has not come back, the game switches to the very same Nostr relay room that already carried the lobby — every message (hello, welcome, colors, start, commands, diplomacy) then flows over WSS. The host listens on both paths at once, so relay joiners and direct joiners sit in one game. A toast announces the switch.
- Relay joiners keep their seat identity by their signing pubkey, say goodbye on teardown, and are re-seated by token on reconnect.

## 1.5.0 — 2026-12-24

### Fixed

- A joiner whose first hello died with a half-open data channel used to stay stuck on the default P1..P8 lobby: no welcome, no names, no colors — and when the host started the game the start message never arrived. The hello is now retried every 2.5 s until the welcome comes back, so all three symptoms disappear together.
- The lobby roster (names and colors) is re-broadcast to every player after each join or color change, so everyone sees the same picture, not a stale one.

### Added

- Everyone picks their own color in the lobby (R.E.P.O.-style): a palette row sits under the seats; a color taken by another connected player is marked as taken, the host arbitrates conflicts, and the pick is visible to all players instantly.
- Bot personalities. Each AI side now rolls three independent traits at game start: a temper (aggressive / opportunist / friendly — early wars and no alliances, the old balanced behaviour, or courtship and economy first), an expansion style (far ring first, compact growth from the capital, or cheap peasant swarms), and a building tilt (farms first, balanced, or towers and forts first). 27 combinations total, dealt deterministically from the map seed, so a rematch mixes the cast afresh. In bot-vs-bot runs the roster now produces wars, alliances, extinction of passive sides and visible differences in farm/tower counts instead of a synchronized opening.

### Changed

- A joiner's hello carries the preferred color picked at join time, so newcomers land on a free color close to their taste.

## 1.4.0 — 2026-12-24

### Changed (multiplayer architecture)

- The peer-to-peer library is gone — the whole online stack is now ours: game announcements and WebRTC signaling travel as signed ephemeral events over 8 public Nostr relays (extendable in localStorage via `antiyeah.nostrRelays`), and the game traffic runs on direct WebRTC connections with a TURN fallback for carrier-grade NAT. The old stack depended on four MQTT brokers that are unreachable from some networks, and its relay library dropped join messages intermittently — the two bugs that made public games invisible.
- LAN / Radmin play is rebuilt Minecraft-style. A small python helper (antiyeah-host.py, standard library only) serves the game page on the host computer and relays frames between the players; the joiner just opens `http://<host-ip>:8765` and presses "Join the host game". The manual SDP copy/paste screens are removed.
- "Join a public game" became "Join game": the join screen now serves both public ads and private rooms by code.

### Added

- Player nicknames (1.3.3) now also apply on the LAN screens.
- The helper zip packs antiyeah-host.py together with a single-file build of the game, so LAN play needs no internet at all.

### Fixed

- Public lobby announcements now deliver in seconds (they were silently broken by the old stack).
- A relay that rejects an event no longer kills the whole connection set; the rejection reason is logged.

## 1.3.3 — 2026-12-24

### Added

- One "Create game" screen with a Public / By-code switch replaces the two separate host buttons; the name field and the code field appear according to the chosen mode.
- Join by code: the public-games screen now carries a room code field with a "Join by code" button next to the public list.
- Player nickname: type it once in the multiplayer menu and it travels with every join (lobby seats and in-game labels) and is saved between sessions.
- The menu footer shows the real version from package.json (it was frozen at v1.3.0).

### Fixed

- Joining a game could silently fail forever: the app replaced the session's transport listeners, so the joiner's hello was sent once before the peer channel opened and dropped — no seat was ever assigned and the lobby kept waiting. Transports now keep every registration (session + app) and fire all of them; verified end to end that the joiner lands in the seat list.
- Public games between different networks: added a TURN relay configuration. STUN alone cannot pierce carrier-grade NAT (a phone on LTE vs a PC at home) — signaling reached the broker but the peer connection never opened, so nothing appeared in the list. Combined with the periodic re-announcement from 1.3.2, discovery and connection now have both halves.
- The identity used for rejoining is a per-browser token, not a GitHub account — phone and PC were never merged into one seat.

## 1.3.2 — 2026-12-24

### Fixed

- Allies are visible through the fog of war again: every hex of an allied player lights the map up for both sides, exactly like the original Antiyoy. The fog cache also refreshes on every state change now, including in-place session updates.
- The diplomacy panel keeps incoming proposals and player actions apart, like the original: proposals are message cards under an "Incoming proposals" header, the players with their actions follow under a "Players" header.
- On narrow screens the top bar no longer pushes the Menu button off the screen: status pills and top-bar buttons shrink with ellipsis instead of overflowing.
- Public games are discoverable from other devices: opening the public list now actually joins the lobby room (before, only hosts created one), hosts re-announce their game every 15 seconds, and the announcement carries the diplomacy setting.

## 1.3.1 — 2026-12-24

### Fixed

- Fog of war hides opponents again: outside the vision radius only the terrain is drawn (land, water, trees); enemy colors, province borders, buildings and units appear only within sight, as in the original.
- Incoming diplomacy proposals (peace, alliance) no longer overwrite each other: they queue in the diplomacy panel with Accept / Decline buttons, the panel button shows a pending count, and stale proposals disappear on their own (game over, a dead or no-longer-valid side). In multiplayer an answer reaches every seat: the host resyncs the state after a proposal is resolved.
- Province borders follow the hex geometry exactly: the thick border used to be decided against the mirrored diagonal neighbor, which cut it through provinces and left gaps on diagonal joints.

## 1.3.0 — 2026-12-24

### Added

- **Hot seat**: skirmish now takes "Players (one screen)" and "Bots" separately (total sides ≤ 8) — several humans play on one device in turn; bots fill the remaining sides. The top bar always shows whose turn it is, fog of war and diplomacy apply per seat.

### Changed

- WebRTC signaling now runs over the official MQTT strategy (`@trystero-p2p/mqtt`, plain WSS to public brokers — `trystero/mqtt` in the classic package layout): no BitTorrent tracker traffic, so VPN anti-torrent filters stay quiet. The BitTorrent default import is gone from the codebase and the bundle.
- The manual SDP copy/paste mode (LAN / Radmin VPN, no internet) is unchanged and remains available.

## 1.2.0 — 2026-12-24

### Added

- **Diplomacy mode** (skirmish and multiplayer): everyone starts neutral; a player's hexes can be attacked only after war is declared. Peace and alliance proposals go through the diplomacy panel, bots weigh their strength before accepting, and relation changes start a short cooldown. Wars, peace and alliances are undoable and sync through multiplayer.
- **Color choice**: a ten-color palette (the original supports ten playable colors) with a picker in the skirmish and multiplayer settings; colors never repeat — bots and empty seats take the remaining ones.
- Reconnecting players get their own seat and side back: a persistent identity token restores the seat even mid-game, while a bot plays it in the meantime.

### Changed

- Multiplayer settings follow the original skirmish semantics: "Players (humans)" and "Bots" are independent, the only limit is 8 sides on the map, and the total side count is displayed.
- Skirmish supports up to 8 sides (1–7 bots).

### Fixed

- Tree money follows the original exactly: +3 is paid only when a unit peacefully enters a tree hex of its own province; trees destroyed while capturing — enemy or neutral — pay nothing to anyone.

## 1.1.0 — 2026-12-24

### Fixed

- The AI expands again: when a province has no free hex left, fresh units are dropped straight onto capturable border hexes (the expansion stalled after the movement rework).
- Skirmish settings show a single Bots selector (the skirmish always has exactly one human seat); in multiplayer the bot count goes up to Players − 1, and raising bots auto-increases the total player count.
- Trees are now cut whenever a unit enters the hex — by moving within the province, capturing a neutral or enemy tree hex, or recruiting straight onto it (previously capturing left the tree standing).
- The build panel is province-level like the original: pick an option and click a highlighted hex; it is no longer hidden on castles, trees or occupied hexes. A strong tower can be built fresh or upgrade an existing tower.
- Movement is path-based (up to 4 steps through the own province) instead of radius-based, so units no longer "teleport" across bays.
- A knight (power 4) breaks through any defense, as in the original; other units still need strictly greater power.
- Captured enemy buildings are torn down; capturing a capital still burns its treasury.
- Farm hexes yield 5 coins (farm income + base coin) and the capital hex yields 1, matching the original economy.
- Merge Move requires both units to be fresh: if either has acted, the merged unit loses its move.
- A cut province hands its whole treasury to the largest surviving part (instead of a proportional split).
- Provinces start with 10 coins and nobody earns income in the first round, like the original.
- Lone units without friendly neighbouring hexes starve; bankrupt provinces are zeroed out before losing their units.
- Trees expand once per round with the original spawn chances: palms near water next to a palm (30%), pines inland next to a pine with two trees nearby (20%).

### Changed

- Tree planting was dropped from the build panel: the original game never exposes it in gameplay.
- Lobby settings now have separate "Players" and "Bots" controls; bot seats are reserved in the lobby list and never taken by joining humans.
- The in-game help and README describe the corrected rules.

## 1.0.0 — 2026-12-24

### Features

- Turn-based hex strategy in the spirit of Antiyoy: provinces with treasuries, income, farms, towers and strong towers, unit upkeep and bankruptcy.
- Four unit ranks (Peasant, Spearman, Baron, Knight) with canonical stats, defense zones, jump movement through own province and the Merge Move tactic (merged unit keeps its move if the absorber has not acted).
- Province lifecycle: treasuries are summed on merge, split proportionally on cut with a new capital in the cut-off part, and burned when a capital is captured.
- Trees: palms near water and pines inland, automatic spreading, income blocking and +3 coins for chopping.
- Skirmish vs AI for 2–6 players: three map sizes, three difficulty levels, optional fog of war.
- Serverless WebRTC multiplayer via Trystero: public games with a decentralized lobby, private rooms by code or `?room=CODE` link.
- LAN / Radmin VPN multiplayer mode with manual SDP offer/answer exchange — no internet or signaling server required.
- Undo of any action within the current turn; camera pan/zoom with mouse and touch; RU/EN interface localization.
- Deployment to GitHub Pages via GitHub Actions; CodeQL advanced code scanning.
