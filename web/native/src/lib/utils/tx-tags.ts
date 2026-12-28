import { TX_CLASS_GROUPS, TxClass } from './tx-classes';

// The common address types, which are not shown as tags.
const UNTAGGED = TxClass.p2pkh | TxClass.p2sh | TxClass.p2wpkh | TxClass.p2wsh | TxClass.p2tr;

// Relatives in the pool, or for a confirmed tx in its block.
export interface Relatives {
  parent: boolean;
  child: boolean;
}

// The tags of a tx: its classes in their groups,
// the relatives that pay for it or that it pays for after its address types.
export function transactionTags(flags: number, { parent, child }: Relatives): string[] {
  const [features, addresses, ...rest] = TX_CLASS_GROUPS.map((group) =>
    group.classes.filter((option) => (flags & TxClass[option.id] & ~UNTAGGED) !== 0).map((option) => option.label)
  );
  const relatives = [...(child ? ['Paid for by child'] : []), ...(parent ? ['Pays for parent'] : [])];
  return [...features, ...addresses, ...relatives, ...rest.flat()];
}
