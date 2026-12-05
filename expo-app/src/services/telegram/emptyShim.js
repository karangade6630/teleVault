// Universal Node core module shim for React Native Metro bundler
function noop() {}
const shim = new Proxy(noop, {
  get: (target, prop) => {
    if (prop === '__esModule') return false;
    if (prop === 'default') return shim;
    if (prop === Symbol.toPrimitive) return () => '';
    if (prop === 'valueOf') return () => 0;
    return shim;
  },
  apply: () => shim,
});

module.exports = shim;

