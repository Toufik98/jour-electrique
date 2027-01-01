/** Parcours d'acceptation. L'extrait de référence du serveur n'a que cinq régions par jour : le 30 mars 2025 est donc
 * servi en entier depuis reference/, et la première série vérifie que ces copies valent encore ce que répond l'API.
 * Le navigateur est à l'heure de New York : aucune date affichée ne doit en dépendre. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { FEATURED } from "../pages.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../reference/${name}.json`, import.meta.url), "utf8"));
const FULL = read("day-2025-03-30");
const errors: string[] = [];
let outside: string[] = [];

test.beforeEach(async ({ page, baseURL }) => {
  errors.length = 0;
  outside = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (/Content Security Policy/.test(message.text())) errors.push(message.text()); });
  page.on("request", (request) => { if (!request.url().startsWith(new URL(baseURL!).origin) && !request.url().startsWith("blob:")) outside.push(request.url()); });
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: FULL }));
  // Période de l'import complet : l'extrait s'annonce comme tel et finit plus tôt.
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
  await page.route("**/api/v1/years/2025", (route) => route.fulfill({ json: read("year-2025") }));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

const verdict = (page: Page) => page.locator("#constat");
const disc = (page: Page) => page.locator("#disque");
const reading = (page: Page) => page.locator("#lecture-valeurs");
async function open(page: Page, path = ""): Promise<void> {
  const met = page.waitForResponse((response) => response.url().endsWith("/api/v1/meta"));
  await page.goto(path || "./");
  await met;
  await expect(page.locator("#contenu")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#lecture-valeurs")).toBeVisible();
}
const width = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("les réponses de référence sont celles de l'API", async ({ request }) => {
  for (const [date, codes] of [["2025-03-30", "75,11"], ["2025-06-15", "75,11"], ["2025-10-26", "11,75"], ["2025-04-10", "76,11"], ["2026-08-23", "11,24"], ["2026-01-01", "11,75"]] as const) {
    const live = await (await request.get(`api/v1/days/${date}?regions=${codes}`)).json();
    const kept = read(`day-${date}`);
    expect({ date, regions: live.regions, instants: live.instants, gaps: live.gaps })
      .toEqual({ date, regions: codes.split(",").map((code) => kept.regions.find((one: { code: string }) => one.code === code)), instants: kept.instants, gaps: kept.gaps });
  }
  const meta = await (await request.get("api/v1/meta")).json();
  expect(meta.featured).toEqual(FEATURED.map(({ date, region, compare }) => ({ date, region, compare })));
  expect(meta.regions.map((one: { code: string }) => one.code)).toEqual(read("meta").regions.map((one: { code: string }) => one.code));
  expect(await (await request.get("api/v1/regions")).json()).toEqual(read("regions"));
});

test("A1, état initial", async ({ page }) => {
  await open(page);
  await expect(verdict(page)).toHaveText(/Nouvelle-Aquitaine\s: exportatrice 36 demi-heures sur\s46\. Importatrice de 04:30 à 09:30\./);
  await expect(page.locator("#second")).toHaveText(/Île-de-France\s: importatrice pendant les 46 demi-heures\./);
  await expect(disc(page)).toHaveAttribute("aria-valuetext", /^15:00, Nouvelle-Aquitaine exporte 2\s117\sMW, Île-de-France importe 6\s728\sMW$/);
  await expect(page).toHaveURL(/jour-electrique\/$/);
});

for (const [lang, sentence] of [["", /exportatrice 36 demi-heures sur\s46/], ["en/", /exporting for 36 of 46 half-hours/]] as const) {
  test(`A1, sans JavaScript ${lang}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    await page.goto(baseURL + lang);
    await expect(verdict(page)).toBeInViewport({ ratio: 1 });
    await expect(verdict(page)).toHaveText(sentence);
    await expect(page.locator("#disque svg")).toBeVisible();
    await expect(page.locator("#carte .region")).toHaveCount(12);
    await expect(page.locator("#region")).toBeDisabled();
    // M6 : sans JavaScript, une autre journée ne peut pas s'ouvrir. Son nom reste un texte.
    await expect(page.locator(".days a[data-day]")).toHaveCount(4);
    await expect(page.locator(".days a[href]")).toHaveCount(0);
    await page.locator("#details summary").click();
    await expect(page.locator("#tableau-0 tbody tr")).toHaveCount(46);
    expect(await width(page)).toBeLessThanOrEqual(0);
    await context.close();
  });
}

test("le HTML servi est déjà celui que JavaScript écrirait", async ({ page, request }) => {
  await open(page);
  await page.locator("#avance").click();
  await page.locator("#recule").click();
  const served = await (await request.get("")).text();
  for (const id of ["centre", "lecture-valeurs", "somme", "legende-disque", "notes", "bandes"]) {
    const same = await page.evaluate(([html, one]) => {
      const before = new DOMParser().parseFromString(html!, "text/html").getElementById(one!)!;
      return before.innerHTML === document.getElementById(one!)!.innerHTML;
    }, [served, id]);
    expect(same, id).toBe(true);
  }
});

test("API arrêtée : la journée embarquée reste utilisable, puis reprise", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator("#etat")).toContainText("le serveur de données ne répond pas");
  await expect(verdict(page)).toContainText("36 demi-heures");
  await page.locator("#region").selectOption("93");
  await expect(verdict(page)).toContainText("Provence-Alpes-Côte d'Azur");
  await page.locator("#lendemain").click();
  await expect(page.locator("#etat")).toContainText("La journée du 31 mars 2025 n'a pas pu être chargée. Celle du 30 mars 2025 reste affichée.");
  await expect(page.locator("#jour")).toHaveValue("2025-03-30");
  await expect(page.locator("#date")).toHaveText("Dimanche 30 mars 2025");
  await page.unroute("**/api/**");
  await page.route("**/api/v1/days/2025-03-31", (route) => route.fulfill({ json: { ...read("day-2025-06-15"), date: "2025-03-31" } }));
  await page.locator("#etat .notice", { hasText: "31 mars" }).getByRole("button", { name: "Réessayer" }).click();
  await expect(page.locator("#date")).toHaveText("Lundi 31 mars 2025");
  await expect(page.locator("#date")).toBeFocused();
});

test("latence : le jour demandé est annoncé, l'ancien reste, la dernière demande gagne", async ({ page }) => {
  await open(page);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/api/v1/days/2025-06-15", async (route) => { await held; await route.fulfill({ json: read("day-2025-06-15") }).catch(() => {}); });
  await page.route("**/api/v1/days/2025-10-26", (route) => route.fulfill({ json: read("day-2025-10-26") }));
  await page.locator("#jour").fill("2025-06-15");
  await expect(page.locator("#etat")).toContainText("Chargement du 15 juin 2025…");
  await expect(page.locator("#date")).toHaveText("Dimanche 30 mars 2025");
  await page.locator("#jour").fill("2025-10-26");
  await expect(page.locator("#date")).toHaveText("Dimanche 26 octobre 2025");
  release();
  await page.waitForTimeout(200);
  await expect(page.locator("#date")).toHaveText("Dimanche 26 octobre 2025");
  await expect(page.locator("#etat")).toBeEmpty();
});

test("un choix fait pendant un chargement n'est pas perdu", async ({ page }) => {
  // Au démarrage : période lente, l'utilisateur choisit déjà sa région.
  let freeMeta = () => {};
  const slowMeta = new Promise<void>((done) => { freeMeta = done; });
  await page.route("**/api/v1/meta", async (route) => { await slowMeta; await route.fallback(); });
  await page.goto("./");
  await page.locator("#region").selectOption("53");
  await disc(page).press("Home");
  freeMeta();
  await page.waitForTimeout(400);
  await expect(page.locator("#region")).toHaveValue("53");
  await expect(page.locator("#centre .clock")).toHaveText("00:00");
  // En changeant de jour : la région et l'heure choisies entre-temps restent.
  let freeDay = () => {};
  const slowDay = new Promise<void>((done) => { freeDay = done; });
  await page.route("**/api/v1/days/2025-03-31", async (route) => { await slowDay; await route.fulfill({ json: { ...FULL, date: "2025-03-31" } }); });
  await page.locator("#lendemain").click();
  await page.locator("#region").selectOption("76");
  await disc(page).press("End");
  freeDay();
  await expect(page.locator("#date")).toHaveText("Lundi 31 mars 2025");
  await expect(page.locator("#region")).toHaveValue("76");
  await expect(page.locator("#centre .clock")).toHaveText("23:30");
});

test("seule la journée d'ouverture échoue : la copie de la page est utilisée et c'est dit", async ({ page }) => {
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ status: 503, json: { detail: "x" } }));
  await open(page);
  await expect(page.locator("#etat")).toContainText("Données embarquées dans la page");
  await expect(page.locator("#etat")).not.toContainText("n'a pas pu être chargée");
});

test("A3, passage à l'heure d'hiver", async ({ page }) => {
  await open(page, "?d=2025-10-26&r=11&c=75&t=01:30");
  await expect(page.locator("#notes")).toContainText("48 demi-heures publiées sur 50. Position du trou incertaine.");
  await disc(page).press("ArrowRight");
  await expect(disc(page)).toHaveAttribute("aria-valuetext", "02:00, premier passage, Île-de-France non publié, Nouvelle-Aquitaine non publié");
  await expect(page).toHaveURL(/t=02:00,1/);
  await page.reload();
  await expect(disc(page)).toHaveAttribute("aria-valuetext", /premier passage/);
  await disc(page).press("ArrowRight");
  await disc(page).press("ArrowRight");
  await expect(disc(page)).toHaveAttribute("aria-valuetext", /^02:00, second passage, Île-de-France importe/);
});

test("A6, mesure suspecte", async ({ page }) => {
  await open(page, "?d=2026-08-23&r=11&c=24&t=18:00");
  await expect(verdict(page)).toContainText(/47 demi-heures retenues/);
  await expect(page.locator("#notes")).toContainText("Consommation publiée nulle ou négative");
  await expect(page.locator("#centre")).toContainText("Mesure suspecte");
  await expect(page.locator("#somme")).toContainText("non disponible");
});

test("A9, hors période", async ({ page }) => {
  await page.route("**/api/v1/days/2026-09-15", (route) => route.fulfill({ status: 404, json: { detail: { message: "Pas de données à cette date", nearest: "2026-08-31", start: "2013-01-01", end: "2026-08-31" } } }));
  await open(page, "?d=2026-09-15&r=44&c=75&t=12:00");
  const range = page.locator("#etat");
  await expect(range).toContainText(/Pas de données à cette date\. Période\s: 1er janvier 2013 au 31 août 2026\./);
  await page.route("**/api/v1/days/2026-08-31", (route) => route.fulfill({ json: { ...read("day-2026-08-23"), date: "2026-08-31" } }));
  await range.getByRole("button", { name: "Voir le 31 août 2026" }).click();
  await expect(page.locator("#date")).toHaveText("Lundi 31 août 2026");
  await expect(page.locator("#region")).toHaveValue("44");
  await expect(page.locator("#lendemain")).toBeDisabled();
});

// L'ordre des cases du champ suit la langue du navigateur lui-même, lue dans LANGUAGE et LC_ALL, et non celle de la page ou du contexte.
for (const [language, june, december] of [["fr_FR", "15062025", "15122025"], ["en_US", "06152025", "12152025"]] as const) {
  test(`saisie d'une date au clavier, navigateur ${language}`, async ({ playwright, baseURL }) => {
    const browser = await playwright.chromium.launch({ env: { ...process.env as Record<string, string>, LANGUAGE: language, LC_ALL: `${language}.UTF-8` } });
    try {
      const page = await browser.newPage({ baseURL: baseURL!, locale: language.replace("_", "-") });
      const asked: string[] = [];
      let answer: "failure" | "late" = "failure";
      const wanted = ["2025-03-30", "2025-06-15", "2025-12-15", "2026-08-23", "2024-06-15"];
      await page.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
      await page.route("**/api/v1/days/*", async (route) => {
        const date = route.request().url().slice(-10);
        asked.push(date);
        if (answer === "failure" && !wanted.includes(date)) return route.fulfill({ status: 503, json: {} });
        if (answer === "late" && date !== "2024-06-15") await new Promise((done) => setTimeout(done, 300));
        return route.fulfill({ json: { ...FULL, date } });
      });
      await open(page);
      const field = page.locator("#jour");
      await field.focus();
      await field.pressSequentially(june, { delay: 60 });
      await expect(page.locator("#date"), "une date intermédiaire en panne ne réécrit pas le champ").toHaveText("Dimanche 15 juin 2025");

      await open(page, "?d=2026-08-23&r=75&c=11&t=15:00");
      await field.focus();
      await field.pressSequentially(december, { delay: 60 });
      await expect(page.locator("#date"), "décembre 2026 est hors période, décembre 2025 non").toHaveText("Lundi 15 décembre 2025");

      answer = "late";
      await open(page);
      await field.focus();
      await page.keyboard.type(june.slice(0, 4) + "2", { delay: 20 });
      await page.waitForTimeout(500);
      await page.keyboard.type("024", { delay: 20 });
      await expect(page.locator("#date"), "une réponse tardive ne réécrit pas l'année en cours de frappe").toHaveText("Samedi 15 juin 2024");
      // Jour et mois se saisissent avant l'année : des dates proches peuvent être demandées, jamais l'an 2 ou 20.
      expect(asked.every((date) => date >= "1900")).toBe(true);

      // Une saisie abandonnée rend au champ la date affichée.
      await page.keyboard.press("Backspace");
      await expect(field).toHaveValue("");
      await field.blur();
      await expect(field).toHaveValue("2024-06-15");
    } finally {
      await browser.close();
    }
  });
}

