// Client WebAuthn / Passkey Helper (Fingerprint / Face Unlock Registration & Passwordless Login)

(function () {
  function base64urlToBuffer(base64url) {
    const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
    const b64 = (base64url + pad).replace(/-/g, '+').replace(/_/g, '/');
    const binary = window.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function bufferToBase64url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function isSupported() {
    return (
      typeof window.PublicKeyCredential !== 'undefined' &&
      Boolean(navigator.credentials && navigator.credentials.create && navigator.credentials.get)
    );
  }

  async function registerPasskey(deviceName = 'My Passkey Device') {
    if (!isSupported()) {
      throw new Error('Passkeys / WebAuthn are not supported in this browser.');
    }
    const optRes = await window.apiFetch('/webauthn/register/options', {
      method: 'POST',
      body: {}
    });
    const { challengeId, options } = optRes.data;

    const publicKey = {
      ...options,
      challenge: base64urlToBuffer(options.challenge),
      user: {
        ...options.user,
        id: base64urlToBuffer(options.user.id)
      },
      excludeCredentials: (options.excludeCredentials || []).map((c) => ({
        ...c,
        id: base64urlToBuffer(c.id)
      }))
    };

    const cred = await navigator.credentials.create({ publicKey });
    if (!cred) throw new Error('Passkey creation cancelled.');

    const payload = {
      id: cred.id,
      rawId: bufferToBase64url(cred.rawId),
      type: cred.type,
      response: {
        attestationObject: bufferToBase64url(cred.response.attestationObject),
        clientDataJSON: bufferToBase64url(cred.response.clientDataJSON),
        transports:
          typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : []
      },
      clientExtensionResults:
        typeof cred.getClientExtensionResults === 'function' ? cred.getClientExtensionResults() : {}
    };

    return window.apiFetch('/webauthn/register/verify', {
      method: 'POST',
      body: { challengeId, response: payload, deviceName }
    });
  }

  async function loginWithPasskey(identifier = '') {
    if (!isSupported()) {
      throw new Error('Passkeys / WebAuthn are not supported in this browser.');
    }
    const optRes = await window.apiFetch('/webauthn/login/options', {
      method: 'POST',
      body: { identifier }
    });
    const { challengeId, options } = optRes.data;

    const publicKey = {
      ...options,
      challenge: base64urlToBuffer(options.challenge),
      allowCredentials: (options.allowCredentials || []).map((c) => ({
        ...c,
        id: base64urlToBuffer(c.id)
      }))
    };

    const assertion = await navigator.credentials.get({ publicKey });
    if (!assertion) throw new Error('Passkey sign-in cancelled.');

    const payload = {
      id: assertion.id,
      rawId: bufferToBase64url(assertion.rawId),
      type: assertion.type,
      response: {
        authenticatorData: bufferToBase64url(assertion.response.authenticatorData),
        clientDataJSON: bufferToBase64url(assertion.response.clientDataJSON),
        signature: bufferToBase64url(assertion.response.signature),
        userHandle: assertion.response.userHandle
          ? bufferToBase64url(assertion.response.userHandle)
          : null
      },
      clientExtensionResults:
        typeof assertion.getClientExtensionResults === 'function'
          ? assertion.getClientExtensionResults()
          : {}
    };

    return window.apiFetch('/webauthn/login/verify', {
      method: 'POST',
      body: { challengeId, response: payload }
    });
  }

  window.WebAuthnHelper = {
    isSupported,
    registerPasskey,
    loginWithPasskey
  };
})();
