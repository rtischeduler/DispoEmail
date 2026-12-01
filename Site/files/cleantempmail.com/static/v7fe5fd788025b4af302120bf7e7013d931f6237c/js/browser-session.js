// A verified, HttpOnly browser session replaces the old Referer exemption.
// API keys and native clients keep their separate authentication contracts.
(() => {
    'use strict';
    let pending = null;
    let verifiedUntil = 0;
    let scriptPromise = null;
    let retryAt = 0;
    let sessionRevision = 0;
    const api = path => `${(window.__API_BASE_URL || '').replace(/\/$/, '')}${path}`;
    const label = (key, fallback) => window.I18N?.[key] || fallback;

    function rememberSession(state) {
        // This is only a scheduling hint. The signed HttpOnly cookie remains
        // the credential and every protected request is checked server-side.
        const seconds = Number(state.expires_in);
        const duration = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86400) : 300;
        verifiedUntil = Date.now() + Math.max(1, duration - 10) * 1000;
        retryAt = 0;
        sessionRevision++;
    }

    function responseError(response) {
        const error = new Error('Verification unavailable');
        const delay = Number(response.headers?.get('Retry-After'));
        if (Number.isFinite(delay) && delay > 0) error.retryAfter = Math.min(delay, 300) * 1000;
        return error;
    }

    function loadTurnstile() {
        if (window.turnstile) return Promise.resolve();
        if (!scriptPromise) {
            scriptPromise = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                script.async = true;
                const fail = () => { clearTimeout(timeout); script.remove(); scriptPromise = null; reject(new Error('Verification unavailable')); };
                const timeout = setTimeout(fail, 15000);
                script.onload = () => { if (!window.turnstile) { fail(); return; } clearTimeout(timeout); resolve(); };
                script.onerror = fail;
                document.head.appendChild(script);
            });
        }
        return scriptPromise;
    }

    async function verify() {
        const response = await fetch(api('/api/browser-session'), { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw responseError(response);
        const state = await response.json();
        if (!state.required || state.verified) { rememberSession(state); return; }
        if (state.challenge_required === false) {
            const issued = await fetch(api('/api/browser-session'), {
                method: 'POST', credentials: 'include', cache: 'no-store',
                headers: { 'Content-Type': 'application/json' }, body: '{}',
                signal: AbortSignal.timeout(10000)
            });
            if (!issued.ok) throw responseError(issued);
            const session = await issued.json();
            if (!session.success) throw new Error('Session unavailable');
            const check = await fetch(api('/api/browser-session'), { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000) });
            if (!check.ok) throw responseError(check);
            const confirmed = await check.json();
            if (!confirmed.verified) {
                const error = new Error('Session cookie unavailable');
                error.retryAfter = 300000;
                throw error;
            }
            rememberSession(confirmed);
            return;
        }
        if (!state.site_key) throw new Error('Verification unavailable');
        const panel = document.createElement('div');
        panel.className = 'browser-verification';
        panel.id = 'browserVerification';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', label('BrowserVerification', 'Verify your browser to open the inbox.'));
        const text = document.createElement('span');
        text.textContent = label('BrowserVerification', 'Verify your browser to open the inbox.');
        text.setAttribute('role', 'status');
        const widget = document.createElement('div');
        widget.className = 'browser-verification-widget';
        const compact = window.innerWidth < 375;
        if (compact) widget.setAttribute('data-compact', 'true');
        panel.append(text, widget);
        // A floating surface cannot push the address, inbox or hero around.
        document.body.appendChild(panel);
        let widgetID;
        let deadline;
        try {
            await loadTurnstile();
            await new Promise((resolve, reject) => {
                let submitting = false;
                let settled = false;
                const fail = error => { if (!settled) { settled = true; reject(error); } };
                deadline = setTimeout(() => fail(new Error('Verification timed out')), 120000);
                widgetID = window.turnstile.render(widget, {
                    sitekey: state.site_key, action: 'browser_session', theme: 'auto', language: 'auto',
                    size: compact ? 'compact' : 'flexible', appearance: 'interaction-only', retry: 'never',
                    callback: async token => {
                        if (submitting || settled) return;
                        submitting = true;
                        try {
                            const result = await fetch(api('/api/browser-session'), {
                                method: 'POST', credentials: 'include', cache: 'no-store',
                                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
                                signal: AbortSignal.timeout(10000)
                            });
                            if (!result.ok) throw responseError(result);
                            const session = await result.json();
                            if (!session.success) throw new Error('Verification failed');
                            // Confirm the cookie was accepted. A successful token
                            // exchange alone is not a usable browser session.
                            const check = await fetch(api('/api/browser-session'), { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000) });
                            if (!check.ok) throw responseError(check);
                            const confirmed = await check.json();
                            if (!confirmed.verified) {
                                const error = new Error('Verification cookie unavailable');
                                error.retryAfter = 300000;
                                throw error;
                            }
                            if (settled) return;
                            rememberSession(confirmed);
                            settled = true;
                            resolve();
                        } catch (error) { fail(error); }
                    },
                    'error-callback': () => { fail(new Error('Verification failed')); return true; },
                    'expired-callback': () => { if (!submitting) fail(new Error('Verification expired')); },
                    'timeout-callback': () => fail(new Error('Verification timed out'))
                });
            });
        } finally {
            clearTimeout(deadline);
            if (widgetID !== undefined) window.turnstile.remove(widgetID);
            panel.remove();
        }
    }

    function ensure() {
        if (Date.now() < verifiedUntil) return Promise.resolve();
        if (pending) return pending;
        if (Date.now() < retryAt) return Promise.reject(new Error('Please retry shortly'));
        const verification = window.navigator?.locks
            ? window.navigator.locks.request('cleantempmail-browser-verification', verify)
            : verify();
        pending = verification.catch(error => { retryAt = Date.now() + (error.retryAfter || 15000); throw error; }).finally(() => { pending = null; });
        return pending;
    }

    async function protectedFetch(url, options = {}) {
        await ensure();
        const requestRevision = sessionRevision;
        const requestOptions = { ...options, credentials: 'include' };
        let response = await fetch(url, requestOptions);
        if (response.status === 401 && response.headers.get('X-CTM-Verification') === 'required') {
            // A late 401 from an older request must not invalidate a session
            // that another in-flight request has already re-established.
            if (sessionRevision === requestRevision) verifiedUntil = 0;
            await ensure();
            response = await fetch(url, requestOptions);
        }
        return response;
    }
    window.CTMBrowser = { ensure, fetch: protectedFetch };
})();
