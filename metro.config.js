const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('glb', 'gltf', 'bin');
// The game has its own build/runtime; backend data and dependencies never belong to Metro.
config.resolver.blockList = ['game', 'backend', '.local-data'].map(folder => {
  const absolute = path.resolve(__dirname, folder).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${absolute}[\\\\/].*`);
});
module.exports = config;
