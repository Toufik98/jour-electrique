/** HTML et SVG, écrits de la même façon au build et dans le navigateur. Aucune écriture dans la page ici. */
import {
  balance, balanceExtent, chartExtent, type Day, type Extent, type Extreme, type Field, FIELDS, isSuspect, kept, type Meta, reasons, regionOf, runs,
  share, slots, type Slot, type Source, SOURCES, type State, step, type Year,
} from "./day.ts";
import { capital, FIELD, type Lang, list, longDate, longMoment, number, percent, power, rule, TEXT, THE, VERB } from "./text.ts";

export interface Model {
  lang: Lang;
  day: Day;
  /** Position dans day.instants. */
  at: number;
  region: string;
  compare: string | null;
  source: Source | null;
  /** Une échelle par graphique. */
  own: boolean;
  meta: Meta;
}

export const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const r1 = (value: number) => String(Math.round(value * 10) / 10);
const at100 = (value: number) => `${Math.round(value * 1e4) / 1e4}%`;
export const nameOf = (m: Model, code: string): string => m.meta.regions.find((region) => region.code === code)?.name ?? code;
const shown = (m: Model): string[] => m.compare ? [m.region, m.compare] : [m.region];

// ------------------------------------------------------------------ constat
/** « exportatrice 36 demi-heures sur 46. Importatrice de 04:30 à 09:30. » */
export function verdict(m: Model, code: string): string {
  const { day, lang } = m;
  const fr = lang === "fr";
  const region = regionOf(day, code);
  const count = region?.summary.retained.ech_physiques ?? 0;
  if (!region || !count) return fr ? "solde non disponible ce jour-là." : "no balance available that day.";
  if (count * 2 < day.expected) return fr ? `trop peu de mesures pour conclure, ${count} demi-heure${count > 1 ? "s" : ""} ${region.summary.excluded.ech_physiques ? "retenue" : "publiée"}${count > 1 ? "s" : ""} sur ${day.expected}.`
    : `too few readings to conclude, ${count} of ${day.expected} half-hours ${region.summary.excluded.ech_physiques ? "retained" : "published"}.`;
  const spans = runs(day, region);
  const exporting = region.summary.exporting ?? 0;
  const importing = spans.filter((run) => run.state === "import").reduce((sum, run) => sum + run.length, 0);
  const excluded = region.summary.excluded.ech_physiques;
  const of = count === day.expected ? "" : excluded ? (fr ? " retenues" : " retained") : (fr ? " publiées" : " published");
  if (exporting === count || importing === count) {
    const all = exporting === count;
    return fr ? `${all ? "exportatrice" : "importatrice"} pendant les ${count} demi-heures${of}.` : `${all ? "exporting" : "importing"} for all ${count}${of} half-hours.`;
  }
  const major: State = exporting >= importing ? "export" : "import";
  const minor = spans.filter((run) => run.state === (major === "export" ? "import" : "export"));
  const words = fr ? { export: "exportatrice", import: "importatrice" } : { export: "exporting", import: "importing" };
  const [main, other] = major === "export" ? [words.export, words.import] : [words.import, words.export];
  const n = major === "export" ? exporting : importing;
  const when = minor.length > 3 ? (fr ? `en ${minor.length} périodes, entre ${minor[0]!.from} et ${minor.at(-1)!.to}` : `in ${minor.length} spells between ${minor[0]!.from} and ${minor.at(-1)!.to}`)
    : list(minor.map((run) => fr ? `de ${run.from} à ${run.to}` : `from ${run.from} to ${run.to}`), lang);
  return fr ? `${main} ${n} demi-heures sur\u00a0${count}${of}. ${capital(other)} ${when}.` : `${main} for ${n} of ${count}${of} half-hours. ${capital(other)} ${when}.`;
}
/** Marque à côté de ce qui repose sur des valeurs que personne n'a examinées ; vide sinon. */
export const mark = (m: Model, code: string): string => regionOf(m.day, code)?.reviewed === false ? TEXT[m.lang].unreviewed : "";
const marked = (m: Model, code: string): string => mark(m, code) && ` <span class="mark">${mark(m, code)}</span>`;
export const headline = (m: Model): string => `<b>${escape(nameOf(m, m.region))}</b>${m.lang === "fr" ? "\u00a0:" : ":"} ${verdict(m, m.region)}${marked(m, m.region)}`;
export const second = (m: Model): string => m.compare ? `${escape(nameOf(m, m.compare))}${m.lang === "fr" ? "\u00a0:" : ":"} ${verdict(m, m.compare)}${marked(m, m.compare)}` : "";

/** Ce qu'il faut savoir du jour : changement d'heure, trous, nature, mesures écartées. */
export function dayNotes(m: Model): string {
  const { day, lang } = m;
  const t = TEXT[lang];
  const natures = shown(m).map((code) => regionOf(day, code)?.nature);
  const notes = [
    day.expected === 46 ? t.skipped : day.expected === 50 ? t.repeated(day.published, day.expected) : day.published < day.expected ? t.gaps(day.published, day.expected) : "",
    natures.includes("consolidated") ? t.consolidated : natures.includes("definitive") ? t.definitive : "",
  ].filter(Boolean);
  const unseen = shown(m).filter((code) => mark(m, code));
  const doubt = unseen.length ? `<p class="unseen"><b>${escape(list(unseen.map((code) => nameOf(m, code)), lang))}</b>${lang === "fr" ? "\u00a0:" : ":"} ${day.date > m.meta.review.end ? t.never : t.since} ${t.doubt}${
    unseen.some((code) => regionOf(day, code)!.flags.length) ? ` ${t.stillExcluded}` : ""}</p>` : "";
  const excluded = shown(m).flatMap((code) => flagged(m, code));
  return `<p>${notes.join(" ")}</p>${doubt}${excluded.length ? `<div class="excluded"><p><b>${lang === "fr"
    ? "Mesures suspectes, exclues des pointes, des comptes et des totaux" : "Suspect readings, excluded from peaks, counts and totals"}</b></p><ul>${
    excluded.map((text) => `<li>${text}</li>`).join("")}</ul></div>` : ""}`;
}

