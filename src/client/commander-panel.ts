import type { RoundView } from '../game/lobby.ts';
import { money } from '../game/rules.ts';
import { escapeHtml } from './dom.ts';

export function mountCommanderPanel(root: HTMLDetailsElement) {
  const content = root.querySelector<HTMLElement>('.round-inventory-content')!;
  let roundId: number | undefined;
  let configuredBudget: number | undefined;
  let configuredActions: number | undefined;
  return {
    update(round: RoundView) {
      const commander = round.match?.commander;
      root.hidden = !commander;
      if (!commander) {
        content.replaceChildren();
        roundId = undefined;
        return;
      }
      const sameSettings = round.id === roundId && configuredBudget === commander.budget && configuredActions === commander.actions;
      const previousBudget = sameSettings ? content.querySelector<HTMLInputElement>('[name="budget"]')?.valueAsNumber : undefined;
      const previousActions = sameSettings ? content.querySelector<HTMLInputElement>('[name="actions"]')?.valueAsNumber : undefined;
      const budget = Number.isSafeInteger(previousBudget) ? previousBudget : commander.budget;
      const actions = Number.isSafeInteger(previousActions) ? previousActions : commander.actions;
      configuredBudget = commander.budget;
      configuredActions = commander.actions;
      if (roundId !== round.id) root.open = true;
      roundId = round.id;
      const running = round.phase === 'running';
      content.innerHTML = `<p class="account-detail" aria-live="polite">${commander.automatic ?
        `Automatic orders are on · ${money(commander.budget)} and up to ${commander.actions} actions per day.` : 'Proposal mode'}</p>
        ${running ? `<form class="account-form compact-form" data-form="round-command">
          <input type="hidden" name="type" value="commander-settings">
          <label>Daily spending limit ($)<input type="number" name="budget" min="0" max="9007199254740991" step="1" required value="${budget}"></label>
          <label>Daily action limit<input type="number" name="actions" min="1" max="10" step="1" required value="${actions}"></label>
          <button type="submit" class="button secondary">${commander.automatic ? 'Update automatic limits' : 'Enable automatic orders'}</button>
        </form>` : ''}
        ${commander.automatic && (running || round.phase === 'paused') ? `<form class="account-form compact-form" data-form="round-command">
          <input type="hidden" name="type" value="commander-stop">
          <button type="submit" class="button primary">Stop automatic orders</button>
        </form>` : ''}
        ${running ? `<section class="commander-proposals" aria-label="Commander proposals"><h3>Proposals</h3>
          ${round.commanderProposals.map(proposal => `<form class="log-row" data-form="round-command">
            <input type="hidden" name="type" value="commander-accept"><input type="hidden" name="proposal" value="${escapeHtml(proposal.id)}">
            <div><strong>${escapeHtml(proposal.description)}</strong><span>${proposal.cost ? money(proposal.cost) : 'Free order'}</span></div>
            <button type="submit" class="button secondary">Accept</button>
          </form>`).join('') || '<p class="account-detail">No eligible proposals right now.</p>'}</section>` : ''}
        <section class="commander-proposals" aria-label="Commander action log"><h3>Action log</h3>
          ${commander.log.map(entry => `<div class="log-row"><div><strong>${escapeHtml(entry.description)}</strong>
            <span>Day ${entry.day} · ${entry.automatic ? 'Automatic' : 'Accepted'}</span></div></div>`).join('') || '<p class="account-detail">No actions yet.</p>'}
        </section>`;
    },
  };
}
