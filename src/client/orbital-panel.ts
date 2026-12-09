import { countryById, type CountryId } from '../game/board.ts';
import type { RoundView } from '../game/lobby.ts';
import { richCatalog } from '../game/rich-shop.ts';
import { money } from '../game/rules.ts';
import { escapeHtml, timeLabel } from './dom.ts';

const name = (id: CountryId) => escapeHtml(countryById[id].name);
const options = (ids: CountryId[]) => ids.map(id => `<option value="${id}">${name(id)}</option>`).join('');

export function mountOrbitalPanel(alerts: HTMLElement, consolePanel: HTMLDetailsElement) {
  const price = richCatalog.interceptor.price;
  const announcement = alerts.querySelector('[role="status"]')!;
  const warnings = alerts.querySelector('div')!;
  let round: RoundView | null = null;
  let elapsed = 0;
  let warningKey = '';

  function updateClock(activeMs: number) {
    if (!round) return;
    elapsed = activeMs;
    const { orbital, phase, dayMs, durationDays } = round;
    const running = phase === 'running';
    const canFinish = activeMs + orbital.responseMs < dayMs * durationDays;
    for (const warning of orbital.warnings) {
      const card = warnings.querySelector<HTMLFormElement>(`[data-salvo="${warning.id}"]`)!;
      const remaining = warning.dueAt - activeMs;
      card.querySelector('[data-countdown]')!.textContent = remaining < 0 ? 'Awaiting impact' :
        `${timeLabel(remaining)} to impact${phase === 'paused' ? ' when resumed' : ''}`;
      card.querySelector<HTMLButtonElement>('button')!.disabled = !running || !warning.eligible || remaining < 0 || (round.match?.treasury ?? 0) < price;
    }
    for (const cannon of orbital.cannons) {
      const form = consolePanel.querySelector<HTMLFormElement>(`[data-cannon="${cannon.id}"]`)!;
      const status = form.querySelector('[data-orbital-status]')!;
      const first = form.querySelector<HTMLSelectElement>('[name="target"]')!;
      const second = form.querySelector<HTMLSelectElement>('[name="secondTarget"]')!;
      const remaining = cannon.readyAt - activeMs;
      const charges = cannon.dueAt !== null || remaining > 0 ? 0 : Math.min(orbital.capacity,
        cannon.chargesOnReady + Math.floor(-remaining / dayMs));
      if (cannon.dueAt !== null) {
        const pending = cannon.dueAt - activeMs;
        status.textContent = pending < 0 ? 'Resolving · Awaiting impact' : `Resolving · ${timeLabel(pending)} to impact`;
      } else if (charges === 0) {
        status.textContent = `${cannon.phase === 'reloading' ? 'Reloading' : 'Charging'} · ${timeLabel(remaining)} to ready`;
      } else {
        status.textContent = `Charged · ${charges}/${orbital.capacity} shots${charges < orbital.capacity ? ` · ${timeLabel(dayMs + remaining % dayMs)} to next shot` : ''}`;
      }
      const enabled = running && canFinish && charges > 0 && first.options.length > 1;
      first.disabled = !enabled;
      second.disabled = !enabled || charges < 2 || first.options.length < 3;
      form.querySelector<HTMLButtonElement>('[data-map-aim="orbital-single"]')!.disabled = first.disabled;
      form.querySelector<HTMLButtonElement>('[data-map-aim="orbital-salvo"]')!.disabled = second.disabled;
      for (const option of second.options) option.disabled = option.value !== '' && option.value === first.value;
      if (second.value === first.value || charges < 2) second.value = '';
      form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = !enabled || !first.value;
      const selected = first.value ? 1 + Number(Boolean(second.value)) : 0;
      form.querySelector('[data-charge-cost]')!.textContent = !canFinish ? 'The round will end before the response window can close.' :
        selected && enabled ? `${selected} ${selected === 1 ? 'charge' : 'charges'} to fire · ${timeLabel(orbital.responseMs)} defender response window` : '';
    }
  }

  consolePanel.addEventListener('change', () => updateClock(elapsed));

  return {
    focusWarning() {
      const first = warnings.querySelector<HTMLFormElement>('form');
      if (!first) return false;
      (first.querySelector<HTMLButtonElement>('button:enabled') ?? first).focus();
      return true;
    },
    updateClock,
    update(next: RoundView, rivals: Set<CountryId>) {
      round = next;
      const { orbital, match } = next;
      const key = JSON.stringify([next.id, orbital.warnings, (match?.treasury ?? 0) >= price]);
      if (key !== warningKey) {
        warningKey = key;
        warnings.innerHTML = orbital.warnings.map(warning => `<form class="orbital-warning" tabindex="-1" data-form="round-command" data-salvo="${warning.id}">
          <div><strong>Incoming orbital strike</strong><p>${warning.targets.map(name).join(', ')} · Cannon above ${name(warning.base)}</p>
          <p class="account-detail"><span data-countdown></span>${!warning.eligible ? ' · Target no longer controlled' :
            (match?.treasury ?? 0) < price ? ' · Insufficient funds' : ''}</p></div>
          <input type="hidden" name="type" value="orbital-intercept"><input type="hidden" name="salvo" value="${warning.id}">
          <button class="button primary" type="button" data-map-aim="orbital-intercept" disabled>Aim interceptor · ${money(price)}</button>
        </form>`).join('');
        const threatened = new Set(orbital.warnings.flatMap(warning => warning.targets));
        const message = threatened.size ? `Incoming orbital strike on ${[...threatened].map(id => countryById[id].name).join(', ')}.` : '';
        if (announcement.textContent !== message) announcement.textContent = message;
      }
      const previouslyHidden = consolePanel.hidden;
      consolePanel.hidden = orbital.cannons.length === 0;
      if (previouslyHidden && !consolePanel.hidden) consolePanel.open = true;
      const selections = new Map([...consolePanel.querySelectorAll<HTMLFormElement>('[data-cannon]')].map(form =>
        [form.dataset.cannon, [form.querySelector<HTMLSelectElement>('[name="target"]')!.value,
          form.querySelector<HTMLSelectElement>('[name="secondTarget"]')!.value]]));
      const targets = [...rivals].sort((a, b) => countryById[a].name.localeCompare(countryById[b].name));
      const choices = options(targets);
      const content = consolePanel.querySelector('.round-inventory-content')!;
      content.innerHTML = orbital.cannons.map(cannon => `<form class="account-form compact-form orbital-cannon" data-form="round-command" data-cannon="${cannon.id}">
        <div><strong>${name(cannon.base)}</strong><p class="account-detail" data-orbital-status></p></div>
        <input type="hidden" name="type" value="orbital-launch"><input type="hidden" name="cannon" value="${cannon.id}">
        ${cannon.dueAt !== null ? `<p class="account-detail">Locked targets · ${cannon.targets.map(name).join(', ')}</p>` : ''}
        <label>Target<select name="target" required><option value="">${targets.length ? 'Choose a rival country' : 'No rival countries'}</option>${choices}</select></label>
        <button class="button secondary" type="button" data-map-aim="orbital-single">Aim single shot</button>
        <label>Second target<select name="secondTarget"><option value="">None</option>${choices}</select></label>
        <button class="button secondary" type="button" data-map-aim="orbital-salvo">Aim two-shot salvo</button>
        <p class="account-detail" data-charge-cost></p><button class="button primary" type="submit" disabled>Review orbital strike</button>
      </form>`).join('');
      for (const form of content.querySelectorAll<HTMLFormElement>('form')) {
        const [first = '', second = ''] = selections.get(form.dataset.cannon) ?? [];
        if (targets.includes(first as CountryId)) form.querySelector<HTMLSelectElement>('[name="target"]')!.value = first;
        if (targets.includes(second as CountryId)) form.querySelector<HTMLSelectElement>('[name="secondTarget"]')!.value = second;
      }
      updateClock(next.activeMs);
    },
  };
}
