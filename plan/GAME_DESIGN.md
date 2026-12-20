# AW3 / Asian War 3 — Game design

AW3 is a private multiplayer strategy game for the browser. Players choose a starting country on a world map, build an economy, and command stylized units across land, sea, and air. Build the 2D strategy map first, then add an optional 3D command view that submits the same game commands. All prices use fictional in-game currency. The [build checklist](BUILD_CHECKLIST.md) defines the delivery stages.

## Contents

- [Account and first session](#account-and-first-session)
- [World map and roster](#world-map-and-roster)
- [Rounds and administration](#rounds-and-administration)
- [Economy and progression](#economy-and-progression)
- [Unit controls and 3D aiming](#unit-controls-and-3d-aiming)
- [Shop and item rules](#shop-and-item-rules)
- [Cutscenes and assets](#cutscenes-and-assets)
- [Client, server, and web release](#client-server-and-web-release)
- [Defaults to confirm in playtesting](#defaults-to-confirm-in-playtesting)

## Account and first session

1. **Sign up.** Require a real name and a school email. Accept one valid address whose parsed domain is exactly `bsd48.org`, ignoring domain case. Trim outer whitespace and allow ordinary variations in names, including a single name, spaces, hyphens, apostrophes, diacritics and non-Latin characters. Ask for a separate display name used in the game.
2. **Verify.** Email a single-use verification link with a proposed 30-minute lifetime and provide a rate-limited resend flow. Only the server can mark the address verified. Gate the lobby, game API and live connection on the verified account. Reverify any address change before the account regains access.
3. **Play the introduction.** Open the intro after the first successful verification, before entering the lobby. Save completion or skip to the account so it works across browsers. If the player leaves before either action, resume the intro on their next visit.
4. **Pick a map and country.** Show available round cards, starting with **World**, and let players pick an open round. Preview each map with a zoomable world outline, then search or tap an available country and confirm. Regional scenarios may reuse the world data at a later stage. The server assigns each starting country to at most one player per round.
5. **Play.** Enter the waiting lobby if the round is open for signups. When an admin starts it, the map opens with the player's country selected, a starting treasury and a short guided shop-and-move tutorial. A player can reconnect to the same seat.

Store email and real name in private account records. Use display names in the lobby, map, event feed and standings. Keep personal information out of gameplay snapshots, cutscenes and analytics.

### Screen flow

```mermaid
flowchart TD
  SignIn[Sign up or sign in] --> Verify[Verify school email]
  Verify --> Intro{Intro pending?}
  Intro -->|Yes| Scene[Complete or skip intro]
  Intro -->|No| Lobby
  Scene --> Lobby[Map lobby and country picker]
  Lobby --> Reserve[Reserve country and wait]
  Reserve -->|Round starts| Map[Map and country card]
  Map <--> Moves[Moves and order queue]
  Moves --> Treasury[Treasury ledger and activity]
  Map <--> Shop[Shop and deployments]
  Shop <--> Moves
  Lobby --> Admin[Round administration]
  Map --> Admin
  Admin -->|Pause or resume| Map
  Admin -->|End round| Standings[Final standings]
  Standings -->|Open next lobby| Lobby
```

An observer enters the same Map screen after verification and waits for the next round to reserve a seat. Account settings and sound controls are reachable from the lobby and shared board. Eligible owners and admins see round controls in Map. The owner also sees admin invitation and revocation controls.

## World map and roster

**World** is the full map. Use Natural Earth Admin 0 geometry as a starting point. Pin the source release, simplify shapes for two zoom levels, and map the source features to stable AW3 IDs. Keep the geometry and gameplay registry separate. Build explicit links for land borders, sea zones, ports and islands. Provide searchable labels and clickable inset or marker controls for microstates and small islands in both views. Store a separate mask for board-only regions such as Antarctica. [Natural Earth country geometry](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) · [Natural Earth terms of use](https://www.naturalearthdata.com/about/terms-of-use/)

The baseline includes **195 playable entries** covering the 193 UN member states and both observer states. The map label for the Holy See is Vatican City. Offer Cook Islands, Niue, Kosovo, Taiwan and Western Sahara as five additional playable map entries, for **200** selections in the proposed World build. Each has the same ownership and income rules. Use neutral labels and a consistent disputed-boundary treatment. [UN member states](https://www.un.org/en/about-us/member-states) · [UN observer states](https://www.un.org/en/about-us/non-member-states)

| Names | Playable entries in the 195-entry baseline |
| --- | --- |
| A–C | Afghanistan, Albania, Algeria, Andorra, Angola, Antigua and Barbuda, Argentina, Armenia, Australia, Austria, Azerbaijan, Bahamas, Bahrain, Bangladesh, Barbados, Belarus, Belgium, Belize, Benin, Bhutan, Bolivia, Bosnia and Herzegovina, Botswana, Brazil, Brunei, Bulgaria, Burkina Faso, Burundi, Cabo Verde, Cambodia, Cameroon, Canada, Central African Republic, Chad, Chile, China, Colombia, Comoros, Costa Rica, Côte d’Ivoire, Croatia, Cuba, Cyprus, Czechia |
| D–H | Democratic Republic of the Congo, Denmark, Djibouti, Dominica, Dominican Republic, Ecuador, Egypt, El Salvador, Equatorial Guinea, Eritrea, Estonia, Eswatini, Ethiopia, Federated States of Micronesia, Fiji, Finland, France, Gabon, Georgia, Germany, Ghana, Greece, Grenada, Guatemala, Guinea, Guinea-Bissau, Guyana, Haiti, Honduras, Hungary |
| I–M | Iceland, India, Indonesia, Iran, Iraq, Ireland, Israel, Italy, Jamaica, Japan, Jordan, Kazakhstan, Kenya, Kiribati, Kuwait, Kyrgyzstan, Laos, Latvia, Lebanon, Lesotho, Liberia, Libya, Liechtenstein, Lithuania, Luxembourg, Madagascar, Malawi, Malaysia, Maldives, Mali, Malta, Marshall Islands, Mauritania, Mauritius, Mexico, Moldova, Monaco, Mongolia, Montenegro, Morocco, Mozambique, Myanmar |
| N–R | Namibia, Nauru (Naoero), Nepal, Netherlands, New Zealand, Nicaragua, Niger, Nigeria, North Korea, North Macedonia, Norway, Oman, Pakistan, Palau, Panama, Papua New Guinea, Paraguay, Peru, Philippines, Poland, Portugal, Qatar, Republic of the Congo, Romania, Russia, Rwanda |
| S–T | Saint Kitts and Nevis, Saint Lucia, Saint Vincent and the Grenadines, Samoa, San Marino, São Tomé and Príncipe, Saudi Arabia, Senegal, Serbia, Seychelles, Sierra Leone, Singapore, Slovakia, Slovenia, Solomon Islands, Somalia, South Africa, South Korea, South Sudan, Spain, Sri Lanka, State of Palestine, Sudan, Suriname, Sweden, Switzerland, Syria, Tajikistan, Tanzania, Thailand, The Gambia, Timor-Leste, Togo, Tonga, Trinidad and Tobago, Tunisia, Türkiye, Turkmenistan, Tuvalu |
| U–Z | Uganda, Ukraine, United Arab Emirates, United Kingdom, United States of America, Uruguay, Uzbekistan, Vanuatu, Vatican City (Holy See), Venezuela, Vietnam, Yemen, Zambia, Zimbabwe |

Each playable entry needs a unique ID, label and aliases, geometry or marker, at least one legal movement connection, a spawn point, and valid staging locations. Resolve overseas parts and enclaves in a map manifest and test that shared or overlapping outlines select the intended game territory. Small countries start with the same treasury, starter unit and base income as large ones. Landlocked countries can deploy naval units at ports they later control.

## Rounds and administration

A round moves from **Lobby** to **Running**, then to **Paused** or **Ended**. In the lobby, verified players can reserve a starting country. **Start** locks starting selections and creates the match. **Stop / Pause** is the reversible stop control. It freezes movement, combat, orders, income and charge timers together. **Resume** restarts the same clock and match. **End Round** finalizes standings and archives the match after a confirmation. Admins can also schedule a duration or end the round manually. The provisional default is 30 active days, with standings ranked by intact countries held, then liquid treasury. Open a fresh lobby for the next round.

Ship an admin screen with current round status and timer, map and schedule selection, player counts, controls for the round lifecycle, and a record of admin actions. A deployment-configured owner can invite or revoke admins by school email. Already registered users accept against their verified address. New invitees must sign up and verify the matching address before accepting. Require fresh authentication for role changes and end-of-round actions. Check roles server-side, invalidate revoked permissions immediately, retain at least one owner, and record role and game-state changes with the actor, time and outcome.

## Economy and progression

- Give each player the same proposed **$5B** treasury and one starting Soldiers army. Each intact **owned country earns $500M per game day**. Each active **Industrial Complex earns another $500M per game day**. One country with one complex therefore pays **$1B per game day** before bonuses.
- A game day is 24 hours of running match time. At the day boundary, award the listed amount to the owner at that instant. Neutral and ruined countries and disabled structures produce zero. Ownership and transactions at the boundary use the server's event order. Keep accrual running when individual players are offline, and freeze accrual when the entire round is paused.
- Allow one complex per intact country initially. In a successful land capture, transfer control and turn any surviving complex over to the new owner. Remove destroyed structures from the income calculation. A revived country begins without purchased structures.
- When the optional legacy Hyperloop item is enabled, multiply the player's entire base income by `1.1 ^ activeStations`. Two active stations multiply it by 1.21. Round down once at payout, use a proposed limit of five active stations per player for the pilot, and show the calculation in the treasury panel. With $1B base daily income and two stations, the payout is $1.21B.
- Keep an integer treasury ledger with a unique entry for each payout, purchase and refund. The shop shows exact costs, affordability, placement rules, unit availability and any prerequisites. Test the time it takes to reach ordinary, rich and endgame purchases, including the compounding effect of territory and complexes.

## Unit controls and 3D aiming

**Normal item flow**

1. Open the shop, inspect the item, and select a valid placement before confirming. Ground armies enter an owned country, ships deploy in an owned port's sea zone, aircraft use an owned airfield, and structures occupy a country slot. A purchase debits once after the server validates ownership, funds and placement. The nuke enters inventory for a later targeting action.
2. Select a unit or stack in the country panel. Preview legal moves and targets. Choose **Move**, **Attack**, **Defend**, **Hold** or another action offered by that unit. Show the destination, elapsed match time or cooldown, effective range, and expected gameplay effect.
3. Pick a highlighted destination or eligible unit. Review and confirm the order. Display its status in the order queue and report the result in the event feed. Allowed cancels release the previewed reservation or return the unit to its prior position under the item rules.
4. Ground units use adjacent land links or designated port transport links. Sea units travel through authored sea zones. Aircraft act from airfields and return to base after an order. Soldiers can occupy a rival country or claim neutral territory. Soldiers and Tanks can attack only, including against a neutral garrison. On an attack-only win, the army defeats one defending ground army if present and returns to its origin. Air, naval and ranged units can support an occupation.
5. A country needs at least one stationed Soldiers army to remain owned and earn income. Losing or moving its last Soldiers army leaves it neutral with an empty garrison. Stationary installations stay idle there and transfer to incoming Soldiers on occupation. Other stationed ground units and aircraft are removed when the country is abandoned. Initial neutral countries use the configured starter garrison. Keep terrain, fog of war and outcomes consistent across views.

**Terrain and neutral advances**

- A neutral country starts with one garrison unit under the current ruleset. A ground **Move** into neutral territory resolves against its garrison. A higher attack score claims the country. A tie removes the attacking army and one garrison unit. Garrison losses persist into later days.
- The playtest has Open and Rugged terrain. Rugged terrain adds 1 defense when a country has ground defenders, lowers an attacking Tank's strength by 1, and blocks Tank entry by sea. Tanks can use overland links into rugged territory. Terrain is public and remaining garrison strength is visible through scouting.
- Artillery, aircraft and Battleships can support a neutral advance under their existing range and deployment rules. A newly claimed country contributes to the payout at the same day boundary.

**Shared-round scouting**

- Country control and ruined status are public. Players see stationed units and structures in their own countries, in countries one board link from their holdings, and on coasts where they have ships.
- Controlled ports and fleets reveal their own sea zone and adjacent zones. A Destroyer reveals submarines in the sea zone it occupies. Observers see the public board and round standings.
- Each snapshot includes only the viewer's orders, ledger, inventory and private activity. Resolve actions against the current round state. Require another target selection when the selected destination disappears from the legal list.

**Optional 3D command view**

Open a tilted view of the selected country or board area. Drag or use keyboard controls to orbit, adjust zoom, and aim a reticle at highlighted game targets. Resolve the reticle to a stable target ID. Use model animations, unit silhouettes and area previews to show the selected action. In 2D the same targets are available by markers and a keyboard-accessible list. Units, orders, budgets, cooldowns and outcomes remain identical between views. The server authorizes the selected target and resolves the outcome. If a browser cannot render 3D, reopen the same selection in 2D and keep the order draft.

## Shop and item rules

### Normal items

| Item | Price | Role |
| --- | ---: | --- |
| Tanks | $1,000,000,000 | Armored ground army that can hold and capture countries. |
| Soldiers | $500,000,000 | Infantry army used for defense, reinforcement and capture. |
| Destroyers | $2,500,000,000 | Naval escort with a bonus against submarine gameplay units. |
| Submarines | $1,000,000,000 | Stealth naval unit revealed by eligible detection effects. |
| Fighter Jet | $2,000,000,000 | Air unit for intercepting aircraft and supporting battles. |
| Triple A guns | $1,000,000,000 | Placed air-defense structure with a visible protection area. |
| Artillery | $1,000,000,000 | Ground support unit with a ranged attack. |
| AC-130 | $3,000,000,000 | Air support against ground units with a cooldown between missions. |
| Industrial Complex | $2,000,000,000 | Active complex yields $500M per game day. |
| Battleship | $4,000,000,000 | Heavy naval unit with a Railgun Turret mount slot. |
| Another nuke | $50,000,000,000 | One-use strike that ruins a targeted country. Eligible sheltered ground units can survive. |

### Rich items

| Item | Price | Rules |
| --- | ---: | --- |
| ICBM | $10,000,000,000 | One-use inventory order against one ground-army type in a scouted rival country. At the next day boundary it removes only that stack if the same rival still controls the country and the stack still exists. An invalid order releases the item. |
| Fallout Shelter | $20,000,000,000 | Holds up to 20 ground units and gives each sheltered unit a 75% chance against a nuke, 50% against a V1 orbital strike, and 30% against a railgun hit. |
| Europe Pass | $1,000,000,000 | Grants access to Türkiye for a player's visiting armies for the current round. Players can choose it as a starting country and its owner can move its own units normally. Visiting armies still follow ordinary movement and ownership rules. |
| Railgun Turret | $30,000,000,000 | Install in an owned country or on an available Battleship. At each day boundary a turret can target up to four armies of one type in a scouted rival country, within four map links. A ship spends one link reaching its own coast and uses its fleet action to fire. A country turret transfers on capture and is lost on ruin. |
| ChatGPT | $100,000,000 | Unlocks the in-game auto-commander for the current round. Built-in rules propose neutral advances and Industrial Complex purchases. With player opt-in, the commander executes eligible proposals at each active day boundary within the player's daily budget and action limit. It uses normal commands and keeps a private action log. The player can stop automatic actions from the panel. |
| Hyperloop Station (legacy) | $30,000,000,000 | Optional legacy shop item. Each active station multiplies total daily income by 1.1. |
| Orbital Strike Cannon III | $300,000,000,000 | Base one cannon in each occupied country. It earns its first shot after two active game days and can store two. One salvo can lock up to two rival countries at one shot per target. The response window is a quarter of a game day, with a one-second minimum. Reload takes one active day after impact. A successful strike bypasses defenses and shelters and ruins the target country. Losing the base cancels the cannon and its pending strikes. |
| Orbital Interceptor | $150,000,000,000 | An eligible targeted player may buy and activate it only against a charged cannon during the response window. A successful interception destroys the cannon and cancels its pending strikes. |
| Country Revive | $300,000,000,000 | The former owner needs at least $300B in liquid treasury immediately before destruction and pays $300B to revive. Restore the country and its base income with one Soldiers army. |

### Resolution rules

- **Shelter.** Place one shelter in an owned country. Each stationed ground army takes one slot, filled automatically in the order Tanks, Artillery, Soldiers. A shelter transfers on capture and is lost on ruin. The server uses a private round seed to roll once for each sheltered army affected by a hit. Survivors stay stationed after a railgun hit or enter the player's recovery pool when their country is ruined. Redeploy any number of available recovery armies of one type into intact territory that the player owns, which can include a revived country.
- **Orbital.** Use visible **Charging → Charged → Resolving → Reloading** states. The attacker stores charge, queues one or more eligible targets, and sees projected charge consumption. Piercing bypasses the country's ordinary defense bonuses. The response window remains available for interception. Lock the warned targets when the response window opens. The server commits each impact once if the cannon remains active at resolution. The interceptor removes the cannon and cancels all that cannon's still-pending impacts in the same transaction. Resolve ties in favor of a valid intercept received at or before the response deadline.
- **Revival.** Tie eligibility to the loss event and the owner at that time. A player with no intact countries can still access the revival screen if eligible. Accept one claim per loss event, require the territory to remain ruined, and reactivate it atomically with the fee and restoration event. Normal capture, ordinary actions and turnaround timers follow the round's lifecycle.
- **Regular vs. late game.** Author item definitions in a single catalog, including target categories, limits, and scene triggers. Tune charge duration, response duration, stored charges, cooldowns and post-revival opening protection in playtests. Base the rules on abstract board effects and readable counters.

## Cutscenes and assets

Use the same original visual style across the intro and all three special-event scenes. Plan crisp dark-map UI, clear silhouettes, consistent lighting, and a restricted effects palette. The same color, shape and label should identify an important state in the map, HUD and scene.

| Sequence | Trigger and storyboard | Initial duration |
| --- | --- | ---: |
| First-account intro | Successful first verification. A 3D sun rises behind a rotating Earth, lighting its atmosphere before metallic AW III lettering clears the horizon. Devices without WebGL play the SVG version. Enter or skip to the lobby. | 10 sec |
| Orbital strike | A strike has resolved. Lock a crosshair over the highlighted country, show the cannon firing and the shockwave spreading, then hold on the crater. | 8.8 sec |
| Orbital intercepted | An interception has resolved. Keep Earth out of focus behind the interceptor and cannon as the reticle locks, then show the cannon breaking apart. | 8.2 sec |
| Country revived | A revival has resolved. Sweep light through the actual country outline and raise a beacon as the territory is restored. | 8.5 sec |

- Build an asset list with one shop icon per item, map outlines and markers, military silhouettes and faction-agnostic skins, detailed unit and structure models for the 3D view, crater and restoration decals, original interface sounds and a reusable cutscene sound bed. Record source and usage rights for assets and keep editable source files.
- Use consistent icon sizes and readable outlines. Export compressed textures, models and audio with lighter versions for school laptops. Load 3D assets and longer cutscene media on demand.
- Give every sequence captions, a skip button, a reduced-motion/flash option and a static summary. Alert an eligible defender during the orbital response window. Play the result scene after the decision, so cinematics cannot make anyone miss the intercept window.
- Present special scenes to affected players and show a compact feed entry to everyone else. Persist server event IDs to avoid replay after reconnect. Keep the feed description available if a player misses, disables or skips a scene.

## Client, server, and web release

| Area | Plan |
| --- | --- |
| Shared game package | Stable IDs, commands, item definitions, map rules, event contracts, visibility rules and deterministic resolution. Keep browser rendering and storage outside this package. |
| Browser client | TypeScript UI with a 2D map renderer and a lazy-loaded WebGL 3D scene. The HUD, keyboard controls, click/tap actions and event feed continue to work when 3D is disabled. |
| Game server | Scala API for authentication, catalog, admin actions and commands. Serve the TypeScript browser build at the same origin. Use the shared board and catalog data and a live connection for ordered events, reconnection and updated snapshots. Validate and resolve multiplayer commands on the server, and filter game information to the logged-in player's permissions and visibility. |
| Persistence | Use PostgreSQL for players, roles, rounds, map versions, ownership, inventories, orders, event records and the ledger. Store currency in integer units and serialize exact values safely. Use transactional updates and unique request and event IDs so retries and simultaneous commands produce one correct outcome. |
| Web export | Build the browser client into deployable static files and deploy the game API and database alongside it. Configure HTTPS, the verification mail sender, the asset host and production environment settings. Keep secrets on the server. Test the production build and a rollback in staging before release. |

Test on keyboard, mouse and touch with the intended school Chromebook included in the reference devices. Start with targets of a usable authenticated 2D map within five seconds on the staging test connection and a stable 30 fps in a representative 3D scene on the reference device. Keep 2D playable during asset loading and on browsers without working WebGL.

## Defaults to confirm in playtesting

- Validate the $5B opening treasury, 30-active-day round, capture pace, starting positions, daily boundary payout, late-join policy, and how reachable $300B purchases are.
- Confirm contested geography presentation, the five extra map entries, and how Türkiye access should work when visiting a country or crossing a corridor.
- Confirm whether revival uses $300B solely as a wealth qualification or also as a fee. Confirm whether V1 should be a playable legacy scenario or a ruleset retained for the shelter's 50% value. World defaults to Cannon III.
- Tune ordinary unit stats, shelter occupancy, railgun edge cases, orbital charge cap and intercept window, and legacy Hyperloop availability. Keep the listed item prices and daily earnings as the baseline.
