import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PastryKind } from "@/lib/pastry-kind";

export type { PastryKind };

/** Floor space one piece needs on the tray (x, z), before scaling. */
export const FOOTPRINT: Record<PastryKind, [number, number]> = {
  baguette: [0.6, 2.5],
  croissant: [1.72, 1.2],
  samsa: [1.24, 1.14],
  rye: [1.0, 1.72],
  cinnabon: [1.22, 1.22],
  loaf: [1.6, 1.6],
  baursak: [0.8, 0.8],
};

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smooth = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};

// Small value noise: the same loaf on every visit, no texture files.
function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(
    mix(mix(hash(ix, iy, iz), hash(ix + 1, iy, iz), u), mix(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), u), v),
    mix(mix(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), u), mix(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), u), v),
    w,
  );
}

type Surface = (u: number, v: number) => { p: [number, number, number]; c: THREE.Color };

// Mesh density: 1 is enough for a whole tray, close-up renders ask for more.
let detail = 1;

/** A closed parametric skin with baked-in colour. */
function skin(nu: number, nv: number, surface: Surface) {
  nu = Math.round(nu * detail); nv = Math.round(nv * detail);
  const position: number[] = [], color: number[] = [], uv: number[] = [], index: number[] = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const { p, c } = surface(i / nu, (j % nv) / nv);
    position.push(...p); color.push(c.r, c.g, c.b); uv.push((i / nu) * 4, (j / nv) * 4);
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = a + nv + 1;
    index.push(a, a + 1, b, b, a + 1, b + 1);
  }
  // The outside must face out whichever way the surface was parametrised: check the signed volume.
  let volume = 0;
  const at = (i: number) => new THREE.Vector3().fromArray(position, i * 3);
  for (let i = 0; i < index.length; i += 3) volume += at(index[i]).dot(at(index[i + 1]).cross(at(index[i + 2])));
  if (volume < 0) index.reverse();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Close the lighting seam where v wraps around.
  const normal = geometry.getAttribute("normal");
  for (let i = 0; i <= nu; i++) {
    const a = i * (nv + 1), b = a + nv;
    const x = normal.getX(a) + normal.getX(b), y = normal.getY(a) + normal.getY(b), z = normal.getZ(a) + normal.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    normal.setXYZ(a, x / l, y / l, z / l); normal.setXYZ(b, x / l, y / l, z / l);
  }
  return geometry;
}

const tint = (from: string, to: string) => {
  const a = new THREE.Color(from), b = new THREE.Color(to);
  return (t: number) => a.clone().lerp(b, clamp(t));
};

function seeds(count: number, place: (i: number) => { p: [number, number, number]; tilt: number }, colors: string[], size: number) {
  return Array.from({ length: count }, (_, i) => {
    const seed = new THREE.SphereGeometry(size, 5, 4);
    seed.scale(1, 0.5, 0.62);
    const { p, tilt } = place(i);
    seed.rotateY(hash(i, 3, 1) * Math.PI); seed.rotateZ(tilt); seed.translate(...p);
    const c = new THREE.Color(colors[i % colors.length]);
    const n = seed.getAttribute("position").count;
    seed.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    return seed;
  });
}

function croissant() {
  const crust = tint("#e3a041", "#7d3410"), butter = new THREE.Color("#f6cf83");
  return skin(112, 28, (u, v) => {
    const t = u * 2 - 1, at = Math.abs(t), side = v * Math.PI * 2, up = Math.sin(side);
    // Dough wrapped from the middle outwards: every wrap is a soft step down.
    const wrap = Math.pow(at, 0.86) * 3.05 + 0.5 + Math.cos(side) * 0.1, f = wrap - Math.floor(wrap);
    const step = 1.16 - 0.16 * f - 0.15 * smooth(0.84, 1, f) + 0.15 * (1 - smooth(0, 0.1, f)) * -1;
    const taper = Math.pow(Math.max(0, 1 - Math.pow(at, 1.9)), 0.6);
    const r = (0.37 * taper + 0.014) * step * (1 + (noise(t * 6, Math.cos(side) * 2, up * 2) - 0.5) * 0.07);
    const angle = t * 1.42, R = 0.6, nx = Math.sin(angle), nz = Math.cos(angle), out = Math.cos(side) * r;
    const y = Math.max(up * r * 0.96, -0.16);
    const stripes = noise(t * 30, side * 1.5, 4);
    const brown = 0.2 + 0.5 * smooth(-0.2, 1, up) * (1 - f * 0.55) + (stripes - 0.5) * 0.34 + 0.34 * smooth(0.62, 1, at);
    const c = crust(brown).lerp(butter, 0.62 * smooth(0.7, 0.98, f) * (1 - smooth(0.8, 1, at)) * smooth(-0.6, 0.4, up));
    return { p: [(R + out) * nx * 1.08, y + 0.16, (R + out) * nz - 0.42], c };
  });
}

