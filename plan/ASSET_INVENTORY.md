# AW3 asset inventory

## Available assets

| Artwork or sound | Editable source or file | Provenance |
| --- | --- | --- |
| World and Asia Pacific map outlines | `public/world.json`, `public/world-detail.json`, `public/asia-pacific.json`, `scripts/import-map.mjs`, `scripts/import-world.mjs` | Natural Earth Admin 0 country geometry, release v5.1.2. See the [pinned source](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_countries.geojson) and [Natural Earth terms of use](https://www.naturalearthdata.com/about/terms-of-use/). |
| Soldiers, Tanks, Artillery, Industrial Complex, Destroyers, Submarines, Fighter Jet, Triple A guns, AC-130, Battleship, Another nuke | `src/client/icons.ts` | AW3 vector artwork maintained in the project source. |
| ICBM, Fallout Shelter, Europe Pass, Railgun Turret, ChatGPT, Hyperloop Station, Orbital Strike Cannon III, Orbital Interceptor, Country Revive | `src/client/icons.ts` | AW3 vector artwork maintained in the project source. |
| Atlas, state markers, orbital assets, routes, movement and battle effects | `src/client/map.ts`, `src/client/map-assets.ts`, `src/client/world-globe.ts`, `src/styles.css` | AW3 vector artwork and procedural animation. |
| Intro, strike, interception and restoration scenes | `src/client/cinematics.ts`, `src/client/cinema-outcomes.ts`, `src/client/cinema-renderer.ts`, `src/client/cinema-shader.ts`, `src/client/cinema-dynamics.ts`, `src/cinema-outcomes.css` | AW3 procedural artwork and effects, using the imported map for country outlines. |
| Lobby, map and shop music | `public/audio/lobby.mp3`, `public/audio/map.mp3`, `public/audio/shop.mp3` | Original audio identified in the build checklist. |
| Intro, strike, intercept and revive scores | `public/audio/intro.mp3`, `public/audio/strike.mp3`, `public/audio/intercept.mp3`, `public/audio/revive.mp3` | Original audio identified in the build checklist. |
| Order, purchase, march, tank, aircraft, ship and battle cues | `public/audio/order.mp3`, `public/audio/purchase.mp3`, `public/audio/march.mp3`, `public/audio/tank.mp3`, `public/audio/aircraft.mp3`, `public/audio/ship.mp3`, `public/audio/battle.mp3` | AW3 audio files tracked with the project. |

## Remaining asset work

- Detailed 3D unit and structure models, materials and model-level interactions.
- Audio masters, individual creator attribution and confirmation of distribution rights for project artwork and audio before public release.
- Asset compression and reference-device startup and frame-rate checks.
