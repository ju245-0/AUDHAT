// Personalization interface. The real system (what to do today, per participant) comes later; this is the seam.
//
//   getTodaysActivities(userId) -> Promise<string[]>     activity ids to show on the "오늘의 활동" screen
//   onPreferenceSelected(userId, activityId) -> Promise  the participant chose the activity they liked most today
//
// The stub returns a configurable list and remembers nothing.
import { dailyActivityCount, extraTrialsOnPreference, personalizationStubActivities } from './modes.js';

export function createPersonalizationStub({ todaysActivities = personalizationStubActivities(), count = dailyActivityCount(), onSelected } = {}) {
  todaysActivities = todaysActivities.slice(0, count); // ASSUMPTION: the first N of the configured list, in that order (src/config/dailyActivities.json)
  const chosen = [];
  return {
    async getTodaysActivities() { return [...todaysActivities]; },
    async onPreferenceSelected(userId, activityId) {
      if (!todaysActivities.includes(activityId)) throw new RangeError(`"${activityId}" is not one of today's activities`);
      chosen.push({ userId, activityId });
      await onSelected?.(userId, activityId);
    },
    chosen, // for tests
  };
}

/**
 * Number of items an activity gets, with the (config) extra for the preferred activity. extraTrialsOnPreference is 0 by default,
 * so nothing changes today. No other logic is attached.
 */
export function itemsForActivity(baseItems, activityId, preferredActivityId, extra = extraTrialsOnPreference()) {
  return activityId === preferredActivityId ? baseItems + extra : baseItems;
}
