function newOrderPage() {
    var me = this;
    me.data = {};

    me.init = async function() {
        try {
            const directory = await getDirectory();
            me.data.directory = directory;
            me.populateTermsOfService();
            me.initDomainList();
            document.getElementById('cert-form').addEventListener('submit', function(e) {
                e.preventDefault();
                me.save();
            });
        } catch (error) {
            console.error(error);
            alert('Failed to connect to ACME server: ' + error);
        }
    };

    me.initDomainList = function() {
        me.syncRemoveButtons();

        document.getElementById('add-domain-btn').addEventListener('click', function() {
            const list = document.getElementById('domain-list');
            const row  = document.createElement('div');
            row.className = 'domain-row';
            row.innerHTML = `
                <input type="text" name="domain[]" placeholder="example.com" autocomplete="off" />
                <button type="button" class="remove-domain-btn" title="Remove domain">&#x2715;</button>`;
            row.querySelector('.remove-domain-btn').addEventListener('click', function() {
                row.remove();
                me.syncRemoveButtons();
            });
            list.appendChild(row);
            me.syncRemoveButtons();
            row.querySelector('input').focus();
        });

        // Wire remove button on the initial row
        document.querySelector('#domain-list .remove-domain-btn').addEventListener('click', function(e) {
            e.currentTarget.closest('.domain-row').remove();
            me.syncRemoveButtons();
        });
    };

    // Hide the remove button when only one domain row remains
    me.syncRemoveButtons = function() {
        const rows = document.querySelectorAll('#domain-list .domain-row');
        rows.forEach(function(row) {
            row.querySelector('.remove-domain-btn').style.display = rows.length > 1 ? 'flex' : 'none';
        });
    };

    me.populateTermsOfService = function() {
        const tos = me.data.directory?.meta?.termsOfService;
        if (tos) document.querySelector('a.termsOfService').href = tos;
    };

    // --- Order steps ---

    me.steps = [
        { id: 'account', label: 'Create Account'         },
        { id: 'order',   label: 'Submit Order'           },
        { id: 'authz',   label: 'Fetch Auth Challenges'  },
    ];

    me.renderSteps = function() {
        const container = document.getElementById('steps-container');
        container.innerHTML = me.steps.map((s, i) => `
            <div class="step" id="step-${s.id}">
                <div class="step-badge idle" data-num="${i + 1}">${i + 1}</div>
                <div class="step-info">
                    <strong>${s.label}</strong>
                    <span id="step-detail-${s.id}"></span>
                </div>
            </div>
        `).join('');
    };

    me.setStep = function(id, state, detail) {
        const badge   = document.querySelector(`#step-${id} .step-badge`);
        const detailEl = document.getElementById('step-detail-' + id);
        if (!badge) return;
        badge.className = 'step-badge ' + state;
        const num = badge.dataset.num;
        if (state === 'loading') badge.innerHTML = '<div class="spinner"></div>';
        else if (state === 'done')  badge.textContent = '✓';
        else if (state === 'error') badge.textContent = '✗';
        else badge.textContent = num;
        if (detailEl && detail !== undefined) detailEl.textContent = detail;
    };

    me.save = async function() {
        const submitBtn = document.getElementById('submit-btn');
        submitBtn.disabled = true;
        document.getElementById('status-section').style.display = 'block';
        document.getElementById('result-section').style.display = 'none';
        me.renderSteps();

        try {
            const email               = document.getElementById('email').value.trim();
            const termsOfServiceAgreed = document.getElementById('tos').checked;
            const domains             = Array.from(document.querySelectorAll('#domain-list input[name="domain[]"]'))
                                            .map(inp => inp.value.trim())
                                            .filter(v => v.length > 0);
            if (domains.length === 0) throw new Error('Please enter at least one domain name.');
            const challengeType = document.querySelector('input[name="challengeType"]:checked').value;

            // Step 1 — create account
            me.setStep('account', 'loading', 'Generating key pair and registering…');
            const keyPair = await generateKeyPair();
            const contacts = email.length > 0 ? ['mailto:' + email] : [];
            const accountResult = await requestNewAccount(contacts, termsOfServiceAgreed, keyPair);
            me.data.keyPair = keyPair;
            me.data.accountResult = accountResult;
            me.setStep('account', 'done', 'Account: ' + (accountResult.location || 'registered'));

            // Step 2 — submit order (identifier type is always 'dns' for domain names)
            me.setStep('order', 'loading', `Submitting order for ${domains.length} domain(s)…`);
            const identifiers = domains.map(d => ({ type: 'dns', value: d }));
            const orderResult = await requestNewOrder(identifiers, keyPair, accountResult.location);
            me.data.domains = domains;
            me.data.orderResult = orderResult;
            me.setStep('order', 'done', 'Order status: ' + orderResult.status);

            // Step 3 — fetch authorizations and compute challenge values for the selected type
            me.setStep('authz', 'loading', `Fetching ${challengeType} challenges…`);
            const challenges = [];
            for (const authUrl of orderResult.authorizations) {
                const authz     = await requestAuthorization(authUrl, keyPair, accountResult.location);
                const challenge = authz.challenges.find(c => c.type === challengeType);
                if (!challenge) throw new Error(
                    `No ${challengeType} challenge found for ${authz.identifier.value}. ` +
                    `Available: ${authz.challenges.map(c => c.type).join(', ')}`
                );
                const domain = authz.identifier.value;
                if (challengeType === 'dns-01') {
                    const recordValue = await getDnsChallengeValue(challenge.token, keyPair.publicKey);
                    challenges.push({
                        type:         'dns-01',
                        domain,
                        recordName:   '_acme-challenge.' + domain,
                        recordValue,
                        challengeUrl: challenge.url,
                        authUrl,
                    });
                } else if (challengeType === 'http-01') {
                    const fileContent = await getHttpChallengeValue(challenge.token, keyPair.publicKey);
                    challenges.push({
                        type:         'http-01',
                        domain,
                        filePath:     '/.well-known/acme-challenge/' + challenge.token,
                        fileUrl:      'http://' + domain + '/.well-known/acme-challenge/' + challenge.token,
                        fileContent,
                        challengeUrl: challenge.url,
                        authUrl,
                    });
                }
            }
            me.data.challenges = challenges;
            me.setStep('authz', 'done', `Computed ${challenges.length} ${challengeType} challenge(s)`);

            me.showResult(orderResult, challenges);
        } catch (error) {
            console.error(error);
            me.steps.forEach(function(s) {
                const badge = document.querySelector('#step-' + s.id + ' .step-badge');
                if (badge && badge.classList.contains('loading')) me.setStep(s.id, 'error');
            });
            me.showError(error);
        } finally {
            submitBtn.disabled = false;
        }
    };

    // --- Result display ---

    me.showResult = function(order, challenges) {
        const section = document.getElementById('result-section');
        const content = document.getElementById('result-content');
        // Reset finalize area in case of re-runs
        document.getElementById('finalize-steps').style.display = 'none';
        document.getElementById('cert-output').innerHTML = '';
        section.style.display = 'block';

        const statusClass = order.status === 'valid'   ? 'valid'
                          : order.status === 'invalid' ? 'invalid'
                          : 'pending';

        let html = `<div class="status-badge ${statusClass}">Order status: ${order.status}</div>`;

        if (challenges.length > 0) {
            const type = challenges[0].type;

            if (type === 'dns-01') {
                html += `<p class="result-label">DNS TXT Records to Add</p>`;
                challenges.forEach(function(ch, i) {
                    html += `
                        <div class="dns-record">
                            <div class="dns-record-header">
                                <span class="dns-tag">TXT</span>
                                <span class="dns-record-name">${ch.recordName}</span>
                            </div>
                            <div class="dns-value-row">
                                <code class="dns-value" id="dns-val-${i}">${ch.recordValue}</code>
                                <button class="copy-btn" id="copy-btn-${i}" onclick="
                                    navigator.clipboard.writeText(document.getElementById('dns-val-${i}').textContent).then(function() {
                                        var btn = document.getElementById('copy-btn-${i}');
                                        btn.textContent = 'Copied!';
                                        btn.classList.add('copied');
                                        setTimeout(function() { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
                                    });
                                ">Copy</button>
                            </div>
                        </div>`;
                });
                html += `
                    <div class="info-box">
                        <strong>Before Finalizing</strong>
                        Add the TXT record(s) above to your DNS provider and wait for propagation,
                        then click <em>Finalize Order</em>.
                    </div>`;

            } else if (type === 'http-01') {
                html += `<p class="result-label">HTTP Challenge Files to Serve</p>`;
                challenges.forEach(function(ch, i) {
                    html += `
                        <div class="dns-record">
                            <div class="dns-record-header">
                                <span class="dns-tag">GET</span>
                                <span class="dns-record-name">${ch.fileUrl}</span>
                            </div>
                            <div class="dns-value-row">
                                <code class="dns-value" id="dns-val-${i}">${ch.fileContent}</code>
                                <button class="copy-btn" id="copy-btn-${i}" onclick="
                                    navigator.clipboard.writeText(document.getElementById('dns-val-${i}').textContent).then(function() {
                                        var btn = document.getElementById('copy-btn-${i}');
                                        btn.textContent = 'Copied!';
                                        btn.classList.add('copied');
                                        setTimeout(function() { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
                                    });
                                ">Copy</button>
                            </div>
                        </div>`;
                });
                html += `
                    <div class="info-box">
                        <strong>Before Finalizing</strong>
                        For each domain, create the file at the path shown and serve it over plain HTTP
                        with the exact content displayed (Content-Type: text/plain).
                        Then click <em>Finalize Order</em>.
                    </div>`;
            }
        }

        html += `
            <details style="margin-top:16px;">
                <summary>Full order JSON</summary>
                <pre>${JSON.stringify(order, null, 2)}</pre>
            </details>`;

        content.innerHTML = html;

        // Finalize button — separate from result-content so it persists across re-renders
        const finalizeBtn = document.getElementById('finalize-btn');
        finalizeBtn.style.display = 'block';
        finalizeBtn.disabled = false;
        finalizeBtn.onclick = me.finalize;

        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    me.showError = function(error) {
        const section = document.getElementById('result-section');
        const content = document.getElementById('result-content');
        section.style.display = 'block';
        content.innerHTML = `
            <div class="error-box">
                <strong>Error</strong>
                ${error.toString()}
            </div>`;
        document.getElementById('finalize-btn').style.display = 'none';
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // --- Finalize flow ---

    me.finalizeSteps = [
        { id: 'challenge', label: 'Respond to challenge(s)'            },
        { id: 'authz-poll',label: 'Wait for domain validation'         },
        { id: 'csr',       label: 'Generate certificate key pair & CSR'},
        { id: 'fin-req',   label: 'Submit finalize request'            },
        { id: 'polling',   label: 'Wait for certificate issuance'      },
        { id: 'dl-cert',   label: 'Download certificate'               },
    ];

    me.renderFinalizeSteps = function() {
        const container = document.getElementById('finalize-steps');
        container.innerHTML = me.finalizeSteps.map((s, i) => `
            <div class="step" id="fstep-${s.id}">
                <div class="step-badge idle" data-num="${i + 1}">${i + 1}</div>
                <div class="step-info">
                    <strong>${s.label}</strong>
                    <span id="fstep-detail-${s.id}"></span>
                </div>
            </div>
        `).join('');
    };

    me.setFinalizeStep = function(id, state, detail) {
        const badge    = document.querySelector(`#fstep-${id} .step-badge`);
        const detailEl = document.getElementById('fstep-detail-' + id);
        if (!badge) return;
        badge.className = 'step-badge ' + state;
        const num = badge.dataset.num;
        if (state === 'loading') badge.innerHTML = '<div class="spinner"></div>';
        else if (state === 'done')  badge.textContent = '✓';
        else if (state === 'error') badge.textContent = '✗';
        else badge.textContent = num;
        if (detailEl && detail !== undefined) detailEl.textContent = detail;
    };

    me.finalize = async function() {
        const { orderResult, keyPair, accountResult, domains } = me.data;
        const kid         = accountResult.location;
        const finalizeBtn = document.getElementById('finalize-btn');
        const stepsEl     = document.getElementById('finalize-steps');

        finalizeBtn.disabled = true;
        stepsEl.style.display = 'block';
        me.renderFinalizeSteps();
        document.getElementById('cert-output').innerHTML = '';

        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

        try {
            const challenges   = me.data.challenges;
            const challengeType = challenges[0]?.type ?? 'unknown';
            const verifyingMsg = challengeType === 'http-01' ? 'Waiting for HTTP verification…'
                                                             : 'Waiting for DNS verification…';

            // Step 1 — POST {} to each challenge URL to signal readiness (RFC 8555 §7.5.1)
            me.setFinalizeStep('challenge', 'loading', `Responding to ${challenges.length} ${challengeType} challenge(s)…`);
            for (const ch of challenges) {
                await respondToChallenge(ch.challengeUrl, keyPair, kid);
            }
            me.setFinalizeStep('challenge', 'done', 'Challenge response(s) sent');

            // Step 2 — poll each authorization until valid
            me.setFinalizeStep('authz-poll', 'loading', verifyingMsg);
            for (const ch of challenges) {
                let authz = await pollAuthorization(ch.authUrl, keyPair, kid);
                let attempts = 0;
                while (authz.status === 'pending' && attempts < 20) {
                    await sleep(3000);
                    authz = await pollAuthorization(ch.authUrl, keyPair, kid);
                    attempts++;
                }
                if (authz.status !== 'valid') {
                    throw new Error(`Authorization for ${ch.domain} did not become valid. Status: ${authz.status}`);
                }
            }
            me.setFinalizeStep('authz-poll', 'done', 'All domains validated');

            // Step 3 — generate a new key pair for the certificate (separate from the account key)
            me.setFinalizeStep('csr', 'loading', 'Generating 2048-bit RSA key pair…');
            const certKeyPair = await generateCertKeyPair();
            const csr         = await generateCsr(domains, certKeyPair);
            const csrPem      = exportCsrPem(csr);
            me.data.certKeyPair = certKeyPair;
            me.setFinalizeStep('csr', 'done', 'CSR generated');

            // Step 4 — POST the CSR to the finalize URL
            me.setFinalizeStep('fin-req', 'loading', 'Posting CSR to finalize URL…');
            let order = await requestFinalize(orderResult.finalize, csr, keyPair, kid);
            me.setFinalizeStep('fin-req', 'done', 'Order status: ' + order.status);

            // Step 5 — poll until the order becomes "valid" (CA may take a moment)
            me.setFinalizeStep('polling', 'loading', 'Waiting for CA to issue certificate…');
            let attempts = 0;
            while (order.status === 'processing' && attempts < 15) {
                await sleep(2000);
                order = await pollOrder(orderResult.location, keyPair, kid);
                attempts++;
            }
            if (order.status !== 'valid') {
                throw new Error('Order did not become valid after ' + attempts + ' polls. Final status: ' + order.status);
            }
            me.setFinalizeStep('polling', 'done', 'Certificate issued');

            // Step 6 — download the certificate chain (PEM) and export private key
            me.setFinalizeStep('dl-cert', 'loading', 'Downloading certificate chain…');
            const certPem       = await downloadCertificate(order.certificate, keyPair, kid);
            const privateKeyPem = await exportPrivateKeyPem(certKeyPair.privateKey);
            me.setFinalizeStep('dl-cert', 'done', 'Done');

            me.showCertificate(certPem, privateKeyPem, csrPem);
        } catch (error) {
            console.error(error);
            me.finalizeSteps.forEach(function(s) {
                const badge = document.querySelector('#fstep-' + s.id + ' .step-badge');
                if (badge && badge.classList.contains('loading')) me.setFinalizeStep(s.id, 'error');
            });
            document.getElementById('cert-output').innerHTML = `
                <div class="error-box" style="margin-top:16px;">
                    <strong>Finalization Error</strong>
                    ${error.toString()}
                </div>`;
            finalizeBtn.disabled = false;
        }
    };

    me.showCertificate = function(certPem, privateKeyPem, csrPem) {
        const makeBlobLink = (text, filename, label) => {
            const blob = new Blob([text], { type: 'text/plain' });
            const url  = URL.createObjectURL(blob);
            return `<a class="download-link" href="${url}" download="${filename}">${label}</a>`;
        };

        document.getElementById('cert-output').innerHTML = `
            <div class="cert-section">
                <div class="cert-warning">
                    Save your private key now — it cannot be recovered later.
                </div>

                <p class="result-label" style="margin-top:16px;">Certificate Chain</p>
                <textarea class="pem-box" readonly>${certPem}</textarea>
                ${makeBlobLink(certPem, 'certificate.pem', 'Download certificate.pem')}

                <p class="result-label" style="margin-top:20px;">Private Key</p>
                <textarea class="pem-box" readonly>${privateKeyPem}</textarea>
                ${makeBlobLink(privateKeyPem, 'private-key.pem', 'Download private-key.pem')}

                <details style="margin-top:20px;">
                    <summary style="cursor:pointer; font-size:0.85rem; color:#888; padding:8px 0;">Certificate Signing Request (CSR)</summary>
                    <textarea class="pem-box" readonly style="margin-top:8px;">${csrPem}</textarea>
                    ${makeBlobLink(csrPem, 'csr.pem', 'Download csr.pem')}
                </details>
            </div>`;

        document.getElementById('cert-output').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    me.init();
}

var newOrderPage = new newOrderPage();