/** Mesures suspectes d'une région, regroupées par raison puis par heures consécutives. */
function flagged(m: Model, code: string): string[] {
  const region = regionOf(m.day, code);
  if (!region) return [];
  const all = slots(m.day);
  const groups = new Map<string, { reason: string; fields: Field[]; spans: { from: string; to: string; next: number }[]; count: number }>();
  for (const flag of region.flags) {
    const position = all.findIndex((slot) => slot.at !== null && m.day.instants[slot.at]!.utc === flag.utc);
    const key = `${flag.reason} ${flag.fields.join()}`;
    const group = groups.get(key) ?? { reason: flag.reason, fields: flag.fields, spans: [], count: 0 };
    groups.set(key, group);
    group.count++;
    const last = group.spans.at(-1);
    const to = all[position + 1]?.local ?? "24:00";
    if (last?.next === position) Object.assign(last, { to, next: position + 1 });
    else group.spans.push({ from: flag.local, to, next: position + 1 });
  }
  const fr = m.lang === "fr";
  return [...groups.values()].map(({ reason, fields, spans, count }) => {
    const when = spans.length > 4 ? (fr ? `${count} demi-heures` : `${count} half-hours`) : list(spans.map(({ from, to }) => fr ? `${from} à ${to}` : `${from} to ${to}`), m.lang);
    return `${escape(nameOf(m, code))}, ${when}${fr ? "\u00a0:" : ":"} ${list(fields.map((field) => FIELD[m.lang][field].toLowerCase()), m.lang)}. ${capital(rule(reason, m.lang))}.`;
  });
}

// ------------------------------------------------------------------ disque
const C = 210;
const RIM = 180;
const HUB = 82;
/** Minuit en bas, midi en haut, dans le sens des aiguilles d'une montre. */
const point = (radius: number, turn: number) => `${r1(C - radius * Math.sin(2 * Math.PI * turn))} ${r1(C + radius * Math.cos(2 * Math.PI * turn))}`;
function sector(inner: number, outer: number, from: number, to: number): string {
  if (to - from > 0.45) {
    const middle = (from + to) / 2;
    return sector(inner, outer, from, middle) + sector(inner, outer, middle, to);
  }
  return `M${point(inner, from)}L${point(outer, from)}A${r1(outer)} ${r1(outer)} 0 0 1 ${point(outer, to)}L${point(inner, to)}A${r1(inner)} ${r1(inner)} 0 0 0 ${point(inner, from)}Z`;
}
/** Contour en marches entre le cercle zéro et la valeur de chaque case, d'un seul tenant : pas de joint visible. */
function steps(zero: number, tips: number[], first: number, n: number): string {
  if (tips.length > 0.45 * n) {
    const middle = Math.ceil(tips.length / 2);
    return steps(zero, tips.slice(0, middle), first, n) + steps(zero, tips.slice(middle), first + middle, n);
  }
  const end = first + tips.length;
  return `M${point(zero, first / n)}${tips.map((tip, i) => `L${point(tip, (first + i) / n)}A${r1(tip)} ${r1(tip)} 0 0 1 ${point(tip, (first + i + 1) / n)}`).join("")}L${
    point(zero, end / n)}A${r1(zero)} ${r1(zero)} 0 0 0 ${point(zero, first / n)}Z`;
}
/** Angle du milieu de la case, en degrés. */
export function turn(day: Day, at: number): number {
  const all = slots(day);
  return 360 * (all.findIndex((slot) => slot.at === at) + 0.5) / all.length;
}

interface Ring { code: string; inner: number; outer: number; zero: number }
/** Anneaux et échelle commune, en unités par MW. Un anneau garde toujours une épaisseur lisible. */
export function rings(m: Model): { rings: Ring[]; perMw: number; graduation: number } {
  const codes = shown(m);
  const extents = codes.map((code): Extent => {
    const region = regionOf(m.day, code);
    return region ? balanceExtent(m.day, region) : { min: 0, max: 0 };
  });
  const room = RIM - HUB - 8 * (codes.length - 1);
  const needs = extents.map(({ min, max }) => max - min);
  const least = 26;
  let perMw = room / Math.max(1, needs.reduce((a, b) => a + b, 0));
  if (codes.length === 2) needs.forEach((need, i) => { if (need * perMw < least) perMw = Math.min(perMw, (room - least) / Math.max(1, needs[1 - i]!)); });
  const free = room - needs.reduce((sum, need) => sum + Math.max(least, need * perMw), 0);
  let outer = RIM;
  const found = codes.map((code, i) => {
    const thickness = Math.max(least, needs[i]! * perMw) + free / codes.length;
    const spare = (thickness - needs[i]! * perMw) / 2;
    const ring = { code, inner: outer - thickness, outer, zero: outer - spare - extents[i]!.max * perMw };
    outer -= thickness + 8;
    return ring;
  });
  return { rings: found, perMw, graduation: step(room / perMw, 7) };
}

