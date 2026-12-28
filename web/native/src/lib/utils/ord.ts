// Inscription envelopes of taproot script path spends, of ord and of other
// protocols, and runestones of outputs.

// OP_0 OP_IF opens an envelope; a push of "ord" makes it an ord inscription.
const ORD = [0x03, 0x6f, 0x72, 0x64] as const;
const OP_0 = 0x00;
const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_PUSHDATA4 = 0x4e;
const OP_1NEGATE = 0x4f;
const OP_1 = 0x51;
const OP_16 = 0x60;
const OP_IF = 0x63;
const OP_ENDIF = 0x68;
const ANNEX = '50';
const CONTROL_BASE = 33;
const CONTROL_NODE = 32;
const HASH_SIZE = 32;
const FIELD_BYTES = 32;
const MIME = /^[a-z]+\/[\w.+-]+(;.*)?$/iu;

/** Bodies are kept to this many bytes. */
export const INSCRIPTION_LIMIT = 100_000;

const CONTENT_TYPE_TAG = 1;
const DELEGATE_TAG = 11;

/** The protocol and header fields of an envelope other than ord. */
export interface Envelope {
  /** The first push, where it is text. */
  protocol?: string;
  /** The pushes before the content type, as text or hex. */
  fields: string[];
}

export interface Inscription {
  contentType?: string;
  /** The body, to at most INSCRIPTION_LIMIT bytes. */
  body: Uint8Array;
  length: number;
  cropped: boolean;
  /** The tx of the inscription whose content this one shows. */
  delegate?: string;
  envelope?: Envelope;
}

