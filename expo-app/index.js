// Must be imported before any GramJS / crypto usage
import 'react-native-get-random-values';
import { Buffer as FallbackBuffer } from 'buffer';
import QuickCrypto, { install } from 'react-native-quick-crypto';

if (typeof global.process === 'undefined') {
  global.process = { env: {}, version: 'v18.0.0', nextTick: (cb, ...args) => Promise.resolve().then(() => cb(...args)) };
} else if (typeof global.process.nextTick !== 'function') {
  global.process.nextTick = (cb, ...args) => Promise.resolve().then(() => cb(...args));
}

if (typeof install === 'function') {
  install();
}

// Always unify global.Buffer with QuickCrypto's Buffer (@craftzdog/react-native-buffer)
// so GramJS `instanceof Buffer` checks match QuickCrypto sha256/pbkdf2 outputs
global.Buffer = QuickCrypto.Buffer || global.Buffer || FallbackBuffer;
global.crypto = QuickCrypto;

// Polyfill window & DOM event listeners for React Native / Hermes (GramJS PromisedWebSockets offline listener)
if (typeof window === 'undefined') {
  global.window = global;
}
if (!window.location) {
  window.location = { protocol: 'https:', hostname: 'localhost', href: 'https://localhost' };
}
if (typeof window.addEventListener !== 'function') {
  window.addEventListener = () => {};
}
if (typeof window.removeEventListener !== 'function') {
  window.removeEventListener = () => {};
}
if (typeof window.dispatchEvent !== 'function') {
  window.dispatchEvent = () => true;
}

if (typeof global.addEventListener !== 'function') {
  global.addEventListener = () => {};
}
if (typeof global.removeEventListener !== 'function') {
  global.removeEventListener = () => {};
}
if (typeof self !== 'undefined') {
  if (typeof self.addEventListener !== 'function') {
    self.addEventListener = () => {};
  }
  if (typeof self.removeEventListener !== 'function') {
    self.removeEventListener = () => {};
  }
}

import 'expo-router/entry';
