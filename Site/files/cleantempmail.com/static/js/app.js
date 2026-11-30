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
const DOMAIN_LOCK_KEY = 'cleantempmail_locked_domain';
const DOMAIN_RECENT_KEY = 'cleantempmail_recent_domains';
const DOMAIN_FAVORITES_KEY = 'cleantempmail_favorite_domains';
const DOMAIN_LIST_LIMIT = 50;
let availableDomains = [];
let domainsLoaded = false;
let activeDomainTab = 'popular';
let domainSearchTimer = null;

// Read emails tracking
let readEmails = new Set();

// Navbar scroll effect - optimized with throttle
let scrollTimeout;
let lastScrollPos = 0;
window.addEventListener('scroll', () => {
    const currentScroll = window.pageYOffset;

    // Skip if scroll position hasn't changed significantly
    if (Math.abs(currentScroll - lastScrollPos) < 10) {
        return;
    }

    if (!scrollTimeout) {
        scrollTimeout = setTimeout(() => {
            const navbar = document.querySelector('.navbar');

            if (currentScroll > 50) {
                navbar.classList.add('scrolled');
            } else {
                navbar.classList.remove('scrolled');
            }

            lastScrollPos = currentScroll;
            scrollTimeout = null;
        }, 150); // Increased throttle to 150ms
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
}

function useHistoryEmail(email) {
    if (!email) return;
    setEmail(email);
    fetchEmails();
    connectSSE();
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
    const normalized = normalizeDomain(domain);
    const favorites = loadFavoriteDomains();
    const next = favorites.includes(normalized)
        ? favorites.filter(item => item !== normalized)
        : [normalized, ...favorites];
    saveDomainList(DOMAIN_FAVORITES_KEY, next, 50);
    renderDomainPicker();
}

function updateDomainControls() {
    const label = document.getElementById('currentDomainLabel');
    const tools = document.querySelector('.email-domain-tools');
    const locked = getLockedDomain();
    const currentDomain = currentDomainFromEmail();
    const displayDomain = locked || currentDomain;

    if (label) {
        label.textContent = displayDomain ? '@' + displayDomain : '@...';
    }
    if (tools) {
        tools.classList.toggle('locked', Boolean(locked));
    }
}

function initDomainPicker() {
    const overlay = document.getElementById('domainPickerOverlay');
    const search = document.getElementById('domainSearchInput');
    const tabs = document.getElementById('domainTabs');

    if (overlay) {
        overlay.addEventListener('click', event => {
            if (event.target === overlay) closeDomainPicker();
        });
    }

    if (search) {
        search.addEventListener('input', () => {
            clearTimeout(domainSearchTimer);
            domainSearchTimer = setTimeout(() => {
                activeDomainTab = search.value.trim() ? 'all' : activeDomainTab;
                updateDomainTabs();
                renderDomainPicker();
            }, 80);
        });
    }

    if (tabs) {
        tabs.addEventListener('click', event => {
            const button = event.target.closest('.domain-tab');
            if (!button) return;
            activeDomainTab = button.dataset.tab || 'popular';
            updateDomainTabs();
            renderDomainPicker();
        });
    }

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && overlay && overlay.classList.contains('active')) {
            closeDomainPicker();
        }
    });

    const params = new URLSearchParams(window.location.search);
    const requestedDomain = normalizeDomain(params.get('domain'));
    if (requestedDomain) {
        setLockedDomain(requestedDomain);
    }
    updateDomainControls();
}

