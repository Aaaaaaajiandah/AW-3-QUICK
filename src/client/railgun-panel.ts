import { countryById, type CountryId, type MapId } from '../game/board.ts';
import type { RoundView } from '../game/lobby.ts';
import { normalCatalog } from '../game/normal-shop.ts';
import { railgunTargets, type RailgunMount } from '../game/railgun.ts';
import { railgunRules, shelterRules } from '../game/rich-shop.ts';
import { availableShips } from '../game/sea.ts';

export function mountRailgunPanel(root: HTMLDetailsElement, map: MapId, onTargetsChanged: () => void) {
  let origin: CountryId | null = null;
  let round: RoundView | null = null;
  let targets: ReturnType<typeof railgunTargets> = [];
  const select = (name: string) => root.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  const targetValue = ({ country, army }: (typeof targets)[number]) => `${country}/${army}`;

  function updatePreview() {
    const target = targets.find(choice => targetValue(choice) === select('target')?.value);
    const count = root.querySelector<HTMLSelectElement>('[name="count"]')!;
    const selected = Number(count.value) || 1;
    count.innerHTML = target ? Array.from({ length: target.count }, (_, index) =>
      `<option value="${index + 1}">${index + 1}</option>`).join('') : '<option value="">Choose a target first</option>';
    if (target) count.value = String(Math.min(selected, target.count));
    count.disabled = !target;
    root.querySelector<HTMLButtonElement>('button')!.disabled = !target;
    const preview = root.querySelector<HTMLElement>('[data-railgun-preview]')!;
    preview.textContent = target
      ? `${target.distance} ${target.distance === 1 ? 'map link' : 'map links'}. Resolves at the next day boundary.${round?.countryContacts[target.country]?.shelter ? ` Sheltered armies each have a ${shelterRules.railgun}% survival chance.` : ''}`
      : `Select a scouted rival ground stack within ${railgunRules.range} map links.`;
  }

  function updateTargets(previousTarget?: string) {
    if (!round || !origin) return;
    targets = railgunTargets(map, origin, select('mount')!.value as RailgunMount, round.countryContacts, round.ruined);
    const field = select('target')!;
    field.innerHTML = `<option value="">${targets.length ? 'Choose a target' : 'No eligible stack within range'}</option>${targets.map(target =>
      `<option value="${targetValue(target)}">${countryById[target.country].name} · ${normalCatalog[target.army].name} · ${target.distance} ${target.distance === 1 ? 'link' : 'links'}</option>`).join('')}`;
    if (targets.some(target => targetValue(target) === previousTarget)) field.value = previousTarget!;
    updatePreview();
  }

  root.addEventListener('toggle', onTargetsChanged);
  root.addEventListener('change', event => {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement)) return;
    if (field.name === 'mount') {
      updateTargets(select('target')?.value);
      onTargetsChanged();
    }
    if (field.name === 'target') updatePreview();
  });

  return {
    update(next: RoundView, country: CountryId) {
      const previousMount = country === origin ? select('mount')?.value : undefined;
      const previousTarget = country === origin ? select('target')?.value : undefined;
      const previousCount = country === origin ? select('count')?.value : undefined;
      origin = country;
      round = next;
      targets = [];
      const match = next.match;
      const land = Boolean(match?.territories[country]?.owned && match.territories[country].railgun);
      const shipCount = match?.fleet?.[country]?.railgunBattleship ?? 0;
      root.hidden = !land && shipCount === 0;
      const landReady = land && !match?.orders.some(order => order.from === country && order.army === 'railgun');
      const navalReady = match ? availableShips(match, country, 'railgunBattleship') : 0;
      const mounts = [landReady ? ['country', 'Country turret'] : null,
        navalReady > 0 ? ['battleship', `Railgun Battleship (${navalReady} available)`] : null].filter(entry => entry !== null);
      root.innerHTML = `<summary>Railgun targeting</summary>
        ${next.phase === 'running' && mounts.length > 0 ? `<form class="account-form compact-form" data-form="round-command">
          <input type="hidden" name="type" value="railgun"><input type="hidden" name="from" value="${country}">
          <label>Firing position<select name="mount">${mounts.map(([id, label]) =>
            `<option value="${id}" ${id === previousMount ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <label>Ground stack<select name="target" required></select></label>
          <label>Armies to target<select name="count" required></select></label>
          <p class="account-detail" data-railgun-preview aria-live="polite"></p>
          <button class="button secondary" type="submit" disabled>Review railgun shot</button>
        </form>` : !root.hidden && next.phase === 'running' ? '<p class="account-detail">All turrets here are assigned to orders.</p>' : ''}`;
      if (select('mount')) {
        updateTargets(previousTarget);
        const count = select('count')!;
        if ([...count.options].some(option => option.value === previousCount)) count.value = previousCount!;
      }
    },
    destinations() {
      return root.open && !root.hidden && targets.length ? new Set(targets.map(target => target.country)) : undefined;
    },
    selectCountry(country: CountryId) {
      if (!root.open || root.hidden) return false;
      const target = targets.find(choice => choice.country === country);
      if (!target) return false;
      select('target')!.value = targetValue(target);
      updatePreview();
      return true;
    },
  };
}
