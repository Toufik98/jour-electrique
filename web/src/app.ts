/** Réactions de la page. La journée d'ouverture est déjà dans le HTML ; tout le reste vient de l'API. */
import { balance, balanceExtent, type Day, find, isFirstPass, type Meta, regionOf, type Source, type Year } from "./day.ts";
import { decode, encode, isDate, type Shared, START } from "./link.ts";
import type { Contours, Relief, ReliefModule, ReliefState } from "./relief-contract.ts";
import { capital, type Lang, longDate, longMoment, TEXT, typo } from "./text.ts";
import * as view from "./view.ts";

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const lang = document.documentElement.lang as Lang;
const t = TEXT[lang];
const API = new URL("../api/v1/", import.meta.url);
const stored = JSON.parse($("donnees").textContent!) as { day: Day; meta: Meta };
const codes = stored.meta.regions.map((region) => region.code);
const STEP_MS = 250;

const m: view.Model = { lang, day: stored.day, meta: stored.meta, region: START.region, compare: START.compare, at: find(stored.day, START.time), source: null, own: false };
let relief: Relief | null = null;
let wantsRelief = false;

// ------------------------------------------------------------------ affichage
const written = new Map<string, string>();
/** Récrit un bloc seulement s'il change. Le focus et les tableaux ouverts restent en place. */
function swap(id: string, source: string): void {
  const html = typo(source, lang);
  if (written.get(id) === html) return;
  written.set(id, html);
  const node = $(id);
  const active = node.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
  const index = active ? [...node.querySelectorAll("button")].indexOf(active as HTMLButtonElement) : -1;
  node.innerHTML = html;
  if (index >= 0) node.querySelectorAll("button")[index]?.focus();
}

/** Tout ce qui dépend de la journée, des régions ou de la filière. */
function render(): void {
  $("date").textContent = capital(longDate(m.day.date, lang));
  swap("constat", view.headline(m));
  swap("second", view.second(m));
  swap("notes", view.dayNotes(m));
  swap("disque-trace", view.disc(m));
  swap("legende-disque", view.discKey(m));
  swap("legende-filieres", view.stripKey(m));
  swap("bandes", view.strips(m));
  $("nom-0").textContent = view.nameOf(m, m.region);
  $("nom-1").textContent = m.compare ? view.nameOf(m, m.compare) : "";
  $("marque-0").textContent = view.mark(m, m.region);
  $("marque-1").textContent = m.compare ? view.mark(m, m.compare) : "";
  $("bloc-1").hidden = !m.compare;
  swap("note-pointes", view.peaksNote(m));
  swap("pointes-0", view.peaks(m, m.region));
  swap("pointes-1", m.compare ? view.peaks(m, m.compare) : "");
  swap("tableau-0", view.table(m, m.region));
  swap("tableau-1", m.compare ? view.table(m, m.compare) : "");
  $("disque").setAttribute("aria-valuemax", String(m.day.instants.length));
  if (!typing) $<HTMLInputElement>("jour").value = m.day.date;
  $<HTMLSelectElement>("region").value = m.region;
  const compare = $<HTMLSelectElement>("comparer");
  for (const option of compare.options) option.disabled = option.value === m.region;
  compare.value = m.compare ?? "";
  $<HTMLButtonElement>("veille").disabled = m.day.date <= m.meta.start;
  $<HTMLButtonElement>("lendemain").disabled = m.day.date >= m.meta.end;
  $<HTMLInputElement>("propre").checked = m.own;
  $("propre").closest("fieldset")!.hidden = !m.compare;
  for (const input of $("filieres").querySelectorAll("input")) input.checked = input.value === (m.source ?? "");
  $<HTMLAnchorElement>("csv").href = new URL(`days/${m.day.date}/export.csv?regions=${[m.region, m.compare].filter(Boolean).join()}`, API).href;
  tick();
}

