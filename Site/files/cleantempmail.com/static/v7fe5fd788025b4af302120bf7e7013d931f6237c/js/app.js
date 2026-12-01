// State
let currentEmail = '';
let eventSource = null;
let openedEmailId = null;
let staleEmailReset = false;
let periodicCheckInterval = null;
let notificationsEnabled = false;
const BASE_TITLE = document.title || 'CleanTempMail';
const API_BASE = (window.__API_BASE_URL || '').replace(/\/$/, '');
const PERIODIC_CHECK_INTERVAL = 60000; // Check every 60 seconds for expired emails
const HISTORY_KEY = 'cleantempmail_history';
const HISTORY_LIMIT = 5;
const DOMAIN_LOCK_KEY = 'cleantempmail_fixed_domain_v2';
const DOMAIN_RECENT_KEY = 'cleantempmail_recent_domains';
const DOMAIN_FAVORITES_KEY = 'cleantempmail_favorite_domains';
let availableDomains = [];
let domainsLoaded = false;
let domainLoadPromise = null;
let activeDomainTab = 'all';
let domainSearchTimer = null;
let addressGeneration = null;
let inboxEmailIds = null;
let newestInboxTimestamp = 0;
let inboxRequestVersion = 0;
const pendingNewEmailIds = new Set();
let inboxFetchJob = null;
let inboxFetchTimer = null;
let inboxRetryAt = 0;
let inboxFailureCount = 0;
let lastInboxFetchedAt = 0;
let sseReconnectTimer = null;
let sseFailureCount = 0;
let sseGeneration = 0;
const browserFetch = (url, options) => window.CTMBrowser.fetch(url, options);


// Read emails tracking
let readEmails = new Set();

// Navbar scroll effect: one DOM update per animation frame while scrolling.
let scrollFramePending = false;
let lastScrollPos = 0;
window.addEventListener('scroll', () => {
    const currentScroll = window.pageYOffset;

    // Skip if scroll position hasn't changed significantly
    if (Math.abs(currentScroll - lastScrollPos) < 10) {
        return;
    }

    if (!scrollFramePending) {
        scrollFramePending = true;
        window.requestAnimationFrame(() => {
            const navbar = document.querySelector('.navbar');
            if (navbar) {
                navbar.classList.toggle('scrolled', currentScroll > 50);
            }
            lastScrollPos = currentScroll;
            scrollFramePending = false;
        });
    }
}, { passive: true });

// Initialize read emails from localStorage (requires currentEmail to be set)
function initReadEmails() {
    // Will be called after email is set, so we can use currentEmail
    if (!currentEmail) {
        readEmails = new Set();
        return;
    }
    const key = 'cleantempmail_read_emails_' + currentEmail;
    const stored = localStorage.getItem(key);
    if (stored) {
        try {
            readEmails = new Set(JSON.parse(stored));
        } catch (e) {
            readEmails = new Set();
        }
    } else {
        readEmails = new Set();
    }
}

// Email history helpers
function loadEmailHistory() {
    try {
        const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(stored) ? stored.filter(Boolean) : [];
    } catch (e) {
        return [];
    }
}

function saveEmailHistory(list) {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
}

function renderEmailHistory(list) {
    const container = document.getElementById('emailHistory');
    if (!container) return;

    container.innerHTML = '';

    if (!list || list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'history-empty';
        empty.textContent = (window.I18N && window.I18N.HistoryEmpty) ? window.I18N.HistoryEmpty : 'No history yet';
        container.appendChild(empty);
        return;
    }

    list.forEach(email => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-chip';
        btn.textContent = email;
        btn.title = email;
        if (email === currentEmail) btn.setAttribute('aria-current', 'true');
        btn.addEventListener('click', () => useHistoryEmail(email));
        container.appendChild(btn);
    });
}

function addEmailToHistory(email) {
    if (!email) return;
    const list = loadEmailHistory().filter(item => item !== email);
    list.unshift(email);
    saveEmailHistory(list);
    renderEmailHistory(list);
}

function clearEmailHistory() {
    saveEmailHistory([]);
    renderEmailHistory([]);
    closeMailboxHistory(true);
}

function useHistoryEmail(email) {
    if (!email) return;
    closeMailboxHistory(true);
    setEmail(email);
    fetchEmails();
    connectSSE();
}

function closeMailboxHistory(restoreFocus = false) {
    const history = document.getElementById('mailboxHistory');
    if (!history || !history.open) return;
    history.open = false;
    if (restoreFocus) history.querySelector('summary')?.focus({ preventScroll: true });
}

function tr(key, fallback) {
    return (window.I18N && window.I18N[key]) ? window.I18N[key] : fallback;
}

function trCount(key, fallback, values) {
    let text = tr(key, fallback);
    values.forEach(value => {
        text = text.replace('%d', value);
    });
    return text;
}

// Domain picker helpers
function getLockedDomain() {
    return normalizeDomain(localStorage.getItem(DOMAIN_LOCK_KEY) || '');
}

function setLockedDomain(domain) {
    const normalized = normalizeDomain(domain);
    if (!normalized) return;
    localStorage.setItem(DOMAIN_LOCK_KEY, normalized);
    addRecentDomain(normalized);
    updateDomainControls();
}

function clearLockedDomain() {
    localStorage.removeItem(DOMAIN_LOCK_KEY);
    updateDomainControls();
}

function normalizeDomain(domain) {
    return String(domain || '').trim().toLowerCase().replace(/^@/, '');
}

function currentDomainFromEmail() {
    if (!currentEmail || !currentEmail.includes('@')) return '';
    return normalizeDomain(currentEmail.split('@')[1]);
}

function loadDomainList(key) {
    try {
        const stored = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(stored) ? stored.map(normalizeDomain).filter(Boolean) : [];
    } catch (e) {
        return [];
    }
}

function saveDomainList(key, list, limit) {
    const seen = new Set();
    const clean = [];
    list.forEach(domain => {
        const normalized = normalizeDomain(domain);
        if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            clean.push(normalized);
        }
    });
    localStorage.setItem(key, JSON.stringify(clean.slice(0, limit)));
}

function loadRecentDomains() {
    return loadDomainList(DOMAIN_RECENT_KEY);
}

function addRecentDomain(domain) {
    const normalized = normalizeDomain(domain);
    if (!normalized) return;
    const recent = loadRecentDomains().filter(item => item !== normalized);
    recent.unshift(normalized);
    saveDomainList(DOMAIN_RECENT_KEY, recent, 12);
}

function loadFavoriteDomains() {
    return loadDomainList(DOMAIN_FAVORITES_KEY);
}

function isFavoriteDomain(domain) {
    const normalized = normalizeDomain(domain);
    return loadFavoriteDomains().includes(normalized);
}

function toggleFavoriteDomain(event, domain) {
    if (event) event.stopPropagation();
    const list = document.getElementById('domainPickerList');
    const scrollTop = list?.scrollTop || 0;
    const normalized = normalizeDomain(domain);
    const favorites = loadFavoriteDomains();
    const next = favorites.includes(normalized)
        ? favorites.filter(item => item !== normalized)
        : [normalized, ...favorites];
    saveDomainList(DOMAIN_FAVORITES_KEY, next, 50);
    renderDomainPicker();
    if (list) {
        list.scrollTop = scrollTop;
        Array.from(list.querySelectorAll('.domain-favorite-btn'))
            .find(button => button.dataset.domain === normalized)?.focus({ preventScroll: true });
    }
}

function updateDomainControls() {
    const label = document.getElementById('currentDomainLabel');
    const tools = document.querySelector('.email-domain-tools');
    const badge = document.getElementById('domainLockBadge');
    const fixedToggle = document.getElementById('domainFixedToggle');
    const locked = getLockedDomain();
    const isLocked = Boolean(locked);

    if (label) {
        label.textContent = locked ? '@' + locked : tr('DomainPickerRandom', 'Random domain');
        label.title = label.textContent;
    }
    if (tools) {
        tools.classList.toggle('locked', isLocked);
    }
    if (badge) {
        badge.hidden = !isLocked;
        badge.setAttribute('aria-hidden', String(!isLocked));
    }
    if (fixedToggle) {
        fixedToggle.checked = isLocked;
        fixedToggle.disabled = Boolean(addressGeneration) || !currentEmail;
    }
    updateMailboxModeSummary();
}

function initDomainPicker() {
    const dropdown = document.getElementById('domainPickerDropdown');
    const search = document.getElementById('domainSearchInput');
    const tabs = document.getElementById('domainTabs');
    const trigger = document.getElementById('domainPickerButton');

    document.addEventListener('pointerdown', event => {
        if (dropdown && !dropdown.hidden && !dropdown.contains(event.target) && !trigger?.contains(event.target)) closeDomainPicker();
    });
    document.addEventListener('focusin', event => {
        if (dropdown && !dropdown.hidden && !dropdown.contains(event.target) && !trigger?.contains(event.target)) closeDomainPicker();
    });
    if (search) {
        search.addEventListener('input', () => {
            clearTimeout(domainSearchTimer);
            domainSearchTimer = setTimeout(() => {
                if (search.value.trim()) activeDomainTab = 'all';
                renderDomainPicker();
            }, 80);
        });
    }
    if (tabs) {
        tabs.addEventListener('click', event => {
            const button = event.target.closest('.domain-tab');
            if (!button) return;
            activeDomainTab = button.dataset.tab || 'all';
            if (search) search.value = '';
            renderDomainPicker();
        });
    }
    if (trigger) {
        const warmDomainPicker = () => loadDomainsIfNeeded().catch(() => {});
        trigger.addEventListener('pointerenter', warmDomainPicker, { once: true, passive: true });
        trigger.addEventListener('focus', warmDomainPicker, { once: true });
        trigger.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (dropdown.hidden) void openDomainPicker();
                else search?.focus({ preventScroll: true });
            }
        });
    }
    dropdown?.addEventListener('keydown', event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const options = Array.from(dropdown.querySelectorAll('.domain-select-btn'));
        if (!options.length) return;
        event.preventDefault();
        const current = options.indexOf(document.activeElement);
        const next = current < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
            : Math.max(0, Math.min(options.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
        options[next].focus({ preventScroll: true });
        options[next].scrollIntoView({ block: 'nearest' });
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && dropdown && !dropdown.hidden) {
            event.preventDefault();
            closeDomainPicker(true);
        }
    });
    window.addEventListener('resize', positionDomainPicker, { passive: true });
    window.addEventListener('scroll', positionDomainPicker, { passive: true });
    window.visualViewport?.addEventListener('resize', positionDomainPicker, { passive: true });
    window.visualViewport?.addEventListener('scroll', positionDomainPicker, { passive: true });

    // Only the explicit switch creates a persistent fixed suffix.
    localStorage.removeItem('cleantempmail_locked_domain');
    updateDomainControls();
}

