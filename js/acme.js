const baseUrl = 'https://acme-staging-v02.api.letsencrypt.org';
const ACTIONS = {
    keyChange: 'keyChange',
    newAccount: 'newAccount',
    newNonce: 'newNonce',
    newOrder: 'newOrder',
    revokeCert: 'revokeCert',
  }

async function getDirectory() {
    console.log('getDirectory');
    const url = baseUrl + '/directory';
    let response = await fetch(url);
    let result = await response.json();
    console.log('result', result);
    return result;
}

async function getNonce(url) {
    let response = await fetch(url, {
        method: 'head'
    });
    let replayNonce = response.headers.get('replay-nonce');
    return replayNonce;
}

async function generateKeyPair() {
    let keyPair = await window.crypto.subtle.generateKey(
        {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
      );
     return keyPair;
}

async function getSignature(keyPair, protectedHeader, payload) {
    const message = `${protectedHeader}.${payload}`;
    const signature = await window.crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      keyPair.privateKey,
      new TextEncoder().encode(message)
    );
    let encodedSignature = btoa(String.fromCharCode(...new Uint8Array(signature)));
    encodedSignature = makeUrlSafe(encodedSignature);
    return encodedSignature;
}

function getProtectedHeader(url, nonce, publicJwk) {
    const headers = {
        alg: 'RS256',
        nonce,
        url,
        jwk: publicJwk,
    };
    return encodeJson(headers);
}

const makeUrlSafe = encoded => {
    const urlSafe = encoded
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=/g, '');
    return urlSafe;
};
  
const encodeJson = obj => {
    if (typeof obj !== 'object') throw new Error(`Expected an object but found: ${typeof obj}`);
    const stringified = JSON.stringify(obj);
    const encoded = btoa(stringified);
    const urlSafe = makeUrlSafe(encoded)
    return urlSafe
};

async function signedRequest(url, payload, nonce, keyPair) {
    const publicJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const protectedHeader = getProtectedHeader(url, nonce, publicJwk);
    const encodedPayload = encodeJson(payload);
    const signature = await getSignature(keyPair, protectedHeader, encodedPayload);
    const jws = {
        protected: protectedHeader,
        payload: encodedPayload,
        signature,
    };
    let response = await fetch(url, {
        method: 'post',
        headers: {
            'Content-Type': 'application/jose+json'
        },
        body: JSON.stringify(jws)
    });
    return await response.json();
}

async function request(action, payload, keyPair) {
    const directory = await getDirectory();
    const actionUrl = directory[action];
    const nonceUrl = directory[ACTIONS.newNonce];
    const nonce = await getNonce(nonceUrl);
    return  await signedRequest(actionUrl, payload, nonce, keyPair);
}

async function requestNewAccount(contacts, termsOfServiceAgreed) {
    const keyPair = await generateKeyPair()
    const payload = {
        contact: contacts,
        termsOfServiceAgreed: termsOfServiceAgreed
    };
    const result = await request('newAccount', payload, keyPair);
    if (result.status !== 'valid') throw result.detail;
    return result;
}