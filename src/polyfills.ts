import { Buffer } from 'buffer';
import processModule from 'process';

const g = globalThis as Record<string, unknown>;

if (typeof g.global !== 'object' || g.global === null) {
  g.global = globalThis;
}

if (typeof g.Buffer !== 'function') {
  g.Buffer = Buffer;
}

const rawMod = processModule as unknown as Record<string, unknown> | undefined;
const baseProc =
  rawMod && typeof rawMod.default === 'object' && rawMod.default !== null
    ? (rawMod.default as Record<string, unknown>)
    : rawMod || {};

const existingProc =
  typeof g.process === 'object' && g.process !== null
    ? (g.process as Record<string, unknown>)
    : {};

const mergedProc: Record<string, unknown> = existingProc;

for (const [key, value] of Object.entries(baseProc)) {
  if (typeof mergedProc[key] === 'undefined') {
    mergedProc[key] = value;
  }
}

mergedProc.browser = true;
if (typeof mergedProc.title !== 'string') mergedProc.title = 'browser';
if (typeof mergedProc.version !== 'string') mergedProc.version = '';
if (typeof mergedProc.versions !== 'object' || mergedProc.versions === null) mergedProc.versions = {};
if (typeof mergedProc.env !== 'object' || mergedProc.env === null) mergedProc.env = {};
if (!Array.isArray(mergedProc.argv)) mergedProc.argv = [];
if (typeof mergedProc.cwd !== 'function') mergedProc.cwd = () => '/';
if (typeof mergedProc.umask !== 'function') mergedProc.umask = () => 0;
if (typeof mergedProc.nextTick !== 'function') {
  mergedProc.nextTick = (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    Promise.resolve().then(() => fn(...args));
  };
}

const noop = () => {};
for (const method of ['on', 'addListener', 'once', 'off', 'removeListener', 'removeAllListeners', 'emit']) {
  if (typeof mergedProc[method] !== 'function') {
    mergedProc[method] = noop;
  }
}
if (typeof mergedProc.listeners !== 'function') {
  mergedProc.listeners = () => [];
}

g.process = mergedProc;
