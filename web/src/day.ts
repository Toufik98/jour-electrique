/** Une journée telle que l'API la donne, et ce que l'interface en déduit. Rien n'est estimé, rien n'est corrigé. */

/** Ordre d'empilement : les filières stables en bas, les variables en haut. */
export const SOURCES = ["nucleaire", "thermique", "hydraulique", "bioenergies", "eolien", "solaire"] as const;
export type Source = (typeof SOURCES)[number];
/** Ordre des colonnes de l'export CSV. */
export const FIELDS = ["consommation", "nucleaire", "thermique", "hydraulique", "eolien", "solaire", "bioenergies", "pompage", "ech_physiques"] as const;
export type Field = (typeof FIELDS)[number];

export interface Instant { utc: string; local: string }
export interface Extreme extends Instant { mw: number }
export interface Flag extends Instant { fields: Field[]; reason: string }
export interface Summary {
  usable: number;
  retained: Record<Field, number>;
  excluded: Record<Field, number>;
  mwh: Record<Field, number | null>;
  min: Record<Field, Extreme | null>;
  max: Record<Field, Extreme | null>;
  exporting: number | null;
  load_factor_pct: Record<Source, number | null>;
}
export interface Region {
  code: string;
  nature: "definitive" | "consolidated" | null;
  reviewed: boolean;
  mw: Record<Field, (number | null)[]>;
  flags: Flag[];
  summary: Summary;
}
export interface Day {
  /** Change quand cette journée change, dans l'une des 12 régions ; pas à chaque import. */
  fingerprint: string;
  date: string;
  expected: number;
  published: number;
  instants: Instant[];
  gaps: Instant[];
  gap_position_uncertain: boolean;
  capacity_year: number | null;
  regions: Region[];
  sum_of_regions: {
    regions: number;
    reviewed: boolean;
    /** Régions dont les valeurs du jour n'ont pas été examinées. */
    unreviewed?: string[];
    mw: Record<Field, (number | null)[]>;
    masked: (Instant & { reason: string })[];
    flags: (Instant & { regions: string[] })[];
  };
}
export interface Meta {
  snapshot: string;
  start: string;
  end: string;
  checked_at: string;
  /** Version chez le producteur ; « sample » pour l'extrait de test. */
  processed_at: string;
  stale: boolean;
  sample: boolean;
  last_capacity_year: number;
  max_excluded: number;
  /** Dernier jour couvert par l'examen des mesures suspectes. */
  review: { end: string };
  regions: { code: string; name: string; always_empty: Field[] }[];
  featured: { date: string; region: string; compare: string }[];
}
export interface Year {
  snapshot: string;
  year: number;
  start: string;
  end: string;
  complete: boolean;
  expected: number;
  published: number;
  regions: { code: string; exporting: number; retained: number; excluded: number; exporting_pct: number | null; unreviewed_days?: number }[];
  solar_share: { year_pct: number | null; midday_pct: number | null; missing_regions: string[] };
}

/** Case du cadran. `at` est la position dans `instants`, null pour une heure qui n'existe pas ce jour-là. */
export interface Slot { at: number | null; local: string; kind: "published" | "gap" | "skipped" }

const minutes = (local: string) => Number(local.slice(0, 2)) * 60 + Number(local.slice(3));

/** Les cases du jour, dans l'ordre. Au printemps, l'heure sautée garde sa place, vide. */
export function slots(day: Day): Slot[] {
  const gaps = new Set(day.gaps.map((gap) => gap.utc));
  const found: Slot[] = [];
  day.instants.forEach((instant, at) => {
    const previous = day.instants[at - 1];
    if (previous) for (let m = minutes(previous.local) + 30; m < minutes(instant.local); m += 30)
      found.push({ at: null, local: `${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`, kind: "skipped" });
    found.push({ at, local: instant.local, kind: gaps.has(instant.utc) ? "gap" : "published" });
  });
  return found;
}

export const regionOf = (day: Day, code: string | null): Region | undefined => day.regions.find((region) => region.code === code);

