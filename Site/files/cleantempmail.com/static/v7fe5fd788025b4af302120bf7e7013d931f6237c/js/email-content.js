(function () {
    'use strict';

    function escapeText(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function sanitize(rawHTML) {
        // Template contents stay inert while we sanitize them. DOMParser may fetch
        // images before the resulting document is placed inside our protected frame.
        var template = document.createElement('template');
        template.innerHTML = String(rawHTML || '');
        var parsed = template.content;

        parsed.querySelectorAll([
            'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
            'form', 'input', 'button', 'textarea', 'select', 'option', 'template',
            'base', 'link', 'meta'
        ].join(',')).forEach(function (node) { node.remove(); });

        parsed.querySelectorAll('*').forEach(function (element) {
            Array.from(element.attributes).forEach(function (attribute) {
                var name = attribute.name.toLowerCase();
                var value = attribute.value.trim();

                if (name.startsWith('on') || ['srcdoc', 'action', 'formaction', 'ping', 'autoplay'].includes(name)) {
                    element.removeAttribute(attribute.name);
                    return;
                }

                if (['href', 'src', 'xlink:href'].includes(name) && /^(?:javascript|vbscript|data:text\/html)/i.test(value)) {
                    element.removeAttribute(attribute.name);
                    return;
                }

                if (name === 'style') {
                    var safeStyle = value
                        .replace(/expression\s*\([^)]*\)/gi, '')
                        .replace(/url\s*\(\s*["']?javascript:[^)]*\)/gi, '')
                        .replace(/position\s*:\s*(?:fixed|sticky)\s*(?:!important\s*)?;?/gi, 'position:static!important;');
                    element.setAttribute('style', safeStyle);
                    if (element.matches('div,section,article,main,header,footer,table,thead,tbody,tfoot,tr,td,th')) {
                        element.style.removeProperty('height');
                        element.style.removeProperty('min-height');
                    }
                }
            });
        });

        parsed.querySelectorAll('style').forEach(function (style) {
            style.textContent = style.textContent
                .replace(/@import\s+(?:url\()?[^;]+;?/gi, '')
                .replace(/@font-face\s*\{[^}]*\}/gi, '')
                .replace(/position\s*:\s*(?:fixed|sticky)\s*(?:!important\s*)?;?/gi, 'position:static!important;');
        });

        parsed.querySelectorAll('a').forEach(function (link) {
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer nofollow');
            link.setAttribute('referrerpolicy', 'no-referrer');
        });

        parsed.querySelectorAll('img').forEach(function (image) {
            image.setAttribute('loading', 'lazy');
            image.setAttribute('decoding', 'async');
            image.setAttribute('referrerpolicy', 'no-referrer');
        });

        var simple = !parsed.querySelector('style') && !parsed.querySelector([
            'table', 'img', 'picture', 'video', 'canvas', 'svg', 'section', 'article',
            'main', 'header', 'footer', '[style]'
        ].join(','));

        var styles = Array.from(parsed.querySelectorAll('style')).map(function (style) {
            style.remove();
            return style.outerHTML;
        }).join('');

        return { styles: styles, body: template.innerHTML, simple: simple };
    }

    function formatFileSize(bytes) {
        var size = Number(bytes) || 0;
        if (size < 1024) return size + ' B';
        if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10 * 1024 ? 1 : 0) + ' KB';
        return (size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
    }

    function attachmentTypeLabel(attachment) {
        var filename = String(attachment && attachment.filename || '');
        var extensionMatch = filename.match(/\.([a-z0-9]{1,8})$/i);
        if (extensionMatch) return extensionMatch[1].toUpperCase();

        var contentType = String(attachment && attachment.content_type || '');
        var subtype = contentType.split('/')[1] || 'FILE';
        return subtype.split(';')[0].replace(/^x-/, '').slice(0, 8).toUpperCase();
    }

    function attachmentKind(contentType) {
        var type = String(contentType || '').toLowerCase();
        if (type.indexOf('image/') === 0) return 'image';
        if (type === 'application/pdf') return 'pdf';
        if (type.indexOf('text/') === 0) return 'text';
        if (/zip|rar|7z|tar|gzip/.test(type)) return 'archive';
        if (/word|excel|spreadsheet|presentation|powerpoint|officedocument/.test(type)) return 'office';
        return 'file';
    }

    function buildAttachmentList(attachments, urlForAttachment, labels) {
        var files = Array.isArray(attachments)
            ? attachments.filter(function (attachment) { return attachment && attachment.id; })
            : [];
        if (!files.length || typeof urlForAttachment !== 'function') return '';

        var title = labels && labels.title || 'Attachments';
        var download = labels && labels.download || 'Download attachment';
        var rows = files.map(function (attachment) {
            var filename = String(attachment.filename || 'attachment');
            var contentType = String(attachment.content_type || 'application/octet-stream');
            var url = String(urlForAttachment(attachment) || '#');
            var kind = attachmentKind(contentType);

            return '<a class="email-attachment-item" href="' + escapeText(url) + '" download="' + escapeText(filename) + '"' +
                ' aria-label="' + escapeText(download + ': ' + filename) + '" title="' + escapeText(download) + '">' +
                '<span class="email-attachment-icon is-' + kind + '" aria-hidden="true">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">' +
                        '<path d="M14 2.75H6.75A2.75 2.75 0 0 0 4 5.5v13A2.75 2.75 0 0 0 6.75 21h10.5A2.75 2.75 0 0 0 20 18.25V8.75L14 2.75Z"/>' +
                        '<path d="M14 2.75v6h6"/>' +
                    '</svg>' +
                    '<span>' + escapeText(attachmentTypeLabel(attachment)) + '</span>' +
                '</span>' +
                '<span class="email-attachment-copy">' +
                    '<strong>' + escapeText(filename) + '</strong>' +
                    '<small>' + escapeText(attachmentTypeLabel(attachment)) + ' · ' + formatFileSize(attachment.size) + '</small>' +
                '</span>' +
                '<span class="email-attachment-download" aria-hidden="true">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">' +
                        '<path d="M12 3v11m0 0 4-4m-4 4-4-4"/><path d="M5 18v2h14v-2"/>' +
                    '</svg>' +
                '</span>' +
            '</a>';
        }).join('');

        return '<section class="email-attachments" aria-label="' + escapeText(title) + '">' +
            '<div class="email-attachments-header">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' +
                    '<path d="m20.5 11.5-7.7 7.7a6 6 0 0 1-8.5-8.5l8.2-8.2a4 4 0 0 1 5.7 5.7L10 16.4a2 2 0 0 1-2.8-2.8l7.6-7.6"/>' +
                '</svg>' +
                '<span>' + escapeText(title) + '</span>' +
                '<span class="email-attachments-count">' + files.length + '</span>' +
            '</div>' +
            '<div class="email-attachments-grid">' + rows + '</div>' +
        '</section>';
    }

    function build(email, options) {
        var rawContent = email && email.html_content
            ? email.html_content
            : '<pre>' + escapeText(email && email.content) + '</pre>';
        var sanitized = sanitize(rawContent);
        // Only an explicit confirmation enables network media for the session.
        // CSP also covers CSS backgrounds, srcset, SVG images and media posters.
        var mediaSources = options && options.allowRemoteContent === true ? 'http: https: data: cid:' : 'data: cid:';

        return '<!doctype html><html><head>' +
            '<meta charset="utf-8">' +
            '<meta name="referrer" content="no-referrer">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src ' + mediaSources + '; media-src ' + mediaSources + '; style-src \'unsafe-inline\'; font-src data:; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
            sanitized.styles +
            '<style>' +
                ':root{color-scheme:light;background:#fff!important}' +
                '*,*::before,*::after{box-sizing:border-box}' +
                'html,body{width:100%!important;max-width:100%!important;height:auto!important;min-height:0!important;margin:0!important;color:#1d1d1f;background:#fff!important;overflow-x:hidden!important}' +
                'body{padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.6;overflow-wrap:anywhere}' +
                'body.ct-email-simple{padding:1rem 1.25rem!important}' +
                'body :where(div,section,article,main,header,footer,table,thead,tbody,tfoot,tr,td,th):not(#ct-email-viewer-reset){max-width:100%!important;height:auto!important;min-height:0!important}' +
                '[style*="position:fixed" i],[style*="position: fixed" i],[style*="position:sticky" i],[style*="position: sticky" i]{position:static!important;inset:auto!important}' +
                'pre{max-width:100%;margin:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}' +
                'img,video,canvas,svg{max-width:100%!important}' +
                'img:not([height]),video:not([height]),canvas:not([height]),svg:not([height]){height:auto}' +
                'table{max-width:100%!important}' +
                'a{color:#3b5ccc;text-decoration:none}a:hover{text-decoration:underline}' +
            '</style></head><body class="' + (sanitized.simple ? 'ct-email-simple' : '') + '">' + sanitized.body + '</body></html>';
    }

    var preferenceCookie = 'cleantempmail_tracking_protection';
    var viewers = new Map();
    var controls = new Map();
    var channel = null;
    var protectionEnabled = readProtection();

    function readProtection() {
        try {
            return !document.cookie.split(';').some(function (part) {
                return part.trim() === preferenceCookie + '=off';
            });
        } catch (error) {
            return true;
        }
    }

    function refreshViews() {
        controls.forEach(function (update, container) {
            if (container.isConnected) update();
            else controls.delete(container);
        });
        viewers.forEach(function (viewer, frame) {
            if (!frame.isConnected) {
                viewers.delete(frame);
            } else if (viewer.protected !== protectionEnabled) {
                viewer.protected = protectionEnabled;
                if (viewer.notice) viewer.notice.hidden = !protectionEnabled;
                if (frame.ctEmailResizeObserver) frame.ctEmailResizeObserver.disconnect();
                frame.srcdoc = build(viewer.email, { allowRemoteContent: !protectionEnabled });
            }
        });
    }

    function syncProtection() {
        var current = readProtection();
        if (current !== protectionEnabled) {
            protectionEnabled = current;
            refreshViews();
        }
    }

    function setProtection(enabled) {
        // A host-only session cookie shares the choice across tabs and reloads.
        // No Expires/Max-Age and no persistent localStorage preference.
        document.cookie = preferenceCookie + '=' + (enabled ? 'on' : 'off') +
            '; Path=/; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : '');
        protectionEnabled = readProtection();
        refreshViews();
        if (channel) channel.postMessage('changed');
    }

    try {
        channel = new BroadcastChannel('cleantempmail-email-privacy');
        channel.addEventListener('message', syncProtection);
    } catch (error) { /* Focus/pageshow still sync browsers without BroadcastChannel. */ }
    window.addEventListener('focus', syncProtection);
    window.addEventListener('pageshow', syncProtection);
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') syncProtection();
    });

    function bindPrivacyControl(container, translate) {
        if (!container) return;
        function label(key, fallback) {
            return typeof translate === 'function' ? translate(key, fallback) || fallback : fallback;
        }
        container.classList.add('email-privacy-settings');
        container.innerHTML = '<label class="email-privacy-heading">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></svg>' +
            '<span class="email-privacy-title">' + escapeText(label('EmailPrivacyTitle', 'Tracking protection')) + '</span>' +
            '<span class="email-privacy-session">' + escapeText(label('EmailPrivacySession', 'This browser session')) + '</span>' +
            '<input type="checkbox" role="switch" class="email-privacy-toggle" aria-label="' + escapeText(label('EmailPrivacyTitle', 'Tracking protection')) + '" checked></label>' +
            '<div class="email-privacy-confirm" hidden>' +
            '<p>' + escapeText(label('EmailPrivacyWarning', 'Turning this off allows emails in this browser session to load remote images and media. Senders may see your IP address and when you read their emails.')) + '</p>' +
            '<div class="email-privacy-actions"><button type="button" class="email-privacy-cancel ct-btn ct-btn-ghost ct-btn-sm">' + escapeText(label('AdminBtnCancel', 'Cancel')) + '</button>' +
            '<button type="button" class="email-privacy-allow ct-btn ct-btn-primary ct-btn-sm">' + escapeText(label('EmailPrivacyDisable', 'Turn off and load')) + '</button></div></div>';
        var toggle = container.querySelector('.email-privacy-toggle');
        var confirmation = container.querySelector('.email-privacy-confirm');
        function update() {
            toggle.checked = protectionEnabled;
            confirmation.hidden = true;
        }
        function cancel() {
            confirmation.hidden = true;
            toggle.focus();
        }
        toggle.addEventListener('change', function () {
            if (toggle.checked) {
                setProtection(true);
            } else {
                // Keep protection active until the disclosure is confirmed.
                toggle.checked = true;
                confirmation.hidden = false;
                container.querySelector('.email-privacy-cancel').focus();
            }
        });
        container.querySelector('.email-privacy-cancel').addEventListener('click', cancel);
        container.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && !confirmation.hidden) {
                event.stopPropagation();
                cancel();
            }
        });
        container.querySelector('.email-privacy-allow').addEventListener('click', function () {
            setProtection(false);
            toggle.focus();
        });
        controls.set(container, update);
        syncProtection();
        refreshViews();
    }

    function mount(frame, email, translate) {
        syncProtection();
        refreshViews();
        var notice = null;
        if (email && email.html_content) {
            notice = document.createElement('div');
            notice.className = 'email-privacy-notice';
            notice.setAttribute('role', 'note');
            notice.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.5"/><path d="m3 16 5-5 5 5 3-3 5 5"/></svg><span></span>';
            var fallback = 'Tracking protection is on, so external images are not loaded. To view them, turn off the Tracking protection switch above.';
            notice.querySelector('span').textContent = typeof translate === 'function'
                ? translate('EmailPrivacyImagesNotice', fallback) || fallback : fallback;
            notice.hidden = !protectionEnabled;
            frame.before(notice);
        }
        viewers.set(frame, { email: email, protected: protectionEnabled, notice: notice });
        frame.srcdoc = build(email, { allowRemoteContent: !protectionEnabled });
    }

    window.CleanTempMailEmailContent = Object.freeze({
        sanitize: sanitize,
        build: build,
        mount: mount,
        bindPrivacyControl: bindPrivacyControl,
        buildAttachmentList: buildAttachmentList,
        formatFileSize: formatFileSize
    });
})();
