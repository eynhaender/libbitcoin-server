import { expect, test } from 'vitest';
import { TxClass } from '@/lib/utils/tx-classes';
import { transactionTags } from '@/lib/utils/tx-tags';

const labels = (...args: Parameters<typeof transactionTags>) => transactionTags(...args).map((tag) => tag.label);

const ALONE = { parent: false, child: false };

test('tx_tags__transaction_tags__classes__group_order', () => {
  const flags = TxClass.opReturn | TxClass.v2 | TxClass.rbf | TxClass.p2pk;
  expect(labels(flags, ALONE)).toEqual(['RBF enabled', 'Version 2', 'P2PK', 'OP_RETURN']);
});

test('tx_tags__transaction_tags__common_address_types__untagged', () => {
  const flags = TxClass.p2pkh | TxClass.p2sh | TxClass.p2wpkh | TxClass.p2wsh | TxClass.p2tr | TxClass.noRbf;
  expect(labels(flags, ALONE)).toEqual(['RBF disabled']);
});

test('tx_tags__transaction_tags__relatives__after_address_types', () => {
  const flags = TxClass.rbf | TxClass.p2ms | TxClass.consolidation;
  expect(labels(flags, { parent: true, child: true })).toEqual([
    'RBF enabled',
    'Bare multisig',
    'Paid for by child',
    'Pays for parent',
    'Consolidation',
  ]);
});

test('tx_tags__transaction_tags__none__empty', () => {
  expect(labels(0, ALONE)).toEqual([]);
});

test('tx_tags__transaction_tags__every_tag__explained', () => {
  const flags = Object.values(TxClass).reduce((sum, flag) => sum | flag, 0);
  const tags = transactionTags(flags, { parent: true, child: true });
  expect(tags.length).toBe(17);
  expect(tags.every((tag) => tag.detail.length > tag.label.length)).toBe(true);
});
