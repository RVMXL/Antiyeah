Русский | [English](THIRD-PARTY-NOTICES.md)

# Сторонние компоненты

Проект построен на перечисленных ниже сторонних компонентах. Каждый используется под собственной лицензией, текст или ссылка приведены ниже.

## Runtime-зависимости

### Trystero (MQTT-стратегия)
- **Назначение:** мультиплеер без сервера — подключение к комнатам, сигналинг через публичные MQTT-брокеры по обычному WebSocket (WSS), каналы данных для игровых команд и объявлений лобби.
- **Версия:** `@trystero-p2p/mqtt` 0.27.0 вместе с peer-зависимостью `@trystero-p2p/core` 0.27.0.
- **Автор:** [Dan Motzenbecker](https://github.com/dmotz) — репозиторий: [github.com/dmotz/trystero](https://github.com/dmotz/trystero)
- **Лицензия:** MIT
- Текст лицензии доступен в пакетах (`node_modules/@trystero-p2p/*/LICENSE`) и по адресу [github.com/dmotz/trystero/blob/main/LICENSE](https://github.com/dmotz/trystero/blob/main/LICENSE).

### MQTT.js
- **Назначение:** MQTT-клиент поверх WebSocket, на котором работает MQTT-стратегия Trystero — соединения с брокерами для сигналинга.
- **Версия:** 5.16.1
- **Автор:** [контрибьюторы MQTT.js](https://github.com/mqttjs/MQTT.js) — репозиторий: [github.com/mqttjs/MQTT.js](https://github.com/mqttjs/MQTT.js)
- **Лицензия:** MIT
- Текст лицензии доступен в пакете (`node_modules/mqtt/LICENSE`) и по адресу [github.com/mqttjs/MQTT.js/blob/master/LICENSE](https://github.com/mqttjs/MQTT.js/blob/master/LICENSE).

MQTT-стратегия приносит в runtime только свой core-пакет и MQTT.js; прочие runtime-зависимости игра напрямую не использует.

## Зависимости разработки

| Компонент | Версия | Назначение | Автор | Лицензия |
|---|---|---|---|---|
| [Vite](https://github.com/vitejs/vite) | 7.3.8 | сборка и dev-сервер | Evan You и контрибьюторы Vite | MIT |
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | статическая типизация, компилятор | Microsoft | Apache-2.0 |
| [Vitest](https://github.com/vitest-dev/vitest) | 5.1.2 | unit-тесты движка правил | контрибьюторы Vitest | MIT |

Эти пакеты нужны только на этапе разработки и сборки и не попадают в развёртываемый бандл (кроме кода игры, скомпилированного из исходников).

## Игровой дизайн

- Геймплей повторяет механику **Antiyoy** автора **Yiotro** (изначально игра для Android). Antiyeah — независимая реализация тех же канонических правил с нуля на TypeScript; оригинальный код, ресурсы и графика Antiyoy не используются.

## Ресурсы

- Вся графика рисуется программно на HTML5 Canvas; звуки отсутствуют по замыслу. Сторонние изображения, шрифты и аудиофайлы в бандл не включены.
