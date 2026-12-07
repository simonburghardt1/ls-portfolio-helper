// How the Basket list splits up. The ISM proxies (basket_group set) are system Baskets too,
// but get their own groups so they don't crowd the others out.

export const PROXY_GROUPS = [
  { key: "ism_mfg", label: "ISM Manufacturing" },
  { key: "ism_svc", label: "ISM Services" },
];

const byName = (a, b) => a.name.localeCompare(b.name);

/** { mine, system, proxies: [{ key, label, baskets }] } — proxies sorted by name. */
export function splitBaskets(baskets) {
  const all = baskets ?? [];
  const normal = all.filter((b) => !b.basket_group);
  return {
    mine: normal.filter((b) => b.user_id != null),
    system: normal.filter((b) => b.user_id == null),
    proxies: PROXY_GROUPS.map((g) => ({ ...g, baskets: all.filter((b) => b.basket_group === g.key).sort(byName) })),
  };
}

/** Grouped <option>s of a Basket dropdown; valueOf(basket) is the option value. */
export function BasketOptions({ baskets, valueOf }) {
  const { mine, system, proxies } = splitBaskets(baskets);
  const groups = [{ label: "My Baskets", baskets: mine }, { label: "System", baskets: system }, ...proxies];
  return groups.filter((g) => g.baskets.length).map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.baskets.map((b) => <option key={b.id} value={valueOf(b)}>{b.name}</option>)}
    </optgroup>
  ));
}
