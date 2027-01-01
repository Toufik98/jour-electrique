/** Pages complètes, écrites au build. La journée du 30 mars 2025 est donc lisible sans JavaScript et sans API. */
import { type Day, find, type Meta, SOURCES, type Year } from "./src/day.ts";
import { START } from "./src/link.ts";
import type { Contours } from "./src/relief-contract.ts";
import { capital, FIELD, type Lang, longDate, number, TEXT, typo } from "./src/text.ts";
import * as view from "./src/view.ts";
import { type App, share, sitemap as write } from "./share.ts";
import { shapes } from "./shapes.ts";

export const BASE = "/projects/jour-electrique/";
const SITE = "https://tferhat.com";
const PATHS = { home: { fr: "", en: "en/" }, method: { fr: "methode/", en: "en/method/" }, missing: { fr: "", en: "en/" } } as const;
export interface Reference { day: Day; year: Year; meta: Meta; contours: Contours; relief: boolean }
const RTE = {
  by: { publisher: { fr: "RTE", en: "RTE" }, provider: { fr: "Open Data Réseaux Énergies", en: "Open Data Réseaux Énergies" } },
  license: { fr: "Licence Ouverte v2.0", en: "Open Licence v2.0" },
  licenseUrl: "https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf",
};
const APP: App = {
  root: SITE + BASE,
  home: PATHS.home,
  name: { fr: TEXT.fr.title, en: TEXT.en.title },
  summary: { fr: TEXT.fr.question, en: TEXT.en.question },
  category: "EducationalApplication",
  picture: {
    fr: "Le disque du 30 mars 2025 : à 15:00, la Nouvelle-Aquitaine exporte 2 117 MW et l'Île-de-France importe 6 728 MW.",
    en: "The disc for 30 March 2025: at 15:00, Nouvelle-Aquitaine exports 2,117 MW and Île-de-France imports 6,728 MW.",
  },
  data: [{
    name: { fr: "éCO2mix régional, données consolidées et définitives", en: "Regional éCO2mix, consolidated and final data" },
    description: { fr: "Consommation, production par filière et échanges de 12 régions, par demi-heure.", en: "Consumption, generation by source and exchanges for 12 regions, by half-hour." },
    url: "https://odre.opendatasoft.com/explore/dataset/eco2mix-regional-cons-def/",
    ...RTE,
  }, {
    name: { fr: "Parc annuel par filière", en: "Yearly capacity by source" },
    description: { fr: "Puissance installée par région et par filière, chaque année.", en: "Installed capacity by region and source, each year." },
    url: "https://odre.opendatasoft.com/explore/dataset/parc-region-annuel-production-filiere/",
    ...RTE,
  }],
};
export const sitemap = (): string => write(APP, [PATHS.home, PATHS.method]);

/** Journées proposées, dans l'ordre de /api/v1/meta : le parcours de test compare les deux. */
export const FEATURED = [
  { date: "2025-03-30", region: "75", compare: "11", fr: "Le solaire monte, l'import s'arrête à 09:30. Journée de 46 demi-heures.", en: "Solar rises and imports stop at 09:30. A day of 46 half-hours." },
  { date: "2025-06-15", region: "75", compare: "11", fr: "Exportatrice toute la journée.", en: "Exporting all day." },
  { date: "2025-10-26", region: "11", compare: "75", fr: "Une heure manque dans les données : passage à l'heure d'hiver.", en: "One hour is missing from the data: clocks go back." },
  { date: "2025-04-10", region: "76", compare: "11", fr: "Bascule de l'import à l'export dans la matinée.", en: "Switches from importing to exporting in the morning." },
];

const patterns = `<svg class="patterns" width="0" height="0" aria-hidden="true" focusable="false"><defs>
<pattern id="p-import" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="p-import" width="1.3" height="5"/></pattern>
<pattern id="p-bar" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="p-bar" width="1.7" height="4"/></pattern>
<pattern id="p-none" width="7" height="7" patternUnits="userSpaceOnUse"><circle class="p-none" cx="3.5" cy="3.5" r="1.1"/></pattern>
<pattern id="p-suspect" width="7" height="7" patternUnits="userSpaceOnUse"><path class="p-suspect" d="M0 0L7 7M7 0L0 7"/></pattern>
</defs></svg>`;

