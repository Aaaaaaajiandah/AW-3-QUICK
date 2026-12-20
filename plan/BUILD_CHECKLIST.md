# AW3 / Asian War 3 — Build checklist

Use this checklist with the [game design and complete country roster](GAME_DESIGN.md). Complete each stage's exit check before relying on it in a later stage. Leave a staging link, test result, screenshot or short playtest note at each exit.

## Contents

- [Stage 0 — Approve scope and prototype](#stage-0--approve-scope-and-prototype)
- [Stage 1 — Set up the client, server, and accounts](#stage-1--set-up-the-client-server-and-accounts)
- [Stage 2 — Build the world and map picker](#stage-2--build-the-world-and-map-picker)
- [Stage 3 — Add admin and round controls](#stage-3--add-admin-and-round-controls)
- [Stage 4 — Build the economy and regular gameplay](#stage-4--build-the-economy-and-regular-gameplay)
- [Stage 5 — Add rich items and late-game rules](#stage-5--add-rich-items-and-late-game-rules)
- [Stage 6 — Produce assets and optional 3D aiming](#stage-6--produce-assets-and-optional-3d-aiming)
- [Stage 7 — Ship four cutscenes](#stage-7--ship-four-cutscenes)
- [Stage 8 — Export, playtest and launch](#stage-8--export-playtest-and-launch)

## Stage 0 — Approve scope and prototype

- [ ] Settle the World roster, map boundary presentation and how additional playable map entries appear in the picker.
- [ ] Confirm opening funds, active game day, round length, victory scoring, and the difference between pause and end.
- [ ] Confirm proposed behavior for ICBM, Europe Pass, Cannon III piercing, V1 shelter odds, the legacy Hyperloop, and the revival fee.
- [x] Sketch the account-to-game flow, lobby, map, country card, shop, treasury, order queue and admin screen. See the [screen flow](GAME_DESIGN.md#screen-flow).
- [x] Build a throwaway browser map prototype. Confirm that a player can select a microstate, follow a movement link, and switch a selection between views.
- [ ] Log the reference Chromebook, browser matrix, accessibility targets, asset budget and expected pilot player count.

**Exit check.** A reviewer can follow the screen flow and identify every rule that needs a playtest decision.

**Prototype available.** The [local playtest](../README.md) covers country selection on a regional 2D map, including the Singapore marker, as well as movement links, a starter shop, and daily income. It supports two zoom levels and uses manual day advancement.

## Stage 1 — Set up the client, server, and accounts

- [x] Set up the browser client, shared game types and server code. Make type checking, tests, and production build scripts runnable from a clean checkout.
- [x] Define persisted accounts, verification, sessions and roles. Configure a development mail inbox and keep deployment mail secrets on the server.
- [x] Implement sign-up with required real name, exact `bsd48.org` email domain validation, and a separate public display name.
- [x] Add expiring single-use verification links, behavioral limits on sign-ups and resends, logout and re-verification after an address change.
- [x] Protect the lobby, game endpoints and live connection with the same verified-account rule. Keep names and emails out of gameplay responses and game telemetry.
- [x] Test allowed domain case variants, malformed addresses, other domains, subdomains and suffix lookalikes. Cover rejected and replayed verification links.
- [x] Add the saved intro completion or skip state and connect it to a placeholder scene for the first verified session.

**Exit check.** A new player can register and verify with an eligible test mailbox. An unverified or ineligible account cannot join, submit a command or subscribe to game events.

**Local account and lobby playtest.** Tests cover verification using the development inbox, access to the lobby, shared commands and live stream, email changes, and two simultaneous attempts to reserve one country. Hosted email delivery is implemented through Resend. An integration test covers provider retries, the public HTTPS link, secure cookies, and using a link once in the browser that requested it. Staging still needs a verified sender and a real school-mailbox test.

**Account access tests.** HTTP and live-stream tests reject unsigned, intro-pending, logged-out, unverified and ineligible sessions. Gameplay snapshots and stream frames contain the public display name and exclude the fixture's private real name and school email. The local admin exception remains confined to the configured development server.

## Stage 2 — Build the world and map picker

- [x] Pin and import the Natural Earth release. Document the geometry mapping and label overrides for the [195 baseline entries and five extras](GAME_DESIGN.md#world-map-and-roster).
- [x] Produce zoom-level geometry, a world outline, coastline and borders, and selection markers for microstates, enclaves and small islands.
- [x] Define stable IDs and authored land, sea, airfield, port and island links. Separate visual-only regions from territories that can be owned.
- [x] Build **World** as the full launch map and provide map configuration for later regional scenarios. Implement preview, search, accessible country list, map selection and country confirmation.
- [x] Prevent two players from claiming the same starting country, including simultaneous claims.
- [x] Validate all 200 playable entries against the approved roster. Require a valid selection, spawn, movement link, asset reference, and a full ownership and income cycle for each.
- [x] Check tiny territories, landlocked countries, remote islands, enclaves, overlapping markers, cross-map wrap and continent-spanning viewport changes.

**Exit check.** Every World entry is visible and playable, and the same country can be selected from the map and the search list.

**World board playtest.** The same round engine now runs World and Asia Pacific. Tests cover every roster entry, both geometry levels, one movement and income cycle per entry, and map changes with existing reservations. The browser playthrough covers Vatican City by alias and keyboard marker, Cook Islands on a narrow screen, and a live World move into Italy.

**Full-roster server playtest.** The Scala suite reserved each of the 200 World entries in its own one-day round, verified the starting army and airfield, resolved a supported advance along a valid link, and confirmed two occupied countries and the corresponding $1B payout. Land links and coastal lanes are reciprocal, ports are identified by their sea routes, and each starting seat receives an airfield. Client tests cover searchable IDs, both geometry assets and visible starter unit glyphs. A two-player Chrome playtest covered Vatican City beside Italy, Fiji's wrapped route across the dateline, Cook Islands at 390px width and selection across globe hemispheres.

**Map controls and asset icons.** The practice map, country picker, and shared board use the same camera. World opens as a rotatable globe with a flat-map toggle. Wheel, pinch, and keyboard zoom reach 96×. Close views draw individual units and structures with fixed-size glyphs, using only owned or scouted data. Globe tests cover hemisphere clipping and both spacecraft in the orbit preview.

## Stage 3 — Add admin and round controls

- [x] Bootstrap the first owner from deployment configuration. Add verified school email invitations and admin revocation in the admin screen.
- [x] Enforce admin and owner permissions on the server, require fresh authentication on sensitive controls and add an auditable record of changes.
- [x] Build Lobby, Running, Paused and Ended states. Add Start, Stop / Pause, Resume and End Round actions with clear labels and current status feedback.
- [x] Add an admin day skip that resolves orders, payouts, and pending impacts while preserving the clock's running or paused state.
- [x] Surface open country reservations, active time, player count, game version and final standings.
- [x] Lock starting seats when a round starts. Select the map and match duration during setup. Allow a new lobby after the prior round ends.
- [x] Persist and restore state after refresh or a server restart. Make concurrent admin actions resolve in server order and reject invalid transitions.
- [x] Verify that pausing freezes day payout timers, movement, cooldowns, charge windows and pending impacts. Resume with the same remaining times.

**Exit check.** An owner can add an admin by verified school email. That admin can start, stop, resume and end the match. A player account and a revoked admin cannot use those controls.

**Local round playtest.** A verified configured owner can manage a World or Asia Pacific round and invite an admin by school email. The recipient verifies that address and accepts from the lobby. Tests cover canceled and expired invitations, fresh sign-in for sensitive actions, delegated round controls, immediate revocation, and an owner-only access log. Round tests cover locked reservations, paused time through restart, manual and scheduled endings, and a clean next lobby.

**Round overview and clock playtest.** The Map toolbar shows available reservations, reserved or participating player count, build version, connection status, active time, days and next payout. A two-player Chrome round confirmed these totals, preserved admin setup drafts during another player's reservation, froze three queued orders and the clock on pause, then resumed, resolved orders and displayed final standings. Scala tests held payouts, movement, aircraft rest, orbital charging and response windows at their paused times through restart.

## Stage 4 — Build the economy and regular gameplay

- [x] Use Map for the shared lobby, territory, and round overview. Put the order queue, inventory, and item controls in Moves, with purchases in Shop.

- [x] Open a running round with the planned treasury and starter army. Show the player's countries, income, orders, inventory and assets.
- [x] Implement ordered game days and ledger payouts. Verify **$500M per intact owned country per day** plus **$500M per active Industrial Complex per day**.
- [x] Build the normal shop with the [11 specified items and prices](GAME_DESIGN.md#normal-items). Implement purchase, valid placement, deployment and the one-use nuke inventory flow.
- [x] Implement ground, sea and air movement, support and defense interactions, cooldowns, capture, ruin and event reporting. Give each normal unit its own type, legal actions and role.
- [x] Implement fog of war, legal-target preview and confirmation. Verify that ownership changes affect placement, visibility, capture and the next income payout.
- [x] Handle simultaneous purchases, insufficient funds, duplicate requests, reconnects and ground, sea and air targets that become invalid before a command is accepted.
- [x] Test a boundary-time capture, disconnect across payout, pause across payout, and retry after the ledger transaction commits. Include one country plus one complex paying **$1B per day**.

**Exit check.** Two verified players can start a round, buy and command regular units, resolve a capture, reconnect, and see one correct payout.

**Ground gameplay available.** A running World or Asia Pacific round starts each reserved seat with $5B and one Soldiers army. Shared purchases, linked moves, neutral claims, ground attacks, and defenses resolve on the Scala server. The country panel shows legal destinations and unit stats. Tests cover guarded ties, capture and Industrial Complex transfer before the payout, paused combat orders, and later orders canceled when their army is lost.

**Artillery playtest.** The $1B Artillery supports one attack within two board links while remaining stationed. The map shows targets in range. Tests cover supported capture, range and placement checks, and unused support orders.

**Treasury playtest.** The Scala server saves each player's opening balance, purchases and daily payouts in the same transaction as round changes. The shared board shows the player's 20 latest entries. Two browser sessions verified a $2B purchase, a $1B payout for one country with a complex, a $500M payout for a country by itself, and private history after reconnect. Server tests verify that a captured complex pays its new owner and that pauses, restarts and purchase retries preserve the ledger.

**Air playtest.** Starting seats serve as fixed airfields, including after capture. Fighter Jets can support an attack within two board links or intercept over their base. The AC-130 supports from up to three links away and rests one game day after a mission. Triple A guns protect their country from the first air support mission each day. Two browser sessions verified airfield placement, target previews, a supported capture, and the visible cooldown. Server tests cover separate interceptions and cooldown persistence.

**Naval playtest.** Destroyers, Submarines, and Battleships deploy from owned ports. World has 86 port zones and Asia Pacific has 13. Two browser sessions verified purchase, sailing into rival waters, local submarine detection, and an engagement. Server tests cover landlocked deployment rejection, repeat purchases, canceled orders after ship loss, and Battleship support during a coastal capture.

**Inventory playtest.** All 11 normal items are available at their planned prices. The **Your countries** picker tracks intact holdings. Two browser sessions verified the $50B inventory purchase, target preview and confirmation, one-use resolution, and the ruined map state with zero income after reload. The Scala server keeps the item reserved until the next running day boundary. A second order against a country ruined earlier in the same resolution returns its item to available inventory. Server tests cover retries, cancellation, pauses, restarts, blocked land orders, and offshore fleets staying in their sea zone.

**Scouting playtest.** The public board shows country control and ruined status. Each player sees stationed forces and structures from their own countries, neighboring countries, and coasts where they have ships. Ports and fleets reveal nearby waters. Three verified browser sessions confirmed that a capture reveals new units and ships, transfers an Industrial Complex, and pays the new owner $1.5B for two countries and the complex. The former owner lost scouting and received $0. The capture and updated view persisted after reconnect. Server tests reject stale ground, air, and sea targets and verify that two simultaneous purchases competing for the same balance produce one debit.

**Terrain and neutral-garrison playtest.** Rugged terrain protects defending armies, reduces Tank attack, and blocks Tank landings by sea. Neutral garrisons persist casualties and can be challenged with a ground advance supported by Artillery, aircraft or a Battleship. Two verified browser players confirmed the blocked sea route, Nepal's persistent garrison loss, Bhutan's capture with Artillery support, and the $1B payout for two owned countries. This completes the Stage 4 checklist.

**Occupation and stationary structures.** Tests verify that moving or losing the last Soldiers army neutralizes the country before payout. Tanks can attack, and Soldiers must occupy to take control. Stationary structures stay idle in vacated territory, survive reload, and activate for the next occupant.

## Stage 5 — Add rich items and late-game rules

- [x] Populate the [nine rich shop entries](GAME_DESIGN.md#rich-items) with the stated prices and eligibility. Label entries whose gameplay is pending.
- [x] Implement ICBM as an abstract board action against one scouted rival ground stack. Apply the Europe Pass rule for Türkiye without blocking it as a starting pick.
- [x] Implement Fallout Shelter with 20 ground-unit slots and deterministic 75% nuke, 50% V1 and 30% railgun survival rules. Verify full capacity, eligibility and the recovery pool.
- [x] Implement the Railgun Turret in a country and on a Battleship. Verify the four-map-link limit, four-army cap and legal shot previews.
- [x] Implement the auto-commander shop item with proposals, optional auto-orders, a player-set daily budget and action limit, a stop control, and one action log. Validate orders through the normal rules.
- [x] Implement the optional Hyperloop Station and test the total-income multiplier at zero, one, two and the maximum number of active stations.
- [x] Add Orbital Strike Cannon III charge, reload, piercing, multiple pending targets, defender alerts and crater state.
- [x] Add the $150B Orbital Interceptor. Verify purchases are restricted to the charged response window and that a successful intercept removes the cannon and cancels all pending shots from it.
- [x] Add Country Revive using the recorded $300B pre-loss wealth qualification and a $300B revival fee. Verify restored ownership, starter army and income, including the defeated player's last country.
- [x] Test multi-target strikes, competing interceptions at the deadline, pause and restart, canceled salvos, and replayed revival claims.

**Exit check.** A staging scenario covers a multi-target orbital strike, a successful interception and a valid country revival. Economy playtests measure time to each price tier.

**Local rich-shop tests.** The shop lists all nine items and supports purchases of the ICBM, Europe Pass and optional Hyperloop. Scala tests cover private inventory, a pass expiring with its round, competing orders for the same stack, an ICBM resolving once after pause and restart, and Hyperloop income through capture and ruin. A stack is one ground-army type stationed in a scouted rival country. Hyperloop is opt-in for newly started rounds.

**Local orbital and revival tests.** Owned and scouted cannons, cannons targeting the viewer, and recent visible interceptions travel on orbital tracks. Flat and regional maps show those tracks in an Orbit inset. Local tests cover charge limits, targeting privacy, an interception at the exact deadline, both strikes in a salvo, destruction after an expired window, cancellation on loss of the base, and early and duplicate requests. A successful revival restores one Soldiers army and resumes base income. Craters from saves made before loss tracking have no recorded qualification.

**Fallout Shelter tests.** A $20B shelter protects up to 20 stationed ground armies. A server test filled every slot, resolved a nuke after pause and restart, and redeployed survivors once from the private recovery pool. The V1 survival chance has a deterministic rules test, and the design leaves V1 availability open for a legacy scenario.

**Railgun tests.** The $30B turret mounts in an owned country or on an available Battleship. Target previews and server checks cover the four-link and four-army limits, including the ship-to-coast link. Server tests verify that shelter survivors stay stationed, shots resolve once after pause and restart, a turret travels with its ship, and a sunk ship loses its pending shot.

**Auto-commander tests.** The $100M shop unlock starts in proposal mode. The built-in rules suggest neutral advances and Industrial Complex purchases. Automatic execution requires opting in and runs at day boundaries. Server tests cover private proposals, request retries, spending and action limits, restart persistence, and stopping during a pause.

## Stage 6 — Produce assets and optional 3D aiming

- [x] Finalize the art direction, map palette and readable ownership, selection, danger and ruined states. Verify each state has a shape, icon, pattern or label.
- [ ] Deliver shop icons for all 20 items, unit silhouettes, interface art, detailed models, materials, animations, impact and restoration effects, and original UI sounds. Record authors and rights in the asset inventory.
- [ ] Build the 3D camera, zoom, aim reticle, target highlighting, keyboard navigation, and touch controls. Resolve every selected model to its shared target ID.
- [x] Confirm targeting parity on regular items across ground, naval and aerial scenarios. The same snapshot and command yields the same result in either view.
- [ ] Support a 2D fallback during model loading, device compatibility errors and WebGL context loss. Preserve the current country and order draft.
- [ ] Compress and lazy-load 3D models and cutscene assets. Test startup time and 3D frame rate on the reference school device.

**Exit check.** A player can buy, place and select a valid target for the same unit in both views and complete the order after switching back to 2D.

**Map targeting and turn feedback.** The shared board has a crosshair mode for weapons and Rich shop placements. Clicking a highlighted country fires an armed weapon and shows the server's impact countdown. Two-shot salvos launch on the second country click. An eligible defender aims the interceptor at the incoming cannon's country during the existing response window. The globe and the flat maps animate resolved unit movement and mark land battles, naval engagements, and strikes for the players involved. The sound effects slider controls the separate cues for infantry, tanks, aircraft, ships, and battles. Reduced-motion mode uses still battle markers.

**Standard targeting and map readability playtest.** All twenty shop items have distinct vector glyphs. Standard deployment and fleet sailing have map target controls, and every aim mode has a keyboard-accessible list of legal countries. Chrome verified Fighter Jet and Submarine deployment, aircraft support, a Soldiers advance and a Submarine sailing order across both World projections. The selected target survived projection changes and the Scala server resolved the orders normally. Owned, rival, selected, pending strike and ruined markers use distinct symbols and descriptive labels. A queued strike and its resolved crater were both checked in the live game. The [asset inventory](ASSET_INVENTORY.md) records the available artwork and remaining model and rights work.

## Stage 7 — Ship four cutscenes

- [ ] Approve storyboards, captions, sound, and reduced-motion alternatives for the first-account intro, orbital strike, orbital intercepted and country revive.
- [x] Produce the four captioned sequences with the same globe and unit artwork, clear playback controls and a skip action. Include a public preview gallery and private round replays.
- [x] Add original lobby, map, and shop themes, plus a synchronized score for each cutscene. Track the audio assets in the README.
- [x] Trigger the intro after first account verification and save completed or skipped status. Verify a new login respects that status.
- [x] Connect special scenes to committed match events only. Show pre-impact alerts separately during the orbital response window.
- [x] Verify affected players see each resolved event once, with an event feed entry for missed scenes. Test skipping, reconnecting, slow media loads and reduced-motion mode.
- [x] Check transitions from each cinematic into the correct map state. Confirm the crater, protected target and revived country agree with the authoritative result.

**Exit check.** All four sequences run in the production web build with captions, skip and fallback, and gameplay and admin controls stay responsive.

**Local cinematic playtest.** Headless Chrome used the production browser build with a controlled lobby stream. All four scenes displayed captions, the saved intro skip survived refresh, and a reconnect kept prior results in the feed and replay list without playing them again. An active interception warning took priority over a queued scene. Reduced motion showed a static result, and delayed globe geometry and WebGL context loss left the artwork and controls usable. The scene’s **Show on map** action opened the affected country. Scala tests confirmed the matching crater, restored ownership and income, and the protected countries shown only to their respective defenders.

## Stage 8 — Export, playtest and launch

- [ ] Generate the deployable TypeScript browser export and deploy the Scala server, datastore and static assets to staging with HTTPS and a functioning verification mail sender.
- [ ] Run the school-account registration, admin invitation, map selection, daily income, normal orders, 3D commands and special-cutscene flows end to end on representative browsers.
- [ ] Run a multi-player pilot with 2D-only and 3D devices. Measure startup, targeting clarity, disconnect recovery, income pace and performance with a populated World map.
- [ ] Check keyboard navigation, captions and motion settings. Verify staging targets for load time, frame rate and usable 2D fallback on the reference device.
- [ ] Confirm account data access and retention, mail delivery, recovery from a database backup, and a staging rollback. Ensure diagnostic logs keep personal records private.
- [ ] Fix launch-blocking playtest results and release the web build to the intended school audience. Start the first live round from the admin screen.

**Exit check.** A verified player goes from signup and intro to selecting any available World country and completing a real turn in the deployed web game.
