// Listening in noise (소음 속 듣기, id listening_in_noise): the 기억하고 답변하기 flow with babble noise under the passage
// (src/activities/qa/storyActivity.js, noise mixed in memory by src/activities/qa/noiseMix.js; a new noise at every playback; the noise level,
// the seed and the noise sentences used are saved in raw).
import { createStoryActivity, rescoreStoryUnits } from '../qa/storyActivity.js';

export const ACTIVITY_ID = 'listening_in_noise';
export const GUIDE_TEXT = '웅성거리는 소리 속에서 한 사람이 말해요. 그 사람의 말을 잘 듣고, 이어지는 질문에 답하세요. 답은 단어로만 말하거나 입력하세요. 질문이 끝나면 십 초 안에 답하세요. 답을 마치면 엔터를 누르세요.';
export const GUIDE_KEYS = ['enter'];

export const createListeningInNoiseActivity = (args) => createStoryActivity({ ...args, activityId: ACTIVITY_ID, guideText: GUIDE_TEXT });
export const rescoreUnits = (record) => rescoreStoryUnits(ACTIVITY_ID, record);
