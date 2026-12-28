import { useConfirmationAncestors } from '@/components/confirmation-analyzer';
import type { BlockSummary, TransactionInput, TransactionOutputSpend, TransactionSummary } from '@/lib/api/client';
import { useBlockTransactionHashes, useTransactionClasses } from '@/lib/hooks/useBlockchainData';
import { transactionTags } from '@/lib/utils/tx-tags';

// The tags of a tx. Its classes are read from
// its own bytes; its relatives are those in the pool, or for a confirmed tx
// in its block.
export function TransactionTags({
  tx,
  inputs,
  spends,
  tip,
  updating,
}: {
  tx: TransactionSummary;
  inputs?: TransactionInput[];
  spends: readonly TransactionOutputSpend[];
  tip?: BlockSummary;
  updating: boolean;
}) {
  const coinbase = tx.coinbase === true || tx.inputs[0]?.isCoinbase === true;
  const pooled = tx.status === 'unconfirmed';
  const classes = useTransactionClasses(tx.txid, !coinbase);
  const { ancestors } = useConfirmationAncestors(tx, inputs, tip, updating, pooled && !coinbase);
  const { data: block } = useBlockTransactionHashes(tx.blockHash ?? '', {
    enabled: !pooled && Boolean(tx.blockHash) && !coinbase,
  });
  if (coinbase) return '—';
  if (classes.isPending) return 'Reading…';
  if (classes.isError || classes.data === null) return 'Unavailable';

  const mined = new Set(block);
  const parent = pooled
    ? (ancestors.data?.ids.length ?? 0) > 0
    : (inputs ?? []).some((input) => input.prevTxId !== undefined && mined.has(input.prevTxId));
  const child = spends.some((spend) =>
    pooled ? spend.status === 'pending' : spend.status === 'spent' && mined.has(spend.txid)
  );
  const tags = transactionTags(classes.data, { parent, child });
  return tags.length === 0 ? (
    '—'
  ) : (
    <ul className="flex flex-wrap gap-1.5">
      {tags.map(({ label, detail }) => (
        <li
          key={label}
          title={detail}
          className="border-accent/40 bg-accentSecondary/10 text-accent cursor-help rounded border px-1.5 py-0.5 text-xs font-medium"
        >
          {label}
        </li>
      ))}
    </ul>
  );
}
