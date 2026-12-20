import { countryById, mapNames, type CountryId, type MapId } from '../game/board.ts';
import type { AccountAccess, AccountSession, AdminAccess, AdminAction, LobbySnapshot, RoundAction, RoundPhase, SceneCue } from '../game/lobby.ts';
import { projectedActiveTime } from '../game/lobby.ts';
import { richCatalog } from '../game/rich-shop.ts';
import { escapeHtml, timeLabel } from './dom.ts';
import { money } from '../game/rules.ts';
import { mountLobbyPicker } from './lobby-picker.ts';
import { mountRoundBoard } from './round-board.ts';
import { mountScene, sceneNames, type createSceneGallery } from './cinematics.ts';
import type { Soundtrack } from './soundtrack.ts';
import { resolutionEffects } from '../game/resolution-effects.ts';

type AccountResponse = { account: AccountSession | null; localAdminAvailable: boolean };
type RequestForm = { route: 'signup' | 'signin' | 'email'; fields: Record<string, string> };
type LinkResponse = { delivery: 'email' | 'development' };
type PendingLink = RequestForm & LinkResponse;
export type GameScreen = 'map' | 'moves' | 'shop';

async function api<T>(route: string, body?: Record<string, string | null>, retry = false): Promise<T> {
  const request = () => fetch(`/api/${route}`, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await request().catch(error => {
    if (!retry) throw error;
    return request();
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The server could not complete the request.');
  return data as T;
}

const title = (heading: string, subtitle: string) => `
  <div class="screen-header"><div><h1 tabindex="-1">${heading}</h1><p>${subtitle}</p></div></div>`;

const emailField = (label: string) => `<label>${label}<input type="email" name="email" placeholder="you@bsd48.org" autocomplete="email" required maxlength="80"></label>`;

const phaseNames: Record<RoundPhase, string> = { lobby: 'Lobby', running: 'Running', paused: 'Paused', ended: 'Ended' };
const actionNames: Record<RoundAction | 'time-limit', string> = {
  map: 'Changed map', start: 'Started round', pause: 'Paused round', resume: 'Resumed round', 'skip-days': 'Skipped game days',
  end: 'Ended round', new: 'Opened lobby', 'time-limit': 'Reached time limit',
};
const accessActions: Record<AdminAction | 'owner', string> = {
  invite: 'Invited admin', cancel: 'Canceled invitation', revoke: 'Revoked admin', accept: 'Accepted invitation', owner: 'Verified owner',
};
const freshLinkButton = '<button class="button secondary" type="button" data-account="fresh-link">Get fresh sign-in link</button>';

export function mountMultiplayer(root: HTMLElement, moves: HTMLElement, shop: HTMLElement, resultScene: HTMLElement,
  verification: string | null, gallery: ReturnType<typeof createSceneGallery>, navigate: (view: GameScreen) => void,
  soundtrack: Soundtrack) {
  let view: GameScreen | null = null;
  const movesAccess = moves.querySelector<HTMLElement>('#moves-access')!;
  const roundMoves = moves.querySelector<HTMLElement>('#round-moves')!;
  const sceneHistory = moves.querySelector<HTMLDetailsElement>('[data-scene-history]')!;
  const shopAccess = shop.querySelector<HTMLElement>('#multiplayer-shop-access')!;
  const shopContent = shop.querySelector<HTMLElement>('#multiplayer-shop-content')!;
  let ready = false;
  let busy = false;
  let signup = true;
  let settings = false;
  let adminAccess: AdminAccess | null = null;
  let account: AccountSession | null = null;
  let localAdminAvailable = false;
  let waiting: PendingLink | null = null;
  let lobby: LobbySnapshot | null = null;
  let connection: EventSource | null = null;
  let status = '';
  let connectionStatus = 'Connecting';
  let board: ReturnType<typeof mountRoundBoard> | null = null;
  let boardMap: MapId | null = null;
  let picker: ReturnType<typeof mountLobbyPicker> | null = null;
  let pickerKey = '';
  let receivedAt = 0;
  let lastConnectedAt = 0;
  let adminKey = '';
  let introPlayer: ReturnType<typeof mountScene> | null = null;
  let resultPlayer: ReturnType<typeof mountScene> | null = null;
  let pendingScenes: SceneCue[] = [];

  function alert(text: string) {
    status = text;
    const output = root.querySelector<HTMLElement>('.account-feedback');
    if (output) output.textContent = text;
    moves.querySelector('.account-feedback')!.textContent = text;
    shop.querySelector('.account-feedback')!.textContent = text;
  }

  function updateScreenAccess() {
    const phase = lobby?.round.phase;
    soundtrack.setMusic(view === 'shop' ? 'shop' : phase && phase !== 'lobby' ? 'map' : 'lobby');
    const accessDetail = !ready ? 'Checking your session…'
      : !account ? 'Sign in on Map to join a round.'
      : waiting ? 'Return to Map to finish signing in.'
      : account.intro === 'pending' ? 'Finish or skip the intro to join a round.'
      : !phase || phase === 'lobby' ? 'Reserve a country on Map and wait for the round to start.'
      : !lobby?.round.match ? 'You are observing this round. Reserve a country in the next lobby to play.'
      : '';
    const shopDetail = accessDetail || (phase === 'ended' ? 'Purchases reopen in the next running round.'
      : phase === 'paused' ? 'Purchases reopen when play resumes.' : '');
    for (const [panel, detail] of [[movesAccess, accessDetail], [shopAccess, shopDetail]] as const) {
      panel.hidden = !detail;
      if (panel.dataset.detail !== detail) {
        panel.dataset.detail = detail;
        panel.innerHTML = detail ? `<p class="account-detail">${detail}</p><button class="button secondary" type="button" data-screen="map">${!account && ready ? 'Sign in on Map' : 'Open Map'}</button>` : '';
      }
    }
    roundMoves.hidden = Boolean(accessDetail);
    shopContent.hidden = roundMoves.hidden || phase === 'ended';
    sceneHistory.hidden = roundMoves.hidden || !lobby?.round.scenes?.length;
  }

  function authView() {
    const fields = signup ? `<div class="account-name-fields">
      <label>Real name<input name="realName" autocomplete="name" required maxlength="160"></label>
      <label>Display name<input name="displayName" autocomplete="nickname" required maxlength="160"></label>
    </div><p class="account-detail">Other players see your display name in the lobby.</p>` : '';
    return `${title('Map', localAdminAvailable ? 'Sign in to the shared lobby.' : 'Use a verified school account to enter the shared lobby.')}
      ${localAdminAvailable ? `<div class="account-card local-admin-card"><h2>Local admin sign-in</h2>${localAdminForm(false)}</div>` : ''}
      <div class="account-card"><h2>${signup ? 'Create your account' : 'Sign in'}</h2>
      <form class="account-form" data-form="${signup ? 'signup' : 'signin'}">${fields}${emailField('School email')}
        <button class="button primary" type="submit">${signup ? 'Send verification link' : 'Send sign-in link'}</button>
      </form><button class="button secondary" type="button" data-account="toggle-auth">${signup ? 'I already have an account' : 'Create an account'}</button></div>`;
  }

  function localAdminForm(refresh: boolean) {
    return `<form class="account-form" data-form="local-admin">
      <label>Username<input name="username" autocomplete="username" required maxlength="32"${refresh ? ' value="admin"' : ''}></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
      <button class="button primary" type="submit">${refresh ? 'Sign in again' : 'Sign in as admin'}</button>
    </form>`;
  }

  function waitingView(request: PendingLink) {
    const email = escapeHtml(request.fields.email.trim());
    const hosted = request.delivery === 'email';
    return `${title(hosted ? 'Check your school email' : 'Check the local inbox', `Open the link for ${email} in this browser.`)}
      <div class="account-card">${hosted
        ? '<p class="account-detail">If the address is eligible, the message will arrive in your school inbox. Check your spam folder if needed. Links expire after 30 minutes.</p>'
        : `<h2>Development email</h2>
          <p class="account-detail">From the AW3 project folder, run this command with the email you entered. Links expire after 30 minutes.</p>
          <code class="inbox-command">npm run inbox -- pilot@bsd48.org</code>`}
        <div class="account-actions"><button class="button primary" type="button" data-account="resend">Send another link</button>
        <button class="button secondary" type="button" data-account="back">Back</button></div>
      </div>`;
  }

  function introView() {
    return '<h1 class="sr-only" tabindex="-1">AW3 intro</h1><div class="account-cinema" data-account-scene></div>';
  }

  function settingsView() {
    if (account?.localAdmin) return `${title('Local admin', 'Sign in again to refresh your round controls.')}
      <div class="account-card">${localAdminForm(true)}<div class="account-actions">
        <button class="button secondary" type="button" data-account="back">Back to round</button>
        <button class="button secondary" type="button" data-account="logout">Sign out</button></div></div>`;
    return `${title('Account', escapeHtml(account!.displayName))}
      <div class="account-card"><h2>Change school email</h2>
        <p class="account-detail">Current address: ${escapeHtml(account!.email)}. The new address takes effect after verification.</p>
        <form class="account-form" data-form="email">${emailField('New school email')}
          <button class="button primary" type="submit">Send verification link</button></form>
        <div class="account-actions"><button class="button secondary" type="button" data-account="back">Back</button>
        <button class="button secondary" type="button" data-account="logout">Sign out</button></div></div>`;
  }

  function lobbyView() {
    return `${title('Map', 'Choose a starting country and play a shared round.')}
      <div class="round-toolbar" id="round-toolbar" hidden><div class="round-toolbar-status">
        <div><strong id="round-phase"></strong><span id="round-connection" role="status"></span></div>
        <div><span id="round-players"></span><span id="round-seats"></span><span id="round-version"></span></div>
        <div><span id="round-active"></span><span id="round-clock"></span></div></div>
        <div class="account-actions"><button class="button secondary" type="button" data-account="settings">Account settings</button>
        <button class="button secondary" type="button" data-account="logout">Sign out</button></div></div>
      <div id="round-admin"></div>
      <div id="admin-invite" hidden></div>
      <div id="lobby-open"><p class="account-detail">Loading available countries…</p></div>
      <div id="round-standings" hidden></div><div id="round-board" hidden></div>`;
  }

  function adminView(access: AdminAccess) {
    const row = (email: string, label: string, detail: string, action: 'cancel' | 'revoke', button: string) => `
      <div class="log-row"><div><strong>${escapeHtml(label)}</strong><span>${escapeHtml(detail)}</span></div>
      <button class="button secondary" type="button" data-admin-action="${action}" data-admin-email="${escapeHtml(email)}">${button}</button></div>`;
    return `${title('Admin access', 'Invite school accounts to help run multiplayer rounds.')}
      <div class="activity-content admin-access-grid"><section><h2>Invite an admin</h2>
      <p class="account-detail">The recipient can accept from the lobby after verifying this address. Invitations expire after seven days.</p>
      <form class="account-form" data-form="admin-invite">${emailField('School email')}
        <button class="button primary" type="submit">Create invitation</button></form>
      <div class="account-actions"><button class="button secondary" type="button" data-account="back">Back to round</button>${freshLinkButton}</div></section>
      <section><h2>Active admins</h2>${access.admins.map(entry => row(entry.email, entry.displayName, entry.email, 'revoke', 'Revoke')).join('') || '<p class="empty-list">No admins have accepted yet.</p>'}
      <h2 class="admin-section-heading">Pending invitations</h2>${access.invitations.map(entry => row(entry.email, entry.email, `Expires ${new Date(entry.expires).toLocaleString()}`, 'cancel', 'Cancel')).join('') || '<p class="empty-list">No pending invitations.</p>'}
      <div class="account-actions"><button class="button secondary" type="button" data-account="admin-access">Refresh list</button></div></section>
      <section><h2>Access history</h2>${access.history.map(entry => `<div class="log-row"><div><strong>${accessActions[entry.action]}</strong>
      <span>${escapeHtml(entry.actor)} · ${escapeHtml(entry.email)}</span></div><span>${new Date(entry.at).toLocaleString()}</span></div>`).join('') || '<p class="empty-list">No admin changes recorded yet.</p>'}</section></div>`;
  }

  function updateInvite() {
    const slot = root.querySelector<HTMLElement>('#admin-invite');
    if (!slot) return;
    const invited = account?.adminInvite === true;
    if (slot.hidden === !invited && slot.dataset.fresh === String(account?.freshAuth)) return;
    slot.hidden = !invited;
    slot.dataset.fresh = String(account?.freshAuth);
    slot.innerHTML = invited ? `<section class="round-admin-card"><h2>Admin invitation</h2>
      <p class="account-detail">The owner invited your verified school account to manage rounds.</p>
      <div class="account-actions">${account?.freshAuth ? '<button class="button primary" type="button" data-admin-action="accept">Accept invitation</button>' : freshLinkButton}</div></section>` : '';
  }

  function updateClock() {
    const target = root.querySelector('#round-clock');
    const round = lobby?.round;
    if (!target || !round) return;
    const status = root.querySelector<HTMLElement>('#round-connection')!;
    if (status.textContent !== connectionStatus) status.textContent = connectionStatus;
    status.dataset.live = String(connectionStatus === 'Live');
    const active = projectedActiveTime(round, (connectionStatus === 'Live' ? performance.now() : lastConnectedAt) - receivedAt);
    const elapsed = root.querySelector<HTMLElement>('#round-active')!;
    elapsed.hidden = round.phase === 'lobby';
    elapsed.textContent = `Active time ${timeLabel(Math.floor(active / 1000) * 1000)}`;
    if (round.phase === 'lobby') target.textContent = 'Waiting to start';
    else if (round.phase === 'ended') target.textContent = `Ended on day ${round.day} of ${round.durationDays}`;
    else {
      const remaining = Math.max(0, round.day * round.dayMs - active);
      target.textContent = `Day ${round.day} of ${round.durationDays} · ${timeLabel(remaining)} to next payout${round.phase === 'paused' ? ' when resumed' : ''}`;
    }
    if (round.phase !== 'lobby') board?.updateClock(active);
  }

  function updateRound() {
    if (!lobby) return;
    const round = lobby.round;
    const toolbar = root.querySelector<HTMLElement>('#round-toolbar');
    if (!toolbar) return;
    toolbar.hidden = false;
    const heading = root.querySelector('h1')!;
    heading.textContent = `${mapNames[round.map]} ${round.phase === 'lobby' ? 'lobby' : 'round'}`;
    root.querySelector('.screen-header p')!.textContent = round.phase === 'lobby' ? 'Choose a starting country and reserve a seat.'
      : round.phase === 'ended' ? 'Review the final standings and board.'
        : round.match ? 'Inspect territory and stationed forces.' : 'Follow the shared round as an observer.';
    root.querySelector('#round-phase')!.textContent = `Round ${round.id} · ${phaseNames[round.phase]}`;
    root.querySelector('#round-players')!.textContent = `${round.playerCount} ${round.playerCount === 1 ? 'player' : 'players'}${round.phase === 'lobby' ? ' reserved' : ''}`;
    root.querySelector('#round-seats')!.textContent = round.phase === 'lobby'
      ? `${round.availableSeats} ${round.availableSeats === 1 ? 'seat' : 'seats'} available` : 'Reservations closed';
    root.querySelector('#round-version')!.textContent = `Game ${round.gameVersion}`;
    updateClock();

    const admin = root.querySelector<HTMLElement>('#round-admin')!;
    if (account && account.role !== 'player') {
      const key = `${account.role}:${round.id}:${round.map}:${round.phase}:${round.completedDays}:${lobby.reservations.length}:${JSON.stringify(round.audit)}`;
      if (key !== adminKey) {
        adminKey = key;
        const remaining = round.durationDays - round.completedDays;
        const sameLobby = admin.dataset.lobby === `${round.id}:${round.map}` && round.phase === 'lobby';
        const durationDraft = sameLobby ? admin.querySelector<HTMLInputElement>('[name="durationDays"]')?.value : undefined;
        const mapDraft = sameLobby ? admin.querySelector<HTMLSelectElement>('[name="map"]')?.value : undefined;
        admin.dataset.lobby = round.phase === 'lobby' ? `${round.id}:${round.map}` : '';
        const days = Math.min(remaining, admin.querySelector<HTMLInputElement>('[name="days"]')?.valueAsNumber || 1);
        const activityOpen = admin.querySelector('details')?.open ? ' open' : '';
        const button = (action: string, label: string) => `<button class="button secondary" type="button" data-round-admin="${action}">${label}</button>`;
        const controls = round.phase === 'lobby' ? `<form class="round-start" data-form="round-map">
          <label>Map<select name="map">${Object.entries(mapNames).map(([id, label]) => `<option value="${id}" ${id === (mapDraft ?? round.map) ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <button class="button secondary" type="submit">Set map</button></form><form class="round-start" data-form="round-start">
          <label>Active game days<input type="number" name="durationDays" min="1" max="365" value="${escapeHtml(durationDraft ?? String(round.durationDays))}" required></label>
          <button class="button primary" type="submit" ${lobby.reservations.length ? '' : 'disabled'}>Start round</button></form>
          ${lobby.reservations.length ? '' : '<p class="account-detail admin-start-hint">Reserve a country on the lobby map to enable Start round.</p>'}`
          : round.phase === 'ended' ? button('new', 'Open next lobby')
            : `<div class="admin-clock-controls"><form class="round-start" data-form="round-skip">
                <label for="skip-days">Days to skip<input id="skip-days" type="number" name="days" min="1" max="${remaining}" step="1" value="${Math.max(1, days)}" required></label>
                <button class="button primary" type="submit">Skip days</button>
                <p class="account-detail">Resolve orders, payouts, and timers through the skipped days.</p>
              </form>${button(round.phase === 'paused' ? 'resume' : 'pause', round.phase === 'paused' ? 'Resume round' : 'Pause round')}</div>
              <div class="account-actions admin-end-controls">${button('end', 'End round')}${button('refresh', account.localAdmin ? 'Sign in again' : 'Get fresh sign-in link')}</div>`;
        const access = account.role === 'owner' ? '<button class="button secondary" type="button" data-account="admin-access">Manage admins</button>' : '';
        admin.innerHTML = `<section class="round-admin-card">
          <div class="admin-panel-header"><div><h2>Round administration</h2><p class="account-detail">${round.phase === 'lobby' ? `${lobby.reservations.length} seats reserved` : `Day ${round.day} of ${round.durationDays} · ${phaseNames[round.phase]}`}</p></div>${access}</div>
          <div class="admin-panel-controls">${controls}</div>
          ${round.audit.length ? `<details${activityOpen}><summary>Admin activity</summary><ul>${round.audit.map(entry => `<li>${escapeHtml(entry.actor)} · ${actionNames[entry.action]} · ${new Date(entry.at).toLocaleString()}</li>`).join('')}</ul></details>` : ''}</section>`;
      }
    } else if (adminKey) {
      admin.innerHTML = '';
      adminKey = '';
    }

    const open = root.querySelector<HTMLElement>('#lobby-open')!;
    const game = root.querySelector<HTMLElement>('#round-board')!;
    const results = root.querySelector<HTMLElement>('#round-standings')!;
    const scenes = round.scenes ?? [];
    const sceneKey = `${round.id}:${scenes.map(cue => cue.id).join(',')}`;
    if (sceneHistory.dataset.key !== sceneKey) {
      sceneHistory.dataset.key = sceneKey;
      sceneHistory.querySelector('.round-inventory-content')!.innerHTML = scenes.slice().reverse().map(cue =>
        `<div class="log-row"><div><strong>${sceneNames[cue.kind]}</strong><span>${escapeHtml((cue.protectedCountries ?? [cue.country]).map(id => countryById[id].name).join(', '))}</span></div>
         <button class="button secondary" type="button" data-scene-replay="${escapeHtml(cue.id)}">Replay</button></div>`).join('');
    }
    open.hidden = round.phase !== 'lobby';
    game.hidden = round.phase === 'lobby';
    results.hidden = round.phase !== 'ended';
    if (round.phase === 'ended') {
      results.innerHTML = `<section class="round-admin-card"><h2>Final standings</h2><ol class="round-scores">
        ${round.standings.map(entry => `<li><span>${entry.rank}. ${escapeHtml(entry.displayName)}</span><span>${entry.countries} ${entry.countries === 1 ? 'country' : 'countries'} · ${money(entry.treasury)}</span></li>`).join('')}</ol></section>`;
    }
    if (round.phase === 'lobby') {
      const key = `${round.id}:${round.map}`;
      if (pickerKey !== key) {
        picker = mountLobbyPicker(open, round.map);
        pickerKey = key;
      }
      picker?.update(lobby);
    } else {
      if (!board || boardMap !== round.map) {
        const mapBoard = document.createElement('div');
        const moveBoard = document.createElement('div');
        game.replaceChildren(mapBoard);
        roundMoves.replaceChildren(moveBoard);
        board = mountRoundBoard(mapBoard, moveBoard, shopContent, round.map, aimCommand, item => {
          navigate('shop');
          board?.selectShopItem(item, true);
        }, navigate);
        boardMap = round.map;
      }
      board.update(round, lobby.yourCountry);
    }
  }

  function render(focus = false) {
    introPlayer?.dispose();
    introPlayer = null;
    closeResultScene();
    let markup: string;
    if (!ready) markup = title('Map', 'Checking your session…');
    else if (waiting) markup = waitingView(waiting);
    else if (!account) markup = authView();
    else if (adminAccess && account.role === 'owner') markup = adminView(adminAccess);
    else if (settings) markup = settingsView();
    else if (account.intro === 'pending') markup = introView();
    else markup = lobbyView();
    board = null;
    roundMoves.replaceChildren();
    shopContent.replaceChildren();
    boardMap = null;
    picker = null;
    pickerKey = '';
    adminKey = '';
    root.innerHTML = `${markup}<p class="account-feedback" role="status"></p>`;
    root.querySelector('#round-admin')?.after(root.querySelector('.account-feedback')!);
    if (view === 'map') showIntro();
    alert(status);
    updateRound();
    updateInvite();
    updateScreenAccess();
    if (focus && view === 'map') root.querySelector('h1')?.focus({ preventScroll: true });
  }

  function showIntro() {
    const slot = root.querySelector<HTMLElement>('[data-account-scene]');
    if (!slot || introPlayer) return;
    const finish = (state: 'completed' | 'skipped') => void run(null, async () => {
      const result = await api<AccountResponse>('intro', { status: state });
      account = result.account;
      render(true);
      connect();
    });
    introPlayer = mountScene(slot, { kind: 'intro' }, soundtrack, { finish: () => finish('completed'), skip: () => finish('skipped') });
  }

  function closeResultScene() {
    const hadFocus = resultScene.contains(document.activeElement);
    resultPlayer?.dispose();
    resultPlayer = null;
    resultScene.hidden = true;
    resultScene.replaceChildren();
    if (hadFocus) (view === 'moves' ? moves : view === 'shop' ? shop : root).querySelector('h1')?.focus({ preventScroll: true });
  }

  function inspectScene(cue: SceneCue) {
    navigate('map');
    board?.inspectCountry(cue.protectedCountries?.[0] ?? cue.country);
  }

  function showResultScene() {
    if (resultPlayer || !board || document.hidden || gallery.isOpen || lobby?.round.orbital.warnings.some(warning => warning.eligible)) return;
    const cue = pendingScenes.shift();
    if (!cue) return;
    const finish = () => { closeResultScene(); showResultScene(); };
    resultScene.hidden = false;
    resultPlayer = mountScene(resultScene, cue, soundtrack, {
      compact: true, skip: finish, onEnd: finish, onMap: () => { inspectScene(cue); finish(); },
    });
  }

  gallery.onClose(showResultScene);
  document.addEventListener('visibilitychange', showResultScene);

  function disconnect() {
    if (connectionStatus === 'Live') lastConnectedAt = performance.now();
    connection?.close();
    connection = null;
    connectionStatus = 'Connecting';
  }

  function receive(next: LobbySnapshot) {
    if (lobby && (lobby.round.id > next.round.id || (lobby.round.id === next.round.id &&
      (lobby.round.revision > next.round.revision || (lobby.round.revision === next.round.revision && lobby.round.activeMs > next.round.activeMs))))) return;
    const effects = resolutionEffects(lobby?.round, next.round);
    if (lobby && (lobby.round.id !== next.round.id || lobby.round.phase !== next.round.phase)) alert('');
    if (lobby?.round.id === next.round.id) {
      const known = new Set((lobby.round.scenes ?? []).map(cue => cue.id));
      pendingScenes.push(...(next.round.scenes ?? []).filter(cue => !known.has(cue.id)));
    } else {
      pendingScenes = [];
      closeResultScene();
    }
    lobby = next;
    receivedAt = performance.now();
    lastConnectedAt = receivedAt;
    updateRound();
    updateScreenAccess();
    if (lobby.round.orbital.warnings.some(warning => warning.eligible)) {
      closeResultScene();
      gallery.dismiss();
    } else showResultScene();
    if (effects) {
      effects.audio.forEach((cue, index) => soundtrack.cue(cue, index * .24));
      if (effects.battle) soundtrack.cue('battle', effects.battleDelay);
    }
  }

  function connect() {
    if (connection || !view || !account || account.intro === 'pending' || settings || waiting) return;
    const stream = new EventSource('/api/lobby/stream');
    connection = stream;
    stream.addEventListener('lobby', event => {
      if (connection !== stream) return;
      connectionStatus = 'Live';
      receive(JSON.parse(event.data) as LobbySnapshot);
    });
    stream.addEventListener('access', event => {
      if (connection !== stream || !account) return;
      const access: AccountAccess = JSON.parse(event.data);
      account = { ...account, ...access };
      updateRound();
      updateInvite();
    });
    stream.onerror = () => {
      if (connection !== stream) return;
      if (connectionStatus === 'Live') lastConnectedAt = performance.now();
      connectionStatus = 'Reconnecting';
      updateRound();
      void api<AccountResponse>('session').then(result => {
        if (connection !== stream) return;
        localAdminAvailable = result.localAdminAvailable;
        if (!result.account) {
          disconnect();
          lobby = null;
          account = null;
          alert('Your session ended. Sign in again.');
          render();
        }
      }).catch(() => {});
    };
  }

  async function loadAccount() {
    try {
      const result = verification === null
        ? await api<AccountResponse>('session')
        : await api<AccountResponse>('verify', { token: verification });
      account = result.account;
      localAdminAvailable = result.localAdminAvailable;
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Unable to load your account.');
      if (verification !== null) {
        signup = false;
        const result = await api<AccountResponse>('session').catch(() => null);
        account = result?.account ?? null;
        localAdminAvailable = result?.localAdminAvailable ?? false;
      }
    }
    ready = true;
    render(view === 'map');
    connect();
  }

  async function signInLocal(fields: Record<string, string>) {
    const result = await api<AccountResponse>('local-admin', { username: fields.username, password: fields.password });
    disconnect();
    account = result.account;
    localAdminAvailable = result.localAdminAvailable;
    settings = false;
    lobby = null;
    pendingScenes = [];
    render(true);
    connect();
  }

  function openSettings() {
    settings = true;
    disconnect();
    alert('');
    render(true);
    if (account?.localAdmin) root.querySelector<HTMLInputElement>('[name="password"]')?.focus();
  }

  async function run(control: HTMLButtonElement | null, action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    if (control) control.disabled = true;
    alert('');
    try {
      await action();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Something went wrong. Try again.');
    } finally {
      busy = false;
      if (control) control.disabled = false;
    }
  }

  async function sendLink(request: RequestForm, resend = false) {
    const { delivery } = await api<LinkResponse>(request.route, request.fields);
    if (resend) {
      alert(delivery === 'email' ? 'Check your school inbox for a fresh link if the address is eligible.'
        : 'A fresh link was added to the local inbox if the address is eligible.');
      return;
    }
    waiting = { ...request, delivery };
    render(true);
  }

  async function reserve(country: string | null) {
    if (!lobby) return;
    receive(await api<LobbySnapshot>('lobby/reservation', { country, roundId: String(lobby.round.id) }));
    soundtrack.cue('order');
    alert(country ? `Reserved ${countryById[country as CountryId].name}.` : 'Seat released.');
  }

  async function manage(action: RoundAction, details: Record<string, string> = {}) {
    if (!lobby) return;
    const skip = action === 'skip-days';
    const next = await api<LobbySnapshot>('round/admin', {
      ...details, roundId: String(lobby.round.id), action, confirm: action === 'end' ? 'end' : null,
      ...(skip ? { requestId: crypto.randomUUID() } : {}),
    }, skip);
    receive(next);
    if (action === 'start') soundtrack.cue('order');
    if (skip) alert(next.round.phase === 'ended' ? 'Advanced through the final day. The round has ended.'
      : `Advanced to Day ${next.round.day}${next.round.phase === 'paused' ? ' · Round paused' : ''}.`);
    else alert(actionNames[action] + '.');
  }

  async function command(fields: Record<string, string>) {
    if (!lobby) return;
    if (fields.type === 'icbm' || fields.type === 'railgun') {
      const { target, ...order } = fields;
      const [to, army] = (target ?? '').split('/');
      fields = { ...order, to, army };
    }
    receive(await api<LobbySnapshot>('round/command', {
      ...fields, roundId: String(lobby.round.id), requestId: crypto.randomUUID(),
    }, true));
    soundtrack.cue(fields.type === 'purchase' ? 'purchase' : 'order');
    const feedback: Record<string, string> = {
      purchase: 'Purchase complete.', cancel: 'Order canceled.', move: 'Movement queued for the next day.',
      attack: 'Occupation queued for the next day.', raid: 'Attack-only order queued for the next day.',
      defend: 'Defense queued for the next day.', support: 'Support queued for the next day.',
      sail: 'Sailing queued for the next day.', engage: 'Engagement queued for the next day.',
      strike: 'Strike queued for the next day.',
      icbm: 'ICBM queued for the next day.',
      railgun: 'Railgun shot queued for the next day.',
      'orbital-launch': 'Orbital targets locked. The defenders’ response window is open.',
      'orbital-intercept': 'Orbital interception complete. All pending strikes from the cannon were canceled.',
      redeploy: 'Recovery armies redeployed.',
      'commander-settings': 'Automatic orders enabled with your daily limits.',
      'commander-stop': 'Automatic orders stopped.',
      'commander-accept': 'Commander proposal accepted.',
    };
    alert(feedback[fields.type] ?? 'Order sent.');
  }

  async function aimCommand(fields: Record<string, string>) {
    if (busy) throw new Error('Wait for the current action to finish.');
    busy = true;
    alert('');
    try { await command(fields); }
    finally { busy = false; }
  }

  async function changeAccess(action: AdminAction, email: string | null = null) {
    const result = await api<AccountResponse>('admin/access', { action, email });
    account = result.account;
    if (adminAccess) {
      adminAccess = await api<AdminAccess>('admin/access');
      render(true);
    } else {
      updateRound();
      updateInvite();
    }
    const messages: Record<AdminAction, string> = {
      invite: 'Invitation saved. The player can accept it from their verified account.',
      cancel: 'Invitation canceled.', revoke: 'Admin access revoked.', accept: 'Invitation accepted. Round controls are available.',
    };
    alert(messages[action]);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const route = form.dataset.form;
    const fields = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
    const button = event.submitter as HTMLButtonElement | null;
    if (route === 'reservation') void run(button, () => reserve(fields.country));
    else if (route === 'local-admin') void run(button, () => signInLocal(fields));
    else if (route === 'round-start') void run(button, () => manage('start', fields));
    else if (route === 'round-map') void run(button, () => manage('map', fields));
    else if (route === 'round-skip' && lobby) {
      const { durationDays, completedDays } = lobby.round;
      if (Number(fields.days) < durationDays - completedDays || window.confirm('Skip through the final day and finalize standings?')) {
        void run(button, () => manage('skip-days', fields));
      }
    }
    else if (route === 'round-command') {
      if (busy) return;
      if (fields.type === 'attack' || fields.type === 'raid' || fields.type === 'engage') {
        const naval = fields.type === 'engage';
        const target = countryById[(naval ? fields.from : fields.to) as CountryId];
        if (!target || !window.confirm(naval ? `Queue a fleet engagement in ${target.name} waters?`
          : fields.type === 'raid' ? `Queue an attack-only order against ${target.name}?` : `Queue an attempt to occupy ${target.name}?`)) return;
      }
      if (fields.type === 'strike') {
        const target = countryById[fields.to as CountryId];
        if (!target || !window.confirm(`Queue the strike on ${target.name}? A successful strike uses one inventory item.`)) return;
      }
      if (fields.type === 'orbital-launch') {
        const targets = [fields.target, fields.secondTarget].filter(Boolean).map(id => countryById[id as CountryId].name);
        if (!targets.length || !window.confirm(`Lock the orbital strike on ${targets.join(' and ')} and alert the defenders?`)) return;
      }
      if (fields.type === 'purchase' && fields.item === 'revive') {
        const target = countryById[fields.country as CountryId];
        if (!target || !window.confirm(`Pay ${money(richCatalog.revive.price)} to restore ${target.name} with one Soldiers army?`)) return;
      }
      if (fields.type === 'icbm') {
        const [to] = (fields.target ?? '').split('/');
        const target = countryById[to as CountryId];
        if (!target || !window.confirm(`Queue the ICBM order in ${target.name}? A successful order uses one inventory item.`)) return;
      }
      if (fields.type === 'railgun') {
        const [to] = (fields.target ?? '').split('/');
        const target = countryById[to as CountryId];
        if (!target || !window.confirm(`Queue the railgun shot against ${fields.count} from the selected stack in ${target.name}?`)) return;
      }
      void run(button, () => command(fields));
    }
    else if (route === 'admin-invite') void run(button, () => changeAccess('invite', fields.email));
    else if (route === 'signup' || route === 'signin' || route === 'email') void run(button, () => sendLink({ route, fields }));
  }
  root.addEventListener('submit', submit);
  moves.addEventListener('submit', submit);
  shop.addEventListener('submit', submit);

  function handleClick(event: MouseEvent) {
    const replay = (event.target as Element).closest<HTMLButtonElement>('[data-scene-replay]');
    if (replay) {
      const cue = lobby?.round.scenes.find(scene => scene.id === replay.dataset.sceneReplay);
      if (cue) gallery.open(cue, () => inspectScene(cue));
      return;
    }
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-account], [data-admin-action], [data-round-admin], [data-round-cancel]');
    if (!button || busy) return;
    const adminAction = button.dataset.adminAction as AdminAction | undefined;
    if (adminAction) {
      if (adminAction !== 'revoke' || window.confirm('Revoke this player’s admin access?')) {
        void run(button, () => changeAccess(adminAction, button.dataset.adminEmail ?? null));
      }
      return;
    }
    if (button.dataset.roundCancel) {
      void run(button, () => command({ type: 'cancel', order: button.dataset.roundCancel! }));
      return;
    }
    const action = button.dataset.roundAdmin as RoundAction | 'refresh' | undefined;
    if (action) {
      if (action === 'refresh' && account?.localAdmin) openSettings();
      else if (action === 'refresh' && account) void run(button, () => sendLink({ route: 'signin', fields: { email: account!.email } }));
      else if (action !== 'refresh' && (action !== 'end' || window.confirm('End the round and finalize standings?'))) void run(button, () => manage(action));
      return;
    }
    switch (button.dataset.account) {
      case 'toggle-auth':
        signup = !signup;
        alert('');
        render(true);
        break;
      case 'back':
        if (waiting) waiting = null;
        else {
          settings = false;
          adminAccess = null;
        }
        alert('');
        render(true);
        connect();
        break;
      case 'settings':
        openSettings();
        break;
      case 'admin-access':
        void run(button, async () => {
          adminAccess = await api<AdminAccess>('admin/access');
          render(true);
        });
        break;
      case 'fresh-link':
        if (account) void run(button, () => sendLink({ route: 'signin', fields: { email: account!.email } }));
        break;
      case 'resend':
        if (waiting) void run(button, () => sendLink(waiting!, true));
        break;
      case 'logout':
        void run(button, async () => {
          await api('logout', {});
          disconnect();
          account = null;
          lobby = null;
          pendingScenes = [];
          settings = false;
          adminAccess = null;
          signup = false;
          render(true);
        });
        break;
      case 'release':
        void run(button, () => reserve(null));
        break;
    }
  }
  root.addEventListener('click', handleClick);
  moves.addEventListener('click', handleClick);

  return {
    selectShopItem(item: string) {
      if (shopContent.hidden || !board?.selectShopItem(item)) shopAccess.querySelector('button')?.focus();
    },
    setView(next: GameScreen) {
      if (view === next) return;
      const previous = view;
      view = next;
      if (previous === 'map') {
        introPlayer?.dispose();
        introPlayer = null;
        board?.leaveMap();
      }
      if (!previous) {
        setInterval(updateClock, 1_000);
        render();
        void loadAccount();
        return;
      }
      if (view !== 'map' && (settings || adminAccess)) {
        settings = false;
        adminAccess = null;
        render();
      }
      if (view === 'map') showIntro();
      updateRound();
      showResultScene();
      updateScreenAccess();
      connect();
    },
  };
}
