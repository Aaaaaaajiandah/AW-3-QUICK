# AW3 / Asian War 3

AW3 runs shared rounds on the 200-entry World globe or the 19-country Asia Pacific board. Open **Map** to join a lobby, view territory and stationed forces, or manage the round as an admin. Shared rounds use a server clock and keep each verified player's match across refreshes and server restarts.

**Moves** holds army and fleet orders, inventory, targeting controls, the order queue, and recent activity. **Shop** lists every item and opens purchases once you join a running round. When an action uses the map, choose a highlighted country to set its destination or target.

The Map round status shows the number of reserved or participating players, open seats, build version, connection and active game time. Pausing freezes the countdown and queued orders. The final standings appear on Map when play ends.

Open the speaker in the header or Cutscenes and choose **Turn on sound**. **Music** controls the lobby, map, shop, and cutscene scores. **Sound effects** controls purchases, orders, marching footsteps, tank tracks, aircraft flybys, ships under way, and battles. Both levels are saved in your browser. **Mute all sound** keeps your settings.

When a day resolves, the map animates unit movement and briefly marks your battle sites. Land battles, naval engagements, and strikes have distinct markers. With reduced motion enabled, battle markers stay still.

## Run the playtest

Use Node.js 24 or later for the TypeScript client build and JDK 17 with sbt for the Scala backend.

```sh
npm ci
npm run dev
```

