const LANGUAGE_ITEMS = [
    ['en', '🇺🇸 English'], ['fr', '🇫🇷 Français'], ['es', '🇪🇸 Español'], ['de', '🇩🇪 Deutsch'],
    ['it', '🇮🇹 Italiano'], ['pt', '🇵🇹 Português'], ['ru', '🇷🇺 Русский'], ['nl', '🇳🇱 Nederlands'],
    ['pl', '🇵🇱 Polski'], ['sv', '🇸🇪 Svenska'], ['uk', '🇺🇦 Українська'], ['ro', '🇷🇴 Română'],
    ['el', '🇬🇷 Ελληνικά'], ['cs', '🇨🇿 Čeština'], ['hu', '🇭🇺 Magyar'], ['tr', '🇹🇷 Türkçe'],
    ['he', '🇮🇱 עברית'], ['fi', '🇫🇮 Suomi'], ['no', '🇳🇴 Norsk'], ['da', '🇩🇰 Dansk'],
    ['ja', '🇯🇵 日本語'], ['ko', '🇰🇷 한국어'], ['id', '🇮🇩 Bahasa Indonesia'], ['ms', '🇲🇾 Bahasa Melayu'],
    ['ar', '🇸🇦 العربية'], ['vi', '🇻🇳 Tiếng Việt'], ['th', '🇹🇭 ไทย'], ['hi', '🇮🇳 हिन्दी'],
    ['zh', '🇨🇳 简体中文'], ['zh-TW', '🇭🇰 繁體中文'], ['bg', '🇧🇬 Български'], ['bn', '🇧🇩 বাংলা'],
    ['fa', '🇮🇷 فارسی'], ['hr', '🇭🇷 Hrvatski'], ['sk', '🇸🇰 Slovenčina'], ['sr', '🇷🇸 Српски'],
    ['tl', '🇵🇭 Tagalog'], ['ur', '🇵🇰 اردو'], ['sw', '🇹🇿 Kiswahili'], ['lt', '🇱🇹 Lietuvių']
];

function getCookie(name) {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) return parts.pop().split(';').shift();
}

function updateLangButton() {
    const currentLang = document.documentElement.lang || getCookie('cleantempmail_lang') || 'en';
    const langText = document.getElementById('langText');

    if (langText) {
        let display = currentLang.toUpperCase();
        if (currentLang === 'zh-TW') display = '繁體';
        if (currentLang === 'zh') display = '简体';
        langText.textContent = display;
    }
}

function buildLanguageMenus() {
    const currentLang = document.documentElement.lang || getCookie('cleantempmail_lang') || 'en';
    ['langMenu', 'mobileLangMenu'].forEach(id => {
        const menu = document.getElementById(id);
        if (!menu) return;
        menu.replaceChildren(...LANGUAGE_ITEMS.map(([code, label]) => {
            const link = document.createElement('a');
            link.href = '#';
            link.lang = code;
            link.textContent = label;
            if (code === currentLang) link.setAttribute('aria-current', 'true');
            if (id === 'langMenu') {
                link.setAttribute('role', 'menuitem');
                link.tabIndex = -1;
            }
            link.addEventListener('click', event => {
                event.preventDefault();
                setLanguage(code);
            });
            return link;
        }));
    });
}