function baguette() {
  const crust = tint("#dc9a48", "#83400f"), crumb = new THREE.Color("#f7dba4"), flour = new THREE.Color("#fff4dc");
  return skin(96, 24, (u, v) => {
    const t = u * 2 - 1, side = v * Math.PI * 2, at = Math.abs(t);
    const top = Math.sin(side), lat = Math.cos(side);
    // Long diagonal cuts opened by the oven.
    const phase = t * 2.35 + lat * 0.62, d = Math.abs(phase - Math.round(phase)) / 0.5;
    const cut = (1 - smooth(0.08, 0.3, d)) * smooth(0.25, 0.75, top) * (1 - smooth(0.78, 0.92, at));
    const ear = smooth(0.16, 0.32, d) * (1 - smooth(0.34, 0.6, d)) * smooth(0.3, 0.8, top) * (1 - smooth(0.8, 0.95, at));
    const r = (0.235 * Math.pow(1 - Math.pow(at, 3.2), 0.5) + 0.008) * (1 - cut * 0.2 + ear * 0.12) * (1 + (noise(t * 9, lat * 3, top * 3) - 0.5) * 0.06);
    const c = crust(0.4 + top * 0.26 + (noise(t * 16, side * 2, 8) - 0.5) * 0.5 + ear * 0.45 + smooth(0.8, 1, at) * 0.3).lerp(crumb, cut * 0.85);
    c.lerp(flour, smooth(0.62, 0.85, noise(t * 22, side * 4, 2)) * 0.28 * smooth(0, 0.6, top));
    return { p: [lat * r, Math.max(top * r * 0.94, -0.13) + 0.13, t * 1.16], c };
  });
}

function dome(nu: number, nv: number, plan: (phi: number) => number, height: number, paint: (rho: number, phi: number, top: boolean, p: [number, number, number]) => THREE.Color, rise?: (rho: number, phi: number) => number) {
  return skin(nu, nv, (u, v) => {
    const phi = v * Math.PI * 2, top = u < 0.8;
    const rho = top ? Math.sin((u / 0.8) * Math.PI / 2) : 1 - (u - 0.8) / 0.2;
    const R = plan(phi) * rho;
    const side = Math.pow(Math.max(0, 1 - Math.pow(rho, 5)), 0.45);
    const y = top ? 0.04 + side * height * (1 + (rise?.(rho, phi) ?? 0)) : 0.04 * rho;
    const p: [number, number, number] = [Math.cos(phi) * R, y, Math.sin(phi) * R];
    return { p, c: paint(rho, phi, top, p) };
  });
}

function samsa() {
  const crust = tint("#eab04f", "#97460f");
  const plan = (phi: number) => {
    const third = (Math.PI * 2) / 3, a = ((phi - Math.PI / 2) % third + third) % third;
    const triangle = 0.36 / Math.cos(a - third / 2);
    return Math.min(triangle, 0.67) * 0.86 + 0.5 * 0.2;
  };
  const body = dome(34, 72, plan, 0.36, (rho, phi, top, p) => crust(0.22 + (top ? 0.46 * (1 - rho * rho) : 0.1) + smooth(0.82, 1, rho) * 0.34 + (noise(p[0] * 8, p[2] * 8, 1) - 0.5) * 0.55),
    (rho, phi) => (noise(Math.cos(phi) * rho * 5, Math.sin(phi) * rho * 5, 3) - 0.5) * 0.12 - 0.07 * smooth(0.8, 0.9, rho));
  const sesame = seeds(26, i => {
    const rho = Math.sqrt(hash(i, 1, 2)) * 0.34, phi = hash(i, 5, 3) * Math.PI * 2;
    return { p: [Math.cos(phi) * rho, 0.4 - rho * rho * 0.16, Math.sin(phi) * rho], tilt: (hash(i, 8, 1) - 0.5) * 0.5 };
  }, ["#fff3d2", "#fbe7b6", "#2d2722"], 0.034);
  return mergeSkins([body, ...sesame]);
}

