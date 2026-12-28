import type { WalletConflict, WalletLedger } from '@/lib/wallet';

// An account in 3D: height runs up, each coin is a tube from the tx that made
// it to the tx that spends it, as wide as its value. Confirmed txs lie below
// the plane of the top, each block a step above the last, a tx above those of
// its block that fund it. The coins no confirmed tx spends reach the plane.
// Pending txs lie above it, each a step above its pending funders, so the
// spends of one coin by conflicting txs fork from it. A tx stands in the
// column of the largest coin it spends, its largest output stays in that
// column and each other output takes a column of its own, the lowest that is
// free. Units are scene units, y up.

export const RIVER_PITCH = 1;
// The most the confirmed txs span below the plane and the pending above it.
const SPAN = 20;
const POOL_SPAN = 9;
const STEP = 1.4;
// The least the confirmed txs span if a step allows, and their span to the
// span of the columns.
const LEAST = 5;
const TALL = 1.1;
// The step of a tx above its funder in one block, in block steps.
const SUB = 0.5;
// The share of the log of the blocks between two txs added to their step.
const GAP = 0.35;
const ASPECT = 1.6;
const WIDEST = 0.2;
const THINNEST = 0.05;
const NODE = 1.2;
const SMALLEST = 0.1;
const CLEAR = 0.45;
// The share of its value a tx sends or takes from outside to show it.
const OUTSIDE = 0.05;
const STUB = 0.4;
// The width of a stub, of the width of a coin of its value.
const OUTER = 0.4;
const RIVAL = 0.45;

export type RiverNodeKind = 'mined' | 'received' | 'sent' | 'moved' | 'pending' | 'conflicting' | 'rival' | 'end';
export type RiverTubeKind = 'spent' | 'unspent' | 'pending' | 'conflicting' | 'outside';
export type RiverCapKind = 'unspent' | 'immature' | 'spending' | 'contested';

/** A tx, the rival of txs outside the account, or the open end of a pending
 * coin. The owner is the pending tx it confirms with, -1 if confirmed. */
export interface RiverNode {
  x: number;
  y: number;
  z: number;
  radius: number;
  kind: RiverNodeKind;
  tx: number;
  owner: number;
  // The txs a rival conflicts with.
  rivals?: number[];
}

/** A coin from a point up its column to a point, or a straight stub. */
export interface RiverTube {
  ax: number;
  ay: number;
  az: number;
  // The column it runs in.
  cx: number;
  cz: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  kind: RiverTubeKind;
  owner: number;
  straight: boolean;
  // What it is, to find it again as the account changes: the tx and the
  // index of the output of its coin, -1 if none, and the tx it reaches, or
  // what else it is.
  from: number;
  coin: number;
  to: number;
  // The txs its start and its end move with, -1 if none.
  a: number;
  b: number;
}

/** What a tube is if it reaches no tx: a coin to the plane, the open end of a
 * pending coin, value from and to outside, and the link to a rival. */
export const RIVER_PLANE = -1;
export const RIVER_END = -2;
export const RIVER_IN = -3;
export const RIVER_OUT = -4;
export const RIVER_RIVAL = -5;

/** A coin where it reaches the plane, immature by the share of its maturity. */
export interface RiverCap {
  x: number;
  z: number;
  radius: number;
  kind: RiverCapKind;
  share: number;
}

export interface RiverLayout {
  // Those below the plane first.
  nodes: RiverNode[];
  nodesBelow: number;
  tubes: RiverTube[];
  tubesBelow: number;
  caps: RiverCap[];
  // The node of each tx, -1 if none.
  nodeOf: Int32Array;
  // The heights of the blocks with txs, and where they lie.
  ticks: { height: number; y: number }[];
  top: number;
  halfX: number;
  halfZ: number;
  bottom: number;
  ceiling: number;
}

const COINBASE_MATURITY = 100;

// Indexes by a key, least first.
class Heap {
  private readonly keys: number[] = [];
  private readonly items: number[] = [];

  get length(): number {
    return this.items.length;
  }

