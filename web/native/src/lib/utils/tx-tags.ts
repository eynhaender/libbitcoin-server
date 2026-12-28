import { TX_CLASS_GROUPS, TxClass, type TxClassKey } from './tx-classes';

// The common address types, which are not shown as tags.
const UNTAGGED = TxClass.p2pkh | TxClass.p2sh | TxClass.p2wpkh | TxClass.p2wsh | TxClass.p2tr;

// What each tagged class means, as read from the tx's own bytes.
const DETAILS: Partial<Record<TxClassKey, string>> = {
  rbf: 'An input signals replace-by-fee (BIP125): its sequence is below 0xfffffffe, so a version paying more may replace it.',
  noRbf: 'No input signals replace-by-fee: every sequence is 0xfffffffe or final.',
  v1: 'Version 1, the original tx format.',
  v2: 'Version 2, which enables relative locktimes (BIP68).',
  v3: 'Version 3 (TRUC, BIP431): a pool following it keeps at most one unconfirmed parent and one child of at most 1,000 vB.',
  postQuantum:
    'Creates or spends an output locked by a Binohash or PQSB script, hash puzzles meant to hold where a quantum computer could forge its signatures.',
  p2pk: 'Pays to or spends a bare public key (P2PK).',
  p2ms: 'Pays to or spends a bare multisig script.',
  opReturn: 'Has an OP_RETURN output, which carries data and can never be spent.',
  fakePubkey: 'A P2PK or bare multisig output holds a key that is not a public key: data posing as a key, its coins unspendable.',
  inscription: 'Reveals an inscription: an OP_FALSE OP_IF envelope in a tapscript, of ordinals or another protocol such as MetaID.',
  fakeScripthash: 'Data in a run of P2WSH outputs posing as script hashes (OLGA), their coins unspendable.',
  annex: 'A taproot input carries an annex, a witness field reserved for future rules.',
  consolidation: 'Five or more inputs per output, as when a wallet merges its coins.',
  batchPayout: 'Five or more outputs per input, as when a batch of payments is sent at once.',
};

const CHILD = {
  label: 'Paid for by child',
  detail: 'A tx in the pool, or for a confirmed tx in its block, spends one of its outputs, its fee helping this one be mined (CPFP).',
};
const PARENT = {
  label: 'Pays for parent',
  detail: 'It spends an output of a tx in the pool, or for a confirmed tx in its block, its fee helping that parent be mined (CPFP).',
};

// Relatives in the pool, or for a confirmed tx in its block.
export interface Relatives {
  parent: boolean;
  child: boolean;
}

export interface TransactionTag {
  label: string;
  detail: string;
}

// The tags of a tx: its classes in their groups,
// the relatives that pay for it or that it pays for after its address types.
export function transactionTags(flags: number, { parent, child }: Relatives): TransactionTag[] {
  const [features, addresses, ...rest] = TX_CLASS_GROUPS.map((group) =>
    group.classes
      .filter((option) => (flags & TxClass[option.id] & ~UNTAGGED) !== 0)
      .map((option) => ({ label: option.label, detail: DETAILS[option.id] ?? option.label }))
  );
  const relatives = [...(child ? [CHILD] : []), ...(parent ? [PARENT] : [])];
  return [...features, ...addresses, ...relatives, ...rest.flat()];
}