function positionDomainPicker() {
    const dropdown = document.getElementById('domainPickerDropdown');
    const trigger = document.getElementById('domainPickerButton');
    if (!dropdown || dropdown.hidden || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop || 0;
    const left = viewport?.offsetLeft || 0;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    const bottom = top + height;
    // Follow the field without locking page scrolling; flip above near the bottom.
    const below = bottom - rect.bottom - 14;
    const above = rect.top - top - 14;
    const openAbove = below < 280 && above > below;
    const space = Math.max(120, openAbove ? above : below);
    dropdown.style.width = `${Math.min(rect.width, width - 24)}px`;
    dropdown.style.left = `${Math.max(left + 12, Math.min(rect.left, left + width - dropdown.offsetWidth - 12))}px`;
    dropdown.style.maxHeight = `${Math.min(460, space)}px`;
    dropdown.style.top = `${Math.max(top + 8, openAbove ? rect.top - dropdown.offsetHeight - 6 : rect.bottom + 6)}px`;
}

async function loadDomainsIfNeeded() {
    if (domainsLoaded) return;
    if (domainLoadPromise) return domainLoadPromise;

    domainLoadPromise = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const domains = [];
            let capabilities = [];
            let total = 0;
            do {
                const response = await fetch(buildApiUrl(`/api/domains?limit=2000&offset=${domains.length}`), {
                    cache: 'no-store',
                    headers: { Accept: 'application/json' },
                    signal: controller.signal
                });
                const data = await response.json().catch(() => null);
                if (!response.ok || !data || !data.success) {
                    throw new Error(data?.error || `Domain request failed (${response.status})`);
                }
                const payload = data.data || {};
                const page = Array.isArray(payload.domains) ? payload.domains : [];
                total = Number.isSafeInteger(payload.total) ? payload.total : page.length;
                if (!page.length && domains.length < total) throw new Error('Incomplete domain catalog');
                domains.push(...page);
                if (Array.isArray(payload.subdomains)) capabilities = payload.subdomains;
            } while (domains.length < total);
            availableDomains = [...new Set(domains.map(normalizeDomain).filter(Boolean))];
            subdomainCapabilities = capabilities;
            updateSubdomainControls();
            domainsLoaded = true;
        } finally {
            clearTimeout(timeout);
            domainLoadPromise = null;
        }
    })();

    return domainLoadPromise;
}

function renderDomainPickerLoading() {
    const status = document.getElementById('domainPickerStatus');
    const list = document.getElementById('domainPickerList');
    if (status) status.textContent = tr('DomainPickerLoading', 'Loading domains...');
    if (!list) return;

    list.setAttribute('aria-busy', 'true');
    list.innerHTML = Array.from({ length: 8 }, () => `
        <div class="domain-option domain-picker-item domain-picker-skeleton" aria-hidden="true">
            <div class="domain-skeleton-copy">
                <span class="domain-skeleton-line domain-skeleton-name"></span>
                <span class="domain-skeleton-line domain-skeleton-meta"></span>
            </div>
            <span class="domain-skeleton-star"></span>
        </div>
    `).join('');
}

function renderDomainPickerError(error) {
    const status = document.getElementById('domainPickerStatus');
    const list = document.getElementById('domainPickerList');
    const message = tr('DomainPickerLoadFailed', 'Failed to load domains');
    if (status) status.textContent = message;
    if (!list) return;

    list.removeAttribute('aria-busy');
    list.innerHTML = `
        <div class="domain-picker-empty domain-picker-error" role="alert">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 9v4m0 4h.01M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>
            <p>${escapeHtml(message)}</p>
            <button type="button" class="ct-btn ct-btn-primary ct-btn-sm" onclick="retryDomainPicker()">${escapeHtml(tr('DomainPickerRetry', 'Retry'))}</button>
        </div>
    `;
    console.error('Domain picker failed to load:', error);
}

async function retryDomainPicker() {
    domainsLoaded = false;
    availableDomains = [];
    renderDomainPickerLoading();
    try {
        await loadDomainsIfNeeded();
        renderDomainPicker();
    } catch (error) {
        renderDomainPickerError(error);
    }
}

async function openDomainPicker(event) {
    if (event) event.stopPropagation();
    const dropdown = document.getElementById('domainPickerDropdown');
    const search = document.getElementById('domainSearchInput');
    if (!dropdown || addressGeneration) return;
    if (!dropdown.hidden) { closeDomainPicker(true); return; }
    closeMailboxHistory();
    clearTimeout(domainSearchTimer);
    activeDomainTab = 'all';
    if (search) search.value = '';
    dropdown.hidden = false;
    document.getElementById('domainPickerButton')?.setAttribute('aria-expanded', 'true');
    if (!domainsLoaded) renderDomainPickerLoading();
    else renderDomainPicker();
    positionDomainPicker();
    // Touch users can browse immediately without the keyboard covering the list.
    if (!window.matchMedia('(pointer: coarse)').matches) search?.focus({ preventScroll: true });
    if (domainsLoaded) return;
    try {
        await loadDomainsIfNeeded();
        if (!dropdown.hidden) renderDomainPicker();
    } catch (error) {
        if (!dropdown.hidden) renderDomainPickerError(error);
    }
}

function closeDomainPicker(restoreFocus = false) {
    const dropdown = document.getElementById('domainPickerDropdown');
    if (!dropdown) return;
    dropdown.hidden = true;
    const trigger = document.getElementById('domainPickerButton');
    trigger?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger?.focus({ preventScroll: true });
}

