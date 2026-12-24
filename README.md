[Русский](README.ru.md) | English

# Antiyeah

**Antiyeah** is a turn-based hexagonal strategy in the spirit of the classic *Antiyoy*: capture neutral land, grow your economy, merge units and take over the other players' capitals. Pure client-side TypeScript on HTML5 Canvas with a serverless WebRTC multiplayer — no dedicated game server anywhere.

**Play:** the game is deployed on GitHub Pages — open the repository site (`https://rvmxl.github.io/Antiyeah/`) and start a skirmish.

## Features

- **Canonical Antiyoy rules**: provinces with their own treasuries, income of +1 per hex (a farm hex yields +5), dynamic farm prices (`12 + 2N`), towers and strong towers, unit upkeep, bankruptcy that zeroes the treasury and turns whole provinces' units into trees.
- **Four unit ranks** — Peasant 1/1/10/-2, Spearman 2/2/20/-6, Baron 3/3/30/-18, Knight 4/3/40/-36 (power / defense / price / upkeep). A knight (power 4) breaks through any defense.
- **Defense zones**: capitals and towers cover their hex and all six neighbours; a capture succeeds only when the attacker's power is strictly greater than the maximal defense on the target and all adjacent enemy hexes.
- **Path movement and Merge Move**: a unit walks up to 4 hexes through its own province (BFS, not radius) and can strike an adjacent border hex; two units merge when the sum of their prices is 40 or less, and the merged unit keeps its move only if neither unit has acted yet.
- **Province lifecycle like the original**: merging sums the treasuries and removes the redundant capital, cutting a province hands the whole treasury to the largest surviving part and spawns a new capital in the cut-off part, capturing a capital burns its treasury.
- **Trees with their own lifecycle**: palms settle near the water (30%/turn next to a palm), pines cluster inland (20%/turn, two trees nearby), they block income; cutting one peacefully (a unit entering a tree hex of its own province) pays +3 coins, while trees destroyed by a capture never pay — exactly like the original.
- **Build & recruit from the province panel**: pick an option and click a highlighted hex; a unit can also be dropped directly onto a capturable enemy/neutral border hex (the original "build by attack").
- **Skirmish — one screen or vs AI**: up to 8 sides, any mix of local players and bots ("Players (one screen)" + "Bots"): several humans can share a device and take turns, bots play the rest. Three map sizes, three difficulty levels, fog of war and a diplomacy toggle. Your color is picked from a ten-color palette; every side stays distinct.
- **Multiplayer with independent humans/bots**: the host sets "Players (humans)" and "Bots" separately — the only limit is 8 sides in total, so two friends can easily gang up against a crowd of bots. Every seat picks a distinct color, empty human seats are played by the AI, and a disconnected player who rejoins gets their own seat and side back (a bot fills in while they are away).
- **Serverless multiplayer** over WebRTC with MQTT signaling (Trystero): plain WSS connections to public MQTT brokers — no registration, no database, no BitTorrent tracker traffic. Public lobbies, private rooms by code or link (`?room=CODE`), and a LAN / Radmin VPN mode that exchanges SDP offers by copy/paste — no internet required at all.
- **Diplomacy mode** (optional, skirmish and multiplayer): everyone starts neutral, wars must be declared before attacking a player's hexes, peace and alliances are proposals that bots accept based on their strength, and a cooldown keeps relations from flipping every turn — mirroring the original diplomacy.
- **Undo** of any action inside the current turn, zoom and pan with mouse and touch, full **RU/EN localization**.

## How to play

1. **Goal** — capture the capitals of all other players. A province is a connected group of hexes of one color with its own treasury.
2. **Economy** — every province hex brings +1 coin (the capital hex included); a farm hex brings +5, trees block income (+3 is paid only for a peaceful chop in your own province), a tower costs 1 and a strong tower costs 6 per turn. A province whose treasury is negative at the start of its turn is zeroed out and loses all of its units.
3. **Movement** — a unit walks up to 4 hexes inside its province (path distance, not radius) and captures a neutral or enemy hex adjacent to its route if its power is strictly greater than the defense of the target and all adjacent enemy hexes. Capturing ends the unit's turn; lone units without friendly neighbours starve.
4. **Merging** — click one unit, then a neighbour of the same province: if the sum of the prices is ≤ 40 they merge into a single stronger unit (10 → Peasant, 20 → Spearman, 30 → Baron, 40 → Knight). The merged unit keeps its move only if neither unit has acted yet.
5. **Buildings** — click any hex of your province to open the panel, pick an option, then click a highlighted hex: farms must touch the capital or another farm, towers stand anywhere on your land, strong towers can be built fresh or upgrade an existing tower. Units are recruited the same way — and can be dropped straight onto capturable enemy or neutral border hexes.

