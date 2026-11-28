// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
//
// capsule-web · cooperative yielding. Long synchronous work (pure-JS scrypt, scanning big files) hands the thread
// back to the event loop every few milliseconds so a page stays responsive. A MACROTASK is used (not a microtask):
// input, rendering and timers get their turn. Preference order: scheduler.yield() (Chromium: no timer clamping) →
// setImmediate (non-browser hosts) → a one-shot MessageChannel (no 4 ms clamp, not throttled like timers in
// background tabs) → setTimeout(0).

export function yieldToEventLoop() {
  const sched = globalThis.scheduler;
  if (sched && typeof sched.yield === 'function') return Promise.resolve(sched.yield());
  if (typeof globalThis.setImmediate === 'function') return new Promise((resolve) => globalThis.setImmediate(resolve));
  if (typeof MessageChannel === 'function') {
    return new Promise((resolve) => {
      const mc = new MessageChannel();
      mc.port1.onmessage = () => { mc.port1.close(); resolve(); };
      mc.port2.postMessage(0);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : 0);

/**
 * A yielder: `await y.maybe()` returns immediately unless `everyMs` of work have passed since the last yield (the
 * clock only decides WHEN to yield, never any output). `await y.now()` always yields. `yields` counts the yields.
 */
export function createYielder(everyMs = 8, yieldFn = yieldToEventLoop) {
  let last = now();
  const y = {
    yields: 0,
    async maybe() {
      if (now() - last < everyMs) return false;
      y.yields++;
      await yieldFn();
      last = now();
      return true;
    },
    async now() {
      y.yields++;
      await yieldFn();
      last = now();
    },
  };
  return y;
}