async function loadDomainsIfNeeded() {
    if (domainsLoaded) return;
    const status = document.getElementById('domainPickerStatus');
    if (status) status.textContent = tr('DomainPickerLoading', 'Loading domains...');

    const response = await fetch(buildApiUrl('/api/domains?limit=2000'), { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to load domains');
    }
    const payload = data.data || {};
    availableDomains = Array.isArray(payload.domains) ? payload.domains.map(normalizeDomain).filter(Boolean) : [];
    domainsLoaded = true;
}

async function openDomainPicker(event) {
    if (event) event.stopPropagation();
    const overlay = document.getElementById('domainPickerOverlay');
    const search = document.getElementById('domainSearchInput');
    if (!overlay) return;

    overlay.classList.add('active');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (search) {
        search.value = '';
        setTimeout(() => search.focus(), 80);
    }

    try {
        await loadDomainsIfNeeded();
        renderDomainPicker();
    } catch (error) {
        const status = document.getElementById('domainPickerStatus');
        const list = document.getElementById('domainPickerList');
        if (status) status.textContent = error.message;
        if (list) list.innerHTML = `<div class="domain-picker-empty">${escapeHtml(tr('DomainPickerLoadFailed', 'Failed to load domains'))}</div>`;
    }
}

function closeDomainPicker() {
    const overlay = document.getElementById('domainPickerOverlay');
    if (!overlay) return;
    overlay.classList.remove('active');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

function updateDomainTabs() {
    document.querySelectorAll('.domain-tab').forEach(button => {
        button.classList.toggle('active', button.dataset.tab === activeDomainTab);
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
        } else if (activeDomainTab === 'popular') {
            source = availableDomains.slice(0, 24);
        }
    }

    const filtered = q ? source.filter(domain => domain.toLowerCase().includes(q)) : source;
    return filtered.filter(domain => availableDomains.includes(domain));
}

function renderDomainPicker() {
    const list = document.getElementById('domainPickerList');
    const status = document.getElementById('domainPickerStatus');
    if (!list || !status) return;

    updateDomainTabs();
    const domains = getDomainsForActiveTab();
    const limited = domains.slice(0, DOMAIN_LIST_LIMIT);
    const locked = getLockedDomain();
    const q = (document.getElementById('domainSearchInput')?.value || '').trim();

    status.textContent = domains.length
        ? formatDomainCount(domains.length, limited.length)
        : (q ? tr('DomainPickerNoMatch', 'No matching domains') : tr('DomainPickerNoSection', 'No domains in this section'));

    if (!limited.length) {
        list.innerHTML = `<div class="domain-picker-empty">${escapeHtml(tr('DomainPickerNoFound', 'No domains found'))}</div>`;
        return;
    }

    list.innerHTML = limited.map(domain => {
        const favorite = isFavoriteDomain(domain);
        const selected = locked === domain;
        return `
            <div class="domain-option${selected ? ' active' : ''}">
                <button type="button" class="domain-select-btn" onclick="selectDomain('${escapeAttr(domain)}')">
                    <span class="domain-option-name">@${escapeHtml(domain)}</span>
                    <span class="domain-option-meta">${selected ? escapeHtml(tr('DomainPickerLocked', 'Locked')) : escapeHtml(tr('DomainPickerAvailable', 'Available'))}</span>
                </button>
                <button type="button" class="domain-favorite-btn${favorite ? ' active' : ''}" onclick="toggleFavoriteDomain(event, '${escapeAttr(domain)}')" title="${favorite ? escapeAttr(tr('DomainPickerRemoveFavorite', 'Remove favorite')) : escapeAttr(tr('DomainPickerAddFavorite', 'Add favorite'))}" aria-label="${favorite ? escapeAttr(tr('DomainPickerRemoveFavorite', 'Remove favorite')) : escapeAttr(tr('DomainPickerAddFavorite', 'Add favorite'))}">${favorite ? '★' : '☆'}</button>
            </div>
        `;
    }).join('');
}

function formatDomainCount(count, shown) {
    if (count > shown) {
        return trCount('DomainPickerShowing', '%d domains, showing first %d', [count, shown]);
    }
    if (count === 1) {
        return tr('DomainPickerCountOne', '1 domain');
    }
    return trCount('DomainPickerCountMany', '%d domains', [count]);
}

function selectDomain(domain) {
    const normalized = normalizeDomain(domain);
    if (!normalized) return;
    setLockedDomain(normalized);
    closeDomainPicker();
    generateNewEmail();
}

function unlockDomain(event) {
    if (event) event.stopPropagation();
    clearLockedDomain();
    showToast(tr('DomainPickerUnlocked', 'Domain unlocked. Random addresses can use any active domain.'), 'success');
}

function clearDomainLockFromPicker() {
    clearLockedDomain();
    closeDomainPicker();
    generateNewEmail();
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
                icon: '/static/img/logo.svg',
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
                        icon: '/static/img/logo.svg',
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
            if (enabledIcon) enabledIcon.style.display = '';
            if (disabledIcon) disabledIcon.style.display = 'none';
        } else {
            btn.classList.remove('active');
            btn.title = window.I18N ? window.I18N.NotificationEnableTitle : 'Enable desktop notifications';
            // Show disabled icon, hide enabled icon
            if (enabledIcon) enabledIcon.style.display = 'none';
            if (disabledIcon) disabledIcon.style.display = '';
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
    initNotifications();
    renderEmailHistory(loadEmailHistory());
    initDomainPicker();
    initializeEmail();

    // Close modal on outside click
    document.getElementById('emailModal').addEventListener('click', (e) => {
        if (e.target.id === 'emailModal') closeModal();
    });

    // Handle browser back/forward
    window.addEventListener('popstate', (event) => {
        if (event.state && event.state.email) {
            setEmail(event.state.email, false);
            fetchEmails();
        } else {
            // Handle root path or other paths
            const pathEmail = getEmailFromPath();
            if (pathEmail) {
                setEmail(pathEmail, false);
                fetchEmails();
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
            if (currentEmail && eventSource) {
                startPeriodicCheck();
            }
        }
    });
});

// Initialize Email Logic
function initializeEmail() {
    const pathEmail = getEmailFromPath();
    const savedEmail = localStorage.getItem('cleantempmail_address');
    const requestedDomain = normalizeDomain(new URLSearchParams(window.location.search).get('domain'));

    // Check if we're on root path - if so, the inline script in <head> will redirect
    // to the saved email. Don't make any fetch calls to avoid "Failed to fetch" errors
    // when the redirect cancels in-flight requests.
    const path = window.location.pathname;
    const isRootPath = path === '/' || path === '' || /^\/[a-z]{2}(-[a-zA-Z]{2})?\/?$/.test(path);
    if (isRootPath && savedEmail && !pathEmail && !requestedDomain) {
        // Inline script will redirect, just return and wait
        return;
    }

    if (pathEmail) {
        // URL has priority
        setEmail(pathEmail, false); // Don't push state if already there
        initReadEmails(); // Load read emails for this mailbox
        fetchEmails();
        connectSSE();
    } else if (requestedDomain) {
        generateNewEmail();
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
    currentEmail = email;
    if (email) {
        localStorage.setItem('cleantempmail_address', email);
        addEmailToHistory(email);
    } else {
        localStorage.removeItem('cleantempmail_address');
    }

    // Update UI
    const emailElement = document.getElementById('emailDisplay'); // Kept original ID for consistency
    if (emailElement) emailElement.innerText = email;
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

// Generate New Email
async function generateNewEmail() {
    const prefixInput = document.getElementById('customPrefix');
    const emailDisplay = document.getElementById('emailDisplay');
    const prefixContainer = document.getElementById('customPrefixContainer');

    // Only use prefix if the container is visible and has value
    const usePrefix = prefixContainer && prefixContainer.classList.contains('active') && prefixInput && prefixInput.value.trim();
    const prefix = usePrefix ? prefixInput.value.trim() : '';

    // Extract current domain to keep it when using custom prefix
    const lockedDomain = getLockedDomain();
    let currentDomain = '';
    if (currentEmail && currentEmail.includes('@')) {
        currentDomain = normalizeDomain(currentEmail.split('@')[1]);
    }

    // Visual feedback
    if (emailDisplay) {
        emailDisplay.style.opacity = '0.5';
        emailDisplay.innerText = window.I18N ? window.I18N.Generating : 'Generating...';
    }

    try {
        const requestedDomain = lockedDomain || (prefix ? currentDomain : '');
        const needsBody = Boolean(prefix || requestedDomain);
        const options = {
            method: needsBody ? 'POST' : 'GET',
            headers: {
                'Content-Type': 'application/json'
            }
        };

        if (needsBody) {
            const requestBody = { prefix: prefix };
            if (requestedDomain) {
                requestBody.domain = requestedDomain;
            }
            options.body = JSON.stringify(requestBody);
        }

        const response = await fetch(buildApiUrl('/api/generate-email'), { ...options, cache: 'no-store' });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || `Server error: ${response.status}`);
        }

        if (data.success) {
            const newEmail = data.data ? data.data.email : data.email;
            if (newEmail) {
                const returnedDomain = normalizeDomain(newEmail.split('@')[1] || '');
                if (lockedDomain && returnedDomain && returnedDomain !== lockedDomain) {
                    localStorage.removeItem(DOMAIN_LOCK_KEY);
                }
                applyNewEmail(newEmail);

                // Clear and hide prefix input on success
                if (prefixInput) prefixInput.value = '';
                if (prefixContainer) prefixContainer.classList.remove('active');
            }
        } else {
            throw new Error(data.error || 'Unknown error');
        }
    } catch (error) {
        console.error('Generation failed:', error);
        showToast(formatErrorMessage(error, 'Failed to generate email'), 'error');

        const saved = localStorage.getItem('cleantempmail_address');
        if (saved && emailDisplay) emailDisplay.innerText = saved;
    } finally {
        if (emailDisplay) emailDisplay.style.opacity = '1';
    }
}

// Toggle Custom Prefix Input
function toggleCustomPrefix() {
    const container = document.getElementById('customPrefixContainer');
    const input = document.getElementById('customPrefix');
    if (container) {
        container.classList.toggle('active');
        if (container.classList.contains('active') && input) {
            setTimeout(() => input.focus(), 100); // Focus after transition starts
        }
    }
}

// Copy Email to Clipboard
function copyEmail() {
    if (!currentEmail) return;

    navigator.clipboard.writeText(currentEmail).then(() => {
        const feedback = document.getElementById('copyFeedback');
        if (feedback) {
            feedback.classList.add('active');
            setTimeout(() => {
                feedback.classList.remove('active');
            }, 2000);
        }
    }).catch(err => {
        console.error('Failed to copy:', err);
    });
}

// Copy Link to Clipboard
function copyLink() {
    if (!currentEmail) return;

    const langPrefix = getLangPrefix();
    const link = `${window.location.origin}${langPrefix}/${currentEmail}`;

    navigator.clipboard.writeText(link).then(() => {
        const feedback = document.getElementById('copyFeedback');
        if (feedback) {
            feedback.innerText = window.I18N ? window.I18N.LinkCopied : 'Link Copied';
            feedback.classList.add('active');
            setTimeout(() => {
                feedback.classList.remove('active');
                setTimeout(() => {
                    feedback.innerText = window.I18N ? window.I18N.Copied : 'Copied'; // Reset text
                }, 300);
            }, 2000);
        }
    }).catch(err => {
        console.error('Failed to copy link:', err);
    });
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
    const emailDisplay = document.getElementById('emailDisplay');
    if (emailDisplay) {
        emailDisplay.style.opacity = '0.5';
        emailDisplay.innerText = (window.I18N ? window.I18N.Generating : 'Generating...') + ' ' + domain;
    }

    try {
        const response = await fetch(buildApiUrl('/api/generate-email'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain })
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.error || (window.I18N ? window.I18N.OpFailed : 'Operation failed'));
        }

        const newEmail = data.data ? data.data.email : data.email;
        if (!newEmail) {
            throw new Error(window.I18N ? window.I18N.NoEmailReturned : 'No email returned');
        }
        applyNewEmail(newEmail);
        return newEmail;
    } finally {
        if (emailDisplay) emailDisplay.style.opacity = '1';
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

// Fetch Emails
async function fetchEmails() {
    if (!currentEmail) return;

    const spinner = document.getElementById('refreshSpinner');


    try {
        const response = await fetch(buildApiUrl(`/api/emails?email=${encodeURIComponent(currentEmail)}`));
        const data = await response.json();

        if (!response.ok || !data.success) {
            if (response.status >= 400 && response.status < 500 && handleStaleEmail()) return;
            throw new Error(data.error || 'Failed to fetch emails');
        }

        renderInbox(data.data.emails || []);
    } catch (error) {
        console.error('Failed to fetch emails:', error);
    }
}

// Render Inbox
function renderInbox(emails) {
    const list = document.getElementById('emailList');

    if (!emails || emails.length === 0) {
        list.innerHTML = `
            <li class="empty-state">
                <div class="empty-icon-container" style="background: #eff6ff; width: 80px; height: 80px; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 1.5rem auto;">
                    <svg class="icon-svg" style="width: 40px; height: 40px; color: #3b82f6;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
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

    list.innerHTML = emails.map(email => {
        const isRead = isEmailRead(email.id);
        return `
        <li class="email-item ${isRead ? '' : 'unread'}" data-email-id="${email.id}">
            <div class="email-content-wrapper" onclick="toggleEmailDetail('${email.id}')">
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
                <div class="subject">${escapeHtml(email.subject || '(No Subject)')}</div>
                <div class="preview">${extractPreview(email.content || '')}</div>
            </div>
            <div class="email-detail" id="detail-${email.id}">
                <div class="email-detail-content">
                    <!-- Detail content will be loaded here -->
                </div>
            </div>
        </li>
        `;
    }).join('');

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

    const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (isToday) {
        return `Today at ${timeStr}`;
    } else if (isYesterday) {
        return `Yesterday at ${timeStr}`;
    } else {
        return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + ` at ${timeStr}`;
    }
}

// Toggle Email Detail (Expandable)
async function toggleEmailDetail(id) {
    const emailItem = document.querySelector(`.email-item[data-email-id="${id}"]`);
    const detailDiv = document.getElementById(`detail-${id}`);

    if (!emailItem || !detailDiv) return;

    // If already expanded, collapse it
    if (emailItem.classList.contains('expanded')) {
        emailItem.classList.remove('expanded');
        // Clear content after animation
        setTimeout(() => {
            detailDiv.querySelector('.email-detail-content').innerHTML = '';
        }, 300);
        return;
    }

    // Collapse any other expanded emails immediately
    document.querySelectorAll('.email-item.expanded').forEach(item => {
        item.classList.remove('expanded');
        const otherDetail = item.querySelector('.email-detail-content');
        if (otherDetail) {
            setTimeout(() => {
                otherDetail.innerHTML = '';
            }, 300);
        }
    });

    // Mark as read and update UI immediately
    markEmailAsRead(id);
    emailItem.classList.remove('unread');
    updateUnreadCount();

    // Expand this email immediately with loading state
    emailItem.classList.add('expanded');

    // Show loading spinner
    detailDiv.querySelector('.email-detail-content').innerHTML = `
        <div class="email-detail-loading">
            <div class="email-detail-spinner"></div>
        </div>
    `;

    // Load email content asynchronously
    try {
        const response = await fetch(buildApiUrl(`/api/email/${id}`));
        const data = await response.json();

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

            // Build detail HTML
            const detailHTML = `
                <div class="email-detail-header">
                    <div class="email-detail-subject">${escapeHtml(email.subject || '(No Subject)')}</div>
                    <div class="email-detail-meta">
                        <div class="email-detail-avatar" style="background-color: ${getAvatarColor(name)}">
                            ${initials}
                        </div>
                        <div class="email-detail-sender-info">
                            <div class="email-detail-from">${escapeHtml(name)}</div>
                            <div class="email-detail-to">To: ${escapeHtml(currentEmail)}</div>
                            <div class="email-detail-time">${timeStr}</div>
                        </div>
                        <div class="email-detail-actions">
                            <button class="email-detail-action-btn delete" onclick="deleteEmailExpanded(event, '${id}')" title="Delete">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <polyline points="3 6 5 6 21 6"></polyline>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
                <div class="email-detail-body">
                    <iframe id="emailFrame-${id}"></iframe>
                </div>
            `;

            // Check if still expanded (user might have closed it)
            if (emailItem.classList.contains('expanded')) {
                detailDiv.querySelector('.email-detail-content').innerHTML = detailHTML;

                // Load content into iframe with progressive loading
                requestAnimationFrame(() => {
                    const iframe = document.getElementById(`emailFrame-${id}`);
                    if (!iframe) return;

                    // Prepare content with lazy loading for images
                    let content = email.html_content || `<pre style="font-family: inherit; white-space: pre-wrap; word-wrap: break-word; overflow-wrap: break-word;">${escapeHtml(email.content)}</pre>`;

                    // Convert data URI images to lazy loading with placeholders
                    content = makeLazyLoadImages(content);

                    const doc = iframe.contentWindow.document;
                    doc.open();
                    doc.write(`
                        <!DOCTYPE html>
                        <html>
                        <head>
                            <style>
                                body {
                                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                                    line-height: 1.6;
                                    color: #1d1d1f;
                                    margin: 0;
                                    padding: 0;
                                    overflow-wrap: break-word;
                                    word-wrap: break-word;
                                }
                                pre {
                                    white-space: pre-wrap;
                                    word-wrap: break-word;
                                    overflow-wrap: break-word;
                                    max-width: 100%;
                                }
                                img {
                                    max-width: 100%;
                                    height: auto;
                                }
                                img[data-src] {
                                    background: #f0f0f0;
                                    min-height: 100px;
                                    display: block;
                                    border-radius: 8px;
                                }
                                a { color: #0071e3; text-decoration: none; }
                                a:hover { text-decoration: underline; }
                            </style>
                            <script>
                                // Lazy load images
                                document.addEventListener('DOMContentLoaded', function() {
                                    const lazyImages = document.querySelectorAll('img[data-src]');

                                    const imageObserver = new IntersectionObserver((entries, observer) => {
                                        entries.forEach(entry => {
                                            if (entry.isIntersecting) {
                                                const img = entry.target;
                                                img.src = img.dataset.src;
                                                img.removeAttribute('data-src');
                                                observer.unobserve(img);
                                            }
                                        });
                                    }, {
                                        rootMargin: '100px'
                                    });

                                    lazyImages.forEach(img => {
                                        imageObserver.observe(img);
                                    });
                                });
                            </script>
                        </head>
                        <body>
                            ${content}
                        </body>
                        </html>
                    `);
                    doc.close();

                    // Adjust iframe height after content loads
                    iframe.onload = function () {
                        requestAnimationFrame(() => {
                            try {
                                const iframeDoc = iframe.contentWindow.document;
                                const height = iframeDoc.documentElement.scrollHeight;
                                iframe.style.height = Math.max(height, 300) + 'px';

                                // Re-adjust height when images load
                                const images = iframeDoc.querySelectorAll('img');
                                images.forEach(img => {
                                    img.addEventListener('load', () => {
                                        requestAnimationFrame(() => {
                                            const newHeight = iframeDoc.documentElement.scrollHeight;
                                            iframe.style.height = Math.max(newHeight, 300) + 'px';
                                        });
                                    });
                                });
                            } catch (e) {
                                iframe.style.height = '500px';
                            }
                        });
                    };
                });

                // Scroll to email detail smoothly after a brief delay
                setTimeout(() => {
                    emailItem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }, 100);
            }
        }
    } catch (error) {
        console.error('Failed to load email:', error);
        if (emailItem.classList.contains('expanded')) {
            detailDiv.querySelector('.email-detail-content').innerHTML = '<div style="padding: 40px 24px; text-align: center; color: #ff3b30;">Failed to load email content</div>';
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

// Open Email Detail (Keep for backward compatibility, redirect to toggle)
async function openEmail(id) {
    toggleEmailDetail(id);
}

// Close Modal (Keep old function for modal-based code, but make it do nothing)
function closeModal() {
    // Modal no longer used
}

// Convert inline images to lazy loading format
function makeLazyLoadImages(html) {
    // Match img tags with data URIs (more flexible pattern)
    const imgRegex = /<img([^>]*?)src=["'](data:image\/[^"']+)["']([^>]*?)>/gi;

    return html.replace(imgRegex, function (match, before, dataUri, after) {
        // Convert src to data-src for lazy loading
        // Add space before data-src to ensure proper attribute separation
        const spaceBefore = before && !before.endsWith(' ') ? ' ' : '';
        const spaceAfter = after && !after.startsWith(' ') ? ' ' : '';
        return `<img${before}${spaceBefore}data-src="${dataUri}"${spaceAfter}${after}>`;
    });
}

// SSE Connection
function connectSSE() {
    // Close existing connection
    if (eventSource) {
        eventSource.close();
        eventSource = null;
    }

    if (!currentEmail) return;

    // Set initial disconnected status
    updateConnectionStatus(false);

    const sseUrl = buildApiUrl(`/api/events?email=${encodeURIComponent(currentEmail)}`);
    // console.log('SSE: Connecting to', sseUrl);

    try {
        eventSource = new EventSource(sseUrl);

        eventSource.onopen = (e) => {
            // console.log('SSE: Connection opened successfully', e);
            updateConnectionStatus(true);
            // Stop periodic check when SSE is active to save resources
            stopPeriodicCheck();
        };

        eventSource.addEventListener('connected', (e) => {
            // console.log('SSE: Connected event received', e.data);
        });

        eventSource.addEventListener('new-email', (e) => {
            // console.log('SSE: New email event received', e.data);
            const notification = JSON.parse(e.data);

            // Fetch emails to update the list
            fetchEmails();

            // Update unread count in title
            updateUnreadCount();

            // Show desktop notification if enabled
            if (notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
                const notifTitle = window.I18N ? window.I18N.NewEmailTitle : 'New Email';
                const fromText = `${window.I18N ? window.I18N.From : 'From'}: ${formatSender(notification.from_address)}`;
                const subjectText = `${window.I18N ? window.I18N.Subject : 'Subject'}: ${notification.subject || '(No Subject)'}`;
                const previewText = notification.preview ? `\n${notification.preview}` : '';
                const notifBody = fromText + '\n' + subjectText + previewText;

                const desktopNotif = new Notification(notifTitle, {
                    body: notifBody,
                    icon: '/static/img/logo.svg',
                    tag: 'new-email-' + notification.id
                });

                // Click notification to open email
                desktopNotif.onclick = function () {
                    window.focus();
                    if (notification.id) {
                        openEmail(notification.id);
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

            // Auto-reconnect after 5 seconds
            // console.log('SSE: Will attempt to reconnect in 5 seconds...');
            setTimeout(() => {
                if (currentEmail) {
                    // console.log('SSE: Attempting to reconnect...');
                    connectSSE();
                }
            }, 5000);
        };
    } catch (error) {
        // console.error('SSE: Failed to connect', error);
        updateConnectionStatus(false);
    }
}

// Periodic Check for Expired Emails
function startPeriodicCheck() {
    // Clear any existing interval
    stopPeriodicCheck();

    if (!currentEmail) return;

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
            statusEl.title = 'Connected - Real-time updates active';
        } else {
            statusEl.className = 'connection-status disconnected';
            statusEl.title = 'Disconnected - Attempting to reconnect...';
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
    if (refreshBtn) {
        refreshBtn.classList.add('spinning');
    }

    await fetchEmails();

    // Remove spinning class after animation completes
    if (refreshBtn) {
        setTimeout(() => {
            refreshBtn.classList.remove('spinning');
        }, 1000);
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

async function deleteEmail(event, id) {
    if (event) event.stopPropagation();
    if (!confirm(window.I18N ? window.I18N.ConfirmDelete : 'Delete?')) return;
    if (await deleteEmailById(id)) {
        if (openedEmailId === id) {
            closeModal();
        }
        await fetchEmails();
    }
}

async function deleteCurrentEmail() {
    if (!openedEmailId) return;
    if (!confirm(window.I18N ? window.I18N.ConfirmDelete : 'Delete?')) return;
    if (await deleteEmailById(openedEmailId)) {
        closeModal();
        await fetchEmails();
    }
}

async function deleteEmailById(id) {
    try {
        const response = await fetch(buildApiUrl(`/api/email/${id}`), { method: 'DELETE' });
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
        const response = await fetch(buildApiUrl(`/api/emails/clear?email=${encodeURIComponent(currentEmail)}`), {
            method: 'DELETE'
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || (window.I18N ? window.I18N.OpFailed : 'Failed'));
        }
        closeModal();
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
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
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

function copyPassword() {
    const displayEl = document.getElementById('passwordDisplay');
    if (!displayEl) return;
    const password = displayEl.textContent;

    navigator.clipboard.writeText(password).then(() => {
        const feedback = document.getElementById('pwdCopyFeedback');
        if (feedback) {
            feedback.classList.add('active');
            setTimeout(() => {
                feedback.classList.remove('active');
            }, 2000);
        }
    }).catch(err => {
        console.error('Failed to copy password:', err);
    });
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

function copyRandomName() {
    const nameEl = document.getElementById('randomName');
    if (!nameEl) return;
    const name = nameEl.textContent;

    navigator.clipboard.writeText(name).then(() => {
        const feedback = document.getElementById('nameCopyFeedback');
        if (feedback) {
            feedback.classList.add('active');
            setTimeout(() => {
                feedback.classList.remove('active');
            }, 2000);
        }
    }).catch(err => {
        console.error('Failed to copy name:', err);
    });
}

// Set copyright year dynamically
function setCopyrightYear() {
    const yearEl = document.getElementById('copyrightYear');
    if (yearEl) {
        yearEl.textContent = new Date().getFullYear();
    }
}

// Call on DOM ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        loadDomainCount();
        setCopyrightYear();
        generatePassword(); // Init password generator
        generateRandomName(); // Init name generator
    });
} else {
    loadDomainCount();
    setCopyrightYear();
    generatePassword(); // Init password generator
    generateRandomName(); // Init name generator
}