test("clavier : le disque est un curseur", async ({ page }) => {
  await open(page);
  await disc(page).focus();
  for (const [key, time] of [["ArrowRight", "15:30"], ["ArrowUp", "16:00"], ["ArrowLeft", "15:30"], ["PageDown", "12:30"], ["PageUp", "15:30"], ["Home", "00:00"], ["ArrowLeft", "00:00"], ["End", "23:30"]] as const) {
    await page.keyboard.press(key);
    await expect(page.locator("#centre .clock")).toHaveText(time);
  }
  await expect(page.locator("#avance")).toBeDisabled();
  await expect(page.locator("#heure-carte")).toHaveText("23:30");
  await expect(reading(page)).toContainText("À 23:30");
  await expect(page).toHaveURL(/t=23:30/);
});

test("souris et doigt sur le disque, la courbe et les pointes", async ({ page }) => {
  await open(page);
  await disc(page).scrollIntoViewIfNeeded();
  const box = (await disc(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5 + 2, box.y + box.height * 0.12);
  await expect(page.locator("#centre .clock")).toHaveText("12:00");
  await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.5 + 3);
  await page.mouse.down();
  await expect(page.locator("#centre .clock")).toHaveText("18:00");
  await page.mouse.move(box.x + box.width * 0.5 + 60, box.y + box.height * 0.9);
  await expect(page.locator("#centre .clock")).toHaveText(/^2[12]:/);
  await page.mouse.up();
  const strip = page.locator("#bandes [data-strip]").first();
  await strip.click({ position: { x: (await strip.boundingBox())!.width * 0.505, y: 60 } });
  await expect(page.locator("#centre .clock")).toHaveText("12:00");
  await page.locator("#bloc-0 summary").click();
  await page.locator("#pointes-0 .jump", { hasText: /2\s701/ }).click();
  await expect(page.locator("#centre .clock")).toHaveText("13:00");
  await expect(page.locator("#pointes-0 .jump", { hasText: /2\s701/ })).toBeFocused();
});

