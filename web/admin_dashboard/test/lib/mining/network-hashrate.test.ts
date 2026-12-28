import { expect, test } from 'vitest';
import {
  RETARGET_INTERVAL,
  difficulty,
  networkHashrate,
  windowHeights,
  windowWork,
} from '@/lib/mining/network-hashrate';
import { formatHashrate } from '@/lib/mining/format';

// Mainnet: genesis, and block 981,951 of difficulty 126,670,117,964,737.34.
const GENESIS_BITS = 0x1d00ffff;
const BITS_981951 = 386021594;
const HASHES = 2 ** 32;

test('network_hashrate__difficulty__genesis__one', () => {
  expect(difficulty(GENESIS_BITS)).toBe(1);
});

test('network_hashrate__difficulty__mainnet_block__as_explorer', () => {
  expect(difficulty(BITS_981951)).toBeCloseTo(126_670_117_964_737.34, -1);
});

test('network_hashrate__difficulty__zero_mantissa__zero', () => {
  expect(difficulty(0x1d000000)).toBe(0);
});

test('network_hashrate__window_heights__chain__retargets_then_top', () => {
  expect(windowHeights(5000, null, RETARGET_INTERVAL)).toEqual([0, 2016, 4032, 5000]);
});

test('network_hashrate__window_heights__top_on_retarget__no_repeat', () => {
  expect(windowHeights(4032, null, RETARGET_INTERVAL)).toEqual([0, 2016, 4032]);
});

test('network_hashrate__window_heights__range__back_from_top', () => {
  expect(windowHeights(1000, 432, 144)).toEqual([568, 712, 856, 1000]);
});

test('network_hashrate__window_heights__range_past_genesis__whole_windows', () => {
  expect(windowHeights(300, 1000, 144)).toEqual([12, 156, 300]);
});

test('network_hashrate__window_work__within_period__first_difficulty', () => {
  const from = { height: 100, timestamp: 0, bits: GENESIS_BITS };
  const to = { height: 244, timestamp: 0, bits: BITS_981951 };
  expect(windowWork(from, to)).toBe(144 * HASHES);
});

test('network_hashrate__window_work__retarget_period__last_block_next_difficulty', () => {
  const from = { height: 2016, timestamp: 0, bits: GENESIS_BITS };
  const to = { height: 4032, timestamp: 0, bits: BITS_981951 };
  expect(windowWork(from, to) / ((2015 + difficulty(BITS_981951)) * HASHES)).toBeCloseTo(1, 12);
});

test('network_hashrate__window_work__across_retarget__split_at_it', () => {
  const from = { height: 4000, timestamp: 0, bits: GENESIS_BITS };
  const to = { height: 4144, timestamp: 0, bits: 0x1c7fff80 };
  expect(windowWork(from, to)).toBeCloseTo((31 + 113 * difficulty(0x1c7fff80)) * HASHES, -3);
});

test('network_hashrate__network_hashrate__ten_minute_blocks__difficulty_over_600_seconds', () => {
  const samples = networkHashrate([
    { height: 1000, timestamp: 1_000_000, bits: GENESIS_BITS },
    { height: 1144, timestamp: 1_086_400, bits: GENESIS_BITS },
  ]);
  expect(samples).toEqual([{ time: 1_086_400_000, rate: HASHES / 600 }]);
});

test('network_hashrate__network_hashrate__current_difficulty__about_900_eh', () => {
  const samples = networkHashrate([
    { height: 981_792, timestamp: 1_798_000_000, bits: BITS_981951 },
    { height: 981_936, timestamp: 1_798_086_400, bits: BITS_981951 },
  ]);
  expect(formatHashrate(samples[0].rate)).toBe('907 EH/s');
});

test('network_hashrate__network_hashrate__time_not_advancing__skipped', () => {
  const samples = networkHashrate([
    { height: 0, timestamp: 2000, bits: GENESIS_BITS },
    { height: 144, timestamp: 1999, bits: GENESIS_BITS },
    { height: 288, timestamp: 88_399, bits: GENESIS_BITS },
  ]);
  expect(samples.map((sample) => sample.time)).toEqual([88_399_000]);
});

test('network_hashrate__network_hashrate__one_header__none', () => {
  expect(networkHashrate([{ height: 0, timestamp: 1, bits: GENESIS_BITS }])).toEqual([]);
});