function initLanguageDropdowns() {
    const dropdowns = Array.from(document.querySelectorAll('.lang-dropdown'));
    if (!dropdowns.length) return;

    const closeDropdown = dropdown => {
        dropdown.classList.remove('open');
        const button = dropdown.querySelector('.lang-dropbtn');
        if (button) button.setAttribute('aria-expanded', 'false');
        const menu = dropdown.querySelector('.lang-dropdown-content');
        if (menu) menu.inert = true;
    };

    dropdowns.forEach(dropdown => {
        const button = dropdown.querySelector('.lang-dropbtn');
        const menu = dropdown.querySelector('.lang-dropdown-content');
        if (!button || !menu) return;
        const items = Array.from(menu.querySelectorAll('a'));
        let search = '';
        let searchTimer;
        button.setAttribute('aria-haspopup', 'menu');
        if (button.id) menu.setAttribute('aria-labelledby', button.id);
        closeDropdown(dropdown);

        const openDropdown = (index = 0) => {
            dropdowns.forEach(closeDropdown);
            dropdown.classList.add('open');
            button.setAttribute('aria-expanded', 'true');
            menu.inert = false;
            items[index]?.focus();
        };

        button.addEventListener('click', event => {
            event.preventDefault();
            const shouldOpen = !dropdown.classList.contains('open');
            dropdowns.forEach(closeDropdown);
            if (shouldOpen) {
                const current = items.findIndex(item => item.hasAttribute('aria-current'));
                openDropdown(Math.max(0, current));
            }
        });

        menu.addEventListener('click', () => closeDropdown(dropdown));
        dropdown.addEventListener('keydown', event => {
            const isOpen = dropdown.classList.contains('open');
            if (event.key === 'Escape' && isOpen) {
                event.preventDefault();
                event.stopPropagation();
                button.focus();
                closeDropdown(dropdown);
            } else if (event.key === 'Tab' && isOpen) {
                // Continue the normal tab order from the menu's trigger.
                button.focus();
                closeDropdown(dropdown);
            } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const current = items.indexOf(document.activeElement);
                let index = event.key === 'End' ? items.length - 1 : 0;
                if (event.key === 'ArrowDown') index = isOpen ? (current + 1) % items.length : 0;
                if (event.key === 'ArrowUp') index = isOpen && current >= 0 ? (current - 1 + items.length) % items.length : items.length - 1;
                if (!isOpen) openDropdown(index);
                else items[index]?.focus();
            } else if (event.key === ' ' && menu.contains(event.target)) {
                event.preventDefault();
                document.activeElement.click();
            } else if (isOpen && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                clearTimeout(searchTimer);
                search += event.key.toLocaleLowerCase();
                const start = items.indexOf(document.activeElement) + 1;
                const ordered = items.slice(start).concat(items.slice(0, start));
                const match = ordered.find(item => item.textContent.replace(/^[^\p{L}\p{N}]+/u, '').toLocaleLowerCase().startsWith(search));
                if (match) match.focus();
                searchTimer = setTimeout(() => { search = ''; }, 500);
            }
        });
        dropdown.addEventListener('focusout', event => {
            if (!dropdown.contains(event.relatedTarget)) closeDropdown(dropdown);
        });
    });

    document.addEventListener('pointerdown', event => {
        dropdowns.forEach(dropdown => {
            if (!dropdown.contains(event.target)) closeDropdown(dropdown);
        });
    });
}

function setLanguage(lang) {
    // Get current email if any
    const path = window.location.pathname;
    let email = '';

    // Check if path contains email (e.g. /user@domain.com or /es/user@domain.com)
    const parts = path.split('/');
    for (const part of parts) {
        if (part.includes('@')) {
            email = part;
            break;
        }
    }

    // Construct new URL
    let newUrl = '';
    if (lang === 'en') {
        newUrl = email ? `/${email}` : '/';
    } else {
        newUrl = email ? `/${lang}/${email}` : `/${lang}/`;
    }

    // Handle other pages (not index/email)
    // If we are not on index or email page, we need to preserve the page path
    // Simple heuristic: if no email and path length > 1 (excluding lang)
    if (!email && path !== '/' && path !== '/' + lang + '/') {
        // Basic support for other pages like /statistics -> /es/statistics
        // This logic might need refinement for all routes
        const segments = path.split('/').filter(p => p);
        // Remove current lang if present (keep in sync with handlers/locales)
        const knownLangs = [
            "en", "ar", "bg", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fr", "he", "hi",
            "hr", "hu", "id", "it", "ja", "ko", "lt", "ms", "nl", "no", "pl", "pt", "ro", "ru",
            "sk", "sr", "sv", "sw", "th", "tl", "tr", "uk", "ur", "vi", "zh", "zh-TW"
        ];
        if (segments.length > 0 && knownLangs.includes(segments[0])) {
            segments.shift();
        }
        const page = segments.join('/');
        if (lang === 'en') {
            newUrl = '/' + page;
        } else {
            newUrl = '/' + lang + '/' + page;
        }
    }

    // Set cookie for backward compatibility/preference persistence
    document.cookie = "cleantempmail_lang=" + lang + "; path=/; max-age=31536000";

    // Navigate to new URL
    window.location.href = newUrl;
}

function initTrustpilotWidget() {
    const widget = document.querySelector('.trustpilot-widget');
    if (!widget) return;

    let started = false;
    const loadWidget = () => {
        if (started) return;
        started = true;

        if (window.Trustpilot && typeof window.Trustpilot.loadFromElement === 'function') {
            window.Trustpilot.loadFromElement(widget, true);
            return;
        }

        const script = document.createElement('script');
        script.src = 'https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js';
        script.async = true;
        script.onload = () => {
            if (window.Trustpilot && typeof window.Trustpilot.loadFromElement === 'function') {
                window.Trustpilot.loadFromElement(widget, true);
            }
        };
        document.head.appendChild(script);
    };

    if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            loadWidget();
        }, { rootMargin: '600px 0px' });
        observer.observe(widget);
    } else if ('requestIdleCallback' in window) {
        window.requestIdleCallback(loadWidget, { timeout: 2500 });
    } else {
        window.setTimeout(loadWidget, 1200);
    }
}

