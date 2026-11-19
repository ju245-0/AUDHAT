// Tag thresholds (judgment windows and filters) that the designer may override. EVERY threshold currently in the app is listed with its current default;
// a blank (null) override means "use the default". Overrides are laid over the settings object an activity runs with (registry.js calls applyThresholds),
// so they affect sessions that are started afterwards. A saved record keeps the settings it ran with (data.settings).
// NOT listed (they are constants inside code, not settings): the dictation phonetic-similarity ratio 0.4, the recall-answer spelling distances.
import instructionSettings from '../stimuli/legacy/instruction_key.settings.json';
import cheongbaekSettings from '../stimuli/legacy/cheongbaek_flags.settings.json';
import shapeSettings from '../stimuli/legacy/shape_direction_switch.settings.json';
import voiceSettings from '../stimuli/legacy/voice_reaction.settings.json';
import songSettings from '../stimuli/legacy/song_word.settings.json';
import recallSettings from '../stimuli/legacy/recall_answer.settings.json';
import linSettings from '../stimuli/legacy/listening_in_noise.settings.json';
import judgementConfig from '../config/instructionKeyJudgement.json';
import { withSongWindows } from '../activities/overrides.js';

const song = withSongWindows(songSettings);

/** { activityId, path, label, unit, default } - default null = "not set" in the app today. */
export const THRESHOLD_CATALOG = Object.freeze([
  { activityId: 'instruction_key', path: 'judgementWindows.cor.startMs', label: 'COR 창 시작', unit: 'ms', default: judgementConfig.cor.windowStartMs },
  { activityId: 'instruction_key', path: 'judgementWindows.cor.endMs', label: 'COR 창 끝', unit: 'ms', default: judgementConfig.cor.windowEndMs },
  { activityId: 'instruction_key', path: 'judgementWindows.lat.startMs', label: 'LAT 창 시작', unit: 'ms', default: judgementConfig.lat.windowStartMs },
  { activityId: 'instruction_key', path: 'judgementWindows.lat.endMs', label: 'LAT 창 끝', unit: 'ms', default: judgementConfig.lat.windowEndMs },
  { activityId: 'instruction_key', path: 'chatterMs', label: '같은 키 중복 입력 무시 시간', unit: 'ms', default: instructionSettings.chatterMs },
  { activityId: 'cheongbaek_flags', path: 'chatterMs', label: '같은 키 중복 입력 무시 시간', unit: 'ms', default: cheongbaekSettings.chatterMs },
  { activityId: 'shape_direction_switch', path: 'responseWindowMs.0', label: '반응 창 시작(이보다 빠르면 예기)', unit: 'ms', default: shapeSettings.responseWindowMs[0] },
  { activityId: 'shape_direction_switch', path: 'responseWindowMs.1', label: '반응 창 끝', unit: 'ms', default: shapeSettings.responseWindowMs[1] },
  { activityId: 'voice_reaction', path: 'windows.hitEndMs', label: 'HIT 창 끝', unit: 'ms', default: voiceSettings.windows.hitEndMs },
  { activityId: 'voice_reaction', path: 'windows.lateEndMs', label: 'LAT 창 끝', unit: 'ms', default: voiceSettings.windows.lateEndMs },
  { activityId: 'voice_reaction', path: 'windows.nextUtteranceMarginMs', label: '다음 발화 앞 여유', unit: 'ms', default: voiceSettings.windows.nextUtteranceMarginMs },
  { activityId: 'voice_reaction', path: 'windows.earlySuspectMs', label: '예기 의심 시간', unit: 'ms', default: voiceSettings.windows.earlySuspectMs },
  { activityId: 'voice_reaction', path: 'windows.duplicatePressMs', label: '중복 입력 간격', unit: 'ms', default: voiceSettings.windows.duplicatePressMs },
  { activityId: 'song_word', path: 'windows.hitEndMs', label: 'HIT 창 끝', unit: 'ms', default: song.windows.hitEndMs },
  { activityId: 'song_word', path: 'windows.lateToleranceMs', label: 'LAT 허용(HIT 뒤 추가)', unit: 'ms', default: song.windows.lateToleranceMs },
  { activityId: 'song_word', path: 'windows.nextTargetMarginMs', label: '다음 목표 앞 여유', unit: 'ms', default: song.windows.nextTargetMarginMs },
  { activityId: 'recall_answer', path: 'answerWindowS', label: '답변 제한 시간', unit: 's', default: recallSettings.answerWindowS },
  { activityId: 'listening_in_noise', path: 'answerWindowS', label: '답변 제한 시간', unit: 's', default: linSettings.answerWindowS },
]);

export const thresholdKey = (t) => `${t.activityId}/${t.path}`;

/** Overrides of one activity as { path: number } (null / missing = default). */
export const overridesOf = (settings, activityId) => settings?.tagThresholds?.[activityId] ?? {};

function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) { cur[parts[i]] = Array.isArray(cur[parts[i]]) ? [...cur[parts[i]]] : { ...(cur[parts[i]] ?? {}) }; cur = cur[parts[i]]; }
  cur[parts[parts.length - 1]] = value;
}

/** A copy of an activity's settings with the designer's numeric overrides laid over it (blank = default). */
export function applyThresholds(activityId, settings, designer) {
  const over = overridesOf(designer, activityId);
  const keys = Object.keys(over).filter((p) => typeof over[p] === 'number' && Number.isFinite(over[p]));
  if (keys.length === 0) return settings;
  const out = JSON.parse(JSON.stringify(settings));
  for (const path of keys) setPath(out, path, over[path]);
  if (out.judgementWindows) for (const w of ['cor', 'lat']) if (out.judgementWindows[w]) out.judgementWindows[w].isSet = out.judgementWindows[w].startMs !== null && out.judgementWindows[w].endMs !== null;
  return out;
}
