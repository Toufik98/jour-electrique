/** Carte en relief en WebGL2, sans dépendance. La feuille est le solde nul : une région qui exporte s'élève au-dessus,
 * une région qui importe s'y creuse. Une image n'est calculée que si quelque chose a changé. */
import { type State, step } from "./day.ts";
import { type Camera, camera, HEIGHT, MARGIN } from "./relief-camera.ts";
import type { Relief, ReliefOptions } from "./relief-contract.ts";
import { build, type Point, TURN } from "./relief-geometry.ts";
import { type Lang, number, TEXT } from "./text.ts";
import { LEVELS } from "./view.ts";

const HEAD = "#version 300 es\n";
/** Hauteurs par région ; la dernière case, toujours nulle, est la feuille. */
const LEVELS_GLSL = "uniform float heights[SIZE];\nuniform mat4 matrix;";
const VERTEX = `${LEVELS_GLSL}
layout(location = 0) in vec4 place; // x, z, distance le long de la paroi, éclairement
layout(location = 1) in vec2 owner; // région qui donne la hauteur, région voisine
out vec3 spot;
out float along;
out float light;
flat out int region;
void main() {
  int side = int(owner.x);
  float h = heights[side];
  region = side;
  spot = vec3(place.x, h, place.y);
  along = place.z;
  light = place.w;
  gl_Position = matrix * vec4(spot, 1);
}`;
/** kind : 0 feuille, 1 plateau ou fond, 2 paroi. tones : couleur, puis motif (1 import, 2 non publié, 3 suspect). */
const FRAGMENT = `precision highp float;
in vec3 spot;
in float along;
in float light;
flat in int region;
uniform int kind;
uniform float graduation, unit;
uniform vec4 tones[SIZE];
uniform vec3 sheet, rule, ink, rise, dip;
out vec4 color;
float line(float value, float period, float thick) {
  float d = abs(mod(value + period * .5, period) - period * .5) / max(fwidth(value), 1e-7);
  return 1. - smoothstep(thick * .5 - .5, thick * .5 + .5, d);
}
float stripes(float value, float period, float part) {
  float d = abs(mod(value, period) - period * .5), soft = max(fwidth(value), 1e-7);
  return 1. - smoothstep(period * part * .5 - soft * .5, period * part * .5 + soft * .5, d);
}
void main() {
  if (kind == 0) {
    float grid = max(line(spot.x, unit * 14., 1.), line(spot.z, unit * 14., 1.));
    color = vec4(mix(sheet, rule, grid * .55), 1);
    return;
  }
  if (kind == 1) {
    vec4 tone = tones[region];
    vec3 base = tone.rgb;
    float slant = (spot.x + spot.z) * .7071, other = (spot.x - spot.z) * .7071;
    if (tone.a == 1.) base = mix(base, dip, .5 * stripes(slant, unit * 5., .26));
    if (tone.a == 2.) {
      vec2 cell = (fract(spot.xz / (unit * 7.)) - .5) * 7.;
      base = mix(base, ink, 1. - smoothstep(.8, 1.4, length(cell)));
    }
    if (tone.a == 3.) base = mix(base, ink, .6 * max(stripes(slant, unit * 5., .15), stripes(other, unit * 5., .15)));
    color = vec4(base, 1);
    return;
  }
  bool up = spot.y > 0.;
  vec3 base = mix(up ? rise : dip, sheet, .18 + .3 * light);
  if (!up) base = mix(base, sheet, .45 * stripes(along + spot.y, unit * 5., .4));
  base = mix(base, sheet, .6 * line(spot.y, graduation, 1.));
  base = mix(base, ink, line(spot.y, 9., 1.2)); // Là où la paroi traverse la feuille.
  color = vec4(base, 1);
}`;
const LINE_VERTEX = `${LEVELS_GLSL}
layout(location = 0) in vec4 ends; // x et z des deux bouts
layout(location = 1) in vec3 owner; // région, distance au début et à la fin
uniform vec2 size;
uniform float width, bias;
out float along;
void main() {
  float h = heights[int(owner.x)];
  vec4 a = matrix * vec4(ends.x, h, ends.y, 1), b = matrix * vec4(ends.z, h, ends.w, 1);
  vec2 way = (b.xy / b.w - a.xy / a.w) * size;
  way = length(way) < 1e-4 ? vec2(1, 0) : normalize(way);
  bool end = gl_VertexID > 1;
  vec4 here = end ? b : a;
  along = end ? owner.z : owner.y;
  vec2 shift = vec2(-way.y, way.x) * ((gl_VertexID & 1) == 0 ? -1. : 1.) + way * (end ? .6 : -.6);
  gl_Position = here + vec4(shift * width / size, -bias, 0) * here.w;
}`;
const LINE_FRAGMENT = `precision highp float;
in float along;
uniform vec4 tint;
uniform float dash;
out vec4 color;
void main() {
  if (dash > 0. && mod(along, dash) > dash * .58) discard;
  color = tint;
}`;