Open [the local game](http://127.0.0.1:4173). `npm run dev` builds the browser files and launches the Scala server. Restart it after changing source files. With the browser already built, `cd backend` and `sbt run` also start the server.

When `.aw3/local-admin.verifier` is present, `npm run dev` offers **Local admin sign-in** under **Map** on `127.0.0.1`. The username is `admin`, and the ignored file holds a salted password verifier. To remove local admin access, remove that file and restart the dev server. Hosted mode uses verified school accounts.

## Try a shared round

1. Open **Map** and create an account with a fictional test identity, such as `pilot@bsd48.org`.
2. Read the verification link from the development inbox. Open it in the same browser that requested it.

   ```sh
   npm run inbox -- pilot@bsd48.org
   ```

3. Finish or skip the briefing, then reserve a country. Click the map or use the search and country picker. Try **Holy See** to find Vatican City or zoom into the selected country. A separate browser profile and test address can join as a second player.
4. Start the round from **Map → Round administration**. Open **Shop** to buy items and choose where to deploy them. Fighter Jets and AC-130s deploy at airfields in starting countries. Use **Moves** to queue **Move**, **Attack**, **Defend**, or **Support** orders. Orders resolve at the day boundary before income is paid.
5. Buy Destroyers, Submarines, or a Battleship in an owned port. Select a coastal country in **Moves** to see its sea zone, available ships, and visible contacts. Fleets can sail to neighboring sea zones, engage local contacts, and support coastal attacks with a Battleship.
6. Open **Treasury ledger** beneath the match totals to see your last 20 transactions and the balance after each. Each owned country earns $500M per game day and each active Industrial Complex adds $500M.
7. Open **Inventory** to buy **Another nuke** for $50B and review an order against an intact rival country. A successful strike consumes the item at the next day boundary. The country becomes ruined, loses its stationed units and structures, and stops paying income. The **Your countries** picker tracks the remaining countries you hold.

Country control appears on the shared map. Inspect a neighboring country to see its scouted units and structures. Ports and fleets reveal nearby waters, and a Destroyer can detect submarines in its own zone. A capture updates scouting and income at the day boundary.

Drag World to rotate the globe. The map toolbar can switch it to a flat map, which you can drag to pan. Use the wheel, pinch, or zoom buttons to get up to 96× magnification. With the map focused, use arrow keys to turn or pan, `+` and `-` to zoom, and `Home` to zoom out. A close view draws one full-size icon per visible unit or stationary structure. Live cannons and interceptors follow tracks around the globe. Flat and regional maps show them in an **Orbit** inset. Use **Orbit view** to zoom out and see the tracks.

Use **Place on map** in the Shop or **Choose on map** for army and fleet orders. Select a highlighted country directly or use the eligible target list above the map. Switching between World views retains the target. A check mark indicates your territory, a square indicates another player, a ring indicates selection, a warning triangle indicates a pending strike, and a cross indicates a ruined country. Country markers also describe these states to screen readers.

Open **Rich shop** to buy a $1B Europe Pass or a $10B ICBM. Ground moves and attacks into Türkiye require a pass unless you already control it. Türkiye remains available as a starting choice. An ICBM order targets one scouted rival ground stack of the selected unit type at the next day boundary.

Select an owned country and buy a $20B **Fallout Shelter** in the Rich shop. It shelters up to 20 ground armies, in the order Tanks, Artillery, Soldiers. Each sheltered army has a 75% chance to survive a nuke. Use the **Recovery pool** after an impact to redeploy survivors into an intact country you control.

Buy a $30B **Railgun Turret** for an owned country or an available Battleship in the selected waters. Open **Railgun targeting** to preview scouted stacks within four map links and queue a shot at up to four armies of one type. A ship uses one of those links to reach the coast and spends its fleet action on the shot. Sheltered survivors stay stationed.

The $100M **ChatGPT** shop item unlocks the built-in **Auto-commander** panel. Accept a proposal to advance into neutral territory or build an Industrial Complex. Automatic orders are opt-in and use your daily spending and action limits. **Stop automatic orders** returns to proposals, and the panel shows the recent action log.

Set `AW3_ENABLE_HYPERLOOP=true` before starting the server to enable $30B Hyperloop Stations in newly started rounds. Select an owned country to purchase one station there. The **Treasury ledger** shows the base payout multiplied by 1.1 for each active station, up to five. A captured station transfers with its country. If you control more than five stations after a capture, five count toward the payout.

Soldiers have 2 attack and 1 defense. A country needs at least one stationed Soldiers army to stay yours and pay income. **Occupy rival country** and neutral advances use Soldiers. Tanks have 3 attack and 2 defense and can use **Attack only** against rivals and neutral garrisons. A winning attack-only order defeats one defending ground army and returns the attacker to its origin. A tie removes the attacker and one defender. **Defend** adds 1 to a stationed army's defense for that resolution.

When the last Soldiers army leaves or is lost, the country becomes neutral with no garrison. Its Industrial Complex, Triple A guns, Fallout Shelter, Hyperloop Station, and land Railgun Turret stay idle until Soldiers occupy it again. Other stationed ground units and aircraft are removed on abandonment. Fleets keep their sea positions.

Neutral countries start with one garrison unit. **Move** into a neutral country to contest it, and check the route preview for garrison defense. Rugged terrain grants defenders +1, lowers Tank attack by 1, and blocks Tank landings by sea. A tie removes one garrison unit along with the attacking army.

Artillery costs $1B and adds 1 defense while stationed. It moves only between countries you control. A **Support** order adds 1 strength to the next eligible attack or neutral advance you send that day, up to two board links from the Artillery. Each attack or advance can use one Artillery order, one aircraft order and one Battleship order. Artillery stays where it is stationed during support. If no attack or advance uses the order, it expires at the day boundary.

For a local owner playtest, start the server from PowerShell with the following settings. Sign up or sign in as `host@bsd48.org` and verify it through the inbox. The first verified account matching `AW3_OWNER_EMAIL` gains the owner role. The owner can pause and resume the timer, end the round with a recently verified sign-in, and open the next lobby.

```powershell
$env:AW3_OWNER_EMAIL = 'host@bsd48.org'
$env:AW3_DAY_SECONDS = '60'
npm run dev
```

The default day is 24 active hours. `AW3_DAY_SECONDS` changes the day length for rounds started on that server. A running or paused round keeps its day length on restart.

New multiplayer lobbies use **World**. The owner can select **Asia Pacific** in **Round administration** before the round starts. Existing reservations are kept if they are available on the new map.

Use **Skip days** in **Round administration** to move the multiplayer clock forward and resolve the skipped days. A paused round stays paused. Skipping through the final day closes the round and requires a recent sign-in.

Open **Manage admins** from **Round administration** to invite a school email. The recipient can accept from the multiplayer lobby after verifying that address. The owner can cancel pending invitations or revoke active admins. An invitation expires after seven days. Changes require a sign-in verified within the last ten minutes and appear in the owner's access history.

The Scala server opens the same `.aw3/playtest.sqlite` database as the original prototype, including accounts, sessions, reservations, and round snapshots. Use `AW3_DATABASE` to choose a different database file, including when reading the matching inbox. The development inbox works from the terminal. All 11 normal shop items are available in shared rounds.

## Hosting

Deploy the Scala server on a host that supports a JVM runtime or Docker. One service can serve the compiled TypeScript client, API, and live lobby at the same HTTPS origin. Keeping SQLite for a pilot requires persistent storage, with `AW3_DATABASE` pointing to a file on that volume. The release design calls for managed PostgreSQL.

### Verification email

Verify a sending domain in Resend and turn off click tracking so the sign-in link goes directly to AW3. The sender can use your own domain. Recipients must have a `bsd48.org` address. [Resend verified domains](https://resend.com/docs/dashboard/domains/introduction)

Set all three values in the Scala server's environment.

| Variable | Value |
| --- | --- |
| `AW3_PUBLIC_ORIGIN` | Public HTTPS origin such as `https://game.example.com`, without an app path |
| `AW3_RESEND_API_KEY` | Resend sending key stored as a hosting secret |
| `AW3_MAIL_FROM` | A verified sender such as `AW3 <verify@example.com>` |

Serve the public origin through the host's HTTPS proxy. Set `AW3_BIND_HOST=0.0.0.0` when the proxy reaches the Scala service over a container network. The server uses `AW3_PORT` or the host's `PORT`. Hosted mode uses secure cookies and sends signup, sign-in, and email-change links by email. Open a link in the browser that requested it. Links expire after 30 minutes and work once.

For a localhost playtest, leave the three hosted values unset and use the development inbox. Verify delivery to a real school mailbox and test database backup and restore on staging before the pilot.

## Checks

```sh
npm test
npm run test:backend
npm run typecheck
npm run build
```

The build writes browser files and a generated board and shop catalog to `dist/`. Scala reads that catalog at startup. The TypeScript tests cover local gameplay and geography. The Scala tests cover account and round behavior. The [build checklist](plan/BUILD_CHECKLIST.md) tracks the remaining stages.

## Map source

Both maps use Natural Earth 1:50m Admin 0 country geometry from release v5.1.2. World has a lighter overview and loads the detailed geometry on zoom. Hatching marks disputed areas, and Antarctica and dependencies outside the approved roster are board-only. [Pinned Natural Earth source](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_countries.geojson)

The [asset inventory](plan/ASSET_INVENTORY.md) tracks shop icons, map artwork, original audio, cutscenes and outstanding model work.

`src/game/world-roster.ts` is the playable roster. `scripts/world-map-source.mjs` maps source IDs to AW3 IDs and records hand-authored links for islands and exceptions. The importer derives the other land links from shared boundaries and checks that all playable entries can reach the board. Shared rounds use separate fleet routes from `src/game/sea.ts`. That board combines island links with authored coastal lanes and uses the coastal country names for port zones. Starting countries host the playtest airfields.

```sh
node scripts/import-map.mjs path/to/ne_50m_admin_0_countries.geojson
node scripts/import-world.mjs path/to/ne_50m_admin_0_countries.geojson
```
