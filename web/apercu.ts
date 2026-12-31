/** Écrit public/apercu-fr.png et apercu-en.png, les images des liens partagés : le vrai disque et la vraie phrase, en grand.
 * À relancer si l'un d'eux change : npm run apercu (Chromium de Playwright). */
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { SIZE } from "./share.ts";
import { find } from "./src/day.ts";
import { START } from "./src/link.ts";
import { capital, longDate, TEXT, typo } from "./src/text.ts";
import * as view from "./src/view.ts";

const file = (path: string) => new URL(path, import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(file(`reference/${name}.json`), "utf8"));
const [day, meta] = [read("day-2025-03-30"), read("meta")];
const patterns = readFileSync(file("dist/index.html"), "utf8").match(/<svg class="patterns"[\s\S]*?<\/svg>/)![0];
const browser = await chromium.launch();
for (const lang of ["fr", "en"] as const) {
  const m: view.Model = { lang, day, meta, region: START.region, compare: START.compare, at: find(day, START.time), source: null, own: false };
  const page = await browser.newPage({ viewport: SIZE });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    return path === "/" ? route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="${lang}"><link rel="stylesheet" href="/style.css"><style>
body { height: 630px; overflow: hidden; display: grid; grid-template-columns: 1fr 598px; align-items: center; gap: 24px; padding: 0 16px 0 44px; }
h1 { font: 600 38px/1.15 var(--serif); }
.date { font: 400 23px/1.4 var(--mono); margin-top: 26px; }
.verdict { font-size: 46px; line-height: 1.14; margin-top: 8px; }
.second { font-size: 28px; line-height: 1.3; margin-top: 22px; text-wrap: balance; }
.disc { width: 598px; max-width: none; margin: 0; }
.hub { font-size: 23px; } .hub .clock { font-size: 42px; margin-top: 10px; }
</style><body>${patterns}<div><h1>${TEXT[lang].title}</h1><p class="date">${capital(longDate(day.date, lang))}</p>${typo(`<p class="verdict">${view.headline(m)}</p><p class="second">${view.second(m)}</p>`, lang)}</div>
<div class="disc"><div>${view.disc(m)}</div><div class="hub">${view.hub(m)}</div></div>` })
      : route.fulfill({ body: readFileSync(file(`public${path}`)), contentType: path.endsWith(".css") ? "text/css" : "font/woff2" });
  });
  await page.goto("http://apercu.localhost/");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file(`public/apercu-${lang}.png`).pathname });
}
await browser.close();
