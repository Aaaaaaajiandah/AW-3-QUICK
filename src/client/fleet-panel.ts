import { countryById, type CountryId, type MapId } from '../game/board.ts';
import type { RoundView } from '../game/lobby.ts';
import { shipName } from '../game/normal-shop.ts';
import { availableShips, seaNeighbors, shipStats, type Ship, type ShipCounts } from '../game/sea.ts';

const ships = Object.keys(shipStats) as Ship[];
const zoneName = (id: CountryId) => `${countryById[id].name} waters`;
const roster = (counts: ShipCounts) => ships.filter(kind => counts[kind]).map(kind => `${counts[kind]} × ${shipName(kind)}`).join(' · ');

export function mountFleetPanel(root: HTMLElement, map: MapId) {
  let selection: CountryId | null = null;
  let round: RoundView | null = null;
  const selected = (name: string) => root.querySelector<HTMLSelectElement>(`select[name="${name}"]`)?.value;

  function updateAction(form: HTMLFormElement, desiredAction?: string) {
    if (!selection || !round) return;
    const kind = selected('army') as Ship;
    const actions = form.querySelector<HTMLSelectElement>('[name="type"]')!;
    const contact = Boolean(roster(round.seaContacts[selection] ?? {}));
    const eligibleCoast = !round.ruined.includes(selection) && !round.match?.territories[selection]?.owned;
    const canSupport = eligibleCoast && shipStats[kind].support > 0;
    actions.innerHTML = `<option value="sail">Sail</option>
      <option value="engage" ${contact ? '' : 'disabled'}>Engage a contact</option>
      <option value="support" ${canSupport ? '' : 'disabled'}>Support a ground attack</option>`;
    if ([...actions.options].some(option => option.value === desiredAction && !option.disabled)) actions.value = desiredAction!;
    const sailing = actions.value === 'sail';
    const destinations = form.querySelector<HTMLSelectElement>('select[name="to"]')!;
    destinations.disabled = !sailing;
    destinations.closest('label')!.hidden = !sailing;
    form.querySelector<HTMLButtonElement>('[data-map-aim]')!.hidden = !sailing;
    form.querySelector<HTMLInputElement>('input[name="to"]')!.disabled = sailing;
    const stats = shipStats[kind];
    form.querySelector<HTMLElement>('[data-fleet-preview]')!.textContent = sailing
      ? 'Moves to the selected sea zone at the next day boundary.'
      : actions.value === 'support'
        ? `Adds ${stats.support} to one friendly ground attack on ${countryById[selection].name}.`
        : `Attack ${stats.attack} · Defense ${stats.defense}.${stats.submarineBonus ? ' Targets a detected submarine first and gains +2 against it.' : ' Engages the first visible opposing ship.'}`;
    form.querySelector('button')!.textContent = sailing ? 'Queue sailing' : actions.value === 'support' ? 'Queue support' : 'Review engagement';
  }

  root.addEventListener('change', event => {
    const field = event.target;
    if (field instanceof HTMLSelectElement && field.form && (field.name === 'army' || field.name === 'type')) {
      updateAction(field.form, selected('type'));
    }
  });

  return {
    update(next: RoundView, country: CountryId) {
      const lanes = seaNeighbors(map, country);
      root.hidden = lanes.length === 0;
      const previous = selection === country ? { ship: selected('army'), action: selected('type'), to: selected('to') } : {};
      selection = country;
      round = next;
      if (!lanes.length) {
        root.replaceChildren();
        return;
      }
      const match = next.match;
      const fleet = match?.fleet?.[country] ?? {};
      const contacts = next.seaContacts[country] ?? {};
      const sight = next.visibility.sea.includes(country);
      const ready = match ? ships.filter(kind => availableShips(match, country, kind) > 0) : [];
      root.innerHTML = `<h3>${zoneName(country)}</h3>
        <p class="account-detail">Your fleet: ${roster(fleet) || 'No ships'}<br>${sight ? `Visible contacts: ${roster(contacts) || 'None detected'}` : 'Unscouted waters'}</p>
        ${next.phase === 'running' && ready.length ? `<form class="account-form compact-form" data-form="round-command" data-fleet-form>
          <input type="hidden" name="from" value="${country}">
          <input type="hidden" name="to" value="${country}" disabled>
          <label>Available ship<select name="army">${ready.map(kind =>
            `<option value="${kind}" ${kind === previous.ship ? 'selected' : ''}>${shipName(kind)}</option>`).join('')}</select></label>
          <label>Fleet order<select name="type"></select></label>
          <label>Sea destination<select name="to">${lanes.map(id =>
            `<option value="${id}" ${id === previous.to ? 'selected' : ''}>${zoneName(id)}</option>`).join('')}</select></label>
          <p class="account-detail" data-fleet-preview></p>
          <div class="account-actions"><button class="button secondary" type="submit">Queue sailing</button>
          <button class="button secondary" type="button" data-map-aim="fleet">Choose on map</button></div>
        </form>` : ''}`;
      const form = root.querySelector('form');
      if (form) updateAction(form, previous.action);
    },
  };
}
