/** Vraie carte en relief, dans la vraie page et sous sa CSP. Le 30 mars 2025 est servi en entier depuis reference/.
 * Le navigateur d'essai calcule l'image sans carte graphique : elle coûte selon sa surface et le lissage des bords. Une seule
 * page sert donc à tous les essais, sans lissage sauf s'il est l'objet de l'essai. On attend l'arrêt des images, jamais un délai. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { ReliefModule, ReliefState } from "../src/relief-contract.ts";

// WebGL logiciel pour le canevas seul : avec --use-angle, toute la page y passe et un clic qui la fait défiler prend des secondes.
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

const read = (name: string) => JSON.parse(readFileSync(new URL(`../reference/${name}.json`, import.meta.url), "utf8"));
const FULL = read("day-2025-03-30");
/** Ce que le module croit avoir : une vraie carte (bords lissés, mouvement), une carte émulée, ou aucun WebGL. */
type Card = "real" | "emulated" | "none";
interface Probe { images: number; card: Card; drawn(before: number): Promise<void>; still(): Promise<number> }
declare global { interface Window { probe: Probe } }

let page: Page, day = FULL, broken = false;
const errors: string[] = [], loaded: string[] = [];

test.beforeAll(async ({ browser, baseURL }) => {
  page = await browser.newPage({ baseURL: baseURL! });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (/Content Security Policy|WebGL|GL_/.test(message.text()) && !/GPU stall|swiftshader/i.test(message.text())) errors.push(message.text()); });
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(new URL(baseURL!).origin)) errors.push(url);
    if (/app\/relief|\/api\/v1\/regions$/.test(url)) loaded.push(url.split("/").at(-1)!);
  });
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: day }));
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
  await page.route("**/api/v1/years/2025", (route) => route.fulfill({ json: read("year-2025") }));
  await page.route("**/app/relief.js", (route) => broken ? route.fulfill({ status: 500, body: "" }) : route.fallback());
  await page.addInitScript(() => {
    const clear = WebGL2RenderingContext.prototype.clear;
    const get = HTMLCanvasElement.prototype.getContext as (kind: string, wish?: WebGLContextAttributes) => RenderingContext | null;
    const probe: Probe = window.probe = { images: 0, card: "emulated",
      /** Attend l'image suivante. Sans carte graphique, elle est seule et définitive. */
      async drawn(before) { while (probe.images === before) await new Promise((done) => requestAnimationFrame(done)); },
      /** Attend six tours d'affichage de suite sans dessin, et rend le nombre d'images dessinées jusque-là. */
      async still() {
        const before = probe.images;
        for (let quiet = 0, seen = before; quiet < 6; quiet++) {
          await new Promise((done) => requestAnimationFrame(done));
          if (probe.images !== seen) { seen = probe.images; quiet = -1; }
        }
        return probe.images - before;
      } };
    // Une image commence par un effacement.
    WebGL2RenderingContext.prototype.clear = function (mask) { probe.images++; clear.call(this, mask); };
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, wish?: WebGLContextAttributes) {
      return kind === "webgl2" && (probe.card === "none" || (probe.card === "emulated" && wish?.failIfMajorPerformanceCaveat)) ? null : get.call(this, kind, wish);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
});
test.beforeEach(async () => {
  errors.length = loaded.length = 0;
  [day, broken] = [FULL, false];
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 360, height: 640 });
});
test.afterEach(() => expect(errors).toEqual([]));
test.afterAll(() => page.close());

const tag = (code: string) => page.locator(`#relief [data-code="${code}"]`);
const button = () => page.locator("#relief-bouton");
const canvas = () => page.locator("#relief canvas");
const still = () => page.evaluate(() => window.probe.still());
const LOST = "La carte en relief ne peut pas s'afficher ici. La carte à plat donne les mêmes valeurs.";

