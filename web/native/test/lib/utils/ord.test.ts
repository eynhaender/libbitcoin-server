import { expect, test } from 'vitest';
import {
  decipherRunestone,
  decodeInscriptions,
  groupInscriptions,
  INSCRIPTION_LIMIT,
  isInscription,
  runestonePayload,
  runeUnits,
  tapscript,
} from '@/lib/utils/ord';

// Mainnet tx 68e596d6e112b3ada295b6eaa8e5c3c20d956f1ea46e8472a53d9292194e2f56,
// input 0: a BRC-20 mint with a parent field.
const SIGNATURE =
  '664d2d7d12e27cfa7ba452d6eba000aa988e988495844c6e7918a657bab6715624e730f721e2aecb686a79e51c484f4581f4644978184f7f56f6117fc77d6bd1';
const BRC20_SCRIPT =
  '20ae04a5ea7ba7cfef3c50233f5c7c3229a5b0c291b74ab35e35e510b938a13cdfac0063036f7264010320f097d90c64963216a1b9eb9360d42503d36a2f2518ab0df37f0cf0cc0d813935010118746578742f706c61696e3b636861727365743d7574662d3800337b2270223a226272632d3230222c226f70223a226d696e74222c227469636b223a226176736f72222c22616d74223a2231227d68';
const CONTROL = 'c1ae04a5ea7ba7cfef3c50233f5c7c3229a5b0c291b74ab35e35e510b938a13cdf';

// Mainnet tx 98f24e9cebb6299ce44f534ad749d7e7323614a46e43dc0bd022a99b07505323,
// input 2: a MetaID envelope of an MRC-20 transfer.
const METAID_SCRIPT =
  '203d30bd9c45f028e0289dd041a3423f7770b92f3569eeab37ce33d71c9aeef443ac0063066d65746169640468696465122f66742f6d726332302f7472616e73666572013005312e302e30106170706c69636174696f6e2f6a736f6e4c665b7b22616d6f756e74223a2231303030222c22766f7574223a312c226964223a22386365353930393138613364343933363331616239643965336262633839653332326633646430383335346166383766393763303732313838313862373866346930227d5d68';

const KEY = '20ae04a5ea7ba7cfef3c50233f5c7c3229a5b0c291b74ab35e35e510b938a13cdfac';
const MARK = '0063036f7264';
const ENDIF = '68';
// A tapscript of one envelope of the given fields and body pushes.
const envelope = (fields: string, body: string) => `${KEY}${MARK}${fields}00${body}${ENDIF}`;
const hex = (text: string) =>
  Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
const push = (text: string) => `${(text.length / 2).toString(16).padStart(2, '0')}${text}`;
const TEXT_TYPE = `0101${push(hex('text/plain'))}`;
const IMAGE_TYPE = `0101${push(hex('image/webp'))}`;

test('ord__tapscript__script_path__second_from_last', () => {
  expect(tapscript([SIGNATURE, BRC20_SCRIPT, CONTROL])).toBe(BRC20_SCRIPT);
});

test('ord__tapscript__annex__skipped', () => {
  expect(tapscript([SIGNATURE, BRC20_SCRIPT, CONTROL, '50aa'])).toBe(BRC20_SCRIPT);
});

test('ord__tapscript__key_path__undefined', () => {
  expect(tapscript([SIGNATURE])).toBeUndefined();
});

test('ord__tapscript__control_block_size_invalid__undefined', () => {
  expect(tapscript([SIGNATURE, BRC20_SCRIPT, `${CONTROL}00`])).toBeUndefined();
});

test('ord__tapscript__no_witness__undefined', () => {
  expect(tapscript(undefined)).toBeUndefined();
});

test('ord__is_inscription__envelope__true', () => {
  expect(isInscription(BRC20_SCRIPT)).toBe(true);
});

test('ord__is_inscription__no_envelope__false', () => {
  expect(isInscription(KEY)).toBe(false);
});

test('ord__is_inscription__other_protocol_envelope__true', () => {
  expect(isInscription(METAID_SCRIPT)).toBe(true);
});

test('ord__is_inscription__envelope_bytes_within_push__false', () => {
  expect(isInscription(`${push(MARK)}ac`)).toBe(false);
});

test('ord__decode_inscriptions__envelope_bytes_within_push__none', () => {
  expect(decodeInscriptions(`${push(MARK)}ac`)).toEqual([]);
});

