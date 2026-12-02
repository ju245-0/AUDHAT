# 설계자 모드 (Designer mode) — plan and what was built

## What existed before (read-only inspection)
- `src/scoring_v3/`: tags (`tags.js`, `constants.js`), the weight rules (`combine.js`: 1 connection = pass-through, no denominator = sum, denominator = ratio with both sides normalized to 1), ① tags -> ② values (`values.js`), ② -> indicators / elements (`targets.js`), the activity score in deduction form (`activityScore.js`), rule sets and re-scoring (`rules.js`). Every real weight is 0 / empty: elements and activity scores say "가중치 미설정". `src/scoring_v3/` is not changed.
- `src/config/`: `activityScoreWeights.demo.json` + `activityScoreFlags.json` (PROVISIONAL demo weights, only when the flag is on), `instructionKeyJudgement.json` (COR / LAT windows, null), `stimuli/legacy/*.settings.json` (windows, chatter, ...), `songWindowOverrides.json`, `elementNames.json` (short vs long element names).
- `src/storage/`: records only (IndexedDB database `audhat`, store `records`); derived score keys are refused.
- `src/counselor/`, `src/modes/`, `src/ui/app.js`: counselor screens (code gate, read-only), modes and the start screen.

## What is added
- `src/designer/` (pure, no DOM, no storage): `dictionary.js` (tag dictionary per activity, element list with the UI names), `model.js` (settings document, 3-state cells, tables, validation), `io.js` (JSON + CSV, diff), `thresholds.js` (every threshold with its default, override helper), `evaluate.js` (scoring with the designer settings, fallback to config), `active.js` (in-memory holder of the active version), `sample.js` (synthetic units), `screens.js` (the screens).
- `src/storage/designerStore.js`: append-only versions + active pointer, memory and IndexedDB (own database `audhat-designer`, the records database is untouched).
- Entry: `src/config/designerEntry.json` (code `8888`, a convenience, not security), button "설계자 모드" on the start screen.
- Scoring entry points (`flow/resultCards.js`, `counselor/data.js`) call `scoreActivityUnits` (designer first, then the old config path); `activities/registry.js` lays the designer's threshold overrides over each activity's settings.
- Tests: `tests/designer/*`, `tests/ui/designer.test.js`; e2e scenario `designer`.

## Not done / limits
- ②→지표 / ②→요소 values are shown only in the re-scoring preview (the participant and counselor screens still show the activity score only).
- Thresholds come in two kinds (step 11): 판정 기준 (re-applied to stored records by re-tagging from raw) and 진행 설정 (new sessions only). See `docs/retagging-plan.md`.
- No login / roles: the code gate is a convenience.

## Example values and personalization allocation (added after step 11)
- `exampleCells` (optional key of the settings document): markers for starter ("예시") values; see `src/designer/example.js`. Editing a cell removes its marker; JSON keeps `exampleCells`, CSV writes `0.5*`. Result cards, counselor lines and the preview say "예시 가중치로 계산됨" when an example value may have contributed.
- Preset: `src/config/designerPreset.json` (EMPTY today; same format as a JSON export, `allExamples: true` marks every number as an example). With no designer version yet and a non-empty preset it is seeded as version 1 (`src/designer/seed.js`); "예시값으로 되돌리기" (per table, whole document) saves a NEW version (`src/designer/preset.js`), history is never touched.
- Menu "개인화 배정" edits `personalization` (3-state cells, blank = default): rankRatios, elementsInRanking, activitiesPerDay, minutesPerActivity, startupDays, recomputePolicy, constraints, activityScoreInfluence (λ), tiebreak, daySchedule. Engine: `src/designer/allocation.js` (`allocateDay`, pure). Inputs from stored records: `src/designer/allocationInputs.js`. Hook: `createAllocatingPersonalization` in `src/modes/personalization.js`. Snapshot on the day-session record: `data.allocation`.
- 활동–요소 연결 checks: `linksReport` in `model.js` (row sum over the 5 main elements, element totals, single-activity elements, no element >= 0.4).
- Not done: personalization settings have no CSV table (JSON only); element scores for ranking use the link-weighted mean of the activities' element results (rate type only).
