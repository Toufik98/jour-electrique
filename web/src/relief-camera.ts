/** Le point de vue, et le calcul inverse : du point touché à la région. Sans WebGL. */
import { inside, type Land } from "./relief-geometry.ts";

/** Regard vers le nord, de haut : assez pour voir les parois, pas assez pour cacher la région de derrière. */
const PITCH = 1.17, PERSPECTIVE = 0.2;
/** Hauteur de la plus grande valeur du jour, pour un pays large de 1. */
export const HEIGHT = 0.135;
/** Marge de la feuille autour du pays. */
export const MARGIN = 0.045;

export interface Camera {
  /** Du repère du relief à celui de WebGL, colonne par colonne. */
  matrix: Float32Array;
  /** Position en pixels dans l'élément. */
  project(x: number, h: number, z: number): [number, number];
  /** Région sous un pixel ; null sur la feuille. */
  pick(x: number, y: number, heights: ArrayLike<number>): number | null;
}

export function camera(land: Land, width: number, height: number, foot: number): Camera {
  const [c, s] = [Math.cos(PITCH), Math.sin(PITCH)];
  /** Avant cadrage : droite, haut, vers l'œil. */
  const turn = (x: number, h: number, z: number): [number, number, number] => [x, h * c - z * s, h * s + z * c];
  const [rx, rz] = [0.5 + MARGIN, land.depth / 2 + MARGIN];
  let [x1, y0, y1] = [0, Infinity, -Infinity];
  // La feuille, et la plus haute région possible : le cadre ne bouge pas pendant la lecture.
  for (const [x, h, z] of [[rx, 0, -rz], [rx, 0, rz], [0, HEIGHT, -land.depth / 2]] as const) {
    const [a, b, d] = turn(x, h, z);
    const w = 1 - PERSPECTIVE * d;
    x1 = Math.max(x1, a / w);
    y0 = Math.min(y0, b / w);
    y1 = Math.max(y1, b / w);
  }
  const k = Math.min(width / (2 * x1), (height - foot) / (y1 - y0));
  const [ox, oy] = [width / 2, ((height - foot) + (y1 + y0) * k) / 2];
  const clip = (x: number, h: number, z: number): [number, number, number, number] => {
    const [a, b, d] = turn(x, h, z);
    const w = 1 - PERSPECTIVE * d;
    return [(2 * k * a) / width + ((2 * ox) / width - 1) * w, (2 * k * b) / height + (1 - (2 * oy) / height) * w, -0.4 * d, w];
  };
  const origin = clip(0, 0, 0);
  const axes = [clip(1, 0, 0), clip(0, 1, 0), clip(0, 0, 1)].map((axis) => axis.map((v, i) => v - origin[i]!));
  /** Point du relief sous un pixel, à la profondeur d. */
  const back = (px: number, py: number, d: number): [number, number, number] => {
    const w = 1 - PERSPECTIVE * d;
    const b = ((oy - py) / k) * w;
    return [((px - ox) / k) * w, b * c + d * s, d * c - b * s];
  };
  return {
    matrix: new Float32Array([...axes.flat(), ...origin]),
    project(x, h, z) {
      const [a, b, d] = turn(x, h, z);
      const w = 1 - PERSPECTIVE * d;
      return [ox + (a / w) * k, oy - (b / w) * k];
    },
    pick: (px, py, heights) => march(land, heights, back(px, py, 1), back(px, py, -1)),
  };
}

type Space = readonly [x: number, h: number, z: number];
/** Première surface rencontrée de a vers b : un plateau, un fond ou une paroi. */
export function march({ regions, borders }: Land, heights: ArrayLike<number>, a: Space, b: Space): number | null {
  const [dx, dh, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  // La feuille est percée au droit des régions ; ailleurs, elle arrête le regard.
  const sheet = -a[1] / dh;
  const through = regions.some((region) => inside(region, [a[0] + dx * sheet, a[2] + dz * sheet]));
  let [near, found] = [through ? Infinity : sheet, null as number | null];
  regions.forEach((region, index) => {
    const t = (heights[index]! - a[1]) / dh;
    if (t < near && inside(region, [a[0] + dx * t, a[2] + dz * t])) [near, found] = [t, index];
  });
  const level = (side: number) => (side < regions.length ? heights[side]! : 0);
  // Mille tronçons à chaque mouvement de souris : pas de tableau temporaire ici.
  for (const { from, to, sides } of borders) {
    const ux = to[0] - from[0], uz = to[1] - from[1], ox = from[0] - a[0], oz = from[1] - a[2];
    const across = dx * uz - dz * ux;
    if (Math.abs(across) < 1e-12) continue;
    const along = (ox * dz - oz * dx) / across;
    if (along < 0 || along > 1) continue;
    const t = (ox * uz - oz * ux) / across;
    if (t >= near) continue;
    const h = a[1] + dh * t;
    const [low, high] = sides.toSorted((p, q) => level(p) - level(q)) as [number, number];
    if (h < level(low) || h > level(high)) continue;
    // Au-dessus de la feuille, la paroi est celle du plateau ; au-dessous, celle du creux.
    [near, found] = [t, h >= 0 ? high : low];
  }
  return found;
}