function rye() {
  const crust = tint("#5a2c14", "#241008");
  const body = skin(44, 64, (u, v) => {
    const phi = v * Math.PI * 2, top = u < 0.82;
    const rho = top ? Math.sin((u / 0.82) * Math.PI / 2) : 1 - (u - 0.82) / 0.18;
    const c4 = Math.cos(phi), s4 = Math.sin(phi), n = 5;
    const square = Math.pow(Math.pow(Math.abs(c4), n) + Math.pow(Math.abs(s4), n), -1 / n);
    const x = c4 * square * rho * 0.47, z = s4 * square * rho * 0.8;
    const side = Math.pow(Math.max(0, 1 - Math.pow(rho, 7)), 0.34);
    const loaf = 0.36 + 0.17 * (1 - Math.pow(Math.abs(x) / 0.47, 2)) * (1 - Math.pow(Math.abs(z) / 0.8, 6));
    const crack = Math.exp(-Math.pow((x - 0.05 * Math.sin(z * 7)) / 0.035, 2)) * (1 - smooth(0.5, 0.72, Math.abs(z)));
    const y = top ? 0.03 + side * loaf - crack * 0.035 : 0.03 * rho;
    const c = crust(0.5 + (noise(x * 13, z * 13, 2) - 0.5) * 0.4 - crack * 0.5 + smooth(0.75, 1, rho) * 0.2);
    return { p: [x, y, z], c };
  });
  const coriander = seeds(30, i => {
    const x = (hash(i, 2, 7) - 0.5) * 0.46, z = (hash(i, 9, 4) - 0.5) * 0.9;
    return { p: [x, 0.385 + 0.17 * (1 - Math.pow(Math.abs(x) / 0.47, 2)), z], tilt: 0 };
  }, ["#b98245", "#9a6730", "#caa062"], 0.026);
  return mergeSkins([body, ...coriander]);
}

function cinnabon() {
  const dough = tint("#eab866", "#a3581b"), cinnamon = new THREE.Color("#5d2810"), icing = new THREE.Color("#fffaf0");
  const groove = (rho: number, phi: number) => {
    const w = rho * 3.1 - phi / (Math.PI * 2), f = w - Math.floor(w);
    return 1 - smooth(0.08, 0.3, Math.min(f, 1 - f));
  };
  const glaze = (rho: number, phi: number) => smooth(0.44, 0.54, noise(Math.cos(phi) * rho * 3.1 + 4, Math.sin(phi) * rho * 3.1 + 2, 6)) * (1 - smooth(0.82, 0.96, rho));
  return dome(46, 88, phi => 0.56 * (1 + 0.035 * Math.sin(phi * 1.5)), 0.42, (rho, phi, top, p) => {
    if (!top) return dough(0.5);
    const c = dough(0.35 + (noise(p[0] * 7, p[2] * 7, 5) - 0.5) * 0.5 + smooth(0.7, 1, rho) * 0.35);
    c.lerp(cinnamon, groove(rho, phi) * 0.85);
    return c.lerp(icing, glaze(rho, phi));
  }, (rho, phi) => 0.13 * (1 - rho) - groove(rho, phi) * 0.2 * (1 - glaze(rho, phi) * 0.75) + glaze(rho, phi) * 0.07);
}

