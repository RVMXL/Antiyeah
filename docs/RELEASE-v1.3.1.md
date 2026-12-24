[Русский](RELEASE-v1.3.1.ru.md) | English

# Release 1.3.1 — fog that hides, offers that wait, borders that fit

Three visual and flow defects reported in play came from the same kind of root cause: a piece of logic that almost matched the original but cut corners. This release fixes all three.

The fog of war now hides opponents for real. Outside the vision radius the game draws only the terrain — land, water and trees — exactly like the original: the enemy colors, their province borders, buildings and units appear only when they enter the sight of your units and buildings. Previously the fog merely darkened the map, so a bot's capital glowed through the darkness from the very first round, which gave away positions the player was never supposed to know.

Diplomacy proposals became a proper queue instead of a single popup. When several bots propose peace or an alliance around the table, every proposal waits on the diplomacy panel with its own Accept and Decline buttons — the "Дипломатия" button shows a count of pending answers, and nothing is lost if you answer in a different order or a bit later. A proposal that can no longer be honored (the game ended, a side died, or the relation moved on) removes itself. In multiplayer the flow is finally consistent too: the host resyncs the whole state after any proposal is resolved, so every seat sees the same relations, and a client's answer reaches the host reliably.

Province borders were redrawn on the correct hex geometry. The thick border of each province was decided against the mirrored diagonal neighbor — the same check that should have guarded the opposite side — so borders could cut straight through a province between two own hexes and go missing on the diagonal joints facing a real neighbor. The edge-to-neighbor mapping now follows the hexagon's corners, borders wrap each province completely, and a regression test pins the geometry.
