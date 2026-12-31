#!/usr/bin/env node
/**
 * Capacitor Android APK Build Helper
 * Validates capacitor.config.json + PWA web assets in client/ and prints/runs
 * the Capacitor sync + Gradle APK build workflow.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const capConfigPath = path.join(rootDir, 'capacitor.config.json');
const clientDir = path.join(rootDir, 'client');
const manifestPath = path.join(clientDir, 'manifest.webmanifest');

function run() {
  console.log('[Capacitor Build] Verifying PWA & Capacitor configuration...');
  if (!fs.existsSync(capConfigPath)) {
    throw new Error('Missing capacitor.config.json in project root.');
  }
  const capConfig = JSON.parse(fs.readFileSync(capConfigPath, 'utf8'));
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Missing client/manifest.webmanifest.');
  }

  console.log(`  App ID  : ${capConfig.appId}`);
  console.log(`  App Name: ${capConfig.appName}`);
  console.log(`  Web Dir : ${capConfig.webDir}`);
  console.log('  Plugins : @capacitor-mlkit/barcode-scanning, @capacitor/push-notifications');

  const dryRun = process.argv.includes('--check');
  if (dryRun) {
    console.log('[Capacitor Build] Dry-run validation passed.');
    return;
  }

  const hasCapCli = fs.existsSync(path.join(rootDir, 'node_modules', '@capacitor', 'cli'));
  if (!hasCapCli) {
    console.log('\nTo package the Android APK locally, install Capacitor & native plugins first:');
    console.log('  npm install -D @capacitor/cli');
    console.log(
      '  npm install @capacitor/core @capacitor/android @capacitor/push-notifications @capacitor-mlkit/barcode-scanning'
    );
    console.log('  npx cap add android');
    console.log('  npx cap sync android');
    console.log('  cd android && ./gradlew assembleDebug');
    return;
  }

  console.log('[Capacitor Build] Syncing client/ into android/...');
  execSync('npx cap sync android', { cwd: rootDir, stdio: 'inherit' });
  console.log(
    '[Capacitor Build] Sync complete. Build APK via: cd android && ./gradlew assembleDebug'
  );
}

if (require.main === module) {
  run();
}

module.exports = { run };