/** Région que le cadre du focus entoure. */
let framed = START.region;
/** Tout ce qui suit l'heure. Appelé quatre fois par seconde pendant la lecture : aucun tracé n'est récrit. */
function tick(): void {
  $("aiguille").setAttribute("transform", `rotate(${Math.round(view.turn(m.day, m.at) * 10) / 10} 210 210)`);
  swap("centre", view.hub(m));
  const disc = $("disque");
  disc.setAttribute("aria-valuenow", String(m.at + 1));
  disc.setAttribute("aria-valuetext", view.spoken(m));
  for (const cursor of document.querySelectorAll("[data-cursor]")) cursor.setAttribute("x", `${view.cursorX(m.day, m.at)}%`);
  swap("lecture-valeurs", view.reading(m));
  swap("somme", view.sum(m));
  $("heure-carte").textContent = view.clock(m);
  for (const region of view.mapRegions(m)) {
    const node = document.querySelector(`#carte [data-code="${region.code}"]`)!;
    const [land, over] = node.querySelectorAll("path");
    land!.setAttribute("class", `land t-${region.tone}`);
    over!.setAttribute("fill", region.pattern ? `url(#p-${region.pattern})` : "none");
    node.setAttribute("aria-label", region.spoken);
    node.setAttribute("aria-checked", String(region.role === "main"));
    node.setAttribute("tabindex", region.role === "main" ? "0" : "-1");
    document.querySelector(`#carte [data-value="${region.code}"]`)!.textContent = region.label;
    if (region.role === "main" && framed !== region.code) {
      framed = region.code;
      const place = view.frame(land!.getAttribute("d")!, flat.querySelector("svg")!.getAttribute("viewBox")!.split(" ").map(Number));
      for (const frame of flat.querySelectorAll(".frame")) for (const [key, value] of Object.entries(place)) frame.setAttribute(key, value);
    }
    if (region.role) $(region.role === "main" ? "contour" : "contour-second").setAttribute("d", land!.getAttribute("d")!);
  }
  if (!m.compare) $("contour-second").setAttribute("d", "");
  $<HTMLButtonElement>("recule").disabled = m.at === 0;
  $<HTMLButtonElement>("avance").disabled = m.at === m.day.instants.length - 1;
  relief?.update(reliefState());
}

type Notice = { text: string; action?: { label: string; run: () => void } };
let notices: Record<"load" | "link" | "source" | "offline", Notice | null> = { load: null, link: null, source: null, offline: null };
function notify(slot: keyof typeof notices, notice: Notice | null): void {
  notices = { ...notices, [slot]: notice };
  const box = $("etat");
  box.replaceChildren(...Object.values(notices).filter((one) => one !== null).map(({ text, action }) => {
    const line = document.createElement("p");
    line.className = "notice";
    line.append(typo(text, lang));
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("click", action.run);
      line.append(" ", button);
    }
    return line;
  }));
}

// ------------------------------------------------------------------ adresse
const shared = (fingerprint: string | null = null): Shared => ({
  date: m.day.date, region: m.region, compare: m.compare, time: m.day.instants[m.at]!.local, firstPass: isFirstPass(m.day, m.at),
  source: m.source, own: m.own, view: relief ? "relief" : "disque", fingerprint,
});
/** Changer de jour ou de région ajoute une étape à l'historique ; changer d'heure, non. */
function remember(step: boolean): void {
  const url = encode(shared());
  // Rien n'a encore été choisi : l'adresse reste courte.
  if (!location.search && url === encode(START)) return;
  if (url !== location.search) history[step ? "pushState" : "replaceState"](null, "", url);
  $<HTMLAnchorElement>("langue").search = url;
}