function updateDomainTabs() {
    document.querySelectorAll('.domain-tab').forEach(button => {
        const active = button.dataset.tab === activeDomainTab;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
}

function getDomainsForActiveTab() {
    const q = (document.getElementById('domainSearchInput')?.value || '').trim().toLowerCase();
    const recent = loadRecentDomains();
    const favorites = loadFavoriteDomains();

    let source = availableDomains;
    if (!q) {
        if (activeDomainTab === 'recent') {
            source = recent;
        } else if (activeDomainTab === 'favorites') {
            source = favorites;
        }
    }

    const filtered = q ? source.filter(domain => domain.toLowerCase().includes(q)) : source;
    const available = new Set(availableDomains);
    return filtered.filter(domain => available.has(domain));
}

function renderDomainPicker() {
    const list = document.getElementById('domainPickerList');
    const status = document.getElementById('domainPickerStatus');
    if (!list || !status) return;

    list.removeAttribute('aria-busy');
    updateDomainTabs();
    const domains = getDomainsForActiveTab();
    const favorites = new Set(loadFavoriteDomains());
    const locked = getLockedDomain();
    const q = (document.getElementById('domainSearchInput')?.value || '').trim();

    status.textContent = domains.length
        ? formatDomainCount(domains.length)
        : (q ? tr('DomainPickerNoMatch', 'No matching domains') : tr('DomainPickerNoSection', 'No domains in this section'));

    if (!domains.length) {
        list.innerHTML = `<div class="domain-picker-empty">${escapeHtml(tr('DomainPickerNoFound', 'No domains found'))}</div>`;
        positionDomainPicker();
        return;
    }

    list.innerHTML = domains.map(domain => {
        const favorite = favorites.has(domain);
        const selected = locked === domain;
        return `
            <div class="domain-option domain-picker-item${selected ? ' active' : ''}" role="listitem">
                <button type="button" class="domain-select-btn" onclick="selectDomain('${escapeAttr(domain)}')">
                    <span class="domain-option-name">@${escapeHtml(domain)}</span>
                    ${selected ? '<svg class="icon-svg icon-svg-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>' : ''}
                </button>
                <button type="button" class="domain-favorite-btn${favorite ? ' active' : ''}" data-domain="${escapeAttr(domain)}" onclick="toggleFavoriteDomain(event, '${escapeAttr(domain)}')" title="${favorite ? escapeAttr(tr('DomainPickerRemoveFavorite', 'Remove favorite')) : escapeAttr(tr('DomainPickerAddFavorite', 'Add favorite'))}" aria-label="${favorite ? escapeAttr(tr('DomainPickerRemoveFavorite', 'Remove favorite')) : escapeAttr(tr('DomainPickerAddFavorite', 'Add favorite'))}" aria-pressed="${favorite}"><svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-linejoin="round" d="m12 3 2.8 5.7 6.3.9-4.55 4.44 1.07 6.26L12 17.34l-5.62 2.96 1.07-6.26L2.9 9.6l6.3-.9L12 3Z"/></svg></button>
            </div>
        `;
    }).join('');
    list.scrollTop = 0;
    positionDomainPicker();
}

function formatDomainCount(count) {
    if (count === 1) {
        return tr('DomainPickerCountOne', '1 domain');
    }
    return trCount('DomainPickerCountMany', '%d domains', [count]);
}

async function selectDomain(domain) {
    const normalized = normalizeDomain(domain);
    if (!normalized) return;
    clearLockedDomain();
    closeDomainPicker(true);
    try { await generateEmailForDomain(normalized); } catch { /* Shared retry feedback remains visible. */ }
}

function toggleDomainLock(locked) {
    if (addressGeneration) { updateDomainControls(); return; }
    if (locked) setLockedDomain(currentSubdomainCapability()?.domain || currentDomainFromEmail());
    else clearLockedDomain();
}

function unlockDomain(event) {
    if (event) event.stopPropagation();
    if (addressGeneration) return;
    clearLockedDomain();
    return generateNewEmail();
}

function clearDomainLockFromPicker() {
    closeDomainPicker(true);
    return unlockDomain();
}

// Initialize notifications
function initNotifications() {
    // Check if notifications are supported
    if (!('Notification' in window)) {
        return;
    }

    // Load saved preference
    const savedPref = localStorage.getItem('cleantempmail_notifications');
    if (savedPref === 'enabled' && Notification.permission === 'granted') {
        notificationsEnabled = true;
        updateNotificationButton(true);
    } else {
        notificationsEnabled = false;
        updateNotificationButton(false);
    }
}

// Toggle notifications
async function toggleNotifications() {

    if (!('Notification' in window)) {
        showToast(window.I18N ? window.I18N.NotificationNotSupported : 'Desktop notifications are not supported in this browser', 'warning');
        return;
    }

    if (notificationsEnabled) {
        // Disable notifications
        notificationsEnabled = false;
        localStorage.setItem('cleantempmail_notifications', 'disabled');
        updateNotificationButton(false);
        showNotificationFeedback(window.I18N ? window.I18N.NotificationDisabled : 'Notifications disabled');
    } else {
        // Request permission
        if (Notification.permission === 'granted') {
            notificationsEnabled = true;
            localStorage.setItem('cleantempmail_notifications', 'enabled');
            updateNotificationButton(true);
            showNotificationFeedback(window.I18N ? window.I18N.NotificationEnabled : 'Notifications enabled');

            // Show test notification
            new Notification(window.I18N ? window.I18N.NotificationTestTitle : 'Notifications Enabled', {
                body: window.I18N ? window.I18N.NotificationTestBody : 'You will be notified when new emails arrive',
                icon: '/static/img/icon-192.png',
                tag: 'test-notification'
            });
        } else if (Notification.permission === 'denied') {
            showToast(window.I18N ? window.I18N.NotificationDenied : 'Notifications are blocked. Please enable them in your browser settings.', 'warning');
        } else {
            // Request permission
            try {
                const permission = await Notification.requestPermission();
                if (permission === 'granted') {
                    notificationsEnabled = true;
                    localStorage.setItem('cleantempmail_notifications', 'enabled');
                    updateNotificationButton(true);
                    showNotificationFeedback(window.I18N ? window.I18N.NotificationEnabled : 'Notifications enabled');

                    // Show test notification
                    new Notification(window.I18N ? window.I18N.NotificationTestTitle : 'Notifications Enabled', {
                        body: window.I18N ? window.I18N.NotificationTestBody : 'You will be notified when new emails arrive',
                        icon: '/static/img/icon-192.png',
                        tag: 'test-notification'
                    });
                } else {
                    updateNotificationButton(false);
                }
            } catch (error) {
                console.error('Error requesting notification permission:', error);
            }
        }
    }
}

// Update notification button UI
function updateNotificationButton(enabled) {
    const btn = document.getElementById('notificationToggle');
    if (btn) {
        const enabledIcon = btn.querySelector('.notification-enabled');
        const disabledIcon = btn.querySelector('.notification-disabled');

        if (enabled) {
            btn.classList.add('active');
            btn.title = window.I18N ? window.I18N.NotificationDisableTitle : 'Disable desktop notifications';
            // Show enabled icon, hide disabled icon
            if (enabledIcon) enabledIcon.classList.remove('is-hidden');
            if (disabledIcon) disabledIcon.classList.add('is-hidden');
        } else {
            btn.classList.remove('active');
            btn.title = window.I18N ? window.I18N.NotificationEnableTitle : 'Enable desktop notifications';
            // Show disabled icon, hide enabled icon
            if (enabledIcon) enabledIcon.classList.add('is-hidden');
            if (disabledIcon) disabledIcon.classList.remove('is-hidden');
        }
    }
}

// Show notification feedback
function showNotificationFeedback(message) {
    const feedback = document.getElementById('notificationFeedback');
    if (feedback) {
        feedback.textContent = message;
        feedback.classList.add('active');
        setTimeout(() => {
            feedback.classList.remove('active');
        }, 2000);
    }
}

// Mark email as read
function markEmailAsRead(emailId) {
    readEmails.add(emailId);
    if (currentEmail) {
        const key = 'cleantempmail_read_emails_' + currentEmail;
        localStorage.setItem(key, JSON.stringify([...readEmails]));
    }
}

// Check if email is read
function isEmailRead(emailId) {
    return readEmails.has(emailId);
}

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    // initReadEmails is now called inside initializeEmail after email is set
    window.CleanTempMailEmailContent.bindPrivacyControl(document.getElementById('emailPrivacySettings'), tr);
    initNotifications();
    renderEmailHistory(loadEmailHistory());
    const mailboxHistory = document.getElementById('mailboxHistory');
    if (mailboxHistory) {
        document.addEventListener('pointerdown', event => {
            if (!mailboxHistory.contains(event.target)) closeMailboxHistory();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && mailboxHistory.open) {
                event.preventDefault();
                closeMailboxHistory(true);
            }
        });
        mailboxHistory.addEventListener('focusout', event => {
            if (event.relatedTarget && !mailboxHistory.contains(event.relatedTarget)) closeMailboxHistory();
        });
    }
    initDomainPicker();
    updateAddressActions();
    initializeEmail();

    // Handle browser back/forward
    window.addEventListener('popstate', (event) => {
        if (event.state && event.state.email) {
            setEmail(event.state.email, false);
            fetchEmails();
            connectSSE();
        } else {
            // Handle root path or other paths
            const pathEmail = getEmailFromPath();
            if (pathEmail) {
                setEmail(pathEmail, false);
                fetchEmails();
                connectSSE();
            }
        }
    });

    const domainForm = document.getElementById('domainRequestForm');
    if (domainForm) {
        domainForm.addEventListener('submit', handleDomainRequest);
    }

    // Cleanup on page unload
    window.addEventListener('beforeunload', () => {
        if (eventSource) {
            eventSource.close();
        }
        stopPeriodicCheck();
    });

    // Pause animations and periodic checks when page is hidden to save resources
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            // Pause ALL animations globally when page is hidden
            document.body.classList.add('pause-animations');
            // Pause periodic check
            stopPeriodicCheck();
        } else {
            // Resume animations when page is visible
            document.body.classList.remove('pause-animations');
            // Resume periodic check
            if (currentEmail) {
                startPeriodicCheck();
                if (!eventSource) connectSSE();
                if (Date.now() - lastInboxFetchedAt > PERIODIC_CHECK_INTERVAL) fetchEmails();
            }
        }
    });
});

// Initialize Email Logic
function initializeEmail() {
    const pathEmail = getEmailFromPath();
    const savedEmail = localStorage.getItem('cleantempmail_address');
    const query = new URLSearchParams(window.location.search);
    const unsupported = query.get('error') === 'unsupported_domain';
    const requestedDomain = unsupported ? '' : normalizeDomain(query.get('domain'));

    // Check if we're on root path - if so, the inline script in <head> will redirect
    // to the saved email. Don't make any fetch calls to avoid "Failed to fetch" errors
    // when the redirect cancels in-flight requests.
    const path = window.location.pathname;
    const isRootPath = path === '/' || path === '' || /^\/[a-z]{2}(-[a-zA-Z]{2})?\/?$/.test(path);
    if (isRootPath && savedEmail && !pathEmail && !requestedDomain && !unsupported) {
        // Inline script will redirect, just return and wait
        return;
    }

    if (unsupported) {
        const badDomain = normalizeDomain(query.get('domain'));
        if (getLockedDomain() === badDomain) localStorage.removeItem(DOMAIN_LOCK_KEY);
        // Keep the server-rendered explanation visible, remove only routing metadata.
        history.replaceState(null, '', `${getLangPrefix()}/`);
        if (savedEmail && normalizeDomain(savedEmail.split('@')[1]) !== badDomain) {
            setEmail(savedEmail); fetchEmails(); connectSSE();
        } else { generateNewEmail(); }
    } else if (pathEmail) {
        // URL has priority
        setEmail(pathEmail, false); // Don't push state if already there
        initReadEmails(); // Load read emails for this mailbox
        fetchEmails();
        connectSSE();
    } else if (requestedDomain) {
        void generateEmailForDomain(requestedDomain).catch(() => {});
    } else if (savedEmail) {
        // Restore saved email (shouldn't reach here if on root path due to check above)
        setEmail(savedEmail);
        initReadEmails(); // Load read emails for this mailbox
        fetchEmails();
        connectSSE();
    } else {
        // Generate new email on first visit
        generateNewEmail();
    }
}

// Get email from URL path
function getEmailFromPath() {
    const path = window.location.pathname;
    // Check for /lang/email pattern
    const parts = path.split('/').filter(p => p);

    // Case 1: /email
    if (parts.length === 1 && parts[0].includes('@')) {
        return parts[0];
    }

    // Case 2: /lang/email
    if (parts.length === 2 && parts[1].includes('@')) {
        return parts[1];
    }

    return null;
}

// Get language prefix from URL if present
function getLangPrefix() {
    const path = window.location.pathname;
    const parts = path.split('/').filter(p => p);

    // Check if first part is a supported language code (2 chars or 2-2 chars)
    if (parts.length > 0 && /^[a-z]{2}(-[a-zA-Z]{2})?$/.test(parts[0])) {
        // Exclude reserved paths like 'static', 'api' if they match regex (unlikely with 2 chars)
        return '/' + parts[0];
    }
    return '';
}

// Set Email State
function setEmail(email, pushState = true) {
    const changed = currentEmail !== email;
    currentEmail = email;
    const locked = getLockedDomain();
    const domain = currentDomainFromEmail();
    // Opening an unrelated saved inbox must not keep a hidden old suffix.
    if (locked && domain && domain !== locked && !domain.endsWith('.' + locked)) clearLockedDomain();
    if (changed) {
        inboxFetchJob?.controller.abort();
        inboxFetchJob = null;
        clearTimeout(inboxFetchTimer);
        inboxRetryAt = 0; inboxFailureCount = 0; lastInboxFetchedAt = 0;
        resetInboxTracking();
        initReadEmails();
        renderInbox([]);
    }
    if (email) {
        localStorage.setItem('cleantempmail_address', email);
        addEmailToHistory(email);
    } else {
        localStorage.removeItem('cleantempmail_address');
    }

    // Update UI
    const emailElement = document.getElementById('emailDisplay'); // Kept original ID for consistency
    if (emailElement) emailElement.innerText = email;
    const recoveryReady = document.getElementById('mailboxRecoveryReady');
    if (recoveryReady) recoveryReady.hidden = !email;
    updateAddressActions();
    updateSubdomainControls();
    if (!domainsLoaded) void loadDomainsIfNeeded().catch(() => {});
    const generationFeedback = document.getElementById('generationFeedback');
    if (generationFeedback) generationFeedback.hidden = true;
    updateDomainControls();

    const inboxTitle = document.getElementById('inbox-title');
    if (inboxTitle) {
        // Update title logic if needed, currently static
    }

    // Keep title static for SEO - don't include dynamic email address
    const baseTitle = (window.I18N && window.I18N.Title) ? window.I18N.Title : (BASE_TITLE || 'CleanTempMail');
    document.title = baseTitle;

    // Update URL if requested
    if (pushState) {
        const langPrefix = getLangPrefix();
        const newUrl = `${langPrefix}/${email}`;
        if (window.location.pathname !== newUrl) {
            history.pushState({ email: email }, '', newUrl);
        }
    }
}