/** The inscriptions of one protocol and content type within an input. */
export interface InscriptionGroup {
  contentType?: string;
  envelope?: Envelope;
  count: number;
  size: number;
  /** The protocol named by a JSON body, such as BRC-20. */
  tag?: string;
  delegate?: string;
  text?: string;
  json?: unknown;
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function littleEndian(bytes: Uint8Array): number {
  return bytes.reduceRight((value, byte) => value * 256 + byte, 0);
}

/** The tapscript of a taproot script path spend, undefined if not one. */
export function tapscript(witness: readonly string[] | undefined): string | undefined {
  if (!witness) return undefined;
  const annexed = witness.length > 1 && witness.at(-1)?.startsWith(ANNEX);
  const stack = annexed ? witness.slice(0, -1) : witness;
  const control = stack.at(-1);
  if (stack.length < 2 || control === undefined) return undefined;
  const size = control.length / 2;
  if (size < CONTROL_BASE || (size - CONTROL_BASE) % CONTROL_NODE !== 0) return undefined;
  return stack.at(-2);
}

/** Whether a tapscript holds an envelope, of ord or of another protocol. */
export function isInscription(script: string | undefined): boolean {
  return script !== undefined && envelopeStarts(hexToBytes(script)).length > 0;
}

// The data of the push at a position and the position after it.
function readPush(raw: Uint8Array, at: number): [Uint8Array, number] {
  const code = raw[at];
  if (code === undefined) throw new RangeError('Push beyond script');
  if (code === OP_0) return [new Uint8Array(), at + 1];
  if (code === OP_1NEGATE) return [Uint8Array.of(0x81), at + 1];
  if (code >= OP_1 && code <= OP_16) return [Uint8Array.of(code - OP_1 + 1), at + 1];
  const width =
    code < OP_PUSHDATA1 ? 0 : code === OP_PUSHDATA1 ? 1 : code === OP_PUSHDATA2 ? 2 : code === OP_PUSHDATA4 ? 4 : -1;
  if (width < 0) throw new RangeError('Not a push');
  const size = width === 0 ? code : littleEndian(raw.subarray(at + 1, at + 1 + width));
  const start = at + 1 + width;
  if (start + size > raw.length) throw new RangeError('Push beyond script');
  return [raw.subarray(start, start + size), start + size];
}

// The position after the op at a position.
function skipOp(raw: Uint8Array, at: number): number {
  const code = raw[at];
  return code > OP_0 && code <= OP_PUSHDATA4 ? readPush(raw, at)[1] : at + 1;
}

// The positions after each OP_0 OP_IF among the ops of a script.
function envelopeStarts(raw: Uint8Array): number[] {
  const starts: number[] = [];
  try {
    for (let at = 0; at < raw.length; at = skipOp(raw, at))
      if (raw[at] === OP_0 && raw[at + 1] === OP_IF) starts.push(at + 2);
  } catch {
    // A push past the end of the script ends its ops.
  }
  return starts;
}

// The text of a push, undefined where it is not printable UTF-8.
function printable(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return /^[^\p{Cc}]+$/u.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

// A header push as text, or as hex shortened to FIELD_BYTES.
function fieldText(bytes: Uint8Array): string {
  if (bytes.length === 0) return '(empty)';
  const more = bytes.length > FIELD_BYTES ? '…' : '';
  return printable(bytes) ?? `0x${bytesToHex(bytes.subarray(0, FIELD_BYTES))}${more}`;
}

// The body of the pushes, kept to INSCRIPTION_LIMIT bytes.
function joinBody(chunks: readonly Uint8Array[]): Pick<Inscription, 'body' | 'length' | 'cropped'> {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const body = new Uint8Array(Math.min(length, INSCRIPTION_LIMIT));
  chunks.reduce((offset, chunk) => {
    if (offset < body.length) body.set(chunk.subarray(0, body.length - offset), offset);
    return offset + chunk.length;
  }, 0);
  return { body, length, cropped: length > INSCRIPTION_LIMIT };
}

// The envelope of another protocol whose pushes begin at a position: its
// protocol, header fields, then a push of a content type and the body.
function readEnvelope(raw: Uint8Array, at: number): Inscription | undefined {
  try {
    const pushes: Uint8Array[] = [];
    let position = at;
    while (position < raw.length && raw[position] !== OP_ENDIF) {
      const [data, next] = readPush(raw, position);
      pushes.push(data);
      position = next;
    }
    const protocol = pushes.length > 0 ? printable(pushes[0]) : undefined;
    const header = protocol === undefined ? pushes : pushes.slice(1);
    const type = header.findIndex((data) => MIME.test(printable(data) ?? ''));
    const fields = type < 0 ? header : header.slice(0, type);
    return {
      ...joinBody(type < 0 ? [] : header.slice(type + 1)),
      contentType: type < 0 ? undefined : printable(header[type]),
      envelope: { protocol, fields: fields.map(fieldText) },
    };
  } catch {
    return undefined;
  }
}

// The inscription of the ord envelope whose fields begin at a position.
function readInscription(raw: Uint8Array, at: number): Inscription | undefined {
  try {
    const fields: Array<[number, Uint8Array]> = [];
    let position = at;
    while (position < raw.length && raw[position] !== OP_0 && raw[position] !== OP_ENDIF) {
      const [tag, next] = readPush(raw, position);
      const [value, after] = readPush(raw, next);
      fields.push([littleEndian(tag), value]);
      position = after;
    }
    if (raw[position] === OP_0) position += 1;
    const chunks: Uint8Array[] = [];
    while (position < raw.length && raw[position] !== OP_ENDIF) {
      const [chunk, next] = readPush(raw, position);
      chunks.push(chunk);
      position = next;
    }
    const field = (tag: number) => fields.find(([key]) => key === tag)?.[1];
    const type = field(CONTENT_TYPE_TAG);
    const delegate = field(DELEGATE_TAG);
    return {
      ...joinBody(chunks),
      contentType: type && new TextDecoder().decode(type),
      delegate: delegate && delegate.length >= HASH_SIZE
        ? bytesToHex(delegate.slice(0, HASH_SIZE).reverse())
        : undefined,
    };
  } catch {
    return undefined;
  }
}

/** The inscriptions of a tapscript, ord and other envelopes, in script order. */
export function decodeInscriptions(script: string): Inscription[] {
  const raw = hexToBytes(script);
  return envelopeStarts(raw).flatMap((at) => {
    const ord = ORD.every((byte, offset) => raw[at + offset] === byte);
    const inscription = ord ? readInscription(raw, at + ORD.length) : readEnvelope(raw, at);
    return inscription ? [inscription] : [];
  });
}

/** Inscriptions grouped by protocol and content type, with the first text or JSON body. */
export function groupInscriptions(inscriptions: readonly Inscription[]): InscriptionGroup[] {
  const groups = new Map<string, InscriptionGroup>();
  for (const inscription of inscriptions) {
    const { contentType: type, envelope } = inscription;
    const key = `${envelope ? `envelope ${envelope.protocol ?? ''}` : 'ord'} ${type ?? ''}`;
    const group = groups.get(key) ?? { contentType: type, envelope, count: 0, size: 0 };
    groups.set(key, group);
    group.count += 1;
    group.size += inscription.length;
    group.delegate ??= inscription.delegate;
    const readable = type !== undefined && (type.includes('text') || type.includes('json'));
    if (!readable || inscription.cropped || group.text !== undefined || group.json !== undefined)
      continue;
    const text = new TextDecoder().decode(inscription.body);
    try {
      group.json = JSON.parse(text) as unknown;
      const protocol = (group.json as { p?: unknown } | null)?.p;
      if (typeof protocol === 'string') group.tag = protocol.toUpperCase();
    } catch {
      group.text = text;
    }
  }
  return [...groups.values()];
}

// Runestones: https://docs.ordinals.com/runes/specification.html

/** The rune of the first runes, which needs no etching. */
export const UNCOMMON_GOODS_ID = '1:0';

const MAX_VARINT_BYTES = 19;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SPACER = '•';
const DEFAULT_SYMBOL = '¤';
const MAX_CODE_POINT = 0x10ffffn;

const Tag = {
  Body: 0,
  Divisibility: 1,
  Flags: 2,
  Spacers: 3,
  Rune: 4,
  Symbol: 5,
  Premine: 6,
  Cap: 8,
  Amount: 10,
  Mint: 20,
  Pointer: 22,
} as const;

const Flag = {
  Etching: 1n,
  Terms: 2n,
} as const;

export interface Etching {
  divisibility: number;
  premine: bigint;
  symbol: string;
  name: string;
  spacedName: string;
  terms?: { cap?: bigint; amount?: bigint };
  supply: bigint;
}

export interface Edict {
  id: string;
  amount: bigint;
  output: number;
}

export interface Runestone {
  etching?: Etching;
  mint?: string;
  pointer?: number;
  edicts: Edict[];
}

export const UNCOMMON_GOODS: Etching = {
  divisibility: 0,
  premine: 0n,
  symbol: '⧉',
  name: 'UNCOMMONGOODS',
  spacedName: 'UNCOMMON•GOODS',
  terms: { cap: (1n << 128n) - 1n, amount: 1n },
  supply: (1n << 128n) - 1n,
};

/** The payload of an OP_RETURN OP_13 output script mnemonic, if a runestone. */
export function runestonePayload(mnemonic: string | undefined): Uint8Array | undefined {
  const tokens = mnemonic?.trim().split(/\s+/u) ?? [];
  if (tokens[0] !== 'return' || tokens[1] !== '13') return undefined;
  const pushes = tokens.slice(2).map((token) => /^\[(?:\d+\.)?([\da-f]*)\]$/iu.exec(token)?.[1]);
  if (pushes.some((push) => push === undefined)) return new Uint8Array();
  return hexToBytes(pushes.join(''));
}

function decodeVarints(payload: Uint8Array): bigint[] | undefined {
  const integers: bigint[] = [];
  let value = 0n;
  let width = 0;
  for (const byte of payload) {
    value |= BigInt(byte & 0x7f) << BigInt(7 * width);
    width += 1;
    if (width > MAX_VARINT_BYTES) return undefined;
    if ((byte & 0x80) === 0) {
      integers.push(value);
      value = 0n;
      width = 0;
    }
  }
  return width === 0 ? integers : undefined;
}

function runeName(rune: bigint): string {
  let name = '';
  for (let value = rune + 1n; value > 0n; value = (value - 1n) / 26n)
    name = ALPHABET[Number((value - 1n) % 26n)] + name;
  return name;
}

function spaceName(name: string, spacers: bigint): string {
  return [...name]
    .map((letter, index) => ((spacers >> BigInt(index)) & 1n && index < name.length - 1 ? letter + SPACER : letter))
    .join('');
}

/** The runestone of an output script mnemonic, undefined if none or malformed. */
export function decipherRunestone(mnemonic: string | undefined): Runestone | undefined {
  const payload = runestonePayload(mnemonic);
  const integers = payload && decodeVarints(payload);
  if (!integers) return undefined;
  const fields = new Map<number, bigint[]>();
  let index = 0;
  while (index < integers.length && integers[index] !== BigInt(Tag.Body)) {
    const tag = Number(integers[index]);
    const value = integers[index + 1];
    if (value === undefined) break;
    fields.set(tag, [...(fields.get(tag) ?? []), value]);
    index += 2;
  }

  // Edict ids are deltas from the previous edict's id.
  const edicts: Edict[] = [];
  let block = 0n;
  let tx = 0n;
  for (index += 1; index + 3 < integers.length; index += 4) {
    const [height, position, amount, output] = integers.slice(index, index + 4);
    tx = height === 0n ? tx + position : position;
    block += height;
    edicts.push({ id: `${block.toString()}:${tx.toString()}`, amount, output: Number(output) });
  }

  const first = (tag: number) => fields.get(tag)?.[0];
  const flags = first(Tag.Flags) ?? 0n;
  const mint = fields.get(Tag.Mint);
  const pointer = first(Tag.Pointer);
  return {
    etching: (flags & Flag.Etching) === 0n ? undefined : etchingOf(first, (flags & Flag.Terms) !== 0n),
    mint: mint && mint.length >= 2 ? `${mint[0].toString()}:${mint[1].toString()}` : undefined,
    pointer: pointer === undefined ? undefined : Number(pointer),
    edicts,
  };
}

function etchingOf(first: (tag: number) => bigint | undefined, terms: boolean): Etching {
  const name = runeName(first(Tag.Rune) ?? 0n);
  const symbol = first(Tag.Symbol);
  const premine = first(Tag.Premine) ?? 0n;
  const cap = terms ? first(Tag.Cap) : undefined;
  const amount = terms ? first(Tag.Amount) : undefined;
  return {
    divisibility: Number(first(Tag.Divisibility) ?? 0n),
    premine,
    symbol: symbol === undefined || symbol > MAX_CODE_POINT ? DEFAULT_SYMBOL : String.fromCodePoint(Number(symbol)),
    name,
    spacedName: spaceName(name, first(Tag.Spacers) ?? 0n),
    terms: terms ? { cap, amount } : undefined,
    supply: (cap ?? 0n) * (amount ?? 0n) + premine,
  };
}

/** A rune amount in whole units, capped at the largest safe integer. */
export function runeUnits(amount: bigint, divisibility: number): number {
  const units = amount / 10n ** BigInt(divisibility);
  return units > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(units);
}
