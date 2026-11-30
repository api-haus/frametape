import {iconButton} from './review-icons.js';
import {preventPageZoom} from './page-zoom.js';

preventPageZoom(document);
const form = document.getElementById('signin');
const password = document.getElementById('password');
const button = document.getElementById('submit');
const status = document.getElementById('status');
const enrolling = form.dataset.mode === 'enroll';
iconButton(button, 'key', enrolling ? 'Create passkey' : button.textContent);

if (enrolling) {
    document.getElementById('instructions').textContent = 'Enter your existing portal password once, then choose 1Password when asked where to save the passkey.';
    password.required = true;
}
if (form.dataset.mode === 'unavailable') {
    status.textContent = 'Passkey setup is unavailable. Contact the portal owner.';
} else if (!window.PublicKeyCredential || !navigator.credentials) {
    status.textContent = 'Open this page in a browser that supports passkeys.';
} else {
    button.disabled = false;
}

function decode(value) {
    return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
}

function encode(buffer) {
    let value = '';
    for (const byte of new Uint8Array(buffer)) value += String.fromCharCode(byte);
    return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function credentialOptions(enroll, options) {
    const parse = enroll ? PublicKeyCredential.parseCreationOptionsFromJSON : PublicKeyCredential.parseRequestOptionsFromJSON;
    if (parse) return parse.call(PublicKeyCredential, options);
    options.challenge = decode(options.challenge);
    if (enroll) options.user.id = decode(options.user.id);
    for (const credential of options.allowCredentials || options.excludeCredentials || []) {
        credential.id = decode(credential.id);
    }
    return options;
}

function credentialJSON(credential, enroll) {
    if (credential.toJSON) return credential.toJSON();
    const response = credential.response;
    const fields = { clientDataJSON: encode(response.clientDataJSON) };
    if (enroll) {
        fields.attestationObject = encode(response.attestationObject);
        fields.transports = response.getTransports?.();
    } else {
        fields.authenticatorData = encode(response.authenticatorData);
        fields.signature = encode(response.signature);
        fields.userHandle = response.userHandle ? encode(response.userHandle) : null;
    }
    return { id: credential.id, rawId: encode(credential.rawId), type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment, response: fields,
        clientExtensionResults: credential.getClientExtensionResults() };
}

async function request(path, data) {
    const response = await fetch('/auth/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    if (!response.ok) throw Error(await response.text());
    return response;
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = 'Waiting for your passkey…';
    try {
        const start = await (await request('start', enrolling ? { password: password.value } : {})).json();
        password.value = '';
        const publicKey = credentialOptions(start.enroll, start.options);
        const credential = await (start.enroll
            ? navigator.credentials.create({ publicKey })
            : navigator.credentials.get({ publicKey }));
        if (!credential) throw Error('Choose a passkey to continue.');
        await request('finish', credentialJSON(credential, start.enroll));
        location.reload();
    } catch (error) {
        status.textContent = error.name === 'NotAllowedError'
            ? 'Passkey confirmation was canceled or timed out. Try again.'
            : error.message;
        button.disabled = false;
    }
});