// Initialize language button
document.addEventListener('DOMContentLoaded', () => {
    updateLangButton();
    buildLanguageMenus();
    initLanguageDropdowns();
    initMobileMenu();
    initTrustpilotWidget();

    // Highlight active nav link
    const path = window.location.pathname;
    const navLinks = document.querySelectorAll('.nav-links a, .mobile-nav-links a');
    navLinks.forEach(link => {
        const href = link.getAttribute('href');
        // Skip language links (href="#")
        if (href === '#' || !href) return;

        // Exact match or localized match (e.g. /news matches /fr/news)
        // We check if the path ends with the href (e.g. /news) or contains it as a segment (/news/slug)
        // Also handle home page /
        if (href === '/') {
            if (path === '/' || path.match(/^\/[a-z]{2}(?:-[a-zA-Z]{2})?\/$/)) {
                // Usually we don't highlight home in navbar list if it's just logo, but if there is a Home link:
                link.classList.add('active');
            }
        } else {
            if (path.includes(href)) {
                link.classList.add('active');
            }
        }
    });

    // Email Persistence Logic
    // 1. Check if URL contains an email
    let emailInUrl = '';
    const parts = path.split('/');
    for (const part of parts) {
        if (part.includes('@')) {
            emailInUrl = part;
            break;
        }
    }

    if (emailInUrl) {
        // If email is in URL, save it to localStorage (sync with app.js key)
        try { localStorage.setItem('cleantempmail_address', emailInUrl); } catch (_) { /* Storage may be unavailable. */ }
    }
    // NOTE: Redirect logic is handled by inline script in index.html <head>
    // to avoid race conditions with fetch calls. Do NOT add redirect here.
});

let mobileMenuState = null;

function initMobileMenu() {
    if (mobileMenuState) return mobileMenuState;
    const menu = document.querySelector('.mobile-menu');
    const overlay = document.querySelector('.mobile-menu-overlay');
    const trigger = document.querySelector('.mobile-menu-btn');
    if (!menu || !overlay || !trigger) return null;
    if (!menu.id) menu.id = 'mobileNavigation';
    menu.tabIndex = -1;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-modal', 'true');
    menu.setAttribute('aria-hidden', 'true');
    menu.inert = true;
    const title = menu.querySelector('.mobile-menu-title');
    if (title) {
        if (!title.id) title.id = 'mobileNavigationTitle';
        menu.setAttribute('aria-labelledby', title.id);
    }
    trigger.setAttribute('aria-controls', menu.id);
    trigger.setAttribute('aria-expanded', 'false');
    overlay.setAttribute('aria-hidden', 'true');
    mobileMenuState = { menu, overlay, trigger, open: false, previousFocus: null, background: [] };
    menu.addEventListener('click', event => {
        if (event.target.closest('a[href]')) setMobileMenuOpen(false);
    });
    return mobileMenuState;
}

function mobileMenuFocusable(menu) {
    return Array.from(menu.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'))
        .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length && !element.closest('[inert]'));
}

function setMobileMenuOpen(isOpen) {
    const state = initMobileMenu();
    if (!state || state.open === isOpen) return;
    const { menu, overlay, trigger } = state;
    state.open = isOpen;
    if (isOpen) {
        state.previousFocus = document.activeElement;
        menu.inert = false;
        menu.setAttribute('aria-hidden', 'false');
        menu.classList.add('active');
        overlay.classList.add('active');
        document.body.classList.add('mobile-menu-open');
        trigger.setAttribute('aria-expanded', 'true');
        (mobileMenuFocusable(menu)[0] || menu).focus({ preventScroll: true });
        // Keep the modal's background out of keyboard and screen-reader navigation.
        for (let node = menu; node.parentElement; node = node.parentElement) {
            for (const sibling of node.parentElement.children) {
                if (sibling === node || sibling === overlay || /^(SCRIPT|STYLE|LINK)$/.test(sibling.tagName)) continue;
                state.background.push([sibling, sibling.inert]);
                sibling.inert = true;
            }
            if (node.parentElement === document.body) break;
        }
    } else {
        state.background.forEach(([element, wasInert]) => { element.inert = wasInert; });
        state.background = [];
        document.body.classList.remove('mobile-menu-open');
        trigger.setAttribute('aria-expanded', 'false');
        const previous = state.previousFocus;
        const target = previous?.isConnected && previous.tabIndex >= 0 && previous.getClientRects().length && !menu.contains(previous)
            ? previous : trigger.getClientRects().length ? trigger : document.querySelector('.logo');
        target?.focus({ preventScroll: true });
        menu.inert = true;
        menu.setAttribute('aria-hidden', 'true');
        menu.classList.remove('active');
        overlay.classList.remove('active');
    }
}