function shell(lang: Lang, page: keyof typeof PATHS, title: string, description: string, body: string, script = ""): string {
  const other = lang === "fr" ? "en" : "fr";
  const fr = lang === "fr";
  const heading = page === "home" ? `<h1>${TEXT[lang].title}</h1>` : `<p class="home"><a href="${BASE}${PATHS.home[lang]}">${TEXT[lang].title}</a></p>`;
  const text = typo(body, lang);
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#f4f1e4">
${page === "missing" ? `<meta name="robots" content="noindex">` : share(APP, lang, PATHS[page], title, description)}
<link rel="icon" href="${BASE}favicon.svg" type="image/svg+xml">
<link rel="preload" href="${BASE}fonts/spectral-600-6.0.2.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${BASE}fonts/plex-mono-400-2.5.0.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${BASE}style.css">
${script}</head>
<body>
<a class="skip" href="#contenu">${fr ? "Aller au contenu" : "Skip to content"}</a>
<header class="top">${heading}<nav aria-label="${fr ? "Pages" : "Pages"}">${page === "home" ? `<a href="${BASE}${PATHS.method[lang]}">${fr ? "Méthode" : "Method"}</a>` : ""}<a id="langue" href="${BASE}${PATHS[page][other]}" lang="${other}" hreflang="${other}">${other === "en" ? "English" : "Français"}</a></nav></header>
<main id="contenu">
${text}
</main>
<footer class="foot"><p>${fr ? "Source : RTE, éCO2mix régional, Open Data Réseaux Énergies," : "Source: RTE, regional éCO2mix, Open Data Réseaux Énergies,"} <a href="https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf">${fr ? "Licence Ouverte v2.0" : "Open Licence v2.0"}</a>. ${fr ? "12 régions, sans la Corse. Heures de Paris." : "12 regions, without Corsica. Paris time."}</p>
<p>${fr ? "Un projet de" : "A project by"} <a href="https://tferhat.com/me/">Toufik Ferhat</a>.</p>
<p>${page === "home" ? `<a href="${BASE}${PATHS.method[lang]}">${fr ? "Méthode et limites" : "Method and limits"}</a>` : `<a href="${BASE}${PATHS.home[lang]}">${fr ? "Retour à la journée" : "Back to the day"}</a>`}</p></footer>
</body>
</html>
`;
}

export function home(lang: Lang, { day, year, meta, contours, relief }: Reference): string {
  const fr = lang === "fr";
  const t = TEXT[lang];
  const m: view.Model = { lang, day, meta, region: START.region, compare: START.compare, at: find(day, START.time), source: null, own: false };
  const { shapes: drawn, size } = shapes(contours);
  const options = (chosen: string | null) => meta.regions.map(({ code, name }) => `<option value="${code}"${code === chosen ? " selected" : ""}>${view.escape(name)}</option>`).join("");
  const range = { start: longDate(meta.start, lang, false), end: longDate(meta.end, lang, false) };
  const body = `${patterns}
<div class="head">
<section class="answer" aria-labelledby="date">
<h2 id="date" tabindex="-1">${capital(longDate(day.date, lang))}</h2>
<p id="constat" class="verdict">${view.headline(m)}</p>
<p id="second" class="second">${view.second(m)}</p>
</section>
<noscript class="wide"><p class="notice">${fr ? "Sans JavaScript, cette page montre une seule journée, à 15:00. Toutes les valeurs du jour sont dans le tableau exact." : "Without JavaScript, this page shows a single day, at 15:00. Every value for the day is in the exact table."}</p></noscript>
<div id="etat" class="status" role="status"></div>
<form id="choix" class="controls" aria-label="${fr ? "Journée et régions" : "Day and regions"}"><fieldset disabled>
<div class="field date"><label for="jour">${fr ? "Jour" : "Day"}</label><span class="joined"><button type="button" id="veille" aria-label="${fr ? "Jour précédent" : "Previous day"}">&#8592;</button><input id="jour" type="date" value="${day.date}" min="${meta.start}" max="${meta.end}" required aria-describedby="periode"><button type="button" id="lendemain" aria-label="${fr ? "Jour suivant" : "Next day"}">&#8594;</button></span></div>
<div class="field"><label for="region">${fr ? "Région" : "Region"}</label><select id="region">${options(m.region)}</select></div>
<div class="field"><label for="comparer">${fr ? "Comparer" : "Compare"}</label><select id="comparer"><option value="">${t.noCompare}</option>${options(m.compare)}</select></div>
</fieldset><p id="periode" class="hint">${fr ? `Du ${range.start} au ${range.end}.` : `From ${range.start} to ${range.end}.`}</p></form>

</div>
<div class="bench">
<section class="dial" aria-labelledby="titre-disque"><h2 id="titre-disque" class="visually-hidden">${fr ? "Le solde sur 24 heures" : "The balance over 24 hours"}</h2>
<div id="disque" class="disc" role="slider" tabindex="0" aria-label="${fr ? "Heure de la journée" : "Time of day"}" aria-orientation="horizontal" aria-valuemin="1" aria-valuemax="${day.instants.length}" aria-valuenow="${m.at + 1}" aria-valuetext="${view.escape(view.spoken(m))}"><div id="disque-trace">${view.disc(m)}</div><div id="centre" class="hub">${view.hub(m)}</div></div>
<div class="transport"><fieldset disabled><button type="button" id="recule" aria-label="${fr ? "Reculer de 30 min" : "Back 30 min"}">&#8592;<span> 30 min</span></button><button type="button" id="lecture" class="play">${t.play}</button><button type="button" id="avance" aria-label="${fr ? "Avancer de 30 min" : "Forward 30 min"}"><span>30 min </span>&#8594;</button></fieldset></div>
<div id="notes" class="notes">${view.dayNotes(m)}</div>
<div id="legende-disque" class="legend">${view.discKey(m)}</div>
<p class="caution">${t.origin}</p>
</section>
<section class="reading" aria-labelledby="titre-lecture"><h2 id="titre-lecture" class="visually-hidden">${fr ? "Lecture à l'heure choisie" : "Reading at the chosen time"}</h2><div id="lecture-valeurs">${view.reading(m)}</div></section>
<section class="map" aria-labelledby="titre-carte"><h2 id="titre-carte">${fr ? "Les 12 régions à" : "The 12 regions at"} <span id="heure-carte">${START.time}</span></h2>
<div id="carte" class="flat">${view.map(m, drawn, size)}</div>
<div id="relief" class="relief" hidden${relief ? ` data-module="relief.js"` : ""}></div>
${relief ? `<p><button type="button" id="relief-bouton" class="quiet" hidden aria-controls="relief">${t.relief}</button></p>` : ""}<p id="relief-etat" class="hint" role="status"></p>
<div class="legend">${view.mapKey(lang)}</div>
<div id="somme" class="sum">${view.sum(m)}</div>
</section>
</div>

<section class="sources" aria-labelledby="titre-filieres">
<h2 id="titre-filieres">${fr ? "Avec quelles filières ?" : "Which sources?"}</h2>
<fieldset class="chips" id="filieres" disabled><legend>${fr ? "Puissance en MW, par demi-heure" : "Power in MW, by half-hour"}</legend>
${[["", fr ? "Toutes" : "All"], ...[...SOURCES].reverse().map((name) => [name, FIELD[lang][name]])].map(([value, text]) => `<label><input type="radio" name="filiere" value="${value}"${value ? "" : " checked"}><span>${text}</span></label>`).join("")}</fieldset>
<div id="legende-filieres" class="legend">${view.stripKey(m)}</div>
<div id="bandes" class="strips">${view.strips(m)}</div>
<fieldset class="check" disabled><label><input type="checkbox" id="propre"> ${fr ? "Une échelle propre à chaque région" : "A separate scale for each region"}</label></fieldset>
<h2 id="titre-pointes">${fr ? "Pointes et creux" : "Peaks and lows"}</h2>
<p id="note-pointes" class="hint">${view.peaksNote(m)}</p>
<div class="peaks">${[m.region, m.compare!].map((code, i) => `<details id="bloc-${i}" open><summary><h3 id="nom-${i}">${view.escape(view.nameOf(m, code))}</h3> <span id="marque-${i}" class="mark">${view.mark(m, code)}</span></summary><div id="pointes-${i}">${view.peaks(m, code)}</div></details>`).join("")}</div>
</section>

<section class="explore" aria-labelledby="titre-journees">
<div><h2 id="titre-journees">${fr ? "D'autres journées" : "Other days"}</h2>
<ul class="days">${FEATURED.map((one) => `<li><a data-day="?d=${one.date}&amp;r=${one.region}&amp;c=${one.compare}&amp;t=15:00"><b>${longDate(one.date, lang, false)}</b> <span>${view.escape(view.nameOf(m, one.region))}</span></a><p>${one[lang]}</p></li>`).join("")}</ul></div>
<div><h2 id="titre-annee">${fr ? "Sur une année" : "Over a year"}</h2>
<div class="year-pick"><fieldset class="field" disabled><label for="annee">${fr ? "Année" : "Year"}</label><select id="annee">${Array.from({ length: Number(meta.end.slice(0, 4)) - Number(meta.start.slice(0, 4)) + 1 }, (_, i) => Number(meta.end.slice(0, 4)) - i).map((one) => `<option${one === year.year ? " selected" : ""}>${one}</option>`).join("")}</select></fieldset><p id="annee-etat" class="hint" role="status"></p></div>
<p id="annee-examen" class="hint" role="status">${t.yearStored}</p><div id="annees">${view.year(year, meta, lang)}</div></div>
</section>

<section class="exact" aria-labelledby="titre-exact">
<h2 id="titre-exact">${fr ? "Les valeurs exactes" : "The exact values"}</h2>
<div class="actions"><a id="csv" class="button" href="${BASE}api/v1/days/${day.date}/export.csv?regions=75,11" download>${fr ? "Télécharger le CSV" : "Download CSV"}</a><button type="button" id="copier" class="quiet" hidden>${fr ? "Copier le lien" : "Copy link"}</button></div>
<p id="lien-etat" class="hint" role="status"></p><input id="lien" class="copy" readonly hidden aria-label="${fr ? "Lien à copier" : "Link to copy"}">
<details id="details"><summary>${fr ? "Afficher le tableau de la journée" : "Show the table for the day"}</summary>
<p>${fr ? "Puissances en MW, telles que publiées. Échanges : un nombre négatif est un export. Pompage : négatif, car il consomme." : "Power in MW, as published. Exchanges: a negative number is an export. Pumping: negative, because it uses power."}</p>
<div id="tableau-0">${view.table(m, m.region)}</div><div id="tableau-1">${view.table(m, m.compare!)}</div></details>
</section>
<script type="application/json" id="donnees">${JSON.stringify({ day, meta }).replace(/</g, "\\u003c")}</script>`;
  return shell(lang, "home", t.title, APP.summary[lang], body,
    `<script type="module" src="${BASE}app/app.js"></script>\n${["day", "link", "text", "view"].map((name) => `<link rel="modulepreload" href="${BASE}app/${name}.js">\n`).join("")}`);
}

export function method(lang: Lang): string {
  const fr = lang === "fr";
  const title = fr ? "Méthode et limites" : "Method and limits";
  const data = "https://odre.opendatasoft.com/explore/dataset/eco2mix-regional-cons-def/";
  const capacity = "https://odre.opendatasoft.com/explore/dataset/parc-region-annuel-production-filiere/";
  const body = `<article class="text"><h1>${title}</h1>${fr ? `
<h2>Ce que montre le solde</h2>
<p>RTE publie pour chaque région et chaque demi-heure la consommation, la production par filière et les échanges physiques avec l'extérieur de la région. Quand la région produit plus qu'elle ne consomme, le solde est un export ; dans l'autre cas, un import.</p>
<p>C'est un solde comptable. Il ne dit ni quel chemin prend l'électricité, ni quelle centrale alimente une prise. Dans le CSV et le tableau exact, les échanges gardent le signe du producteur : négatif pour un export.</p>
<h2>La carte en relief</h2>
<p>La hauteur d'une région est son solde en MW à la demi-heure affichée. La feuille est le solde nul : une région qui exporte s'élève au-dessus, une région qui importe se creuse au-dessous. L'écart entre deux traits des parois est écrit sous la carte. Le pays est vu du sud-sud-est, d'assez haut ; une flèche indique le nord.</p>
<ul><li>L'échelle suit le plus grand solde de la journée, toutes régions confondues. Elle ne change pas pendant la journée, mais elle change d'un jour à l'autre : deux hauteurs ne se comparent que le même jour.</li>
<li>Seule la hauteur compte. À solde égal, une grande région paraît plus volumineuse, sans exporter davantage.</li>
<li>La perspective trompe l'œil : la valeur exacte est écrite sur chaque région.</li>
<li>Une région sans mesure, ou dont la mesure est suspecte, reste à plat avec un motif. Ce n'est pas un solde nul.</li></ul>
<p>Le relief ne montre ni l'altitude, ni la production, ni les échanges d'une région à l'autre. La carte à plat donne les mêmes valeurs et la remplace si WebGL2 n'est pas disponible.</p>
<h2>MW, MWh et parc installé</h2>
<ul><li>Un MW est une puissance, à un instant. Les courbes et la lecture sont en MW.</li>
<li>Un MWh est une énergie. Le total d'une journée est la somme des demi-heures, chacune comptée pour une demi-heure : MW × 0,5.</li>
<li>Le parc est la puissance installée, publiée au 31 décembre de chaque année. Le taux de charge rapporte la production du jour à ce que ce parc donnerait à pleine puissance. Il n'utilise pas la capacité du jour même : une filière en croissance paraît donc un peu moins chargée en début d'année. Tant que RTE n'a pas publié le parc d'une année, ses journées n'ont pas de taux de charge.</li>
<li>« Thermique » correspond au parc thermique fossile.</li></ul>
<h2>Journées de 46 et 50 demi-heures</h2>
<p>Au printemps, l'heure de 02:00 n'existe pas. Le fichier publie pourtant deux lignes à cette heure, copies probables des suivantes : elles sont retirées. À l'automne, l'heure de 02:00 passe deux fois, mais deux demi-heures ne sont jamais publiées. Elles restent un trou. Le fichier le place au premier passage ; les courbes de consommation suggèrent que la valeur publiée à 02:00 est justement celle du premier passage. La position du trou est donc incertaine, mais les totaux ne changent pas.</p>
<h2>Une absence n'est pas un zéro</h2>
<p>Une valeur non publiée est écrite « non publiée » et laisse un trou dans les tracés. Rien n'est interpolé. Les petites valeurs négatives de production, présentes dans la source, sont gardées dans le tableau et tracées à zéro dans les aires empilées.</p>
<h2>Mesures suspectes</h2>
<p>Certaines valeurs publiées sont peu crédibles : consommation nulle, production très au-dessus du parc, solaire en pleine nuit, consommation attribuée pendant plusieurs heures à une autre région. Une liste figée les désigne, règle par règle, avec quelques périodes relevées à la main. La valeur publiée reste visible avec la mention « suspecte ». Elle est exclue des pointes, des comptes et des totaux.</p>
<ul><li>Une ou deux demi-heures exclues : le total est donné, marqué « partiel », avec le nombre de demi-heures retenues.</li>
<li>Plus de deux : ni total, ni pointe, ni creux pour cette grandeur.</li>
<li>Solaire du Grand Est en 2018 et 2019 : non disponible sur les deux années. La production publiée y dépasse souvent le parc.</li>
<li>La liste n'est pas exhaustive. Des écarts restent dans les données sans avertissement sur la page, et certains sont aussi forts que ceux de la liste. Le 10 octobre 2025, de 07:00 à 21:30, la part du Centre-Val de Loire dans la consommation des 12 régions est inférieure d'environ un quart à sa part habituelle à la même heure. Elle baisse et remonte par degrés : la règle, qui cherche des ruptures nettes, ne la retient pas. La cause n'est pas connue.</li>
<li>En 2022 et 2023, les courbes de consommation sont souvent en dents de scie.</li></ul>
<h2>Valeurs non examinées</h2>
<p>RTE publie de nouvelles journées et révise les anciennes. Tant que ces valeurs n'ont pas été examinées, la page écrit « Valeurs non examinées » à côté de la région concernée : une mesure fausse peut alors fausser le titre, une pointe, un creux ou un total. Les mesures déjà jugées suspectes restent exclues.</p>
<h2>Somme des 12 régions</h2>
<p>C'est la somme des valeurs publiées. La Corse n'y est pas, et ce n'est pas le chiffre du pays : l'écart avec la consommation que RTE publie pour toute la France dépasse par moments 1 % en 2020 et de juin à août 2026. Pour la consommation, la somme garde les valeurs suspectes, car l'erreur déplace le plus souvent de la consommation d'une région à une autre.</p>
<p>Elle est masquée quand le total serait faux ou incomplet. Dans les données examinées, du 1er janvier 2013 au 31 août 2026, c'est le cas de 129 demi-heures sur ${number(239_566, lang)} :</p>
<ul><li>52 où une production probablement fausse gonfle le total ;</li>
<li>48 où une partie de la consommation manque probablement, le 3 juillet 2022, de 00:30 à minuit ;</li>
<li>28 où une consommation n'est pas publiée : 26 aux passages à l'heure d'hiver, et 00:00 le 1er janvier 2013 et le 1er janvier 2026 ;</li>
<li>1 où une consommation publiée est nulle, le 23 août 2026 à 18:00.</li></ul>
<p>Pour les filières, la somme est masquée dès qu'une région manque ou est suspecte.</p>
<h2>Les données</h2>
<p><a href="${data}">éCO2mix régional, données consolidées et définitives</a>, et <a href="${capacity}">parc annuel par filière</a>, publiés par RTE sur Open Data Réseaux Énergies, sous Licence Ouverte v2.0. La période commune aux 12 régions commence le 1er janvier 2013 ; sa fin, qui avance avec chaque publication, est écrite sous le choix du jour. Les données les plus récentes sont consolidées, encore révisables : la page le dit pour chaque journée. Le site vérifie chaque semaine si une nouvelle version existe et signale des mesures non vérifiées depuis 14 jours. Si le parc annuel est indisponible, le dernier reçu est gardé.</p>
<p>Contours des régions : même source, simplifiés. Les causes d'une journée (météo, arrêt d'une centrale) ne figurent pas dans ces données : le site n'en avance aucune.</p>
<h2>Votre vie privée</h2>
<p>Ni compte, ni cookie, ni mesure d'audience, ni requête vers un autre site. Le serveur reçoit la date demandée et, si vous ouvrez un lien partagé, son contenu : jour, régions et heure.</p>` : `
<h2>What the balance shows</h2>
<p>For each region and each half-hour, RTE publishes consumption, output by source and physical exchanges with the outside of the region. When a region produces more than it uses, the balance is an export; otherwise it is an import.</p>
<p>It is an accounting balance. It does not show which path electricity takes, or which plant powers a socket. In the CSV and the exact table, exchanges keep the producer's sign: negative for an export.</p>
<h2>The relief map</h2>
<p>The height of a region is its balance in MW at the half-hour shown. The sheet is zero balance: a region that exports rises above it, a region that imports sinks below it. The step between two lines on the walls is written under the map. The country is seen from the south-south-east, from well above; an arrow shows north.</p>
<ul><li>The scale follows the largest balance of the day across all regions. It stays the same during the day but changes from one day to another: heights can only be compared within a day.</li>
<li>Only height matters. For the same balance, a large region looks bulkier without exporting more.</li>
<li>Perspective can mislead the eye: the exact value is written on each region.</li>
<li>A region with no reading, or a suspect one, stays flat with a pattern. That is not a zero balance.</li></ul>
<p>The relief does not show altitude, output, or exchanges between regions. The flat map gives the same values and replaces it when WebGL2 is not available.</p>
<h2>MW, MWh and installed capacity</h2>
<ul><li>A MW is power, at one moment. The charts and the reading are in MW.</li>
<li>A MWh is energy. The total for a day adds up the half-hours, each counting for half an hour: MW × 0.5.</li>
<li>Capacity is installed power, published as of 31 December each year. The load factor compares the day's output with what that capacity would give at full power. It does not use the capacity on the day itself, so a growing source looks slightly less loaded early in the year. Until RTE publishes the capacity for a year, its days have no load factor.</li>
<li>“Thermal” matches fossil thermal capacity.</li></ul>
<h2>Days of 46 and 50 half-hours</h2>
<p>In spring, 02:00 does not exist. The file still has two rows at that time, probably copies of the next ones: they are removed. In autumn, 02:00 happens twice, but two half-hours are never published. They stay as a gap. The file puts it at the first pass; the consumption curves suggest that the value published at 02:00 is in fact the first pass. The position of the gap is therefore uncertain, but totals do not change.</p>
<h2>Missing is not zero</h2>
<p>A value that was not published is labelled “not published” and leaves a gap in the charts. Nothing is interpolated. Small negative output values found in the source are kept in the table and drawn at zero in the stacked areas.</p>
<h2>Suspect readings</h2>
<p>Some published values are hard to believe: zero consumption, output far above capacity, solar at night, consumption assigned to another region for several hours. A fixed list names them, rule by rule, with a few periods identified by hand. The published value stays visible, marked “suspect”. It is excluded from peaks, counts and totals.</p>
<ul><li>One or two half-hours excluded: the total is given, marked “partial”, with the number of half-hours retained.</li>
<li>More than two: no total, peak or low for that quantity.</li>
<li>Solar in Grand Est in 2018 and 2019: not available for either year. Published output there is often above capacity.</li>
<li>The list is not complete. Some deviations remain in the data with no warning on the page, and some are as large as those on the list. On 10 October 2025, from 07:00 to 21:30, Centre-Val de Loire's share of consumption across the 12 regions is about a quarter below its usual share at the same time of day. It falls and recovers gradually, so the rule, which looks for sharp breaks, does not catch it. The cause is not known.</li>
<li>In 2022 and 2023, consumption curves are often jagged.</li></ul>
<h2>Values not checked</h2>
<p>RTE publishes new days and revises old ones. Until these values have been checked, the page writes “Values not checked” next to the region concerned: a wrong reading may then distort the headline, a peak, a low or a total. Readings already found suspect are still excluded.</p>
<h2>Sum of the 12 regions</h2>
<p>This is the sum of published values. Corsica is not included, and it is not the figure for the country: the gap with the consumption RTE publishes for the whole of France is at times above 1% in 2020 and from June to August 2026. For consumption, the sum keeps suspect values, because the error usually moves consumption from one region to another.</p>
<p>It is hidden when the total would be wrong or incomplete. In the data checked, from 1 January 2013 to 31 August 2026, this applies to 129 of ${number(239_566, lang)} half-hours:</p>
<ul><li>52 where output that is probably wrong inflates the total;</li>
<li>48 where part of the consumption is probably missing, on 3 July 2022, from 00:30 to midnight;</li>
<li>28 where a consumption value was not published: 26 when clocks go back, and 00:00 on 1 January 2013 and on 1 January 2026;</li>
<li>1 where a published consumption value is zero, on 23 August 2026 at 18:00.</li></ul>
<p>For sources, the sum is hidden as soon as one region is missing or suspect.</p>
<h2>Data</h2>
<p><a href="${data}">Regional éCO2mix, consolidated and final data</a>, and <a href="${capacity}">yearly capacity by source</a>, published by RTE on Open Data Réseaux Énergies under the Open Licence v2.0. The period shared by the 12 regions starts on 1 January 2013; its end moves with each release and is written under the day picker. The most recent data is consolidated and may still be revised: the page says so for each day. The site checks every week for a new version and says so when output and consumption have not been checked for 14 days. If the yearly capacity file is unavailable, the last one received is kept.</p>
<p>Region outlines: same source, simplified. The causes behind a day (weather, a plant outage) are not in this data, so the site does not suggest any.</p>
<h2>Your privacy</h2>
<p>No account, no cookie, no analytics, no request to any other site. The server receives the date you ask for and, if you open a shared link, its content: day, regions and time.</p>`}
</article>`;
  return shell(lang, "method", `${title} · ${TEXT[lang].title}`, fr ? "Sources, unités, changements d'heure, mesures suspectes et limites." : "Sources, units, clock changes, suspect readings and limits.", body);
}

export const missing = (): string => shell("fr", "missing", "Page introuvable", "Page introuvable", `<article class="text"><h1>Page introuvable</h1>
<p><a href="${BASE}">Une journée électrique</a></p><p lang="en">Page not found. <a href="${BASE}en/">A day of electricity</a></p></article>`);