export function disc(m: Model): string {
  const { day } = m;
  const all = slots(day);
  const n = all.length;
  const { rings: bands, perMw, graduation } = rings(m);
  const body = bands.map(({ code, inner, outer, zero }) => {
    const region = regionOf(day, code);
    const states = all.map((slot) => slot.at === null ? "none" as const : balance(day, region, slot.at).state);
    const tint: Partial<Record<State, string>> = {};
    for (let i = 0, from = 0; i < n; i++) if (states[i + 1] !== states[i]) {
      tint[states[i]!] = (tint[states[i]!] ?? "") + sector(inner, outer, from / n, (i + 1) / n);
      from = i + 1;
    }
    const bars = (state: State) => segments(all.map((slot) => {
      const now = slot.at === null ? null : balance(day, region, slot.at);
      return now?.state === state ? zero + now.mw! * perMw : null;
    })).map(([first, tips]) => steps(zero, tips, first, n)).join("");
    const bar = { export: bars("export"), import: bars("import") };
    let circles = "";
    for (let k = Math.ceil((inner - zero) / perMw / graduation); zero + k * graduation * perMw <= outer; k++)
      if (k) circles += `<circle class="graduation" cx="${C}" cy="${C}" r="${r1(zero + k * graduation * perMw)}"/>`;
    const cells = (["export", "import", "suspect", "none"] as const).map((state) => tint[state] ? `<path class="cell-${state}" d="${tint[state]}"/>${
      state === "export" ? "" : `<path class="over" fill="url(#p-${state})" d="${tint[state]}"/>`}` : "").join("");
    return `<g data-ring="${code}">${cells}${circles}${bar.export && `<path class="bar-export" d="${bar.export}"/>`}${
      bar.import && `<path class="bar-import" d="${bar.import}"/><path class="over" fill="url(#p-bar)" d="${bar.import}"/>`}<circle class="zero" cx="${C}" cy="${C}" r="${r1(zero)}"/><circle class="edge" cx="${C}" cy="${C}" r="${
      r1(inner)}"/><circle class="edge" cx="${C}" cy="${C}" r="${r1(outer)}"/></g>`;
  }).join("");
  const hours = all.map((slot, i) => {
    if (!slot.local.endsWith("00")) return "";
    const hour = Number(slot.local.slice(0, 2));
    const major = hour % 3 === 0;
    const [x, y] = point(RIM + 16, i / n).split(" ");
    return `<path class="tick" d="M${point(RIM, i / n)}L${point(RIM + (major ? 5 : 3), i / n)}"/>${
      major ? `<text class="hour" x="${x}" y="${Number(y) + 4.5}" text-anchor="middle">${slot.local.slice(0, 2)}</text>` : ""}`;
  }).join("");
  const half = 0.5 / n;
  return `<svg viewBox="0 0 420 420" aria-hidden="true" focusable="false"><circle class="paper" cx="${C}" cy="${C}" r="208"/>${body}${hours}<g id="aiguille" transform="rotate(${
    r1(turn(day, m.at))} ${C} ${C})"><path class="hand-halo" d="${sector(HUB - 5, RIM + 2, -half, half)}"/><path class="hand" d="${sector(HUB - 5, RIM + 2, -half, half)}"/><g id="poignee"><circle class="grip-area" cx="${C}" cy="${C + HUB - 9}" r="26"/><circle class="grip" cx="${C}" cy="${C + HUB - 9}" r="6"/></g></g></svg>`;
}

const stateWords = (m: Model, code: string, at = m.at): string => {
  const { state, mw } = balance(m.day, regionOf(m.day, code), at);
  const verb = VERB[m.lang][state];
  return state === "export" || state === "import" ? `${verb} ${power(Math.abs(mw!), m.lang)}` : verb;
};
/** Centre du disque : l'heure, puis le solde de chaque région. */
export function hub(m: Model): string {
  const instant = m.day.instants[m.at]!;
  return `<span class="clock">${instant.local}</span>${shown(m).map((code, i) => {
    const { state, mw } = balance(m.day, regionOf(m.day, code), m.at);
    return `<span class="hub-line ${i ? "minor" : ""} is-${state}"><span>${capital(VERB[m.lang][state])}</span>${
      state === "export" || state === "import" ? ` <b>${power(Math.abs(mw!), m.lang)}</b>` : ""}</span>`;
  }).join("")}`;
}
export function discKey(m: Model): string {
  const fr = m.lang === "fr";
  const { graduation } = rings(m);
  const names = shown(m).map((code) => escape(nameOf(m, code)));
  const absent = shown(m).some((code) => slots(m.day).some((slot) => slot.kind !== "skipped" && balance(m.day, regionOf(m.day, code), slot.at!).state === "none"));
  const suspect = shown(m).some((code) => m.day.instants.some((_, at) => balance(m.day, regionOf(m.day, code), at).state === "suspect"));
  const key = (name: string, text: string) => `<li><svg width="22" height="22" aria-hidden="true" focusable="false"><rect class="cell-${name}" width="22" height="22"/>${
    name === "export" ? "" : `<rect fill="url(#p-${name})" width="22" height="22"/>`}${name === "export" ? `<rect class="bar-export" y="6" width="22" height="16"/>` : name === "import" ? `<rect class="bar-import" width="22" height="13"/><rect fill="url(#p-bar)" width="22" height="13"/>` : ""}</svg>${text}</li>`;
  return `<p>${names.length === 2 ? (fr ? `Anneau extérieur : <b>${names[0]}</b>. Anneau intérieur : <b>${names[1]}</b>. Même échelle.` : `Outer ring: <b>${names[0]}</b>. Inner ring: <b>${names[1]}</b>. Same scale.`)
    : (fr ? `Anneau : <b>${names[0]}</b>.` : `Ring: <b>${names[0]}</b>.`)} ${fr ? `Une case par demi-heure, minuit en bas. Un cercle tous les ${power(graduation, m.lang)}.` : `One cell per half-hour, midnight at the bottom. One circle every ${power(graduation, m.lang)}.`}</p>
<ul class="key">${key("export", fr ? "Exporte, vers l'extérieur" : "Exporting, outwards")}${key("import", fr ? "Importe, vers le centre" : "Importing, inwards")}${
    m.day.expected === 46 ? key("none", fr ? "02:00 à 03:00 : n'existe pas ce jour-là" : "02:00 to 03:00: does not exist that day") : ""}${absent ? key("none", TEXT[m.lang].notZero) : ""}${suspect ? key("suspect", fr ? "Mesure suspecte, non tracée" : "Suspect reading, not drawn") : ""}</ul>`;
}
/** Heure écrite. À l'automne, l'heure de 02:00 passe deux fois. */
export function clock(m: Model): string {
  const { local } = m.day.instants[m.at]!;
  const same = m.day.instants.filter((instant) => instant.local === local);
  if (same.length < 2) return local;
  const first = same[0] === m.day.instants[m.at];
  return `${local}, ${m.lang === "fr" ? (first ? "premier passage" : "second passage") : (first ? "first pass" : "second pass")}`;
}
/** Valeur annoncée du curseur. */
export const spoken = (m: Model): string => {
  return `${clock(m)}, ${shown(m).map((code) => `${nameOf(m, code)} ${stateWords(m, code)}`).join(", ")}`;
};

// ------------------------------------------------------------------ lecture
const swatch = (field: Field) => field === "consommation" ? `<svg class="swatch" width="16" height="16" aria-hidden="true" focusable="false"><path class="demand" d="M0 8H16"/></svg>`
  : field === "ech_physiques" ? `<span class="swatch"></span>` : `<svg class="swatch" width="16" height="16" aria-hidden="true" focusable="false"><rect class="s-${field}" x="1" y="1" width="14" height="14"/></svg>`;
