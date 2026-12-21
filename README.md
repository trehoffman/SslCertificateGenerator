# SSL Certificate Generator

Get free SSL/TLS certificates from [Let's Encrypt](https://letsencrypt.org/) right in your browser, using the ACME protocol ([RFC 8555](https://datatracker.ietf.org/doc/html/rfc8555)).

**Live site:** https://trehoffman.github.io/SslCertificateGenerator/

## How it works

Everything runs client-side. The page generates your account key, certificate key and CSR in the browser with the Web Crypto API and talks to Let's Encrypt directly. No server is involved, and your private key never leaves your machine.

1. Enter an email address (optional) and agree to the Let's Encrypt Terms of Service.
2. Add one or more domain names.
3. Pick a challenge type and prove you control each domain:
   - **HTTP**: serve the value shown as a plain-text file at `http://<domain>/.well-known/acme-challenge/<token>`.
   - **DNS**: add the value shown as a TXT record at `_acme-challenge.<domain>`.
4. Finalize the order, then download your certificate and private key.

Keep the private key somewhere safe. If you lose it, you'll need to request a new certificate.

## Running locally

There's no build step. Serve the folder with any static web server, for example:

```sh
python -m http.server 8000
```

Then open http://localhost:8000.

### Testing against staging

Let's Encrypt applies [rate limits](https://letsencrypt.org/docs/rate-limits/) to production. While you're developing, change `baseUrl` at the top of `js/acme.js` to the staging endpoint:

```js
const baseUrl = 'https://acme-staging-v02.api.letsencrypt.org';
```

Staging certificates aren't trusted by browsers. Use them for testing only.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | The page, its markup and styles |
| `js/acme.js` | ACME client: JWS signing, accounts, orders, challenges, CSR generation |
| `js/sslcertificategenerator.js` | UI logic |
| `docs/rfc8555.pdf` | Copy of the ACME specification for reference |

## License

[MIT](LICENSE)
