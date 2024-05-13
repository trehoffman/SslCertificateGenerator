const baseUrl = 'https://acme-staging-v02.api.letsencrypt.org';
const ACTIONS = {
    newNonce: 'newNonce',
    newAccount: 'newAccount',
    newOrder: 'newOrder',
    newAuthz: 'newAuthz',
    revokeCert: 'revokeCert',
    keyChange: 'keyChange',
    meta: 'meta'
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
      console.log('keyPair', keyPair);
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

function getProtectedHeader(url, nonce, publicJwk, kid) {
    const headers = {
        alg: 'RS256',
        nonce,
        url
    };
    
    if (kid) headers.kid = kid;
    else if (publicJwk) headers.jwk = publicJwk;
    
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

async function signedRequest(url, payload, nonce, keyPair, kid) {
    const publicJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const protectedHeader = getProtectedHeader(url, nonce, publicJwk, kid);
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
    let location = response.headers.get('Location');
    let result = await response.json();
    if (location) result.location = location;
    return result;
}

async function request(action, payload, keyPair, kid) {
    const directory = await getDirectory();
    const actionUrl = directory[action];
    const nonceUrl = directory[ACTIONS.newNonce];
    const nonce = await getNonce(nonceUrl);
    const result = await signedRequest(actionUrl, payload, nonce, keyPair, kid);
    console.log('result', result);
    if (result.status !== 'valid' && result.status !== 'pending') throw result.detail;
    return result;
}

async function requestNewAccount(contacts, termsOfServiceAgreed, keyPair) {
    const payload = {
        contact: contacts,
        termsOfServiceAgreed: termsOfServiceAgreed
    };
    return await request('newAccount', payload, keyPair);
}

async function requestNewOrder(identifiers, keyPair, kid) {
    const payload = {
        identifiers: identifiers
    };
    return await request('newOrder', payload, keyPair, kid);
}