6. **Hot seat** — set "Players (one screen)" to 2+ and humans take turns on the same device; the top bar shows whose turn it is and fog of war is applied per seat.

7. **Diplomacy** (when enabled in the settings) — everyone starts neutral. Click a foreign hex (or open the diplomacy panel) to declare war — only then can you attack that player. Propose peace or an alliance from the same panel: bots weigh their strength before answering, and a recent change starts a short cooldown.

Hotkeys: `U` — undo, `Enter` — end turn, `Esc` — deselect. Mouse: left click — select/act, drag — pan, wheel — zoom. Touch: tap — select, one-finger drag — pan, pinch — zoom.

## Multiplayer

| Mode | How it works |
|---|---|
| **Public game** | The host creates a named room; it is advertised in a decentralized lobby room (Trystero over Nostr relays). Other players see the list and join in one click. Empty seats are played by the AI. |
| **Private room** | The host creates a room with a code and shares it (`?room=CODE` link or the 5-character code). |
| **LAN / Radmin VPN** | Both players exchange SDP offer/answer strings manually (copy → paste → copy back). Only the raw WebRTC data channel is used, so no internet or signaling server is needed — it works inside a LAN or a virtual network such as Radmin VPN. |

The host is authoritative: it validates every command, runs the AI seats and resyncs the full state after joins and undos. The game state itself is deterministic (seeded map generation and seeded tree growth), so peers stay in sync by replaying the same commands.

## Development

```bash
npm install
npm run dev       # Vite dev server
npm run test      # vitest: rules engine tests (economy, capture, merge, split, bankruptcy)
npm run check     # TypeScript type check
npm run build     # type check + production bundle into dist/
```

The production build is a static bundle in `dist/`; it is deployed to GitHub Pages by [.github/workflows/deploy.yml](.github/workflows/deploy.yml). Code scanning runs through the CodeQL advanced setup in [.github/workflows/codeql.yml](.github/workflows/codeql.yml).

```
src/core/     hex grid, deterministic RNG, mapgen, provinces, rules, commands, AI
src/render/   camera (pan/zoom), canvas renderer (hexes, borders, units, buildings, fog)
src/ui/       i18n (RU/EN), HUD, menus (skirmish, multiplayer, LAN)
src/net/      Trystero transport, manual-SDP LAN transport, protocol, host/client session
tests/        vitest suite for the rules engine
```

## Structure of the rules engine

- `src/core/rules.ts` — income, defense zones, reachable hexes, capture targets, turn lifecycle (income → tree growth → bankruptcy → elimination), undo snapshots.
- `src/core/commands.ts` — validation and application of every player command (move, chop, capture, merge, recruit, build, undo, end turn).
- `src/core/provinces.ts` — flood-fill provinces with proportional treasury redistribution and automatic capital bookkeeping.
- `src/core/ai.ts` — heuristic bot: farms, border towers, neutral expansion, merges and attacks, scaled by difficulty.

## License

[Apache-2.0](LICENSE) © 2026 RVMXL

Third-party components, their authors and licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Support

If the project turned out to be useful, you can support the author:

* **USDT (TRC-20):** `TCq2uVAyJXj8nhA9vZuE1PPMCVq7zVKUo6`
* **TON / USDT (TON):** `UQCgJWZwDLIZ9DTHslrPIFtrx1grTxR1I9Hm1hlnnlVtkTnG`
* **Solana (SOL / USDT):** `CGEmjACKaVNMVkSmurbz9eNT2jD7eHyuA8qdwLogN5Zz`
* **Monero (XMR):** `47bFVBzXMreKg4TFyFWrS6DPGG762dDnb23a2brw7pXxAHztfBBh1EKjTbCNDmUe4i6TsiLjBVB46b9NYZhJ4hL8QhP5oRy`
* **Bitcoin (BTC):** `bc1qax6cc08q5p0l944de4kapnangzw69nuzd9f53e`
* **Ethereum (ETH):** `0x72f0d50a7b88cc10D48015135215A2b1BD81AD0E`