test("doigt : le disque laisse défiler la page, la poignée suit le doigt", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: FULL }));
  await page.goto(baseURL!);
  await expect(page.locator("#lecture")).toBeEnabled();
  await disc(page).evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = (await disc(page).boundingBox())!;
  const touch = await context.newCDPSession(page);
  const drag = async (from: [number, number], to: [number, number]) => {
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1] }] });
    for (let i = 1; i <= 8; i++) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from[0] + (to[0] - from[0]) * i / 8, y: from[1] + (to[1] - from[1]) * i / 8 }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await page.touchscreen.tap(box.x + box.width * 0.12, box.y + box.height * 0.5 - 3);
  await expect(page.locator("#centre .clock")).toHaveText("06:00");
  const grip = (await page.locator("#poignee").boundingBox())!;
  const before = await page.evaluate(() => scrollY);
  await drag([grip.x + grip.width / 2, grip.y + grip.height / 2], [box.x + box.width / 2 + 2, box.y + box.height * 0.2]);
  await expect(page.locator("#centre .clock")).toHaveText("12:00");
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await drag([box.x + box.width * 0.85, box.y + box.height * 0.8], [box.x + box.width * 0.85, box.y + box.height * 0.8 - 150]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 50);
  await expect(page.locator("#centre .clock")).toHaveText("12:00");
  await context.close();
});

