// Capacitor Native Bridge (Android APK Wrapper — Native Barcode Scanner & Native FCM Push)
// Gracefully no-ops in standard web browsers.

(function () {
  function isNative() {
    return Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
  }

  async function scanQrWithNativeBarcode() {
    if (!isNative()) {
      throw new Error('Native barcode scanner requires the Android Capacitor APK.');
    }
    const scanner = window.Capacitor?.Plugins?.BarcodeScanner;
    if (!scanner || typeof scanner.scan !== 'function') {
      throw new Error('Capacitor MLKit BarcodeScanner plugin is not installed.');
    }
    const perm = await scanner.requestPermissions();
    if (perm?.camera !== 'granted') {
      throw new Error('Camera permission denied on Android device.');
    }
    const result = await scanner.scan();
    const first = result?.barcodes?.[0];
    return first ? first.rawValue || first.displayValue || '' : '';
  }

  async function registerNativePush() {
    if (!isNative()) return { native: false };
    const push = window.Capacitor?.Plugins?.PushNotifications;
    if (!push) return { native: false };

    const perm = await push.requestPermissions();
    if (perm?.receive !== 'granted') return { native: true, granted: false };
    await push.register();
    return { native: true, granted: true };
  }

  window.CapacitorBridge = {
    isNative,
    scanQrWithNativeBarcode,
    registerNativePush
  };
})();