test('ord__decode_inscriptions__metaid__protocol_fields_and_content_type', () => {
  const [inscription] = decodeInscriptions(METAID_SCRIPT);
  expect(inscription.envelope).toEqual({ protocol: 'metaid', fields: ['hide', '/ft/mrc20/transfer', '0', '1.0.0'] });
  expect(inscription.contentType).toBe('application/json');
  expect(inscription.length).toBe(102);
});

test('ord__decode_inscriptions__ord__no_envelope_fields', () => {
  expect(decodeInscriptions(BRC20_SCRIPT)[0].envelope).toBeUndefined();
});

test('ord__decode_inscriptions__binary_pushes__hex_fields_without_protocol', () => {
  const [inscription] = decodeInscriptions(`${KEY}0063${push('00ff')}00${ENDIF}`);
  expect(inscription.envelope).toEqual({ protocol: undefined, fields: ['0x00ff', '(empty)'] });
  expect(inscription.contentType).toBeUndefined();
  expect(inscription.length).toBe(0);
});

test('ord__decode_inscriptions__long_binary_push__shortened_field', () => {
  const [inscription] = decodeInscriptions(`${KEY}0063${push(hex('p'))}${push('ff'.repeat(33))}${ENDIF}`);
  expect(inscription.envelope).toEqual({ protocol: 'p', fields: [`0x${'ff'.repeat(32)}…`] });
});

test('ord__group_inscriptions__metaid__json_with_envelope', () => {
  expect(groupInscriptions(decodeInscriptions(METAID_SCRIPT))).toEqual([
    {
      contentType: 'application/json',
      envelope: { protocol: 'metaid', fields: ['hide', '/ft/mrc20/transfer', '0', '1.0.0'] },
      count: 1,
      size: 102,
      json: [{ amount: '1000', vout: 1, id: '8ce590918a3d493631ab9d9e3bbc89e322f3dd08354af87f97c07218818b78f4i0' }],
    },
  ]);
});

test('ord__group_inscriptions__ord_and_other_protocol__separate_groups', () => {
  const script = envelope(TEXT_TYPE, push(hex('gm'))) + METAID_SCRIPT.slice(KEY.length);
  expect(groupInscriptions(decodeInscriptions(script)).map((group) => group.envelope?.protocol ?? 'ord')).toEqual([
    'ord',
    'metaid',
  ]);
});

test('ord__decode_inscriptions__brc20__content_type_and_length', () => {
  const [inscription] = decodeInscriptions(BRC20_SCRIPT);
  expect(inscription.contentType).toBe('text/plain;charset=utf-8');
  expect(inscription.length).toBe(51);
  expect(inscription.cropped).toBe(false);
});

test('ord__group_inscriptions__brc20__tagged_json', () => {
  expect(groupInscriptions(decodeInscriptions(BRC20_SCRIPT))).toEqual([
    {
      contentType: 'text/plain;charset=utf-8',
      count: 1,
      size: 51,
      tag: 'BRC-20',
      json: { p: 'brc-20', op: 'mint', tick: 'avsor', amt: '1' },
    },
  ]);
});

test('ord__group_inscriptions__plain_text__text', () => {
  const groups = groupInscriptions(decodeInscriptions(envelope(TEXT_TYPE, push(hex('gm')))));
  expect(groups).toEqual([{ contentType: 'text/plain', count: 1, size: 2, text: 'gm' }]);
});

test('ord__group_inscriptions__image__size_only', () => {
  const groups = groupInscriptions(decodeInscriptions(envelope(IMAGE_TYPE, push('52494646'))));
  expect(groups).toEqual([{ contentType: 'image/webp', count: 1, size: 4 }]);
});

test('ord__group_inscriptions__two_of_one_type__counted', () => {
  const script = envelope(IMAGE_TYPE, push('aa')) + MARK + IMAGE_TYPE + '00' + push('bbcc') + ENDIF;
  expect(groupInscriptions(decodeInscriptions(script))).toEqual([{ contentType: 'image/webp', count: 2, size: 3 }]);
});

test('ord__group_inscriptions__no_content_type__undefined_type', () => {
  expect(groupInscriptions(decodeInscriptions(envelope('', push('aa'))))).toEqual([
    { contentType: undefined, count: 1, size: 1 },
  ]);
});

test('ord__decode_inscriptions__chunked_body__joined', () => {
  const [inscription] = decodeInscriptions(envelope(TEXT_TYPE, push(hex('g')) + push(hex('m'))));
  expect(new TextDecoder().decode(inscription.body)).toBe('gm');
});

