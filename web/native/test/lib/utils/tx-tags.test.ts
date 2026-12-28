import { expect, test } from 'vitest';
import { TxClass } from '@/lib/utils/tx-classes';
import { transactionTags } from '@/lib/utils/tx-tags';

const ALONE = { parent: false, child: false };

test('tx_tags__transaction_tags__classes__group_order', () => {
  const flags = TxClass.opReturn | TxClass.v2 | TxClass.rbf | TxClass.p2pk;
  expect(transactionTags(flags, ALONE)).toEqual(['RBF enabled', 'Version 2', 'P2PK', 'OP_RETURN']);
});

test('tx_tags__transaction_tags__common_address_types__untagged', () => {
  const flags = TxClass.p2pkh | TxClass.p2sh | TxClass.p2wpkh | TxClass.p2wsh | TxClass.p2tr | TxClass.noRbf;
  expect(transactionTags(flags, ALONE)).toEqual(['RBF disabled']);
});

test('tx_tags__transaction_tags__relatives__after_address_types', () => {
  const flags = TxClass.rbf | TxClass.p2ms | TxClass.consolidation;
  expect(transactionTags(flags, { parent: true, child: true })).toEqual([
    'RBF enabled',
    'Bare multisig',
    'Paid for by child',
    'Pays for parent',
    'Consolidation',
  ]);
});

test('tx_tags__transaction_tags__none__empty', () => {
  expect(transactionTags(0, ALONE)).toEqual([]);
});