function cell(m: Model, code: string, field: Field): string {
  const region = regionOf(m.day, code);
  const value = region?.mw[field][m.at] ?? null;
  if (field === "ech_physiques") {
    const { state, mw } = balance(m.day, region, m.at);
    const words = VERB[m.lang][state];
    return `<td class="is-${state}">${mw === null || state === "even" ? words : state === "suspect" ? `<small>${VERB[m.lang][mw > 0 ? "export" : mw < 0 ? "import" : "even"]}</small> ${number(Math.abs(mw), m.lang)} <small>${TEXT[m.lang].suspect}</small>` : `<small>${words}</small> ${number(Math.abs(mw), m.lang)}`}</td>`;
  }
  if (!region || value === null) return `<td class="is-none"><small>${TEXT[m.lang].missing}</small></td>`;
  return isSuspect(m.day, region, field, m.at) ? `<td class="is-suspect">${number(value, m.lang)} <small>${TEXT[m.lang].suspect}</small></td>` : `<td>${number(value, m.lang)}</td>`;
}
const READING: Field[] = ["consommation", ...[...SOURCES].reverse(), "pompage", "ech_physiques"];
export function reading(m: Model): string {
  const fr = m.lang === "fr";
  const region = regionOf(m.day, m.region);
  const focus = m.source ?? "solaire";
  const part = region ? share(m.day, region, focus, m.at) : null;
  return `<table><caption><span class="at">${fr ? "À" : "At"} ${clock(m)}</span> <small>${fr ? "en MW" : "in MW"}</small></caption>
<thead><tr><td></td>${shown(m).map((code) => `<th scope="col">${escape(nameOf(m, code))}</th>`).join("")}</tr></thead><tbody>${
    READING.map((field) => `<tr class="row-${field}"><th scope="row">${swatch(field)}${field === "ech_physiques" ? (fr ? "Solde" : "Balance") : FIELD[m.lang][field]}</th>${shown(m).map((code) => cell(m, code, field)).join("")}</tr>`).join("")}</tbody></table>
<p class="share">${part === null ? "" : `${escape(nameOf(m, m.region))}${fr ? "\u00a0:" : ":"} ${fr ? THE.fr[focus].charAt(0).toLowerCase() + THE.fr[focus].slice(1) : THE.en[focus].charAt(0).toLowerCase() + THE.en[focus].slice(1)} <b>${percent(part, m.lang)}</b> ${fr ? "de la consommation à cet instant." : "of consumption at this time."}`}</p>`;
}

// ------------------------------------------------------------------ carte
export const LEVELS = [500, 2000, 4000] as const;
const level = (mw: number) => 1 + LEVELS.filter((limit) => Math.abs(mw) >= limit).length;
export interface MapRegion { code: string; state: State; tone: string; pattern: string | null; label: string; spoken: string; role: "main" | "compare" | null }
/** Ce que la carte montre pour chaque région, à l'heure choisie. */
export const mapRegions = (m: Model): MapRegion[] => m.meta.regions.map(({ code, name }) => {
  const { state, mw } = balance(m.day, regionOf(m.day, code), m.at);
  const signed = state === "export" || state === "import";
  return {
    code, state, role: code === m.region ? "main" : code === m.compare ? "compare" : null,
    tone: signed ? `${state}-${level(mw!)}` : state, pattern: state === "export" || state === "even" ? null : state,
    label: signed ? number(Math.abs(mw!), m.lang) : state === "even" ? "0" : state === "suspect" ? "?" : TEXT[m.lang].missingShort,
    spoken: `${name}, ${stateWords(m, code)}`,
  };
});
export interface Shape { code: string; path: string; x: number; y: number }
/** Cadre du focus autour d'un contour, gardé dans la carte. Il est dessiné après toutes les régions. */
export function frame(path: string, [, , width, height]: number[]): Record<"x" | "y" | "width" | "height", string> {
  const [xs, ys]: [number[], number[]] = [[], []];
  // Contours écrits par shapes.ts : M en coordonnées absolues, l en relatives.
  for (const [, letter, dx, dy] of path.matchAll(/([Ml])(-?[\d.]+) (-?[\d.]+)/g)) {
    const [x, y] = letter === "M" ? [0, 0] : [xs.at(-1)!, ys.at(-1)!];
    xs.push(x + Number(dx));
    ys.push(y + Number(dy));
  }
  const [left, top, right, bottom] = [Math.max(3, Math.min(...xs) - 5), Math.max(3, Math.min(...ys) - 5), Math.min(width! - 3, Math.max(...xs) + 5), Math.min(height! - 3, Math.max(...ys) + 5)];
  return { x: r1(left), y: r1(top), width: r1(right - left), height: r1(bottom - top) };
}
export function map(m: Model, shapes: Shape[], size: { width: number; height: number }): string {
  const known = new Map(mapRegions(m).map((region) => [region.code, region]));
  const path = (code: string | null) => shapes.find((shape) => shape.code === code)?.path ?? "";
  return `<svg viewBox="0 0 ${size.width} ${size.height}" role="radiogroup" aria-label="${m.lang === "fr" ? "Région affichée" : "Region shown"}">${shapes.map((shape) => {
    const region = known.get(shape.code)!;
    return `<g class="region" role="radio" data-code="${shape.code}" aria-checked="${region.role === "main"}" tabindex="${region.role === "main" ? 0 : -1}" aria-label="${escape(region.spoken)}"><path class="land t-${region.tone}" d="${shape.path}"/><path class="over" fill="${region.pattern ? `url(#p-${region.pattern})` : "none"}" d="${shape.path}"/></g>`;
  }).join("")}<path id="contour-second" class="outline-second" d="${path(m.compare)}"/><path id="contour" class="outline" d="${path(m.region)}"/>${["frame halo", "frame"].map((name) => `<rect class="${name}" ${
    Object.entries(frame(path(m.region), [0, 0, size.width, size.height])).map(([key, value]) => `${key}="${value}"`).join(" ")}/>`).join("")}${shapes.map((shape) =>
    `<text class="value" data-value="${shape.code}" x="${shape.x}" y="${shape.y}" text-anchor="middle" aria-hidden="true">${known.get(shape.code)!.label}</text>`).join("")}</svg>`;
}
export function mapKey(lang: Lang): string {
  const fr = lang === "fr";
  const scale = (state: "export" | "import", text: string) => `<li>${text}<svg width="96" height="20" aria-hidden="true" focusable="false">${[1, 2, 3, 4].map((i) =>
    `<rect class="t-${state}-${i}" x="${(i - 1) * 24}" width="24" height="20"/>`).join("")}${state === "import" ? `<rect fill="url(#p-import)" width="96" height="20"/>` : ""}</svg></li>`;
  return `<ul class="key">${scale("export", fr ? "Exporte" : "Exporting")}${scale("import", fr ? "Importe" : "Importing")}</ul><p>${fr
    ? `Solde en MW. Teintes : moins de ${LEVELS.map((n) => number(n, lang)).join(", ")}, puis au-delà. La Corse ne figure pas dans ces données.`
    : `Balance in MW. Shades: under ${LEVELS.map((n) => number(n, lang)).join(", ")}, then above. Corsica is not in this data.`}</p>`;
}
export function sum(m: Model): string {
  const fr = m.lang === "fr";
  const all = m.day.sum_of_regions;
  const instant = m.day.instants[m.at]!;
  const demand = all.mw.consommation[m.at] ?? null;
  const masked = all.masked.find((one) => one.utc === instant.utc);
  const flags = all.flags.find((one) => one.utc === instant.utc);
  const solar = all.mw.solaire[m.at] ?? null;
  const unseen = all.unreviewed ?? [];
  return `<p><b>${fr ? "Somme des 12 régions" : "Sum of the 12 regions"}</b>, ${clock(m)}${fr ? "\u00a0:" : ":"} ${demand === null
    ? `${fr ? "non disponible" : "not available"}${fr ? "\u00a0:" : ":"} ${rule(masked?.reason ?? "mesure_manquante", m.lang)}.`
    : `${fr ? `<b>${power(demand, m.lang)}</b> consommés` : `<b>${power(demand, m.lang)}</b> used`}${solar === null ? "" : fr ? `, <b>${power(solar, m.lang)}</b> de solaire` : `, <b>${power(solar, m.lang)}</b> of solar`}.`} ${
    demand !== null && flags ? (fr ? `Elle comprend des valeurs suspectes (${list(flags.regions.map((code) => nameOf(m, code)), "fr")}). ` : `It includes suspect values (${list(flags.regions.map((code) => nameOf(m, code)), "en")}). `) : ""}${
    fr ? "Somme des valeurs publiées, sans la Corse." : "Sum of published values, without Corsica."}${unseen.length ? ` ${TEXT[m.lang].unreviewed}${fr ? "\u00a0:" : ":"} ${unseen.length > 3 ? `${unseen.length} ${fr ? "régions" : "regions"}` : list(unseen.map((code) => nameOf(m, code)), m.lang)}.` : ""}</p>`;
}

