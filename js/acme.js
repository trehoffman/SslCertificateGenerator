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
    // null payload = POST-as-GET (RFC 8555 §6.3): JWS payload must be empty string ""
    const encodedPayload = payload === null ? '' : encodeJson(payload);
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

// Fetch an authorization object via POST-as-GET (RFC 8555 §7.5)
async function requestAuthorization(authUrl, keyPair, kid) {
    const directory = await getDirectory();
    const nonceUrl = directory[ACTIONS.newNonce];
    const nonce = await getNonce(nonceUrl);
    return await signedRequest(authUrl, null, nonce, keyPair, kid);
}

// RFC 7638 JWK Thumbprint: SHA-256 of the canonical required-members-only JWK, base64url encoded.
// For RSA keys the required members are e, kty, n (alphabetical order).
async function getJwkThumbprint(publicKey) {
    const jwk = await window.crypto.subtle.exportKey('jwk', publicKey);
    const canonical = JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n });
    const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
    return makeUrlSafe(btoa(String.fromCharCode(...new Uint8Array(hash))));
}

// HTTP-01 key authorization: token + "." + JWK_Thumbprint  (NOT hashed)
// Serve this string as a plain-text file at http://<domain>/.well-known/acme-challenge/<token>
async function getHttpChallengeValue(token, publicKey) {
    const thumbprint = await getJwkThumbprint(publicKey);
    return token + '.' + thumbprint;
}

// DNS-01 challenge value: base64url( SHA-256( token + "." + JWK_Thumbprint ) )
async function getDnsChallengeValue(token, publicKey) {
    const thumbprint = await getJwkThumbprint(publicKey);
    const keyAuthorization = token + '.' + thumbprint;
    console.log('keyAuthorization', keyAuthorization);
    const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(keyAuthorization));
    return makeUrlSafe(btoa(String.fromCharCode(...new Uint8Array(hash))));
}

// Notify the ACME server that the challenge is ready to be verified (RFC 8555 §7.5.1).
// Payload must be {} (empty object) — not null (which would be POST-as-GET).
async function respondToChallenge(challengeUrl, keyPair, kid) {
    const directory = await getDirectory();
    const nonce = await getNonce(directory[ACTIONS.newNonce]);
    return await signedRequest(challengeUrl, {}, nonce, keyPair, kid);
}

// Poll an authorization URL (POST-as-GET) and return the current authorization object.
async function pollAuthorization(authUrl, keyPair, kid) {
    const directory = await getDirectory();
    const nonce = await getNonce(directory[ACTIONS.newNonce]);
    return await signedRequest(authUrl, null, nonce, keyPair, kid);
}

// --- Certificate finalization ---

// Minimal DER encoding helpers for building a PKCS#10 CSR
function _derLen(len) {
    if (len < 128) return new Uint8Array([len]);
    const b = [];
    let l = len;
    while (l > 0) { b.unshift(l & 0xff); l >>= 8; }
    return new Uint8Array([0x80 | b.length, ...b]);
}
function _derTlv(tag, value) {
    const lb = _derLen(value.length);
    const out = new Uint8Array(1 + lb.length + value.length);
    out[0] = tag; out.set(lb, 1); out.set(value, 1 + lb.length);
    return out;
}
function _concat(...arrays) {
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) { out.set(a, off); off += a.length; }
    return out;
}
const _seq  = v => _derTlv(0x30, v);
const _set  = v => _derTlv(0x31, v);
const _oid  = b => _derTlv(0x06, new Uint8Array(b));
const _int  = b => _derTlv(0x02, new Uint8Array(b));
const _utf8 = s => _derTlv(0x0c, new TextEncoder().encode(s));
const _null = () => new Uint8Array([0x05, 0x00]);
const _bit  = v => { const b = new Uint8Array(v.length + 1); b[0] = 0; b.set(v, 1); return _derTlv(0x03, b); };
const _ctx0 = v => _derTlv(0xa0, v);  // [0] IMPLICIT — CSR attributes