async function open(path = "", card: Card = "emulated"): Promise<void> {
  const policy = (await page.goto(path || "./"))!.headers()["content-security-policy"];
  expect(policy, "la page est essayée sous la CSP du site").toContain("default-src 'none'; script-src 'self'; style-src 'self';");
  await page.evaluate((one) => { window.probe.card = one; }, card);
  await expect(page.locator("#contenu")).not.toHaveAttribute("aria-busy", "true");
  await expect(button()).toBeVisible();
}
async function show(path = "", card: Card = "emulated"): Promise<void> {
  await open(path, card);
  await button().click();
  await expect(canvas()).toBeVisible({ timeout: 15_000 });
  // La première image attend la taille de la boîte.
  await page.evaluate(async () => { await window.probe.drawn(0); await window.probe.still(); });
}
/** Avance d'une demi-heure et rend le nombre d'images dessinées. */
async function next(time: string): Promise<number> {
  const count = await page.evaluate(() => { document.getElementById("avance")!.click(); return window.probe.still(); });
  await expect(page.locator("#relief svg")).toHaveAttribute("aria-label", new RegExp(`${time}$`));
  return count;
}

test("rien avant le clic, puis les douze valeurs, puis la carte à plat", async () => {
  await open();
  expect(loaded).toEqual([]);
  await button().click();
  await expect(canvas()).toBeVisible();
  await expect(page.locator("#carte")).toBeHidden();
  await expect(page).toHaveURL(/v=relief/);
  expect(loaded.toSorted()).toEqual(["regions", "relief-camera.js", "relief-geometry.js", "relief.js"]);
  await expect(page.locator("#relief [role=radio]")).toHaveCount(12);
  await expect(tag("75")).toHaveAttribute("aria-label", /^Nouvelle-Aquitaine, exporte 2\s117 MW$/);
  await expect(tag("11")).toHaveAttribute("aria-label", /^Île-de-France, importe 6\s728 MW$/);
  await expect(page.locator("#relief svg")).toContainText("La feuille est le solde nul. Un trait tous les 2");
  await button().click();
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#relief")).toBeEmpty();
  await expect(page).not.toHaveURL(/v=relief/);
});

test("une image seulement si quelque chose change", async () => {
  await show("", "real");
  expect(await still()).toBe(0);
  // Un court mouvement relie les deux demi-heures, puis tout s'arrête.
  expect(await next("15:30")).toBeGreaterThan(1);
  expect(await still()).toBe(0);
  // Même demi-heure, autre filière : le solde affiché ne change pas.
  const before = await page.evaluate(() => window.probe.images);
  await page.getByRole("radio", { name: "Solaire" }).check();
  await still();
  expect(await page.evaluate(() => window.probe.images)).toBe(before);
});

for (const [width, every] of [[320, 1], [360, 1], [1440, 4]] as const) {
  // Sur grand écran, une demi-heure sur quatre suffit : la mise en page est la même.
  test(`journée entière à ${width} : douze étiquettes lisibles, dans le cadre, sans se toucher`, async () => {
    await page.setViewportSize({ width, height: 400 });
    await show("?d=2025-03-30&r=75&c=11&t=00:00");
    const { faults, seen } = await page.evaluate(async ([times, pace]) => {
      const box = document.getElementById("relief")!, faults: string[] = [];
      let seen = 0;
      for (const [at, time] of times.entries()) {
        const before = window.probe.images;
        if (at) document.getElementById("avance")!.click();
        if (at % pace) continue;
        if (at) await window.probe.drawn(before);
        const moment = box.querySelector("svg")!.getAttribute("aria-label")!;
        if (!moment.endsWith(time)) faults.push(`${time} attendu, ${moment} affiché`);
        const frame = box.getBoundingClientRect();
        const tags = [...box.querySelectorAll<SVGGElement>("[data-code]")].map((node) => ({ code: node.dataset.code!, rect: node.getBoundingClientRect() }));
        for (const text of box.querySelectorAll("text")) {
          const least = text.closest("[data-code]") && innerWidth >= 360 ? 14 : 13;
          if (parseFloat(getComputedStyle(text).fontSize) < least) faults.push(`${time}, ${text.textContent} sous ${least} px`);
        }
        tags.forEach(({ code, rect: a }, i) => {
          seen++;
          if (a.left < frame.left || a.right > frame.right || a.top < frame.top || a.bottom > frame.bottom) faults.push(`${time}, ${code} hors du cadre`);
          // La boîte d'un texte compte l'interligne : on ne garde que la hauteur des chiffres.
          for (const { code: other, rect: b } of tags.slice(i + 1)) {
            if (a.left < b.right && b.left < a.right && Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < Math.min(a.height, b.height) * 0.7) faults.push(`${time}, ${code} sur ${other}`);
          }
        });
      }
      return { faults, seen };
    }, [FULL.instants.map((one: { local: string }) => one.local) as string[], every] as const);
    expect(faults).toEqual([]);
    expect(seen).toBe(12 * Math.ceil(FULL.instants.length / every));
  });
}

