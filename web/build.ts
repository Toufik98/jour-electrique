/** Écrit les pages dans dist/, à côté des modules compilés par tsc. La journée d'ouverture est une réponse réelle de l'API. */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { home, method, missing, sitemap, type Reference } from "./pages.ts";

const here = import.meta.dirname;
const dist = join(here, "dist");
const read = (name: string) => JSON.parse(readFileSync(join(here, "reference", `${name}.json`), "utf8"));
const reference: Reference = {
  day: read("day-2025-03-30"), year: read("year-2025"), meta: read("meta"), contours: read("regions"),
  relief: existsSync(join(here, "src/relief.ts")),
};

cpSync(join(here, "public"), dist, { recursive: true });
const write = (path: string, html: string) => {
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), html);
};
write("index.html", home("fr", reference));
write("en/index.html", home("en", reference));
write("methode/index.html", method("fr"));
write("en/method/index.html", method("en"));
write("404.html", missing());
write("sitemap.xml", sitemap());
