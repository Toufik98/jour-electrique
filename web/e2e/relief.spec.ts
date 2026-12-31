/** Vraie carte en relief, dans la vraie page. Le 30 mars 2025 est servi en entier depuis reference/. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { ReliefModule, ReliefState } from "../src/relief-contract.ts";

// Sans carte graphique, le navigateur calcule l'image lui-même.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

const read = (name: string) => JSON.parse(readFileSync(new URL(`../reference/${name}.json`, import.meta.url), "utf8"));
const FULL = read("day-2025-03-30");
type Probe = Window & { images: number };
let errors: string[] = [], loaded: string[] = [];

test.beforeEach(async ({ page, baseURL }) => {
  [errors, loaded] = [[], []];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (/Content Security Policy|WebGL|GL_/.test(message.text()) && !/GPU stall|swiftshader/i.test(message.text())) errors.push(message.text()); });
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(new URL(baseURL!).origin)) errors.push(url);
    if (/app\/relief|\/api\/v1\/regions$/.test(url)) loaded.push(url.split("/").at(-1)!);
  });
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: FULL }));
  await page.route("**/api/v1/meta", (route) => route.fulfill({ json: read("meta") }));
  // Une image commence par un effacement.
  await page.addInitScript(() => {
    const probe = window as unknown as Probe, clear = WebGL2RenderingContext.prototype.clear;
    probe.images = 0;
    WebGL2RenderingContext.prototype.clear = function (mask) { probe.images++; clear.call(this, mask); };
  });
});
test.afterEach(() => expect(errors).toEqual([]));

const tag = (page: Page, code: string) => page.locator(`#relief [data-code="${code}"]`);
const images = (page: Page) => page.evaluate(() => (window as unknown as Probe).images);
const button = (page: Page) => page.locator("#relief-bouton");
async function open(page: Page, path = ""): Promise<void> {
  await page.goto(path || "./");
  await expect(page.locator("#contenu")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#lecture-valeurs")).toBeVisible();
}
async function show(page: Page, path = ""): Promise<void> {
  await open(page, path);
  await button(page).click();
  await expect(page.locator("#relief canvas")).toBeVisible();
}
/** Attend la fin du mouvement entre deux demi-heures. */
async function still(page: Page): Promise<number> {
  let before = -1;
  await expect.poll(async () => { const [last, now] = [before, await images(page)]; before = now; return now > 0 && now === last; }, { intervals: [250] }).toBe(true);
  return before;
}

test("rien avant le clic, puis les douze valeurs, puis la carte à plat", async ({ page }) => {
  await open(page);
  expect(loaded).toEqual([]);
  await button(page).click();
  await expect(page.locator("#relief canvas")).toBeVisible();
  await expect(page.locator("#carte")).toBeHidden();
  expect(loaded.toSorted()).toEqual(["regions", "relief-camera.js", "relief-geometry.js", "relief.js"]);
  await expect(page.locator("#relief [role=radio]")).toHaveCount(12);
  await expect(tag(page, "75")).toHaveAttribute("aria-label", /^Nouvelle-Aquitaine, exporte 2\s117 MW$/);
  await expect(tag(page, "11")).toHaveAttribute("aria-label", /^Île-de-France, importe 6\s728 MW$/);
  await expect(page.locator("#relief svg")).toContainText("La feuille est le solde nul. Un trait tous les 2");
  await button(page).click();
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#relief")).toBeEmpty();
});

test("une image seulement si quelque chose change", async ({ page }) => {
  await show(page);
  const rest = await still(page);
  await page.waitForTimeout(600);
  expect(await images(page)).toBe(rest);
  await page.locator("#avance").click();
  await expect(page.locator("#relief svg")).toHaveAttribute("aria-label", /15:30$/);
  const moved = await still(page);
  // Un court mouvement relie les deux demi-heures, puis tout s'arrête.
  expect(moved).toBeGreaterThan(rest + 1);
  // Même demi-heure, autre filière : le solde affiché ne change pas.
  await page.getByRole("radio", { name: "Solaire" }).check();
  await page.waitForTimeout(400);
  expect(await images(page)).toBe(moved);
});

for (const width of [360, 1440]) {
  test(`journée entière à ${width} : douze étiquettes lisibles, dans le cadre, sans se toucher`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: 900 });
    await show(page);
    await page.locator("#disque").focus();
    await page.keyboard.press("Home");
    for (let at = 0; at < FULL.instants.length; at++) {
      await expect(page.locator("#relief svg")).toHaveAttribute("aria-label", new RegExp(`${FULL.instants[at].local}$`));
      // Sur grand écran, une demi-heure sur quatre suffit : la mise en page est la même.
      if (width > 360 && at % 4) { await page.keyboard.press("ArrowRight"); continue; }
      if (at % 8 === 0) await still(page);
      const faults = await page.locator("#relief").evaluate((box) => {
        const frame = box.getBoundingClientRect(), found: string[] = [];
        const boxes = [...box.querySelectorAll<SVGGElement>("[data-code]")].map((node) => ({ code: node.dataset.code!, rect: node.getBoundingClientRect() }));
        boxes.forEach(({ code, rect: a }, i) => {
          if (a.left < frame.left || a.right > frame.right || a.top < frame.top || a.bottom > frame.bottom) found.push(`${code} hors du cadre`);
          // La boîte d'un texte compte l'interligne : on ne garde que la hauteur des chiffres.
          for (const { code: other, rect: b } of boxes.slice(i + 1)) {
            if (a.left < b.right && b.left < a.right && Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < Math.min(a.height, b.height) * 0.7) found.push(`${code} sur ${other}`);
          }
        });
        return found;
      });
      expect(faults, `${width}, ${FULL.instants[at].local}`).toEqual([]);
      await page.keyboard.press("ArrowRight");
    }
  });
}

