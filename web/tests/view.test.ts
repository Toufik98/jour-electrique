/** Calculs et textes, sur des réponses réelles de l'API gardées dans reference/. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { home, method } from "../pages.ts";
import { balance, type Day, find, type Meta, runs, slots, step, type Year } from "../src/day.ts";
import { decode, encode, START } from "../src/link.ts";
import type { Lang } from "../src/text.ts";
import * as view from "../src/view.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../reference/${name}.json`, import.meta.url), "utf8"));
const meta: Meta = read("meta");
const day = (date: string): Day => read(`day-${date}`);
const model = (date: string, region: string, compare: string | null, time = "15:00", lang: Lang = "fr", more: Partial<view.Model> = {}): view.Model => {
  const one = day(date);
  return { lang, day: one, meta, region, compare, at: find(one, time), source: null, own: false, ...more };
};
const spaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const text = (html: string) => spaces(html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<\/b>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const codes = meta.regions.map((region) => region.code);
const written = (relief: boolean) => (["fr", "en"] as const).map((lang) => home(lang, { day: day("2025-03-30"), year: read("year-2025"), meta, contours: read("regions"), relief }));
const pages = written(true);

test("A1, état initial dans le HTML", () => {
  const [fr, en] = pages.map(text) as [string, string];
  assert.match(fr, /Dimanche 30 mars 2025 Nouvelle-Aquitaine : exportatrice 36 demi-heures sur 46\. Importatrice de 04:30 à 09:30\. Île-de-France : importatrice pendant les 46 demi-heures\./);
  assert.match(en, /Sunday,? 30 March 2025 Nouvelle-Aquitaine: exporting for 36 of 46 half-hours\. Importing from 04:30 to 09:30\. Île-de-France: importing for all 46 half-hours\./);
  assert.match(fr, /À 15:00 en MW Nouvelle-Aquitaine Île-de-France Consommation 4 365 7 159 Solaire 2 446 145 .* Nucléaire 3 209 0 .* Solde exporte 2 117 importe 6 728/);
  assert.match(fr, /le solaire représente 56 % de la consommation à cet instant/);
});

test("relief : bouton caché tant que JavaScript n'a pas démarré, absent sans le module", () => {
  for (const page of pages) assert.match(page, /<div id="relief" class="relief" hidden data-module="relief\.js"><\/div>\s*<p><button type="button" id="relief-bouton" class="quiet" hidden/);
  for (const page of written(false)) assert.doesNotMatch(page, /relief-bouton|data-module/);
});

test("A2, journée de 46 : l'heure sautée garde sa case, vide", () => {
  const m = model("2025-03-30", "75", "11");
  const cells = slots(m.day);
  assert.equal(cells.length, 48);
  assert.deepEqual(cells.filter((slot) => slot.kind === "skipped").map((slot) => slot.local), ["02:00", "02:30"]);
  assert.equal(m.day.instants.length, 46);
  const peaks = text(view.peaks(m, "75"));
  assert.match(peaks, /^Filière Creux, MW Pointe, MW Énergie, MWh Charge Consommation 17:30 3 940 13:00 5 169 106 196,0 /);
  assert.match(peaks, /Solaire 00:00 0 13:00 2 701 21 198,5 13,6 %/);
  assert.match(peaks, /Solde 15:00 2 117 08:00 728 exporte 22 797,5/);
  assert.match(text(view.peaksNote(m)), /Taux de charge calculé avec le parc au 31 décembre 2025\./);
  assert.match(text(view.dayNotes(m)), /46 demi-heures, l'heure de 02:00 n'existe pas/);
  // Le curseur saute l'heure absente.
  assert.equal(m.day.instants[find(m.day, "02:00")]!.local, "03:00");
});

test("A3, journée de 50 : deux trous, deux passages", () => {
  const m = model("2025-10-26", "11", "75");
  assert.equal(slots(m.day).length, 50);
  assert.equal(slots(m.day).filter((slot) => slot.kind === "gap").length, 2);
  assert.match(text(view.dayNotes(m)), /48 demi-heures publiées sur 50\. Position du trou incertaine\./);
  assert.match(text(view.headline(m)), /importatrice pendant les 48 demi-heures publiées/);
  assert.match(text(view.peaks(m, "11")), /171 059,0 .*Totaux sur 48 demi-heures publiées\./);
  const [first, second] = [find(m.day, "02:00", true), find(m.day, "02:00")];
  assert.equal(second - first, 2);
  assert.match(text(view.reading({ ...m, at: first })), /À 02:00, premier passage .*Consommation non publiée non publiée/);
  assert.match(text(view.reading({ ...m, at: second })), /À 02:00, second passage .*Consommation 6 255/);
  // Aucun trait ne traverse le trou : la consommation est tracée en deux morceaux.
  assert.equal(view.strip(m, 0).match(/class="demand"/g)?.length, 2);
  assert.equal(view.strip(m, 0).match(/class="hole"/g)?.length, 2);
});

test("A4, journée de 48", () => {
  const m = model("2025-06-15", "75", "11");
  assert.match(text(view.headline(m)), /exportatrice pendant les 48 demi-heures\.$/);
  assert.match(text(view.peaks(m, "75")), /86 459,0 .*19 982,0 12,3 %/);
});

test("A5, absence et parc non publié", () => {
  const m = model("2026-01-01", "11", "75", "00:00");
  assert.match(text(view.reading(m)), /Consommation non publiée/);
  assert.doesNotMatch(text(view.reading(m)), /Consommation 0/);
  assert.match(text(view.peaks(m, "11")), /238 589,0 .*Totaux sur 47 demi-heures publiées\./);
  assert.match(text(view.peaksNote(m)), /Parc 2026 pas encore disponible ici : pas de taux de charge\./);
  assert.match(text(view.peaksNote({ ...m, lang: "en" })), /2026 capacity not available here yet: no load factor\./);
  assert.match(text(view.dayNotes(m)), /encore révisables/);
  assert.match(text(view.sum(m)), /non disponible : la consommation d'au moins une région n'est pas publiée\./);
  assert.match(text(view.table(m, "11")), /00:00 non publiée non publiée/);
});

test("A6, mesure suspecte : montrée, exclue, expliquée", () => {
  const m = model("2026-08-23", "11", "24", "18:00");
  assert.match(text(view.headline(m)), /importatrice pendant les 47 demi-heures retenues/);
  assert.match(text(view.peaks(m, "11")), /Consommation 04:00 4 229 /);
  assert.match(text(view.peaks(m, "11")), /importe 111 157,5 .*Consommation et solde : total partiel, 47 demi-heures retenues sur 48\./);
  assert.match(text(view.dayNotes(m)), /Île-de-France, 18:00 à 18:30 : consommation et échanges\. Consommation publiée nulle ou négative\./);
  assert.match(text(view.reading(m)), /Consommation 0 suspecte 12 354 suspecte .*Solde exporte 6 722 suspecte/);
  assert.match(text(view.sum(m)), /Somme des 12 régions, 18:00 : non disponible : consommation publiée nulle ou négative\./);
  assert.equal(balance(m.day, m.day.regions[0], m.at).state, "suspect");
  // Les 12 354 MW n'écrasent pas l'échelle.
  assert.ok(view.scales(m).every(({ max }) => max < 9000));
});

test("A7, plus de deux mesures exclues : ni total, ni pointe, ni creux", () => {
  const solar = text(view.peaks(model("2018-07-01", "44", null, "13:00", "fr", { source: "solaire" }), "44"));
  assert.match(solar, /Solaire – – non disponible Solaire : total, pointe et creux non disponibles, 48 mesures suspectes\.$/);
  const block = text(view.peaks(model("2024-04-13", "28", null), "28"));
  assert.match(block, /Consommation – – non disponible Solaire .*Consommation : total, pointe et creux non disponibles, 13 mesures suspectes\./);
});

test("A8, l'année est toujours citée", () => {
  const year = text(view.year(read("year-2025") as Year, meta, "fr"));
  assert.match(year, /^En 2025, demi-heures où la région a exporté Normandie 100,0 % 17 518 sur 17 518/);
  assert.match(year, /Occitanie 22,7 % 3 979 sur 17 518/);
  assert.match(year, /En 2025, dans ces 12 régions, le solaire représente 7,3 % de la consommation sur la période, et 21,0 % entre 13 h et 15 h\./);
  const partial = text(view.year({ ...read("year-2025"), year: 2026, end: "2026-08-31", complete: false }, meta, "en"));
  assert.match(partial, /2026 stops on 31 August 2026: do not compare it with a full year\./);
});

const PACA = "93";
test("G2 et G3, valeurs non examinées : région nommée près du titre, des pointes et dans la note", () => {
  const m = model("2025-03-30", "75", PACA);
  assert.doesNotMatch(text(view.headline(m) + view.second(m) + view.dayNotes(m) + view.sum(m)) + view.mark(m, "75") + view.mark(m, PACA), /examinée/);
  const region = m.day.regions.find((one) => one.code === PACA)!;
  region.reviewed = false;
  assert.equal(view.mark(m, "75"), "");
  assert.equal(view.mark(m, PACA), "Valeurs non examinées");
  assert.doesNotMatch(text(view.headline(m)), /examinées/);
  assert.match(text(view.second(m)), /^Provence-Alpes-Côte d'Azur : .* Valeurs non examinées$/);
  const revised = text(view.dayNotes(m));
  assert.match(revised, /Provence-Alpes-Côte d'Azur : valeurs révisées par RTE depuis le dernier examen\. Une mesure fausse a pu passer, y compris dans le titre, les pointes et les creux\./);
  assert.doesNotMatch(revised, /écartée|restent exclues/);
  // Une journée publiée après la période examinée n'a jamais été vue.
  assert.match(text(view.dayNotes({ ...m, meta: { ...meta, review: { end: "2025-02-28" } } })), /Azur : valeurs jamais examinées\. Une mesure fausse/);
  assert.match(text(view.dayNotes({ ...m, lang: "en" })), /Azur: values revised by RTE since the last check\. A wrong reading may have gone unnoticed, including in the headline, peaks and lows\./);
  m.day.regions.find((one) => one.code === "75")!.reviewed = false;
  assert.match(text(view.dayNotes(m)), /Nouvelle-Aquitaine et Provence-Alpes-Côte d'Azur : valeurs révisées/);
  assert.match(text(view.headline(m)), /Valeurs non examinées$/);
});

test("G2, les exclusions déjà décidées s'appliquent encore, et c'est dit", () => {
  for (const [lang, said] of [["fr", /Les mesures déjà jugées suspectes restent exclues\./], ["en", /Readings already found suspect are still excluded\./]] as const) {
    const m = model("2026-08-23", "11", "24", "18:00", lang);
    m.day.regions[0]!.reviewed = false;
    const notes = text(view.dayNotes(m));
    assert.match(notes, said);
    assert.match(notes, lang === "fr" ? /Mesures suspectes, exclues des pointes/ : /Suspect readings, excluded from peaks/);
    assert.doesNotMatch(notes, /aucune n'a été écartée|none has been excluded/);
  }
});

test("G3, somme des régions : celles qui n'ont pas été examinées sont nommées", () => {
  const m = model("2025-06-15", "75", "11");
  Object.assign(m.day.sum_of_regions, { reviewed: false, unreviewed: [PACA] });
  assert.match(text(view.sum(m)), /Valeurs non examinées : Provence-Alpes-Côte d'Azur\.$/);
  m.day.sum_of_regions.unreviewed = codes;
  assert.match(text(view.sum(m)), /Valeurs non examinées : 12 régions\.$/);
});

test("G3, année : nombre de journées non examinées, par région", () => {
  const year = read("year-2025") as Year;
  const review = (lang: Lang) => spaces(view.yearReview(year, meta, lang));
  assert.equal(review("fr"), "Journées non examinées en 2025 : aucune.");
  assert.equal(review("en"), "Days not checked in 2025: none.");
  year.regions.find((one) => one.code === PACA)!.unreviewed_days = 1;
  assert.equal(text(review("fr")), "Journées non examinées en 2025 : 1 pour Provence-Alpes-Côte d'Azur.");
  year.regions.find((one) => one.code === "53")!.unreviewed_days = 30;
  assert.equal(text(review("fr")), "Journées non examinées en 2025 : 30 pour Bretagne, 1 pour Provence-Alpes-Côte d'Azur.");
  for (const one of year.regions) one.unreviewed_days = 30;
  assert.equal(review("fr"), "Journées non examinées en 2025 : 30 pour les 12 régions.");
  assert.equal(review("en"), "Days not checked in 2025: 30 for all 12 regions.");
  // L'API ne le dit pas : la page n'affirme pas « aucune ».
  delete year.regions[0]!.unreviewed_days;
  assert.equal(review("fr"), "");
});

test("année : le HTML servi annonce son tableau comme un exemple, avant toute réponse", () => {
  const [fr, en] = pages.map(text) as [string, string];
  assert.match(fr, /Exemple fourni avec la page, peut-être dépassé\. En 2025, demi-heures/);
  assert.match(en, /Example supplied with the page, possibly out of date\. Half-hours when/);
});

test("année : date et version de ses données, dites non figées par le lien", () => {
  const year = read("year-2025") as Year;
  assert.match(text(view.year(year, meta, "fr")), /Données jusqu'au 31 décembre 2025, dans la version publiée le 31 décembre 2026\. Un lien partagé ne fige pas ce tableau\./);
  assert.match(text(view.year(year, meta, "en")), /Data up to 31 December 2025, as published on 31 December 2026\. A shared link does not freeze this table\./);
  // Année lue après un nouvel import, ou extrait de test : aucune version affirmée.
  for (const other of [{ ...meta, snapshot: "autre" }, { ...meta, processed_at: "sample" }])
    assert.match(text(view.year(year, other, "fr")), /Données jusqu'au 31 décembre 2025\. Un lien/);
});

test("G4, solde : export et import les plus forts, jamais creux ni pointe", () => {
  const balanceOf = (date: string, region: string, lang: Lang = "fr") => text(/<table role="table" class="peak balance">.*?<\/table>/s.exec(view.peaks(model(date, region, null, "15:00", lang), region))![0]);
  assert.match(balanceOf("2025-03-30", "75"), /^Solde, MW Export le plus fort Import le plus fort Énergie, MWh Solde 15:00 2 117 08:00 728 exporte 22 797,5$/);
  assert.match(balanceOf("2025-06-15", "75"), /^Solde, MW Export le plus fort Export le plus faible Énergie, MWh Solde 18:30 1 937 00:30 540 exporte/);
  assert.match(balanceOf("2025-06-15", "11"), /^Solde, MW Import le plus fort Import le plus faible Énergie, MWh Solde 13:00 6 413 05:30 4 435 importe/);
  assert.match(balanceOf("2025-06-15", "75", "en"), /^Balance, MW Strongest export Weakest export Energy, MWh Balance 18:30 1,937 00:30 540 exporting/);
  const html = spaces(view.peaks(model("2025-06-15", "75", null), "75"));
  assert.match(html, /aria-label="Solde, export le plus fort, 18:30, 1 937 MW"/);
  assert.doesNotMatch(html.slice(html.indexOf("peak balance")), /creux|pointe/i);
});

test("M1, méthode : aucune date ni parc qu'un nouvel import rendrait faux", () => {
  // Seule exception : la période examinée, datée, sur laquelle les sommes masquées sont comptées.
  const counted = / du 1er janvier 2013 au 31 août 2026, c'est le cas| from 1 January 2013 to 31 August 2026, this applies/;
  for (const lang of ["fr", "en"] as const) assert.doesNotMatch(text(method(lang)).replace(counted, ""), /31 août 2026|31 August 2026|(?:parc|données de) 2026|(?:Capacity|Data) for 2026/i);
});

test("méthode : les 129 sommes masquées ont quatre raisons", () => {
  // Comptes de analyse/resultats.json, sommes_masquees.par_raison, jusqu'au 31 août 2026 : 52 + 48 + 28 + 1.
  assert.match(text(method("fr")), /129 demi-heures sur 239 566 : 52 où une production probablement fausse .* ; 48 où une partie de la consommation manque probablement, le 3 juillet 2022, .* ; 28 où une consommation n'est pas publiée : .* ; 1 où une consommation publiée est nulle/);
  assert.match(text(method("en")), /129 of 239,566 half-hours: 52 where output that is probably wrong .*; 48 where part of the consumption is probably missing, on 3 July 2022, .*; 28 where a consumption value was not published: .*; 1 where a published consumption value is zero/);
});

test("M4, année : les demi-heures exclues sont comptées", () => {
  const year = (lang: Lang) => text(view.year(read("year-2025") as Year, meta, lang));
  assert.match(year("fr"), /Centre-Val de Loire 100,0 % 17 466 sur 17 466, 52 suspectes exclues/);
  assert.match(year("fr"), /Normandie 100,0 % 17 518 sur 17 518 Centre/);
  assert.match(year("en"), /17,466 of 17,466, 52 suspect excluded/);
});

test("M5, trop peu de mesures : pas de verdict sur la journée", () => {
  const m = model("2025-06-15", "75", null);
  const region = m.day.regions.find((one) => one.code === "75")!;
  const only = (n: number) => {
    region.flags = m.day.instants.slice(n).map((instant) => ({ ...instant, fields: ["ech_physiques"], reason: "periode_incoherente" }));
    region.summary.retained.ech_physiques = region.summary.exporting = n;
    region.summary.excluded.ech_physiques = 48 - n;
  };
  only(1);
  assert.match(text(view.headline(m)), /^Nouvelle-Aquitaine : trop peu de mesures pour conclure, 1 demi-heure retenue sur 48\.$/);
  assert.match(text(view.headline({ ...m, lang: "en" })), /^Nouvelle-Aquitaine: too few readings to conclude, 1 of 48 half-hours retained\.$/);
  only(23);
  assert.match(text(view.headline(m)), /trop peu de mesures pour conclure, 23 demi-heures retenues sur 48\.$/);
  only(24);
  assert.match(text(view.headline(m)), /exportatrice pendant les 24 demi-heures retenues\.$/);
});

test("M9, méthode : la liste des mesures suspectes n'est pas exhaustive, exemple daté", () => {
  assert.match(text(method("fr")), /certains sont aussi forts que ceux de la liste\. Le 10 octobre 2025, de 07:00 à 21:30, la part du Centre-Val de Loire .* inférieure d'environ un quart/);
  assert.match(text(method("en")), /some are as large as those on the list\. On 10 October 2025, from 07:00 to 21:30/);
  assert.match(text(method("fr")), /signale des mesures non vérifiées depuis 14 jours\. Si le parc annuel est indisponible, le dernier reçu est gardé\./);
  assert.match(text(method("en")), /have not been checked for 14 days\. If the yearly capacity file is unavailable, the last one received is kept\./);
  assert.match(text(method("fr")), /Valeurs non examinées/);
  assert.match(text(method("en")), /Values not checked/);
});

test("règle inconnue : son code est affiché", () => {
  const m = model("2026-08-23", "11", null, "18:00");
  m.day.regions[0]!.flags[0]!.reason = "regle_nouvelle";
  assert.match(text(view.dayNotes(m)), /Règle « regle_nouvelle »\./);
});

test("bascule dans la journée, en français et en anglais", () => {
  assert.match(text(view.headline(model("2025-04-10", "76", "11"))), /^Occitanie : exportatrice 31 demi-heures sur 48\. Importatrice /);
  assert.match(text(view.headline(model("2025-04-10", "76", "11", "15:00", "en"))), /^Occitanie: exporting for 31 of 48 half-hours\. Importing /);
});

test("les suites couvrent toutes les cases, sans recouvrement", () => {
  for (const date of ["2025-03-30", "2025-10-26", "2026-08-23", "2026-01-01"]) {
    const one = day(date);
    for (const region of one.regions) {
      const found = runs(one, region);
      assert.equal(found.reduce((sum, run) => sum + run.length, 0), slots(one).length);
      assert.equal(found.at(-1)!.to, "24:00");
    }
  }
});

test("disque : même échelle, anneaux dans le papier, aucune valeur folle", () => {
  for (const [date, region, compare] of [["2025-03-30", "75", "11"], ["2025-03-30", "53", "24"], ["2025-10-26", "11", "75"], ["2026-08-23", "11", null], ["2024-04-13", "28", "75"]] as const) {
    const m = model(date, region, compare);
    const { rings, perMw } = view.rings(m);
    assert.ok(perMw > 0);
    rings.forEach((ring, i) => {
      assert.ok(ring.outer - ring.inner >= 25.9 && ring.inner >= 81.9 && ring.outer <= 180.1, JSON.stringify(ring));
      assert.ok(ring.zero >= ring.inner - 0.1 && ring.zero <= ring.outer + 0.1);
      if (i) assert.ok(rings[0]!.inner - ring.outer > 7.9);
    });
    assert.doesNotMatch(view.disc(m) + view.strips(m), /NaN|undefined|Infinity/);
  }
});

test("carte : douze régions, une absence n'est pas zéro", () => {
  const all = view.mapRegions(model("2025-03-30", "75", "11"));
  assert.equal(all.length, 12);
  assert.equal(spaces(all.find((one) => one.code === "75")!.spoken), "Nouvelle-Aquitaine, exporte 2 117 MW");
  // Cette réponse ne contient que deux régions : les dix autres sont « non publié ».
  const partial = view.mapRegions(model("2025-06-15", "75", "11"));
  assert.equal(partial.filter((one) => one.state === "none" && one.label === "n. p.").length, 10);
});

test("le tableau garde les valeurs et les signes du CSV", () => {
  const m = model("2025-03-30", "75", "11");
  const table = text(view.table(m, "75"));
  assert.match(table, /15:00 4 365 3 209 118 415 159 2 446 140 0 −2 117 2025-03-30 13:00/);
  assert.equal(view.table(m, "75").match(/<tr>/g)!.length, 47);
});

test("tableau d'une région sans aucune ligne ce jour-là : « non publiée », comme dans le CSV", () => {
  for (const [lang, word, other] of [["fr", "non publiée", "vide"], ["en", "not published", "empty"]] as const) {
    const m = model("2025-06-15", "75", "11", "15:00", lang);
    const region = m.day.regions.find((one) => one.code === "75")!;
    region.nature = null;
    for (const field of Object.keys(region.mw) as (keyof typeof region.mw)[]) region.mw[field] = region.mw[field].map(() => null);
    const table = text(view.table(m, "75"));
    assert.equal(table.split(word).length - 1, 48 * 9);
    assert.ok(!table.includes(other));
  }
});

test("tableau : une demi-heure sans aucune valeur pour une seule région est « non publiée », une case seule est « vide »", () => {
  for (const [lang, word, other] of [["fr", "non publiée", "vide"], ["en", "not published", "empty"]] as const) {
    const m = model("2025-06-15", "75", "11", "15:00", lang);
    const { mw } = m.day.regions.find((one) => one.code === "75")!;
    for (const values of Object.values(mw)) values[24] = null;
    mw.solaire[25] = null;
    const table = text(view.table(m, "75"));
    assert.equal(table.split(word).length - 1, 9);
    assert.equal(table.split(other).length - 1, 1);
    assert.ok(!text(view.table(m, "11")).includes(word));
  }
});

test("graduations rondes", () => {
  assert.deepEqual([step(9000, 4), step(10, 4), step(0, 4), step(4000, 4)], [5000, 5, 0.5, 1000]);
});

test("A10, lien", () => {
  const shared = { ...START, source: "solaire" as const, own: true, fingerprint: "8c1f0e5a92b7d3460f1e", time: "02:00", firstPass: true };
  assert.equal(encode(shared), "?d=2025-03-30&r=75&c=11&t=02:00,1&f=solaire&e=propre&v=disque&s=8c1f0e5a92b7d3460f1e");
  assert.deepEqual(decode(encode(shared), codes), shared);
  assert.deepEqual(decode(encode({ ...START, compare: null }), codes), { ...START, compare: null });
  assert.equal(decode("?utm_source=x", codes), null);
  for (const bad of ["?d=2025-02-30&r=75", "?d=2025-03-30&r=94", "?d=2025-03-30&r=75&c=75", "?d=2025-03-30&r=75&t=15:10", "?d=2025-03-30&r=75&t=24:00", "?d=2025-03-30&r=75&f=charbon", "?d=2025-03-30&r=75&v=x", "?d=2025-03-30&r=75&s=<b>"])
    assert.equal(decode(bad, codes), "broken", bad);
});

test("A13, vocabulaire", () => {
  const all = [...pages, method("fr"), method("en"),
    ...["2025-10-26", "2026-08-23", "2024-04-13", "2026-01-01"].flatMap((date) => { const m = model(date, day(date).regions[0]!.code, null); return [view.dayNotes(m), view.peaks(m, m.region), view.reading(m), view.sum(m)]; })].map(text).join(" ");
  assert.doesNotMatch(all, /couvre|flux vers|provient de|consommation nationale|national consumption|undefined|\bnull\b|\bNaN\b/i);
  assert.match(all, /sans la Corse/);
});

test("la page ne demande rien à un autre site", () => {
  for (const page of [...pages, method("fr"), method("en")]) {
    const loaded = [...page.matchAll(/<(?:link rel="(?!canonical|alternate)[^>]*href|script[^>]* src|img[^>]* src)="([^"]+)"/g)].map((match) => match[1]!);
    assert.ok(loaded.length && loaded.every((url) => url.startsWith("/projects/jour-electrique/")), loaded.join());
    assert.doesNotMatch(page.replace(/<script[\s\S]*?<\/script>/g, ""), / style="| on[a-z]+="/);
  }
});

/** Rapport de contraste WCAG entre deux couleurs hexadécimales. */
const contrast = (a: string, b: string) => {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};
test("contrastes de la feuille de style", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  const color = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(css)![1]!;
  for (const text of ["ink", "soft", "export", "import"]) for (const back of ["paper", "sheet"]) assert.ok(contrast(color(text), color(back)) >= 4.5, `${text} sur ${back}`);
  // Noms écrits dans les aires, valeurs écrites sur la carte.
  for (const back of ["nucleaire", "thermique", "hydraulique", "bioenergies", "eolien", "solaire", "pompage", "e1", "e2", "e3", "e4", "i1", "i2", "i3", "i4"])
    assert.ok(contrast(color("ink"), color(back)) >= 4.5, `encre sur ${back}`);
  // Bords de commandes et barres du disque.
  for (const [a, b] of [["control", "paper"], ["control", "sheet"], ["export", "export-tint"], ["import", "import-tint"]] as const) assert.ok(contrast(color(a), color(b)) >= 3, `${a} sur ${b}`);
});
