// Instruction key (지시키 누르기, id instruction_key; audio folder cheonggi_baekgi): instruction DSL and session assembly.
// Port of the pure parts of legacy_python/activities/cheonggi_baekgi/items.py (parse, validity, structure, block composition).
// DSL example "F2,~J1,F3": press F twice, do NOT press J, press F three times. F = triangle (pad 5, "t"), J = square (pad 2, "s").
import { PyRandom } from '../../stimuli/pyRandom.js';

export const KEYS = ['F', 'J'];
export const PAD_OF = { F: 't', J: 's' };
const REPEAT_COUNTS = [1, 2, 3];
const ACTION_COUNTS = [2, 3];
const MAX_NEGATIONS = { 2: 1, 3: 2 };
const TOKEN = /^(~?)([FJ])([1-9])$/;
export const DEFAULT_PRACTICE_DSLS = ['F1,J2', '~F1,J2'];

export function parseDsl(dsl) {
  const instructions = dsl.split(',').map((raw) => {
    const m = TOKEN.exec(raw.trim());
    if (!m) throw new RangeError(`invalid instruction "${raw}" in "${dsl}"`);
    const count = Number(m[3]);
    if (!REPEAT_COUNTS.includes(count)) throw new RangeError(`instruction "${raw}" uses a count outside 1-3`);
    return { neg: m[1] === '~', key: m[2], count };
  });
  const canonical = instructions.map((i) => `${i.neg ? '~' : ''}${i.key}${i.count}`).join(',');
  const negations = instructions.filter((i) => i.neg).length;
  return {
    dsl: canonical, instructions, negations, positives: instructions.length - negations,
    structure: instructions.map((i) => (i.neg ? 'N' : 'P')).join('-'),
    /** presses needed per instruction (0 for a negated one) */
    required: instructions.map((i) => (i.neg ? 0 : i.count)),
  };
}

export function isValidItem(item) {
  const n = item.instructions.length;
  if (!ACTION_COUNTS.includes(n)) return false;
  if (item.positives < 1) return false;
  return item.negations <= MAX_NEGATIONS[n];
}

/** Items per block -> [condition, actions, negations, count] rows (positive / negation halves; legacy block_composition). */
export function blockComposition(itemsPerBlock) {
  if (!Number.isInteger(itemsPerBlock) || itemsPerBlock < 1) throw new RangeError('itemsPerBlock must be a positive integer');
  const positives = Math.floor(itemsPerBlock / 2);
  const negations = itemsPerBlock - positives;
  const base = Math.floor(negations / 3);
  const remainder = negations % 3;
  const neg = [0, 1, 2].map((i) => base + (i < remainder ? 1 : 0));
  return [
    ['positive', 2, 0, Math.floor((positives + 1) / 2)],
    ['positive', 3, 0, Math.floor(positives / 2)],
    ['negation', 2, 1, neg[0]],
    ['negation', 3, 1, neg[1]],
    ['negation', 3, 2, neg[2]],
  ].filter((row) => row[3] > 0);
}

function* combinations(n, k, start = 0, acc = []) {
  if (acc.length === k) { yield [...acc]; return; }
  for (let i = start; i < n; i += 1) yield* combinations(n, k, i + 1, [...acc, i]);
}
const structurePatterns = (actions, negs) => [...combinations(actions, negs)].map((pos) => Array.from({ length: actions }, (_, i) => (pos.includes(i) ? 'N' : 'P')).join('-'));

/**
 * Practice items first (kept out of the main pool), then `blocks` x `itemsPerBlock` items drawn from `pool` (items that have audio).
 * [ASSUMPTION] SIMPLER than the legacy assemble_session: the block composition is the same, but the legacy balancing retries
 * (negation position, F/J and count balance across blocks, no same structure twice in a row) are not ported.
 * Within a session an item is used once. Returns { practice: [item...], blocks: [[item...]] }.
 */
export function assembleSession(seed, poolDsls, itemsPerBlock, blocks, practiceDsls = DEFAULT_PRACTICE_DSLS) {
  const practice = practiceDsls.map(parseDsl);
  const skip = new Set(practice.map((p) => p.dsl));
  const byStructure = new Map();
  for (const dsl of poolDsls) {
    const item = parseDsl(dsl);
    if (skip.has(item.dsl) || !isValidItem(item)) continue;
    if (!byStructure.has(item.structure)) byStructure.set(item.structure, []);
    byStructure.get(item.structure).push(item);
  }
  const rng = new PyRandom(seed);
  const composition = blockComposition(itemsPerBlock);
  const used = new Set();
  const out = [];
  for (let b = 0; b < blocks; b += 1) {
    const structures = [];
    for (const [, actions, negs, count] of composition) {
      const patterns = structurePatterns(actions, negs);
      for (let i = 0; i < count; i += 1) structures.push(rng.choice(patterns));
    }
    rng.shuffle(structures);
    out.push(structures.map((s) => {
      const candidates = (byStructure.get(s) ?? []).filter((it) => !used.has(it.dsl));
      if (candidates.length === 0) throw new RangeError(`the pool has no more items of structure ${s}`);
      const item = rng.choice(candidates);
      used.add(item.dsl);
      return item;
    }));
  }
  return { practice, blocks: out };
}