// OID: sha256WithRSAEncryption (1.2.840.113549.1.1.11)
const _OID_SHA256_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b];
// OID: commonName (2.5.4.3)
const _OID_CN = [0x55, 0x04, 0x03];
// OID: subjectAltName (2.5.29.17)
const _OID_SAN = [0x55, 0x1d, 0x11];
// OID: extensionRequest (1.2.840.113549.1.9.14)
const _OID_EXT_REQ = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x0e];

async function generateCertKeyPair() {
    return await window.crypto.subtle.generateKey(
        { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
        true,
        ['sign', 'verify']
    );
}

// Build a PKCS#10 CSR (DER bytes) for one or more domains, signed with certKeyPair.
// CN is set to the first domain; all domains are included as Subject Alternative Names.
async function generateCsr(domains, certKeyPair) {
    if (typeof domains === 'string') domains = [domains];
    const spki    = new Uint8Array(await window.crypto.subtle.exportKey('spki', certKeyPair.publicKey));
    const subject = _seq(_set(_seq(_concat(_oid(_OID_CN), _utf8(domains[0])))));

    // SAN extension: each domain as dNSName [2] (tag 0x82, context-specific primitive)
    const generalNames  = _seq(_concat(...domains.map(d => _derTlv(0x82, new TextEncoder().encode(d)))));
    const sanExt        = _seq(_concat(_oid(_OID_SAN), _derTlv(0x04, generalNames)));
    const extReqAttr    = _seq(_concat(_oid(_OID_EXT_REQ), _set(_seq(sanExt))));

    const cri     = _seq(_concat(
        _int([0x00]),        // version v1(0)
        subject,
        spki,
        _ctx0(extReqAttr)   // [0] attributes: extensionRequest with SANs
    ));
    const rawSig = new Uint8Array(await window.crypto.subtle.sign('RSASSA-PKCS1-v1_5', certKeyPair.privateKey, cri));
    const sigAlg = _seq(_concat(_oid(_OID_SHA256_RSA), _null()));
    return _seq(_concat(cri, sigAlg, _bit(rawSig)));
}

// POST the CSR (DER, base64url-encoded) to the order's finalize URL
async function requestFinalize(finalizeUrl, csrBytes, keyPair, kid) {
    const csr = makeUrlSafe(btoa(String.fromCharCode(...csrBytes)));
    const directory = await getDirectory();
    const nonce = await getNonce(directory[ACTIONS.newNonce]);
    return await signedRequest(finalizeUrl, { csr }, nonce, keyPair, kid);
}

// POST-as-GET the order URL to fetch its current status
async function pollOrder(orderUrl, keyPair, kid) {
    const directory = await getDirectory();
    const nonce = await getNonce(directory[ACTIONS.newNonce]);
    return await signedRequest(orderUrl, null, nonce, keyPair, kid);
}

// Download the issued certificate chain (PEM text) via POST-as-GET
async function downloadCertificate(certUrl, keyPair, kid) {
    const directory = await getDirectory();
    const nonce = await getNonce(directory[ACTIONS.newNonce]);
    const publicJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const prot = getProtectedHeader(certUrl, nonce, publicJwk, kid);
    const sig  = await getSignature(keyPair, prot, '');   // empty payload for POST-as-GET
    const response = await fetch(certUrl, {
        method: 'post',
        headers: { 'Content-Type': 'application/jose+json' },
        body: JSON.stringify({ protected: prot, payload: '', signature: sig })
    });
    return await response.text();
}

// Export a CryptoKey private key as a PKCS#8 PEM string
async function exportPrivateKeyPem(privateKey) {
    const pkcs8 = new Uint8Array(await window.crypto.subtle.exportKey('pkcs8', privateKey));
    const b64   = btoa(String.fromCharCode(...pkcs8));
    return '-----BEGIN PRIVATE KEY-----\n' + b64.match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----';
}

// Convert raw CSR DER bytes to a PEM string
function exportCsrPem(csrBytes) {
    const b64 = btoa(String.fromCharCode(...csrBytes));
    return '-----BEGIN CERTIFICATE REQUEST-----\n' + b64.match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE REQUEST-----';
}