test("lecture : arrêtée au départ, un pas par quart de seconde, s'arrête à la fin", async ({ page }) => {
  await open(page);
  await page.clock.install();
  const button = page.locator("#lecture");
  await expect(button).toHaveText("Rejouer la journée");
  await page.clock.runFor(2000);
  await expect(page.locator("#centre .clock")).toHaveText("15:00");
  await button.click();
  await expect(button).toHaveText("Pause");
  await page.clock.runFor(1000);
  await expect(page.locator("#centre .clock")).toHaveText("17:00");
  await button.click();
  await page.clock.runFor(1000);
  await expect(page.locator("#centre .clock")).toHaveText("17:00");
  await button.click();
  await page.clock.runFor(5000);
  await expect(page.locator("#centre .clock")).toHaveText("23:30");
  await expect(button).toHaveText("Rejouer la journée");
  await button.click();
  await expect(page.locator("#centre .clock")).toHaveText("00:00");
  await page.locator("#avance").click();
  await expect(button).toHaveText("Rejouer la journée");
});

test("mouvement réduit : pas à pas seulement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(page.locator("#lecture")).toBeHidden();
  await page.locator("#avance").click();
  await expect(page.locator("#centre .clock")).toHaveText("15:30");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator("#lecture")).toBeVisible();
});

test("régions : listes, carte, échange et comparaison retirée", async ({ page }) => {
  await open(page);
  await page.locator('#carte [data-code="84"]').click();
  await expect(verdict(page)).toContainText("Auvergne-Rhône-Alpes");
  await expect(page.locator("#region")).toHaveValue("84");
  await page.locator('#carte [data-code="11"]').click();
  await expect(page.locator("#region")).toHaveValue("11");
  await expect(page.locator("#comparer")).toHaveValue("84");
  await page.locator('#carte [data-code="11"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#region")).toHaveValue("24");
  await expect(page.locator('#carte [data-code="24"]')).toBeFocused();
  await expect(page.locator('#carte [aria-checked="true"]')).toHaveCount(1);
  await page.locator("#comparer").selectOption("");
  await expect(page.locator("#second")).toBeEmpty();
  await expect(page.locator("#bandes figure")).toHaveCount(1);
  await expect(page.locator("#bloc-1")).toBeHidden();
  await expect(page).toHaveURL(/r=24&t=/);
});

test("vue par filière et échelles", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "Solaire" }).check();
  await expect(page.locator("#bandes figcaption").first()).toHaveText("Nouvelle-Aquitaine, solaire");
  await expect(page.locator("#pointes-0 tbody tr")).toHaveCount(1);
  await expect(page.locator("#bandes")).toContainText("Les deux graphiques ont la même échelle.");
  await page.getByLabel("Une échelle propre à chaque région").check();
  await expect(page.locator("#bandes")).toContainText("n'ont pas la même échelle");
  await expect(page).toHaveURL(/f=solaire&e=propre/);
});

test("journées proposées et retour arrière", async ({ page }) => {
  await open(page);
  await page.locator("a[data-day]", { hasText: "26 octobre 2025" }).click();
  await expect(page.locator("#date")).toHaveText("Dimanche 26 octobre 2025");
  await expect(page.locator("#date")).toBeFocused();
  await expect(verdict(page)).toContainText("Île-de-France");
  await page.locator("a[data-day]", { hasText: "10 avril 2025" }).click();
  await expect(verdict(page)).toContainText(/Occitanie\s: exportatrice 31 demi-heures sur\s48/);
  await page.goBack();
  await expect(page.locator("#date")).toHaveText("Dimanche 26 octobre 2025");
  await page.goBack();
  await expect(page.locator("#date")).toHaveText("Dimanche 30 mars 2025");
  await expect(page.locator("#region")).toHaveValue("75");
});

test("A10, lien copié, langue, lien altéré", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "?d=2025-06-15&r=75&c=11&t=13:30&f=solaire&v=disque");
  await page.locator("#copier").click();
  await expect(page.locator("#lien-etat")).toHaveText("Lien copié.");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\?d=2025-06-15&r=75&c=11&t=13:30&f=solaire&v=disque&s=[0-9a-f]{20}$/);
  const other = await browser.newContext();
  const fresh = await other.newPage();
  await fresh.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
  await open(fresh, link);
  await expect(fresh.locator("#date")).toHaveText("Dimanche 15 juin 2025");
  await expect(fresh.locator("#centre .clock")).toHaveText("13:30");
  await expect(fresh.getByRole("radio", { name: "Solaire" })).toBeChecked();
  await expect(fresh.locator("#etat")).toBeEmpty();
  await fresh.locator("#langue").click();
  await expect(fresh.locator("#date")).toHaveText(/Sunday,? 15 June 2025/);
  await expect(fresh.locator("#centre .clock")).toHaveText("13:30");
  await open(fresh, "?d=2025-03-30&r=99");
  await expect(fresh.locator("#etat")).toContainText("Ce lien est incomplet ou altéré");
  await expect(verdict(fresh)).toContainText("Nouvelle-Aquitaine");
  await other.close();
});

const REVISED = "Cette journée a changé depuis la copie du lien";
test("lien, journée inchangée après un import plus récent : aucun avis", async ({ page }) => {
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: { ...read("meta"), snapshot: "0123456789abcdef", end: "2026-09-30" } }));
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: FULL }));
  await open(page, `?d=2025-03-30&r=75&c=11&t=15:00&s=${FULL.fingerprint}`);
  await expect(page.locator("#periode")).toContainText("30 septembre 2026");
  await expect(page.locator("#etat")).toBeEmpty();
});

test("lien, journée révisée : avis sur elle seule", async ({ page }) => {
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
  await page.route("**/api/v1/days/*", (route) => route.fulfill({ json: { ...FULL, date: route.request().url().slice(-10), fingerprint: "fedcba98765432100123" } }));
  await open(page, `?d=2025-03-30&r=75&c=11&t=15:00&s=${FULL.fingerprint}`);
  await expect(page.locator("#etat")).toContainText(REVISED);
  await page.locator("#region").selectOption("76");
  await expect(page.locator("#etat")).toContainText(REVISED);
  await page.locator("#lendemain").click();
  await expect(page.locator("#date")).toHaveText("Lundi 31 mars 2025");
  await expect(page.locator("#etat")).toBeEmpty();
  await page.locator("#veille").click();
  await expect(page.locator("#date")).toHaveText("Dimanche 30 mars 2025");
  await expect(page.locator("#etat")).toContainText(REVISED);
});

