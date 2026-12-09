export const shelterRules = { capacity: 20, nuke: 75, orbitalV1: 50, railgun: 30 } as const;
export const railgunRules = { range: 4, maxArmies: 4 } as const;

export const richCatalog = {
  icbm: { name: 'ICBM', price: 10_000_000_000, description: 'One use against a scouted rival ground stack. Choose a country and one army type. The country remains intact.' },
  shelter: { name: 'Fallout Shelter', price: 20_000_000_000, description: `Automatically shelters up to ${shelterRules.capacity} stationed ground armies, starting with Tanks, then Artillery, then Soldiers. A sheltered army has a ${shelterRules.nuke}% chance to survive a nuke.` },
  europePass: { name: 'Europe Pass', price: 1_000_000_000, description: 'Permits your ground armies to enter Türkiye by an ordinary move or attack for this round.' },
  railgun: { name: 'Railgun Turret', price: 30_000_000_000, description: `Mounts in an owned country or on a Battleship. Targets up to ${railgunRules.maxArmies} armies in one scouted rival stack within ${railgunRules.range} map links.` },
  commander: { name: 'ChatGPT', price: 100_000_000, description: 'Unlocks the auto-commander for this round. Review proposals or let it act at day boundaries within your limits.' },
  hyperloop: { name: 'Hyperloop Station (legacy)', price: 30_000_000_000, description: 'Place in an owned country. Each active station adds a 1.1× multiplier to total daily income.' },
  orbital: { name: 'Orbital Strike Cannon III', price: 300_000_000_000, description: 'Place in an owned country and charge before choosing one or more targets.' },
  interceptor: { name: 'Orbital Interceptor', price: 150_000_000_000, description: 'Available to a targeted defender while the response window is open.' },
  revive: { name: 'Country Revive', price: 300_000_000_000, description: 'Requires $300B before losing the country and a $300B fee to restore it.' },
} as const;

export type RichItemId = keyof typeof richCatalog;
export const pendingRichItems = new Set<RichItemId>(['orbital', 'interceptor', 'revive']);
export const hyperloopLimit = 5;