const WORDS = {
  fr: { map: "Carte en relief, région affichée", export: "exporte", import: "importe", even: "solde nul", key: (n: string) => `La feuille est le solde nul. Un trait tous les ${n} MW.`, short: (n: string) => `Feuille : solde nul. Un trait tous les ${n} MW.` },
  en: { map: "Relief map, region shown", export: "exporting", import: "importing", even: "zero balance", key: (n: string) => `The sheet is zero balance. One line every ${n} MW.`, short: (n: string) => `Sheet: zero balance. One line every ${n} MW.` },
};
const PATTERN: Record<State, number> = { export: 0, import: 1, even: 0, none: 2, suspect: 3 };
const SVG = "http://www.w3.org/2000/svg";
const FOOT = 26;

type Colour = [number, number, number];
const hex = (text: string): Colour => [1, 3, 5].map((at) => parseInt(text.trim().slice(at, at + 2), 16) / 255) as Colour;

function program(gl: WebGL2RenderingContext, sources: [string, string], size: number) {
  const built = gl.createProgram();
  ([gl.VERTEX_SHADER, gl.FRAGMENT_SHADER] as const).forEach((kind, i) => {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, HEAD + sources[i]!.replaceAll("SIZE", String(size)));
    gl.compileShader(shader);
    gl.attachShader(built, shader);
    gl.deleteShader(shader);
  });
  gl.linkProgram(built);
  if (!gl.getProgramParameter(built, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(built) ?? "WebGL");
  const known = new Map<string, WebGLUniformLocation | null>();
  return { built, at: (name: string) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(built, name)); return known.get(name)!; } };
}