for (const path of ["", "en/"]) {
  test(`D4, à 320, ${path || "fr/"} : phrase entière sous la carte, repère de l'Île-de-France sur elle`, async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    await show(path);
    const { inside, words, code } = await page.evaluate(() => {
      const box = document.getElementById("relief")!, frame = box.getBoundingClientRect();
      const key = [...box.querySelectorAll<SVGTextElement>("svg > text")].find((one) => one.textContent!.length > 1)!, line = key.getBoundingClientRect();
      const mark = box.querySelector('[data-code="11"] path')!.getBoundingClientRect();
      // Ce que toucherait un doigt posé au milieu du repère, s'il traversait l'étiquette.
      box.querySelector("canvas")!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: mark.x + mark.width / 2, clientY: mark.y + mark.height / 2 }));
      return { inside: line.left >= frame.left && line.right <= frame.right, words: key.textContent, code: (document.getElementById("region") as HTMLSelectElement).value };
    });
    expect(inside, words!).toBe(true);
    expect(words).toMatch(/2\s000 MW\.$|2,000 MW\.$/);
    expect(code).toBe("11");
  });
}

test("clavier, clic sur une étiquette et sur une surface", async () => {
  await show();
  await tag("11").click();
  await expect(page.locator("#region")).toHaveValue("11");
  await expect(tag("11")).toHaveAttribute("aria-checked", "true");
  await tag("11").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#region")).toHaveValue("24");
  await expect(tag("24")).toBeFocused();
  await expect(page.locator('#relief [tabindex="0"]')).toHaveCount(1);
  // Sous l'étiquette de l'Occitanie, loin du texte.
  const box = (await tag("76").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + 12);
  await expect(page.locator("#region")).toHaveValue("76");
  const frame = (await page.locator("#relief").boundingBox())!;
  await page.mouse.click(frame.x + 12, frame.y + frame.height - 40);
  await expect(page.locator("#region")).toHaveValue("76");
});

