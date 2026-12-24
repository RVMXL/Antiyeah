[Русский](RELEASE-v1.0.0.ru.md) | English

# Release 1.0.0 — the first playable version

**Date:** 2026-12-24

The first release of **Antiyeah** — a turn-based hex strategy in the spirit of Antiyoy, implemented from scratch in TypeScript on HTML5 Canvas and deployed on GitHub Pages.

## Highlights

- **Full canonical rules:** provinces with treasuries, income of +1 per empty hex, farms with the dynamic price `12 + 2N`, towers and strong towers with upkeep, unit ranks Peasant/Spearman/Baron/Knight, defense zones over a hex and its six neighbours, strict-power captures, jump movement, the Merge Move tactic, proportional treasury splits with automatic capital spawning, treasury burning on capital capture, tree lifecycle and bankruptcy.
- **Skirmish vs AI:** 2–6 players, three map sizes, three difficulty levels, optional fog of war. The heuristic bot builds farms, guards the border with towers, grabs neutral land, merges units and strikes weak spots.
- **Serverless multiplayer (WebRTC / Trystero):** public games advertised in a decentralized lobby, private rooms by code or `?room=CODE` link, host-authoritative synchronization with deterministic state and full-state resync after undo and joins.
- **LAN / Radmin VPN mode:** manual copy/paste exchange of SDP offer/answer, pure data channel — playable without any internet connection.
- **Comfort UI:** undo within the current turn, camera pan/zoom for mouse and touch, RU/EN localization, recruit/build panels with live prices, fog rendering, victory overlay.

## Infrastructure

- Deployment to GitHub Pages via GitHub Actions (`.github/workflows/deploy.yml`).
- Code scanning by CodeQL in the advanced setup (`.github/workflows/codeql.yml`).
- Unit tests of the rules engine (vitest): economy, farm pricing, capture defense checks, merges, province splits and merges, bankruptcy, undo, serialization roundtrip.

## Installation

No installation is needed: open the GitHub Pages site of this repository. For local development: `npm install`, then `npm run dev` (build — `npm run build`, tests — `npm run test`).

## Notes

- The game is an independent implementation of the Antiyoy ruleset; no original Antiyoy code or assets are used.
