// Everything that is still UNDECIDED, in one list. The code does not decide these: each one is a typed stub or a setting.
export const UNDECIDED_ITEMS = Object.freeze([
  { id: 'dprime', where: "value kind 'stub' (stub: 'dprime')", note: "d' definition; result status is always 'undecided'" },
  { id: 'beta', where: "value kind 'stub' (stub: 'beta')", note: 'beta definition; result status is always undecided' },
  { id: 'pcot', where: "value kind 'stub' (stub: 'pcot')", note: 'PCoT definition; result status is always undecided' },
  { id: 'switch_cost_accuracy', where: "value kind 'stub' (stub: 'switch_cost_accuracy')", note: 'switch cost (accuracy) definition; result status is always undecided' },
  { id: 'activity_element_connections', where: 'defaults.js: activities[*].elements', note: 'which values feed which element; empty by default, so every element is "unset"' },
  { id: 'rt_element', where: 'settings.rtElementId', note: 'which element receives RT-type (time_ms) values (정보처리속도 or not); null = undecided, validation only warns' },
  { id: 'time_weights', where: 'aggregateOverTime options.weightFn', note: 'activity / session weights; equal weights (1) by default' },
  { id: 'missing_days', where: 'aggregateOverTime', note: 'values that are not "ok" are left out and the rest renormalized' },
  { id: 'count_aggregation', where: 'aggregateOverTime', note: 'count values are averaged over time like every other value' },
  { id: 'missing_value_policy', where: 'settings.missingValue', note: "an item with weight > 0 but no value: 'insufficient' (default) or 'skip'" },
  { id: 'overlap_rule', where: 'settings.overlapRule', note: "[PROVISIONAL] several error tags on one unit (activity score): deductions are added ('sum', default); 'min' / 'max' / 'mean' are optional, off by default" },
  { id: 'activity_score_unit_floor', where: 'settings.activityScoreUnitFloor', note: '[PROVISIONAL] optional per-unit floor (one unit can lose at most the correct-tag weight); default OFF' },
  { id: 'correct_tag_weights', where: 'activityScore.tagWeights', note: '[ASSUMPTION] the correct tags (HIT, COR, CRJ) share one weight; non-zero entries must agree' },
  { id: 'element_names', where: 'constants.js ELEMENTS vs src/config/constructs.json and CLAUDE.md', note: 'NAMING MISMATCH: scoring_v3 uses the 2026-11-18 names (…주의, 청각 기반 억제, 청각적 작업기억); constructs.json and CLAUDE.md still have the older names (…주의력, 억제력, 작업기억력). scoring_v3 is the standard; the legacy files are left alone for now' },
  { id: 'code_definitions', where: 'constants.js CORRECT_TAGS / AUXILIARY_TAGS', note: 'CRJ, CRY, MUL, ADI: only the code names exist; the designer will supply their definitions later' },
]);