export function create({ element, contours, state: first, onSelect, onLost }: ReliefOptions): Relief | null {
  const canvas = document.createElement("canvas");
  // Sans carte graphique, lisser les bords ralentit beaucoup l'image : on s'en passe.
  const open = (fast: boolean) => canvas.getContext("webgl2", { alpha: false, antialias: fast, stencil: true, failIfMajorPerformanceCaveat: fast, powerPreference: "low-power" });
  const swift = open(true);
  const gl = swift ?? open(false);
  if (!gl) return null;
  const lang: Lang = document.documentElement.lang === "en" ? "en" : "fr";
  const words = WORDS[lang];
  const land = build(contours);
  const count = land.regions.length;
  const style = getComputedStyle(element);
  const colour = (name: string) => hex(style.getPropertyValue(name));
  const [paper, sheet, ink] = [colour("--paper"), colour("--sheet"), colour("--ink")];
  const tints = { export: ["--e1", "--e2", "--e3", "--e4"].map(colour), import: ["--i1", "--i2", "--i3", "--i4"].map(colour) };

  // ---------------------------------------------------------------- maillage, écrit une seule fois
  const solid: number[] = [], lines: number[] = [];
  const [rx, rz] = [0.5 + MARGIN, land.depth / 2 + MARGIN];
  for (const [x, z] of [[-rx, -rz], [rx, -rz], [rx, rz], [-rx, -rz], [rx, rz], [-rx, rz]] as Point[]) solid.push(x, z, 0, 0, count, count);
  land.regions.forEach(({ triangles }, region) => { for (const [x, z] of triangles) solid.push(x, z, 0, 0, region, region); });
  const roof = solid.length / 6;
  let along = 0;
  for (const { from, to, sides: [a, b] } of land.borders) {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    // Lumière venue de l'ouest, sur la face tournée vers l'œil.
    const light = 0.5 - 0.5 * Math.abs(to[0] - from[0]) / length * Math.sign((to[1] - from[1]) * (to[0] - from[0]) || 1);
    const corner = ([x, z]: Point, s: number, side: number) => [x, z, s, light, side, side === a ? b : a];
    const [p, q, r, s] = [corner(from, along, a), corner(to, along + length, a), corner(from, along, b), corner(to, along + length, b)];
    solid.push(...p, ...q, ...r, ...q, ...s, ...r);
    along += length;
  }
  /** Premier trait de chaque région, puis nombre de traits : son contour à sa propre hauteur. */
  const spans: [number, number][] = [];
  const outline = (rings: Point[][], region: number) => {
    const start = lines.length / 7;
    for (const ring of rings) {
      let s = 0;
      ring.forEach((from, i) => {
        const to = ring[(i + 1) % ring.length]!;
        const next = s + Math.hypot(to[0] - from[0], to[1] - from[1]);
        lines.push(...from, ...to, region, s, next);
        s = next;
      });
    }
    spans.push([start, lines.length / 7 - start]);
  };
  land.regions.forEach(({ polygons }, region) => outline(polygons.flat(), region));
  outline([...land.borders.filter(({ sides }) => sides[1] === count).map(({ from, to }) => [from, to]), [[-rx, -rz], [rx, -rz], [rx, rz], [-rx, rz]]], count);

  const [faces, strokes] = [program(gl, [VERTEX, FRAGMENT], count + 1), program(gl, [LINE_VERTEX, LINE_FRAGMENT], count + 1)];
  const [faceArray, lineArray] = [gl.createVertexArray(), gl.createVertexArray()];
  const [faceBuffer, lineBuffer] = [gl.createBuffer(), gl.createBuffer()];
  gl.bindVertexArray(faceArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, faceBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(solid), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
  gl.bindVertexArray(lineArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
  for (const slot of [0, 1]) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribDivisor(slot, 1);
  }
  const walls = solid.length / 6 - roof;
  gl.enable(gl.DEPTH_TEST);

  // ---------------------------------------------------------------- étiquettes, toujours devant
  Object.assign(canvas.style, { display: "block", position: "absolute", inset: "0", width: "100%", height: "100%", touchAction: "manipulation" });
  const labels = document.createElementNS(SVG, "svg");
  labels.setAttribute("role", "radiogroup");
  Object.assign(labels.style, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" });
  const tags = land.regions.map(({ code }) => {
    const [group, mark, text] = [document.createElementNS(SVG, "g"), document.createElementNS(SVG, "path"), document.createElementNS(SVG, "text")];
    group.setAttribute("role", "radio");
    group.dataset.code = code;
    Object.assign(group.style, { pointerEvents: "auto", cursor: "pointer" });
    text.setAttribute("class", "value");
    text.setAttribute("text-anchor", "middle");
    Object.assign(mark.style, { stroke: "var(--sheet)", strokeWidth: "3", paintOrder: "stroke", pointerEvents: "none" });
    text.style.pointerEvents = "auto";
    group.append(mark, text);
    labels.append(group);
    return { group, mark, text };
  });
  const key = document.createElementNS(SVG, "text");
  key.setAttribute("text-anchor", "middle");
  key.setAttribute("x", "50%");
  Object.assign(key.style, { font: "400 13px var(--serif)", fill: "var(--soft)" });
  labels.append(key);
  // Le nord n'est pas en haut : une flèche posée sur la feuille le montre.
  const north = document.createElementNS(SVG, "path"), letter = document.createElementNS(SVG, "text");
  Object.assign(north.style, { fill: "none", stroke: "var(--ink)", strokeWidth: "1.5" });
  letter.textContent = "N";
  letter.setAttribute("text-anchor", "middle");
  Object.assign(letter.style, { font: "600 14px var(--mono)", fill: "var(--ink)" });
  labels.append(north, letter);
  const position = element.style.position;
  if (style.position === "static") element.style.position = "relative";
  element.append(canvas, labels);

  // ---------------------------------------------------------------- état et rendu
  let state = first, frame = 0, width = 0, height = 0, ended = false;
  let eye: Camera | null = null;
  /** Lu à chaque pas : en mouvement réduit, ou sans carte graphique, les hauteurs changent d'un coup, en une seule image. */
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  /** Hauteurs dessinées et visées : un court mouvement relie deux demi-heures. */
  let from = new Float32Array(count + 1), shown = new Float32Array(count + 1);
  const goal = new Float32Array(count + 1);
  let since = 0;
  const regionAt = (index: number) => state.regions.find((region) => region.code === land.regions[index]!.code)!;
  const graduation = () => step(state.scale, 5);

  const ask = () => { frame ||= requestAnimationFrame(draw); };
  const aim = (now: number, moving: boolean) => {
    from = moving ? shown.slice() : from;
    land.regions.forEach((_, i) => { goal[i] = ((regionAt(i).mw ?? 0) / state.scale) * HEIGHT; });
    if (!moving) shown = goal.slice();
    since = moving ? now : -Infinity;
  };

  const stroke = ([start, length]: [number, number], wide: number, ratio: number, tint: readonly number[], dash = 0, hidden = 0) => {
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, start * 28);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, start * 28 + 16);
    gl.uniform4f(strokes.at("tint"), tint[0]!, tint[1]!, tint[2]!, 1);
    gl.uniform1f(strokes.at("dash"), dash);
    for (const [test, size] of [[gl.GREATER, hidden], [gl.LEQUAL, wide]] as const) {
      if (!size) continue;
      gl.depthFunc(test);
      gl.uniform1f(strokes.at("width"), size * ratio);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, length);
    }
  };

  const draw = (now: number): void => {
    frame = 0;
    if (ended || !width || !height || gl.isContextLost()) return;
    const part = Math.min(Math.max((now - since) / 180, 0), 1), ease = part * (2 - part);
    shown = goal.map((to, i) => from[i]! + (to - from[i]!) * ease);
    if (part < 1) ask();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    eye ??= camera(land, width, height, FOOT);
    gl.viewport(0, 0, w, h);
    gl.clearColor(...paper, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    gl.useProgram(faces.built);
    gl.bindVertexArray(faceArray);
    gl.uniformMatrix4fv(faces.at("matrix"), false, eye.matrix);
    gl.uniform3f(faces.at("sheet"), ...sheet);
    gl.uniform3f(faces.at("ink"), ...ink);
    gl.uniform3f(faces.at("rule"), ...colours.rule);
    gl.uniform3f(faces.at("rise"), ...colours.rise);
    gl.uniform3f(faces.at("dip"), ...colours.dip);
    gl.uniform1f(faces.at("unit"), 1 / 400);
    gl.uniform1f(faces.at("graduation"), (graduation() / state.scale) * HEIGHT);
    gl.uniform4fv(faces.at("tones"), land.regions.flatMap((_, i) => {
      const { state: kind, mw } = regionAt(i);
      const tone = kind === "export" || kind === "import" ? tints[kind][LEVELS.filter((limit) => Math.abs(mw ?? 0) >= limit).length]! : sheet;
      return [...tone, PATTERN[kind]];
    }));
    gl.depthFunc(gl.LEQUAL);
    // L'emprise des régions, à plat, perce la feuille : un creux se voit au travers.
    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.uniform1fv(faces.at("heights"), new Float32Array(count + 1));
    gl.stencilFunc(gl.ALWAYS, 1, 255);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.drawArrays(gl.TRIANGLES, 6, roof - 6);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.stencilFunc(gl.EQUAL, 0, 255);
    gl.uniform1i(faces.at("kind"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disable(gl.STENCIL_TEST);
    gl.uniform1fv(faces.at("heights"), shown);
    gl.uniform1i(faces.at("kind"), 1);
    gl.drawArrays(gl.TRIANGLES, 6, roof - 6);
    gl.uniform1i(faces.at("kind"), 2);
    gl.drawArrays(gl.TRIANGLES, roof, walls);

    gl.useProgram(strokes.built);
    gl.bindVertexArray(lineArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
    gl.uniformMatrix4fv(strokes.at("matrix"), false, eye.matrix);
    gl.uniform2f(strokes.at("size"), w, h);
    gl.uniform1f(strokes.at("bias"), 0.0015);
    gl.uniform1fv(strokes.at("heights"), shown);
    gl.depthMask(false);
    stroke([0, lines.length / 7], 0.9, ratio, ink);
    // Le contour choisi suit l'ouverture du creux, pas son fond : il reste lisible de loin.
    gl.uniform1fv(strokes.at("heights"), shown.map((h) => Math.max(h, 0)));
    land.regions.forEach(({ code }, i) => { if (code === state.compared) stroke(spans[i]!, 2.25, ratio, ink, 0.022, 0.9); });
    land.regions.forEach(({ code }, i) => { if (code === state.selected) stroke(spans[i]!, 3, ratio, ink, 0, 1.25); });
    gl.depthMask(true);
    place(eye);
  };
  const colours = { rule: colour("--rule"), rise: colour("--export"), dip: colour("--import") };

  const place = (eye: Camera) => {
    // Sous 320 px de large, des étiquettes de 14 px se toucheraient, et la légende entière sortirait du cadre.
    const tight = width < 320;
    const size = Math.max(tight ? 13 : 14, Math.min(15, (width * 15) / 400));
    tags.forEach(({ mark, text }, i) => {
      const { mw, label } = regionAt(i);
      const { code, anchor: [x, z] } = land.regions[i]!;
      const [middle, py] = eye.project(x, Math.max(shown[i]!, 0), z);
      // À cette largeur, l'Île-de-France est plus étroite que son étiquette : décalée, son repère reste sur elle.
      // Le Grand Est, juste à droite, se décale autant.
      const px = middle + (tight && (code === "11" || code === "44") ? 8 : 0);
      const side = mw ? size * 0.5 : 0;
      text.setAttribute("x", (px + side).toFixed(1));
      text.setAttribute("y", (py + size * 0.35).toFixed(1));
      text.style.fontSize = `${size}px`;
      if (text.textContent !== label) text.textContent = label;
      // Police à chasse fixe : 0,6 cadratin par signe.
      const left = px + side - label.length * size * 0.3 - size * 0.85;
      // Pointe vers le haut ou vers le bas : le sens est écrit, pas seulement dessiné.
      const half = size * 0.36 * (mw && mw > 0 ? 1 : -1);
      mark.setAttribute("d", mw ? `M${left.toFixed(1)} ${(py - half).toFixed(1)}l${(size * 0.38).toFixed(1)} ${(2 * half).toFixed(1)}h${(-size * 0.76).toFixed(1)}Z` : "");
      mark.style.fill = `var(${mw && mw > 0 ? "--export" : "--import"})`;
    });
    const legend = (tight ? words.short : words.key)(number(graduation(), lang));
    if (key.textContent !== legend) key.textContent = legend;
    key.setAttribute("y", String(height - 8));
    // De la queue vers la pointe, à plat sur la feuille, dans le coin vide du sud-ouest.
    const [tx, tz] = [-0.47, land.depth / 2 - 0.03], way = ([x, z]: Point): Point => [x * Math.cos(TURN) - z * Math.sin(TURN), x * Math.sin(TURN) + z * Math.cos(TURN)];
    const at = (x: number, z: number) => { const [a, b] = way([x, z]), [px, py] = eye.project(tx + a, 0, tz + b); return `${px.toFixed(1)} ${py.toFixed(1)}`; };
    north.setAttribute("d", `M${at(0, 0)}L${at(0, -0.09)}M${at(-0.018, -0.065)}L${at(0, -0.09)}L${at(0.018, -0.065)}`);
    const [lx, ly] = at(0, -0.12).split(" ");
    letter.setAttribute("x", lx!);
    letter.setAttribute("y", String(Number(ly) + 5));
  };
  /** Ce qui se lit sans voir l'image. */
  const speak = () => {
    labels.setAttribute("aria-label", `${words.map}, ${state.moment}`);
    tags.forEach(({ group }, i) => {
      const { code, name, state: kind, label } = regionAt(i);
      const said = kind === "none" ? TEXT[lang].missing : kind === "suspect" ? TEXT[lang].suspect : kind === "even" ? words.even : `${words[kind]} ${label} MW`;
      group.setAttribute("aria-label", `${name}, ${said}`);
      group.setAttribute("aria-checked", String(code === state.selected));
      group.setAttribute("tabindex", code === state.selected ? "0" : "-1");
    });
  };

  // ---------------------------------------------------------------- commandes
  const under = (event: MouseEvent): string | null => {
    const box = canvas.getBoundingClientRect();
    const index = eye?.pick(Math.floor(event.clientX) + 0.5 - box.left, Math.floor(event.clientY) + 0.5 - box.top, shown) ?? null;
    return index === null ? null : land.regions[index]!.code;
  };
  const click = (event: MouseEvent) => {
    const code = (event.target as Element).closest<SVGElement>("[data-code]")?.dataset.code ?? under(event);
    if (code) onSelect(code);
  };
  const move = (event: PointerEvent) => { canvas.style.cursor = event.pointerType === "mouse" && under(event) ? "pointer" : ""; };
  const press = (event: KeyboardEvent) => {
    const way = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!way || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const next = tags[(land.regions.findIndex(({ code }) => code === state.selected) + way + count) % count]!;
    onSelect(next.group.dataset.code!);
    next.group.focus();
  };
  const lost = () => onLost();
  element.addEventListener("click", click);
  canvas.addEventListener("pointermove", move);
  labels.addEventListener("keydown", press);
  canvas.addEventListener("webglcontextlost", lost);
  const watch = new ResizeObserver(([entry]) => {
    ({ width, height } = entry!.contentRect);
    eye = null;
    ask();
  });
  watch.observe(element);
  aim(0, false);
  speak();

  return {
    update(next) {
      const before = state;
      state = next;
      const moved = next.scale !== before.scale || next.regions.some((region, i) => region.mw !== before.regions[i]?.mw || region.state !== before.regions[i]?.state || region.label !== before.regions[i]?.label);
      if (!moved && next.selected === before.selected && next.compared === before.compared && next.moment === before.moment) return;
      speak();
      if (moved) aim(performance.now(), !!swift && !calm.matches);
      ask();
    },
    destroy() {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(frame);
      watch.disconnect();
      element.removeEventListener("click", click);
      canvas.removeEventListener("webglcontextlost", lost);
      for (const buffer of [faceBuffer, lineBuffer]) gl.deleteBuffer(buffer);
      for (const array of [faceArray, lineArray]) gl.deleteVertexArray(array);
      for (const one of [faces, strokes]) gl.deleteProgram(one.built);
      // Sans cela, le navigateur garde le contexte jusqu'au ramasse-miettes.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      labels.remove();
      element.style.position = position;
    },
  } satisfies Relief;
}
