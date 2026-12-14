import { formatInteger } from './format';
import { RIVER_PLANE, type RiverCapKind, type RiverLayout, type RiverNodeKind, type RiverTubeKind } from './coin-river';
import { mixColor, type Rgb, type ScenePalette } from './template-scene';

// An account's coins drawn in 3D on a 2D canvas: the txs and coins below the
// plane of the top, the plane with the coins that reach it, then those of the
// pool above it, each of the two from the farthest slice to the nearest. The
// depth of a slice is level distance, so that a tx and the coins of its
// column are in one slice, the coins drawn first. As the account changes, each tx glides from where it was to where
// it is, a tx confirmed sinking through the plane, its coins with it; a new
// tx drops in, and what left the account fades where it was.

const NEAR = 0.02;
const CLOSEST = 0.3;
const SLICES = 96;
// Tube widths in pixels are powers of the square root of two.
const WIDTHS = 12;
const DIM = 0.16;
const PULSE = 2_000;
const GLIDE = 1_600;
// The share of the glide over which what left fades and the caps appear.
const FADE = 0.5;
// The height a new tx drops from.
const DROP = 3;
// The least rise of a tube as it leaves or joins its column.
const BEND = 0.8;
const LEAN = 0.35;
// The least radius in pixels of a tx drawn with an edge.
const EDGED = 2.5;

const SKY: Rgb = [125, 211, 252];
const EMERALD: Rgb = [110, 231, 183];
const VIOLET: Rgb = [196, 181, 253];
const AMBER: Rgb = [252, 211, 77];
const ORANGE: Rgb = [251, 146, 60];

const NODE_KINDS: readonly RiverNodeKind[] = ['mined', 'received', 'sent', 'moved', 'pending', 'conflicting', 'rival', 'end'];
const TUBE_KINDS: readonly RiverTubeKind[] = ['spent', 'unspent', 'pending', 'conflicting', 'outside'];
const TUBE_STYLES = TUBE_KINDS.length * 2 * WIDTHS;
const NODE_STYLES = NODE_KINDS.length * 2;
const SKIP = 0xffff;

interface Camera {
  azimuth: number;
  elevation: number;
  distance: number;
  x: number;
  y: number;
  z: number;
}

interface Drag {
  x: number;
  y: number;
  startX: number;
  startY: number;
  pan: boolean;
  moved: boolean;
}

const tubeKey = (from: number, coin: number, to: number) => `${String(from)}:${String(coin)}:${String(to)}`;

// A layout and where its nodes and tubes are drawn: where the layout rests
// them, or on the way there from where they were.
class Stage {
  // Three of each node, and of each tube its start, column and end.
  readonly restPos: Float32Array;
  readonly restTube: Float32Array;
  pos: Float32Array;
  tube: Float32Array;
  fromPos: Float32Array | null = null;
  fromTube: Float32Array | null = null;
  readonly screenX: Float32Array;
  readonly screenY: Float32Array;
  readonly screenR: Float32Array;
  readonly scales: Float32Array;
  readonly nodeKeys: Uint16Array;
  readonly nodeOrder: Uint32Array;
  readonly nodeDim: Uint8Array;
  readonly tubeDepths: Float32Array;
  readonly tubeScales: Float32Array;
  readonly tubeKeys: Uint16Array;
  readonly tubeOrder: Uint32Array;
  readonly tubeDim: Uint8Array;
  // What the layout says of each node and tube, as drawn each frame.
  readonly nodeDepths: Float32Array;
  readonly nodeKinds: Uint8Array;
  readonly nodeRadii: Float32Array;
  readonly tubeKinds: Uint8Array;
  readonly tubeRadii: Float32Array;
  readonly tubeStraight: Uint8Array;
  // The tx of each hash.
  readonly txs = new Map<string, number>();
  private found: Map<string, number> | null = null;

  constructor(readonly layout: RiverLayout) {
    const nodes = layout.nodes.length;
    const tubes = layout.tubes.length;
    this.restPos = new Float32Array(3 * nodes);
    layout.nodes.forEach((node, index) => {
      this.restPos.set([node.x, node.y, node.z], 3 * index);
    });
    this.restTube = new Float32Array(8 * tubes);
    layout.tubes.forEach((tube, index) => {
      this.restTube.set([tube.ax, tube.ay, tube.az, tube.cx, tube.cz, tube.bx, tube.by, tube.bz], 8 * index);
    });
    this.pos = this.restPos;
    this.tube = this.restTube;
    this.screenX = new Float32Array(nodes);
    this.screenY = new Float32Array(nodes);
    this.screenR = new Float32Array(nodes);
    this.scales = new Float32Array(nodes);
    this.nodeKeys = new Uint16Array(nodes);
    this.nodeOrder = new Uint32Array(nodes);
    this.nodeDim = new Uint8Array(nodes);
    this.tubeDepths = new Float32Array(tubes);
    this.tubeScales = new Float32Array(tubes);
    this.tubeKeys = new Uint16Array(tubes);
    this.tubeOrder = new Uint32Array(tubes);
    this.tubeDim = new Uint8Array(tubes);
    this.nodeDepths = new Float32Array(nodes);
    this.nodeKinds = Uint8Array.from(layout.nodes, (node) => NODE_KINDS.indexOf(node.kind));
    this.nodeRadii = Float32Array.from(layout.nodes, (node) => node.radius);
    this.tubeKinds = Uint8Array.from(layout.tubes, (tube) => TUBE_KINDS.indexOf(tube.kind));
    this.tubeRadii = Float32Array.from(layout.tubes, (tube) => tube.radius);
    this.tubeStraight = Uint8Array.from(layout.tubes, (tube) => (tube.straight ? 1 : 0));
  }

  // The tube of what it is.
  tubeOf(from: number, coin: number, to: number): number | undefined {
    if (!this.found) {
      this.found = new Map();
      this.layout.tubes.forEach((tube, index) => this.found?.set(tubeKey(tube.from, tube.coin, tube.to), index));
    }
    return this.found.get(tubeKey(from, coin, to));
  }