  key(): number {
    return this.keys[0];
  }

  push(key: number, item: number): void {
    const { keys, items } = this;
    let at = items.length;
    keys.push(key);
    items.push(item);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (keys[parent] <= key) break;
      [keys[at], items[at]] = [keys[parent], items[parent]];
      at = parent;
    }
    [keys[at], items[at]] = [key, item];
  }

  pop(): number {
    const { keys, items } = this;
    const [first] = items;
    const key = keys.pop() ?? 0;
    const item = items.pop() ?? 0;
    const size = items.length;
    if (size === 0) return first;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= size) break;
      if (child + 1 < size && keys[child + 1] < keys[child]) child++;
      if (keys[child] >= key) break;
      [keys[at], items[at]] = [keys[child], items[child]];
      at = child;
    }
    [keys[at], items[at]] = [key, item];
    return first;
  }
}

// Columns, each taken up to a height and free above it.
class Columns {
  count = 0;
  private readonly until: number[] = [];
  private readonly busy = new Heap();
  private readonly free = new Heap();

  constructor(private readonly margin: number) {}

  // The lowest column free at a height.
  take(y: number): number {
    const { busy, free, until } = this;
    while (busy.length > 0 && busy.key() < y - this.margin) {
      const key = busy.key();
      const column = busy.pop();
      if (until[column] === key) free.push(column, column);
    }
    const column = free.length > 0 ? free.pop() : this.count++;
    until[column] = Infinity;
    return column;
  }

  // Keeps a column up to a height, if not kept higher.
  keep(column: number, y: number): void {
    this.until[column] = y;
    if (y !== Infinity) this.busy.push(y, column);
  }

  extend(column: number, y: number): void {
    if (this.until[column] === Infinity) return;
    if (y > this.until[column]) this.keep(column, y);
  }
}

