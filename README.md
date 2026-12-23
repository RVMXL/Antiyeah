[Русский](README.ru.md) | English

# Antiyeah

**Antiyeah** is a turn-based hexagonal strategy in the spirit of the classic *Antiyoy*: capture neutral land, grow your economy, merge units and take over the other players' capitals. Pure client-side TypeScript on HTML5 Canvas with a serverless WebRTC multiplayer — no dedicated game server anywhere.

**Play:** the game is deployed on GitHub Pages — open the repository site (`https://rvmxl.github.io/Antiyeah/`) and start a skirmish.

## Features

- **Canonical Antiyoy rules**: provinces with their own treasuries, income of +1 per empty hex, dynamic farm prices (`12 + 2N`), towers and strong towers, unit upkeep, bankruptcy that turns whole provinces' units into trees.
- **Four unit ranks** — Peasant 1/1/10/-2, Spearman 2/2/20/-6, Baron 3/3/30/-18, Knight 4/3/40/-36 (power / defense / price / upkeep).
- **Defense zones**: capitals and towers cover their hex and all six neighbours; a capture succeeds only when the attacker's power is strictly greater than the maximal defense on the target and all adjacent enemy hexes.
- **Jump movement and Merge Move**: a unit moves up to 4 hexes through its own province and can strike any border hex directly; two units merge when the sum of their prices is 40 or less, and the merged unit keeps its move if the absorbing unit has not acted yet.
- **Provinces that really behave like provinces**: merging sums the treasuries and removes the redundant capital, cutting a province divides the treasury proportionally and spawns a new capital in the cut-off part, capturing a capital burns its treasury.
- **Trees with their own lifecycle**: palms settle near the water, pines cluster inland, they spread every turn, block income and pay +3 coins when chopped.
- **Skirmish vs AI**: 2–6 players, three map sizes, three difficulty levels and an optional fog of war.
- **Serverless multiplayer** over WebRTC (Trystero): public lobbies with decentralized signaling, private rooms by code or link (`?room=CODE`) and a LAN / Radmin VPN mode that exchanges SDP offers by copy/paste — no internet required at all.
- **Undo** of any action inside the current turn, zoom and pan with mouse and touch, full **RU/EN localization**.

## How to play

1. **Goal** — capture the capitals of all other players. A province is a connected group of hexes of one color with its own treasury.
2. **Economy** — every empty hex brings +1 coin; trees block income (+3 when chopped by a unit), farms give +4, a tower costs 1 and a strong tower costs 6 per turn. A province whose treasury is negative at the start of its turn loses all of its units.
3. **Movement** — a unit walks up to 4 hexes inside its province, jumps over own hexes to any border hex and captures a neutral or enemy hex if its power is strictly greater than the defense of the target and all adjacent enemy hexes. Capturing ends the unit's turn.
4. **Merging** — click one unit, then a neighbour of the same province: if the sum of the prices is ≤ 40 they merge into a single stronger unit (10 → Peasant, 20 → Spearman, 30 → Baron, 40 → Knight).
5. **Buildings** — farms must touch the capital or another farm; towers and strong towers are built anywhere on your land and defend the six neighbouring hexes.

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
