const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('path');

const config = getDefaultConfig(__dirname);

const emptyShimPath = path.resolve(__dirname, 'src/services/telegram/emptyShim.js');

function resolvePackageWithFallback(pkgName, parentPkg, fallbackPath) {
  try {
    const parentDir = path.dirname(require.resolve(parentPkg));
    return require.resolve(pkgName, { paths: [__dirname, parentDir] });
  } catch {
    return fallbackPath;
  }
}

const canonicalBufferPath = resolvePackageWithFallback(
  '@craftzdog/react-native-buffer',
  'react-native-quick-crypto',
  require.resolve('buffer')
);

config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  crypto: require.resolve('react-native-quick-crypto'),
  stream: require.resolve('stream-browserify'),
  buffer: canonicalBufferPath,
  events: require.resolve('events'),
  assert: emptyShimPath,
  fs: emptyShimPath,
  net: emptyShimPath,
  tls: emptyShimPath,
  os: emptyShimPath,
  path: emptyShimPath,
  util: resolvePackageWithFallback('util', 'react-native-quick-crypto', emptyShimPath),
  url: emptyShimPath,
  zlib: emptyShimPath,
  constants: emptyShimPath,
  'node-localstorage': emptyShimPath,
  'write-file-atomic': emptyShimPath,
  'graceful-fs': emptyShimPath,
};

const finalConfig = withNativeWind(config, { input: './global.css' });
const prevResolveRequest = finalConfig.resolver.resolveRequest;

finalConfig.resolver.resolveRequest = (context, moduleName, platform) => {
  // Force ALL imports of `buffer` (even when node_modules/buffer exists) to resolve
  // to the exact same canonical Buffer implementation used by global.Buffer & QuickCrypto,
  // preventing `instanceof Buffer` mismatches in GramJS serializeBytes().
  if (
    moduleName === 'buffer' ||
    moduleName === 'buffer/' ||
    moduleName === 'node:buffer'
  ) {
    return {
      type: 'sourceFile',
      filePath: canonicalBufferPath,
    };
  }
  if (typeof prevResolveRequest === 'function') {
    return prevResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = finalConfig;
