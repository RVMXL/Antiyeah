[Русский](RELEASE-v1.3.2.ru.md) | English

# Release 1.3.2 — shared sight, separated dialogs, phones that fit, lobbies that answer

Four play reports, four root causes found in the original's behavior and in our own wiring. All fixed in one pass.

Fog of war now works the way the original Antiyoy does for allies: in multiplayer with diplomacy on, every hex owned by an allied player lights up the map, so allies see each other's lands, buildings and movements regardless of distance. The lighting comes from the same sight sources as before — a friendly hex with a unit or a tower illuminates its surroundings exactly like your own. The renderer's fog cache also recomputes on every state event now, because sessions may update the state object in place; previously an alliance made mid-turn could leave the fog stale until the next turn.

The diplomacy panel was reorganized to match the original's split between proposals and actions. Incoming peace and alliance proposals now appear as distinct message cards under an "Incoming proposals" header, with Accept and Decline buttons on the card itself. Below them, under a separate "Players" header, the regular list shows every alive player with the relation and the war / peace / alliance actions. Nothing is mixed into one heap anymore.

The top bar learned to shrink. Status pills (money, round, turn) and the Diplomacy / Menu buttons compress with ellipsis on narrow screens instead of pushing each other past the right edge of a 375-pixel phone — the Menu button stays reachable, and nothing scrolls sideways.

Public game discovery was broken in a quiet way: only hosts ever joined the lobby room, so a phone opening the public-games list had no listener at all and always saw an empty list. Opening the list now joins the lobby on the spot, hosts re-announce their game every 15 seconds (a lost advertisement heals itself), and the announcement carries the diplomacy setting so joiners get the intended mode. Verified end to end: a game hosted in one browser context shows up in the list of another.