test('ord__decode_inscriptions__over_limit__cropped_and_not_shown', () => {
  const chunk = `4d0802${'61'.repeat(520)}`;
  const script = envelope(TEXT_TYPE, chunk.repeat(Math.ceil(INSCRIPTION_LIMIT / 520) + 1));
  const [inscription] = decodeInscriptions(script);
  expect(inscription.cropped).toBe(true);
  expect(inscription.body.length).toBe(INSCRIPTION_LIMIT);
  expect(groupInscriptions([inscription])[0].text).toBeUndefined();
});

test('ord__decode_inscriptions__delegate__reversed_txid', () => {
  const txid = '00'.repeat(31) + 'ff';
  const [inscription] = decodeInscriptions(`${KEY}${MARK}010b20ff${'00'.repeat(31)}${ENDIF}`);
  expect(inscription.delegate).toBe(txid);
  expect(inscription.length).toBe(0);
});

test('ord__decode_inscriptions__push_beyond_script__none', () => {
  expect(decodeInscriptions(`${KEY}${MARK}0101ff`)).toEqual([]);
});

test('ord__runestone_payload__not_op_13__undefined', () => {
  expect(runestonePayload('return [00]')).toBeUndefined();
});

test('ord__runestone_payload__sized_push__joined', () => {
  expect(runestonePayload('return 13 [1.0201] [16]')).toEqual(Uint8Array.of(2, 1, 0x16));
});

// Mainnet tx 3e8a0ebd5cf8375b00538e1ced75715b7eb0eedd98cdf3cbabe1ecf5e0eeb7a8.
test('ord__decipher_runestone__etching__premine_and_pointer', () => {
  const runestone = decipherRunestone('return 13 [020101060680809aa6eaafe3011601]');
  expect(runestone?.pointer).toBe(1);
  expect(runestone?.etching).toEqual({
    divisibility: 6,
    premine: 1_000_000_000_000_000n,
    symbol: '¤',
    name: 'A',
    spacedName: 'A',
    terms: undefined,
    supply: 1_000_000_000_000_000n,
  });
});

// Mainnet tx 977d378fb3dd4a3527c2ff7ea99f8a84a6b2c8066f69550654be5d7a24846ec5.
test('ord__decipher_runestone__edict__rune_id', () => {
  expect(decipherRunestone('return 13 [00ade53bbc019daec3b791b90600]')?.edicts).toEqual([
    { id: '979629:188', amount: 28_351_464_003_357n, output: 0 },
  ]);
});

// Mainnet tx ef7df7c3c7fcfc0df8e860a75077d47c82989b246f6448da6a273a49719d7dfa.
test('ord__decipher_runestone__mint__uncommon_goods', () => {
  const runestone = decipherRunestone('return 13 [14011400ff7f818cec82d08bc0a88281d215]');
  expect(runestone?.mint).toBe('1:0');
  expect(runestone?.etching).toBeUndefined();
});

test('ord__decipher_runestone__edicts__ids_delta_encoded', () => {
  const ids = decipherRunestone('return 13 [00020305010004060001070700]')?.edicts.map((edict) => edict.id);
  expect(ids).toEqual(['2:3', '2:7', '3:7']);
});

test('ord__decipher_runestone__etching_with_terms__name_spacers_symbol_supply', () => {
  // Flags etching and terms, rune 27 (AB), spacers 1, symbol 'R', cap 1, amount 5.
  const etching = decipherRunestone('return 13 [0203041b0301055208010a05]')?.etching;
  expect(etching?.spacedName).toBe('A•B');
  expect(etching?.symbol).toBe('R');
  expect(etching?.terms).toEqual({ cap: 1n, amount: 5n });
  expect(etching?.supply).toBe(5n);
});

test('ord__decipher_runestone__truncated_varint__undefined', () => {
  expect(decipherRunestone('return 13 [80]')).toBeUndefined();
});

test('ord__decipher_runestone__not_runestone__undefined', () => {
  expect(decipherRunestone('return [6a]')).toBeUndefined();
});

test('ord__rune_units__divisibility__whole_units', () => {
  expect(runeUnits(1_000_000_000_000_000n, 6)).toBe(1_000_000_000);
});

test('ord__rune_units__over_safe_integer__capped', () => {
  expect(runeUnits(1n << 128n, 0)).toBe(Number.MAX_SAFE_INTEGER);
});
