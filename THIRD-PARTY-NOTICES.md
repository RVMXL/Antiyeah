[Русский](THIRD-PARTY-NOTICES.ru.md) | English

# Third-Party Notices

This project is built with the following third-party components. Each one is used under its own license, reproduced or referenced below.

## Runtime dependencies

### Trystero
- **Used for:** serverless WebRTC multiplayer — room joining, signaling over Nostr relays, data channels for game commands and lobby advertisements.
- **Version:** 0.21.8
- **Author:** [tqnym](https://github.com/tqnym) — repository: [github.com/tqnym/Trystero](https://github.com/tqnym/Trystero)
- **License:** MIT
- License text is available in the package (`node_modules/trystero/LICENSE`) and at [github.com/tqnym/Trystero/blob/main/LICENSE](https://github.com/tqnym/Trystero/blob/main/LICENSE).

Trystero itself bundles WebRTC polyfill helpers and relay connectivity; no other runtime dependencies are used directly by the game.

## Development dependencies

| Component | Version | Usage | Author | License |
|---|---|---|---|---|
| [Vite](https://github.com/vitejs/vite) | 7.3.8 | build tool and dev server | Evan You & Vite contributors | MIT |
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | static typing, compiler | Microsoft | Apache-2.0 |
| [Vitest](https://github.com/vitest-dev/vitest) | 3.2.7 | unit tests for the rules engine | Vitest contributors | MIT |

These packages are used only at development/build time and are not shipped inside the deployed bundle (except code compiled from the game sources).

## Game design

- The gameplay follows the mechanics of **Antiyoy** by **Yiotro** (originally released for Android). Antiyeah is an independent, from-scratch TypeScript implementation of the same canonical rules; no original code, assets or art from Antiyoy are used.

## Assets

- All graphics are drawn programmatically on HTML5 Canvas; all sounds are absent by design. No third-party art, fonts or audio assets are bundled.
