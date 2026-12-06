const DEFAULT_GOAL_CENTS = 50_000 * 100;

export function parseDollarGoal(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return 50_000 * 100;
  const compact = raw.match(/^\$?([0-9][0-9,.]*)\s*([km])?$/i);
  if (!compact) throw new Error("A meta deve ser informada em dólares, por exemplo $50,000.");
  const amount = Number(compact[1].replace(/,/g, ""));
  if (!Number.isFinite(amount)) throw new Error("A meta deve ser informada em dólares, por exemplo $50,000.");
  const unit = (compact[2] || "").toLowerCase();
  const dollars = amount * (unit === "k" ? 1000 : unit === "m" ? 1000000 : 1);
  if (!Number.isFinite(dollars) || dollars < 1 || dollars > 10_000_000) {
    throw new Error("A meta deve estar entre $1 e $10,000,000.");
  }
  return Math.round(dollars * 100);
}

export function goalFromCents(cents) {
  return Math.max(0, Math.round(Number(cents) || 0));
}

export function formatDollarGoal(cents) {
  const dollars = goalFromCents(cents) / 100;
  if (dollars >= 1000) {
    const compact = dollars / 1000;
    return `$${Number.isInteger(compact) ? compact : compact.toFixed(1).replace(/\.0$/, "") }K`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(dollars);
}

export function formatDollarAmount(cents) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(goalFromCents(cents) / 100);
}

export function raisedAtNinePercent(goalCents) {
  return Math.round(goalFromCents(goalCents) * 0.09);
}

export function progressAtNinePercent(goalCents) {
  void goalFromCents(goalCents);
  return 9;
}

export { DEFAULT_GOAL_CENTS };
