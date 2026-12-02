import './style.css';
import { ACTIVITIES } from './activities.js';
import { createAudioLoader } from './audio/index.js';
import { createClock } from './activities/framework/index.js';
import { createAllocatingPersonalization } from './modes/personalization.js';
import { createStorage } from './storage/index.js';
import { createStimulusProvider } from './stimuli/provider.js';
import { createApp } from './ui/app.js';

// One AudioContext for the whole page, created on first use (inside a button click, so the browser lets it run).
let audioContext = null;
const getAudioContext = () => {
  audioContext ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)();
  return audioContext;
};

const storage = createStorage();
const app = createApp({
  root: document.querySelector('#app'),
  services: {
    storage,
    personalization: createAllocatingPersonalization({ storage }),
    getAudioContext,
    createProvider: (mode) => createStimulusProvider({ loader: createAudioLoader({ getAudioContext }), mode }),
    clock: createClock(),
    win: window,
    doc: document,
    activities: ACTIVITIES,
  },
});
app.start();