function applyNewEmail(email) {
    if (!email) return;
    setEmail(email);
    // Clear read emails for new inbox (in memory)
    readEmails.clear();
    // Initialize read emails for this inbox from localStorage
    initReadEmails();
    renderInbox([]);
    fetchEmails();
    connectSSE();
}

function updateAddressActions() {
    document.querySelectorAll('button[onclick*="copyEmail"], button[onclick*="copyLink"]').forEach(button => {
        button.disabled = !currentEmail;
    });
}

function showGenerationError(retry) {
    const message = tr('GenerateFailed', 'Unable to create an email address. Please try again.');
    const panel = document.querySelector('.control-panel');
    if (!panel) {
        showToast(message, 'error');
        return;
    }
    let feedback = document.getElementById('generationFeedback');
    if (!feedback) {
        feedback = document.createElement('div');
        feedback.id = 'generationFeedback';
        feedback.className = 'generation-feedback ct-alert ct-alert-error';
        feedback.setAttribute('role', 'alert');
        panel.appendChild(feedback);
    }
    const copy = document.createElement('span');
    copy.textContent = message;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ct-btn ct-btn-sm';
    button.textContent = tr('DomainPickerRetry', 'Try again');
    button.addEventListener('click', () => { retry().catch(() => {}); });
    feedback.replaceChildren(copy, button);
    feedback.hidden = false;
}

// Both generation entry points share the same pending/error state. Existing
// inboxes remain usable while a request runs, and late results cannot replace
// an address the user selected from history in the meantime.
async function requestNewAddress(body, retry, beforeApply, fallbackToRandom = true) {
    if (addressGeneration) return null;
    const requestedFrom = currentEmail;
    try { await window.CTMBrowser.ensure(); }
    catch (error) { showGenerationError(retry); throw error; }
    if (addressGeneration || currentEmail !== requestedFrom) return null;
    const job = { previousEmail: currentEmail, controller: new AbortController() };
    addressGeneration = job;
    updateDomainControls();
    updateSubdomainApplyButton();
    const display = document.getElementById('emailDisplay');
    const card = document.querySelector('.email-card');
    const feedback = document.getElementById('generationFeedback');
    const retryHadFocus = feedback?.contains(document.activeElement);
    const controls = Array.from(document.querySelectorAll('button[onclick*="generateNewEmail"], #domainPickerButton, #domainUnlockButton'))
        .map(button => [button, button.disabled]);
    controls.forEach(([button]) => { button.disabled = true; });
    if (feedback) feedback.hidden = true;
    if (display && !currentEmail) display.innerText = tr('Generating', 'Generating…');
    if (card) {
        card.classList.add('is-generating');
        card.setAttribute('aria-busy', 'true');
    }
    const timeout = setTimeout(() => job.controller.abort(), 20000);
    try {
        let response = await browserFetch(buildApiUrl('/api/generate-email'), {
            method: body ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {}),
            cache: 'no-store',
            signal: job.controller.signal
        });
        let data = await response.json();
        if (response.status === 409 && body?.domain && fallbackToRandom) {
            if (getLockedDomain() === normalizeDomain(body.domain)) localStorage.removeItem(DOMAIN_LOCK_KEY);
            updateDomainControls();
            showToast(tr('UnsupportedDomain', "Domain '%s' is not supported").replace('%s', body.domain), 'error');
            const fallback = { ...(body.prefix ? { prefix: body.prefix } : {}) };
            response = await browserFetch(buildApiUrl('/api/generate-email'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fallback), signal: job.controller.signal });
            data = await response.json();
        }
        const email = data.data ? data.data.email : data.email;
        if (!response.ok || !data.success || typeof email !== 'string' || !email.trim() || !email.includes('@')) {
            throw new Error(tr('GenerateFailed', 'Unable to create an email address. Please try again.'));
        }
        if (currentEmail && currentEmail !== job.previousEmail) return null;
        if (beforeApply) beforeApply(email);
        applyNewEmail(email);
        return email;
    } catch (error) {
        if (!currentEmail || currentEmail === job.previousEmail) showGenerationError(retry);
        throw error;
    } finally {
        clearTimeout(timeout);
        addressGeneration = null;
        updateDomainControls();
        updateSubdomainControls();
        controls.forEach(([button, wasDisabled]) => { button.disabled = wasDisabled; });
        if (display) display.innerText = currentEmail || '—';
        if (card) {
            card.classList.remove('is-generating');
            card.setAttribute('aria-busy', 'false');
        }
        updateAddressActions();
        if (retryHadFocus && (document.activeElement === document.body || feedback.contains(document.activeElement))) {
            const error = document.getElementById('generationFeedback');
            const target = error && !error.hidden ? error.querySelector('button') : document.querySelector('button[onclick*="generateNewEmail"]');
            target?.focus({ preventScroll: true });
        }
    }
}

// Generate New Email
async function generateNewEmail() {
    if (addressGeneration) return;
    const prefixInput = document.getElementById('customPrefix');
    const prefixContainer = document.getElementById('customPrefixContainer');
    const focusStartedInPrefix = prefixContainer?.contains(document.activeElement);
    const usePrefix = prefixContainer?.classList.contains('active') && prefixInput?.value.trim();
    const prefix = usePrefix ? prefixInput.value.trim() : '';
    const lockedDomain = getLockedDomain();
    const currentDomain = normalizeDomain(currentEmail.split('@')[1] || '');
    const capability = currentSubdomainCapability();
    const usingChild = capability && currentDomain !== capability.domain && lockedDomain === capability.domain;
    const requestedDomain = usingChild ? `${randomSubdomain(capability)}.${capability.domain}` : lockedDomain;
    const body = prefix || requestedDomain ? { prefix, ...(requestedDomain ? { domain: requestedDomain } : {}) } : null;
    try {
        const email = await requestNewAddress(body, generateNewEmail, newEmail => {
            const returnedDomain = normalizeDomain(newEmail.split('@')[1] || '');
            if (lockedDomain && returnedDomain && returnedDomain !== lockedDomain && !(usingChild && returnedDomain === requestedDomain)) localStorage.removeItem(DOMAIN_LOCK_KEY);
        });
        if (email) {
            if (prefixInput && prefixInput.value.trim() === prefix) {
                const returnFocus = focusStartedInPrefix && (document.activeElement === document.body || prefixContainer.contains(document.activeElement));
                prefixInput.value = '';
                if (prefixContainer) prefixContainer.classList.remove('active');
                const trigger = document.querySelector('[aria-controls="customPrefixContainer"]');
                trigger?.setAttribute('aria-expanded', 'false');
                if (returnFocus) trigger?.focus({ preventScroll: true });
            }
        }
    } catch (error) {
        console.error('Generation failed:', error);
    }
}

// Toggle Custom Prefix Input
function toggleCustomPrefix() {
    const container = document.getElementById('customPrefixContainer');
    if (container) {
        container.classList.toggle('active');
        document.querySelector('[aria-controls="customPrefixContainer"]')?.setAttribute('aria-expanded', String(container.classList.contains('active')));
    }
}

// Opening settings should not summon the mobile keyboard before a field is chosen.
function openMailboxOptions() {
    document.getElementById('customPrefixContainer')?.classList.add('active');
    document.querySelector('[aria-controls="customPrefixContainer"]')?.setAttribute('aria-expanded', 'true');
}

function updateMailboxModeSummary() {
    const summary = document.getElementById('mailboxModeSummary');
    if (!summary) return;
    const fixed = Boolean(getLockedDomain());
    const cap = currentSubdomainCapability();
    const child = Boolean(cap && currentDomainFromEmail() !== cap.domain);
    summary.hidden = !fixed && !child;
    document.getElementById('fixedSuffixSummary').hidden = !fixed;
    document.getElementById('subdomainSummary').hidden = !child;
}

async function writeClipboardText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return;
    }
    // Older browsers need a selectable element. execCommand's result is checked
    // so an unsupported or denied copy never produces a success message.
    const previousFocus = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.readOnly = true;
    input.style.cssText = 'position:fixed;top:0;left:-9999px;';
    document.body.appendChild(input);
    try {
        input.select();
        if (!document.execCommand('copy')) throw new Error('Clipboard copy was not accepted');
    } finally {
        input.remove();
        previousFocus?.focus({ preventScroll: true });
    }
}

function showCopyFeedback(message, id = 'copyFeedback') {
    const feedback = document.getElementById(id);
    if (!feedback) return;
    clearTimeout(feedback._copyHideTimer);
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    feedback.textContent = message;
    feedback.classList.add('active');
    feedback._copyHideTimer = setTimeout(() => feedback.classList.remove('active'), 2000);
}

function showCopyError(error) {
    console.error('Failed to copy:', error);
    ['copyFeedback', 'pwdCopyFeedback', 'nameCopyFeedback'].forEach(id => {
        const feedback = document.getElementById(id);
        if (feedback) {
            clearTimeout(feedback._copyHideTimer);
            feedback.classList.remove('active');
        }
    });
    const button = document.querySelector('.email-copy-primary');
    if (button) {
        clearTimeout(button._copyResetTimer);
        button.classList.remove('is-success');
        const label = button.querySelector('.email-copy-label');
        if (label && button._copyDefaultLabel) label.textContent = button._copyDefaultLabel;
    }
    showToast(tr('CopyFailed', 'Copy failed. Please copy it manually.'), 'error');
}

// Copy Email to Clipboard
async function copyEmail() {
    if (!currentEmail) return;

    try {
        await writeClipboardText(currentEmail);
        const copyButton = document.querySelector('.email-copy-primary');
        const copyLabel = copyButton ? copyButton.querySelector('.email-copy-label') : null;
        if (copyButton && copyLabel) {
            if (!copyButton._copyDefaultLabel) copyButton._copyDefaultLabel = copyLabel.textContent;
            copyButton.classList.add('is-success');
            copyLabel.textContent = tr('Copied', 'Copied');
            window.clearTimeout(copyButton._copyResetTimer);
            copyButton._copyResetTimer = window.setTimeout(() => {
                copyButton.classList.remove('is-success');
                copyLabel.textContent = copyButton._copyDefaultLabel;
            }, 1500);
        }
        showCopyFeedback(tr('Copied', 'Copied'));
    } catch (error) {
        showCopyError(error);
    }
}