  // Starts the way from where its nodes and tubes were.
  leave(fromPos: Float32Array, fromTube: Float32Array): void {
    this.fromPos = fromPos;
    this.fromTube = fromTube;
    this.pos = Float32Array.from(fromPos);
    this.tube = Float32Array.from(fromTube);
  }

  // Puts its nodes and tubes a share of the way.
  move(share: number): void {
    const { fromPos, fromTube, restPos, restTube, pos, tube } = this;
    if (!fromPos || !fromTube) return;
    for (let at = 0; at < pos.length; at++) pos[at] = fromPos[at] + (restPos[at] - fromPos[at]) * share;
    for (let at = 0; at < tube.length; at++) tube[at] = fromTube[at] + (restTube[at] - fromTube[at]) * share;
  }

  rest(): void {
    this.fromPos = null;
    this.fromTube = null;
    this.pos = this.restPos;
    this.tube = this.restTube;
  }
}

const rgba = (color: Rgb, alpha: number) =>
  `rgba(${String(color[0])},${String(color[1])},${String(color[2])},${String(alpha)})`;

export class CoinRiverScene {
  private readonly context: CanvasRenderingContext2D;
  private readonly observer: ResizeObserver;
  private stage: Stage | null = null;
  // What left the account with the last layout, fading.
  private ghost: Stage | null = null;
  // When the last layout came, while its txs glide.
  private moved = 0;
  private fade = 1;
  private shown = 1;
  private camera: Camera = { azimuth: -0.6, elevation: 0.35, distance: 30, x: 0, y: 0, z: 0 };
  private reach = 30;
  // The eye, its forward, right and up, the focal length and the screen
  // center, as last drawn.
  private lens: number[] = [];
  private readonly tubeRuns = new Uint32Array(SLICES * TUBE_STYLES + 1);
  private readonly nodeRuns = new Uint32Array(SLICES * NODE_STYLES + 1);
  private readonly bend = new Float32Array(16);
  private bent = 0;
  private readonly point = [0, 0];
  // The scene without its marks, kept while only the marks change.
  private readonly still = document.createElement('canvas');
  private kept = false;
  private stale = true;
  private lit: ReadonlySet<number> | null = null;
  private selected = -1;
  private hover = -1;
  // The nodes of the txs new with the last layout, and when it came.
  private born: number[] = [];
  private began = 0;
  private drag: Drag | null = null;
  private touches = new Map<number, [number, number]>();
  private frame = 0;
  private ratio = 1;
  private palette: ScenePalette = {
    surface: [31, 33, 28],
    accent: [255, 160, 34],
    text: [237, 237, 237],
    muted: [207, 207, 207],
    font: 'sans-serif',
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    // The tx clicked, or -1 for a click on free space.
    private readonly onSelect: (tx: number) => void,
    // The label of a tx under the pointer.
    private readonly describe: (tx: number) => string,
    private readonly animate: boolean
  ) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable.');
    this.context = context;
    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('pointerup', this.pointerUp);
    canvas.addEventListener('pointercancel', this.pointerCancel);
    canvas.addEventListener('pointerleave', this.pointerLeave);
    canvas.addEventListener('contextmenu', this.contextMenu);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('keydown', this.keyDown);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
    this.resize();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.canvas.removeEventListener('pointerdown', this.pointerDown);
    this.canvas.removeEventListener('pointermove', this.pointerMove);
    this.canvas.removeEventListener('pointerup', this.pointerUp);
    this.canvas.removeEventListener('pointercancel', this.pointerCancel);
    this.canvas.removeEventListener('pointerleave', this.pointerLeave);
    this.canvas.removeEventListener('contextmenu', this.contextMenu);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('keydown', this.keyDown);
  }

  // The account's layout and the hash of each of its txs, which glide there
  // from where the last layout had them.
  setLayout(layout: RiverLayout, hash: (tx: number) => string): void {
    const before = this.stage;
    const stage = new Stage(layout);
    for (const node of layout.nodes) if (node.tx >= 0 && node.kind !== 'end') stage.txs.set(hash(node.tx), node.tx);
    this.stage = stage;
    this.hover = -1;
    this.born = [];
    this.ghost = null;
    this.moved = 0;
    this.began = 0;
    this.reach = Math.max(9, 1.45 * (layout.ceiling - layout.bottom), 2 * layout.halfX + 2 * layout.halfZ);
    if (!before) this.camera = this.home();
    else if (this.animate) this.change(before, stage);
    this.shade();
    this.request();
  }

  // Starts the nodes and tubes of a stage from where those of the last were,
  // a new tx from above, and leaves what is in the last only as the ghost.
  private change(before: Stage, stage: Stage): void {
    const { layout } = stage;
    const old = before.layout;
    const was = new Int32Array(layout.nodeOf.length).fill(-1);
    const kept = new Uint8Array(old.nodeOf.length);
    for (const [text, tx] of stage.txs) {
      const known = before.txs.get(text);
      if (known === undefined) continue;
      was[tx] = known;
      kept[known] = 1;
    }

    const fromPos = Float32Array.from(stage.restPos);
    const isTx = (node: RiverLayout['nodes'][number]) => node.tx >= 0 && node.kind !== 'end';
    layout.nodes.forEach((node, index) => {
      if (!isTx(node)) return;
      const known = was[node.tx] < 0 ? -1 : old.nodeOf[was[node.tx]];
      if (known >= 0) fromPos.set(before.pos.subarray(3 * known, 3 * known + 3), 3 * index);
      else {
        fromPos[3 * index + 1] += DROP;
        this.born.push(index);
      }
    });
    // How far the node of a tx starts from its rest, on an axis.
    const shift = (tx: number, axis: number) => {
      const node = tx < 0 ? -1 : layout.nodeOf[tx];
      return node < 0 ? 0 : fromPos[3 * node + axis] - stage.restPos[3 * node + axis];
    };
    layout.nodes.forEach((node, index) => {
      if (isTx(node)) return;
      const owner = node.kind === 'end' ? node.tx : (node.rivals?.[0] ?? -1);
      for (let axis = 0; axis < 3; axis++) fromPos[3 * index + axis] += shift(owner, axis);
    });

    const fromTube = Float32Array.from(stage.restTube);
    const matched = new Uint8Array(old.tubes.length);
    layout.tubes.forEach((tube, index) => {
      const from = tube.from < 0 ? -1 : was[tube.from];
      const to = tube.to < 0 ? tube.to : was[tube.to];
      const known = from < 0 || (tube.to >= 0 && to < 0) ? undefined : before.tubeOf(from, tube.coin, to);
      if (known !== undefined) {
        fromTube.set(before.tube.subarray(8 * known, 8 * known + 8), 8 * index);
        matched[known] = 1;
        if (tube.a < 0 || old.tubes[known].a >= 0) return;

        // It ran from the plane, and the coin up to the plane: now as one.
        const below = before.tubeOf(from, tube.coin, RIVER_PLANE);
        if (below !== undefined) matched[below] = 1;
        const node = layout.nodeOf[tube.a];
        if (node >= 0) fromTube.set(fromPos.subarray(3 * node, 3 * node + 3), 8 * index);
        return;
      }
      for (let axis = 0; axis < 3; axis++) {
        fromTube[8 * index + axis] += shift(tube.a, axis);
        fromTube[8 * index + 5 + axis] += shift(tube.b, axis);
      }
    });
    stage.leave(fromPos, fromTube);

    const gone = (node: RiverLayout['nodes'][number]) => {
      const owner = node.tx >= 0 ? node.tx : (node.rivals?.[0] ?? -1);
      return owner < 0 || !kept[owner];
    };
    const nodes: number[] = [];
    old.nodes.forEach((node, index) => {
      if (gone(node)) nodes.push(index);
    });
    const tubes: number[] = [];
    old.tubes.forEach((_, index) => {
      if (!matched[index]) tubes.push(index);
    });
    if (nodes.length > 0 || tubes.length > 0) {
      const ghost = new Stage({
        ...old,
        nodes: nodes.map((index) => old.nodes[index]),
        nodesBelow: nodes.filter((index) => index < old.nodesBelow).length,
        tubes: tubes.map((index) => old.tubes[index]),
        tubesBelow: tubes.filter((index) => index < old.tubesBelow).length,
        caps: [],
        ticks: [],
      });
      nodes.forEach((index, at) => {
        ghost.restPos.set(before.pos.subarray(3 * index, 3 * index + 3), 3 * at);
      });
      tubes.forEach((index, at) => {
        ghost.restTube.set(before.tube.subarray(8 * index, 8 * index + 8), 8 * at);
      });
      this.ghost = ghost;
    }
    this.moved = performance.now();
    this.began = this.born.length > 0 ? this.moved : 0;
  }

  // The pending txs that confirm in the outcome shown, the others dimmed,
  // or null for all.
  setLit(lit: ReadonlySet<number> | null): void {
    this.lit = lit;
    this.shade();
    this.request();
  }

  setSelected(tx: number): void {
    this.selected = tx;
    this.request(true);
  }

  setPalette(palette: ScenePalette): void {
    this.palette = palette;
    this.request();
  }

  // Pans by a share of the canvas extent, positive toward the right/bottom.
  panBy(dx: number, dy: number): void {
    this.pan(dx * this.canvas.clientWidth, dy * this.canvas.clientHeight);
    this.request();
  }

  resetView(): void {
    this.camera = this.home();
    this.request();
  }

  private home(): Camera {
    const layout = this.stage?.layout;
    const y = layout ? (layout.bottom + layout.ceiling) / 2 : 0;
    return { azimuth: -0.6, elevation: 0.35, distance: this.reach, x: 0, y, z: 0 };
  }

  // Marks the nodes and tubes that do not confirm in the outcome shown.
  private shade(): void {
    const { stage, lit } = this;
    if (!stage) return;
    const dim = (owner: number) => (lit !== null && owner >= 0 && !lit.has(owner) ? 1 : 0);
    stage.layout.nodes.forEach((node, index) => {
      stage.nodeDim[index] = node.rivals && lit ? (node.rivals.some((tx) => lit.has(tx)) ? 1 : 0) : dim(node.owner);
    });
    stage.layout.tubes.forEach((tube, index) => {
      stage.tubeDim[index] = dim(tube.owner);
    });
  }

  // Draws the next frame: the scene, or only its marks over the scene kept.
  private request(marks = false): void {
    if (!marks) this.stale = true;
    if (this.frame) return;
    this.frame = requestAnimationFrame((time) => {
      this.frame = 0;
      this.draw(time);
      if (this.began && time - this.began >= PULSE) this.began = 0;
      if (this.began || this.moved) this.request();
    });
  }

  private readonly resize = (): void => {
    this.ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * this.ratio));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * this.ratio));
    this.request();
  };

  private nodeColor(kind: RiverNodeKind): Rgb {
    switch (kind) {
      case 'mined': {
        return SKY;
      }
      case 'received': {
        return EMERALD;
      }
      case 'sent': {
        return VIOLET;
      }
      case 'moved': {
        return this.palette.text;
      }
      case 'conflicting': {
        return ORANGE;
      }
      case 'rival': {
        return this.palette.muted;
      }
      default: {
        return AMBER;
      }
    }
  }

  private tubeColor(kind: RiverTubeKind): string {
    const { accent, surface, muted } = this.palette;
    switch (kind) {
      case 'spent': {
        return mixColor(accent, surface, 45);
      }
      case 'unspent': {
        return rgba(accent, 1);
      }
      case 'pending': {
        return rgba(AMBER, 1);
      }
      case 'conflicting': {
        return rgba(ORANGE, 1);
      }
      default: {
        return rgba(muted, 1);
      }
    }
  }

  private capColor(kind: RiverCapKind): Rgb {
    return kind === 'contested' ? ORANGE : kind === 'spending' ? AMBER : this.palette.accent;
  }

  // Screen point and scale (pixels per unit) at a scene point, or 0 behind.
  private readonly project = (x: number, y: number, z: number): number => {
    const lens = this.lens;
    const vx = x - lens[0];
    const vy = y - lens[1];
    const vz = z - lens[2];
    const depth = vx * lens[3] + vy * lens[4] + vz * lens[5];
    if (depth < NEAR) return 0;
    const scale = lens[11] / depth;
    this.point[0] = lens[12] + (vx * lens[6] + vz * lens[7]) * scale;
    this.point[1] = lens[13] - (vx * lens[8] + vy * lens[9] + vz * lens[10]) * scale;
    return scale;
  };

  private draw(time: number): void {
    const { context, camera, palette, stage, project, point } = this;
    const width = this.canvas.width / this.ratio;
    const height = this.canvas.height / this.ratio;
    const moving = this.moved > 0;
    if (stage && !this.stale && this.kept && !moving) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(this.still, 0, 0);
      context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
      this.drawMarks(stage, time, width, height);
      return;
    }

    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    context.fillStyle = rgba(palette.surface, 1);
    context.fillRect(0, 0, width, height);
    this.kept = false;
    if (!stage) return;
    const { layout } = stage;
    this.fade = 0;
    this.shown = 1;
    if (this.moved) {
      const share = Math.max(0, (time - this.moved) / GLIDE);
      if (share >= 1) {
        stage.rest();
        this.ghost = null;
        this.moved = 0;
      } else {
        stage.move(share * share * (3 - 2 * share));
        this.shown = Math.min(1, share / FADE);
        this.fade = 1 - this.shown;
      }
    }

    const level = Math.cos(camera.elevation);
    const ex = camera.x + camera.distance * level * Math.sin(camera.azimuth);
    const ey = camera.y + camera.distance * Math.sin(camera.elevation);
    const ez = camera.z + camera.distance * level * Math.cos(camera.azimuth);
    let [fx, fy, fz] = [camera.x - ex, camera.y - ey, camera.z - ez];
    const length = Math.hypot(fx, fy, fz);
    [fx, fy, fz] = [fx / length, fy / length, fz / length];
    const across = Math.hypot(fz, fx);
    const [rx, rz] = [-fz / across, fx / across];
    const [ux, uy, uz] = [-rz * fy, rz * fx - rx * fz, rx * fy];
    const focal = height * 1.15;
    this.lens = [ex, ey, ez, fx, fy, fz, rx, rz, ux, uy, uz, focal, width / 2, height / 2];

    // Sets the screen places of the nodes of a stage and their level
    // distances from the eye.
    const [levelX, levelZ] = [fx / across, fz / across];
    const place = (staged: Stage) => {
      const { pos, screenX, screenY, screenR, scales, nodeRadii, nodeDepths } = staged;
      for (let index = 0; index < nodeRadii.length; index++) {
        const x = pos[3 * index];
        const z = pos[3 * index + 2];
        const scale = project(x, pos[3 * index + 1], z);
        const radius = scale ? Math.max(0.8, nodeRadii[index] * scale) : 0;
        const seen =
          radius > 0 && point[0] + radius > 0 && point[0] - radius < width && point[1] + radius > 0 && point[1] - radius < height;
        screenX[index] = point[0];
        screenY[index] = point[1];
        screenR[index] = seen ? radius : 0;
        scales[index] = scale;
        nodeDepths[index] = (x - ex) * levelX + (z - ez) * levelZ;
      }
    };

    const flat = Math.sin(camera.elevation);
    const ghost = this.fade > 0 ? this.ghost : null;
    const layer = (staged: Stage, above: boolean, alpha: number) => {
      const { nodesBelow, tubesBelow, nodes, tubes } = staged.layout;
      if (above) this.drawLayer(staged, tubesBelow, tubes.length, nodesBelow, nodes.length, width, height, flat, alpha, levelX, levelZ);
      else this.drawLayer(staged, 0, tubesBelow, 0, nodesBelow, width, height, flat, alpha, levelX, levelZ);
    };
    place(stage);
    if (ghost) place(ghost);
    layer(stage, false, 1);
    if (ghost) layer(ghost, false, this.fade);
    this.drawPlane(layout, project, point, flat);
    layer(stage, true, 1);
    if (ghost) layer(ghost, true, this.fade);
    this.drawAxis(layout, project, point);

    // Kept for the frames that change only the marks, once one is asked for.
    if (!this.stale && !this.moved) {
      const { still } = this;
      if (still.width !== this.canvas.width || still.height !== this.canvas.height)
        [still.width, still.height] = [this.canvas.width, this.canvas.height];
      const copy = still.getContext('2d');
      if (copy) {
        copy.drawImage(this.canvas, 0, 0);
        this.kept = true;
      }
    }
    this.stale = false;
    this.drawMarks(stage, time, width, height);
  }

  // The tubes and nodes of a layer, the farthest slice first.
  private drawLayer(
    stage: Stage,
    tubeFrom: number,
    tubeTo: number,
    nodeFrom: number,
    nodeTo: number,
    width: number,
    height: number,
    flat: number,
    alpha: number,
    levelX: number,
    levelZ: number,
  ): void {
    const { context, tubeRuns, nodeRuns, project, point, lens } = this;
    const { tubeDepths, tubeScales, tubeKeys, tubeOrder, tubeDim, tubeKinds, tubeRadii, tubeStraight, tube: places } = stage;
    const { screenX, screenY, screenR, nodeDepths, nodeKeys, nodeOrder, nodeDim, nodeKinds } = stage;
    const [ex, ez] = [lens[0], lens[2]];

    let nearest = Infinity;
    let farthest = -Infinity;
    for (let index = nodeFrom; index < nodeTo; index++) {
      if (!screenR[index]) continue;
      const depth = nodeDepths[index];
      if (depth < nearest) nearest = depth;
      if (depth > farthest) farthest = depth;
    }
    for (let index = tubeFrom; index < tubeTo; index++) {
      const at = 8 * index;
      const ax = places[at];
      const ay = places[at + 1];
      const az = places[at + 2];
      const bx = places[at + 5];
      const by = places[at + 6];
      const bz = places[at + 7];
      const straight = tubeStraight[index] === 1;
      const mx = straight ? (ax + bx) / 2 : places[at + 3];
      const mz = straight ? (az + bz) / 2 : places[at + 4];
      const scale = project(mx, (ay + by) / 2, mz);
      const reach = scale * (Math.hypot(bx - ax, by - ay, bz - az) / 2 + tubeRadii[index]);
      const seen = scale > 0 && point[0] + reach > 0 && point[0] - reach < width && point[1] + reach > 0 && point[1] - reach < height;
      tubeScales[index] = seen ? scale : 0;
      if (!seen) continue;
      const depth = (mx - ex) * levelX + (mz - ez) * levelZ;
      tubeDepths[index] = depth;
      if (depth < nearest) nearest = depth;
      if (depth > farthest) farthest = depth;
    }
    if (farthest < nearest) return;
    const share = (SLICES - 1) / Math.max(farthest - nearest, 1e-6);

    tubeRuns.fill(0);
    for (let index = tubeFrom; index < tubeTo; index++) {
      const scale = tubeScales[index];
      if (!scale) {
        tubeKeys[index] = SKIP;
        continue;
      }
      const step = Math.max(0, Math.min(WIDTHS - 1, Math.round(2 * Math.log2(2 * tubeRadii[index] * scale))));
      const slice = Math.max(0, Math.min(SLICES - 1, Math.floor((farthest - tubeDepths[index]) * share)));
      const key = slice * TUBE_STYLES + (tubeKinds[index] * 2 + tubeDim[index]) * WIDTHS + step;
      tubeKeys[index] = key;
      tubeRuns[key + 1]++;
    }
    for (let key = 0; key < SLICES * TUBE_STYLES; key++) tubeRuns[key + 1] += tubeRuns[key];
    for (let index = tubeFrom; index < tubeTo; index++)
      if (tubeKeys[index] !== SKIP) tubeOrder[tubeFrom + tubeRuns[tubeKeys[index]]++] = index;
    for (let key = SLICES * TUBE_STYLES; key > 0; key--) tubeRuns[key] = tubeRuns[key - 1];
    tubeRuns[0] = 0;

    nodeRuns.fill(0);
    for (let index = nodeFrom; index < nodeTo; index++) {
      if (!screenR[index]) {
        nodeKeys[index] = SKIP;
        continue;
      }
      const slice = Math.max(0, Math.min(SLICES - 1, Math.floor((farthest - nodeDepths[index]) * share)));
      const key = slice * NODE_STYLES + nodeKinds[index] * 2 + nodeDim[index];
      nodeKeys[index] = key;
      nodeRuns[key + 1]++;
    }
    for (let key = 0; key < SLICES * NODE_STYLES; key++) nodeRuns[key + 1] += nodeRuns[key];
    for (let index = nodeFrom; index < nodeTo; index++)
      if (nodeKeys[index] !== SKIP) nodeOrder[nodeFrom + nodeRuns[nodeKeys[index]]++] = index;
    for (let key = SLICES * NODE_STYLES; key > 0; key--) nodeRuns[key] = nodeRuns[key - 1];
    nodeRuns[0] = 0;

    context.lineCap = 'round';
    context.lineJoin = 'round';
    const outline = rgba(this.palette.surface, 0.9);
    const edge = rgba(this.palette.surface, 0.7);
    const shade = rgba(this.palette.surface, 0.28);
    for (let at = 0; at < SLICES; at++) {
      if (tubeRuns[at * TUBE_STYLES] !== tubeRuns[(at + 1) * TUBE_STYLES])
        for (let style = 0; style < TUBE_STYLES; style++) {
          const key = at * TUBE_STYLES + style;
          const from = tubeRuns[key];
          const to = tubeRuns[key + 1];
          if (from === to) continue;
          const path = new Path2D();
          for (let run = from; run < to; run++) {
            const index = tubeOrder[tubeFrom + run];
            this.trace(path, places, 8 * index, tubeStraight[index] === 1);
          }
          const kind = TUBE_KINDS[Math.floor(style / (2 * WIDTHS))];
          const dim = Math.floor(style / WIDTHS) % 2 === 1;
          const wide = 2 ** ((style % WIDTHS) / 2);
          context.globalAlpha = alpha * (dim ? DIM : 1) * (kind === 'outside' ? 0.5 : 1);
          const round = wide >= 4 && kind !== 'outside';
          // An edge, for a tube to stand out from those behind it.
          if (round && !dim) {
            context.strokeStyle = edge;
            context.lineWidth = wide + 2;
            context.stroke(path);
          }
          context.strokeStyle = this.tubeColor(kind);
          context.lineWidth = wide;
          context.stroke(path);
          if (round) {
            context.save();
            context.translate(0.22 * wide, 0.22 * wide);
            context.strokeStyle = shade;
            context.lineWidth = 0.5 * wide;
            context.stroke(path);
            context.translate(-0.4 * wide, -0.4 * wide);
            context.strokeStyle = 'rgba(255,255,255,0.25)';
            context.lineWidth = 0.28 * wide;
            context.stroke(path);
            context.restore();
          }
        }

      if (nodeRuns[at * NODE_STYLES] === nodeRuns[(at + 1) * NODE_STYLES]) continue;
      for (let style = 0; style < NODE_STYLES; style++) {
        const key = at * NODE_STYLES + style;
        const from = nodeRuns[key];
        const to = nodeRuns[key + 1];
        if (from === to) continue;
        const kind = NODE_KINDS[style >> 1];
        const color = this.nodeColor(kind);
        // Those large enough for an edge, the small, and the lights.
        const path = new Path2D();
        const small = new Path2D();
        const shine = new Path2D();
        let edged = false;
        let lit = false;
        for (let run = from; run < to; run++) {
          const index = nodeOrder[nodeFrom + run];
          const x = screenX[index];
          const y = screenY[index];
          const radius = screenR[index];
          if (kind === 'end') {
            path.moveTo(x + radius, y);
            path.ellipse(x, y, radius, Math.max(0.5, radius * flat), 0, 0, 2 * Math.PI);
            edged = true;
          } else if (radius < 1.6) small.rect(x - radius, y - radius, 2 * radius, 2 * radius);
          else if (radius < EDGED && kind !== 'rival') {
            small.moveTo(x + radius, y);
            small.arc(x, y, radius, 0, 2 * Math.PI);
          } else {
            path.moveTo(x + radius, y);
            path.arc(x, y, radius, 0, 2 * Math.PI);
            edged = true;
            if (radius < 3.5 || kind === 'rival') continue;
            shine.moveTo(x - 0.05 * radius, y - 0.35 * radius);
            shine.arc(x - 0.35 * radius, y - 0.35 * radius, 0.3 * radius, 0, 2 * Math.PI);
            lit = true;
          }
        }
        context.globalAlpha = alpha * (style % 2 === 1 ? DIM : 1);
        const hollow = kind === 'rival' || kind === 'end';
        context.fillStyle = hollow ? rgba(color, kind === 'end' ? 0.35 : 0.15) : rgba(color, 1);
        context.fill(small);
        if (edged) {
          context.fill(path);
          context.lineWidth = hollow ? 1.5 : 1;
          context.strokeStyle = hollow ? rgba(color, 1) : outline;
          context.stroke(path);
        }
        if (lit) {
          context.fillStyle = 'rgba(255,255,255,0.5)';
          context.fill(shine);
        }
      }
    }
    context.globalAlpha = 1;
  }

  // Puts the screen place of a scene point in the bend, false if behind.
  private turn(x: number, y: number, z: number): boolean {
    if (!this.project(x, y, z)) return false;
    this.bend[this.bent++] = this.point[0];
    this.bend[this.bent++] = this.point[1];
    return true;
  }

  // Adds a tube to a path: from its start up into its column, along it, and
  // out of it to its end.
  private trace(path: Path2D, places: Float32Array, at: number, straight: boolean): void {
    const buffer = this.bend;
    this.bent = 0;
    const ax = places[at];
    const ay = places[at + 1];
    const az = places[at + 2];
    const cx = places[at + 3];
    const cz = places[at + 4];
    const bx = places[at + 5];
    const by = places[at + 6];
    const bz = places[at + 7];
    const leaves = ax !== cx || az !== cz;
    const joins = bx !== cx || bz !== cz;
    const rise = by - ay;
    if (straight || rise <= 0 || (!leaves && !joins)) {
      if (!this.turn(ax, ay, az) || !this.turn(bx, by, bz)) return;
      path.moveTo(buffer[0], buffer[1]);
      path.lineTo(buffer[2], buffer[3]);
      return;
    }

    const bends = (leaves ? 1 : 0) + (joins ? 1 : 0);
    const lean = Math.max(Math.hypot(cx - ax, cz - az), Math.hypot(bx - cx, bz - cz));
    const turn = Math.min(rise / bends, Math.max(BEND, LEAN * lean));
    if (!this.turn(ax, ay, az)) return;
    if (leaves && !(this.turn(ax, ay + 0.6 * turn, az) && this.turn(cx, ay + 0.4 * turn, cz) && this.turn(cx, ay + turn, cz))) return;
    if (joins && !(this.turn(cx, by - turn, cz) && this.turn(cx, by - 0.4 * turn, cz) && this.turn(bx, by - 0.6 * turn, bz))) return;
    if (!this.turn(bx, by, bz)) return;

    let next = 2;
    path.moveTo(buffer[0], buffer[1]);
    if (leaves) {
      path.bezierCurveTo(buffer[2], buffer[3], buffer[4], buffer[5], buffer[6], buffer[7]);
      next = 8;
    }
    if (joins) {
      path.lineTo(buffer[next], buffer[next + 1]);
      path.bezierCurveTo(buffer[next + 2], buffer[next + 3], buffer[next + 4], buffer[next + 5], buffer[next + 6], buffer[next + 7]);
    } else path.lineTo(buffer[next], buffer[next + 1]);
  }

  // The plane of the top and the coins that reach it.
  private drawPlane(
    layout: RiverLayout,
    project: (x: number, y: number, z: number) => number,
    point: number[],
    flat: number
  ): void {
    const { context, palette } = this;
    const { halfX, halfZ } = layout;
    const corners = [
      [-halfX, -halfZ],
      [halfX, -halfZ],
      [halfX, halfZ],
      [-halfX, halfZ],
    ];
    const edge = new Path2D();
    let whole = true;
    corners.forEach(([x, z], index) => {
      if (!project(x, 0, z)) whole = false;
      else if (index === 0) edge.moveTo(point[0], point[1]);
      else edge.lineTo(point[0], point[1]);
    });
    if (whole) {
      edge.closePath();
      context.fillStyle = rgba(palette.accent, 0.07);
      context.fill(edge);
      context.strokeStyle = rgba(palette.accent, 0.5);
      context.lineWidth = 1.2;
      context.stroke(edge);

      const every = Math.max(1, Math.ceil(Math.max(halfX, halfZ) / 6));
      const lines = new Path2D();
      const line = (fromX: number, fromZ: number, toX: number, toZ: number) => {
        if (!project(fromX, 0, fromZ)) return;
        const [x, y] = point;
        if (!project(toX, 0, toZ)) return;
        lines.moveTo(x, y);
        lines.lineTo(point[0], point[1]);
      };
      for (let x = every; x < halfX; x += every) {
        line(x, -halfZ, x, halfZ);
        line(-x, -halfZ, -x, halfZ);
      }
      for (let z = every; z < halfZ; z += every) {
        line(-halfX, z, halfX, z);
        line(-halfX, -z, halfX, -z);
      }
      line(0, -halfZ, 0, halfZ);
      line(-halfX, 0, halfX, 0);
      context.strokeStyle = rgba(palette.accent, 0.12);
      context.lineWidth = 1;
      context.stroke(lines);
    }

    context.globalAlpha = this.shown;
    for (const cap of layout.caps) {
      const scale = project(cap.x, 0, cap.z);
      if (!scale) continue;
      const radius = Math.max(1.5, 1.7 * cap.radius * scale);
      const color = this.capColor(cap.kind);
      context.beginPath();
      context.ellipse(point[0], point[1], radius, Math.max(0.6, radius * flat), 0, 0, 2 * Math.PI);
      context.fillStyle = rgba(color, cap.kind === 'immature' ? 0.15 : 0.4);
      context.fill();
      context.strokeStyle = rgba(color, cap.kind === 'immature' ? 0.45 : 1);
      context.lineWidth = 1.5;
      context.stroke();
      if (cap.kind !== 'immature' || radius < 3) continue;

      // The share of its maturity, clockwise from the far side.
      const ring = 1.35 * radius;
      context.beginPath();
      context.ellipse(point[0], point[1], ring, Math.max(0.6, ring * flat), 0, -Math.PI / 2, (2 * cap.share - 0.5) * Math.PI);
      context.strokeStyle = rgba(color, 1);
      context.lineWidth = 2;
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  // The heights of the blocks along the corner of the plane leftmost in view.
  private drawAxis(layout: RiverLayout, project: (x: number, y: number, z: number) => number, point: number[]): void {
    const { context, palette } = this;
    const { halfX, halfZ } = layout;
    let corner: [number, number] | null = null;
    let least = Infinity;
    for (const [x, z] of [
      [-halfX, -halfZ],
      [halfX, -halfZ],
      [halfX, halfZ],
      [-halfX, halfZ],
    ] as [number, number][]) {
      if (!project(x, 0, z)) return;
      if (point[0] < least) [least, corner] = [point[0], [x, z]];
    }
    if (!corner) return;
    const [x, z] = corner;

    if (!project(x, layout.bottom, z)) return;
    const [footX, footY] = point;
    if (!project(x, layout.ceiling, z)) return;
    context.beginPath();
    context.moveTo(footX, footY);
    context.lineTo(point[0], point[1]);
    context.strokeStyle = rgba(palette.muted, 0.3);
    context.lineWidth = 1;
    context.stroke();

    context.textAlign = 'right';
    context.textBaseline = 'middle';
    const label = (y: number, text: string, color: string, bold: boolean, last: number): number => {
      if (!project(x, y, z) || Math.abs(point[1] - last) < 15) return last;
      context.font = `${bold ? '600 ' : ''}11px ${palette.font}`;
      context.fillStyle = color;
      context.fillText(text, point[0] - 8, point[1]);
      context.fillRect(point[0] - 4, point[1] - 0.5, 4, 1);
      return point[1];
    };
    let last = label(0, `Top ${formatInteger(layout.top)}`, rgba(palette.accent, 1), true, Infinity);
    if (layout.ceiling > 0) label(layout.ceiling, 'Tx pool', rgba(AMBER, 1), true, last);
    for (let index = layout.ticks.length - 1; index >= 0; index--) {
      const tick = layout.ticks[index];
      last = label(tick.y, formatInteger(tick.height), rgba(palette.muted, 1), false, last);
    }
  }

  // The rings of the new txs and of the selected tx, and the label of the
  // tx under the pointer.
  private drawMarks(stage: Stage, time: number, width: number, height: number): void {
    const { context, palette } = this;
    const { layout, screenX, screenY, screenR } = stage;
    if (this.began) {
      const share = Math.min(1, (time - this.began) / PULSE);
      context.strokeStyle = rgba(palette.text, 1 - share);
      context.lineWidth = 1.5;
      context.beginPath();
      for (const index of this.born) {
        if (index >= screenR.length || !screenR[index]) continue;
        const radius = screenR[index] + 2 + 14 * share;
        context.moveTo(screenX[index] + radius, screenY[index]);
        context.arc(screenX[index], screenY[index], radius, 0, 2 * Math.PI);
      }
      context.stroke();
    }

    const chosen = this.selected >= 0 && this.selected < layout.nodeOf.length ? layout.nodeOf[this.selected] : -1;
    if (chosen >= 0 && screenR[chosen]) {
      context.beginPath();
      context.arc(screenX[chosen], screenY[chosen], screenR[chosen] + 4, 0, 2 * Math.PI);
      context.strokeStyle = rgba(palette.text, 1);
      context.lineWidth = 2;
      context.stroke();
    }

    const hover = this.hover;
    if (hover < 0 || hover >= layout.nodes.length || !screenR[hover]) return;
    const node = layout.nodes[hover];
    const text = node.kind === 'rival' ? 'A conflicting tx outside this account' : this.describe(node.tx);
    context.font = `12px ${palette.font}`;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    const wide = context.measureText(text).width + 16;
    const x = Math.max(4, Math.min(width - wide - 4, screenX[hover] + screenR[hover] + 8));
    const y = Math.max(14, Math.min(height - 14, screenY[hover] - screenR[hover] - 14));
    context.fillStyle = rgba(palette.surface, 0.92);
    context.strokeStyle = rgba(palette.accent, 0.5);
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y - 11, wide, 22, 5);
    context.fill();
    context.stroke();
    context.fillStyle = rgba(palette.text, 1);
    context.fillText(text, x + 8, y);
  }

  // The tx or rival under a canvas point, -1 if none.
  private pick(x: number, y: number): number {
    const stage = this.stage;
    if (!stage) return -1;
    const { nodes } = stage.layout;
    let best = -1;
    let nearest = Infinity;
    for (let index = 0; index < stage.screenR.length; index++) {
      const radius = stage.screenR[index];
      if (!radius || nodes[index].kind === 'end') continue;
      const distance = Math.hypot(stage.screenX[index] - x, stage.screenY[index] - y);
      if (distance > Math.max(5, radius)) continue;
      const score = distance - stage.scales[index];
      if (score < nearest) [best, nearest] = [index, score];
    }
    return best;
  }

  private local(event: PointerEvent): [number, number] {
    const bounds = this.canvas.getBoundingClientRect();
    return [event.clientX - bounds.left, event.clientY - bounds.top];
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    this.canvas.setPointerCapture(event.pointerId);
    const [x, y] = this.local(event);
    this.touches.set(event.pointerId, [x, y]);
    if (this.touches.size > 1) {
      if (this.drag) this.drag.moved = true;
      return;
    }
    this.drag = { x, y, startX: x, startY: y, pan: event.shiftKey || event.button === 2, moved: false };
    this.hover = -1;
  };

  private readonly pointerMove = (event: PointerEvent): void => {
    const [x, y] = this.local(event);
    const last = this.touches.get(event.pointerId);
    if (last && this.touches.size > 1) {
      this.gesture(event.pointerId, last, [x, y]);
      return;
    }
    if (last) this.touches.set(event.pointerId, [x, y]);
    const drag = this.drag;
    if (!drag) {
      const hover = this.pick(x, y);
      if (hover !== this.hover) {
        this.hover = hover;
        this.request(true);
      }
      return;
    }

    const [dx, dy] = [x - drag.x, y - drag.y];
    [drag.x, drag.y] = [x, y];
    if (Math.abs(x - drag.startX) + Math.abs(y - drag.startY) > 4) drag.moved = true;
    if (drag.pan) this.pan(dx, dy);
    else {
      this.camera.azimuth -= dx * 0.006;
      this.camera.elevation = Math.max(0.05, Math.min(1.5, this.camera.elevation + dy * 0.005));
    }
    this.request();
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    if (this.release(event)) return;
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.moved) return;
    const node = this.pick(...this.local(event));
    this.onSelect(node < 0 ? -1 : (this.stage?.layout.nodes[node].tx ?? -1));
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    if (!this.release(event)) this.drag = null;
  };

  // Ends a pointer, true if others remain, the drag then following one of them.
  private release(event: PointerEvent): boolean {
    this.touches.delete(event.pointerId);
    const [rest] = this.touches.values();
    if (!rest) return false;
    const [x, y] = rest;
    this.drag = { x, y, startX: x, startY: y, pan: false, moved: true };
    return true;
  }

  // Two pointers pan by their midpoint, zoom by their spread and turn by
  // their angle, each following the fingers.
  private gesture(id: number, last: [number, number], next: [number, number]): void {
    const other = [...this.touches].find(([key]) => key !== id)?.[1];
    this.touches.set(id, next);
    if (!other) return;
    const [ox, oy] = other;
    const before = Math.hypot(last[0] - ox, last[1] - oy);
    const after = Math.hypot(next[0] - ox, next[1] - oy);
    const angle = Math.atan2(next[1] - oy, next[0] - ox) - Math.atan2(last[1] - oy, last[0] - ox);
    this.pan((next[0] - last[0]) / 2, (next[1] - last[1]) / 2);
    this.camera.azimuth += Math.atan2(Math.sin(angle), Math.cos(angle));
    if (before > 0 && after > 0) this.zoom(before / after, (next[0] + ox) / 2, (next[1] + oy) / 2);
    this.request();
  }

  private readonly pointerLeave = (): void => {
    if (this.hover < 0) return;
    this.hover = -1;
    this.request(true);
  };

  private readonly contextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly wheel = (event: WheelEvent): void => {
    event.preventDefault();
    const bounds = this.canvas.getBoundingClientRect();
    this.zoom(Math.exp(event.deltaY * 0.0012), event.clientX - bounds.left, event.clientY - bounds.top);
  };

  private readonly keyDown = (event: KeyboardEvent): void => {
    const camera = this.camera;
    switch (event.key) {
      case 'ArrowLeft': {
        camera.azimuth += 0.08;
        break;
      }
      case 'ArrowRight': {
        camera.azimuth -= 0.08;
        break;
      }
      case 'ArrowUp': {
        camera.elevation = Math.min(1.5, camera.elevation + 0.06);
        break;
      }
      case 'ArrowDown': {
        camera.elevation = Math.max(0.05, camera.elevation - 0.06);
        break;
      }
      case '+':
      case '=': {
        this.zoom(0.9);
        break;
      }
      case '-': {
        this.zoom(1.1);
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
    this.request();
  };

  // Moves the scene with the pointer by pixels across the canvas, in the
  // plane of the view.
  private pan(dx: number, dy: number): void {
    const { camera, lens } = this;
    if (lens.length === 0) return;
    const [, , , , , , rx, rz, ux, uy, uz, focal] = lens;
    const scale = camera.distance / focal;
    camera.x += (-dx * rx + dy * ux) * scale;
    camera.y += dy * uy * scale;
    camera.z += (-dx * rz + dy * uz) * scale;
  }

  // Moves the eye toward or away from the scene point under a canvas point,
  // keeping it in place, and without one toward what it looks at.
  private zoom(factor: number, x?: number, y?: number): void {
    const { camera, lens } = this;
    const share = Math.max(CLOSEST / camera.distance, Math.min((6 * this.reach) / camera.distance, factor));
    if (x !== undefined && y !== undefined && lens.length > 0) {
      const [ex, ey, ez, fx, fy, fz, rx, rz, ux, uy, uz, focal, cx, cy] = lens;
      const [across, up] = [(x - cx) / focal, (cy - y) / focal];
      const reach = camera.distance;
      const point = [
        ex + (fx + across * rx + up * ux) * reach,
        ey + (fy + up * uy) * reach,
        ez + (fz + across * rz + up * uz) * reach,
      ];
      camera.x = point[0] + (camera.x - point[0]) * share;
      camera.y = point[1] + (camera.y - point[1]) * share;
      camera.z = point[2] + (camera.z - point[2]) * share;
    }
    camera.distance *= share;
    this.request();
  }
}
