# AW3 / Asian War 3

AW3 has a 2D practice game and shared multiplayer on the 200-entry World board or the 19-country Asia Pacific board. The main **Map** tab opens World. Use the map buttons to switch between separate practice saves. Practice uses a manual **Advance day** control. Shared rounds use a server clock and keep each verified player's match across refreshes and server restarts.

## Run the playtest

Use Node.js 24 or later.

```sh
npm ci
npm run dev
```

Open [the local game](http://127.0.0.1:4173). The server builds the source at startup. Restart it after changing source files.

## Try a shared round

1. Click **Multiplayer** and create an account with a fictional test identity, such as `pilot@bsd48.org`.
2. Read the verification link from the development inbox. Open it in the same browser that requested it.

   ```sh
   npm run inbox -- pilot@bsd48.org
   ```

3. Finish or skip the briefing, then reserve a country. Click the map or use the search and country picker. Try **Holy See** to find Vatican City or zoom into the selected country. A separate browser profile and test address can join as a second player.
4. An owner starts the round from **Round controls**. Inspect your country to buy Soldiers, Tanks, or an Industrial Complex. Queue an army to move to an adjacent country. At the day boundary, the first queued army to a neutral country claims it and income is paid based on the resulting holdings. Rival-controlled countries block movement in this build.

For a local owner playtest, start the server from PowerShell with the following settings. Sign up or sign in as `host@bsd48.org` and verify it through the inbox. The first verified account matching `AW3_OWNER_EMAIL` gains the owner role. The owner can pause and resume the timer, end the round with a recently verified sign-in, and open the next lobby.

```powershell
$env:AW3_OWNER_EMAIL = 'host@bsd48.org'
$env:AW3_DAY_SECONDS = '60'
npm run dev
```

The default day is 24 active hours. `AW3_DAY_SECONDS` changes the day length for rounds started on that server. A running or paused round keeps its day length on restart.

New multiplayer lobbies use **World**. The owner can select **Asia Pacific** in **Round controls** before the round starts. Existing reservations are kept if they are available on the new map.

The server stores accounts, the inbox, reservations, and round snapshots in `.aw3/playtest.sqlite`. Use `AW3_DATABASE` to choose a different database file, including when reading the matching inbox. The development inbox works from the terminal. Deployment email and rival combat are future milestones. [Node.js SQLite](https://nodejs.org/download/release/v24.11.1/docs/api/sqlite.html)

## Checks

```sh
npm test
npm run typecheck
npm run build
```

The build writes browser files to `dist/`. The integration tests open a temporary localhost server. The [build checklist](plan/BUILD_CHECKLIST.md) tracks the remaining stages.

## Map source

Both maps use Natural Earth 1:50m Admin 0 country geometry from release v5.1.2. World has a lighter overview and loads the detailed geometry on zoom. Hatching marks disputed areas, and Antarctica and dependencies outside the approved roster are board-only. [Pinned Natural Earth source](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_countries.geojson)

`src/game/world-roster.ts` is the playable roster. `scripts/world-map-source.mjs` maps source IDs to AW3 IDs and records hand-authored links for islands and exceptions. The importer derives the other land links from shared boundaries and checks that all playable entries can reach the board. World links are abstract game connections. The server uses them for the starter units. Dedicated naval and air staging remain future work.

```sh
node scripts/import-map.mjs path/to/ne_50m_admin_0_countries.geojson
node scripts/import-world.mjs path/to/ne_50m_admin_0_countries.geojson
```