// ------------------------------------------------------------------ bandes
const H = 236;
const TOP = 10;
const FLOOR = 208;
interface Scale { y: (mw: number) => number; min: number; max: number; graduation: number }
function scaleOf({ min, max }: Extent): Scale {
  const graduation = step(max - min || 1, 4);
  const high = Math.max(graduation, max * 1.04);
  return { min, max: high, graduation, y: (mw) => TOP + (high - mw) / (high - min) * (FLOOR - TOP) };
}
export function scales(m: Model): Extent[] {
  const found = shown(m).map((code) => {
    const region = regionOf(m.day, code);
    return region ? chartExtent(m.day, region, m.source) : { min: 0, max: 0 };
  });
  return m.own ? found : found.map(() => ({ min: Math.min(...found.map((one) => one.min)), max: Math.max(...found.map((one) => one.max)) }));
}
/** Suites de cases où la valeur existe : le tracé s'interrompt ailleurs. */
function segments<T>(values: (T | null)[]): [number, T[]][] {
  const found: [number, T[]][] = [];
  values.forEach((value, i) => {
    if (value === null) return;
    const last = found.at(-1);
    if (last && last[0] + last[1].length === i) last[1].push(value);
    else found.push([i, [value]]);
  });
  return found;
}
const stairs = (first: number, ys: number[]) => `M${first} ${r1(ys[0]!)}${ys.map((y, i) => `V${r1(y)}H${first + i + 1}`).join("")}`;

