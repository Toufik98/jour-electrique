/** Textes et formats, en français et en anglais. */
import type { Field, Source, State } from "./day.ts";

export type Lang = "fr" | "en";
type Both<T = string> = Record<Lang, T>;
const locale: Both = { fr: "fr-FR", en: "en-GB" };

export const number = (value: number, lang: Lang, digits = 0): string =>
  new Intl.NumberFormat(locale[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value === 0 ? 0 : value).replace("-", "−");
export const power = (mw: number, lang: Lang): string => `${number(mw, lang)}\u00a0MW`;
export const percent = (value: number, lang: Lang, digits = 0): string => `${number(value, lang, digits)}${lang === "fr" ? "\u00a0" : ""}%`;

/** La date est un jour civil : elle ne dépend pas du fuseau du visiteur. */
export function longDate(date: string, lang: Lang, weekday = true): string {
  const text = new Intl.DateTimeFormat(locale[lang], { ...(weekday && { weekday: "long" }), day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(Date.parse(`${date}T00:00:00Z`));
  return lang === "fr" ? text.replace(/(^|\s)1 /, "$11er ") : text;
}
export const longMoment = (utc: string, lang: Lang): string =>
  new Intl.DateTimeFormat(locale[lang], { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" }).format(Date.parse(utc)).replace(/^1 /, lang === "fr" ? "1er " : "1 ");
/** Espaces insécables du français : ni unité ni signe double seul en début de ligne. S'applique aussi à du HTML. */
export const typo = (text: string, lang: Lang): string => lang === "en" ? text
  : text.replace(/(\d) (?=MWh?\b|h\b|%)/g, "$1\u00a0").replace(/ (?=[:;?!»÷×=])/g, "\u00a0").replace(/« /g, "«\u00a0");
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const FIELD: Both<Record<Field, string>> = {
  fr: { consommation: "Consommation", nucleaire: "Nucléaire", thermique: "Thermique", hydraulique: "Hydraulique", eolien: "Éolien", solaire: "Solaire", bioenergies: "Bioénergies", pompage: "Pompage", ech_physiques: "Échanges" },
  en: { consommation: "Consumption", nucleaire: "Nuclear", thermique: "Thermal", hydraulique: "Hydro", eolien: "Wind", solaire: "Solar", bioenergies: "Bioenergy", pompage: "Pumping", ech_physiques: "Exchanges" },
};
/** Avec l'article, pour les phrases. */
export const THE: Both<Record<Source, string>> = {
  fr: { nucleaire: "Le nucléaire représente", thermique: "Le thermique représente", hydraulique: "L'hydraulique représente", eolien: "L'éolien représente", solaire: "Le solaire représente", bioenergies: "Les bioénergies représentent" },
  en: { nucleaire: "Nuclear equals", thermique: "Thermal equals", hydraulique: "Hydro equals", eolien: "Wind equals", solaire: "Solar equals", bioenergies: "Bioenergy equals" },
};

const RULES: Record<string, Both> = {
  consommation_nulle: { fr: "consommation publiée nulle ou négative", en: "published consumption is zero or negative" },
  superieure_au_parc: { fr: "production très au-dessus de la puissance installée", en: "output far above installed capacity" },
  periode_incoherente: { fr: "période incohérente, relevée à la main", en: "inconsistent period, identified by hand" },
  saut_de_consommation: { fr: "consommation à plus de 25 % de celle des heures voisines", en: "consumption more than 25% away from neighbouring hours" },
  solaire_impossible: { fr: "production solaire de nuit, ou pic isolé d'une demi-heure", en: "solar output at night, or an isolated half-hour spike" },
  bloc_incoherent: { fr: "consommation probablement attribuée à une autre région pendant plusieurs heures", en: "consumption probably assigned to another region for several hours" },
  consommation_manquante: { fr: "la consommation d'au moins une région n'est pas publiée", en: "consumption is missing for at least one region" },
  mesure_manquante: { fr: "au moins une région n'a pas publié sa mesure", en: "at least one region has not published its reading" },
  production_fictive: { fr: "une production probablement fausse gonfle la consommation publiée d'une région", en: "output that is probably wrong inflates one region's published consumption" },
  consommation_incomplete: { fr: "une partie de la consommation manque probablement", en: "part of the consumption is probably missing" },
};
/** Une règle inconnue est nommée telle quelle : la liste du producteur de l'analyse peut s'allonger. */
export const rule = (code: string, lang: Lang): string => RULES[code]?.[lang] ?? (lang === "fr" ? `règle « ${code} »` : `rule “${code}”`);

export const list = (items: string[], lang: Lang): string => new Intl.ListFormat(locale[lang], { type: "conjunction" }).format(items);

export const VERB: Both<Record<State, string>> = {
  fr: { export: "exporte", import: "importe", even: "à l'équilibre", suspect: "mesure suspecte", none: "non publié" },
  en: { export: "exporting", import: "importing", even: "balanced", suspect: "suspect reading", none: "not published" },
};

export const TEXT = {
  fr: {
    title: "Une journée électrique",
    question: "Quand votre région produit-elle plus qu'elle ne consomme ?",
    missing: "non publiée", suspect: "suspecte", missingShort: "n. p.",
    notZero: "Donnée non publiée. Ce n'est pas zéro.",
    skipped: "Passage à l'heure d'été : 46 demi-heures, l'heure de 02:00 n'existe pas.",
    repeated: (published: number, expected: number) => `Passage à l'heure d'hiver : ${published} demi-heures publiées sur ${expected}. Position du trou incertaine.`,
    gaps: (published: number, expected: number) => `${published} demi-heures publiées sur ${expected}.`,
    consolidated: "Données consolidées, encore révisables.", definitive: "Données définitives.",
    unreviewed: "Valeurs non examinées",
    never: "valeurs jamais examinées.", since: "valeurs révisées par RTE depuis le dernier examen.",
    doubt: "Une mesure fausse a pu passer, y compris dans le titre, les pointes et les creux.",
    stillExcluded: "Les mesures déjà jugées suspectes restent exclues.",
    origin: "Ce solde ne dit pas d'où vient l'électricité consommée.",
    loading: (date: string) => `Chargement du ${date}…`,
    failed: (asked: string, shown: string) => `La journée du ${asked} n'a pas pu être chargée. Celle du ${shown} reste affichée.`,
    retry: "Réessayer",
    out: (start: string, end: string) => `Pas de données à cette date. Période : ${start} au ${end}.`,
    see: (date: string) => `Voir le ${date}`,
    stale: (date: string) => `Dernière vérification réussie le ${date}. Une révision a pu nous échapper.`,
    sample: "Extrait de test : quelques journées et quelques régions seulement.",
    offline: "Données embarquées dans la page : le serveur de données ne répond pas.",
    broken: "Ce lien est incomplet ou altéré. La journée proposée par défaut est affichée.",
    revised: "Cette journée a changé depuis la copie du lien : valeurs révisées, ou contrôle des mesures suspectes refait.",
    copied: "Lien copié.", copyByHand: "Copie automatique refusée. Le lien est sélectionné.",
    play: "Rejouer la journée", pause: "Pause",
    reliefFailed: "La carte en relief ne peut pas s'afficher ici. La carte à plat donne les mêmes valeurs.",
    reliefLoading: "Chargement de la carte en relief…",
    flat: "Revenir à la carte à plat", relief: "Voir la carte en relief",
    yearFailed: "Cette année n'a pas pu être chargée. La précédente reste affichée.",
    yearStored: "Exemple fourni avec la page, peut-être dépassé.",
    yearExample: (year: string) => `Exemple fourni avec la page, peut-être dépassé : les chiffres de ${year} n'ont pas pu être mis à jour.`,
    noCompare: "Aucune",
    strongExport: "Export le plus fort", weakExport: "Export le plus faible", strongImport: "Import le plus fort", weakImport: "Import le plus faible",
  },
  en: {
    title: "A day of electricity",
    question: "When does your region produce more than it uses?",
    missing: "not published", suspect: "suspect", missingShort: "n/p",
    notZero: "Not published. This is not zero.",
    skipped: "Clocks go forward: 46 half-hours, 02:00 does not exist.",
    repeated: (published: number, expected: number) => `Clocks go back: ${published} of ${expected} half-hours published. Exact position of the gap uncertain.`,
    gaps: (published: number, expected: number) => `${published} of ${expected} half-hours published.`,
    consolidated: "Consolidated data, may still be revised.", definitive: "Final data.",
    unreviewed: "Values not checked",
    never: "values never checked.", since: "values revised by RTE since the last check.",
    doubt: "A wrong reading may have gone unnoticed, including in the headline, peaks and lows.",
    stillExcluded: "Readings already found suspect are still excluded.",
    origin: "This balance does not show where the electricity used came from.",
    loading: (date: string) => `Loading ${date}…`,
    failed: (asked: string, shown: string) => `${asked} could not be loaded. ${shown} is still shown.`,
    retry: "Retry",
    out: (start: string, end: string) => `No data for this date. Range: ${start} to ${end}.`,
    see: (date: string) => `See ${date}`,
    stale: (date: string) => `Last successful check on ${date}. We may have missed a revision.`,
    sample: "Test extract: only a few days and a few regions.",
    offline: "Data stored in the page: the data server is not responding.",
    broken: "This link is incomplete or damaged. The default day is shown.",
    revised: "This day has changed since the link was copied: values revised, or suspect readings checked again.",
    copied: "Link copied.", copyByHand: "Automatic copy was refused. The link is selected.",
    play: "Replay the day", pause: "Pause",
    reliefFailed: "The relief map cannot be displayed here. The flat map gives the same values.",
    reliefLoading: "Loading the relief map…",
    flat: "Back to the flat map", relief: "See the relief map",
    yearFailed: "This year could not be loaded. The previous one is still shown.",
    yearStored: "Example supplied with the page, possibly out of date.",
    yearExample: (year: string) => `Example supplied with the page, possibly out of date: the ${year} figures could not be updated.`,
    noCompare: "None",
    strongExport: "Strongest export", weakExport: "Weakest export", strongImport: "Strongest import", weakImport: "Weakest import",
  },
};
