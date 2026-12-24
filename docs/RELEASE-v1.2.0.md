[Русский](RELEASE-v1.2.0.ru.md) | English

# Release 1.2.0 — diplomacy, color picking and free multiplayer seating

The headline feature of this release is the diplomacy mode, available in both skirmish and multiplayer. Every player starts neutral: a player's hexes can be attacked only after war is declared. Peace and alliance proposals go through the diplomacy panel, bots weigh their own strength before accepting an offer, and every change of relations starts a short cooldown so the state cannot be flipped back and forth. Wars, peace and alliances are undoable like other actions, and all diplomacy state syncs through multiplayer.

Colors are no longer assigned blindly. A ten-color palette — the original supports ten playable colors — is offered in the skirmish and multiplayer settings, and the chosen color always goes to the local player or the hosting seat. Colors never repeat: bots and empty seats take the remaining ones, so every side stays distinguishable on the map.

Multiplayer also became friendlier to real-world interruptions. Reconnecting players get their own seat and side back: a persistent identity token restores the seat even mid-game, and a bot plays it in the meantime so the game does not stall while someone is away.

The multiplayer settings follow the original skirmish semantics now: "Players (humans)" and "Bots" are independent selectors, the only limit is the maximum of 8 sides on the map, and the total side count is displayed next to the controls. Skirmish itself supports up to 8 sides (1–7 bots).

One rule was brought in line with the original exactly: money for trees. The +3 coins are paid only when a unit peacefully enters a tree hex of its own province; trees destroyed while capturing — enemy or neutral — pay nothing to anyone. Previously the capture reward was paid out as well.