/** The account's txs and coins placed in 3D. */
export function riverLayout(ledger: WalletLedger, conflicts: readonly WalletConflict[] = []): RiverLayout {
  const { txs } = ledger;
  const count = txs.length;
  const funding = txs.funding();
  const outputs = txs.outStarts[count];
  const listed = (tx: number) => !txs.repeats(tx);
  const pending = (tx: number) => txs.height(tx) === null;

  // The txs in order, each after its funders: confirmed, then pending.
  const order = Array.from({ length: ledger.length }, (_, index) => ledger.txAt(ledger.length - 1 - index));

  // The coin of each input, and the spenders of each coin.
  const coins = new Int32Array(txs.inStarts[count]).fill(-1);
  const confirmedSpender = new Int32Array(outputs).fill(-1);
  const spenders: (number[] | undefined)[] = [];
  for (const tx of order)
    for (let input = txs.inStarts[tx]; input < txs.inStarts[tx + 1]; input++) {
      const funder = funding[input];
      if (funder < 0 || !listed(funder)) continue;
      const coin = txs.output(funder, txs.inIndexes[input]);
      coins[input] = coin;
      if (coin < 0) continue;
      if (pending(tx)) (spenders[coin] ??= []).push(tx);
      else confirmedSpender[coin] = tx;
    }

  // The steps of each tx above the funders of its block, or of the pool.
  const depth = new Uint32Array(count);
  let deepest = 0;
  for (const tx of order) {
    let above = 0;
    for (let input = txs.inStarts[tx]; input < txs.inStarts[tx + 1]; input++) {
      const funder = funding[input];
      if (coins[input] < 0 || txs.heights[funder] !== txs.heights[tx]) continue;
      above = Math.max(above, depth[funder] + 1);
    }
    depth[tx] = above;
    if (pending(tx)) deepest = Math.max(deepest, above);
  }

  // The block steps of each confirmed tx, and of the plane.
  const units = new Float64Array(count);
  const blocks: { height: number; units: number }[] = [];
  let base = 0;
  let span = 0;
  let last = -1;
  for (const tx of order) {
    const height = txs.height(tx);
    if (height === null) break;
    if (height !== last) {
      if (last >= 0) base += span * SUB + 1 + GAP * Math.log2(height - last);
      [last, span] = [height, 0];
      blocks.push({ height, units: base });
    }
    span = Math.max(span, depth[tx]);
    units[tx] = base + depth[tx] * SUB;
  }
  const plane = last < 0 ? 1 : base + span * SUB + 1 + GAP * Math.log2(Math.max(1, ledger.height - last + 1));
  // The steps of each tx from the plane.
  const steps = new Float64Array(count);
  for (const tx of order) steps[tx] = pending(tx) ? depth[tx] + 1 : units[tx] - plane;

  // The column of each tx and of each coin.
  const columns = new Columns(0.8 * SUB);
  const txColumn = new Int32Array(count).fill(-1);
  const coinColumn = new Int32Array(outputs).fill(-1);
  const claimed = new Uint8Array(outputs);
  const byValue: number[] = [];
  // Upwards, as a column is free only above what is placed.
  const upwards = order.slice().sort((left, right) => steps[left] - steps[right]);
  for (const tx of upwards) {
    const y = steps[tx];
    let primary = -1;
    for (let input = txs.inStarts[tx]; input < txs.inStarts[tx + 1]; input++) {
      const coin = coins[input];
      if (coin < 0 || claimed[coin] || coinColumn[coin] < 0) continue;
      if (!pending(tx) && confirmedSpender[coin] !== tx) continue;
      if (pending(tx) && confirmedSpender[coin] >= 0) continue;
      if (primary < 0 || txs.outValues[coin] > txs.outValues[primary]) primary = coin;
    }
    let column: number;
    if (primary < 0) column = columns.take(y);
    else {
      claimed[primary] = 1;
      column = coinColumn[primary];
    }
    txColumn[tx] = column;

    byValue.length = 0;
    for (let coin = txs.outStarts[tx]; coin < txs.outStarts[tx + 1]; coin++) byValue.push(coin);
    byValue.sort((left, right) => txs.outValues[right] - txs.outValues[left] || left - right);
    if (byValue.length === 0 && primary < 0) columns.keep(column, y);
    byValue.forEach((coin, index) => {
      const spender = confirmedSpender[coin];
      const end = spender >= 0 ? steps[spender] : Infinity;
      const own = index === 0 ? column : columns.take(y);
      coinColumn[coin] = own;
      if (index === 0 && primary >= 0) columns.extend(own, end);
      else columns.keep(own, end);
    });
  }

  // The place of each column: rows across, each turning back on the last.
  const across = Math.max(1, Math.ceil(Math.sqrt(columns.count * ASPECT)));
  const rows = Math.max(1, Math.ceil(columns.count / across));
  const columnX = (column: number) => {
    const row = Math.floor(column / across);
    const at = column % across;
    return ((row % 2 === 0 ? at : across - 1 - at) - (across - 1) / 2) * RIVER_PITCH;
  };
  const columnZ = (column: number) => (Math.floor(column / across) - (rows - 1) / 2) * RIVER_PITCH;

  // The heights span about as much as the columns do.
  const wide = across * RIVER_PITCH;
  const scale = Math.min(STEP, Math.min(SPAN, Math.max(LEAST, TALL * wide)) / plane);
  const rise = Math.min(STEP, Math.min(POOL_SPAN, Math.max(LEAST / 2, (TALL / 2) * wide)) / (deepest + 2));
  const ys = new Float64Array(count);
  for (const tx of order) ys[tx] = steps[tx] * (pending(tx) ? rise : scale);

  let largest = 0;
  for (let coin = 0; coin < outputs; coin++) largest = Math.max(largest, txs.outValues[coin]);
  const width = (value: number) =>
    largest > 0 ? Math.max(THINNEST, WIDEST * Math.sqrt(Math.min(1, value / largest))) : THINNEST;

  // The most a tx may span for it to stand clear of the nearest tx it funds
  // or is funded by.
  const room = new Float64Array(count).fill(Infinity);
  for (const tx of order)
    for (let input = txs.inStarts[tx]; input < txs.inStarts[tx + 1]; input++) {
      if (coins[input] < 0) continue;
      const funder = funding[input];
      const clear = CLEAR * (ys[tx] - ys[funder]);
      room[tx] = Math.min(room[tx], clear);
      room[funder] = Math.min(room[funder], clear);
    }
  // And of the nearest tx of its column.
  const under = new Int32Array(columns.count).fill(-1);
  for (const tx of upwards) {
    const lower = under[txColumn[tx]];
    under[txColumn[tx]] = tx;
    if (lower < 0) continue;
    const clear = CLEAR * (ys[tx] - ys[lower]);
    room[tx] = Math.min(room[tx], clear);
    room[lower] = Math.min(room[lower], clear);
  }
  const status = (tx: number) => ledger.status(ledger.rowOf(tx));
  const below: RiverNode[] = [];
  const above: RiverNode[] = [];
  const tubesBelow: RiverTube[] = [];
  const tubesAbove: RiverTube[] = [];
  const caps: RiverCap[] = [];
  const nodeTx = new Map<number, RiverNode>();

  const tubeKind = (tx: number, contested: boolean): RiverTubeKind =>
    contested || status(tx) === 'conflicting' ? 'conflicting' : 'pending';

  for (const tx of order) {
    const [x, y, z] = [columnX(txColumn[tx]), ys[tx], columnZ(txColumn[tx])];
    const waiting = pending(tx);
    const state = status(tx);
    const amount = txs.amounts[tx];
    let widest = 0;
    let spent = 0;
    let made = 0;
    for (let input = txs.inStarts[tx]; input < txs.inStarts[tx + 1]; input++) {
      spent += txs.inValues[input];
      widest = Math.max(widest, txs.inValues[input]);
    }

    for (let coin = txs.outStarts[tx]; coin < txs.outStarts[tx + 1]; coin++) {
      const value = txs.outValues[coin];
      made += value;
      widest = Math.max(widest, value);
      const [cx, cz] = [columnX(coinColumn[coin]), columnZ(coinColumn[coin])];
      const spender = confirmedSpender[coin];
      const waits = spender >= 0 ? [] : (spenders[coin] ?? []);
      // No wider than the txs it joins.
      const ends = [tx, ...(spender >= 0 ? [spender] : waits)];
      const radius = Math.min(width(value), ...ends.map((end) => room[end] / NODE));
      const from = { ax: x, ay: y, az: z, cx, cz, radius, straight: false, from: tx, coin: txs.outIndexes[coin], a: tx };
      const to = (next: number) => ({
        bx: columnX(txColumn[next]),
        by: ys[next],
        bz: columnZ(txColumn[next]),
        to: next,
        b: next,
      });
      // A rival spender is joined directly, clear of the one of the column.
      const fork = (next: number) => ({ ...to(next), straight: waits.length > 1 && txColumn[next] !== coinColumn[coin] });
      if (spender >= 0) tubesBelow.push({ ...from, ...to(spender), kind: 'spent', owner: -1 });
      else if (!waiting) {
        const immature = state === 'immature';
        tubesBelow.push({ ...from, bx: cx, by: 0, bz: cz, kind: 'unspent', owner: -1, to: RIVER_PLANE, b: -1 });
        caps.push({
          x: cx,
          z: cz,
          radius,
          kind: waits.length > 1 ? 'contested' : waits.length === 1 ? 'spending' : immature ? 'immature' : 'unspent',
          share: immature ? (ledger.height - (txs.height(tx) ?? 0) + 1) / COINBASE_MATURITY : 1,
        });
        for (const next of waits)
          tubesAbove.push({ ...from, ax: cx, ay: 0, az: cz, a: -1, ...fork(next), kind: tubeKind(next, waits.length > 1), owner: next });
      } else if (waits.length > 0)
        for (const next of waits) tubesAbove.push({ ...from, ...fork(next), kind: tubeKind(next, waits.length > 1), owner: next });
      else {
        const end = y + 0.8 * rise;
        tubesAbove.push({ ...from, bx: cx, by: end, bz: cz, kind: tubeKind(tx, false), owner: tx, to: RIVER_END, b: tx });
        above.push({ x: cx, y: end, z: cz, radius: radius * NODE, kind: 'end', tx, owner: tx });
      }
    }

    const owner = waiting ? tx : -1;
    const stub = (value: number, sign: number) => {
      (waiting ? tubesAbove : tubesBelow).push({
        ax: x,
        ay: y,
        az: z,
        cx: x,
        cz: z,
        bx: x,
        by: y + sign * 0.45 * Math.min(scale, rise, STUB),
        bz: z + sign * STUB * RIVER_PITCH,
        radius: Math.max(THINNEST, OUTER * width(value)),
        kind: 'outside',
        owner,
        straight: true,
        from: tx,
        coin: -1,
        to: sign < 0 ? RIVER_IN : RIVER_OUT,
        a: tx,
        b: tx,
      });
    };
    if (txs.coinbases[tx] === 0 && made - spent > OUTSIDE * made) stub(made - spent, -1);
    if (spent - made > OUTSIDE * spent) stub(spent - made, 1);

    const kind: RiverNodeKind = waiting
      ? state === 'conflicting'
        ? 'conflicting'
        : 'pending'
      : txs.coinbases[tx] !== 0
        ? 'mined'
        : amount > 0
          ? 'received'
          : amount < 0
            ? 'sent'
            : 'moved';
    const node = { x, y, z, radius: Math.min(Math.max(SMALLEST, NODE * width(widest)), room[tx]), kind, tx, owner };
    nodeTx.set(tx, node);
    (waiting ? above : below).push(node);
  }

  // Each tx outside the account that conflicts with txs of it, beside them.
  for (const conflict of conflicts) {
    const members = conflict.txs.map((member) => ({ member, tx: txs.find(member.hash) }));
    const inside = members.filter(({ tx }) => tx >= 0 && nodeTx.has(tx));
    for (const { member, tx } of members) {
      if (tx >= 0) continue;
      const points = new Set(member.inputs.map((input) => `${input.hash}:${String(input.index)}`));
      const rivals = inside
        .filter((other) => other.member.inputs.some((input) => points.has(`${input.hash}:${String(input.index)}`)))
        .map((other) => other.tx);
      const beside = nodeTx.get(rivals[0]);
      if (!beside) continue;
      const rival: RiverNode = {
        x: beside.x + RIVAL * RIVER_PITCH,
        y: beside.y,
        z: beside.z - RIVAL * RIVER_PITCH,
        radius: beside.radius,
        kind: 'rival',
        tx: -1,
        owner: -1,
        rivals,
      };
      above.push(rival);
      tubesAbove.push({
        ax: beside.x,
        ay: beside.y,
        az: beside.z,
        cx: beside.x,
        cz: beside.z,
        bx: rival.x,
        by: rival.y,
        bz: rival.z,
        radius: THINNEST,
        kind: 'conflicting',
        owner: -1,
        straight: true,
        from: rivals[0],
        coin: -1,
        to: RIVER_RIVAL,
        a: rivals[0],
        b: rivals[0],
      });
    }
  }

  const nodes = [...below, ...above];
  const nodeOf = new Int32Array(count).fill(-1);
  nodes.forEach((node, index) => {
    if (node.tx >= 0 && node.kind !== 'end') nodeOf[node.tx] = index;
  });
  const lowest = below.reduce((least, node) => Math.min(least, node.y), 0);
  const highest = above.reduce((most, node) => Math.max(most, node.y), 0);
  return {
    nodes,
    nodesBelow: below.length,
    tubes: [...tubesBelow, ...tubesAbove],
    tubesBelow: tubesBelow.length,
    caps,
    nodeOf,
    ticks: blocks.map((block) => ({ height: block.height, y: (block.units - plane) * scale })),
    top: ledger.height,
    halfX: Math.max(3, (across * RIVER_PITCH) / 2 + 1),
    halfZ: Math.max(2, (rows * RIVER_PITCH) / 2 + 1),
    bottom: lowest - 1,
    ceiling: highest + (above.length > 0 ? 1 : 0),
  };
}
