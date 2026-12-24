[Русский](RELEASE-v1.1.0.ru.md) | English

# Release 1.1.0 — the rules brought in line with the original Antiyoy

This release closes the gap between the earlier implementation and the original game's rules. The largest change is a rework of unit movement: a unit now travels along a path of up to four steps through its own province instead of moving within a fixed radius, so units no longer "teleport" across bays and blocked coastlines. A knight (power 4) breaks through any defense, exactly as in the original, while all other units still need a strictly greater power to capture a hex.

The economy now matches the original values. Farm hexes yield 5 coins (farm income plus the base coin) and the capital hex yields 1; provinces start with 10 coins and nobody earns income in the very first round. When a province is cut in two, its whole treasury goes to the largest surviving part instead of being split proportionally. Lone units without friendly neighbouring hexes starve, and a bankrupt province has its treasury zeroed out before its units die.

Combat and maintenance rules were corrected as well. Trees are cut whenever a unit enters the hex — by moving within the province, by capturing a neutral or enemy tree hex, or by recruiting straight onto it; previously a captured tree could survive. Captured enemy buildings are torn down, and capturing a capital still burns its treasury. Merge Move now requires both units to be fresh: if either has already acted this turn, the merged unit loses its move. Trees spread once per round with the original chances: palms near water next to a palm (30%), pines inland next to a pine with two trees nearby (20%).

The bot received its own round of fixes: expansion works again when a province has no free hex left (fresh units drop straight onto capturable border hexes — the flow stalled after the movement rework), and the build panel became province-level like the original: pick an option, then click a highlighted hex. It is no longer hidden on castles, trees or occupied hexes, and a strong tower can be built from scratch or upgrade an existing tower. Tree planting was removed from the build panel because the original never offers it in actual play.

Lobby settings were clarified too: skirmish exposes a single Bots selector (a skirmish always has exactly one human seat), while multiplayer lets bots go up to Players − 1, and raising the bot count automatically raises the total player count. The in-game help and the README describe the corrected rules.