// ------------------------------------------------------------------ données
class Failure extends Error {
  readonly status: number;
  readonly detail: { nearest?: string; start?: string; end?: string } | undefined;
  constructor(status: number, detail?: Failure["detail"]) {
    super(`HTTP ${status}`);
    this.status = status;
    this.detail = detail;
  }
}
async function get<T>(path: string): Promise<T> {
  const response = await fetch(new URL(path, API), { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Failure(response.status, (await response.json().catch(() => null))?.detail);
  return await response.json() as T;
}
const cache = new Map<string, Day>();
async function fetchDay(date: string): Promise<Day> {
  const known = cache.get(date);
  if (known) return known;
  let day: Day;
  try {
    day = await get<Day>(`days/${date}`);
  } catch (error) {
    if (date !== stored.day.date) throw error;
    notify("offline", { text: t.offline, action: { label: t.retry, run: () => void start() } });
    return stored.day;
  }
  cache.set(date, day);
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
  return day;
}

/** Date en cours de saisie : chaque case remplie demande une journée, dont l'échec ou le retard ne doit pas réécrire le champ. */
let typing = false;
let request = 0;
/** Demande en cours. Les choix faits pendant l'attente la modifient, pour ne pas être perdus à l'arrivée. */
let pending: Wish | null = null;
/** Vrai quand la période vient de l'API et non de la page, qui peut être plus ancienne. */
let live = false;
/** Journée du lien ouvert, avec son empreinte à la copie : l'avis ne vaut que pour elle. */
let linked: Shared | null = null;
interface Wish { date: string; region: string; compare: string | null; time: string; firstPass: boolean }
const here = (): Wish => ({ date: m.day.date, region: m.region, compare: m.compare, time: m.day.instants[m.at]!.local, firstPass: isFirstPass(m.day, m.at) });

/** Montre une journée. Tant qu'elle n'est pas là, la précédente reste affichée, et c'est dit. */
async function show(wish: Wish, step: boolean): Promise<boolean> {
  const mine = ++request;
  pending = wish = { ...wish };
  stop();
  const written = longDate(wish.date, lang, false);
  const slow = window.setTimeout(() => {
    if (mine !== request) return;
    notify("load", { text: t.loading(written) });
    $("contenu").setAttribute("aria-busy", "true");
  }, 150);
  try {
    if (live && (wish.date < m.meta.start || wish.date > m.meta.end))
      throw new Failure(404, { nearest: wish.date < m.meta.start ? m.meta.start : m.meta.end, start: m.meta.start, end: m.meta.end });
    const day = await fetchDay(wish.date);
    if (mine !== request) return false;
    Object.assign(m, { day, region: wish.region, compare: wish.compare, at: find(day, wish.time, wish.firstPass) });
    notify("load", null);
    render();
    remember(step);
    // La copie contenue dans la page peut être plus ancienne que le lien : seule une réponse de l'API compte.
    // Une empreinte d'une autre longueur vient d'une version qui la calculait autrement : elle ne dit rien.
    if (linked) notify("link", linked.date === day.date && cache.has(day.date) && linked.fingerprint!.length === day.fingerprint.length
      && linked.fingerprint !== day.fingerprint ? { text: t.revised } : null);
    return true;
  } catch (error) {
    if (mine !== request) return false;
    const { nearest, start, end } = (error instanceof Failure && error.status === 404 && error.detail) || {};
    if (nearest && start && end) notify("load", {
      text: t.out(longDate(start, lang, false), longDate(end, lang, false)),
      action: { label: t.see(longDate(nearest, lang, false)), run: () => void show({ ...wish, date: nearest }, true).then((done) => { if (done) $("date").focus(); }) },
    });
    else notify("load", {
      text: t.failed(written, longDate(m.day.date, lang, false)),
      action: { label: t.retry, run: () => void show(wish, step).then((done) => { if (done) $("date").focus(); }) },
    });
    render();
    return false;
  } finally {
    clearTimeout(slow);
    if (mine === request) {
      pending = null;
      $("contenu").removeAttribute("aria-busy");
    }
  }
}

async function readMeta(): Promise<void> {
  try {
    m.meta = await get<Meta>("meta");
    live = true;
    const input = $<HTMLInputElement>("jour");
    [input.min, input.max] = [m.meta.start, m.meta.end];
    const years = $<HTMLSelectElement>("annee");
    for (let year = Number(years.options[0]!.value) + 1; year <= Number(m.meta.end.slice(0, 4)); year++) years.prepend(new Option(String(year)));
    const range = [m.meta.start, m.meta.end].map((date) => longDate(date, lang, false));
    $("periode").textContent = lang === "fr" ? `Du ${range[0]} au ${range[1]}.` : `From ${range[0]} to ${range[1]}.`;
    const warnings = [m.meta.sample ? t.sample : "", m.meta.stale ? t.stale(longMoment(m.meta.checked_at, lang)) : ""].filter(Boolean);
    notify("source", warnings.length ? { text: warnings.join(" ") } : null);
  } catch {
    notify("offline", { text: t.offline, action: { label: t.retry, run: () => void start() } });
  }
}

/** Ouvre le lien de l'adresse, ou la journée proposée. */
async function start(): Promise<void> {
  const read = decode(location.search, codes);
  const link = read === "broken" ? null : read;
  notify("link", read === "broken" ? { text: t.broken } : null);
  notify("offline", null);
  if (read === "broken") linked = null;
  else if (link?.fingerprint) linked = link;
  const wish = link ?? START;
  Object.assign(m, { source: wish.source, own: wish.own });
  const period = readMeta();
  // Après la période : la version des données n'est écrite que si l'année vient du même import.
  void period.then(showYear);
  await Promise.all([period, show(wish, false)]);
  if (wish.view === "relief") void openRelief();
}

// ------------------------------------------------------------------ heure
const still = matchMedia("(prefers-reduced-motion: reduce)");
let timer = 0;
function move(at: number): void {
  const next = Math.max(0, Math.min(m.day.instants.length - 1, at));
  if (next === m.at) return;
  m.at = next;
  tick();
}
/** Déplacement demandé par le visiteur : arrête la lecture et met l'adresse à jour. */
function go(at: number): void {
  stop();
  move(at);
  if (pending) Object.assign(pending, { time: here().time, firstPass: here().firstPass });
  remember(false);
}
function stop(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = 0;
  $("lecture").textContent = t.play;
  remember(false);
}
function play(): void {
  if (m.at === m.day.instants.length - 1) move(0);
  $("lecture").textContent = t.pause;
  timer = window.setInterval(() => {
    move(m.at + 1);
    if (m.at === m.day.instants.length - 1) stop();
  }, STEP_MS);
}
$("lecture").addEventListener("click", () => { if (timer) stop(); else play(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
const motion = () => {
  $("lecture").hidden = still.matches;
  if (still.matches) stop();
  const button = document.getElementById("relief-bouton");
  if (button) button.hidden = false;
};
still.addEventListener("change", motion);
$("recule").addEventListener("click", () => go(m.at - 1));
$("avance").addEventListener("click", () => go(m.at + 1));

const disc = $("disque");
disc.addEventListener("keydown", (event) => {
  const last = m.day.instants.length - 1;
  const moves: Record<string, number> = { ArrowRight: m.at + 1, ArrowUp: m.at + 1, ArrowLeft: m.at - 1, ArrowDown: m.at - 1, PageUp: m.at + 6, PageDown: m.at - 6, Home: 0, End: last };
  const next = moves[event.key];
  if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  go(next);
});
/** Case sous le pointeur. Dans le trou du centre, l'angle serait trop imprécis. */
function aim(event: PointerEvent, dragging: boolean): void {
  const box = disc.getBoundingClientRect();
  const [x, y] = [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2];
  if (!dragging && Math.hypot(x, y) < box.width * 0.17) return;
  const part = (Math.atan2(-x, y) / (2 * Math.PI) + 1) % 1;
  go(view.nearest(m.day, part));
}
// Un appui place l'heure. Le glissement part de la poignée au doigt, de partout à la souris : le disque ne bloque pas le défilement.
let dragging: number | null = null;
disc.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  if (event.pointerType === "mouse" || (event.target as Element).closest("#poignee")) {
    dragging = event.pointerId;
    disc.setPointerCapture(event.pointerId);
    if (event.pointerType === "mouse") aim(event, false);
  }
});
// touch-action ne suffit pas sur une forme SVG : sans cet arrêt, le navigateur reprend le geste pour défiler.
disc.addEventListener("touchstart", (event) => { if (event.cancelable && (event.target as Element).closest("#poignee")) event.preventDefault(); }, { passive: false });
disc.addEventListener("pointermove", (event) => { if (event.pointerId === dragging) aim(event, true); });
for (const end of ["pointerup", "pointercancel"] as const) disc.addEventListener(end, () => { dragging = null; });
disc.addEventListener("click", (event) => { if ((event as PointerEvent).pointerType !== "mouse" && !(event.target as Element).closest("#poignee")) aim(event as PointerEvent, false); });
$("bandes").addEventListener("click", (event) => {
  const plot = (event.target as Element).closest("[data-strip]");
  if (!plot) return;
  const box = plot.getBoundingClientRect();
  go(view.nearest(m.day, (event.clientX - box.left) / box.width));
});
for (const id of ["pointes-0", "pointes-1"]) $(id).addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-utc]");
  if (button) go(m.day.instants.findIndex((instant) => instant.utc === button.dataset.utc));
});

