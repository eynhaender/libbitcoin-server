import { expect, test } from 'vitest';
import { RIVER_OUT, RIVER_PLANE, riverLayout } from '@/lib/utils/coin-river';
import { walletEntries, type WalletConflict, type WalletTx } from '@/lib/wallet';

const id = (name: string) => name.padStart(64, '0');
const tx = (fields: Partial<WalletTx>): WalletTx => ({
  hash: id('0'),
  height: null,
  position: 0,
  time: 0,
  coinbase: false,
  outputs: [],
  inputs: [],
  ...fields,
  ...(fields.hash === undefined ? {} : { hash: id(fields.hash) }),
});
const coin = (hash: string, value: number, index = 0) => ({ hash: id(hash), index, value });
const conflict = (txs: { hash: string; spends: string[] }[], expected: string[]): WalletConflict => ({
  complete: true,
  exact: true,
  pessimistic: [],
  optimistic: [],
  expected: expected.map(id),
  txs: txs.map((member) => ({ hash: id(member.hash), inputs: member.spends.map((spent) => coin(spent, 1)) })),
});

// a pays 500, b spends it and keeps 300 as change, c is mined, d and e both
// spend the change, f is paid from outside.
const txs = [
  tx({ hash: 'a', height: 10, outputs: [{ index: 0, value: 500 }] }),
  tx({ hash: 'b', height: 20, outputs: [{ index: 1, value: 300 }], inputs: [coin('a', 500)] }),
  tx({ hash: 'c', height: 80, coinbase: true, outputs: [{ index: 0, value: 5_000 }] }),
  tx({ hash: 'd', time: 1, inputs: [coin('b', 300, 1)] }),
  tx({ hash: 'e', time: 2, outputs: [{ index: 0, value: 50 }], inputs: [coin('b', 300, 1)] }),
  tx({ hash: 'f', time: 3, outputs: [{ index: 0, value: 20 }] }),
];
const conflicts = [conflict([{ hash: 'd', spends: ['b'] }, { hash: 'e', spends: ['b'] }], ['e'])];
const ledger = walletEntries(txs, 100, conflicts);
const layout = riverLayout(ledger, conflicts);
const node = (hash: string) => layout.nodes[layout.nodeOf[ledger.txs.find(id(hash))]];

test('coin_river__nodes__confirmed_below_plane_pending_above', () => {
  expect(layout.nodesBelow).toBe(3);
  expect(node('a').y).toBeLessThan(node('b').y);
  expect(node('b').y).toBeLessThan(node('c').y);
  expect(node('c').y).toBeLessThan(0);
  expect(node('d').y).toBeGreaterThan(0);
  expect(node('f').y).toBeGreaterThan(0);
});

test('coin_river__nodes__kinds__by_amount_and_status', () => {
  expect(['a', 'b', 'c', 'd', 'e', 'f'].map((hash) => node(hash).kind)).toEqual([
    'received',
    'sent',
    'mined',
    'conflicting',
    'pending',
    'pending',
  ]);
});

test('coin_river__columns__spender_stands_in_column_of_its_coin', () => {
  expect([node('b').x, node('b').z]).toEqual([node('a').x, node('a').z]);
  expect([node('c').x, node('c').z]).not.toEqual([node('a').x, node('a').z]);
});

test('coin_river__columns__conflicting_spends__fork_from_the_coin', () => {
  const forks = layout.tubes.filter((tube) => tube.kind === 'conflicting' && tube.ay === 0);
  expect(forks.map((tube) => tube.owner).sort()).toEqual([ledger.txs.find(id('d')), ledger.txs.find(id('e'))].sort());
  expect([node('d').x, node('d').z]).toEqual([node('b').x, node('b').z]);
  expect([node('e').x, node('e').z]).not.toEqual([node('d').x, node('d').z]);
});

test('coin_river__caps__unspent_coins_reach_plane', () => {
  expect(layout.caps.map((cap) => cap.kind).sort()).toEqual(['contested', 'immature']);
  expect(layout.caps.find((cap) => cap.kind === 'immature')?.share).toBeCloseTo(0.21, 9);
  expect(layout.tubes.filter((tube) => tube.kind === 'unspent').every((tube) => tube.by === 0)).toBe(true);
});

test('coin_river__tubes__spent_coin__joins_its_txs', () => {
  const [spent] = layout.tubes.filter((tube) => tube.kind === 'spent');
  expect([spent.ay, spent.by]).toEqual([node('a').y, node('b').y]);
  expect(layout.tubes.indexOf(spent)).toBeLessThan(layout.tubesBelow);
});