test("la région touchée est celle que l'on voit", async () => {
  await open();
  const wrong = await page.evaluate(async () => {
    const { create } = (await import(new URL("app/relief.js", document.baseURI).href)) as ReliefModule;
    const contours = await (await fetch("api/v1/regions")).json();
    const element = Object.assign(document.body.appendChild(document.createElement("div")), { className: "relief" });
    Object.assign(element.style, { position: "fixed", inset: "0 auto auto 0", width: "328px", height: "328px", zIndex: "99" });
    const codes: string[] = contours.features.map((one: { id: string; properties: { code: string } }) => one.properties.code);
    // Une seule région en couleur, toutes les autres de la couleur du papier.
    const only = (code: string, mw: number): ReliefState => ({
      regions: codes.map((one) => ({ code: one, name: one, state: one === code ? (mw > 0 ? "export" : "import") : "even", mw: one === code ? mw : 0, label: "" })),
      scale: 9000, selected: "", compared: null, moment: `${code} ${mw}`,
    });
    let hit = "";
    // Un autre état que le premier cas : un état identique ne serait pas redessiné.
    const relief = (await create({ element, contours, state: only("11", -9000), onSelect: (code) => { hit = code; }, onLost() {} }))!;
    const canvas = element.querySelector("canvas")!, faults: string[] = [];
    const copy = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    let checked = 0;
    // Première image : elle attend la taille de la boîte.
    await window.probe.drawn(0);
    for (const code of codes) for (const mw of [9000, -9000]) {
      // Copie prise dans la même image que le dessin : le canevas est vidé ensuite.
      relief.update(only(code, mw));
      await new Promise<void>((done) => requestAnimationFrame(() => { [copy.canvas.width, copy.canvas.height] = [canvas.width, canvas.height]; copy.drawImage(canvas, 0, 0); done(); }));
      let points = 0;
      const { data } = copy.getImageData(0, 0, canvas.width, canvas.height), ratio = canvas.width / 328;
      for (let y = 4; y < 300; y += 12) for (let x = 4; x < 328; x += 12) {
        const at = (Math.floor((y + 0.5) * ratio) * canvas.width + Math.floor((x + 0.5) * ratio)) * 4;
        const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!];
        // Trait à l'encre, seul ou fondu dans la couleur voisine : bord entre deux régions.
        if (r + g + b < 330 || (r + g + b < 520 && Math.max(r, g, b) - Math.min(r, g, b) < 20)) continue;
        const seen = mw > 0 ? g - r > 14 : r - b > 16;
        const touch = (dx = 0, dy = 0) => {
          hit = "";
          canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x + dx, clientY: y + dy }));
          return (hit === code) === seen;
        };
        checked += seen ? 1 : 0;
        points += seen ? 1 : 0;
        // Un trait de contour couvre deux pixels de part et d'autre d'une frontière.
        if (!touch() && ![[2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => touch(dx, dy))) faults.push(`${code} ${mw} en ${x},${y} : ${r},${g},${b}, touché ${hit}`);
      }
      if (!points) faults.push(`${code} ${mw} : rien de dessiné, donc rien de vérifié`);
    }
    relief.destroy();
    return { faults, checked, left: element.childElementCount };
  });
  expect(wrong.faults).toEqual([]);
  expect(wrong.checked).toBeGreaterThan(200);
  expect(wrong.left).toBe(0);
});

test("sans mesure : à plat et à motif, jamais un zéro", async () => {
  day = structuredClone(FULL);
  day.regions.find((one: { code: string }) => one.code === "53").mw.ech_physiques.fill(null);
  await show("?d=2025-03-30&r=53&c=11&t=15:30");
  await expect(tag("53")).toHaveAttribute("aria-label", /^Bretagne, non publié/i);
  await expect(tag("53")).not.toContainText("0");
  await expect(tag("53").locator("path")).toHaveAttribute("d", "");
});