// ------------------------------------------------------------------ choix
/** Choisir la région déjà comparée échange les deux. */
function choose(region: string, compare: string | null): void {
  const other = compare === region ? (m.region === region ? null : m.region) : compare;
  Object.assign(m, { region, compare: other });
  if (pending) Object.assign(pending, { region, compare: other });
  render();
  remember(true);
}
$<HTMLSelectElement>("region").addEventListener("change", (event) => choose((event.target as HTMLSelectElement).value, m.compare));
$<HTMLSelectElement>("comparer").addEventListener("change", (event) => choose(m.region, (event.target as HTMLSelectElement).value || null));
$("choix").addEventListener("submit", (event) => event.preventDefault());

const day = $<HTMLInputElement>("jour");
const ask = (date: string) => { notify("link", null); return show({ ...here(), date }, true); };
// Au clavier, l'année s'écrit chiffre par chiffre : 0002, 0020… Attendre qu'elle soit plausible.
day.addEventListener("input", () => { typing = true; });
day.addEventListener("change", () => { if (isDate(day.value) && day.value >= "1900" && day.value !== (pending ?? here()).date) void ask(day.value); });
day.addEventListener("blur", () => { typing = false; day.value = (pending ?? here()).date; });
/** Part du jour demandé, pas du jour affiché : pendant un chargement, chaque clic compte. */
const shift = (days: number) => {
  const date = new Date(Date.parse(`${(pending ?? here()).date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (date >= m.meta.start && date <= m.meta.end) void ask(date);
};
$("veille").addEventListener("click", () => shift(-1));
$("lendemain").addEventListener("click", () => shift(1));

$("filieres").addEventListener("change", (event) => {
  m.source = ((event.target as HTMLInputElement).value || null) as Source | null;
  render();
  remember(false);
});
$("propre").addEventListener("change", (event) => {
  m.own = (event.target as HTMLInputElement).checked;
  render();
  remember(false);
});

const flat = $("carte");
flat.addEventListener("click", (event) => {
  const region = (event.target as Element).closest<SVGElement>("[data-code]");
  if (region) choose(region.dataset.code!, m.compare);
});
flat.addEventListener("keydown", (event) => {
  const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!move) return;
  event.preventDefault();
  const items = [...flat.querySelectorAll<SVGElement>("[data-code]")];
  const next = items[(items.findIndex((one) => one.dataset.code === m.region) + move + items.length) % items.length]!;
  choose(next.dataset.code!, m.compare);
  next.focus();
});

// Sans JavaScript, ces liens rechargeraient la même journée : ils ne le deviennent qu'ici.
for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-day]")) link.href = link.dataset.day!;
document.addEventListener("click", (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-day]");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const wish = decode(link.search, codes);
  if (!wish || wish === "broken") return;
  event.preventDefault();
  notify("link", null);
  void show(wish, true).then(() => {
    $("date").focus({ preventScroll: true });
    $("date").scrollIntoView({ block: "start" });
  });
});
window.addEventListener("popstate", () => {
  typing = false;
  const read = decode(location.search, codes);
  const wish = read === "broken" || !read ? START : read;
  Object.assign(m, { source: wish.source, own: wish.own });
  void show(wish, false);
});

const years = $<HTMLSelectElement>("annee");
let yearRequest = 0;
/** Année du tableau. Au départ, c'est l'exemple écrit dans la page, que le navigateur ait gardé un autre choix ou non. */
let yearShown = [...years.options].find((one) => one.defaultSelected)!.value;
let example = true;
/** Demande l'année choisie. En cas d'échec, le tableau précédent reste, et la page dit si ce n'est que l'exemple. */
async function showYear(): Promise<void> {
  const mine = ++yearRequest;
  const asked = years.value;
  const state = $("annee-etat");
  const slow = window.setTimeout(() => { state.textContent = typo([t.loading(asked).replace("du ", ""), example ? t.yearStored : ""].filter(Boolean).join(" "), lang); }, 150);
  try {
    const found = await get<Year>(`years/${asked}`);
    if (mine !== yearRequest) return;
    swap("annees", view.year(found, m.meta, lang));
    swap("annee-examen", view.yearReview(found, m.meta, lang));
    [yearShown, example] = [asked, false];
    clearTimeout(slow);
    state.textContent = "";
  } catch {
    if (mine !== yearRequest) return;
    clearTimeout(slow);
    years.value = yearShown;
    state.textContent = typo([asked === yearShown ? "" : t.yearFailed, example ? t.yearExample(yearShown) : ""].filter(Boolean).join(" "), lang);
  } finally {
    clearTimeout(slow);
  }
}
years.addEventListener("change", () => void showYear());

$("copier").addEventListener("click", async () => {
  const link = new URL(encode(shared(m.day.fingerprint)), location.href).href;
  const box = $<HTMLInputElement>("lien");
  try {
    await navigator.clipboard.writeText(link);
    box.hidden = true;
    $("lien-etat").textContent = t.copied;
  } catch {
    box.value = link;
    box.hidden = false;
    box.select();
    $("lien-etat").textContent = t.copyByHand;
  }
});
// Une page imprimée ne s'ouvre pas : déplier les blocs pour elle, puis les replier.
let opened: HTMLDetailsElement[] = [];
window.addEventListener("beforeprint", () => {
  opened = [...document.querySelectorAll("details")].filter((one) => !one.open);
  for (const one of opened) one.open = true;
});
window.addEventListener("afterprint", () => { for (const one of opened) one.open = false; });

// ------------------------------------------------------------------ relief, à la demande
function reliefState(): ReliefState {
  const known = new Map(view.mapRegions(m).map((region) => [region.code, region]));
  return {
    regions: m.meta.regions.map(({ code, name }) => {
      const { state, mw } = balance(m.day, regionOf(m.day, code), m.at);
      return { code, name, state, mw: state === "suspect" ? null : mw, label: known.get(code)!.label };
    }),
    scale: Math.max(1, ...m.day.regions.flatMap((region) => { const { min, max } = balanceExtent(m.day, region); return [-min, max]; })),
    selected: m.region, compared: m.compare, moment: `${longDate(m.day.date, lang)}, ${m.day.instants[m.at]!.local}`,
  };
}
function closeRelief(message = ""): void {
  wantsRelief = false;
  relief?.destroy();
  relief = null;
  const box = $("relief");
  box.replaceChildren();
  box.hidden = true;
  flat.hidden = false;
  $("relief-etat").textContent = message;
  const button = document.getElementById("relief-bouton");
  if (button) button.textContent = t.relief;
}
async function openRelief(): Promise<void> {
  const box = $("relief");
  const file = box.dataset.module;
  if (!file || relief || wantsRelief) return;
  wantsRelief = true;
  $("relief-etat").textContent = t.reliefLoading;
  try {
    const [module, contours] = await Promise.all([import(new URL(file, import.meta.url).href) as Promise<ReliefModule>, get<Contours>("regions")]);
    if (!wantsRelief) return;
    box.hidden = false;
    const made = await module.create({ element: box, contours, state: reliefState(), onSelect: (code) => choose(code, m.compare), onLost: () => { closeRelief(t.reliefFailed); remember(false); } });
    if (!made) return closeRelief(t.reliefFailed);
    // Fermé entre-temps.
    if (!wantsRelief) return made.destroy();
    relief = made;
    relief.update(reliefState());
    flat.hidden = true;
    $("relief-etat").textContent = "";
    $("relief-bouton").textContent = t.flat;
    remember(false);
  } catch {
    closeRelief(t.reliefFailed);
  }
}
document.getElementById("relief-bouton")?.addEventListener("click", () => {
  if (!relief && !wantsRelief) return void openRelief();
  closeRelief();
  remember(false);
});

// ------------------------------------------------------------------ départ
for (const fieldset of document.querySelectorAll("fieldset")) fieldset.disabled = false;
$("copier").hidden = false;
// Sur téléphone, les pointes restent repliées : la page est déjà longue.
if (matchMedia("(max-width: 43.99rem)").matches) for (const id of ["bloc-0", "bloc-1"]) $<HTMLDetailsElement>(id).open = false;
motion();
void start();
