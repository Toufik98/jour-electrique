/** Contours projetés au build en Lambert 93, puis écrits une seule fois dans la page. Aucun fond de carte externe. */
import type { Contours } from "./src/relief-contract.ts";
import type { Shape } from "./src/view.ts";

const rad = Math.PI / 180;
const [phi1, phi2, phi0, lon0] = [44 * rad, 49 * rad, 46.5 * rad, 3 * rad];
const t = (phi: number) => Math.tan(Math.PI / 4 + phi / 2);
const n = Math.log(Math.cos(phi1) / Math.cos(phi2)) / Math.log(t(phi2) / t(phi1));
const f = Math.cos(phi1) * t(phi1) ** n / n;
const rho = (phi: number) => f / t(phi) ** n;
/** Conique conforme sur la sphère : l'écart avec l'ellipsoïde est invisible à cette taille. */
const project = ([lon, lat]: [number, number]): [number, number] => {
  const theta = n * (lon * rad - lon0);
  return [rho(lat * rad) * Math.sin(theta), rho(phi0) - rho(lat * rad) * Math.cos(theta)];
};

const WIDTH = 400;
const MARGIN = 4;
/** Décalages d'étiquette, en unités de la carte : le centre géométrique tombe parfois près d'un bord. */
const NUDGE: Record<string, [number, number]> = { 11: [0, 2], 53: [6, 2], 93: [0, 6], 32: [0, 4] };

export function shapes(contours: Contours): { shapes: Shape[]; size: { width: number; height: number } } {
  const projected = contours.features.map((feature) => ({ feature, polygons: feature.geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(project))) }));
  const all = projected.flatMap(({ polygons }) => polygons.flat(2));
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  const [left, top] = [Math.min(...xs), Math.max(...ys)];
  const scale = (WIDTH - 2 * MARGIN) / (Math.max(...xs) - left);
  const place = ([x, y]: [number, number]): [number, number] => [MARGIN + (x - left) * scale, MARGIN + (top - y) * scale];
  const height = Math.ceil(2 * MARGIN + (top - Math.min(...ys)) * scale);
  return {
    size: { width: WIDTH, height },
    shapes: projected.map(({ feature, polygons }) => {
      const code = feature.properties.code;
      const [x, y] = place(project(feature.properties.centre));
      const [dx, dy] = NUDGE[code] ?? [0, 0];
      return {
        code, x: Math.round(x + dx), y: Math.round(y + dy + 5),
        path: polygons.flat().map((ring) => {
          let previous: [number, number] = [0, 0];
          return ring.slice(0, -1).map((position, i) => {
            const [px, py] = place(position).map((value) => Math.round(value * 10)) as [number, number];
            const text = i ? `l${(px - previous[0]) / 10} ${(py - previous[1]) / 10}` : `M${px / 10} ${py / 10}`;
            previous = [px, py];
            return text;
          }).join("") + "Z";
        }).join(""),
      };
    }),
  };
}