test("D2, lien copié en 1.0.0 : son empreinte comptait le parc, elle ne se compare plus", async ({ page }) => {
  await open(page, "?d=2025-03-30&r=75&c=11&t=15:00&s=64ed4db47655fec7");
  await expect(page.locator("#periode")).toContainText("31 août 2026");
  await expect(page.locator("#etat")).toBeEmpty();
});

test("lien ouvert sans l'API : la copie de la page ne déclenche aucun avis de révision", async ({ page }) => {
  let down = true;
  await page.route("**/api/v1/**", (route) => down ? route.abort() : route.request().url().endsWith("meta") ? route.fulfill({ json: read("meta") }) : route.fulfill({ json: FULL }));
  await page.goto("?d=2025-03-30&r=75&c=11&t=15:00&s=fedcba98765432100123");
  await expect(page.locator("#etat")).not.toBeEmpty();
  await expect(page.locator("#etat")).not.toContainText(REVISED);
  down = false;
  await page.locator("#etat button").first().click();
  await expect(page.locator("#etat")).toContainText(REVISED);
});

test("presse-papiers refusé : le lien est sélectionné", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("refus")) } }));
  await open(page);
  await page.locator("#copier").click();
  await expect(page.locator("#lien")).toBeFocused();
  await expect(page.locator("#lien")).toHaveValue(/\?d=2025-03-30&r=75&c=11&t=15:00&v=disque&s=/);
});

test("extrait de test annoncé", async ({ page }) => {
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: { ...read("meta"), sample: true } }));
  await open(page);
  await expect(page.locator("#etat")).toContainText("Extrait de test");
});

test("données anciennes", async ({ page }) => {
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: { ...read("meta"), stale: true, checked_at: "2026-12-01T06:00:00Z" } }));
  await open(page);
  await expect(page.locator("#etat")).toContainText("Dernière vérification réussie le 1er décembre 2026. Une révision a pu nous échapper.");
});

test("A8, année choisie, puis année en échec", async ({ page }) => {
  await open(page);
  await expect(page.locator("#annees")).toContainText(/21,0\s% entre 13\sh et 15\sh/);
  await page.route("**/api/v1/years/2026", (route) => route.fulfill({ json: { ...read("year-2025"), year: 2026, end: "2026-08-31", complete: false } }));
  await page.route("**/api/v1/years/2019", (route) => route.fulfill({ status: 503, json: {} }));
  await page.locator("#annee").selectOption("2026");
  await expect(page.locator("#annees")).toContainText("2026 s'arrête au 31 août 2026");
  await page.locator("#annee").selectOption("2019");
  await expect(page.locator("#annee-etat")).toHaveText("Année non chargée. La précédente reste affichée.");
  await expect(page.locator("#annee")).toHaveValue("2026");
});

test("D1, à l'ouverture : l'année vient de l'API, journées non examinées comprises", async ({ page }) => {
  const year = read("year-2025");
  for (const one of year.regions) if (["84", "93"].includes(one.code)) one.unreviewed_days = 1;
  year.regions.find((one: { code: string }) => one.code === "93").exporting = 3;
  await page.route("**/api/v1/years/2025", (route) => route.fulfill({ json: year }));
  await open(page, "?d=2025-06-15&r=75&c=11&t=12:00");
  await expect(page.locator("#annee-examen")).toHaveText("Journées non examinées en 2025\u00a0: 1 pour Auvergne-Rhône-Alpes et Provence-Alpes-Côte d'Azur.");
  await expect(page.locator("#annees tr", { hasText: "Provence" })).toContainText(/3 sur 17\s518/);
  await expect(page.locator("#annee-etat")).toBeEmpty();
});

test("D1, année absente à l'ouverture : l'exemple de la page est annoncé, puis remplacé", async ({ page }) => {
  const EXAMPLE = "Exemple fourni avec la page, peut-être dépassé\u00a0: les chiffres de 2025 n'ont pas pu être mis à jour.";
  let down = true;
  const kept = read("year-2025");
  await page.route("**/api/v1/years/*", (route) => down || route.request().url().endsWith("2019") ? route.fulfill({ status: 503, json: {} })
    : route.fulfill({ json: { ...kept, year: Number(route.request().url().slice(-4)) } }));
  await open(page);
  await expect(page.locator("#annee-examen")).toHaveText(EXAMPLE);
  await expect(page.locator("#annee-etat")).toBeEmpty();
  await expect(page.locator("#annees")).toContainText(/21,0\s% entre 13\sh et 15\sh/);
  // Une autre année échoue aussi : l'exemple reste, et reste annoncé.
  await page.locator("#annee").selectOption("2019");
  await expect(page.locator("#annee-etat")).toHaveText("Année non chargée. La précédente reste affichée.");
  await expect(page.locator("#annee-examen")).toHaveText(EXAMPLE);
  await expect(page.locator("#annee")).toHaveValue("2025");
  down = false;
  await page.locator("#annee").selectOption("2024");
  await expect(page.locator("#annees caption")).toContainText("En 2024");
  await expect(page.locator("#annee-etat")).toBeEmpty();
  await page.locator("#annee").selectOption("2019");
  await expect(page.locator("#annee-etat")).toHaveText("Année non chargée. La précédente reste affichée.");
});

