// Config index (step 8): ONE list of every file in src/config. (No docs files are allowed, so the map lives here as data; a test keeps it complete.)
//   file         name inside src/config
//   purpose      one line
//   readBy       modules that import it (checked by the audit, not by the app)
//   overrideOf   the file this one is laid over (the earlier file is never edited; the newer file wins key by key), or null
//   provisional  true = its values are PROVISIONAL (not final, may change after the pilot / user decision)
//   assumptions  which values are ASSUMPTIONs (names or "all")
// The app does not import this file: it is documentation that can be tested.
export const CONFIG_INDEX = Object.freeze([
  { file: 'activityScoreFlags.json', purpose: 'Switch for the PROVISIONAL demo activity-score weights (useProvisionalActivityScoreWeights).', readBy: ['src/flow/resultCards.js'], overrideOf: null, provisional: true, assumptions: ['useProvisionalActivityScoreWeights'] },
  { file: 'activityScoreWeights.demo.json', purpose: 'PROVISIONAL demo tag weights used only when the flag above is on (real weights stay 0).', readBy: ['src/flow/resultCards.js'], overrideOf: null, provisional: true, assumptions: ['all'] },
  { file: 'activityTimeBudget.json', purpose: 'Time budget per activity (target about 5 minutes: intro, practice, blocks, rewards, evaluation).', readBy: ['src/activities/budgetConfig.js', 'src/activities/timeBudget.js'], overrideOf: null, provisional: true, assumptions: ['all numbers'] },
  { file: 'activityTimeBudgetOverrides.json', purpose: 'Part 2 values laid over activityTimeBudget.json, per activity.', readBy: ['src/activities/budgetConfig.js'], overrideOf: 'activityTimeBudget.json', provisional: true, assumptions: ['all numbers'] },
  { file: 'activity_indicators.json', purpose: 'Indicator list per activity (ported from the legacy Python config).', readBy: ['src/core/config.js', 'src/core/constructs/indicators.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'activity_scoring.json', purpose: 'Scoring constants per activity (copied from the legacy Python config; do not edit by hand).', readBy: ['src/core/scoring/cheongbaek.js', 'src/core/scoring/listeningInNoise.js', 'src/core/scoring/recallAnswer.js', 'src/core/scoring/shapeSwitch.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'blockEndTiming.json', purpose: 'How long the block-end message is shown before 계속하기 turns on (when there is no clip).', readBy: ['src/flow/rewards.js'], overrideOf: null, provisional: true, assumptions: ['all'] },
  { file: 'clipTimeBudget.json', purpose: 'Pads added to the real guide / reward / end clip lengths in the time estimate.', readBy: ['src/activities/timeBudget.js'], overrideOf: null, provisional: true, assumptions: ['introPadS', 'rewardPadS', 'ratingS'] },
  { file: 'configIndex.js', purpose: 'This index.', readBy: ['tests/configIndex.test.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'construct_weights.json', purpose: 'Element x indicator weight matrix of the old (Python v2) scoring; all 0 until the user decides.', readBy: ['src/core/config.js'], overrideOf: null, provisional: true, assumptions: [] },
  { file: 'constructs.json', purpose: 'Element names (MAIN 5 + 보조 요소), categories and working-memory labels (long names).', readBy: ['src/core/config.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'counselorEntry.json', purpose: 'Code that opens the counselor screens (a convenience, not security).', readBy: ['src/ui/app.js'], overrideOf: null, provisional: true, assumptions: ['code'] },
  { file: 'dailyActivities.json', purpose: 'How many activities the stub personalization returns for one day.', readBy: ['src/modes/modes.js'], overrideOf: null, provisional: true, assumptions: ['dailyActivityCount'] },
  { file: 'defaultVolumes.json', purpose: 'Default blocks x problems per block (cheongbaek, shape switch, song word).', readBy: ['src/activities/defaultVolume.js'], overrideOf: null, provisional: true, assumptions: ['all'] },
  { file: 'defaultVolumesStep7.json', purpose: 'Default volume of 받아 말하기 / 기억하고 답변하기 / 소음 속 듣기.', readBy: ['src/activities/defaultVolume.js'], overrideOf: 'defaultVolumes.json', provisional: true, assumptions: ['all'] },
  { file: 'deviceTextStep7.json', purpose: 'Input-device line of the start screen for the three text / speech activities.', readBy: ['src/ui/app.js'], overrideOf: 'flowTexts.json', provisional: false, assumptions: ['wording'] },
  { file: 'designerEntry.json', purpose: 'Code of the small 설계자 모드 button (convenience, not security; login and roles will replace it).', readBy: ['src/config/modeCodes.js'], overrideOf: null, provisional: true, assumptions: ['code'] },
  { file: 'elementNames.json', purpose: 'Mapping of the short element names (scoring_v3) to the long ones (constructs.json). NOTHING READS IT YET.', readBy: [], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'errorDisplay.json', purpose: 'Whether an activity error shows its details (test modes) or only a short message.', readBy: ['src/flow/sessionFlow.js'], overrideOf: null, provisional: false, assumptions: ['per-mode choice'] },
  { file: 'excludedStimuli.json', purpose: 'Stimuli that must never be offered (the dev rabbit song).', readBy: ['src/stimuli/provider.js', 'src/activities/songWord/activity.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'flowBehaviors.json', purpose: 'Per-mode behavior of the daily flow (rating, evaluation, results).', readBy: ['src/flow/sessionFlow.js'], overrideOf: null, provisional: false, assumptions: ['some flags'] },
  { file: 'flowBehaviorsOverrides.json', purpose: 'Changes laid over flowBehaviors.json.', readBy: ['src/flow/sessionFlow.js'], overrideOf: 'flowBehaviors.json', provisional: false, assumptions: ['some flags'] },
  { file: 'flowResultTexts.json', purpose: 'Texts of the result cards.', readBy: ['src/flow/flowScreens.js', 'src/flow/resultCards.js'], overrideOf: null, provisional: false, assumptions: ['web wording'] },
  { file: 'flowTexts.json', purpose: 'Texts of the daily flow screens (copied from the legacy app).', readBy: ['src/flow/flowScreens.js', 'src/flow/rewards.js', 'src/ui/app.js'], overrideOf: null, provisional: false, assumptions: ['keys marked web'] },
  { file: 'focusLossBehavior.json', purpose: 'What a focus loss (tab hidden / window blur) does per mode.', readBy: ['src/activities/framework/runner.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'inputDot.json', purpose: 'Gray key-press dot (size, how long it shows).', readBy: ['src/activities/framework/inputDot.js'], overrideOf: null, provisional: false, assumptions: ['all'] },
  { file: 'inputMethod.json', purpose: 'How the text / speech activities take answers (auto / speech / keyboard), language, answer time limit.', readBy: ['src/speech/index.js', 'src/activities/registry.js', 'src/ui/app.js'], overrideOf: null, provisional: true, assumptions: ['all'] },
  { file: 'instructionKeyJudgement.json', purpose: 'Windows of the instruction-key judgment (PROVISIONAL).', readBy: ['src/activities/instructionKey/judgement.js'], overrideOf: null, provisional: true, assumptions: ['all'] },
  { file: 'modeBehaviors.json', purpose: 'Controls of each mode (skip, records panel, abort, judgment panel, notes) and the extra items for the preferred activity.', readBy: ['src/modes/modes.js', 'src/modes/sessionControls.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'modeCodes.js', purpose: 'Codes that open test / demo / check mode and their fixed user ids (also re-exports the designer entry code).', readBy: ['src/modes/modes.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'normalization.json', purpose: 'Normalization of element scores (legacy Python config).', readBy: ['src/core/constructs/normalize.js', 'src/core/config.js'], overrideOf: null, provisional: true, assumptions: [] },
  { file: 'paceOverrides.json', purpose: 'About 40 % shorter pace of cheongbaek flags and shape switch.', readBy: ['src/activities/overrides.js'], overrideOf: 'stimuli/legacy/*.settings.json', provisional: true, assumptions: ['all'] },
  { file: 'scoring.json', purpose: 'Legacy scoring settings used by the old core scoring.', readBy: ['src/core/config.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'shapeBlockRules.json', purpose: 'Every shape-switch block gets at least one switch event.', readBy: ['src/activities/shapeDirectionSwitch/blockRules.js'], overrideOf: null, provisional: false, assumptions: [] },
  { file: 'songWindowOverrides.json', purpose: 'About 2x longer HIT / LAT windows of song word.', readBy: ['src/activities/overrides.js'], overrideOf: 'stimuli/legacy/song_word.settings.json', provisional: true, assumptions: ['all'] },
  { file: 'todaysActivities.json', purpose: 'Activities the stub personalization offers.', readBy: ['src/modes/modes.js'], overrideOf: null, provisional: true, assumptions: ['list'] },
  { file: 'todaysActivitiesExtra.json', purpose: 'Activities added to that list (song word).', readBy: ['src/modes/modes.js'], overrideOf: 'todaysActivities.json', provisional: true, assumptions: ['list'] },
  { file: 'todaysActivitiesStep7.json', purpose: 'Activities added to that list (the three text / speech activities).', readBy: ['src/modes/modes.js'], overrideOf: 'todaysActivities.json', provisional: true, assumptions: ['list'] },
]);
