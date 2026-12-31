/** Carte en relief, sans WebGL : découpe des contours, point de vue et région sous le doigt. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { camera, HEIGHT } from "../src/relief-camera.ts";
import type { Contours } from "../src/relief-contract.ts";
import { area, build, inside, type Point, triangulate } from "../src/relief-geometry.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../reference/${name}.json`, import.meta.url), "utf8"));
const contours: Contours = read("regions");
const land = build(contours);
const covered = (triangles: Point[]) => triangles.reduce((sum, _, i) => (i % 3 ? sum : sum + Math.abs(area(triangles.slice(i, i + 3)))), 0);
const surface = (polygon: Point[][]) => polygon.reduce((sum, ring, i) => sum + Math.abs(area(ring)) * (i ? -1 : 1), 0);
const near = (a: number, b: number, gap = 1e-9) => assert.ok(Math.abs(a - b) < gap, `${a} au lieu de ${b}`);

test("découpe : un anneau creux, deux trous, sens quelconque", () => {
  const square = (x: number, z: number, size: number): Point[] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
  const cove: Point[] = [[0, 0], [4, 0], [4, 4], [2, 1], [0, 4]];
  near(covered(triangulate([cove])), Math.abs(area(cove)));
  for (const holes of [[square(1, 1, 1), square(5, 5, 2)], [square(1, 1, 1).reverse(), square(5, 1, 2)], [square(4, 1, 1), square(4, 4, 1).reverse()]]) {
    for (const outer of [square(0, 0, 9), square(0, 0, 9).reverse()]) near(covered(triangulate([outer, ...holes])), 81 - holes.reduce((sum, hole) => sum + Math.abs(area(hole)), 0));
  }
});

test("découpe : les douze régions, îles et enclaves comprises, sans manque ni recouvrement", () => {
  assert.deepEqual(land.regions.map(({ code }) => code), read("meta").regions.map(({ code }: { code: string }) => code));
  let [islands, holes] = [0, 0];
  for (const { polygons, triangles } of land.regions) {
    islands += polygons.length - 1;
    holes += polygons.reduce((sum, polygon) => sum + polygon.length - 1, 0);
    near(covered(triangles), polygons.reduce((sum, polygon) => sum + surface(polygon), 0));
  }
  assert.ok(islands > 0 && holes > 0, `${islands} îles, ${holes} enclaves`);
});

test("frontières : chaque tronçon sépare deux régions, ou une région et la feuille", () => {
  const sheet = land.regions.length;
  const shared = land.borders.filter(({ sides }) => sides[1] !== sheet);
  assert.ok(shared.length > 400);
  for (const { from, to, sides } of shared) {
    assert.notEqual(sides[0], sides[1]);
    // De part et d'autre du milieu, on trouve bien les deux régions annoncées.
    const [ux, uz] = [to[0] - from[0], to[1] - from[1]], [mx, mz] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], k = 1e-5 / Math.hypot(ux, uz);
    const seen = [1, -1].map((way) => land.regions.findIndex((region) => inside(region, [mx - uz * k * way, mz + ux * k * way])));
    assert.deepEqual(seen.sort(), [...sides].sort());
  }
});

test("la feuille entière et la plus haute région tiennent dans le cadre, à toute taille", () => {
  for (const [width, height] of [[328, 328], [480, 480], [300, 500], [900, 400]] as const) {
    const eye = camera(land, width, height, 26);
    for (const { from } of land.borders) for (const h of [-HEIGHT, 0, HEIGHT]) {
      const [x, y] = eye.project(from[0], h, from[1]);
      assert.ok(x >= -0.01 && x <= width + 0.01 && y >= -0.01 && y <= height - 26 + 0.01, `${width}x${height} : ${x}, ${y}`);
    }
    // Même calcul que la carte graphique.
    const [x, h, z] = [0.2, 0.1, -0.3], [a, b, , w] = [0, 1, 2, 3].map((row) => eye.matrix[row]! * x + eye.matrix[4 + row]! * h + eye.matrix[8 + row]! * z + eye.matrix[12 + row]!) as [number, number, number, number];
    const [px, py] = eye.project(x, h, z);
    near(((a / w + 1) / 2) * width, px, 1e-3);
    near(((1 - b / w) / 2) * height, py, 1e-3);
  }
});

test("région sous le doigt : plateau, creux, paroi et feuille", () => {
  const eye = camera(land, 480, 480, 26);
  const index = (code: string) => land.regions.findIndex((region) => region.code === code);
  const flat = new Float32Array(13);
  land.regions.forEach(({ anchor: [x, z] }, i) => {
    for (const h of [0, HEIGHT, -HEIGHT / 4]) {
      const heights = flat.slice();
      heights[i] = h;
      assert.equal(eye.pick(...eye.project(x, h, z), heights), i);
    }
  });
  assert.equal(eye.pick(...eye.project(-0.5, 0, 0.4), flat), null);
  // Point le plus au sud de l'Occitanie : la paroi d'un plateau se touche, le vide sous la feuille non.
  const south = land.borders.filter(({ sides }) => sides[0] === index("76") && sides[1] === 12).toSorted((a, b) => b.from[1] - a.from[1])[0]!.from;
  const raised = flat.slice();
  raised[index("76")] = HEIGHT;
  assert.equal(eye.pick(...eye.project(south[0], HEIGHT / 2, south[1] + 0.001), raised), index("76"));
  assert.equal(eye.pick(...eye.project(south[0], 0, south[1] + 0.02), flat), null);
});

test("le pied d'une étiquette n'est jamais caché, même derrière une voisine au maximum du jour", () => {
  const eye = camera(land, 328, 328, 26);
  land.regions.forEach(({ code, anchor: [x, z] }, i) => land.regions.forEach((other, j) => {
    if (i !== j) for (const own of [HEIGHT / 4, 0, -HEIGHT / 2, -HEIGHT]) {
      const heights = new Float32Array(13);
      [heights[i], heights[j]] = [own, HEIGHT];
      assert.equal(eye.pick(...eye.project(x, Math.max(own, 0), z), heights), i, `${code} derrière ${other.code}`);
    }
  }));
});