for (const [path, example, loading, review] of [
  ["", "Exemple fourni avec la page, peut-être dépassé.", "Chargement 2025…", "Journées non examinées en 2025\u00a0: 1 pour Auvergne-Rhône-Alpes et Provence-Alpes-Côte d'Azur."],
  ["en/", "Example supplied with the page, possibly out of date.", "Loading 2025…", "Days not checked in 2025: 1 for Auvergne-Rhône-Alpes and Provence-Alpes-Côte d'Azur."],
] as const) for (const size of [320, 360, 1440]) {
  test(`R1, attente puis réponse à ${size} px, page « ${path || "fr/"} » : exemple annoncé, journées non examinées au-dessus du tableau, rien ne bouge`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 800 });
    const gate = () => { let open = () => {}; const held = new Promise<void>((done) => { open = done; }); return { held, open: () => open() }; };
    const [period, year] = [gate(), gate()];
    const found = read("year-2025");
    for (const one of found.regions) if (["84", "93"].includes(one.code)) one.unreviewed_days = 1;
    await page.route("**/api/v1/meta", async (route) => { await period.held; await route.fulfill({ json: read("meta") }); });
    await page.route("**/api/v1/years/2025", async (route) => { await year.held; await route.fulfill({ json: found }); });
    await page.goto(path || "./");
    await page.evaluate(() => document.fonts.ready);
    const [state, checked, table] = [page.locator("#annee-etat"), page.locator("#annee-examen"), page.locator("#annees table")];
    const place = async () => { const box = (await table.boundingBox())!; return Math.round(box.y + await page.evaluate(() => scrollY)); };
    // La période se fait attendre : l'année n'est pas encore demandée.
    await expect(checked).toHaveText(example);
    const before = await place();
    period.open();
    await expect(state).toHaveText(loading);
    await expect(checked).toHaveText(example);
    expect(await place()).toBe(before);
    year.open();
    await expect(checked).toHaveText(review);
    await expect(state).toBeEmpty();
    expect(await place()).toBe(before);
    expect((await checked.boundingBox())!.y).toBeLessThan((await table.boundingBox())!.y);
    expect(await width(page)).toBeLessThanOrEqual(0);
  });
}

for (const path of ["", "en/"]) for (const size of [320, 360, 768, 1440]) {
  test(`M1, une autre année tarde puis échoue à ${size} px, page « ${path || "fr/"} » : le tableau ne bouge pas`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 800 });
    let release = () => {};
    const held = new Promise<void>((done) => { release = done; });
    const found = read("year-2025");
    for (const one of found.regions) if (["84", "93"].includes(one.code)) one.unreviewed_days = 1;
    let down = true;
    await page.route("**/api/v1/years/2025", (route) => down ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: found }));
    await page.route("**/api/v1/years/2019", async (route) => { await held; await route.fulfill({ status: 503, json: {} }); });
    const place = async () => Math.round((await page.locator("#annees table").boundingBox())!.y + await page.evaluate(() => scrollY));
    const [state, checked, year] = [page.locator("#annee-etat"), page.locator("#annee-examen"), page.locator("#annee")];
    await open(page, path);
    await page.evaluate(() => document.fonts.ready);
    // L'exemple de la page, puis une année reçue avec des journées non examinées.
    await expect(checked).toHaveText(/2025 n'ont pas pu être mis à jour|2025 figures could not be updated/);
    const before = await place();
    await year.selectOption("2019");
    await expect(state).toHaveText(/2019/);
    expect(await place(), "attente, avec l'exemple").toBe(before);
    release();
    await expect(state).toHaveText(/non chargée|not loaded/);
    expect(await place(), "échec, avec l'exemple").toBe(before);
    down = false;
    await year.selectOption("2024");
    await year.selectOption("2025");
    await expect(checked).toHaveText(/Provence-Alpes-Côte d'Azur/);
    await expect(state).toBeEmpty();
    expect(await place(), "réponse").toBe(before);
    await year.selectOption("2019");
    await expect(state).toHaveText(/non chargée|not loaded/);
    expect(await place(), "échec, avec des journées non examinées").toBe(before);
    expect(await width(page)).toBeLessThanOrEqual(0);
  });
}

test("D1, année choisie avant la réponse de l'ouverture : le choix gagne", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/api/v1/years/2025", async (route) => { await held; await route.fulfill({ json: read("year-2025") }).catch(() => {}); });
  await page.route("**/api/v1/years/2024", (route) => route.fulfill({ json: { ...read("year-2025"), year: 2024 } }));
  await open(page);
  await expect(page.locator("#annee-etat")).toContainText("2025");
  await page.locator("#annee").selectOption("2024");
  await expect(page.locator("#annees caption")).toContainText("En 2024");
  const late = page.waitForResponse("**/api/v1/years/2025");
  release();
  await late;
  await expect(page.locator("#annees caption")).toContainText("En 2024");
  await expect(page.locator("#annee")).toHaveValue("2024");
  await expect(page.locator("#annee-etat")).toBeEmpty();
});

test("A11, le tableau contient les valeurs du CSV", async ({ page, request }) => {
  await open(page, "?d=2026-08-23&r=11&c=24&t=18:00");
  const href = (await page.locator("#csv").getAttribute("href"))!;
  expect(href).toMatch(/days\/2026-08-23\/export\.csv\?regions=11,24$/);
  const lines = (await (await request.get(href)).text()).trim().split("\r\n").slice(1).map((line) => line.split(","));
  await page.locator("#details summary").click();
  const cells = (await Promise.all([0, 1].map((i) => page.locator(`#tableau-${i} tbody tr`).evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent!)))))).flat();
  expect(cells).toHaveLength(96);
  cells.forEach((row, i) => {
    const csv = lines[i]!;
    expect(row[0]).toBe(csv[3]);
    expect(row.slice(1, 10).map((value) => value.replace("−", "-").replace(/[^\d-]/g, ""))).toEqual(csv.slice(6, 15));
    expect(row.some((value) => value.includes("suspecte"))).toBe(csv[15] !== "");
  });
});

