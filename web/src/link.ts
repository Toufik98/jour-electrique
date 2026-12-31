/** Lien partageable : ?d=2025-03-30&r=75&c=11&t=15:00&v=disque&s=<import>. */
import { SOURCES, type Source } from "./day.ts";

export type ViewName = "disque" | "relief";
export interface Shared {
  date: string;
  region: string;
  compare: string | null;
  /** Heure de Paris. */
  time: string;
  /** Premier passage de l'heure répétée, à l'automne. */
  firstPass: boolean;
  source: Source | null;
  /** Une échelle par région au lieu d'une échelle commune. */
  own: boolean;
  view: ViewName;
  /** Empreinte de la journée quand le lien a été copié. */
  fingerprint: string | null;
}
export const START: Shared = { date: "2025-03-30", region: "75", compare: "11", time: "15:00", firstPass: false, source: null, own: false, view: "disque", fingerprint: null };

export function encode(shared: Shared): string {
  const parts = [`d=${shared.date}`, `r=${shared.region}`];
  if (shared.compare) parts.push(`c=${shared.compare}`);
  parts.push(`t=${shared.time}${shared.firstPass ? ",1" : ""}`);
  if (shared.source) parts.push(`f=${shared.source}`);
  if (shared.own) parts.push("e=propre");
  parts.push(`v=${shared.view}`);
  if (shared.fingerprint) parts.push(`s=${shared.fingerprint}`);
  return `?${parts.join("&")}`;
}

export function isDate(text: string): boolean {
  const time = /^\d{4}-\d\d-\d\d$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** null : pas de lien. "broken" : une valeur est illisible, aucune n'est reprise. */
export function decode(search: string, regions: string[]): Shared | "broken" | null {
  const values = new URLSearchParams(search);
  if (!values.has("d") && !values.has("r")) return null;
  const get = (key: string) => values.get(key);
  const time = /^((?:[01]\d|2[0-3]):[03]0)(,1)?$/.exec(get("t") ?? START.time);
  const source = get("f") === null ? null : SOURCES.find((name) => name === get("f"));
  const view = (["disque", "relief"] as const).find((name) => name === (get("v") ?? "disque"));
  const [date, region, compare, own, fingerprint] = [get("d") ?? START.date, get("r") ?? START.region, get("c"), get("e"), get("s")];
  if (!isDate(date) || !regions.includes(region) || (compare !== null && (!regions.includes(compare) || compare === region))
    || !time || source === undefined || !view || (own !== null && own !== "propre") || (fingerprint !== null && !/^\w{1,40}$/.test(fingerprint))) return "broken";
  return { date, region, compare, time: time[1]!, firstPass: Boolean(time[2]), source, own: own === "propre", view, fingerprint };
}
