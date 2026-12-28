import { Link } from 'react-router-dom';
import { Spinner } from '@/components/spinner';
import { useRuneEtchings, type RuneEtching } from '@/lib/hooks/useBlockchainData';
import { formatBytes, formatNumber } from '@/lib/utils/format';
import {
  decipherRunestone,
  decodeInscriptions,
  groupInscriptions,
  runeUnits,
  UNCOMMON_GOODS_ID,
  type Runestone,
} from '@/lib/utils/ord';
import { transactionPath } from '@/lib/utils/routes';

const BADGE = 'bg-accent/15 text-accent rounded px-1.5 py-0.5 text-[11px] font-medium';
const BODY = 'text-textPrimary bg-inset block rounded px-2 py-1 font-mono text-[11px] break-words whitespace-pre-wrap';
const SHORTEN = 100_000;

/** A badge that shows or hides the ord data of an input or output. */
export function OrdBadge({ label, shown, onToggle }: { label: string; shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={shown}
      title={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}
      className={`${BADGE} hover:bg-accent/25 shrink-0`}
    >
      {label}
    </button>
  );
}

/** The inscriptions of a tapscript, by protocol and content type. */
export function InscriptionData({ script }: { script: string }) {
  const groups = groupInscriptions(decodeInscriptions(script));
  if (groups.length === 0) return <ErrorLine />;
  return (
    <div className="mt-2 space-y-2 text-xs">
      {groups.map((group) => (
        <div key={`${group.envelope?.protocol ?? ''} ${group.contentType ?? ''}`} className="space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            {group.envelope && <span className={BADGE}>{group.envelope.protocol ?? 'Unknown protocol'}</span>}
            {(group.tag ?? group.contentType ?? !group.envelope) && (
              <span className={BADGE}>
                {group.count > 1 ? `${String(group.count)} ` : ''}
                {group.tag ?? group.contentType ?? 'Unknown'}
              </span>
            )}
            {group.size > 0 && <span className={BADGE}>{formatBytes(group.size)}</span>}
            {group.delegate && (
              <Link to={transactionPath(group.delegate)} className="text-accent hover:text-accentSecondary">
                Source inscription
              </Link>
            )}
          </div>
          {group.envelope && group.envelope.fields.length > 0 && (
            <p className="text-textMuted font-mono text-[11px] break-all">{group.envelope.fields.join(' · ')}</p>
          )}
          {group.json !== undefined && <pre className={BODY}>{JSON.stringify(group.json, null, 2)}</pre>}
          {group.text !== undefined && <pre className={BODY}>{group.text}</pre>}
        </div>
      ))}
    </div>
  );
}

/** The mint, etching and transfers of a runestone. */
export function RunestoneData({ mnemonic }: { mnemonic: string | undefined }) {
  const runestone = decipherRunestone(mnemonic);
  return runestone ? <RunestoneLines runestone={runestone} /> : <ErrorLine />;
}

function RunestoneLines({ runestone }: { runestone: Runestone }) {
  const ids = [...new Set([...(runestone.mint ? [runestone.mint] : []), ...runestone.edicts.map((edict) => edict.id)])];
  const { etchings, pending } = useRuneEtchings(ids, true);
  const mint = runestone.mint ? etchings.get(runestone.mint) : undefined;
  const amount = mint?.etching.terms?.amount;
  const minted = amount ? runeUnits(amount, mint.etching.divisibility) : 0;
  const etching = runestone.etching;
  const transferred = [...new Set(runestone.edicts.map((edict) => edict.id))].filter((id) => etchings.has(id));
  const premine = etching ? runeUnits(etching.premine, etching.divisibility) : 0;

  if (pending) return <Spinner label="Reading rune etchings…" className="mt-2 text-xs" />;
  if (minted === 0 && !etching?.supply && transferred.length === 0) return <ErrorLine />;
  return (
    <div className="text-textMuted mt-2 space-y-1 text-xs">
      {minted > 0 && runestone.mint && mint && (
        <p>
          Mint <span className="text-textPrimary">{shorten(minted)}</span>{' '}
          <RuneName id={runestone.mint} rune={mint} />
        </p>
      )}
      {etching && etching.supply > 0n && (
        <p>
          {etching.premine > 0n ? (
            <>
              Premine <span className="text-textPrimary">{shorten(premine)}</span> {etching.symbol}{' '}
              <span className="text-textPrimary">{etching.spacedName}</span> (
              {formatNumber((Number(etching.premine) / Number(etching.supply)) * 100, { maximumFractionDigits: 0 })}% of
              total supply)
            </>
          ) : (
            <>
              Etching of {etching.symbol} <span className="text-textPrimary">{etching.spacedName}</span>
            </>
          )}
        </p>
      )}
      {transferred.map((id) => {
        const rune = etchings.get(id);
        return (
          rune && (
            <p key={id}>
              Transfer <RuneName id={id} rune={rune} />
            </p>
          )
        );
      })}
    </div>
  );
}

function RuneName({ id, rune }: { id: string; rune: RuneEtching }) {
  const name = <span className="text-textPrimary">{rune.etching.spacedName}</span>;
  return (
    <>
      {rune.etching.symbol}{' '}
      {id === UNCOMMON_GOODS_ID || !rune.txid ? (
        name
      ) : (
        <Link to={transactionPath(rune.txid)} className="text-accent hover:text-accentSecondary" title={`Rune ${id}`}>
          {rune.etching.spacedName}
        </Link>
      )}
    </>
  );
}

function ErrorLine() {
  return <p className="text-textMuted mt-2 text-xs italic">Error decoding data</p>;
}

function shorten(value: number): string {
  return value >= SHORTEN
    ? formatNumber(value, { notation: 'compact', maximumFractionDigits: 2 })
    : formatNumber(value);
}