test("contexte perdu, WebGL absent ou module en panne : la carte à plat revient", async () => {
  await show();
  await canvas().evaluate((one: HTMLCanvasElement) => one.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#relief-etat")).toHaveText(LOST);
  // La vue se rouvre ensuite.
  await button().click();
  await expect(canvas()).toBeVisible();
  await button().click();
  await page.evaluate(() => { window.probe.card = "none"; });
  await button().click();
  await expect(page.locator("#relief-etat")).toHaveText(LOST);
  await expect(page.locator("#relief")).toBeEmpty();
  broken = true;
  await page.goto("?d=2025-03-30&r=75&c=11&t=15:00&v=relief");
  await expect(page.locator("#relief-etat")).toHaveText(LOST);
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#relief")).toBeHidden();
});

test("impression relief ouvert : la carte à plat, à la même heure, puis le relief revient", async () => {
  await show();
  await next("15:30");
  // Un canevas WebGL s'imprime en noir, et l'impression simulée ne le montre pas : on cherche dans un vrai PDF
  // une image de sa taille (les hachures en sont d'autres, plus petites).
  const file = (await page.pdf({ format: "A4", printBackground: true })).toString("latin1");
  expect(file).toMatch(/^%PDF/);
  const [width, height] = await canvas().evaluate((one: HTMLCanvasElement) => [one.width, one.height]);
  const images = file.split("endobj").filter((part) => /\/Subtype\s*\/Image/.test(part));
  expect(images.length, "les hachures de la carte à plat").toBeGreaterThan(0);
  expect(images.filter((part) => part.includes(`/Width ${width}\n`) && part.includes(`/Height ${height}\n`)).length, "image du canevas").toBe(0);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#relief")).toBeHidden();
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#heure-carte")).toHaveText("15:30");
  const flat = (await page.locator('#carte [data-value="75"]').textContent())!;
  await page.emulateMedia({ media: null });
  await expect(page.locator("#carte")).toBeHidden();
  await expect(canvas()).toBeVisible();
  await expect(tag("75").locator("text")).toHaveText(flat);
  // La vue se redessine encore après l'impression.
  expect(await next("16:00")).toBeGreaterThan(0);
});

test("un lien v=relief ouvre la vue, en anglais aussi", async () => {
  await page.goto("en/?d=2025-03-30&r=75&c=11&t=15:00&v=relief");
  await expect(canvas()).toBeVisible();
  await expect(page.locator("#carte")).toBeHidden();
  await expect(tag("11")).toHaveAttribute("aria-label", /^Île-de-France, importing 6,728 MW$/);
  await expect(page.locator("#relief svg")).toContainText("The sheet is zero balance. One line every 2,000 MW.");
});

for (const when of ["avant l'ouverture", "vue ouverte"] as const) {
  test(`mouvement réduit demandé ${when} : une seule image par demi-heure`, async () => {
    const reduce = () => page.emulateMedia({ reducedMotion: "reduce" });
    if (when === "avant l'ouverture") await reduce();
    await show("", "real");
    if (when === "vue ouverte") await reduce();
    await expect(page.locator("#lecture")).toBeHidden();
    await expect(canvas()).toBeVisible();
    for (const time of ["15:30", "16:00", "16:30"]) expect(await next(time)).toBe(1);
  });
}

test("sans carte graphique : bords non lissés, une seule image par demi-heure", async () => {
  const smooth = () => canvas().evaluate((one: HTMLCanvasElement) => one.getContext("webgl2")!.getContextAttributes()!.antialias);
  await show("", "real");
  expect(await smooth()).toBe(true);
  await show();
  expect(await smooth()).toBe(false);
  for (const time of ["15:30", "16:00", "16:30"]) expect(await next(time)).toBe(1);
});

test("dix-huit ouvertures : aucun contexte graphique oublié", async () => {
  await open();
  const left = await page.evaluate(async () => {
    const [button, box] = [document.getElementById("relief-bouton")!, document.getElementById("relief")!];
    const until = async (ready: () => boolean) => { while (!ready()) await new Promise((done) => requestAnimationFrame(done)); };
    const contexts: WebGL2RenderingContext[] = [], name = button.textContent;
    for (let i = 0; i < 18; i++) {
      button.click();
      // Le bouton change de nom une fois l'ouverture finie.
      await until(() => button.textContent !== name);
      contexts.push(box.querySelector("canvas")!.getContext("webgl2")!);
      button.click();
      await until(() => !box.childElementCount);
    }
    return contexts.filter((gl) => !gl.isContextLost()).length;
  });
  expect(left).toBe(0);
  // Au-delà de seize contextes vivants, le navigateur en coupe un et l'écrit dans la console : voir `errors`.
  await button().click();
  await expect(canvas()).toBeVisible();
});
