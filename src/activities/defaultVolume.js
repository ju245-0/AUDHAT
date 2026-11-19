// Default blocks x items per block: the configured value (src/config/defaultVolumes.json) when there is one, otherwise the time-budget fit.
// Cut to the stimulus pool (capacity) the same way the settings screen does: a 1-item block stays, blocks are reduced first.
import volumes from '../config/defaultVolumes.json';
import { fitVolume } from './timeBudget.js';

export function defaultVolume(budget, activityId, { itemStimulusS, capacity = null, clips = null } = {}) {
  const v = volumes[activityId];
  if (!v) { const f = fitVolume(budget, activityId, { itemStimulusS, capacity, clips }); return { blocks: f.blocks, itemsPerBlock: f.itemsPerBlock }; }
  let { blocks, itemsPerBlock } = v;
  if (capacity !== null) {
    itemsPerBlock = Math.max(1, Math.min(itemsPerBlock, capacity));
    blocks = Math.max(1, Math.min(blocks, Math.floor(capacity / itemsPerBlock)));
  }
  return { blocks, itemsPerBlock };
}
