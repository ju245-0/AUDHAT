// Test doubles for the framework: fake clock, fake AudioContext, fake keyboard events, fake document/window.
export function fakeClock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; }, set: (ms) => { t = ms; } };
}

export function fakeAudioContext({ state = 'running', resumeTo = 'running' } = {}) {
  const started = [];
  const ctx = {
    state, currentTime: 10, sampleRate: 48000, baseLatency: 0.01, outputLatency: 0.04,
    destination: {},
    outputStamp: { contextTime: 10, performanceTime: 5000 },
    getOutputTimestamp() { return ctx.outputStamp; },
    resume: async () => { ctx.state = resumeTo; },
    createBufferSource() {
      const s = { buffer: null, connect() {}, start(when) { s.when = when; started.push(s); }, stop() { s.stopped = true; }, onended: null };
      return s;
    },
    createOscillator() {
      const o = { frequency: { value: 0 }, connect() {}, start(when) { o.when = when; started.push(o); }, stop(when) { o.stopWhen = when; } };
      return o;
    },
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    started,
  };
  return ctx;
}

export const fakeBuffer = (durationS) => ({ duration: durationS });

/** Minimal keyboard event: { code, repeat, timeStamp, preventDefault }. */
export function keyEvent(code, { repeat = false, timeStamp = 0 } = {}) {
  const e = { type: 'keydown', code, repeat, timeStamp, defaultPrevented: false };
  e.preventDefault = () => { e.defaultPrevented = true; };
  return e;
}

/** A target that records listeners and lets a test dispatch plain event objects. */
export function fakeTarget(extra = {}) {
  const listeners = {};
  return Object.assign({
    addEventListener(type, fn) { (listeners[type] ??= new Set()).add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    dispatch(event) { for (const fn of [...(listeners[event.type] ?? [])]) fn(event); },
    count(type) { return listeners[type]?.size ?? 0; },
  }, extra);
}
