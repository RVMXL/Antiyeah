[Русский](THIRD-PARTY-NOTICES.ru.md) | English

# Third-Party Notices

This project is built with the following third-party components. Each one is used under its own license, reproduced or referenced below.

## Runtime dependencies

### Trystero (MQTT strategy)
- **Used for:** serverless WebRTC multiplayer — room joining, signaling over public MQTT brokers via plain WebSocket (WSS), data channels for game commands and lobby advertisements.
- **Version:** `@trystero-p2p/mqtt` 0.27.0 together with its `@trystero-p2p/core` 0.27.0 peer dependency.
- **Author:** [Dan Motzenbecker](https://github.com/dmotz) — repository: [github.com/dmotz/trystero](https://github.com/dmotz/trystero)
- **License:** MIT
- License text is available in the packages (`node_modules/@trystero-p2p/*/LICENSE`) and at [github.com/dmotz/trystero/blob/main/LICENSE](https://github.com/dmotz/trystero/blob/main/LICENSE).

### MQTT.js
- **Used for:** the MQTT-over-WebSocket client behind Trystero's MQTT strategy — broker connections for signaling.
- **Version:** 5.16.1
- **Author:** [MQTT.js contributors](https://github.com/mqttjs/MQTT.js) — repository: [github.com/mqttjs/MQTT.js](https://github.com/mqttjs/MQTT.js)
- **License:** MIT
- License text is available in the package (`node_modules/mqtt/LICENSE`) and at [github.com/mqttjs/MQTT.js/blob/master/LICENSE](https://github.com/mqttjs/MQTT.js/blob/master/LICENSE).

The MQTT strategy brings only its core package and MQTT.js as runtime dependencies; no other runtime dependencies are used directly by the game.

## Development dependencies

| Component | Version | Usage | Author | License |
|---|---|---|---|---|
| [Vite](https://github.com/vitejs/vite) | 7.3.8 | build tool and dev server | Evan You & Vite contributors | MIT |
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | static typing, compiler | Microsoft | Apache-2.0 |
| [Vitest](https://github.com/vitest-dev/vitest) | 5.1.2 | unit tests for the rules engine | Vitest contributors | MIT |

These packages are used only at development/build time and are not shipped inside the deployed bundle (except code compiled from the game sources).

## Game design

- The gameplay follows the mechanics of **Antiyoy** by **Yiotro** (originally released for Android). Antiyeah is an independent, from-scratch TypeScript implementation of the same canonical rules; no original code, assets or art from Antiyoy are used.

## Assets

- All graphics are drawn programmatically on HTML5 Canvas; all sounds are absent by design. No third-party art, fonts or audio assets are bundled.