for (const size of [320, 360, 768, 1024, 1440]) {
  test(`A11, aucun débordement et cibles de 44 px à ${size} px`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 800 });
    // Noms les plus longs : avec leurs valeurs le 30 mars 2025, puis sans aucune valeur. Cette copie du 23 août 2026 n'a que deux autres régions.
    await page.route("**/api/v1/days/2026-08-23", (route) => route.fulfill({ json: read("day-2026-08-23") }));
    const long = ["?r=93&c=27&t=18:00", "?d=2026-08-23&r=93&c=27&t=18:00"];
    for (const path of ["", "en/", ...long, ...long.map((query) => `en/${query}`), "methode/", "en/method/"]) {
      if (/method/.test(path)) await page.goto(path); else await open(page, path);
      for (const one of await page.locator("details").all()) await one.evaluate((node) => { (node as HTMLDetailsElement).open = true; });
      expect(await width(page), path).toBeLessThanOrEqual(0);
      const small = await page.locator("a:visible, button:visible, select:visible, input:visible, summary:visible").evaluateAll((nodes) => nodes.filter((node) => {
        // Un lien dans une phrase est exempté, comme dans WCAG 2.5.8.
        if (node.closest("p") && node.matches("a") && node.parentElement!.textContent!.trim() !== node.textContent!.trim()) return false;
        const target = node.closest("label") ?? node;
        const box = target.getBoundingClientRect();
        return box.height < 43.9 || box.width < 43.9;
      }).map((node) => node.outerHTML.slice(0, 120)));
      expect(small, path).toEqual([]);
    }
  });
}

/** Taille à l'écran des textes visibles, échelle des SVG comprise. */
const smallest = (page: Page) => page.evaluate(() => {
  let least = { size: 99, text: "" };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    if (!node.textContent!.trim() || parent.closest(".visually-hidden,.skip,script,noscript,option") || !parent.checkVisibility()) continue;
    const scale = parent instanceof SVGGraphicsElement ? parent.getScreenCTM()!.a : 1;
    const size = Math.round(parseFloat(getComputedStyle(parent).fontSize) * scale * 10) / 10;
    if (size < least.size) least = { size, text: `${parent.tagName} ${node.textContent!.trim().slice(0, 40)}` };
  }
  return least;
});
for (const size of [320, 360, 768, 1440]) {
  test(`aucun texte sous 13 px à ${size} px`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 800 });
    await open(page, "?d=2026-08-23&r=11&c=24&t=18:00");
    for (const one of await page.locator("details").all()) await one.evaluate((node) => { (node as HTMLDetailsElement).open = true; });
    const least = await smallest(page);
    console.log(`    plus petit texte à ${size} px : ${least.size} px (${least.text})`);
    expect(least.size, least.text).toBeGreaterThanOrEqual(13);
  });
}

test("téléphone 360 x 740 : disque et lecture dans le premier écran, pointes repliées", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await expect(disc(page)).toBeInViewport({ ratio: 1 });
  for (const id of ["recule", "lecture", "avance"]) await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#pointes-0")).toBeHidden();
  await expect(page.locator("#pointes-1")).toBeHidden();
  await page.locator("#bloc-0 summary").click();
  // Huit rangées, dont le solde avec ses propres titres.
  expect((await page.locator("#pointes-0").boundingBox())!.height).toBeLessThan(560);
});

test("graduations hors du tracé", async ({ page }) => {
  await open(page);
  const [axis, plot] = [(await page.locator(".axis").first().boundingBox())!, (await page.locator("[data-strip]").first().boundingBox())!];
  expect(axis.x + axis.width).toBeLessThanOrEqual(plot.x + 0.5);
  await expect(page.locator(".axis").first()).toContainText(/5\s000/);
});

test("A11, texte agrandi à 200 %", async ({ page }) => {
  for (const [size, path] of [[720, ""], [360, ""], [360, "en/"]] as const) {
    await page.setViewportSize({ width: size, height: 640 });
    await open(page, path);
    if (size === 360) await page.evaluate(() => document.styleSheets[0]!.insertRule("html { font-size: 200% !important; }", document.styleSheets[0]!.cssRules.length));
    expect(await width(page), `${size} ${path}`).toBeLessThanOrEqual(0);
  }
});

test("M7, texte à 200 % : aucun débordement, blocs ouverts", async ({ page }) => {
  for (const size of [320, 360, 768, 1440]) for (const path of ["", "en/", "?d=2025-10-26&r=93&c=27", "methode/", "en/method/"]) {
    await page.setViewportSize({ width: size, height: 640 });
    if (/method/.test(path)) await page.goto(path); else await open(page, path);
    await page.evaluate(() => {
      for (const one of document.querySelectorAll("details")) one.open = true;
      document.styleSheets[0]!.insertRule("html { font-size: 200% !important; }", document.styleSheets[0]!.cssRules.length);
    });
    expect.soft(await width(page), `${size} ${path}`).toBeLessThanOrEqual(0);
  }
});

test("M8, carte : la région qui a le focus porte un cadre entier, la région choisie non", async ({ page }) => {
  await open(page);
  const frame = page.locator("#carte .frame").last();
  await expect(frame).toBeHidden();
  await page.locator('#carte [tabindex="0"]').focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("ArrowRight");
    const focused = page.locator('#carte [aria-checked="true"]');
    await expect(focused).toBeFocused();
    await expect(frame).toBeVisible();
    // Mesuré d'un coup : la page peut encore défiler. Autour de la région focalisée, sans sortir de la carte.
    const [aside, outside] = await page.locator("#carte svg").evaluate((svg) => {
      const [map, region, box] = [svg, svg.querySelector('[aria-checked="true"]')!, [...svg.querySelectorAll(".frame")].at(-1)!].map((node) => node.getBoundingClientRect());
      return [Math.max(box!.left - region!.left, box!.top - region!.top, region!.right - box!.right, region!.bottom - box!.bottom), Math.max(map!.left - box!.left, map!.top - box!.top, box!.right - map!.right, box!.bottom - map!.bottom)];
    });
    expect(aside, "la région tient dans le cadre").toBeLessThanOrEqual(3);
    expect(outside, "le cadre tient dans la carte").toBeLessThanOrEqual(0);
  }
  await page.locator("#carte [data-code='53']").click();
  await expect(frame).toBeHidden();
});

