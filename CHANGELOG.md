[Русский](CHANGELOG.ru.md) | English

# Changelog

All notable user-facing changes to this project are documented here. Internal refactoring, file renames and repository structure changes are not listed.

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