test('coin_river__tubes__pending_coin_unspent__ends_open', () => {
  const ends = layout.nodes.filter((item) => item.kind === 'end');
  expect(ends.map((item) => item.owner).sort()).toEqual([ledger.txs.find(id('e')), ledger.txs.find(id('f'))].sort());
});

test('coin_river__tubes__outside__for_receipts_and_sends', () => {
  const stubs = layout.tubes.filter((tube) => tube.kind === 'outside');
  expect(stubs).toHaveLength(5);
  expect(stubs.every((tube) => tube.straight)).toBe(true);
});

test('coin_river__rival__outside_tx__beside_its_conflict', () => {
  const rivals = [conflict([{ hash: 'f', spends: ['x'] }, { hash: 'g', spends: ['x'] }], ['f'])];
  const rival = riverLayout(walletEntries(txs, 100, rivals), rivals).nodes.find((item) => item.kind === 'rival');
  expect(rival?.rivals).toEqual([ledger.txs.find(id('f'))]);
  expect(rival?.y).toBe(node('f').y);
});

test('coin_river__columns__freed_column__taken_again', () => {
  const chain = [
    tx({ hash: 'a', height: 10, outputs: [{ index: 0, value: 500 }] }),
    tx({ hash: 'b', height: 20, inputs: [coin('a', 500)] }),
    tx({ hash: 'c', height: 30, outputs: [{ index: 0, value: 100 }] }),
  ];
  const entries = walletEntries(chain, 100);
  const placed = riverLayout(entries);
  const at = (hash: string) => placed.nodes[placed.nodeOf[entries.txs.find(id(hash))]];
  expect([at('c').x, at('c').z]).toEqual([at('a').x, at('a').z]);
});

test('coin_river__empty__no_nodes', () => {
  const empty = riverLayout(walletEntries([], 0));
  expect(empty.nodes).toHaveLength(0);
  expect(empty.tubes).toHaveLength(0);
});

test('coin_river__tubes__identity__coin_and_what_it_reaches', () => {
  const [a, b, d] = ['a', 'b', 'd'].map((hash) => ledger.txs.find(id(hash)));
  const is = (from: number, coin: number, to: number) =>
    layout.tubes.filter((tube) => tube.from === from && tube.coin === coin && tube.to === to).length;
  expect(is(a, 0, b)).toBe(1);
  expect(is(b, 1, RIVER_PLANE)).toBe(1);
  expect(is(b, 1, d)).toBe(1);
  expect(is(d, -1, RIVER_OUT)).toBe(1);
});

test('coin_river__columns__rival_spender__joined_directly', () => {
  const forks = layout.tubes.filter((tube) => tube.kind === 'conflicting' && tube.ay === 0);
  const straight = (hash: string) => forks.find((tube) => tube.owner === ledger.txs.find(id(hash)))?.straight;
  expect(straight('d')).toBe(false);
  expect(straight('e')).toBe(true);
});

test('coin_river__columns__later_tx_of_block_lower__column_of_its_coin_kept', () => {
  // 1c spends 1b within the block and stands above 1d, which spends 1a.
  const block = [
    tx({ hash: '1a', height: 10, outputs: [{ index: 0, value: 100 }] }),
    tx({ hash: '1b', height: 30, position: 1, outputs: [{ index: 0, value: 50 }] }),
    tx({ hash: '1c', height: 30, position: 2, outputs: [{ index: 0, value: 30 }, { index: 1, value: 20 }], inputs: [coin('1b', 50)] }),
    tx({ hash: '1d', height: 30, position: 3, outputs: [{ index: 0, value: 90 }], inputs: [coin('1a', 100)] }),
  ];
  const entries = walletEntries(block, 100);
  const placed = riverLayout(entries);
  const at = (hash: string) => placed.nodes[placed.nodeOf[entries.txs.find(id(hash))]];
  const made = placed.tubes.filter((tube) => tube.from === entries.txs.find(id('1c')) && tube.coin >= 0);
  expect(at('1c').y).toBeGreaterThan(at('1d').y);
  expect([at('1d').x, at('1d').z]).toEqual([at('1a').x, at('1a').z]);
  expect(made.map((tube) => [tube.cx, tube.cz])).not.toContainEqual([at('1d').x, at('1d').z]);
});