test("M2, clics rapides sur jour suivant : aucun n'est perdu", async ({ page }) => {
  await page.route("**/api/v1/days/*", async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    return route.fulfill({ json: { ...FULL, date: route.request().url().slice(-10) } });
  });
  await open(page);
  await page.evaluate(() => { for (let i = 0; i < 6; i++) document.getElementById("lendemain")!.click(); });
  await expect(page.locator("#date")).toHaveText("Samedi 5 avril 2025");
  await page.evaluate(() => { for (let i = 0; i < 2; i++) document.getElementById("veille")!.click(); });
  await expect(page.locator("#date")).toHaveText("Jeudi 3 avril 2025");
  // Au bord de la période, les clics de trop s'arrêtent au dernier jour.
  await open(page, "?d=2026-08-29&r=75&c=11&t=15:00");
  await page.evaluate(() => { for (let i = 0; i < 6; i++) document.getElementById("lendemain")!.click(); });
  await expect(page.locator("#date")).toHaveText("Lundi 31 août 2026");
  await expect(page.locator("#etat")).toBeEmpty();
});

test("M1, nouvel import : l'année ajoutée est proposée", async ({ page }) => {
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: { ...read("meta"), end: "2027-01-31" } }));
  await open(page);
  await expect(page.locator("#periode")).toHaveText("Du 1er janvier 2013 au 31 janvier 2027.");
  await expect(page.locator("#annee option").first()).toHaveText("2027");
  await expect(page.locator("#annee")).toHaveValue("2025");
  await expect(page.locator("#annee option")).toHaveCount(15);
});

test("G3, journée non examinée : marque visible au titre et sur le bloc replié", async ({ page }) => {
  const day = structuredClone(FULL);
  day.regions.find((one: { code: string }) => one.code === "11").reviewed = false;
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: day }));
  await open(page);
  await expect(page.locator("#second .mark")).toHaveText("Valeurs non examinées");
  await expect(page.locator("#constat .mark")).toHaveCount(0);
  await expect(page.locator("#bloc-1 summary .mark")).toBeVisible();
  await expect(page.locator("#bloc-0 summary .mark")).toBeHidden();
});

test("M10, le nom lu d'un bouton contient son texte affiché", async ({ page }) => {
  // Mots entiers, sans ponctuation ni flèches, comme le ferait une commande vocale.
  for (const width of [360, 1440]) for (const path of ["", "en/"]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, path);
    const wrong = await page.locator("button[aria-label], a[aria-label], summary[aria-label]").evaluateAll((nodes) => {
      const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      return nodes.map((node) => [plain((node as HTMLElement).innerText), plain(node.getAttribute("aria-label")!)]).filter(([seen, name]) => seen && !` ${name} `.includes(` ${seen} `));
    });
    expect(wrong, `${width} ${path}`).toEqual([]);
  }
});

test("A11, clavier seul : ordre, noms et focus visible", async ({ page }) => {
  await open(page);
  const seen: string[] = [];
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press("Tab");
    const now = await page.evaluate(() => {
      const node = document.activeElement!;
      if (node === document.body) return null;
      const label = node.getAttribute("aria-label") ?? (node as HTMLInputElement).labels?.[0]?.textContent ?? node.textContent!.trim();
      const shown = node.closest(".chips label")?.querySelector("span") ?? (node.matches(".region") ? node.parentElement!.querySelector(".frame:not(.halo)")! : node);
      // Le bouton de calendrier est dans le champ : le navigateur ne marque pas le champ lui-même.
      if (node.matches("input[type=date]:not(:focus)")) return { id: node.id, label, visible: true };
      const style = getComputedStyle(shown);
      const visible = node.matches(".region") ? style.display !== "none" && parseFloat(style.strokeWidth) >= 3 : style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
      return { id: node.id || node.tagName, label, visible };
    });
    if (!now) break;
    expect(now.label, now.id).not.toBe("");
    expect(now.visible, `${now.id} ${now.label}`).toBe(true);
    seen.push(now.id);
  }
  const order = ["langue", "veille", "jour", "lendemain", "region", "comparer", "disque", "recule", "lecture", "avance", "propre", "annee", "csv", "copier"];
  expect(seen.filter((id, i) => order.includes(id) && seen[i - 1] !== id)).toEqual(order);
});

test("impression : tableau déplié, commandes absentes, rien ne dépasse", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize({ width: 700, height: 1000 });
  await expect(page.locator("#tableau-0 table")).toBeVisible();
  await expect(page.locator("#choix")).toBeHidden();
  await expect(page.locator("#disque svg")).toBeVisible();
  expect(await width(page)).toBeLessThanOrEqual(0);
  // D7 : valeurs de la carte en points, une fois le dessin réduit à sa taille imprimée.
  const points = await page.locator("#carte svg").evaluate((map: SVGSVGElement) =>
    parseFloat(getComputedStyle(map.querySelector("[data-value]")!).fontSize) * map.getBoundingClientRect().width / map.viewBox.baseVal.width * 0.75);
  expect(points).toBeGreaterThanOrEqual(8);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#tableau-0 table")).toBeHidden();
  expect((await page.pdf({ format: "A4", preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(5);
});

test("page inconnue et page de méthode", async ({ page }) => {
  expect((await page.goto("absente"))!.status()).toBe(404);
  await page.goto("methode/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Méthode et limites");
  await page.locator("#langue").click();
  await expect(page).toHaveURL(/en\/method\/$/);
});