export function strip(m: Model, index: number): string {
  const { day, lang } = m;
  const code = shown(m)[index]!;
  const region = regionOf(day, code);
  const all = slots(day);
  const n = all.length;
  const scale = scaleOf(scales(m)[index]!);
  const { y } = scale;
  const zero = y(0);
  const value = (slot: Slot, field: Field) => slot.at === null || !region ? null : kept(day, region, field, slot.at);
  const names = m.source ? [m.source] : [...SOURCES];
  const present = (slot: Slot) => slot.at !== null && region !== undefined && FIELDS.some((field) => region.mw[field][slot.at!] !== null);

  const demandYs = all.map((slot) => { const mw = value(slot, "consommation"); return mw === null ? null : y(mw); });
  // Empilement : une filière absente ou suspecte n'ajoute rien, et son absence est dite à côté.
  const base: number[] = all.map(() => 0);
  let areas = "";
  let lines = "";
  let labels = "";
  for (const name of names) {
    const tops = all.map((slot, i) => {
      const mw = value(slot, name);
      return !present(slot) || (m.source && mw === null) ? null : { low: base[i]!, high: base[i]! + (m.source ? mw! : Math.max(0, mw ?? 0)) };
    });
    if (!tops.some((top) => top && top.high !== top.low)) continue;
    for (const [first, run] of segments(tops)) {
      const back = run.map(({ low }, i) => `V${r1(y(low))}H${first + i}`).reverse().join("");
      areas += `<path class="s-${name}" d="${stairs(first, run.map(({ high }) => y(high)))}${back}Z"/>`;
      lines += `<path class="layer" d="${stairs(first, run.map(({ high }) => y(high)))}"/>`;
    }
    if (!m.source) labels += label(FIELD[lang][name], tops.map((top) => top && [y(top.high), y(top.low)]), demandYs, n);
    tops.forEach((top, i) => { if (top) base[i] = top.high; });
  }
  const pumping = m.source ? [] : segments(all.map((slot) => { const mw = value(slot, "pompage"); return mw === null ? null : Math.min(0, mw); }));
  for (const [first, run] of pumping) if (run.some((mw) => mw < 0))
    areas += `<path class="s-pompage" d="${stairs(first, run.map(y))}V${r1(zero)}H${first}Z"/>`;
  const demand = m.source ? "" : segments(all.map((slot) => value(slot, "consommation"))).map(([first, run]) => {
    const d = stairs(first, run.map(y));
    return `<path class="demand-halo" d="${d}"/><path class="demand" d="${d}"/>`;
  }).join("");

  const width = at100(100 / n);
  let marks = "";
  all.forEach((slot, i) => {
    const x = at100(100 * i / n);
    if (!present(slot)) marks += `<rect class="hole" fill="url(#p-none)" x="${x}" y="${TOP}" width="${width}" height="${FLOOR - TOP}"/>`;
    else {
      const suspect = [...names, ...(m.source ? [] : ["consommation", "pompage"] as const)].filter((field) => isSuspect(day, region!, field, slot.at!));
      if (suspect.length) marks += `<rect class="over" fill="url(#p-suspect)" x="${x}" y="${TOP}" width="${width}" height="${FLOOR - TOP}"/>`;
    }
  });
  let grid = "";
  let axis = "";
  for (let k = Math.ceil(scale.min / scale.graduation); k * scale.graduation <= scale.max; k++) {
    const mw = k * scale.graduation;
    grid += `<line class="${k ? "graduation" : "zero"}" x1="0" x2="100%" y1="${r1(y(mw))}" y2="${r1(y(mw))}"/>`;
    if (y(mw) > TOP - 4) axis += `<text class="scale" x="100%" dx="-6" y="${r1(y(mw) + 4.5)}" text-anchor="end">${number(mw, lang)}</text>`;
  }
  const hours = all.map((slot, i) => {
    const hour = Number(slot.local.slice(0, 2));
    if (!slot.local.endsWith("00") || hour % 3 || slot.kind === "gap") return "";
    return `<line class="tick" x1="${at100(100 * i / n)}" x2="${at100(100 * i / n)}" y1="${FLOOR}" y2="${FLOOR + 6}"/><text class="hour${hour % 6 ? " odd" : ""}" x="${at100(100 * i / n)}" y="${H - 8}" text-anchor="${i ? "middle" : "start"}">${slot.local.slice(0, 2)}</text>`;
  }).join("");
  const suspects = m.source && region ? region.summary.excluded[m.source] : 0;
  const title = `${escape(nameOf(m, code))}${m.source ? `, ${FIELD[lang][m.source].toLowerCase()}` : ""}`;
  const spokenTitle = lang === "fr" ? `${title}. Valeurs dans le tableau exact.` : `${title}. Values in the exact table.`;
  return `<figure class="strip"><figcaption><b>${title}</b>${suspects ? ` <span>${unavailable(suspects, lang)}</span>` : region ? "" : ` <span>${TEXT[lang].notZero}</span>`}</figcaption>
<div class="frame"><svg class="axis" width="52" height="${H}" aria-hidden="true" focusable="false">${axis}</svg><svg class="plot" data-strip width="100%" height="${H}" role="img" aria-label="${spokenTitle}">${grid}<svg x="0" y="0" width="100%" height="${H}" viewBox="0 0 ${n} ${H}" preserveAspectRatio="none">${areas}${lines}${demand}</svg>${marks}${labels}${hours}<text class="hour" x="100%" y="${H - 8}" text-anchor="end">24</text><line class="floor" x1="0" x2="100%" y1="${FLOOR}" y2="${FLOOR}"/><rect class="cursor" data-cursor x="${at100(cursorX(day, m.at))}" y="${TOP - 6}" width="${width}" height="${FLOOR - TOP + 12}"/></svg></div></figure>`;
}
/** Position de la case dans une bande, en %. */
export function cursorX(day: Day, at: number): number {
  const all = slots(day);
  return 100 * all.findIndex((slot) => slot.at === at) / all.length;
}
/** Demi-heure la plus proche d'une position du cadran, entre 0 et 1. L'heure sautée renvoie à la suivante. */
export function nearest(day: Day, part: number): number {
  const all = slots(day);
  const i = Math.max(0, Math.min(all.length - 1, Math.floor(part * all.length)));
  return all.slice(i).find((slot) => slot.at !== null)?.at ?? day.instants.length - 1;
}
/** Nom écrit dans l'aire, là où elle est assez haute, même sur un téléphone. Sinon la légende suffit. */
function label(text: string, bounds: ([number, number] | null)[], line: (number | null)[], n: number): string {
  const need = Math.ceil(text.length * 8.2 / (270 / n)) + 1;
  let best: { room: number; middle: number; at: number } | null = null;
  for (let i = 0; i + need <= bounds.length; i++) {
    const part = bounds.slice(i, i + need);
    if (part.some((one) => one === null)) continue;
    const [top, bottom] = [Math.max(...part.map((one) => one![0])), Math.min(...part.map((one) => one![1]))];
    // Le trait de consommation coupe parfois l'aire : écrire au-dessus ou au-dessous, jamais dessus.
    const crossing = line.slice(i, i + need).filter((one) => one !== null);
    for (const [from, to] of crossing.length ? [[top, Math.min(bottom, Math.min(...crossing) - 3)], [Math.max(top, Math.max(...crossing) + 3), bottom]] as const : [[top, bottom]] as const)
      if (to - from >= 15 && to - from > (best?.room ?? 0)) best = { room: to - from, middle: (from + to) / 2, at: i + need / 2 };
  }
  return best ? `<text class="area-name" x="${at100(100 * best.at / n)}" y="${r1(best.middle + 5)}" text-anchor="middle">${text}</text>` : "";
}
export const strips = (m: Model): string => shown(m).map((_, i) => strip(m, i)).join("") + (m.compare ? `<p class="hint">${m.own
  ? (m.lang === "fr" ? "Attention : les deux graphiques n'ont pas la même échelle." : "Careful: the two charts do not share the same scale.")
  : (m.lang === "fr" ? "Les deux graphiques ont la même échelle." : "Both charts share the same scale.")}</p>` : "");
export const stripKey = (m: Model): string => m.source ? "" : `<ul class="key">${(["consommation", ...[...SOURCES].reverse(), "pompage"] as const).map((field) => `<li>${swatch(field)}${FIELD[m.lang][field]}</li>`).join("")}</ul>`;

