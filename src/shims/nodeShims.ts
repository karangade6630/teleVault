// Minimal browser shims for Node core modules referenced by GramJS when bundled by Vite
export function platform() {
  return 'browser';
}
export function release() {
  return '1.0.0';
}
export function type() {
  return 'Browser';
}
export function homedir() {
  return '/';
}
export function tmpdir() {
  return '/tmp';
}
export const EOL = '\n';

export function existsSync() {
  return false;
}
export function readFileSync() {
  throw new Error('fs.readFileSync is not supported in browser builds');
}
export function writeFileSync() {
  throw new Error('fs.writeFileSync is not supported in browser builds');
}
export function statSync() {
  throw new Error('fs.statSync is not supported in browser builds');
}
export function mkdirSync() {}
export function readdirSync() {
  return [];
}
export const promises = {
  readFile: async () => {
    throw new Error('fs.promises.readFile is not supported in browser builds');
  },
  writeFile: async () => {
    throw new Error('fs.promises.writeFile is not supported in browser builds');
  },
};

export function inspect(val: unknown) {
  return String(val);
}
export function format(...args: unknown[]) {
  return args.map(String).join(' ');
}
export function debuglog() {
  return () => {};
}
export const types = {
  isUint8Array: (v: unknown) => v instanceof Uint8Array,
  isArrayBuffer: (v: unknown) => v instanceof ArrayBuffer,
};
export function inherits(
  ctor: { prototype: object; super_?: unknown },
  superCtor: { prototype: object }
) {
  if (superCtor) {
    ctor.super_ = superCtor;
    Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
  }
}
export const promisify = <T extends (...args: never[]) => unknown>(fn: T) => fn;
export const deprecate = <T extends (...args: never[]) => unknown>(fn: T) => fn;

export class Socket {}
export function connect() {
  throw new Error('Raw TCP sockets are disabled in browser; GramJS uses useWSS: true');
}

export function ok(cond: unknown, msg?: string) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}
export const strictEqual = (a: unknown, b: unknown, msg?: string) => {
  if (a !== b) throw new Error(msg || `Expected ${String(a)} === ${String(b)}`);
};
export const constants = {
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_RDWR: 2,
};

export function runInThisContext() {
  return undefined;
}
export function runInNewContext() {
  return undefined;
}

export class LocalStorage {
  private prefix = 'tv_gramjs_ls_';
  getItem(key: string) {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(this.prefix + key) : null;
  }
  setItem(key: string, val: string) {
    if (typeof localStorage !== 'undefined') localStorage.setItem(this.prefix + key, val);
  }
  removeItem(key: string) {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(this.prefix + key);
  }
}

export default {
  platform,
  release,
  type,
  homedir,
  tmpdir,
  EOL,
  existsSync,
  readFileSync,
  writeFileSync,
  statSync,
  mkdirSync,
  readdirSync,
  promises,
  inspect,
  format,
  debuglog,
  types,
  inherits,
  promisify,
  deprecate,
  Socket,
  connect,
  ok,
  strictEqual,
  constants,
  runInThisContext,
  runInNewContext,
  LocalStorage,
};