function loaf() {
  const crust = tint("#d08a3c", "#6b310f"), crumb = new THREE.Color("#f3d39a"), flour = new THREE.Color("#fff3dc");
  // One long cut and three leaves, the way a sourdough opens in the oven.
  const cuts = (x: number, z: number) => {
    const main = Math.exp(-Math.pow((x - 0.06 * Math.sin(z * 3)) / 0.05, 2)) * (1 - smooth(0.42, 0.62, Math.abs(z)));
    let leaves = 0;
    for (const k of [-0.28, 0, 0.28]) for (const side of [-1, 1]) {
      const along = (x * side - 0.16) * 0.8 + (z - k) * 0.6, across = (x * side - 0.16) * -0.6 + (z - k) * 0.8;
      leaves = Math.max(leaves, Math.exp(-Math.pow(across / 0.03, 2)) * smooth(-0.02, 0.06, along) * (1 - smooth(0.2, 0.32, along)));
    }
    return Math.max(main, leaves * 0.85);
  };
  return dome(60, 110, phi => 0.76 * (1 + 0.02 * Math.sin(phi * 3)), 0.6, (rho, phi, top, p) => {
    if (!top) return crust(0.7);
    const cut = cuts(p[0], p[2]);
    const c = crust(0.42 + (noise(p[0] * 8, p[2] * 8, 3) - 0.5) * 0.7 + smooth(0.6, 1, rho) * 0.25);
    c.lerp(flour, smooth(0.4, 0.8, noise(p[0] * 13 + 3, p[2] * 13, 9)) * 0.34 * (1 - smooth(0.55, 1, rho)) * (1 - cut));
    return c.lerp(crumb, cut * 0.8);
  }, (rho, phi) => {
    const x = Math.cos(phi) * rho * 0.76, z = Math.sin(phi) * rho * 0.76;
    return -0.1 * rho * rho - cuts(x, z) * 0.085 + (noise(x * 9, z * 9, 1) - 0.5) * 0.03;
  });
}

function baursak() {
  const crust = tint("#eab04c", "#9a4d12");
  return skin(40, 48, (u, v) => {
    // A puffed square pillow fried on both sides, with a pale waist.
    const theta = u * Math.PI, phi = v * Math.PI * 2, c = Math.cos(phi), s = Math.sin(phi);
    const square = Math.pow(Math.pow(Math.abs(c), 3.4) + Math.pow(Math.abs(s), 3.4), -1 / 3.4);
    const ring = Math.pow(Math.sin(theta), 0.8), up = Math.cos(theta);
    const bump = 1 + (noise(c * 2 + 3, up * 2.4, s * 2) - 0.5) * 0.2;
    const x = c * square * ring * 0.35 * bump, z = s * square * ring * 0.35 * bump;
    const waist = 1 - smooth(0.05, 0.4, Math.abs(up));
    return { p: [x, 0.26 + up * 0.27 * bump, z], c: crust(0.5 + (noise(x * 10, up * 5, z * 10) - 0.5) * 0.8 - waist * 0.5) };
  });
}

function mergeSkins(parts: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(parts, false);
  parts.forEach(part => part.dispose());
  return merged;
}

const builders: Record<PastryKind, () => THREE.BufferGeometry> = { baguette, croissant, samsa, rye, cinnabon, loaf, baursak };

export function pastryGeometry(kind: PastryKind, density = 1) {
  detail = density;
  try { return builders[kind](); } finally { detail = 1; }
}

export type Slot = { x: number; z: number; turn: number };

/** Rows that fit `count` pieces on the tray as large as possible. Every piece gets its own place. */
export function layoutTray(count: number, kind: PastryKind, width: number, depth: number, maxScale = 1.25) {
  const [w, d] = FOOTPRINT[kind];
  if (count <= 0) return { scale: maxScale, slots: [] as Slot[] };
  let best = { scale: 0, cols: 1 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const scale = Math.min(width / (cols * w), depth / (rows * d), maxScale);
    if (scale > best.scale + 1e-6) best = { scale, cols };
  }
  const rows = Math.ceil(count / best.cols);
  const stepX = Math.min(width / best.cols, w * best.scale * 1.18), stepZ = Math.min(depth / rows, d * best.scale * 1.18);
  const slots = Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / best.cols), inRow = Math.min(best.cols, count - row * best.cols), col = i - row * best.cols;
    return {
      x: (col - (inRow - 1) / 2) * stepX + (hash(i, 1, 9) - 0.5) * stepX * 0.07,
      z: (row - (rows - 1) / 2) * stepZ + (hash(i, 4, 9) - 0.5) * stepZ * 0.07,
      turn: (hash(i, 7, 9) - 0.5) * (kind === "cinnabon" ? 6 : kind === "baguette" ? 0.12 : 0.36),
    };
  });
  return { scale: best.scale * 0.97, slots };
}