function toggleMobileMenu() {
    const state = initMobileMenu();
    if (state) setMobileMenuOpen(!state.open);
}

document.addEventListener('keydown', event => {
    const state = mobileMenuState;
    if (!state?.open) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        setMobileMenuOpen(false);
    } else if (event.key === 'Tab') {
        const items = mobileMenuFocusable(state.menu);
        const first = items[0] || state.menu;
        const last = items[items.length - 1] || state.menu;
        if (event.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !items.includes(document.activeElement))) {
            event.preventDefault();
            first.focus();
        }
    }
});

document.addEventListener('focusin', event => {
    const state = mobileMenuState;
    if (state?.open && !state.menu.contains(event.target)) {
        (mobileMenuFocusable(state.menu)[0] || state.menu).focus({ preventScroll: true });
    }
});

window.addEventListener('resize', () => {
    if (mobileMenuState?.open && !mobileMenuState.trigger.getClientRects().length) {
        setMobileMenuOpen(false);
    }
});

function toggleFaq(element) {
    const faqItem = element.parentElement;
    const isActive = faqItem.classList.contains('active');

    // Close all other FAQs
    document.querySelectorAll('.faq-item').forEach(item => {
        item.classList.remove('active');
        const ans = item.querySelector('.faq-answer');
        if (ans) ans.style.maxHeight = null;
    });

    // Toggle current FAQ with aria
    if (!isActive) {
        faqItem.classList.add('active');
        const answer = faqItem.querySelector('.faq-answer');
        if (answer) answer.style.maxHeight = (answer.scrollHeight + 48) + "px";
        element.setAttribute('aria-expanded', 'true');
    } else {
        element.setAttribute('aria-expanded', 'false');
    }
}

// === Dark Mode Toggle ===
function getThemePreference() {
    var saved;
    try { saved = localStorage.getItem('cleantempmail_theme'); } catch (_) { /* Use the default without storage. */ }
    if (saved === 'light') return 'corporate';
    if (saved === 'dark') return 'business';
    if (saved === 'corporate' || saved === 'business') return saved;
    return 'corporate';
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme === 'business' ? 'dark' : 'light';
    try { localStorage.setItem('cleantempmail_theme', theme); } catch (_) { /* Theme changes still work without storage. */ }
    document.querySelectorAll('.theme-icon').forEach(icon => { icon.textContent = ''; });
    document.querySelectorAll('.theme-toggle').forEach(button => button.setAttribute('aria-pressed', String(theme === 'business')));
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'business' ? '#1d1d1f' : '#ffffff';
}

function toggleTheme() {
    var current = document.documentElement.getAttribute('data-theme') || 'corporate';
    applyTheme(current === 'business' ? 'corporate' : 'business');
}

// Apply theme immediately (before DOMContentLoaded to avoid flash)
(function() {
    applyTheme(getThemePreference());
})();

// === Toast Notification System ===
(function() {
    // Create toast container
    var container = document.createElement('div');
    container.className = 'toast-container';
    container.id = 'toastContainer';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.addEventListener('DOMContentLoaded', function() {
        if (!document.getElementById('toastContainer')) document.body.appendChild(container);
    });

    var icons = {
        success: '<svg class="toast-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
        error: '<svg class="toast-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
        warning: '<svg class="toast-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 4.2 2.6 18a2 2 0 0 0 1.75 3h15.3a2 2 0 0 0 1.75-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>',
        info: '<svg class="toast-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v5m0-9h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/></svg>'
    };

    window.showToast = function(message, type, duration) {
        type = type || 'info';
        duration = duration || 3000;
        var c = document.getElementById('toastContainer');
        if (!c) {
            c = document.createElement('div');
            c.className = 'toast-container';
            c.id = 'toastContainer';
            c.setAttribute('aria-live', 'polite');
            c.setAttribute('aria-atomic', 'false');
            document.body.appendChild(c);
        }

        var toast = document.createElement('div');
        toast.className = 'toast ' + type;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        var icon = document.createElement('span');
        icon.className = 'toast-icon';
        icon.innerHTML = icons[type] || '';
        var copy = document.createElement('span');
        copy.textContent = String(message || '');
        toast.append(icon, copy);

        c.appendChild(toast);

        // Trigger show animation
        requestAnimationFrame(function() {
            requestAnimationFrame(function() {
                toast.classList.add('show');
            });
        });

        // Auto-remove
        setTimeout(function() {
            toast.classList.remove('show');
            toast.classList.add('hiding');
            setTimeout(function() {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            }, 300);
        }, duration);
    };
})();