test("clavier, clic sur une étiquette et sur une surface", async ({ page }) => {
  await show(page);
  await tag(page, "11").click();
  await expect(page.locator("#region")).toHaveValue("11");
  await expect(tag(page, "11")).toHaveAttribute("aria-checked", "true");
  await tag(page, "11").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#region")).toHaveValue("24");
  await expect(tag(page, "24")).toBeFocused();
  await expect(page.locator('#relief [tabindex="0"]')).toHaveCount(1);
  // Sous l'étiquette de l'Occitanie, loin du texte.
  const box = (await tag(page, "76").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + 12);
  await expect(page.locator("#region")).toHaveValue("76");
  const frame = (await page.locator("#relief").boundingBox())!;
  await page.mouse.click(frame.x + 12, frame.y + frame.height - 40);
  await expect(page.locator("#region")).toHaveValue("76");
});

test("la région touchée est celle que l'on voit", async ({ page }) => {
  test.slow();
  // Une seule image par cas : la copie se prend juste après elle.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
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
    const relief = (await create({ element, contours, state: only("11", 9000), onSelect: (code) => { hit = code; }, onLost() {} }))!;
    const canvas = element.querySelector("canvas")!, faults: string[] = [];
    let checked = 0;
    // Première image : elle attend la taille de la boîte.
    await new Promise((done) => setTimeout(done, 500));
    for (const code of codes) for (const mw of [9000, -9000]) {
      // Copie prise dans la même image que le dessin : le canevas est vidé ensuite.
      const copy = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      relief.update(only(code, mw));
      await new Promise<void>((done) => requestAnimationFrame(() => { [copy.canvas.width, copy.canvas.height] = [canvas.width, canvas.height]; copy.drawImage(canvas, 0, 0); done(); }));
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
        // Un trait de contour couvre deux pixels de part et d'autre d'une frontière.
        if (!touch() && ![[2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => touch(dx, dy))) faults.push(`${code} ${mw} en ${x},${y} : ${r},${g},${b}, touché ${hit}`);
      }
    }
    relief.destroy();
    return { faults, checked, left: element.childElementCount };
  });
  expect(wrong.faults).toEqual([]);
  expect(wrong.checked).toBeGreaterThan(200);
  expect(wrong.left).toBe(0);
});

test("sans mesure : à plat et à motif, jamais un zéro", async ({ page }) => {
  const day = structuredClone(FULL);
  day.regions.find((one: { code: string }) => one.code === "53").mw.ech_physiques.fill(null);
  await page.route("**/api/v1/days/2025-03-30", (route) => route.fulfill({ json: day }));
  await show(page, "?d=2025-03-30&r=53&c=11&t=15:30");
  await expect(tag(page, "53")).toHaveAttribute("aria-label", /^Bretagne, non publié/i);
  await expect(tag(page, "53")).not.toContainText("0");
  await expect(tag(page, "53").locator("path")).toHaveAttribute("d", "");
});

test("contexte perdu ou WebGL absent : la carte à plat revient", async ({ page }) => {
  await show(page);
  await page.locator("#relief canvas").evaluate((canvas: HTMLCanvasElement) => canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.locator("#carte")).toBeVisible();
  await expect(page.locator("#relief-etat")).toContainText("La carte à plat donne les mêmes valeurs.");
  await page.evaluate(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await button(page).click();
  await expect(page.locator("#relief-etat")).toContainText("La carte à plat donne les mêmes valeurs.");
  await expect(page.locator("#relief")).toBeEmpty();
});

/** Trois demi-heures de suite, une image chacune. */
async function steps(page: Page): Promise<void> {
  let before = await still(page);
  for (const time of ["15:30", "16:00", "16:30"]) {
    await page.locator("#avance").click();
    await expect(page.locator("#relief svg")).toHaveAttribute("aria-label", new RegExp(`${time}$`));
    const now = await still(page);
    expect(now).toBe(before + 1);
    before = now;
  }
}
test("mouvement réduit demandé en cours de route : une seule image par demi-heure", async ({ page }) => {
  await show(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("#relief canvas")).toBeVisible();
  await steps(page);
});

test("sans carte graphique : bords non lissés, une seule image par demi-heure", async ({ page }) => {
  // Le calcul logiciel du navigateur de test se présente comme une carte : on lui fait dire le contraire.
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (kind: string, options?: WebGLContextAttributes) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: WebGLContextAttributes) {
      return options?.failIfMajorPerformanceCaveat ? null : get.call(this, kind, options);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await show(page);
  expect(await page.locator("#relief canvas").evaluate((canvas: HTMLCanvasElement) => canvas.getContext("webgl2")!.getContextAttributes()!.antialias)).toBe(false);
  await steps(page);
});

test("dix-huit ouvertures : aucun contexte graphique oublié", async ({ page }) => {
  test.slow();
  await open(page);
  for (let i = 0; i < 18; i++) {
    await button(page).click();
    await expect(page.locator("#relief canvas")).toBeVisible();
    await button(page).click();
    await expect(page.locator("#relief")).toBeEmpty();
  }
  // Au-delà de seize contextes vivants, le navigateur en coupe un et l'écrit dans la console : voir `errors`.
  await button(page).click();
  await expect(page.locator("#relief canvas")).toBeVisible();
});

test("en anglais", async ({ page }) => {
  await show(page, "en/");
  await expect(tag(page, "11")).toHaveAttribute("aria-label", /^Île-de-France, importing 6,728 MW$/);
  await expect(page.locator("#relief svg")).toContainText("The sheet is zero balance. One line every 2,000 MW.");
});
