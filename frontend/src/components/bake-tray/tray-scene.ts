import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { layoutTray, pastryGeometry, type PastryKind, type Slot } from "./pastry";

const BAG_SIZE = 1.45;
const TRAY_W = 6.9, TRAY_D = 4.7, INNER_W = 6.0, INNER_D = 3.9;
const BAG = new THREE.Vector3(-0.55, 0, 2.15);
const MAX_PIECES = 90;

type Piece = {
  slot: Slot; scale: number;
  x: number; z: number; y: number; turn: number; tumble: number; size: number;
  state: "wait" | "fall" | "rest" | "sold" | "hop" | "bagged" | "gone";
  at: number; velocity: number; squash: number; lift: number; seat: number;
};

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 4);
const approach = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void, color = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function roundedRect(width: number, depth: number, radius: number) {
  const x = width / 2, y = depth / 2, shape = new THREE.Shape();
  shape.moveTo(-x + radius, -y); shape.lineTo(x - radius, -y); shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius); shape.quadraticCurveTo(x, y, x - radius, y); shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius); shape.lineTo(-x, -y + radius); shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  return shape;
}

/** The evening tray: exactly as many pieces as the plan says. Draws only while something moves. */
export class TrayScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(27, 1, 1, 60);
  private root = new THREE.Group();
  private bag = new THREE.Group();
  private sun: THREE.DirectionalLight; private sky: THREE.HemisphereLight; private lamp: THREE.SpotLight;
  private glow = new THREE.DirectionalLight("#ffe9c9", 0);
  private bump: THREE.Texture;
  private meshes = new Map<PastryKind, THREE.InstancedMesh>();
  private pieces: Piece[] = [];
  private kind: PastryKind = "croissant";
  private queued: { kind: PastryKind; count: number } | null = null;
  private clearing = false;
  private time = 0; private last = 0; private frame = 0; private running = false; private visible = true; private disposed = false;
  private pointer = new THREE.Vector2(); private tilt = new THREE.Vector2();
  private night = 0; private nightTarget = 0; private bagSquash = 0; private bagShow = 0; private bagTarget = 0;
  private hover = -1; private dummy = new THREE.Object3D(); private ray = new THREE.Raycaster();
  private distance = 17; private framing = { x: 0, y: 0 };
  onLand?: () => void;
  private compiled = false;
  private scroll = 0; private scrollTarget = 0;

  constructor(private canvas: HTMLCanvasElement, private options: { reduced: boolean; light: boolean }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.light ? 1.4 : 1.8));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.96;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.sky = new THREE.HemisphereLight("#fff8e8", "#b9a27a", 0.9);
    this.sun = new THREE.DirectionalLight("#fff0d2", 3.1);
    this.sun.position.set(-7, 7.6, 1.6); this.sun.castShadow = true;
    const size = options.light ? 1024 : 2048;
    this.sun.shadow.mapSize.set(size, size); this.sun.shadow.radius = 5; this.sun.shadow.normalBias = 0.025;
    Object.assign(this.sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -6, near: 1, far: 22 });
    this.lamp = new THREE.SpotLight("#ffe4bd", 0, 22, 0.62, 0.8, 1.2);
    this.lamp.position.set(1.4, 8.5, -1.5); this.lamp.target.position.set(0.3, 0, 0.4);
    this.glow.position.set(-2, 4, 12);
    this.scene.add(this.glow, this.sky, this.sun, this.lamp, this.lamp.target, this.root);

    this.bump = canvasTexture(256, 256, context => {
      const image = context.createImageData(256, 256);
      for (let i = 0; i < image.data.length; i += 4) { const v = 120 + Math.random() * 135; image.data.set([v, v, v, 255], i); }
      context.putImageData(image, 0, 0); context.filter = "blur(1.4px)"; context.drawImage(context.canvas, 0, 0);
    }, false);
    this.bump.wrapS = this.bump.wrapT = THREE.RepeatWrapping;
    this.buildTray(); this.buildBag();
  }

  /** Compile shaders off the main path, so the page stays responsive while the tray gets ready. */
  async prepare(kind: PastryKind) {
    this.meshFor(kind).count = 1;
    await new Promise(resolve => setTimeout(resolve));
    await this.renderer.compileAsync(this.scene, this.camera);
    this.compiled = true;
  }

  private buildTray() {
    const metal = new THREE.MeshStandardMaterial({ color: "#26332d", metalness: 0.72, roughness: 0.38 });
    const base = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(TRAY_W, TRAY_D, 0.42), { depth: 0.05, bevelEnabled: false, curveSegments: 10 }), metal);
    base.rotation.x = -Math.PI / 2; base.position.y = 0.02;
    const rimShape = roundedRect(TRAY_W + 0.16, TRAY_D + 0.16, 0.48);
    rimShape.holes.push(new THREE.Path(roundedRect(TRAY_W - 0.1, TRAY_D - 0.1, 0.38).getPoints(10)));
    const rim = new THREE.Mesh(new THREE.ExtrudeGeometry(rimShape, { depth: 0.2, bevelEnabled: true, bevelSize: 0.045, bevelThickness: 0.045, bevelSegments: 4, curveSegments: 12 }), metal);
    rim.rotation.x = -Math.PI / 2; rim.position.y = 0.05;

    const sheet = new THREE.PlaneGeometry(INNER_W + 0.5, INNER_D + 0.45, 60, 40);
    sheet.rotateX(-Math.PI / 2);
    const p = sheet.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), ex = Math.abs(x) / (INNER_W / 2 + 0.25), ez = Math.abs(z) / (INNER_D / 2 + 0.225);
      const corner = Math.max(0, ex * ez - 0.8) * 0.9;
      p.setXYZ(i, x, 0.085 + corner * corner * 8 + Math.sin(x * 5.1 + z * 2.3) * 0.004 + Math.sin(z * 7.7 - x * 1.9) * 0.004, z);
    }
    sheet.computeVertexNormals();
    const paper = new THREE.Mesh(sheet, new THREE.MeshStandardMaterial({ color: "#f3e6c9", roughness: 0.85, side: THREE.DoubleSide, bumpMap: this.bump, bumpScale: 0.5 }));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: "#0b241b", opacity: 0.42 }));
    floor.rotation.x = -Math.PI / 2;
    [base, rim, paper].forEach(mesh => { mesh.castShadow = mesh !== paper; mesh.receiveShadow = true; });
    floor.receiveShadow = true;
    this.root.add(base, rim, paper, floor);
  }

  private buildBag() {
    const w = 0.78, d = 0.5, h = 1.9;
    const kraft = canvasTexture(400, 486, context => {
      context.fillStyle = "#cf9f63"; context.fillRect(0, 0, 400, 486); context.save();
      for (let i = 0; i < 900; i++) { context.fillStyle = `rgba(${i % 2 ? "90,55,20" : "255,226,170"},.07)`; context.fillRect(Math.random() * 400, Math.random() * 486, 2 + Math.random() * 14, 1); }
      context.translate(72, -14); context.fillStyle = "#123c2f"; context.beginPath(); context.roundRect(38, 190, 180, 180, 46); context.fill();
      context.strokeStyle = "#c7f36b"; context.lineWidth = 12; context.lineCap = "round";
      context.beginPath(); context.arc(128, 278, 48, 0, Math.PI); context.stroke();
      context.fillStyle = "#c7f36b"; context.beginPath(); context.ellipse(106, 258, 15, 27, -0.6, 0, 7); context.fill();
      context.fillStyle = "#f7f7f2"; context.beginPath(); context.ellipse(150, 246, 15, 27, 0.6, 0, 7); context.fill();
      context.fillStyle = "#123c2f"; context.font = "700 52px 'Geologica Variable', sans-serif"; context.textAlign = "center"; context.fillText("Save", 128, 436); context.restore();
    });
    const plain = new THREE.MeshStandardMaterial({ color: "#c7965a", roughness: 0.92, side: THREE.DoubleSide });
    const front = new THREE.MeshStandardMaterial({ map: kraft, roughness: 0.9, side: THREE.DoubleSide });
    const wall = (width: number, fold: number) => {
      const geometry = new THREE.PlaneGeometry(width, h, 16, 12), p = geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) / (width / 2), v = (p.getY(i) + h / 2) / h;
        p.setY(i, p.getY(i) + h / 2 + (v === 1 ? (Math.round((u + 1) * 8) % 2 ? 0.035 : -0.02) : 0));
        p.setZ(i, (1 - Math.abs(u)) * fold * v + Math.sin(v * 9 + u * 3) * 0.02 * (1 - u * u));
      }
      geometry.computeVertexNormals();
      return geometry;
    };
    const faces: [THREE.BufferGeometry, THREE.Material, number, number, number][] = [
      [wall(w * 2, 0.07), front, 0, d, 0], [wall(w * 2, 0.07), plain, 0, -d, Math.PI],
      [wall(d * 2, -0.14), plain, w, 0, Math.PI / 2], [wall(d * 2, -0.14), plain, -w, 0, -Math.PI / 2],
    ];
    for (const [geometry, material, x, z, turn] of faces) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, 0, z); mesh.rotation.y = turn; mesh.castShadow = mesh.receiveShadow = true;
      this.bag.add(mesh);
    }
    this.bag.position.copy(BAG); this.bag.rotation.y = -0.3; this.bag.scale.setScalar(0.0001);
    this.root.add(this.bag);
  }

  private meshFor(kind: PastryKind) {
    let mesh = this.meshes.get(kind);
    if (!mesh) {
      const material = new THREE.MeshPhysicalMaterial({
        vertexColors: true, roughness: kind === "rye" ? 0.86 : 0.62, bumpMap: this.bump, bumpScale: kind === "croissant" ? 0.9 : 1.6,
        clearcoat: kind === "croissant" || kind === "samsa" ? 0.22 : 0.05, clearcoatRoughness: 0.55, envMapIntensity: 0.6,
      });
      mesh = new THREE.InstancedMesh(pastryGeometry(kind), material, MAX_PIECES);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0;
      this.meshes.set(kind, mesh); this.root.add(mesh);
    }
    return mesh;
  }

  /** Put exactly `count` pieces of one product on the tray. */
  show(kind: PastryKind, count: number) {
    count = Math.min(count, MAX_PIECES);
    this.hover = -1;
    const evening = this.pieces.some(piece => piece.state === "sold" || piece.state === "hop" || piece.state === "bagged" || piece.state === "gone");
    if (kind === this.kind && this.pieces.length && !evening && !this.clearing) { this.change(count); this.wake(); return; }
    if (this.options.reduced || !this.pieces.length || evening) { this.fill(kind, count, true); this.wake(); return; }
    // Another product: lift the old batch off first, then drop the new one.
    this.queued = { kind, count }; this.clearing = true;
    this.pieces.forEach(piece => { piece.state = "sold"; piece.at = this.time + Math.abs(piece.slot.x) * 0.012; });
    this.wake();
  }

  private fill(kind: PastryKind, count: number, drop: boolean) {
    this.meshes.forEach((mesh, key) => { if (key !== kind) mesh.count = 0; });
    this.kind = kind; this.clearing = false; this.queued = null;
    const { scale, slots } = layoutTray(count, kind, INNER_W, INNER_D);
    this.pieces = slots.map(slot => this.piece(slot, scale, drop));
    this.meshFor(kind);
  }

  private piece(slot: Slot, scale: number, drop: boolean): Piece {
    const still = this.options.reduced || !drop;
    // The wave starts at the back left corner, gaps shrink towards the end.
    const order = (slot.x + INNER_W / 2) / INNER_W * 0.6 + (slot.z + INNER_D / 2) / INNER_D * 0.4;
    return { slot, scale, x: slot.x, z: slot.z, y: still ? 0 : 5.2, turn: slot.turn, tumble: still ? 0 : (slot.turn > 0 ? 1 : -1) * 0.9, size: scale,
      state: still ? "rest" : "wait", at: this.time + Math.pow(order, 0.72) * 0.62, velocity: 0, squash: 0, lift: 0, seat: 0 };
  }

  private change(count: number) {
    const { scale, slots } = layoutTray(count, this.kind, INNER_W, INNER_D);
    const kept = this.pieces.filter(piece => piece.state !== "gone");
    const next = slots.map((slot, i) => {
      const old = kept[i];
      if (!old) return this.piece(slot, scale, true);
      old.slot = slot; old.scale = scale;
      if (this.options.reduced) Object.assign(old, { x: slot.x, z: slot.z, turn: slot.turn, size: scale });
      return old;
    });
    const extra = kept.slice(slots.length);
    if (!this.options.reduced) extra.forEach((piece, i) => { piece.state = "sold"; piece.at = this.time + i * 0.03; next.push(piece); });
    this.pieces = next.slice(0, MAX_PIECES);
  }

  /** Close the day: buyers take everything but `left` pieces, those hop into the Save bag. */
  evening(left: number) {
    this.nightTarget = 1; this.bagTarget = 1;
    const active = this.pieces.filter(piece => piece.state !== "gone" && piece.state !== "bagged");
    // Keep the pieces closest to the bag, so the hop is short and easy to follow.
    const ordered = [...active].sort((a, b) => (b.slot.x + b.slot.z) - (a.slot.x + a.slot.z));
    ordered.forEach((piece, i) => {
      if (this.options.reduced) { piece.state = i < left ? "bagged" : "gone"; piece.seat = i; return; }
      if (piece.state !== "rest") Object.assign(piece, { x: piece.slot.x, z: piece.slot.z, y: 0, tumble: 0 });
      if (i < left) { piece.state = "hop"; piece.seat = i; piece.at = this.time + 1.55 + i * 0.26; }
      else { piece.state = "sold"; piece.at = this.time + 0.15 + (1 - Math.pow(1 - (i - left) / Math.max(1, ordered.length - left), 1.5)) * 0.95; }
    });
    if (this.options.reduced) { this.night = 1; this.bagShow = 1; this.onLand?.(); }
    this.wake();
  }

  morning() {
    this.nightTarget = 0; this.bagTarget = 0;
    if (this.options.reduced) { this.night = 0; this.bagShow = 0; }
    this.wake();
  }

  setPointer(x: number, y: number, over: boolean) {
    this.pointer.set(x, y);
    let next = -1;
    if (over && !this.options.reduced) {
      this.ray.setFromCamera(this.pointer, this.camera);
      const hit = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.25), new THREE.Vector3());
      if (hit) {
        this.root.worldToLocal(hit);
        let best = 0.75;
        this.pieces.forEach((piece, i) => {
          const distance = Math.hypot(hit.x - piece.x, hit.z - piece.z);
          if (piece.state === "rest" && distance < best * Math.max(0.6, piece.scale)) { best = distance; next = i; }
        });
      }
    }
    this.hover = next; this.wake();
    return next >= 0;
  }

  /** A tap makes the piece under the pointer jump. */
  poke() {
    const piece = this.pieces[this.hover];
    if (piece?.state === "rest") { piece.state = "fall"; piece.velocity = 4.6; piece.tumble = 0.001; this.wake(); }
  }

  /** 0 at the top of the page, 1 when the first screen is about to leave: the camera walks around the tray. */
  setScroll(progress: number) { if (Math.abs(progress - this.scrollTarget) > 0.0005) { this.scrollTarget = progress; this.wake(); } }

  resize(width: number, height: number) {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const narrow = width / height < 1.15;
    this.distance = narrow ? 17 : 19.2;
    this.framing = narrow ? { x: 0.1, y: 0 } : { x: 0.35, y: 0.75 };
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  setVisible(visible: boolean) { this.visible = visible; if (visible) this.wake(); }

  private wake() {
    if (this.running || !this.visible || this.disposed || !this.compiled) return;
    this.running = true; this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    const dt = Math.min(0.034, (now - this.last) / 1000);
    this.last = now; this.time += dt;
    const moving = this.step(dt);
    this.renderer.render(this.scene, this.camera);
    if (moving && this.visible && !this.disposed) this.frame = requestAnimationFrame(this.tick);
    else this.running = false;
  };

  private step(dt: number) {
    let moving = false;
    const mesh = this.meshFor(this.kind);
    this.pieces.forEach((piece, i) => {
      const since = this.time - piece.at;
      if (piece.state === "wait") { moving = true; if (since >= 0) { piece.state = "fall"; piece.velocity = -2.5; } }
      if (piece.state === "fall") {
        moving = true;
        piece.velocity -= 26 * dt; piece.y += piece.velocity * dt;
        piece.tumble = approach(piece.tumble, 0, 7, dt);
        if (piece.y <= 0) {
          piece.y = 0;
          piece.squash = Math.min(0.3, Math.abs(piece.velocity) * 0.026);
          if (Math.abs(piece.velocity) > 3) piece.velocity *= -0.2;
          else { piece.state = "rest"; piece.velocity = 0; piece.tumble = 0; }
        }
      }
      if (piece.state === "sold" && since >= 0) {
        const t = ease(since / 0.34);
        piece.y = t * 1.5; piece.size = piece.scale * (1 - t); piece.tumble = t * 0.35;
        if (since >= 0.34) piece.state = "gone";
      }
      if (piece.state === "hop" && since >= 0) {
        const t = Math.min(1, since / 0.62), target = 1.62 * BAG_SIZE;
        piece.x = piece.slot.x + (BAG.x - piece.slot.x) * t; piece.z = piece.slot.z + (BAG.z - piece.slot.z) * t;
        piece.y = 1.7 * 4 * t * (1 - t) + t * target; piece.tumble = t * Math.PI * 2 + t * 1.15;
        if (t >= 1) { piece.state = "bagged"; this.bagSquash = 1; this.onLand?.(); }
      }
      if (piece.state === "bagged") {
        // The leftover stays in sight, peeking out of the bag.
        const spread = (piece.seat % 3 - 1) * 0.6;
        piece.x = BAG.x + (piece.seat ? spread : 0) * Math.cos(-0.3); piece.z = BAG.z + (piece.seat % 2 ? 0.12 : -0.08); piece.y = 1.6 * BAG_SIZE - this.bagSquash * 0.16;
        piece.turn = 0.25 * (piece.seat % 2 ? -1 : 1); piece.tumble = 1.15 + spread * 0.5; piece.size = Math.min(piece.scale, 1.15) * this.bagShow;
      }
      if (piece.state === "sold" || piece.state === "hop") moving = true;
      if (piece.state === "rest") {
        const lift = i === this.hover ? 0.22 : 0;
        piece.lift = approach(piece.lift, lift, 16, dt);
        piece.x = approach(piece.x, piece.slot.x, 11, dt); piece.z = approach(piece.z, piece.slot.z, 11, dt);
        piece.turn = approach(piece.turn, piece.slot.turn, 11, dt); piece.size = approach(piece.size, piece.scale, 11, dt);
        if (Math.abs(piece.lift - lift) > 0.002 || Math.abs(piece.x - piece.slot.x) > 0.002 || Math.abs(piece.z - piece.slot.z) > 0.002 || Math.abs(piece.size - piece.scale) > 0.002) moving = true;
      }
      if (piece.squash > 0.002) { piece.squash = approach(piece.squash, 0, 13, dt); moving = true; } else piece.squash = 0;

      const size = piece.state === "gone" || piece.state === "wait" ? 0.00001 : Math.max(0.00001, piece.size);
      this.dummy.position.set(piece.x, 0.09 + piece.y + piece.lift, piece.z);
      this.dummy.rotation.set(piece.tumble * 0.7, piece.turn + piece.tumble * 0.5, piece.tumble);
      this.dummy.scale.set(size * (1 + piece.squash * 0.5), size * (1 - piece.squash), size * (1 + piece.squash * 0.5));
      this.dummy.updateMatrix(); mesh.setMatrixAt(i, this.dummy.matrix);
    });
    mesh.count = this.pieces.length; mesh.instanceMatrix.needsUpdate = true;
    if (this.clearing && this.queued && this.pieces.every(piece => piece.state === "gone")) { const { kind, count } = this.queued; this.fill(kind, count, true); moving = true; }

    this.night = approach(this.night, this.nightTarget, 4.2, dt);
    this.bagShow = approach(this.bagShow, this.bagTarget, this.bagTarget ? 9 : 14, dt);
    this.bagSquash = approach(this.bagSquash, 0, 10, dt);
    if (Math.abs(this.night - this.nightTarget) > 0.003 || Math.abs(this.bagShow - this.bagTarget) > 0.003 || this.bagSquash > 0.004) moving = true;
    const n = this.night, show = Math.max(0.0001, this.bagShow) * BAG_SIZE;
    this.glow.intensity = 1.25 * n;
    this.sun.intensity = 2.9 - 2.6 * n; this.sky.intensity = 0.5 - 0.36 * n; this.lamp.intensity = 74 * n;
    this.scene.environmentIntensity = 0.42 - 0.27 * n;
    this.lamp.castShadow = false;
    this.bag.scale.set(show * (1 + this.bagSquash * 0.06), show * (1 - this.bagSquash * 0.1), show * (1 + this.bagSquash * 0.06));
    this.bag.visible = this.bagShow > 0.01;

    const reach = this.options.reduced ? 0 : 1;
    this.tilt.x = approach(this.tilt.x, this.pointer.x * 0.16 * reach, 5, dt); this.tilt.y = approach(this.tilt.y, this.pointer.y * 0.07 * reach, 5, dt);
    if (Math.abs(this.tilt.x - this.pointer.x * 0.16 * reach) > 0.0008 || Math.abs(this.tilt.y - this.pointer.y * 0.07 * reach) > 0.0008) moving = true;
    // In the evening the camera leans in to the bag, where the story ends.
    this.scroll = approach(this.scroll, this.scrollTarget, 9, dt);
    if (Math.abs(this.scroll - this.scrollTarget) > 0.0008) moving = true;
    const close = THREE.MathUtils.smoothstep(this.night, 0, 1), reachBag = this.distance * (1 - 0.04 * close - 0.1 * this.scroll);
    const yaw = -0.3 + 0.1 * close + 0.42 * this.scroll + this.tilt.x, pitch = 0.82 - 0.2 * close - 0.08 * this.scroll + this.tilt.y;
    this.camera.position.set(Math.sin(yaw) * Math.cos(pitch) * reachBag, Math.sin(pitch) * reachBag, Math.cos(yaw) * Math.cos(pitch) * reachBag);
    this.camera.lookAt(this.framing.x + 0.25 * close, this.framing.y + 0.35 * close, 0.1 + 0.7 * close);
    return moving;
  }

  /** True once nothing on the tray is moving. Used by tests and the poster script. */
  get idle() { return !this.running; }

  dispose() {
    this.disposed = true; cancelAnimationFrame(this.frame);
    this.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => material.dispose());
    });
    this.bump.dispose(); this.scene.environment?.dispose(); this.renderer.dispose();
  }
}
