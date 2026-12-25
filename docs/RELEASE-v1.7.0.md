[Русский](RELEASE-v1.7.0.ru.md) | English

# Release 1.7.0 — UI polish: scrollbars, diplomacy window, mobile top bar

## What was ugly, and what replaced it

The diplomacy window used the browser's stock scrollbars — a wide grey vertical bar on the right and, worse, a stray horizontal one at the bottom that appeared whenever an alliance offer's buttons poked out of the window. Every scrollable surface (diplomacy, the create-game menu, any panel) now uses a custom scrollbar drawn in the game's palette: a thin amber thumb on a dark rounded track, with matching Firefox fallback (`scrollbar-width: thin` + `scrollbar-color`), so the bars look native to the interface instead of native to the OS.

The alliance offer cards no longer overflow. The window itself is wider — 430 px on desktop and up to 94vw on a phone (340 px cap on small screens) — its horizontal overflow is clipped, and the Accept/Decline buttons wrap inside their card when the title is long, so a long offer text plus two buttons always fit.

## Mobile top bar: no more "me…"

Nicknames are much longer than the old P1..P8 labels, and on phones the top bar used to answer with ellipsis: "Меню" became "ме…". The pills and the top-bar buttons now wrap their text onto extra lines instead, `overflow-wrap: anywhere` breaks a single long word (people do play under names without spaces), and a small `clamp()` scales the fonts down on narrow screens. The buttons themselves never shrink to zero width — the nickname pills absorb the pressure, so the controls stay tappable and readable at 360 px.

## WebRTC blocked? Now it says so

Players using Brave with the WebRTC Control extension (or any proxy/build that strips the API) saw multiplayer hang silently. When `RTCPeerConnection` is missing entirely, the create/join/lobby screens now show a banner explaining that direct play is impossible and the match will fall back to relays in about 12 seconds — turning a silent freeze into an understandable state. (The extension still needs disabling for direct play; the banner simply tells you why.)

## Verified

- Unit suite: 62/62.
- Playwright screenshots at 1280×800 and 360×640: diplomacy cards with long offer texts keep the buttons inside the window with no horizontal bar; the mobile top bar renders a full long nickname on wrapped lines with "Menu" intact; the banner appears exactly when `RTCPeerConnection` is `undefined`.
- A single-player smoke turn (endTurn → turn 1) runs with zero page errors; the LAN single-file build (`public/antiyeah-lan.html`) is regenerated from the same bundle.