const unavailable = (n: number, lang: Lang) => lang === "fr" ? `${n} mesure${n > 1 ? "s" : ""} suspecte${n > 1 ? "s" : ""}` : `${n} suspect reading${n > 1 ? "s" : ""}`;

// ------------------------------------------------------------------ pointes et creux
/** Dit une seule fois pour les deux régions : quel parc sert au taux de charge. */
export function peaksNote(m: Model): string {
  const { capacity_year: known, date } = m.day;
  return m.lang === "fr" ? `Chaque heure est un bouton : il y place le disque, la carte et les courbes. ${known === null ? `Parc ${date.slice(0, 4)} non publié : pas de taux de charge.` : `Taux de charge calculé avec le parc au 31 décembre ${known}.`}`
    : `Each time is a button: it moves the disc, the map and the charts there. ${known === null ? `${date.slice(0, 4)} capacity not published: no load factor.` : `Load factor uses capacity on 31 December ${known}.`}`;
}
export function peaks(m: Model, code: string): string {
  const { day, lang } = m;
  const fr = lang === "fr";
  const region = regionOf(day, code);
  if (!region) return `<p>${TEXT[lang].notZero}</p>`;
  const s = region.summary;
  const t = TEXT[lang];
  const grid = (kind: string, heads: string[], body: string, load = "") => `<table role="table" class="${kind}"><thead role="rowgroup"><tr role="row">${heads.map((head) => `<th role="columnheader" scope="col">${head}</th>`).join("")}<th role="columnheader" scope="col" class="energy">${
    fr ? "Énergie, MWh" : "Energy, MWh"}</th>${load && `<th role="columnheader" scope="col" class="load">${load}</th>`}</tr></thead><tbody role="rowgroup">${body}</tbody></table>`;
  const notes = new Map<string, string[]>();
  const note = (key: string, name: string) => notes.set(key, [...notes.get(key) ?? [], name.toLowerCase()]);
  const fields = (["consommation", ...[...SOURCES].reverse(), "pompage", "ech_physiques"] as Field[]).filter((field) => !m.source || field === m.source);
  let last = "";
  const rows = fields.map((field) => {
    const [kept, excluded, total] = [s.retained[field], s.excluded[field], s.mwh[field]];
    const isBalance = field === "ech_physiques";
    const name = isBalance ? (fr ? "Solde" : "Balance") : FIELD[lang][field];
    if (!excluded && !region.mw[field].some(Boolean)) {
      note(kept ? "zero" : "empty", name);
      return "";
    }
    if (total === null) note(`off ${excluded}`, name);
    else if (excluded) note(`partial ${kept}`, name);
    const way = (value: number) => VERB[lang][value < 0 ? "export" : value > 0 ? "import" : "even"];
    const button = (extreme: Extreme | null, kind: string) => {
      if (!extreme) return `<td role="cell" class="none">–</td>`;
      const value = number(isBalance ? Math.abs(extreme.mw) : extreme.mw, lang);
      return `<td role="cell"><button type="button" class="jump" data-utc="${extreme.utc}" aria-label="${name}, ${kind.toLowerCase()}, ${extreme.local}, ${value} MW">${extreme.local} <b>${value}</b></button></td>`;
    };
    const load = isBalance || field === "consommation" || field === "pompage" ? null : s.load_factor_pct[field];
    // Le solde a ses propres colonnes : « creux » et « pointe » se liraient à l'envers pour une région qui exporte.
    const [low, high] = [s.min[field], s.max[field]];
    const ends: [string, Extreme | null][] = !isBalance ? [[fr ? "Creux" : "Low", low], [fr ? "Pointe" : "Peak", high]]
      : low && high && high.mw <= 0 ? [[t.strongExport, low], [t.weakExport, high]] : low && high && low.mw >= 0 ? [[t.strongImport, high], [t.weakImport, low]] : [[t.strongExport, low], [t.strongImport, high]];
    const row = `<tr role="row" class="row-${field}"><th role="rowheader" scope="row">${swatch(field)}${name}</th>${ends.map(([kind, extreme]) => button(extreme, kind)).join("")}<td role="cell" class="energy">${
      total === null ? (fr ? "non disponible" : "not available") : `${isBalance && total ? `<small>${way(total)}</small> ` : ""}${number(isBalance ? Math.abs(total) : total, lang, 1)}`}</td>${isBalance ? "" : `<td role="cell" class="load">${load === null ? "" : percent(load, lang, 1)}</td>`}</tr>`;
    if (!isBalance) return row;
    last = grid("peak balance", [`${name}, MW`, ...ends.map(([kind]) => kind)], row);
    return "";
  }).join("");
  // Même nombre de demi-heures publiées partout, sans exclusion : une phrase suffit pour tout le tableau.
  const published = Math.max(...FIELDS.map((field) => s.retained[field] + s.excluded[field]));
  const words = [...notes].map(([key, names]) => {
    const [kind, n] = key.split(" ") as [string, string];
    const who = capital(list(names, lang));
    if (kind === "zero") return fr ? `0 MW toute la journée : ${who.toLowerCase()}.` : `0 MW all day: ${who.toLowerCase()}.`;
    if (kind === "empty") return fr ? `Aucune valeur publiée ce jour-là : ${who.toLowerCase()}.` : `No value published that day: ${who.toLowerCase()}.`;
    if (kind === "off") return fr ? `${who} : total, pointe et creux non disponibles, ${unavailable(Number(n), lang)}.` : `${who}: total, peak and low not available, ${unavailable(Number(n), lang)}.`;
    return fr ? `${who} : total partiel, ${n} demi-heures retenues sur ${day.expected}.` : `${who}: partial total, ${n} of ${day.expected} half-hours retained.`;
  });
  if (published < day.expected) words.unshift(fr ? `Totaux sur ${published} demi-heures publiées.` : `Totals over ${published} published half-hours.`);
  return `${rows && grid("peak", fr ? ["Filière", "Creux, MW", "Pointe, MW"] : ["Source", "Low, MW", "Peak, MW"], rows, fr ? "Charge" : "Load")}${last}${
    words.length ? `<p class="hint">${words.join(" ")}</p>` : ""}`;
}