const marks = new WeakMap<Region, Map<string, string[]>>();
/** Règles qui désignent cette mesure ; vide si elle est retenue. */
export function reasons(region: Region, field: Field, instant: Instant): string[] {
  let known = marks.get(region);
  if (!known) {
    known = new Map();
    for (const flag of region.flags) for (const name of flag.fields) {
      const key = `${name} ${flag.utc}`;
      known.set(key, [...known.get(key) ?? [], flag.reason]);
    }
    marks.set(region, known);
  }
  return known.get(`${field} ${instant.utc}`) ?? [];
}
export const isSuspect = (day: Day, region: Region, field: Field, at: number): boolean => reasons(region, field, day.instants[at]!).length > 0;

/** Valeur publiée et non suspecte, sinon null. */
export const kept = (day: Day, region: Region, field: Field, at: number): number | null =>
  isSuspect(day, region, field, at) ? null : region.mw[field][at] ?? null;

export type State = "export" | "import" | "even" | "suspect" | "none";
/** Solde à un instant, positif quand la région exporte. L'API donne le signe inverse. */
export function balance(day: Day, region: Region | undefined, at: number): { state: State; mw: number | null } {
  const value = region?.mw.ech_physiques[at] ?? null;
  if (!region || value === null) return { state: "none", mw: null };
  const mw = value === 0 ? 0 : -value;
  if (isSuspect(day, region, "ech_physiques", at)) return { state: "suspect", mw };
  return { state: mw > 0 ? "export" : mw < 0 ? "import" : "even", mw };
}

export interface Run { state: State; from: string; to: string; first: number; length: number }
/** Suites de cases de même état. `to` est la fin de la dernière demi-heure. */
export function runs(day: Day, region: Region): Run[] {
  const all = slots(day);
  const found: Run[] = [];
  all.forEach((slot, i) => {
    const state = slot.at === null ? "none" : balance(day, region, slot.at).state;
    const last = found.at(-1);
    const to = all[i + 1]?.local ?? "24:00";
    if (last?.state === state) Object.assign(last, { to, length: last.length + 1 });
    else found.push({ state, from: slot.local, to, first: i, length: 1 });
  });
  return found;
}

/** Position de l'heure demandée. À l'automne, le second passage est celui qui est publié ; au printemps, l'heure suivante. */
export function find(day: Day, local: string, firstPass = false): number {
  const same = day.instants.flatMap((instant, at) => instant.local === local ? [at] : []);
  if (same.length) return firstPass ? same[0]! : same.at(-1)!;
  const next = day.instants.findIndex((instant) => minutes(instant.local) >= minutes(local));
  return next < 0 ? day.instants.length - 1 : next;
}
export const isFirstPass = (day: Day, at: number): boolean =>
  day.instants.some((instant, i) => i > at && instant.local === day.instants[at]!.local);

/** Graduation ronde pour `count` intervalles au plus. */
export function step(range: number, count: number): number {
  const raw = Math.max(range, 1) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  return power * [1, 2, 5, 10].find((factor) => factor * power >= raw * 0.9999)!;
}

export interface Extent { min: number; max: number }
const extent = (values: number[]): Extent => ({ min: Math.min(0, ...values), max: Math.max(0, ...values) });
/** Étendue des soldes retenus, export positif. */
export const balanceExtent = (day: Day, region: Region): Extent => extent(day.instants.flatMap((_, at) => {
  const { state, mw } = balance(day, region, at);
  return state === "suspect" || mw === null ? [] : [mw];
}));

/** Étendue du graphique : pile des filières, consommation et pompage, ou une seule filière. Sans les mesures suspectes. */
export function chartExtent(day: Day, region: Region, source: Source | null): Extent {
  const get = (field: Field, at: number) => kept(day, region, field, at) ?? 0;
  return extent(day.instants.flatMap((_, at) => source ? [get(source, at)]
    : [get("consommation", at), SOURCES.reduce((sum, name) => sum + Math.max(0, get(name, at)), 0), Math.min(0, get("pompage", at))]));
}

/** Filière sur consommation, en %. Null si l'une manque ou est suspecte. */
export function share(day: Day, region: Region, source: Source, at: number): number | null {
  const [part, whole] = [kept(day, region, source, at), kept(day, region, "consommation", at)];
  return part === null || !whole || whole <= 0 ? null : 100 * part / whole;
}