// Copy Link to Clipboard
async function copyLink() {
    if (!currentEmail) return;

    const langPrefix = getLangPrefix();
    const link = `${window.location.origin}${langPrefix}/${currentEmail}`;

    try {
        await writeClipboardText(link);
        showCopyFeedback(tr('LinkCopied', 'Link copied'));
    } catch (error) {
        showCopyError(error);
    }
}

async function handleDomainRequest(event) {
    event.preventDefault();
    const input = document.getElementById('domainInput');
    if (!input) return;

    const rawDomain = input.value.trim();
    if (!rawDomain) {
        showDomainFeedback(window.I18N ? window.I18N.EnterDomain : 'Please enter domain', 'error');
        return;
    }

    const form = event.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    showDomainFeedback(window.I18N ? window.I18N.CheckingMX : 'Checking MX records...', '');

    try {
        const response = await fetch(buildApiUrl('/api/domains/request'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: rawDomain })
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.error || (window.I18N ? window.I18N.SubmitFailed : 'Submission failed'));
        }

        const domain = data.data?.domain || rawDomain;
        showDomainFeedback(window.I18N ? window.I18N.DomainVerified : 'Domain verified...', 'success');

        await generateEmailForDomain(domain);
        const msg = window.I18N ? window.I18N.DomainAdded.replace('%s', domain) : `Domain ${domain} added`;
        showDomainFeedback(msg, 'success');
        input.value = '';
    } catch (error) {
        showDomainFeedback(error.message || (window.I18N ? window.I18N.SubmitFailed : 'Submission failed'), 'error');
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

async function generateEmailForDomain(domain) {
    try {
        const email = await requestNewAddress({ domain }, () => generateEmailForDomain(domain));
        if (!email) throw new Error('Address generation was superseded');
        return email;
    } catch (error) {
        console.error('Domain address generation failed:', error);
        throw new Error(tr('GenerateFailed', 'Unable to create an email address. Please try again.'));
    }
}

function showDomainFeedback(message, state) {
    const feedback = document.getElementById('domainFeedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.classList.remove('success', 'error');
    if (state) {
        feedback.classList.add(state);
    }
}

function resetInboxTracking() {
    inboxEmailIds = null;
    newestInboxTimestamp = 0;
    pendingNewEmailIds.clear();
    inboxRequestVersion++;
    openedEmailId = null;
}

// Fetch Emails. Initial history stays collapsed; subsequent arrivals open once.
async function fetchEmails({ newEmailId } = {}) {
    if (!currentEmail) return;
    const mailbox = currentEmail;
    if (newEmailId && !inboxEmailIds?.has(newEmailId)) pendingNewEmailIds.add(newEmailId);
    if (inboxFetchJob?.mailbox === mailbox) {
        if (newEmailId) inboxFetchJob.followUp = true;
        return inboxFetchJob.promise;
    }
    if (Date.now() < inboxRetryAt) {
        clearTimeout(inboxFetchTimer);
        inboxFetchTimer = setTimeout(() => fetchEmails(), inboxRetryAt - Date.now() + 100);
        return;
    }
    inboxFetchJob?.controller.abort();
    const job = { mailbox, controller: new AbortController(), followUp: false };
    inboxFetchJob = job;
    const version = ++inboxRequestVersion;
    job.promise = (async () => {
    let timeout;
    try {
        await window.CTMBrowser.ensure();
        if (currentEmail !== mailbox || inboxFetchJob !== job) return;
        timeout = setTimeout(() => job.controller.abort(), 10000);
        const response = await browserFetch(buildApiUrl(`/api/emails?email=${encodeURIComponent(mailbox)}`), { signal: job.controller.signal });
        if (response.status === 429 || response.status === 503) {
            const seconds = Math.min(300, Math.max(5, Number(response.headers.get('Retry-After')) || 5));
            inboxRetryAt = Date.now() + seconds*1000;
            throw new Error('Please retry shortly');
        }
        const data = await response.json();
        if (mailbox !== currentEmail || version !== inboxRequestVersion) return;

        if (!response.ok || !data.success) {
            if (response.status === 410 && handleStaleEmail()) return;
            throw new Error(data.error || 'Failed to fetch emails');
        }

        inboxFailureCount = 0;
        inboxRetryAt = 0;
        lastInboxFetchedAt = Date.now();
        const emails = data.data.emails || [];
        // The API returns newest first, including when several events coalesce.
        const newestArrival = emails.find(email => pendingNewEmailIds.has(email.id) ||
            (inboxEmailIds !== null && !inboxEmailIds.has(email.id) && Number(email.timestamp) >= newestInboxTimestamp));
        // Deleting a row can bring older mail into the limited API result page.
        // That mail is newly visible, but is not a newly received message.
        newestInboxTimestamp = Math.max(newestInboxTimestamp, ...emails.map(email => Number(email.timestamp) || 0));
        inboxEmailIds = new Set(emails.map(email => email.id));
        emails.forEach(email => pendingNewEmailIds.delete(email.id));
        renderInbox(emails);
        if (newestArrival) {
            await toggleEmailDetail(newestArrival.id, { expandOnly: true, scroll: false });
        }
    } catch (error) {
        if (error.name !== 'AbortError' && currentEmail === mailbox) {
            inboxFailureCount++;
            inboxRetryAt = Math.max(inboxRetryAt, Date.now() + Math.min(60000, 5000 * 2 ** Math.min(inboxFailureCount - 1, 4)));
        }
    } finally {
        clearTimeout(timeout);
        if (inboxFetchJob === job) {
            inboxFetchJob = null;
            if (job.followUp || inboxFailureCount) {
                clearTimeout(inboxFetchTimer);
                if (!document.hidden) inboxFetchTimer = setTimeout(() => fetchEmails(), Math.max(250, inboxRetryAt - Date.now()));
            }
        }
    }
    })();
    return job.promise;
}

// Render Inbox
function renderInbox(emails) {
    const list = document.getElementById('emailList');
    if (!list) return;
    const existing = new Map(Array.from(list.querySelectorAll('.email-item'), item => [item.dataset.emailId, item]));
    const incomingIds = new Set((emails || []).map(email => email.id));
    for (const item of Array.from(list.children)) {
        if (!incomingIds.has(item.dataset.emailId)) {
            item._detailRequest = null;
            item.querySelectorAll('iframe').forEach(frame => frame.ctEmailResizeObserver?.disconnect());
            item.remove();
        }
    }
    if (!incomingIds.has(openedEmailId)) openedEmailId = null;

    if (!emails || emails.length === 0) {
        list.innerHTML = `
            <li class="empty-state">
                <div class="empty-icon-container">
                    <svg class="icon-svg icon-svg-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
                    </svg>
                </div>
                <h3>${window.I18N ? window.I18N.InboxEmpty : 'Inbox empty'}</h3>
                <p>${window.I18N ? window.I18N.WaitingEmail : 'Waiting...'}</p>
            </li>
        `;
        updateUnreadCount();
        return;
    }

    const template = document.createElement('template');
    template.innerHTML = emails.map(email => {
        const isRead = isEmailRead(email.id);
        const attachmentCount = Array.isArray(email.attachments) ? email.attachments.length : 0;
        return `
        <li class="email-item ${isRead ? '' : 'unread'}" data-email-id="${escapeAttr(email.id)}">
            <div class="email-content-wrapper" role="button" tabindex="0" aria-expanded="false" aria-controls="detail-${escapeAttr(email.id)}">
                <div class="unread-dot"></div>
                <div class="email-header-row">
                    <div class="sender">${escapeHtml(formatSender(email.from_address))}</div>
                    <div class="time">
                        ${formatTime(email.timestamp)}
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </div>
                </div>
                <div class="subject">${escapeHtml(email.subject || window.I18N.NoSubject)}${attachmentCount ? ` <span class="email-list-attachment-count" title="${escapeHtml(window.I18N ? window.I18N.Attachments : 'Attachments')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m20.5 11.5-7.7 7.7a6 6 0 0 1-8.5-8.5l8.2-8.2a4 4 0 0 1 5.7 5.7L10 16.4a2 2 0 0 1-2.8-2.8l7.6-7.6"/></svg>${attachmentCount}</span>` : ''}</div>
                <div class="preview">${escapeHtml(extractPreview(email.content || ''))}</div>
            </div>
            <div class="email-detail" id="detail-${escapeAttr(email.id)}" aria-hidden="true" inert>
                <div class="email-detail-content">
                    <!-- Detail content will be loaded here -->
                </div>
            </div>
        </li>
        `;
    }).join('');

    // Keep existing rows in place so refreshes do not collapse an open message,
    // reload its iframe, or discard a pending detail request.
    let cursor = list.firstElementChild;
    for (const freshItem of Array.from(template.content.children)) {
        const id = freshItem.dataset.emailId;
        const item = existing.get(id) || freshItem;
        item.classList.toggle('unread', !isEmailRead(id));
        if (item !== cursor) list.insertBefore(item, cursor);
        cursor = item.nextElementSibling;
    }

    list.querySelectorAll('.email-content-wrapper').forEach(row => {
        if (row._inboxBound) return;
        row._inboxBound = true;
        const toggle = () => toggleEmailDetail(row.closest('.email-item').dataset.emailId);
        row.addEventListener('click', toggle);
        row.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                if (!event.repeat) toggle();
            }
        });
    });

    // Update unread count after rendering
    updateUnreadCount();
}

// Extract preview text from email content
function extractPreview(content) {
    if (!content) return '';
    // Remove HTML tags and get first 100 characters
    const text = content.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    return text.length > 100 ? text.substring(0, 100) + '...' : text;
}

// Helper to get consistent avatar color from string
function getAvatarColor(str) {
    const colors = ['#8E8E93', '#FF3B30', '#FF9500', '#FFCC00', '#4CD964', '#5AC8FA', '#007AFF', '#5856D6', '#FF2D55'];
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
}

// Helper to format date like iOS Mail
function formatIOSDate(date) {
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const locale = document.documentElement.lang || 'en';
    const timeStr = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    const relativeDay = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

    if (isToday) {
        return `${relativeDay.format(0, 'day')} · ${timeStr}`;
    } else if (isYesterday) {
        return `${relativeDay.format(-1, 'day')} · ${timeStr}`;
    } else {
        return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    }
}