// ------------------------------------------------------------------ tableau exact
/** Mêmes valeurs et mêmes signes que l'export CSV. */
export function table(m: Model, code: string): string {
  const { day, lang } = m;
  const fr = lang === "fr";
  const region = regionOf(day, code);
  const name = escape(nameOf(m, code));
  if (!region) return `<p>${name}${fr ? "\u00a0:" : ":"} ${TEXT[lang].notZero}</p>`;
  const gaps = new Set(day.gaps.map((gap) => gap.utc));
  // Une région sans aucune ligne ce jour-là n'a pas de nature : rien n'est publié, comme dans le CSV.
  const absent = (utc: string) => region.nature === null || gaps.has(utc);
  const rows = day.instants.map((instant, at) => `<tr><th scope="row">${instant.local}</th>${FIELDS.map((field) => {
    const value = region.mw[field][at] ?? null;
    if (value === null) return `<td class="is-none">${absent(instant.utc) ? TEXT[lang].missing : (fr ? "vide" : "empty")}</td>`;
    return reasons(region, field, instant).length ? `<td class="is-suspect">${number(value, lang)} <small>${TEXT[lang].suspect}</small></td>` : `<td>${number(value, lang)}</td>`;
  }).join("")}<td>${instant.utc.slice(0, 16).replace("T", " ")}</td></tr>`).join("");
  return `<h3 id="tableau-${code}">${name}</h3><div class="scroll" role="region" tabindex="0" aria-labelledby="tableau-${code}"><table><thead><tr><th scope="col">${fr ? "Heure de Paris" : "Paris time"}</th>${
    FIELDS.map((field) => `<th scope="col">${FIELD[lang][field]}</th>`).join("")}<th scope="col">UTC</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// ------------------------------------------------------------------ année
/** Journées de l'année que personne n'a examinées, au-dessus du tableau. Vide si l'API ne le dit pas. */
export function yearReview(y: Year, meta: Meta, lang: Lang): string {
  const fr = lang === "fr";
  if (y.regions.some((one) => one.unreviewed_days === undefined)) return "";
  const names = new Map(meta.regions.map(({ code, name }) => [code, name]));
  // Régions regroupées par nombre de journées : un nouveau mois les touche toutes de la même façon.
  const unseen = new Map<number, string[]>();
  for (const { code, unreviewed_days: days } of y.regions) if (days) unseen.set(days, [...unseen.get(days) ?? [], names.get(code) ?? code]);
  const counts = [...unseen].sort(([a], [b]) => b - a).map(([days, who]) => {
    const whom = who.length === y.regions.length ? (fr ? `les ${who.length} régions` : `all ${who.length} regions`) : list(who, lang);
    return `${number(days, lang)} ${fr ? "pour" : "for"} ${escape(whom)}`;
  });
  return `${fr ? `Journées non examinées en ${y.year} :` : `Days not checked in ${y.year}:`} ${counts.join(", ") || (fr ? "aucune" : "none")}.`;
}

export function year(y: Year, meta: Meta, lang: Lang): string {
  const fr = lang === "fr";
  const names = new Map(meta.regions.map(({ code, name }) => [code, name]));
  const sorted = [...y.regions].sort((a, b) => (b.exporting_pct ?? -1) - (a.exporting_pct ?? -1) || b.exporting - a.exporting);
  const { year_pct, midday_pct, missing_regions } = y.solar_share;
  // Version connue seulement si l'année et la période viennent du même import.
  const version = y.snapshot === meta.snapshot && !Number.isNaN(Date.parse(meta.processed_at)) ? longMoment(meta.processed_at, lang) : "";
  const dated = fr ? `Données jusqu'au ${longDate(y.end, lang, false)}${version && `, dans la version publiée le ${version}`}. Un lien partagé ne fige pas ce tableau.`
    : `Data up to ${longDate(y.end, lang, false)}${version && `, as published on ${version}`}. A shared link does not freeze this table.`;
  return `<table class="year"><caption>${fr ? `En ${y.year}, demi-heures où la région a exporté` : `Half-hours when the region was exporting in ${y.year}`}</caption><tbody>${sorted.map((one) =>
    `<tr><th scope="row">${escape(names.get(one.code) ?? one.code)}</th><td class="track"><svg width="100%" height="14" aria-hidden="true" focusable="false"><rect class="track-all" width="100%" height="14"/>${
      one.exporting_pct === null ? "" : `<rect class="bar-export" width="${at100(one.exporting_pct)}" height="14"/>`}</svg></td><td>${one.exporting_pct === null ? TEXT[lang].missing : `${percent(one.exporting_pct, lang, 1)}`} <small>${
      fr ? `${number(one.exporting, lang)} sur ${number(one.retained, lang)}${one.excluded ? `, ${number(one.excluded, lang)}\u00a0suspecte${one.excluded > 1 ? "s" : ""} exclue${one.excluded > 1 ? "s" : ""}` : ""}`
        : `${number(one.exporting, lang)} of ${number(one.retained, lang)}${one.excluded ? `, ${number(one.excluded, lang)}\u00a0suspect excluded` : ""}`}</small></td></tr>`).join("")}</tbody></table>
${y.complete ? "" : `<p><b>${fr ? `${y.year} s'arrête au ${longDate(y.end, lang, false)} : ne la comparez pas à une année entière.` : `${y.year} stops on ${longDate(y.end, lang, false)}: do not compare it with a full year.`}</b></p>`}<p>${year_pct === null || midday_pct === null
    ? (fr ? `Part du solaire non disponible en ${y.year} : ${list(missing_regions.map((code) => names.get(code) ?? code), lang)} sans mesure retenue.` : `Solar share not available for ${y.year}: no retained reading for ${list(missing_regions.map((code) => names.get(code) ?? code), lang)}.`)
    : fr ? `En ${y.year}, dans ces 12 régions, le solaire représente ${percent(year_pct, lang, 1)} de la consommation sur la période, et ${percent(midday_pct, lang, 1)} entre 13 h et 15 h.`
      : `In ${y.year}, across these 12 regions, solar equals ${percent(year_pct, lang, 1)} of consumption over the period, and ${percent(midday_pct, lang, 1)} between 13:00 and 15:00.`}</p><p class="hint">${dated}</p>`;
}
