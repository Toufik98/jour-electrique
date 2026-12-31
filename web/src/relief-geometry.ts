/** Des contours au volume, sans WebGL. Repère : z vers l'œil, x vers sa droite, la largeur du pays vaut 1. */
import type { Contours } from "./relief-contract.ts";

export type Point = [x: number, z: number];
/** Tronçon de frontière. Le côté sans région est la feuille : c'est le rang `land.regions.length`. */
export interface Border { from: Point; to: Point; sides: [number, number] }
/** anchor : pied de l'étiquette. box : gauche, fond, droite, avant. */
export interface Area { code: string; anchor: Point; box: [number, number, number, number]; polygons: Point[][][]; triangles: Point[] }
export interface Land { regions: Area[]; borders: Border[]; depth: number }

/** Le pays est vu du sud-sud-est, et non du sud : le Centre-Val de Loire, souvent haut, cache moins l'Île-de-France, souvent creuse. */
export const TURN = 12 * Math.PI / 180;

const rad = Math.PI / 180;
const t = (phi: number) => Math.tan(Math.PI / 4 + phi / 2);
const n = Math.log(Math.cos(44 * rad) / Math.cos(49 * rad)) / Math.log(t(49 * rad) / t(44 * rad));
const rho = (lat: number) => Math.cos(44 * rad) * t(44 * rad) ** n / n / t(lat * rad) ** n;
/** Lambert 93 sur la sphère, comme la carte à plat (shapes.ts), mais z croît vers le sud ; puis la rotation TURN. */
const project = ([lon, lat]: [number, number]): Point => {
  const angle = n * (lon - 3) * rad;
  const [east, south] = [rho(lat) * Math.sin(angle), rho(lat) * Math.cos(angle)];
  return [east * Math.cos(TURN) - south * Math.sin(TURN), east * Math.sin(TURN) + south * Math.cos(TURN)];
};

const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const area = (ring: Point[]): number => ring.reduce((sum, [x, z], i) => {
  const [u, v] = ring[(i + 1) % ring.length]!;
  return sum + (x * v - u * z) / 2;
}, 0);
const oriented = (ring: Point[], sign: 1 | -1) => (Math.sign(area(ring)) === sign ? ring : ring.toReversed());

/** Découpe en triangles par les oreilles. Premier anneau : le bord ; les suivants : des trous, reliés d'abord au bord. */
export function triangulate([outer, ...holes]: Point[][]): Point[] {
  let ring = oriented(outer!, 1);
  // Le sens des anneaux n'est pas garanti par la source : on l'impose ici.
  for (const raw of holes.toSorted((a, b) => Math.max(...b.map(([x]) => x)) - Math.max(...a.map(([x]) => x)))) {
    const hole = oriented(raw, -1);
    let best = { distance: Infinity, i: 0, j: 0 };
    ring.forEach((a, i) => hole.forEach((b, j) => {
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (distance < best.distance && opens(ring, i, b) && clear(a, b, [ring, hole, ...holes])) best = { distance, i, j };
    }));
    const { i, j } = best;
    ring = [...ring.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...ring.slice(i)];
  }
  const found: Point[] = [];
  const left = [...ring];
  while (left.length > 3) {
    const at = left.findIndex((b, i) => {
      const a = left.at(i - 1)!, c = left[(i + 1) % left.length]!;
      return cross(a, b, c) > 0 && !left.some((p) => !same(p, a) && !same(p, b) && !same(p, c) && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0);
    });
    // Sommets alignés ou doublés : ils ne portent aucune surface.
    const ear = at >= 0 ? at : left.findIndex((b, i) => Math.abs(cross(left.at(i - 1)!, b, left[(i + 1) % left.length]!)) < 1e-12);
    if (ear < 0) throw new Error("contour non découpé");
    if (at >= 0) found.push(left.at(ear - 1)!, left[ear]!, left[(ear + 1) % left.length]!);
    left.splice(ear, 1);
  }
  return [...found, ...left];
}
/** Le point b est du côté intérieur au sommet i : un sommet déjà doublé par un pont a deux angles, un seul convient. */
function opens(ring: Point[], i: number, b: Point): boolean {
  const [before, a, after] = [ring.at(i - 1)!, ring[i]!, ring[(i + 1) % ring.length]!];
  return cross(before, a, after) >= 0 ? cross(a, b, before) > 0 && cross(b, a, after) > 0 : !(cross(a, b, after) >= 0 && cross(b, a, before) >= 0);
}
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
/** Le segment ne croise aucun anneau. */
const clear = (a: Point, b: Point, rings: Point[][]) => rings.every((ring) => ring.every((p, i) => {
  const q = ring[(i + 1) % ring.length]!;
  return same(p, a) || same(p, b) || same(q, a) || same(q, b) || cross(a, b, p) * cross(a, b, q) > 0 || cross(p, q, a) * cross(p, q, b) > 0;
}));

/** L'Île-de-France est petite et derrière une région qui exporte beaucoup : plus à droite et plus au fond, son repère reste sur elle.
 * L'étiquette du Grand Est lui laisse la place. */
const SHIFT: Record<string, Point> = { 11: [0.035, -0.022], 44: [0.025, 0] };

export function build(contours: Contours): Land {
  const raw = contours.features.map(({ geometry }) => geometry.coordinates.map((polygon) => polygon.map((ring) => ring.slice(0, -1).map(project))));
  const all = raw.flat(3) as unknown as Point[];
  const [xs, zs] = [all.map(([x]) => x), all.map(([, z]) => z)];
  const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const place = ([x, z]: Point): Point => [(x - (west + east) / 2) / (east - west), (z - (north + south) / 2) / (east - west)];
  const borders = new Map<string, Border>();
  const regions = contours.features.map(({ properties }, index): Area => {
    const polygons = raw[index]!.map((polygon) => polygon.map((ring) => ring.map(place)));
    for (const ring of polygons.flat()) ring.forEach((from, i) => {
      const to = ring[(i + 1) % ring.length]!;
      const key = [from.join(), to.join()].sort().join(" ");
      const known = borders.get(key);
      if (known) known.sides[1] = index;
      else borders.set(key, { from, to, sides: [index, contours.features.length] });
    });
    const [x, z] = place(project(properties.centre));
    const [across, down] = [polygons.flat(2).map((point) => point[0]), polygons.flat(2).map((point) => point[1])];
    return { code: properties.code, anchor: [x + (SHIFT[properties.code]?.[0] ?? 0), z + (SHIFT[properties.code]?.[1] ?? 0)], box: [Math.min(...across), Math.min(...down), Math.max(...across), Math.max(...down)], polygons, triangles: polygons.flatMap(triangulate) };
  });
  return { regions, borders: [...borders.values()], depth: (south - north) / (east - west) };
}

/** Le point est-il dans la région ? Les trous sont exclus par la parité. */
export function inside({ polygons, box }: Area, [x, z]: Point): boolean {
  if (x < box[0] || z < box[1] || x > box[2] || z > box[3]) return false;
  let odd = false;
  for (const ring of polygons.flat()) ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  });
  return odd;
}