// Toggle Email Detail (Expandable)
async function toggleEmailDetail(id, { expandOnly = false, scroll = true } = {}) {
    const detailDiv = document.getElementById(`detail-${id}`);
    const emailItem = detailDiv?.closest('.email-item');
    const mailbox = currentEmail;

    if (!emailItem || !detailDiv) return;

    // If already expanded, collapse it
    if (emailItem.classList.contains('expanded')) {
        if (expandOnly) return;
        if (openedEmailId === id) openedEmailId = null;
        emailItem.classList.remove('expanded');
        emailItem._detailRequest = null;
        emailItem.querySelector('.email-content-wrapper').setAttribute('aria-expanded', 'false');
        detailDiv.inert = true;
        detailDiv.setAttribute('aria-hidden', 'true');
        // Clear content after animation
        setTimeout(() => {
            if (!emailItem.classList.contains('expanded')) detailDiv.querySelector('.email-detail-content').innerHTML = '';
        }, 300);
        return;
    }

    // Collapse any other expanded emails immediately
    document.querySelectorAll('.email-item.expanded').forEach(item => {
        item.classList.remove('expanded');
        item._detailRequest = null;
        item.querySelector('.email-content-wrapper').setAttribute('aria-expanded', 'false');
        const region = item.querySelector('.email-detail');
        if (region) {
            region.inert = true;
            region.setAttribute('aria-hidden', 'true');
        }
        const otherDetail = item.querySelector('.email-detail-content');
        if (otherDetail) {
            setTimeout(() => {
                if (!item.classList.contains('expanded')) otherDetail.innerHTML = '';
            }, 300);
        }
    });

    // Mark as read and update UI immediately
    markEmailAsRead(id);
    emailItem.classList.remove('unread');
    updateUnreadCount();

    // Expand this email immediately with loading state
    openedEmailId = id;
    emailItem.classList.add('expanded');
    emailItem.querySelector('.email-content-wrapper').setAttribute('aria-expanded', 'true');
    detailDiv.inert = false;
    detailDiv.setAttribute('aria-hidden', 'false');
    detailDiv.setAttribute('aria-busy', 'true');
    const request = Symbol('email-detail');
    emailItem._detailRequest = request;

    // Show loading spinner
    detailDiv.querySelector('.email-detail-content').innerHTML = `
        <div class="email-detail-loading">
            <div class="email-detail-spinner"></div>
        </div>
    `;

    // Load email content asynchronously
    try {
        const response = await browserFetch(buildApiUrl(`/api/email/${id}`));
        const data = await response.json();
        if (!response.ok || !data.success || !data.data) {
            throw new Error(tr('EmailContentFailed', 'Unable to load this email. Please try again.'));
        }
        if (!emailItem.isConnected || mailbox !== currentEmail || emailItem._detailRequest !== request) return;

        if (data.success) {
            const email = data.data;
            openedEmailId = id;

            // Extract name and initials
            const from = email.from_address || '';
            const nameMatch = from.match(/^([^<]+)/);
            const name = nameMatch ? nameMatch[1].trim().replace(/"/g, '') : from;
            const initials = name.charAt(0).toUpperCase();

            // Format date
            const date = new Date(email.timestamp * 1000);
            const timeStr = formatIOSDate(date);
            const attachmentsHTML = window.CleanTempMailEmailContent.buildAttachmentList(
                email.attachments,
                attachment => buildApiUrl(`/api/email/${encodeURIComponent(id)}/attachment/${encodeURIComponent(attachment.id)}`),
                {
                    title: window.I18N ? window.I18N.Attachments : 'Attachments',
                    download: window.I18N ? window.I18N.AttachmentDownload : 'Download attachment'
                }
            );

            // Build detail HTML
            const detailHTML = `
                <div class="email-detail-header">
                    <div class="email-detail-subject">${escapeHtml(email.subject || window.I18N.NoSubject)}</div>
                    <div class="email-detail-meta">
                        <div class="email-detail-avatar" style="background-color: ${getAvatarColor(name)}">
                            ${escapeHtml(initials)}
                        </div>
                        <div class="email-detail-sender-info">
                            <div class="email-detail-from">${escapeHtml(name)}</div>
                            <div class="email-detail-to">${escapeHtml(window.I18N.To)}: ${escapeHtml(mailbox)}</div>
                            <div class="email-detail-time">${timeStr}</div>
                        </div>
                        <div class="email-detail-actions">
                            <button class="email-detail-action-btn delete" onclick="deleteEmailExpanded(event, '${id}')" title="${escapeHtml(window.I18N.Delete)}">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <polyline points="3 6 5 6 21 6"></polyline>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
                ${attachmentsHTML}
                <div class="email-detail-body">
                    <iframe id="emailFrame-${id}" title="${escapeHtml(window.I18N.EmailContent)}" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
                </div>
            `;

            // Check if still expanded (user might have closed it)
            if (emailItem.classList.contains('expanded')) {
                detailDiv.querySelector('.email-detail-content').innerHTML = detailHTML;
                detailDiv.setAttribute('aria-busy', 'false');

                // Render untrusted email HTML inside a sandboxed iframe.
                requestAnimationFrame(() => {
                    if (!emailItem.isConnected || emailItem._detailRequest !== request) return;
                    const iframe = emailItem.querySelector('iframe');
                    if (!iframe) return;

                    // Adjust iframe height after content loads
                    iframe.onload = function () {
                        requestAnimationFrame(() => {
                            try {
                                const iframeDoc = iframe.contentWindow.document;
                                const syncFrameHeight = () => {
                                    iframe.style.height = '0px';
                                    const height = Math.max(
                                        iframeDoc.body ? iframeDoc.body.scrollHeight : 0,
                                        iframeDoc.documentElement ? iframeDoc.documentElement.scrollHeight : 0
                                    );
                                    iframe.style.height = Math.max(Math.ceil(height), 96) + 'px';
                                };

                                syncFrameHeight();

                                // Re-adjust height when images load
                                const images = iframeDoc.querySelectorAll('img');
                                images.forEach(img => {
                                    img.addEventListener('load', () => {
                                        requestAnimationFrame(syncFrameHeight);
                                    });
                                });

                                if ('ResizeObserver' in window && iframeDoc.body) {
                                    const resizeObserver = new ResizeObserver(() => requestAnimationFrame(syncFrameHeight));
                                    resizeObserver.observe(iframeDoc.body);
                                    iframe.ctEmailResizeObserver = resizeObserver;
                                }
                            } catch (e) {
                                iframe.style.height = '12rem';
                            }
                        });
                    };

                    window.CleanTempMailEmailContent.mount(iframe, email, tr);
                });

                const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                if (scroll) emailItem.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
            }
        }
    } catch (error) {
        console.error('Failed to load email:', error);
        if (emailItem.classList.contains('expanded') && emailItem._detailRequest === request) {
            detailDiv.setAttribute('aria-busy', 'false');
            detailDiv.querySelector('.email-detail-content').innerHTML = '<div class="email-detail-error" role="alert">' + escapeHtml(tr('EmailContentFailed', 'Unable to load this email. Please try again.')) + '</div>';
        }
    }
}

// Delete email from expanded view
async function deleteEmailExpanded(event, id) {
    event.stopPropagation();
    if (!confirm(window.I18N ? window.I18N.ConfirmDelete : 'Delete?')) return;
    if (await deleteEmailById(id)) {
        if (openedEmailId === id) {
            openedEmailId = null;
        }
        await fetchEmails();
    }
}

// SSE Connection
async function connectSSE() {
    clearTimeout(sseReconnectTimer);
    const generation = ++sseGeneration;
    // Close existing connection
    if (eventSource) {
        eventSource.close();
        eventSource = null;
    }

    if (!currentEmail) return;
    const mailbox = currentEmail;

    // Set initial disconnected status
    updateConnectionStatus(false);

    const sseUrl = buildApiUrl(`/api/events?email=${encodeURIComponent(currentEmail)}`);
    // console.log('SSE: Connecting to', sseUrl);

    try {
        await window.CTMBrowser.ensure();
        if (generation !== sseGeneration || currentEmail !== mailbox) return;
        const source = new EventSource(sseUrl, { withCredentials: true });
        eventSource = source;

        eventSource.onopen = (e) => {
            if (eventSource !== source || currentEmail !== mailbox) return;
            // console.log('SSE: Connection opened successfully', e);
            updateConnectionStatus(true);
            sseFailureCount = 0;
            startPeriodicCheck(); // Also recover an expired/deleted or missed message.
            if (Date.now() - lastInboxFetchedAt > 3000) fetchEmails();
        };

        eventSource.addEventListener('connected', (e) => {
            // console.log('SSE: Connected event received', e.data);
        });

        eventSource.addEventListener('new-email', (e) => {
            if (eventSource !== source || currentEmail !== mailbox) return;
            // console.log('SSE: New email event received', e.data);
            const notification = JSON.parse(e.data);

            // Fetch emails to update the list
            fetchEmails({ newEmailId: notification.id });

            // Update unread count in title
            updateUnreadCount();

            // Show desktop notification if enabled
            if (notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
                const notifTitle = window.I18N ? window.I18N.NewEmailTitle : 'New Email';
                const fromText = `${window.I18N ? window.I18N.From : 'From'}: ${formatSender(notification.from_address)}`;
                const subjectText = `${window.I18N ? window.I18N.Subject : 'Subject'}: ${notification.subject || window.I18N.NoSubject}`;
                const previewText = notification.preview ? `\n${notification.preview}` : '';
                const notifBody = fromText + '\n' + subjectText + previewText;

                const desktopNotif = new Notification(notifTitle, {
                    body: notifBody,
                    icon: '/static/img/icon-192.png',
                    tag: 'new-email-' + notification.id
                });

                // Click notification to open email
                desktopNotif.onclick = function () {
                    window.focus();
                    if (notification.id && currentEmail === mailbox) {
                        toggleEmailDetail(notification.id, { expandOnly: true });
                    }
                    desktopNotif.close();
                };
            }
        });

        eventSource.addEventListener('ping', (e) => {
            // console.log('SSE: Ping received');
        });

        eventSource.addEventListener('message', (e) => {
            // console.log('SSE: Generic message received', e.data);
        });

        eventSource.onerror = (e) => {
            if (eventSource !== source || currentEmail !== mailbox) return;
            // console.error('SSE: Connection error', e);
            // console.log('SSE: ReadyState:', eventSource ? eventSource.readyState : 'null');
            // console.log('SSE: URL:', eventSource ? eventSource.url : 'null');
            updateConnectionStatus(false);

            // Check if this is a CloudFlare timeout (524) or connection issue
            // EventSource doesn't expose HTTP status, but we can detect repeated failures

            // Close and cleanup
            if (eventSource) {
                eventSource.close();
                eventSource = null;
            }

            // Start periodic check as fallback
            startPeriodicCheck();

            sseFailureCount++;
            // Back off with jitter so reconnects cannot stampede the server.
            // console.log('SSE: Will attempt to reconnect in 5 seconds...');
            sseReconnectTimer = setTimeout(() => {
                if (generation === sseGeneration && currentEmail === mailbox && !eventSource) {
                    // console.log('SSE: Attempting to reconnect...');
                    connectSSE();
                }
            }, Math.min(120000, 5000 * 2 ** Math.min(sseFailureCount - 1, 5)) + Math.random()*2000);
        };
    } catch (error) {
        if (generation !== sseGeneration || currentEmail !== mailbox) return;
        updateConnectionStatus(false);
        startPeriodicCheck();
        sseFailureCount++;
        sseReconnectTimer = setTimeout(() => {
            if (generation === sseGeneration && currentEmail === mailbox && !eventSource && !document.hidden) connectSSE();
        }, Math.min(120000, 5000 * 2 ** Math.min(sseFailureCount - 1, 5)) + Math.random()*2000);
    }
}

// Periodic Check for Expired Emails
function startPeriodicCheck() {
    // Clear any existing interval
    stopPeriodicCheck();

    if (!currentEmail || document.hidden) return;

    // console.log('Starting periodic check for expired emails (every 60s)');
    periodicCheckInterval = setInterval(() => {
        // Silently refresh email list to detect expired/deleted emails
        fetchEmails();
    }, PERIODIC_CHECK_INTERVAL);
}

function stopPeriodicCheck() {
    if (periodicCheckInterval) {
        clearInterval(periodicCheckInterval);
        periodicCheckInterval = null;
        // console.log('Stopped periodic check');
    }
}

function updateConnectionStatus(connected) {
    const statusEl = document.getElementById('connectionStatus');
    if (statusEl) {
        if (connected) {
            statusEl.className = 'connection-status connected';
            statusEl.title = window.I18N.ConnectionConnected;
        } else {
            statusEl.className = 'connection-status disconnected';
            statusEl.title = window.I18N.ConnectionReconnecting;
        }
    }
}

// Update unread count in page title
function updateUnreadCount() {
    const emailItems = document.querySelectorAll('.email-item.unread');
    const unreadCount = emailItems.length;
    const baseTitle = (window.I18N && window.I18N.Title) ? window.I18N.Title : (BASE_TITLE || 'CleanTempMail');

    // Only show unread count, don't include email address for SEO
    if (unreadCount > 0) {
        document.title = `(${unreadCount}) ${baseTitle}`;
    } else {
        document.title = baseTitle;
    }
}

// Auto Refresh Logic (Manual Refresh Only)
async function refreshInbox() {
    const refreshBtn = document.querySelector('.refresh-btn');
    if (refreshBtn?.disabled) return;
    if (refreshBtn) {
        refreshBtn.disabled = true;
        refreshBtn.classList.add('spinning');
    }
    try {
        await fetchEmails();
    } finally {
        if (refreshBtn) {
            refreshBtn.disabled = false;
            refreshBtn.classList.remove('spinning');
        }
    }
}

function handleStaleEmail() {
    if (staleEmailReset) return false;
    staleEmailReset = true;
    resetStoredEmail(true);
    generateNewEmail();
    return true;
}

function resetStoredEmail(auto = false) {
    localStorage.removeItem('cleantempmail_address');
    currentEmail = '';
    resetInboxTracking();
    updateAddressActions();
    history.replaceState({}, '', '/');
    const display = document.getElementById('emailDisplay');
    if (display) display.innerText = window.I18N ? window.I18N.Generating : 'Generating...';
    renderInbox([]);
    if (!auto) {
        staleEmailReset = false;
    }
}

function forceResetSession() {
    staleEmailReset = false;
    resetStoredEmail();
    generateNewEmail();
}

async function deleteEmailById(id) {
    try {
        const response = await browserFetch(buildApiUrl(`/api/email/${id}`), { method: 'DELETE' });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || (window.I18N ? window.I18N.OpFailed : 'Failed'));
        }
        return true;
    } catch (error) {
        showToast(formatErrorMessage(error, window.I18N ? window.I18N.OpFailed : 'Failed'), 'error');
        return false;
    }
}

