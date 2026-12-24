// Non-invasive device binding helper (userAgent + platform + stable client salt)
// No canvas, audio, or invasive browser tracking is performed.

(function () {
  const SALT_STORAGE_KEY = 'sa_device_salt_v1';

  function generateClientSalt() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return `salt-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }

  function getStableDeviceSalt() {
    try {
      let salt = localStorage.getItem(SALT_STORAGE_KEY);
      if (!salt) {
        salt = generateClientSalt();
        localStorage.setItem(SALT_STORAGE_KEY, salt);
      }
      return salt;
    } catch (_e) {
      return 'ephemeral-session-salt';
    }
  }

  function getDevicePlatform() {
    try {
      if (navigator.userAgentData && navigator.userAgentData.platform) {
        return String(navigator.userAgentData.platform).slice(0, 60);
      }
      return String(navigator.platform || 'web').slice(0, 60);
    } catch (_e) {
      return 'web';
    }
  }

  function getDeviceBindingPayload() {
    return {
      deviceSalt: getStableDeviceSalt(),
      devicePlatform: getDevicePlatform()
    };
  }

  window.DeviceBinding = {
    getStableDeviceSalt,
    getDevicePlatform,
    getDeviceBindingPayload
  };
})();
