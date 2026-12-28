// The hashrate of the network, estimated from block headers: the work of the
// blocks between two headers over the time between their timestamps.

/** Blocks between difficulty retargets. */
export const RETARGET_INTERVAL = 2016;

/** Expected hashes of a block of difficulty one. */
const HASHES_PER_DIFFICULTY = 2 ** 32;

/** The height, time and compact target of a confirmed header. */
export interface WorkHeader {
  height: number;
  /** Seconds since the epoch. */
  timestamp: number;
  bits: number;
}

/** A hashrate (hashes per second) over the window ending at a time, in milliseconds. */
export interface NetworkSample {
  time: number;
  rate: number;
}

export type NetworkRange = 'quarter' | 'year' | 'all';

/** Each range, its blocks (null for the chain) and the blocks of each window. */
export const NETWORK_RANGES: ReadonlyArray<{ id: NetworkRange; label: string; blocks: number | null; window: number }> = [
  { id: 'quarter', label: '3 months', blocks: 90 * 144, window: 144 },
  { id: 'year', label: '1 year', blocks: 365 * 144, window: 1008 },
  { id: 'all', label: 'All', blocks: null, window: RETARGET_INTERVAL },
];

/** The difficulty of a compact target, relative to that of the genesis block. */
export function difficulty(bits: number): number {
  const exponent = bits >>> 24;
  const mantissa = bits & 0x7f_ffff;
  return mantissa === 0 ? 0 : (0xffff / mantissa) * 256 ** (0x1d - exponent);
}

/**
 * The heights whose headers bound the windows of a range: the whole chain in
 * windows from genesis, else the range in windows back from the top; the top
 * closes the last window either way.
 */
export function windowHeights(top: number, blocks: number | null, window: number): number[] {
  const first = blocks === null ? 0 : top - Math.floor(Math.min(blocks, top) / window) * window;
  const count = Math.floor((top - first) / window);
  const heights = Array.from({ length: count + 1 }, (_, index) => first + index * window);
  return heights.at(-1) === top ? heights : [...heights, top];
}

/**
 * The work of the blocks after one header up to another, where each block
 * carries the difficulty of its retarget period: that of the first header
 * before the next retarget, that of the second from it. Windows span at most
 * one retarget, so are exact under mainnet rules; testnets that allow blocks
 * of minimum difficulty break this.
 */
export function windowWork(from: WorkHeader, to: WorkHeader): number {
  const retarget = (Math.floor(from.height / RETARGET_INTERVAL) + 1) * RETARGET_INTERVAL;
  const before = Math.min(to.height, retarget - 1) - from.height;
  const after = to.height - from.height - before;
  return (difficulty(from.bits) * before + difficulty(to.bits) * after) * HASHES_PER_DIFFICULTY;
}

/** The hashrate of each window between consecutive headers, by height, at its last header's time. */
export function networkHashrate(headers: readonly WorkHeader[]): NetworkSample[] {
  return headers.slice(1).flatMap((to, index) => {
    const from = headers[index];
    const seconds = to.timestamp - from.timestamp;
    // Header times need only exceed the median of the eleven before them.
    return seconds > 0 ? [{ time: to.timestamp * 1000, rate: windowWork(from, to) / seconds }] : [];
  });
}
