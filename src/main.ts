import { money } from './game/rules.ts';
import { normalCatalog } from './game/normal-shop.ts';
import { richCatalog } from './game/rich-shop.ts';
import { icon, iconPaths } from './client/icons.ts';
import { mountMultiplayer, type GameScreen } from './client/multiplayer.ts';
import { createSceneGallery } from './client/cinematics.ts';
import { createSoundtrack } from './client/soundtrack.ts';

const screens: Record<GameScreen, HTMLElement> = {
  map: document.getElementById('map-screen')!,
  moves: document.getElementById('moves-screen')!,
  shop: document.getElementById('shop-screen')!,
};
const tabs = document.querySelectorAll<HTMLButtonElement>('.primary-nav [data-screen]');
const aliases: Partial<Record<string, keyof typeof iconPaths>> = {
  nuke: 'treasury', icbm: 'railgun', europePass: 'flag', commander: 'orders', revive: 'reset',
};
const verification = new URLSearchParams(location.hash.slice(1)).get('verify');
const soundtrack = createSoundtrack();
soundtrack.bind(document.querySelector<HTMLDetailsElement>('#sound-toggle')!);
const gallery = createSceneGallery(soundtrack);
const game = mountMultiplayer(screens.map, screens.moves, screens.shop, document.querySelector('[data-result-scene]')!,
  verification, gallery, navigate, soundtrack);

function navigate(screen: GameScreen, focus = false) {
  for (const [name, panel] of Object.entries(screens)) panel.hidden = name !== screen;
  const hash = screen === 'map' ? '' : `#${screen}`;
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
  for (const tab of tabs) {
    if (tab.dataset.screen === screen) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  game.setView(screen);
  if (focus) screens[screen].querySelector('h1')?.focus({ preventScroll: true });
}

function catalogSection(heading: string, products: typeof normalCatalog | typeof richCatalog) {
  return `<section class="shop-section"><h2>${heading}</h2><div class="shop-items">
    ${Object.entries(products).map(([id, item]) => {
      const glyph = aliases[id] ?? (Object.hasOwn(iconPaths, id) ? id as keyof typeof iconPaths : 'flag');
      return `<article class="shop-item"><span class="item-icon">${icon(glyph)}</span><div><h3>${item.name}</h3>
        <p>${item.description}</p></div><div class="shop-buy"><strong>${money(item.price)}</strong>
        <button class="button secondary" type="button" data-shared-item="${id}" aria-label="Select ${item.name}">Select</button></div></article>`;
    }).join('')}</div></section>`;
}

document.getElementById('multiplayer-catalog')!.innerHTML =
  catalogSection('Standard items', normalCatalog) + catalogSection('Rich shop', richCatalog);

document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button');
  if (!button) return;
  const { screen, sharedItem } = button.dataset;
  if (screen === 'map' || screen === 'moves' || screen === 'shop') navigate(screen, true);
  else if (sharedItem) game.selectShopItem(sharedItem);
  else if (button.hasAttribute('data-preview-scenes')) gallery.open();
});

document.getElementById('loading')!.hidden = true;
document.getElementById('game')!.removeAttribute('aria-busy');
navigate(verification === null && location.hash === '#moves' ? 'moves'
  : verification === null && location.hash === '#shop' ? 'shop' : 'map');