async function clearInbox() {
    if (!currentEmail) {
        showToast(window.I18N ? window.I18N.NeedEmail : 'Need email', 'warning');
        return;
    }
    const confirmMsg = window.I18N ? window.I18N.ConfirmClear.replace('%s', currentEmail) : `Clear ${currentEmail}?`;
    if (!confirm(confirmMsg)) return;

    try {
        const response = await browserFetch(buildApiUrl(`/api/emails/clear?email=${encodeURIComponent(currentEmail)}`), {
            method: 'DELETE'
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || (window.I18N ? window.I18N.OpFailed : 'Failed'));
        }
        await fetchEmails();
    } catch (error) {
        showToast(formatErrorMessage(error, window.I18N ? window.I18N.OpFailed : 'Failed'), 'error');
    }
}

// Helpers
function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeAttr(text) {
    return escapeHtml(text);
}

function formatSender(from) {
    // Extract name if present "Name <email>"
    const match = from.match(/^"?([^"<]+)"?\s*<.*>$/);
    return match ? match[1] : from;
}

function formatTime(timestamp) {
    const date = new Date(timestamp * 1000);
    const now = new Date();

    if (date.toDateString() === now.toDateString()) {
        return date.toLocaleTimeString(document.documentElement.lang || 'en', { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString(document.documentElement.lang || 'en', { month: 'short', day: 'numeric' });
}

function formatErrorMessage(error, fallback) {
    // Handle null/undefined
    if (!error) return fallback;

    // Handle string errors
    if (typeof error === 'string') return error;

    // Handle Error objects with message property
    if (error.message && typeof error.message === 'string') return error.message;

    // Handle response data objects with error property (from API)
    if (error.error && typeof error.error === 'string') return error.error;

    // Handle nested data.error structure
    if (error.data && error.data.error && typeof error.data.error === 'string') {
        return error.data.error;
    }

    // Last resort: try to stringify, but avoid [object Object]
    if (typeof error === 'object') {
        try {
            const stringified = JSON.stringify(error);
            // Only return stringified version if it's not just {}
            if (stringified && stringified !== '{}' && stringified !== '[]') {
                return stringified;
            }
        } catch (e) {
            // JSON.stringify failed, fall through
        }
    }

    // Final fallback
    return fallback || 'An unknown error occurred';
}

function buildApiUrl(path) {
    if (!path.startsWith('/')) {
        path = `/${path}`;
    }
    return API_BASE ? `${API_BASE}${path}` : path;
}

// Load and display domain count in footer
async function loadDomainCount() {
    try {
        const response = await fetch(buildApiUrl('/api/stats'));
        const data = await response.json();
        if (data.success && data.data) {
            const count = data.data.active_domains || 0;
            const countEl = document.getElementById('domainCount');
            if (countEl) {
                countEl.textContent = count;
            }
        }
    } catch (error) {
        console.error('Failed to load domain count:', error);
    }
}

// Password Generator Logic
function generatePassword() {
    const lengthEl = document.getElementById('pwdLength');
    const displayEl = document.getElementById('passwordDisplay');
    if (!lengthEl || !displayEl) return;

    const length = parseInt(lengthEl.value, 10);
    const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+~`|}{[]:;?><,./-=";
    let retVal = "";
    for (let i = 0, n = charset.length; i < length; ++i) {
        retVal += charset.charAt(Math.floor(Math.random() * n));
    }
    displayEl.textContent = retVal;
}

function updatePwdLength(val) {
    const label = document.getElementById('pwdLengthVal');
    if (label) label.textContent = val;
    generatePassword();
}

async function copyPassword() {
    const displayEl = document.getElementById('passwordDisplay');
    if (!displayEl) return;
    const password = displayEl.textContent;

    if (!password) return;
    try {
        await writeClipboardText(password);
        showCopyFeedback(tr('Copied', 'Copied'), 'pwdCopyFeedback');
    } catch (error) {
        showCopyError(error);
    }
}

// Random English Name Generator
// First names (synced with backend email generator)
const FIRST_NAMES = [
    // Male names
    'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph', 'Thomas', 'Charles',
    'Christopher', 'Daniel', 'Matthew', 'Anthony', 'Mark', 'Donald', 'Steven', 'Paul', 'Andrew', 'Joshua',
    'Kenneth', 'Kevin', 'Brian', 'George', 'Timothy', 'Ronald', 'Edward', 'Jason', 'Jeffrey', 'Ryan',
    'Jacob', 'Gary', 'Nicholas', 'Eric', 'Jonathan', 'Stephen', 'Larry', 'Justin', 'Scott', 'Brandon',
    'Benjamin', 'Samuel', 'Raymond', 'Gregory', 'Frank', 'Alexander', 'Patrick', 'Jack', 'Dennis', 'Jerry',
    'Tyler', 'Aaron', 'Jose', 'Adam', 'Nathan', 'Henry', 'Douglas', 'Zachary', 'Peter', 'Kyle',
    'Noah', 'Ethan', 'Jeremy', 'Walter', 'Christian', 'Keith', 'Roger', 'Terry', 'Austin', 'Sean',
    'Gerald', 'Carl', 'Dylan', 'Harold', 'Jordan', 'Jesse', 'Bryan', 'Lawrence', 'Arthur', 'Gabriel',
    'Bruce', 'Logan', 'Albert', 'Willie', 'Alan', 'Eugene', 'Russell', 'Vincent', 'Philip', 'Bobby',
    'Johnny', 'Bradley', 'Roy', 'Ralph', 'Randy', 'Howard', 'Carlos', 'Louis', 'Martin', 'Craig',
    'Stanley', 'Leonard', 'Marcus', 'Theodore', 'Clifford', 'Miguel', 'Oscar', 'Jay', 'Jim', 'Todd',
    'Shane', 'Barry', 'Vernon', 'Jerome', 'Leo', 'Alex', 'Floyd', 'Dean', 'Gordon', 'Derrick',
    'Glen', 'Travis', 'Curtis', 'Ernest', 'Wesley', 'Mario', 'Eddie', 'Troy', 'Wade', 'Ricky',
    'Liam', 'Mason', 'Lucas', 'Oliver', 'Elijah', 'Aiden', 'Carter', 'Luke', 'Owen', 'Isaac',
    'Max', 'Leo', 'Ian', 'Miles', 'Blake', 'Cole', 'Chase', 'Parker', 'Sawyer', 'Lincoln',
    // Female names
    'Mary', 'Patricia', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Jessica', 'Sarah', 'Karen',
    'Lisa', 'Nancy', 'Betty', 'Margaret', 'Sandra', 'Ashley', 'Kimberly', 'Emily', 'Donna', 'Michelle',
    'Dorothy', 'Carol', 'Amanda', 'Melissa', 'Deborah', 'Stephanie', 'Rebecca', 'Sharon', 'Laura', 'Cynthia',
    'Kathleen', 'Amy', 'Angela', 'Shirley', 'Anna', 'Brenda', 'Pamela', 'Emma', 'Nicole', 'Helen',
    'Samantha', 'Katherine', 'Christine', 'Debra', 'Rachel', 'Carolyn', 'Janet', 'Catherine', 'Maria', 'Heather',
    'Diane', 'Ruth', 'Julie', 'Olivia', 'Joyce', 'Virginia', 'Victoria', 'Kelly', 'Lauren', 'Christina',
    'Joan', 'Evelyn', 'Judith', 'Megan', 'Andrea', 'Cheryl', 'Hannah', 'Jacqueline', 'Martha', 'Gloria',
    'Teresa', 'Ann', 'Sara', 'Madison', 'Frances', 'Kathryn', 'Janice', 'Jean', 'Abigail', 'Alice',
    'Judy', 'Sophia', 'Grace', 'Denise', 'Amber', 'Doris', 'Marilyn', 'Danielle', 'Beverly', 'Isabella',
    'Theresa', 'Diana', 'Natalie', 'Brittany', 'Charlotte', 'Marie', 'Kayla', 'Alexis', 'Lori', 'Ava',
    'Mia', 'Chloe', 'Ella', 'Riley', 'Aria', 'Zoey', 'Lily', 'Layla', 'Aubrey', 'Scarlett',
    'Zoe', 'Penelope', 'Nora', 'Stella', 'Leah', 'Hazel', 'Violet', 'Aurora', 'Savannah', 'Audrey',
    'Brooklyn', 'Bella', 'Claire', 'Skylar', 'Lucy', 'Paisley', 'Anna', 'Caroline', 'Nova', 'Genesis',
    'Emilia', 'Kennedy', 'Maya', 'Willow', 'Kinsley', 'Naomi', 'Aaliyah', 'Elena', 'Sarah', 'Ariana',
    'Allison', 'Gabriella', 'Alice', 'Madelyn', 'Cora', 'Ruby', 'Eva', 'Serenity', 'Autumn', 'Adeline'
];

// Last names (synced with backend email generator)
const LAST_NAMES = [
    'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez',
    'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin',
    'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson',
    'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores',
    'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Mitchell', 'Carter', 'Roberts',
    'Gomez', 'Phillips', 'Evans', 'Turner', 'Diaz', 'Parker', 'Cruz', 'Edwards', 'Collins', 'Reyes',
    'Stewart', 'Morris', 'Morales', 'Murphy', 'Cook', 'Rogers', 'Gutierrez', 'Ortiz', 'Morgan', 'Cooper',
    'Peterson', 'Bailey', 'Reed', 'Kelly', 'Howard', 'Ramos', 'Kim', 'Cox', 'Ward', 'Richardson',
    'Watson', 'Brooks', 'Chavez', 'Wood', 'James', 'Bennett', 'Gray', 'Mendoza', 'Ruiz', 'Hughes',
    'Price', 'Alvarez', 'Castillo', 'Sanders', 'Patel', 'Myers', 'Long', 'Ross', 'Foster', 'Jimenez',
    'Powell', 'Jenkins', 'Perry', 'Russell', 'Sullivan', 'Bell', 'Coleman', 'Butler', 'Henderson', 'Barnes',
    'Fisher', 'Vasquez', 'Simmons', 'Graham', 'Reynolds', 'Hamilton', 'Ford', 'West', 'Jordan', 'Owens',
    'Murray', 'Freeman', 'Wells', 'Webb', 'Simpson', 'Stevens', 'Tucker', 'Porter', 'Hunter', 'Hicks',
    'Crawford', 'Henry', 'Boyd', 'Mason', 'Kennedy', 'Warren', 'Dixon', 'Burns', 'Gordon', 'Shaw',
    'Holmes', 'Rice', 'Robertson', 'Hunt', 'Black', 'Daniels', 'Palmer', 'Mills', 'Nichols', 'Grant',
    'Knight', 'Ferguson', 'Rose', 'Stone', 'Hawkins', 'Dunn', 'Perkins', 'Hudson', 'Spencer', 'Gardner',
    'Stephens', 'Payne', 'Pierce', 'Berry', 'Matthews', 'Arnold', 'Wagner', 'Willis', 'Ray', 'Watkins',
    'Olson', 'Carroll', 'Duncan', 'Snyder', 'Hart', 'Cunningham', 'Bradley', 'Lane', 'Andrews', 'Harper',
    'Fox', 'Riley', 'Armstrong', 'Carpenter', 'Weaver', 'Greene', 'Lawrence', 'Elliott', 'Sims', 'Austin',
    'Peters', 'Kelley', 'Franklin', 'Lawson', 'Fields', 'Gutierrez', 'Ryan', 'Schmidt', 'Carr', 'Vasquez'
];

function generateRandomName() {
    const nameEl = document.getElementById('randomName');
    if (!nameEl) return;

    const firstName = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
    const lastName = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
    const fullName = firstName + ' ' + lastName;

    nameEl.textContent = fullName;
    return fullName;
}

async function copyRandomName() {
    const nameEl = document.getElementById('randomName');
    if (!nameEl) return;
    const name = nameEl.textContent;

    if (!name) return;
    try {
        await writeClipboardText(name);
        showCopyFeedback(tr('Copied', 'Copied'), 'nameCopyFeedback');
    } catch (error) {
        showCopyError(error);
    }
}

// Call on DOM ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        loadDomainCount();
        generatePassword(); // Init password generator
        generateRandomName(); // Init name generator
    });
} else {
    loadDomainCount();
    generatePassword(); // Init password generator
    generateRandomName(); // Init name generator
}


// Subdomain selection shares the inbox address rather than storing a second,
// potentially contradictory setting. A root inbox always restores the switch off.
let subdomainCapabilities = [];
let subdomainDraft = '';
let subdomainDraftAddress = '';
let subdomainDraftRoot = '';
const readableSubdomains = ['mail', 'email', 'inbox', 'webmail', 'contact', 'hello', 'post', 'reply', 'news', 'alerts'];
function currentSubdomainCapability() {
    const domain = currentDomainFromEmail();
    return subdomainCapabilities.find(cap => cap.domain === domain || cap.children?.includes(domain)
        || (cap.wildcard && domain.endsWith('.' + cap.domain)));
}
function updateSubdomainApplyButton() {
    const button = document.getElementById('subdomainApply');
    if (!button) return;
    const cap = currentSubdomainCapability();
    const domain = currentDomainFromEmail();
    if (!cap || domain === cap.domain) { button.hidden = true; return; }
    const field = document.getElementById(cap.wildcard ? 'subdomainPrefix' : 'subdomainChoices');
    subdomainDraft = field.value;
    const label = subdomainDraft.trim().toLowerCase();
    const applied = domain.slice(0, -(cap.domain.length + 1));
    button.hidden = label === applied;
    button.disabled = Boolean(addressGeneration) || !label;
}
function applyEditedSubdomain() {
    const button = document.getElementById('subdomainApply');
    if (!button || button.hidden || button.disabled) return;
    return applySubdomain();
}
function updateSubdomainControls() {
    const panel = document.getElementById('subdomainControls');
    if (!panel) return;
    const cap = currentSubdomainCapability();
    panel.hidden = !cap;
    updateMailboxModeSummary();
    if (!cap) { updateSubdomainApplyButton(); return; }
    const domain = currentDomainFromEmail();
    const enabled = domain !== cap.domain;
    const toggle = document.getElementById('useSubdomain');
    toggle.checked = enabled;
    toggle.disabled = Boolean(addressGeneration) || (!cap.wildcard && !cap.children?.length);
    document.getElementById('subdomainRoot').textContent = cap.wildcard ? '*.' + cap.domain : cap.domain;
    document.getElementById('subdomainFields').hidden = !enabled;
    const input = document.getElementById('subdomainPrefix');
    const select = document.getElementById('subdomainChoices');
    input.hidden = !cap.wildcard; select.hidden = Boolean(cap.wildcard);
    // Refreshes and failed requests retain edits; a different inbox restores
    // the prefix actually applied to that address.
    if (subdomainDraftAddress !== currentEmail || subdomainDraftRoot !== cap.domain) {
        if (enabled) subdomainDraft = domain.slice(0, -(cap.domain.length + 1));
        subdomainDraftAddress = currentEmail;
        subdomainDraftRoot = cap.domain;
    }
    input.value = subdomainDraft;
    select.replaceChildren(...(cap.children || []).map(name => {
        const option = document.createElement('option'); option.value = name.slice(0, -(cap.domain.length + 1)); option.textContent = name; return option;
    }));
    select.value = subdomainDraft;
    updateSubdomainApplyButton();
}
function randomSubdomain(cap) {
    const all = cap.wildcard ? readableSubdomains : (cap.children || []).map(name => name.slice(0, -(cap.domain.length + 1)));
    const alternatives = all.filter(label => label !== subdomainDraft);
    const options = alternatives.length ? alternatives : all;
    return options[Math.floor(Math.random() * options.length)] || '';
}
async function applySubdomain(enabled = true, random = false) {
    if (addressGeneration) return;
    const cap = currentSubdomainCapability(); if (!cap) return;
    const label = random ? randomSubdomain(cap) : cap.wildcard ? document.getElementById('subdomainPrefix').value.trim().toLowerCase() : document.getElementById('subdomainChoices').value;
    if (!random) subdomainDraft = label;
    const choice = label || randomSubdomain(cap);
    if (enabled && !choice) { updateSubdomainControls(); return; }
    const domain = enabled ? choice + '.' + cap.domain : cap.domain;
    try {
        await requestNewAddress({ prefix: currentEmail.split('@')[0], domain }, () => applySubdomain(enabled, random), undefined, false);
    } catch { /* The shared generation feedback offers a retry without changing the current inbox. */ }
    finally { updateSubdomainControls(); }
}
