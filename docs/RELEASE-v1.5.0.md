[Русский](RELEASE-v1.5.0.ru.md) | English

# Release 1.5.0 — lobby colors for everyone, and bots with a temper

## The stuck-joiner bug, root-caused

A real-network join used to freeze on the default P1..P8 lobby: the newcomer's hello had been sent exactly once, into a data channel that was still racing the host's answer on slow links. When that single message died, three symptoms followed it — no welcome (the joiner saw themselves as P1 and nobody's nick), no colors, and, once the host started the match, no start message either, so the joiner stayed in the lobby watching nothing happen.

The fix is a retry: the joiner repeats the hello every 2.5 s until the welcome arrives (up to a minute), and the host answers every hello idempotently by token, so duplicates cost nothing. The roster — names and colors — is now re-broadcast to all players after every join and every color change, so what everyone sees stays consistent.

Verified end-to-end with a two-agent playtest that mirrors how people actually play: one agent hosted a lobby named test42 as "bratyxa" (orange), the other joined as the second player, picked green **in the lobby**, both sides saw bratyxa/orange and the green pick, the host started the match, and both played turns (the joiner's HUD showed "Round 2 / Your turn").

## Lobby colors, R.E.P.O.-style

Under the seat list there is a palette row. Your current color is highlighted; a color held by another connected player is marked as taken and refuses clicks; everything else is a single click away. The host arbitrates: a joiner's request for an occupied color is answered with a toast, a free one is granted and broadcast to everybody within a second. The host's own pick works the same way. The hello message also carries the color chosen at join time, so newcomers usually land close to their taste already.

## Bots stopped being clones

Previously every bot ran the same heuristic, which is why the opening minutes looked synchronized — everyone offered an alliance at once. Each AI side now rolls three independent traits when the map is generated (deterministically from the map seed, so the same match reproduces, and a rematch deals a fresh cast):

- **Temper** — `aggressive` (early wars, never asks for friendship, bold attacks on enemy land), `opportunist` (the old balanced behaviour), `friendly` (courts peers, delays wars heavily, agrees to peace more readily, prefers economy).
- **Expansion style** — `ring` (grabs the far perimeter first, fills later), `puddle` (compact growth outward from the capital), `spam` (cheap peasant swarms, more units, fewer merges).
- **Building tilt** — `farmHeavy` (low farm reserve, almost no towers), `balanced`, `towerHeavy` (towers early and often, slower farming).

Twenty-seven combinations, reshuffled per match. A bot-vs-bot smoke run (six bots, 45 rounds, diplomacy on) now ends with five declared wars, standing alliances, one extinct passive side and a 0–181 territory spread, with clearly different farm and tower counts per player — instead of the previous synchronized opening.
