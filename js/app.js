(function () {
    'use strict';

    var $ = function (selector, root) { return (root || document).querySelector(selector); };
    var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };
    var STORAGE_LAST = 'atlas.tizen.lastServer';
    var STORAGE_SERVERS = 'atlas.tizen.servers';
    var STORAGE_FAVORITES = 'atlas.tizen.liveFavorites';
    var STORAGE_CONTINUE = 'atlas.tizen.continueWatching';
    var STORAGE_HISTORY = 'atlas.tizen.watchHistory';
    var STORAGE_SEARCH_HISTORY = 'atlas.tizen.searchHistory';
    var STORAGE_LAN_AUTH = 'atlas.tizen.lanAuth';
    var PAGE_SIZE = 48;

    var state = {
        base: '',
        status: null,
        screen: 'devices',
        returnScreen: 'home',
        home: null,
        homeLoading: false,
        homeError: '',
        mediaByKey: {},
        currentMedia: null,
        currentDetails: null,
        selectedSeason: 1,
        episodes: [],
        episodeLoading: false,
        library: [],
        libraryLoaded: false,
        libraryView: 'server',
        searchResults: [],
        searchQuery: '',
        searchLoading: false,
        searchError: '',
        liveChannels: [],
        liveChannelById: {},
        liveEPG: {},
        liveFavorites: [],
        continueWatching: [],
        watchHistory: [],
        recentSearches: [],
        searchType: 'all',
        catalog: { title: '', category: '', type: '', genreId: 0, personId: 0, page: 1, items: [], loading: false, error: '' },
        catalogBackScreen: 'home',
        liveLoaded: false,
        liveLoading: false,
        liveError: '',
        liveQuery: '',
        liveGroup: '',
        livePage: 0,
        filteredChannels: [],
        scanBusy: false,
        scanResults: [],
        scanInfo: '',
        scanProgress: 0,
        scanTotal: 0,
        connectError: '',
        connectBusy: false,
        inputAddress: '',
        savedServers: [],
        lanUsername: '',
        lanPassword: '',
        authBase: '',
        rememberLanAuth: false,
        sourceContext: null,
        modalLastFocus: null,
        player: {
            active: false,
            mode: '',
            url: '',
            title: '',
            subtitle: '',
            isLive: false,
            channelQueue: [],
            channelIndex: -1,
            playing: false,
            controlsTimer: null,
            lastFocus: null,
            sourceContext: null,
            sourcePickerOpen: false,
            sourceRequestId: 0,
            resumeKey: '',
            resumeItem: null,
            resumeSeason: 1,
            resumeEpisode: 1,
            resumeTimer: null
        }
    };

    function escapeHTML(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeText(value, fallback) {
        var text = String(value == null ? '' : value).trim();
        return text || (fallback || '');
    }

    function safeUrl(value) {
        var text = String(value == null ? '' : value).trim();
        if (!text) return '';
        if (/^(https?:|data:image\/)/i.test(text)) return text;
        if (text.charAt(0) === '/') return text;
        return '';
    }

    function queryString(values) {
        var parts = [];
        Object.keys(values).forEach(function (key) {
            if (values[key] === undefined || values[key] === null) return;
            parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(values[key])));
        });
        return parts.join('&');
    }

    function normalizeBase(value) {
        var input = String(value || '').trim();
        if (!input) throw new Error('Telefon adresini veya IP adresini girin.');
        if (!/^https?:\/\//i.test(input)) input = 'http://' + input;

        var parsed;
        try {
            parsed = new URL(input);
        } catch (err) {
            throw new Error('Adres geçerli görünmüyor. Örnek: 192.168.1.42:8085.');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('http:// veya https:// ile başlayan bir adres kullanın.');
        }
        if (parsed.username || parsed.password) {
            throw new Error('Sunucu adresini kullanıcı adı veya parola eklemeden girin.');
        }
        if (!parsed.port && parsed.protocol === 'http:') parsed.port = '8085';
        var path = parsed.pathname.replace(/\/+$/, '');
        if (path && path !== '/') throw new Error('Yol eklemeden yalnızca sunucu adresini girin.');
        return parsed.protocol + '//' + parsed.host;
    }

    function xhrRequest(url, options) {
        options = options || {};
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            var method = options.method || 'GET';
            xhr.open(method, url, true);
            xhr.timeout = options.timeout || 12000;
            xhr.setRequestHeader('Accept', 'application/json');
            var authHeader = basicAuthorizationHeader(url);
            if (authHeader) xhr.setRequestHeader('Authorization', authHeader);
            if (options.body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
            xhr.onload = function () {
                if (xhr.status === 401) { reject(new Error('Atlas erişimi reddedildi. Telefonun LAN kullanıcı adı ve parolasını kontrol edin.')); return; }
                var text = xhr.responseText || '';
                var data;
                try { data = text ? JSON.parse(text) : {}; }
                catch (err) { reject(new Error('Sunucu okunamayan bir yanıt döndürdü.')); return; }
                if (xhr.status < 200 || xhr.status >= 300) {
                    var serverError = data && data.error ? String(data.error) : ('HTTP ' + xhr.status);
                    reject(new Error(serverError));
                    return;
                }
                resolve(data);
            };
            xhr.onerror = function () { reject(new Error('Sunucuya ulaşılamadı. TV ile telefonun aynı Wi-Fi ağına bağlı olduğundan emin olun.')); };
            xhr.ontimeout = function () { reject(new Error('Sunucu zamanında yanıt vermedi.')); };
            xhr.onabort = function () { reject(new Error('İstek iptal edildi.')); };
            try { xhr.send(options.body !== undefined ? JSON.stringify(options.body) : null); }
            catch (err) { reject(err); }
        });
    }

    function requestJSON(base, path, timeout) {
        return xhrRequest(base.replace(/\/$/, '') + path, { timeout: timeout || 20000 });
    }

    function api(path, timeout) {
        if (!state.base) return Promise.reject(new Error('Önce Atlas telefonunu bağlayın.'));
        return requestJSON(state.base, path, timeout);
    }

    function postAPI(path, body, timeout) {
        if (!state.base) return Promise.reject(new Error('Önce Atlas telefonunu bağlayın.'));
        return xhrRequest(state.base.replace(/\/$/, '') + path, {
            method: 'POST', body: body, timeout: timeout || 20000
        });
    }

    function readStoredList(key) {
        try { var value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
        catch (err) { return []; }
    }

    function saveStoredList(key, list) {
        try { localStorage.setItem(key, JSON.stringify(list)); } catch (err) {}
    }

    function readStoredAuth() {
        try { var value = JSON.parse(localStorage.getItem(STORAGE_LAN_AUTH) || '{}'); return value && typeof value === 'object' ? value : {}; }
        catch (err) { return {}; }
    }

    function credentialsFor(base) {
        var saved = readStoredAuth()[base];
        return saved && saved.username && saved.password ? saved : null;
    }

    function rememberCredentials(base, username, password, remember) {
        var store = readStoredAuth();
        if (remember && username && password) store[base] = { username: username, password: password };
        else delete store[base];
        try { localStorage.setItem(STORAGE_LAN_AUTH, JSON.stringify(store)); } catch (err) {}
    }

    function basicAuthorizationHeader(url) {
        if (!state.lanUsername || !state.lanPassword || !state.authBase) return '';
        try {
            if (new URL(url).origin !== new URL(state.authBase).origin) return '';
            return 'Basic ' + btoa(unescape(encodeURIComponent(state.lanUsername + ':' + state.lanPassword)));
        } catch (err) { return ''; }
    }

    function playbackUrlWithAuth(url) {
        if (!state.lanUsername || !state.lanPassword || !state.authBase) return url;
        try { if (new URL(url).origin !== new URL(state.authBase).origin) return url; } catch (err) { return url; }
        var protocol = url.indexOf('://');
        if (protocol < 0) return url;
        var authorityStart = protocol + 3;
        return url.slice(0, authorityStart) + encodeURIComponent(state.lanUsername) + ':' + encodeURIComponent(state.lanPassword) + '@' + url.slice(authorityStart);
    }

    function toggleLiveFavorite(channel) {
        if (!channel) return;
        var id = String(channel.id);
        var index = state.liveFavorites.findIndex(function (entry) { return String(entry.id) === id; });
        if (index >= 0) state.liveFavorites.splice(index, 1);
        else state.liveFavorites.unshift({ id: id, name: channel.name, logo: channel.logo || '', group: channel.clean_group || channel.group || '' });
        saveStoredList(STORAGE_FAVORITES, state.liveFavorites);
        updateLiveGrid();
    }

    function recordWatchPosition(positionMs) {
        var player = state.player;
        if (!player.resumeKey || !player.resumeItem) return;
        var item = player.resumeItem;
        var entry = {
            key: player.resumeKey, id: item.id, type: item.type, title: item.title,
            year: item.year || '', poster_url: item.poster_url || '', backdrop_url: item.backdrop_url || '',
            overview: item.overview || '', season: player.resumeSeason, episode: player.resumeEpisode,
            position_ms: Math.max(0, Math.floor(positionMs || 0)), updated_at: Date.now()
        };
        state.continueWatching = [entry].concat(state.continueWatching.filter(function (old) { return old.key !== entry.key; })).slice(0, 30);
        state.watchHistory = [entry].concat(state.watchHistory.filter(function (old) { return old.key !== entry.key; })).slice(0, 80);
        saveStoredList(STORAGE_CONTINUE, state.continueWatching);
        saveStoredList(STORAGE_HISTORY, state.watchHistory);
    }

    function getContinueEntry(item) {
        return state.continueWatching.find(function (watch) { return Number(watch.id) === Number(item && item.id) && String(watch.type) === String(item && item.type); }) || null;
    }

    function getResumePosition(item, season, episode) {
        var key = String(item.type) + ':' + String(item.id) + ':s' + Number(season || 1) + 'e' + Number(episode || 1);
        var entry = state.continueWatching.find(function (watch) { return watch.key === key; });
        return entry ? Number(entry.position_ms || 0) : 0;
    }

    function toast(message, duration) {
        var el = $('#toast');
        if (!el) return;
        el.textContent = message;
        el.classList.add('visible');
        window.clearTimeout(toast._timer);
        toast._timer = window.setTimeout(function () { el.classList.remove('visible'); }, duration || 2800);
    }

    function setConnectedChrome() {
        var shell = $('#appShell');
        var badge = $('#connectionBadge');
        var sidebarLabel = $('#sidebarServer');
        if (shell) shell.classList.toggle('disconnected', !state.base);
        if (badge) {
            badge.classList.toggle('online', !!state.base);
            var label = badge.querySelector('span');
            if (label) label.textContent = state.base ? 'Bağlı · ' + shortServerLabel(state.base) : 'Bağlı değil';
        }
        if (sidebarLabel) sidebarLabel.textContent = state.base ? shortServerLabel(state.base) : 'Cihaz seçin';
    }

    function shortServerLabel(base) {
        if (!base) return 'Cihaz seçin';
        try { return new URL(base).host; } catch (err) { return base; }
    }

    function saveServers() {
        try { localStorage.setItem(STORAGE_SERVERS, JSON.stringify(state.savedServers.slice(0, 8))); } catch (err) {}
    }

    function loadSavedServers() {
        try {
            var raw = localStorage.getItem(STORAGE_SERVERS) || '[]';
            var parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) state.savedServers = parsed.filter(function (item) { return item && item.url; });
        } catch (err) { state.savedServers = []; }
    }

    function rememberServer(base, status) {
        var label = (status && status.lan && status.lan.primary_ip) ? 'Atlas telefonu · ' + status.lan.primary_ip : 'Atlas sunucusu · ' + shortServerLabel(base);
        var list = state.savedServers.filter(function (item) { return item.url !== base; });
        list.unshift({ url: base, label: label });
        state.savedServers = list.slice(0, 8);
        saveServers();
        try { localStorage.setItem(STORAGE_LAST, base); } catch (err) {}
    }

    function forgetServer(base) {
        state.savedServers = state.savedServers.filter(function (item) { return item.url !== base; });
        rememberCredentials(base, '', '', false);
        saveServers();
        if (localStorage.getItem(STORAGE_LAST) === base) {
            try { localStorage.removeItem(STORAGE_LAST); } catch (err) {}
        }
        renderDevices();
    }

    function setScreen(screen) {
        state.screen = screen;
        updateNav();
        if (screen === 'devices') renderDevices();
        else if (screen === 'home') loadHome(false);
        else if (screen === 'live') loadLive(false);
        else if (screen === 'search') renderSearch();
        else if (screen === 'library') loadLibrary(false);
        else if (screen === 'catalog') renderCatalog();
        focusDefault();
    }

    function updateNav() {
        $$('.nav-button').forEach(function (button) {
            var active = button.getAttribute('data-tab') === state.screen;
            button.classList.toggle('active', active);
            button.disabled = !state.base;
        });
    }

    function focusDefault() {
        window.setTimeout(function () {
            if (state.player.active) return;
            var el = $('#content .autofocus') || $('#content .focusable') || $('#content button') || $('#content input');
            if (el && typeof el.focus === 'function') el.focus();
        }, 80);
    }

    function setContent(markup) {
        var content = $('#content');
        if (content) content.innerHTML = markup;
        setConnectedChrome();
        updateNav();
    }

    function renderDevices() {
        state.screen = 'devices';
        var address = state.inputAddress || state.base || '';
        var savedMarkup = '';
        if (state.savedServers.length) {
            savedMarkup = '<div class="saved-heading"><span>Kayıtlı telefonlar ve sunucular</span><span>' + state.savedServers.length + ' kayıtlı</span></div><div class="device-list">' + state.savedServers.map(function (item) {
                return '<div class="device-row"><div class="device-symbol">▣</div><div class="device-copy"><strong>' + escapeHTML(item.label || shortServerLabel(item.url)) + '</strong><span>' + escapeHTML(item.url) + '</span></div><button class="primary-button focusable" type="button" data-action="connect-saved" data-base="' + escapeHTML(item.url) + '">Bağlan</button><button class="quiet-button focusable" type="button" data-action="forget-server" data-base="' + escapeHTML(item.url) + '" aria-label="Sunucuyu unut">×</button></div>';
            }).join('') + '</div>';
        }
        var foundMarkup = state.scanResults.length ? '<div class="device-list" id="scanDevices">' + state.scanResults.map(deviceRow).join('') + '</div>' : '<div class="device-list" id="scanDevices"></div>';
        var progressText = state.scanBusy ? 'Kontrol ediliyor: ' + state.scanProgress + ' / ' + state.scanTotal + ' adres, TV ağında…' : (state.scanInfo || 'TV yerel ağda Atlas sunucusunu arayacak.');
        var progressWidth = state.scanTotal ? Math.round((state.scanProgress / state.scanTotal) * 100) : 0;

        setContent(
            '<div class="connection-page">' +
                '<div class="eyebrow">Samsung TV için Atlas</div>' +
                '<h1 class="page-heading">Telefonunuzu seçin</h1>' +
                '<p class="page-subtitle">Bu TV’yi Android telefonunuzda çalışan Atlas sunucusuna bağlayın. Metin alanından Geri tuşuyla çıkabilirsiniz.</p>' +
                (state.connectError ? '<div class="error-state" style="min-height:100px;padding:18px 24px;margin-bottom:18px"><strong>Bağlantı kurulamadı</strong><p>' + escapeHTML(state.connectError) + '</p></div>' : '') +
                '<div class="connection-layout">' +
                    '<section class="connection-card">' +
                        '<div class="eyebrow">Elle bağlantı</div><h2>Telefon adresini girin</h2>' +
                        '<p>Telefonda Atlas Ayarları’ndan <b>Yerel Ağ Paylaşımı</b>nı açın. Koruma etkinse LAN kullanıcı adı ve parolasını da girin.</p>' +
                        '<form id="connectForm" class="connection-form"><input id="serverAddress" class="text-field focusable autofocus" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="192.168.1.42:8085" value="' + escapeHTML(address) + '"><button class="primary-button focusable" type="submit" ' + (state.connectBusy ? 'disabled' : '') + '>' + (state.connectBusy ? 'Bağlanıyor…' : 'Bağlan') + '</button><div class="connection-auth"><input id="lanUsername" class="text-field focusable" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="LAN kullanıcı adı (koruma açıksa)" value="' + escapeHTML(state.lanUsername) + '"><input id="lanPassword" class="text-field focusable" type="password" autocomplete="current-password" placeholder="LAN parolası" value="' + escapeHTML(state.lanPassword) + '"></div><label class="remember-auth"><input id="rememberLanAuth" type="checkbox" ' + (state.rememberLanAuth ? 'checked' : '') + '> Bu TV’de kimlik bilgilerimi hatırla</label><p class="auth-warning">LAN erişim bilgileri profil PIN’inizden farklıdır. Parola TV’de yerel olarak saklanır. HTTP Basic Auth trafiği şifrelemez; yalnızca güvendiğiniz ev ağında kullanın.</p></form>' +
                        '<div class="device-tips"><div class="tip"><b>1 · Atlas’ı başlatın</b><span>Android telefonunuzda Atlas’ı açıp sunucuyu başlatın.</span></div><div class="tip"><b>2 · Yerel ağda paylaşın</b><span>Atlas Ayarları’ndan Yerel Ağ Paylaşımı’nı etkinleştirin.</span></div><div class="tip"><b>3 · Aynı Wi-Fi ağı</b><span>TV ve telefon aynı yerel ağa bağlı olmalı.</span></div></div>' +
                        savedMarkup +
                    '</section>' +
                    '<section class="connection-card scan-card">' +
                        '<div class="eyebrow">Otomatik bulma</div><div class="scan-heading"><h2>Bu ağda Atlas’ı bulun</h2><button class="secondary-button focusable" type="button" data-action="scan" ' + (state.scanBusy ? 'disabled' : '') + '>' + (state.scanBusy ? 'Aranıyor…' : '⌕  Telefonu bul') + '</button></div>' +
                        '<p>Otomatik bulma, kimlik doğrulaması gerektirmeyen Atlas sunucularını bulabilir. LAN korumalı telefonlar için adresi ve LAN kullanıcı adı/parolasını elle girin.</p>' +
                        '<div id="scanDetail" class="scan-detail">' + escapeHTML(progressText) + '</div>' +
                        '<div class="progress-track"><div id="scanProgress" class="progress-bar" style="width:' + progressWidth + '%"></div></div>' +
                        foundMarkup +
                        '<p class="device-help">Telefonun IP adresi Atlas Ayarları’nda veya Wi-Fi ayrıntılarında görünür. Sunucu adresi genellikle <b>http://TELEFON-IP:8085</b>.</p>' +
                    '</section>' +
                '</div>' +
            '</div>'
        );
        setConnectedChrome();
        focusDefault();
    }

    function deviceRow(device) {
        return '<div class="device-row"><div class="device-symbol">▣</div><div class="device-copy"><strong>' + escapeHTML(device.label) + '</strong><span>' + escapeHTML(device.url) + ' · ' + escapeHTML(device.counts || 'Atlas sunucusu bulundu') + '</span></div><button class="primary-button focusable" type="button" data-action="connect-found" data-base="' + escapeHTML(device.url) + '">Telefonu seç</button></div>';
    }

    function showDeviceConnectionError(message) {
        state.connectError = message;
        state.connectBusy = false;
        renderDevices();
        toast(message, 3500);
    }

    function connectToServer(value, silent) {
        var base;
        state.inputAddress = String(value || '');
        try { base = normalizeBase(value); }
        catch (err) {
            if (!silent) showDeviceConnectionError(err.message);
            return Promise.reject(err);
        }
        if (!silent) {
            var usernameInput = $('#lanUsername');
            var passwordInput = $('#lanPassword');
            var rememberInput = $('#rememberLanAuth');
            var enteredUsername = usernameInput ? usernameInput.value.trim() : state.lanUsername;
            var enteredPassword = passwordInput ? passwordInput.value : state.lanPassword;
            var savedCredentials = credentialsFor(base);
            if (savedCredentials && (!enteredUsername || !enteredPassword || state.authBase !== base)) {
                state.lanUsername = savedCredentials.username;
                state.lanPassword = savedCredentials.password;
                state.rememberLanAuth = true;
            } else {
                state.lanUsername = enteredUsername;
                state.lanPassword = enteredPassword;
                state.rememberLanAuth = !!(rememberInput && rememberInput.checked);
            }
        } else {
            var storedCredentials = credentialsFor(base);
            state.lanUsername = storedCredentials ? storedCredentials.username : '';
            state.lanPassword = storedCredentials ? storedCredentials.password : '';
            state.rememberLanAuth = !!storedCredentials;
        }
        state.authBase = state.lanUsername && state.lanPassword ? base : '';
        state.connectBusy = true;
        state.connectError = '';
        if (!silent) {
            var connectButton = $('#connectForm button[type="submit"]');
            if (connectButton) { connectButton.disabled = true; connectButton.textContent = 'Bağlanıyor…'; }
            var errorBox = $('.connection-page .error-state');
            if (errorBox) errorBox.remove();
        }
        return requestJSON(base, '/api/status', 7000).then(function (status) {
            if (!status || status.status !== 'ok') throw new Error('Bu adres yanıt verdi ancak bir Atlas sunucusu değil.');
            state.base = base;
            state.inputAddress = base;
            state.status = status;
            state.home = null;
            state.homeError = '';
            state.liveLoaded = false;
            state.libraryLoaded = false;
            state.connectBusy = false;
            state.connectError = '';
            rememberServer(base, status);
            rememberCredentials(base, state.lanUsername, state.lanPassword, state.rememberLanAuth);
            state.screen = 'home';
            setConnectedChrome();
            loadHome(false);
            toast('Bağlanıldı: ' + shortServerLabel(base));
            return status;
        }).catch(function (err) {
            state.connectBusy = false;
            if (silent) {
                state.base = '';
                state.status = null;
                state.screen = 'devices';
                renderDevices();
            } else {
                showDeviceConnectionError(err.message || 'Bu sunucuya bağlanılamadı.');
            }
            throw err;
        });
    }

    function getTvNetworkInfo() {
        var ip = '';
        var mask = '';
        try {
            if (window.webapis && webapis.network) {
                ip = webapis.network.getIp() || '';
                mask = webapis.network.getSubnetMask() || '';
            }
        } catch (err) {}
        return { ip: ip, mask: mask };
    }

    function ipToInt(ip) {
        var parts = String(ip || '').split('.');
        if (parts.length !== 4) return null;
        var nums = parts.map(function (part) { return Number(part); });
        for (var i = 0; i < 4; i++) if (nums[i] < 0 || nums[i] > 255 || Math.floor(nums[i]) !== nums[i]) return null;
        return (((nums[0] << 24) >>> 0) + (nums[1] << 16) + (nums[2] << 8) + nums[3]) >>> 0;
    }

    function intToIP(number) {
        return [number >>> 24, (number >>> 16) & 255, (number >>> 8) & 255, number & 255].join('.');
    }

    function networkTargets(ip, mask) {
        var ipNumber = ipToInt(ip);
        var maskNumber = ipToInt(mask || '255.255.255.0');
        if (ipNumber === null) return null;
        if (maskNumber === null) maskNumber = 0xffffff00;
        var bits = 0;
        var sawZero = false;
        for (var bit = 31; bit >= 0; bit--) {
            var set = ((maskNumber >>> bit) & 1) === 1;
            if (set && sawZero) { maskNumber = 0xffffff00; bits = 24; break; }
            if (set) bits++; else sawZero = true;
        }
        var hostBits = 32 - bits;
        if (hostBits <= 1 || hostBits > 10) {
            maskNumber = 0xffffff00;
            bits = 24;
            hostBits = 8;
        }
        var network = (ipNumber & maskNumber) >>> 0;
        var broadcast = (network | (~maskNumber >>> 0)) >>> 0;
        var count = broadcast - network - 1;
        if (count < 1 || count > 1022) return null;
        var list = [];
        for (var n = network + 1; n < broadcast; n++) {
            if ((n >>> 0) !== ipNumber) list.push(intToIP(n >>> 0));
        }
        return list;
    }

    function scanNetwork() {
        if (state.scanBusy) return;
        var network = getTvNetworkInfo();
        var targets = networkTargets(network.ip, network.mask);
        state.scanResults = [];
        if (!targets) {
            state.scanBusy = false;
            state.scanInfo = network.ip ? 'TV’nin alt ağı belirlenemedi. Telefonun IP adresini elle girin.' : 'Samsung ağ bilgisi alınamadı. Telefonun IP adresini elle girin.';
            renderDevices();
            return;
        }
        state.scanBusy = true;
        state.scanInfo = 'TV adresi: ' + network.ip + ' · 8085 bağlantı noktasında Atlas aranıyor';
        state.scanProgress = 0;
        state.scanTotal = targets.length;
        renderDevices();

        var nextIndex = 0;
        var completed = 0;
        var workers = [];
        var workerCount = Math.min(36, targets.length);
        for (var workerIndex = 0; workerIndex < workerCount; workerIndex++) {
            workers.push((function () {
                return (async function () {
                    while (true) {
                        var index = nextIndex++;
                        if (index >= targets.length) return;
                        var ip = targets[index];
                        var base = 'http://' + ip + ':8085';
                        try {
                            var status = await requestJSON(base, '/api/status', 850);
                            if (status && status.status === 'ok' && typeof status.providers_count === 'number' && typeof status.live_channels_count === 'number') {
                                var already = state.scanResults.some(function (item) { return item.url === base; });
                                if (!already) {
                                    var lanIP = status.lan && status.lan.primary_ip ? status.lan.primary_ip : ip;
                                    state.scanResults.push({
                                        url: base,
                                        label: 'Atlas telefonu · ' + lanIP,
                                        counts: (status.live_channels_count || 0) + ' kanal · ' + (status.providers_count || 0) + ' sağlayıcı',
                                        status: status
                                    });
                                    state.scanResults.sort(function (a, b) { return a.url.localeCompare(b.url); });
                                    updateScanResults();
                                }
                            }
                        } catch (err) {}
                        completed++;
                        state.scanProgress = completed;
                        if (completed % 12 === 0 || completed === targets.length) updateScanProgress();
                    }
                })();
            })());
        }
        Promise.all(workers).then(function () {
            state.scanBusy = false;
            state.scanInfo = state.scanResults.length ? 'Bu ağda ' + state.scanResults.length + ' Atlas sunucusu bulundu.' : 'Atlas sunucusu bulunamadı. Telefonda Yerel Ağ Paylaşımı’nı etkinleştirip yeniden deneyin veya IP adresini girin.';
            updateScanProgress();
        });
    }

    function updateScanProgress() {
        var detail = $('#scanDetail');
        var bar = $('#scanProgress');
        if (detail) {
            if (state.scanBusy) detail.textContent = 'Kontrol ediliyor: ' + state.scanProgress + ' / ' + state.scanTotal + ' adres, TV ağında…';
            else detail.textContent = state.scanInfo;
        }
        if (bar) bar.style.width = (state.scanTotal ? Math.round((state.scanProgress / state.scanTotal) * 100) : 0) + '%';
        var button = $('[data-action="scan"]');
        if (button && !state.scanBusy) { button.disabled = false; button.textContent = '⌕  Telefonu bul'; }
    }

    function updateScanResults() {
        var list = $('#scanDevices');
        if (!list) return;
        list.innerHTML = state.scanResults.map(deviceRow).join('');
    }

    function loadHome(force) {
        state.screen = 'home';
        updateNav();
        if (!state.base) { renderDevices(); return; }
        if (state.home && !force) { renderHome(); return; }
        if (state.homeLoading) { renderHomeLoading(); return; }
        state.homeLoading = true;
        state.homeError = '';
        renderHomeLoading();
        api('/api/tmdb/home', 45000).then(function (data) {
            state.home = data || {};
            state.homeLoading = false;
            state.homeError = '';
            renderHome();
        }).catch(function (err) {
            state.homeLoading = false;
            state.homeError = err.message || 'Katalog yüklenemedi.';
            renderHome();
        });
    }

    function renderHomeLoading() {
        setContent('<div class="loading-state"><div class="spinner"></div><strong>Atlas yükleniyor</strong><span>Telefona bağlanılıyor ve katalog yükleniyor…</span></div>');
    }

    function normalizeMedia(item) {
        if (!item) return null;
        return {
            id: Number(item.id || item.tmdb_id || 0),
            title: safeText(item.title || item.name, 'Başlıksız'),
            original_title: safeText(item.original_title || item.originalTitle, ''),
            year: safeText(item.year, ''),
            type: safeText(item.type || item.media_type, 'movie'),
            poster_url: safeText(item.poster_url || item.posterUrl, ''),
            backdrop_url: safeText(item.backdrop_url || item.backdropUrl, ''),
            overview: safeText(item.overview, ''),
            rating: Number(item.rating || 0),
            genres: Array.isArray(item.genres) ? item.genres : []
        };
    }

    function registerMedia(item) {
        var media = normalizeMedia(item);
        if (!media) return '';
        var key = media.type + ':' + media.id;
        state.mediaByKey[key] = media;
        return key;
    }

    function mediaKind(item) {
        if (!item) return 'İçerik';
        if (item.type === 'series' || item.type === 'tv') return 'Dizi';
        if (item.type === 'anime') return 'Anime';
        return 'Film';
    }

    function mediaCards(items) {
        if (!Array.isArray(items) || !items.length) return '<div class="empty-state" style="min-height:125px;padding:22px"><span>Şu anda gösterilecek içerik yok.</span></div>';
        return '<div class="media-row">' + items.slice(0, 16).map(function (raw) {
            var item = normalizeMedia(raw);
            if (!item || !item.id) return '';
            var key = registerMedia(item);
            var poster = safeUrl(item.poster_url);
            var rating = item.rating > 0 ? '<span class="card-rating">★ ' + escapeHTML(item.rating.toFixed(1)) + '</span>' : '';
            return '<button class="media-card focusable" type="button" data-action="open-media" data-key="' + escapeHTML(key) + '"><div class="poster' + (poster ? '' : ' broken') + '">' +
                (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') +
                '<span class="poster-fallback">' + escapeHTML(item.title) + '</span>' + rating +
                '</div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + escapeHTML(item.year || mediaKind(item)) + ' · ' + escapeHTML(mediaKind(item)) + '</div></button>';
        }).join('') + '</div>';
    }

    function section(title, items, caption, category, type) {
        if (!Array.isArray(items) || !items.length) return '';
        var seeAll = '<button class="quiet-button focusable" type="button" data-action="open-catalog" data-title="' + escapeHTML(title) + '" data-category="' + escapeHTML(category || '') + '" data-type="' + escapeHTML(type || '') + '">Tümünü gör  ›</button>';
        return '<section class="section"><div class="section-heading"><div><h2>' + escapeHTML(title) + '</h2><span>' + escapeHTML(caption || '') + '</span></div>' + seeAll + '</div>' + mediaCards(items) + '</section>';
    }

    function renderContinueWatching() {
        if (!state.continueWatching.length) return '';
        var cards = state.continueWatching.slice(0, 12).map(function (entry) {
            var item = normalizeMedia(entry);
            if (!item || !item.id) return '';
            var key = registerMedia(item);
            var poster = safeUrl(item.poster_url);
            var progress = Number(entry.position_ms || 0);
            return '<button class="media-card focusable" type="button" data-action="resume-media" data-key="' + escapeHTML(key) + '" data-season="' + Number(entry.season || 1) + '" data-episode="' + Number(entry.episode || 1) + '"><div class="poster' + (poster ? '' : ' broken') + '">' + (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') + '<span class="poster-fallback">' + escapeHTML(item.title) + '</span><span class="resume-badge">Devam et · ' + (progress ? Math.floor(progress / 60000) + ' dk' : 'Başlat') + '</span></div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + (item.type === 'movie' ? 'Film' : 'S' + Number(entry.season || 1) + ' · B' + Number(entry.episode || 1)) + '</div></button>';
        }).join('');
        return '<section class="section"><div class="section-heading"><div><h2>İzlemeye devam et</h2><span>Bu TV’de kaldığınız yerden</span></div></div><div class="media-row">' + cards + '</div></section>';
    }

    var GENRE_IDS = { 'Aksiyon':28,'Macera':12,'Animasyon':16,'Komedi':35,'Suç':80,'Belgesel':99,'Dram':18,'Aile':10751,'Fantastik':14,'Korku':27,'Gizem':9648,'Romantik':10749,'Bilim Kurgu':878,'Bilim Kurgu & Fantazi':878,'Gerilim':53,'Tarih':36,'Savaş':10752,'Vahşi Batı':37 };


    function renderHome() {
        if (state.homeError && !state.home) {
            setContent('<div class="error-state"><strong>Atlas’a bağlanıldı ancak katalog yüklenemedi</strong><p>' + escapeHTML(state.homeError) + '</p><button class="primary-button focusable autofocus" type="button" data-action="retry-home">Yeniden dene</button><button class="quiet-button focusable" type="button" data-action="devices">Başka sunucu seç</button></div>');
            return;
        }
        var home = state.home || {};
        var hero = normalizeMedia(home.hero);
        var heroMarkup = '';
        if (hero && hero.id) {
            var heroKey = registerMedia(hero);
            var backdrop = safeUrl(hero.backdrop_url || hero.poster_url);
            heroMarkup = '<section class="hero">' + (backdrop ? '<img class="hero-art" src="' + escapeHTML(backdrop) + '" alt="">' : '') +
                '<div class="hero-copy"><div class="eyebrow">Atlas’ta öne çıkan</div><h1 class="hero-title">' + escapeHTML(hero.title) + '</h1>' +
                '<div class="hero-meta">' + (hero.rating > 0 ? '<span class="rating">★ ' + escapeHTML(hero.rating.toFixed(1)) + '</span>' : '') + (hero.year ? '<span>' + escapeHTML(hero.year) + '</span>' : '') + '<span>' + escapeHTML(mediaKind(hero)) + '</span></div>' +
                '<p class="hero-overview">' + escapeHTML(hero.overview || 'Bu içeriği ve daha fazlasını Atlas’ta keşfedin.') + '</p>' +
                '<div class="hero-actions"><button class="primary-button focusable autofocus" type="button" data-action="open-media" data-key="' + escapeHTML(heroKey) + '">▶  Ayrıntıları gör</button><button class="secondary-button focusable" type="button" data-action="play-quick" data-key="' + escapeHTML(heroKey) + '">Şimdi oynat</button></div></div></section>';
        } else {
            heroMarkup = '<section class="hero"><div class="hero-copy"><div class="eyebrow">Telefona bağlanıldı</div><h1 class="hero-title">Atlas deneyimi büyük ekranda.</h1><p class="hero-overview">Android Atlas sunucunuzdaki filmleri, dizileri, animeleri ve canlı kanalları keşfedin.</p><div class="hero-actions"><button class="primary-button focusable autofocus" type="button" data-action="tab" data-tab="live">◉  Canlı TV’ye göz at</button><button class="secondary-button focusable" type="button" data-action="tab" data-tab="search">İçerik ara</button></div></div></section>';
        }
        var allItems = [].concat(home.trending || [], home.popular_movies || [], home.popular_series || [], home.popular_anime || [], home.top_rated_movies || [], home.top_rated_series || []);
        var genreCounts = {};
        allItems.forEach(function (entry) { (entry.genres || []).forEach(function (genre) { if (genre) genreCounts[genre] = (genreCounts[genre] || 0) + 1; }); });
        var genres = Object.keys(genreCounts).sort(function (a,b) { return genreCounts[b] - genreCounts[a]; }).slice(0, 10);
        if (!genres.length) genres = Object.keys(GENRE_IDS).slice(0, 8);
        var genreBar = '<section class="genre-discovery"><div class="section-heading"><div><h2>Türe göre keşfet</h2><span>İlgi alanınıza göre katalog</span></div></div><div class="genre-row">' + genres.map(function (genre) { return '<button class="genre-chip focusable" type="button" data-action="open-catalog" data-title="' + escapeHTML(genre) + ' keşfet" data-genre="' + Number(GENRE_IDS[genre] || 28) + '">' + escapeHTML(genre) + '  ›</button>'; }).join('') + '</div></section>';
        var markup = '<div class="home-page">' + heroMarkup + renderContinueWatching() + genreBar;
        markup += section('Şu anda gündemde', home.trending, 'Sizin için seçtik', 'trending', '');
        markup += section('Popüler filmler', home.popular_movies, 'Filmler', 'popular_movies', 'movie');
        markup += section('Popüler diziler', home.popular_series, 'Dizi', 'popular_series', 'series');
        markup += section('Popüler animeler', home.popular_anime, 'Anime', 'popular_anime', 'anime');
        markup += section('En yüksek puanlı filmler', home.top_rated_movies, 'En yüksek puanlılar', 'top_rated_movies', 'movie');
        markup += section('En yüksek puanlı diziler', home.top_rated_series, 'En yüksek puanlılar', 'top_rated_series', 'series');
        if (!home.hero && !home.trending && !home.popular_movies && !home.popular_series && !home.popular_anime) {
            markup += '<div class="empty-state"><strong>Henüz katalog içeriği yok</strong><p>Telefonun internet bağlantısını kontrol edip Atlas’ı yeniden yükleyin.</p><button class="primary-button focusable" data-action="retry-home">Kataloğu yenile</button></div>';
        }
        markup += '</div>';
        setContent(markup);
        focusDefault();
    }

    function openCatalog(title, category, type, genreId, personId) {
        state.catalogBackScreen = state.screen === 'details' ? 'details' : 'home';
        state.catalog = { title: title || 'Keşfet', category: category || '', type: type || '', genreId: Number(genreId || 0), personId: Number(personId || 0), page: 1, items: [], loading: true, error: '', hasMore: true };
        renderCatalog();
        loadCatalogPage(1, true);
    }

    function loadCatalogPage(page, reset) {
        var c = state.catalog;
        c.loading = true; c.error = '';
        if (reset) c.items = [];
        renderCatalog();
        var path = c.personId ? '/api/tmdb/person?id=' + c.personId : '/api/tmdb/discover?' + queryString({ category: c.category, type: c.type, genre_id: c.genreId || undefined, page: page });
        api(path, 45000).then(function (data) {
            var entries = Array.isArray(data.items) ? data.items : [];
            c.items = (reset ? entries : c.items.concat(entries)).filter(function (item, index, all) { return all.findIndex(function (v) { return String(v.id) === String(item.id) && (v.type || v.media_type) === (item.type || item.media_type); }) === index; });
            c.page = page; c.hasMore = entries.length > 0 && !c.personId; c.loading = false; renderCatalog();
        }).catch(function (err) { c.loading = false; c.error = err.message || 'Katalog yüklenemedi'; renderCatalog(); });
    }

    function renderCatalog() {
        var c = state.catalog;
        var filters = c.genreId ? '<div class="genre-row catalog-filters">' + [['','Tümü'],['movie','Filmler'],['series','Diziler']].map(function (pair) { return '<button class="genre-chip focusable ' + (c.type === pair[0] ? 'selected' : '') + '" type="button" data-action="catalog-type" data-type="' + pair[0] + '">' + pair[1] + '</button>'; }).join('') + '</div>' : '';
        var cards = c.items.map(function (raw) { var item = normalizeMedia(raw); if (!item || !item.id) return ''; var key = registerMedia(item); var poster = safeUrl(item.poster_url); return '<button class="media-card focusable" type="button" data-action="open-media" data-key="' + escapeHTML(key) + '"><div class="poster' + (poster ? '' : ' broken') + '">' + (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') + '<span class="poster-fallback">' + escapeHTML(item.title) + '</span>' + (item.rating ? '<span class="card-rating">★ ' + Number(item.rating).toFixed(1) + '</span>' : '') + '</div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + escapeHTML(item.year || mediaKind(item)) + '</div></button>'; }).join('');
        var body = c.error ? '<div class="error-state"><strong>Keşif yüklenemedi</strong><p>' + escapeHTML(c.error) + '</p><button class="primary-button focusable" data-action="catalog-more">Yeniden dene</button></div>' : (cards ? '<div class="results-grid">' + cards + '</div>' : (c.loading ? '<div class="loading-state"><div class="spinner"></div><span>İçerikler yükleniyor…</span></div>' : '<div class="empty-state">Bu kategoride içerik bulunamadı.</div>'));
        if (!c.error && c.items.length && !c.personId && c.hasMore) body += '<div class="catalog-more"><button class="secondary-button focusable" type="button" data-action="catalog-more" ' + (c.loading ? 'disabled' : '') + '>' + (c.loading ? 'Yükleniyor…' : 'Daha fazla yükle') + '</button></div>';
        setContent('<div class="catalog-page"><button class="quiet-button focusable autofocus" type="button" data-action="catalog-back">‹  Ana sayfaya dön</button><div class="eyebrow">Atlas kataloğu</div><h1 class="page-heading">' + escapeHTML(c.title) + '</h1><p class="page-subtitle">' + c.items.length + ' içerik · Sayfa ' + c.page + '</p>' + filters + body + '</div>');
        state.screen = 'catalog'; updateNav(); focusDefault();
    }

    function renderSearch() {
        state.screen = 'search';
        updateNav();
        var typedResults = state.searchResults.filter(function (raw) { return state.searchType === 'all' || String(raw.type || raw.media_type || 'movie') === state.searchType; });
        var typeFilters = '<div class="genre-row search-filters">' + [['all','Tümü'],['movie','Filmler'],['series','Diziler'],['anime','Animeler']].map(function (pair) { return '<button class="genre-chip focusable ' + (state.searchType === pair[0] ? 'selected' : '') + '" type="button" data-action="search-type" data-type="' + pair[0] + '">' + pair[1] + '</button>'; }).join('') + '</div>';
        var recentMarkup = !state.searchQuery && state.recentSearches.length ? '<div class="recent-searches"><strong>Son aramalar</strong>' + state.recentSearches.slice(0, 8).map(function (term) { return '<button class="quiet-button focusable" type="button" data-action="recent-search" data-query="' + escapeHTML(term) + '">↺  ' + escapeHTML(term) + '</button>'; }).join('') + '</div>' : '';
        var resultsMarkup = '';
        if (state.searchLoading) resultsMarkup = '<div class="loading-state"><div class="spinner"></div><strong>Atlas’ta aranıyor…</strong></div>';
        else if (state.searchError) resultsMarkup = '<div class="error-state"><strong>Arama başarısız</strong><p>' + escapeHTML(state.searchError) + '</p></div>';
        else if (state.searchQuery && typedResults.length) resultsMarkup = '<div class="section-heading"><h2>Sonuçlar</h2><span>' + typedResults.length + ' eşleşme</span></div><div class="results-grid">' + typedResults.map(function (raw) {
            var item = normalizeMedia(raw);
            if (!item || !item.id) return '';
            var key = registerMedia(item);
            var poster = safeUrl(item.poster_url);
            return '<button class="media-card focusable" type="button" data-action="open-media" data-key="' + escapeHTML(key) + '"><div class="poster' + (poster ? '' : ' broken') + '">' + (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') + '<span class="poster-fallback">' + escapeHTML(item.title) + '</span>' + (item.rating ? '<span class="card-rating">★ ' + escapeHTML(Number(item.rating).toFixed(1)) + '</span>' : '') + '</div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + escapeHTML(item.year || mediaKind(item)) + ' · ' + escapeHTML(mediaKind(item)) + '</div></button>';
        }).join('') + '</div>';
        else if (state.searchQuery) resultsMarkup = '<div class="empty-state"><strong>İçerik bulunamadı</strong><p>Orijinal başlığı veya daha kısa bir arama terimini deneyin.</p></div>';
        else resultsMarkup = '<div class="empty-state"><strong>İzleyecek bir şey bulun</strong><p>Atlas’ta film, dizi ve anime başlıklarını arayın.</p></div>';

        setContent('<div class="search-page"><div class="eyebrow">Katalogda ara</div><h1 class="page-heading">Sıradaki içeriğinizi bulun</h1><p class="page-subtitle">Bağlı Atlas sunucunuzdaki film, dizi ve animeleri keşfedin. Aramak için Enter’a, metin alanından çıkmak için Geri’ye basın.</p><form id="searchForm" class="search-form"><input id="searchInput" class="text-field focusable autofocus" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Başlığa göre ara…" value="' + escapeHTML(state.searchQuery) + '"><button class="primary-button focusable" type="submit">⌕  Ara</button></form>' + recentMarkup + typeFilters + '<div id="searchResults">' + resultsMarkup + '</div></div>');
        if (state.searchQuery) {
            window.setTimeout(function () {
                // Do not refocus the text field after submit: some TVs reopen their on-screen keyboard on focus.
                var target = $('#searchResults .media-card') || $('#searchForm button[type="submit"]');
                if (target) target.focus();
            }, 80);
        } else {
            focusDefault();
        }
    }

    function runSearch(query) {
        var term = String(query || '').trim();
        state.searchQuery = term;
        state.searchError = '';
        if (term) { state.recentSearches = [term].concat(state.recentSearches.filter(function (old) { return old.toLowerCase() !== term.toLowerCase(); })).slice(0, 12); saveStoredList(STORAGE_SEARCH_HISTORY, state.recentSearches); }
        if (!term) {
            state.searchResults = [];
            state.searchLoading = false;
            renderSearch();
            return;
        }
        state.searchLoading = true;
        renderSearch();
        api('/api/search?q=' + encodeURIComponent(term), 45000).then(function (items) {
            state.searchResults = Array.isArray(items) ? items : [];
            state.searchLoading = false;
            state.searchError = '';
            renderSearch();
        }).catch(function (err) {
            state.searchLoading = false;
            state.searchError = err.message || 'Arama isteği başarısız oldu.';
            renderSearch();
        });
    }

    function loadLive(force) {
        state.screen = 'live';
        updateNav();
        if (!state.base) { renderDevices(); return; }
        if (state.liveLoaded && !force) { renderLive(); return; }
        if (state.liveLoading) { renderLiveLoading(); return; }
        state.liveLoading = true;
        state.liveError = '';
        renderLiveLoading();
        Promise.all([
            api('/api/live/channels', 45000),
            api('/api/live/epg', 45000).catch(function () { return { items: [] }; })
        ]).then(function (values) {
            var response = values[0] || {};
            state.liveChannels = Array.isArray(response.channels) ? response.channels : [];
            state.liveChannelById = {};
            state.liveChannels.forEach(function (channel) { state.liveChannelById[channel.id] = channel; });
            state.liveEPG = {};
            var items = values[1] && Array.isArray(values[1].items) ? values[1].items : [];
            items.forEach(function (item) {
                if (item.channel_id) state.liveEPG[item.channel_id] = item;
                if (item.channel_key) state.liveEPG[item.channel_key] = item;
            });
            state.liveLoaded = true;
            state.liveLoading = false;
            state.liveError = '';
            state.livePage = 0;
            renderLive();
        }).catch(function (err) {
            state.liveLoading = false;
            state.liveError = err.message || 'Canlı kanallar yüklenemedi.';
            renderLive();
        });
    }

    function renderLiveLoading() {
        setContent('<div class="loading-state"><div class="spinner"></div><strong>Canlı TV yükleniyor</strong><span>Telefonunuzdan kanallar ve program bilgileri alınıyor…</span></div>');
    }

    function getFilteredChannels() {
        var query = state.liveQuery.toLowerCase().trim();
        return state.liveChannels.filter(function (channel) {
            if (state.liveGroup === '__favorites__' && !state.liveFavorites.some(function (fav) { return String(fav.id) === String(channel.id); })) return false;
            var group = safeText(channel.clean_group || channel.group, 'Diğer');
            if (state.liveGroup && state.liveGroup !== '__favorites__' && group !== state.liveGroup) return false;
            if (!query) return true;
            return (String(channel.name || '') + ' ' + String(channel.id || '') + ' ' + group).toLowerCase().indexOf(query) >= 0;
        });
    }

    function renderLive() {
        state.screen = 'live';
        updateNav();
        if (state.liveError && !state.liveChannels.length) {
            setContent('<div class="error-state"><strong>Canlı TV yüklenemedi</strong><p>' + escapeHTML(state.liveError) + '</p><button class="primary-button focusable autofocus" type="button" data-action="retry-live">Yeniden dene</button></div>');
            return;
        }
        var groups = [];
        state.liveChannels.forEach(function (channel) {
            var group = safeText(channel.clean_group || channel.group, 'Diğer');
            if (groups.indexOf(group) < 0) groups.push(group);
        });
        var options = '<option value="">Tüm gruplar</option><option value="__favorites__" ' + (state.liveGroup === '__favorites__' ? 'selected' : '') + '>☆ Favori kanallar</option>' + groups.map(function (group) {
            return '<option value="' + escapeHTML(group) + '" ' + (group === state.liveGroup ? 'selected' : '') + '>' + escapeHTML(group) + '</option>';
        }).join('');
        setContent('<div class="live-page"><div class="eyebrow">Atlas telefonunuzdan canlı yayın</div><h1 class="page-heading">Canlı TV</h1><p class="page-subtitle">Bu TV’de izlemek için bir kanal seçin.</p><div class="live-toolbar"><input id="channelSearch" class="text-field focusable" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Kanal ara…" value="' + escapeHTML(state.liveQuery) + '"><select id="channelGroup" class="select-field focusable" aria-label="Kanalları filtrele">' + options + '</select><button class="secondary-button focusable" type="button" data-action="open-guide">▤  TV Rehberi</button><span id="liveSummary" class="live-summary"></span></div><div id="channelGrid" class="channel-grid"></div><div id="livePager" class="pager"></div></div>');
        updateLiveGrid();
        focusDefault();
    }

    function updateLiveGrid() {
        var grid = $('#channelGrid');
        if (!grid) return;
        var list = getFilteredChannels();
        state.filteredChannels = list;
        var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
        state.livePage = Math.max(0, Math.min(state.livePage, pages - 1));
        var summary = $('#liveSummary');
        if (summary) summary.textContent = list.length + ' kanal' + (state.liveGroup ? ' · ' + state.liveGroup : '');
        var pageItems = list.slice(state.livePage * PAGE_SIZE, (state.livePage + 1) * PAGE_SIZE);
        if (!pageItems.length) {
            grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><strong>Eşleşen kanal yok</strong><p>Başka bir arama veya kanal grubu deneyin.</p></div>';
        } else {
            grid.innerHTML = pageItems.map(function (channel) {
                var logo = safeUrl(channel.logo);
                var epg = state.liveEPG[channel.id] || state.liveEPG[channel.key] || {};
                var now = epg.now && epg.now.title ? epg.now.title : safeText(channel.clean_group || channel.group, 'Canlı kanal');
                var initials = safeText(channel.name, 'TV').split(/\s+/).slice(0, 2).map(function (word) { return word.charAt(0); }).join('').toUpperCase();
                var favorite = state.liveFavorites.some(function (fav) { return String(fav.id) === String(channel.id); });
                return '<div class="channel-card-wrap"><button class="channel-card focusable" type="button" data-action="play-channel" data-channel="' + escapeHTML(channel.id) + '"><span class="channel-logo-wrap">' + (logo ? '<img class="channel-logo" src="' + escapeHTML(logo) + '" alt="">' : '<span class="channel-logo-fallback">' + escapeHTML(initials) + '</span>') + '</span><span class="channel-name">' + escapeHTML(channel.name) + '</span><span class="channel-now">' + escapeHTML(now) + '</span></button><button class="channel-favorite focusable" type="button" data-action="toggle-live-favorite" data-channel="' + escapeHTML(channel.id) + '" aria-label="Favori">' + (favorite ? '★' : '☆') + '</button></div>';
            }).join('');
        }
        var pager = $('#livePager');
        if (pager) {
            if (pages > 1) pager.innerHTML = '<button class="quiet-button focusable" type="button" data-action="live-page" data-delta="-1" ' + (state.livePage <= 0 ? 'disabled' : '') + '>‹  Önceki</button><span>Sayfa ' + (state.livePage + 1) + ' / ' + pages + '</span><button class="quiet-button focusable" type="button" data-action="live-page" data-delta="1" ' + (state.livePage >= pages - 1 ? 'disabled' : '') + '>Sonraki  ›</button>';
            else pager.innerHTML = '';
        }
    }

    function openEPGGuide() {
        showModal('Canlı TV Rehberi', 'Şu an ve sıradaki programlar. Bir kanalı seçerek izlemeye başlayın.', '<div class="loading-state" style="min-height:150px"><div class="spinner"></div><span>Program rehberi alınıyor…</span></div>');
        api('/api/live/epg?mode=guide&limit=60', 45000).then(function (data) {
            var channels = Array.isArray(data.channels) ? data.channels : [];
            var rows = channels.map(function (row) {
                var channel = state.liveChannels.find(function (ch) { return String(ch.id) === String(row.channel_id || row.channel_key) || String(ch.key) === String(row.channel_key); });
                var now = row.programmes && row.programmes[0], next = row.programmes && row.programmes[1];
                if (!now && !next) return '';
                var id = channel ? channel.id : (row.channel_id || row.channel_key || '');
                return '<div class="guide-row"><div class="guide-channel"><strong>' + escapeHTML(row.channel_name || (channel && channel.name) || 'Kanal') + '</strong><span>' + escapeHTML(row.group || '') + '</span></div><div class="guide-program"><strong>Şimdi · ' + escapeHTML(now ? now.title : 'Bilgi yok') + '</strong><span>' + escapeHTML(now ? now.description || '' : '') + '</span></div><div class="guide-program next"><strong>Sonra · ' + escapeHTML(next ? next.title : 'Program bilgisi yok') + '</strong><span>' + escapeHTML(next ? next.description || '' : '') + '</span></div>' + (id ? '<button class="primary-button focusable" data-action="guide-play" data-channel="' + escapeHTML(id) + '">▶ İzle</button>' : '') + '</div>';
            }).join('');
            $('#modalRoot .modal-card').innerHTML = '<div class="modal-head"><div><h2>Canlı TV Rehberi</h2><p>Şu an ve sıradaki programlar</p></div><button class="modal-close focusable" type="button" data-action="modal-close">×</button></div>' + (rows ? '<div class="guide-list">' + rows + '</div>' : '<div class="empty-state">Şu anda program rehberi bilgisi bulunamadı.</div>');
            var first = $('.guide-row .focusable'); if (first) first.focus();
        }).catch(function (err) { showModal('Rehber yüklenemedi', err.message || 'Program bilgisi alınamadı.', '<button class="primary-button focusable autofocus" data-action="open-guide">Yeniden dene</button>'); });
    }

    function loadLibrary(force) {
        state.screen = 'library';
        updateNav();
        if (!state.base) { renderDevices(); return; }
        if (state.libraryLoaded && !force) { renderLibrary(); return; }
        setContent('<div class="loading-state"><div class="spinner"></div><strong>Listem yükleniyor</strong></div>');
        api('/api/library', 30000).then(function (items) {
            state.library = Array.isArray(items) ? items : [];
            state.libraryLoaded = true;
            renderLibrary();
        }).catch(function (err) {
            setContent('<div class="error-state"><strong>Listem yüklenemedi</strong><p>' + escapeHTML(err.message || 'Sunucu hatası') + '</p><button class="primary-button focusable autofocus" type="button" data-action="retry-library">Yeniden dene</button></div>');
        });
    }

    function libraryMedia(item) {
        return normalizeMedia({
            id: item.tmdb_id,
            title: item.title,
            original_title: item.original_title,
            year: item.year,
            type: item.type,
            poster_url: item.poster_url,
            backdrop_url: item.backdrop_url,
            overview: item.overview
        });
    }

    function renderLibrary() {
        state.screen = 'library';
        updateNav();
        var tabs = [['server','Atlas listem'],['continue','Devam et'],['history','İzleme geçmişi'],['favorites','Favori kanallar']];
        var tabMarkup = '<div class="library-tabs">' + tabs.map(function (tab) { return '<button class="genre-chip focusable ' + (state.libraryView === tab[0] ? 'selected' : '') + '" type="button" data-action="library-view" data-view="' + tab[0] + '">' + tab[1] + '</button>'; }).join('') + '</div>';
        if (state.libraryView === 'favorites') {
            var favorites = state.liveFavorites.map(function (fav) {
                var channel = state.liveChannelById[fav.id] || fav;
                var logo = safeUrl(channel.logo);
                return '<div class="favorite-row"><div class="channel-logo-wrap">' + (logo ? '<img class="channel-logo" src="' + escapeHTML(logo) + '" alt="">' : '<span class="channel-logo-fallback">TV</span>') + '</div><div class="device-copy"><strong>' + escapeHTML(fav.name || channel.name || 'Kanal') + '</strong><span>' + escapeHTML(fav.group || '') + '</span></div><button class="primary-button focusable" data-action="play-channel" data-channel="' + escapeHTML(fav.id) + '">▶ İzle</button><button class="quiet-button focusable" data-action="remove-favorite" data-channel="' + escapeHTML(fav.id) + '">Kaldır</button></div>';
            }).join('');
            setContent('<div class="eyebrow">Kişisel koleksiyon</div><h1 class="page-heading">Favori kanallar</h1>' + tabMarkup + (favorites ? '<div class="favorite-list">' + favorites + '</div>' : '<div class="empty-state"><strong>Favori kanal eklenmedi</strong><p>Canlı TV ekranında yıldız simgesini kullanarak kanal ekleyebilirsiniz.</p><button class="secondary-button focusable" data-action="tab" data-tab="live">Canlı TV’yi aç</button></div>'));
            focusDefault(); return;
        }
        if (state.libraryView === 'continue' || state.libraryView === 'history') {
            var entries = state.libraryView === 'continue' ? state.continueWatching : state.watchHistory;
            var localCards = entries.map(function (entry) {
                var item = normalizeMedia(entry); if (!item || !item.id) return '';
                var key = registerMedia(item), poster = safeUrl(item.poster_url);
                var action = state.libraryView === 'continue' ? 'resume-media' : 'resume-history';
                return '<button class="media-card focusable" type="button" data-action="' + action + '" data-key="' + escapeHTML(key) + '" data-season="' + Number(entry.season || 1) + '" data-episode="' + Number(entry.episode || 1) + '"><div class="poster' + (poster ? '' : ' broken') + '">' + (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') + '<span class="poster-fallback">' + escapeHTML(item.title) + '</span>' + (state.libraryView === 'continue' ? '<span class="resume-badge">Devam et · ' + Math.floor(Number(entry.position_ms || 0) / 60000) + ' dk</span>' : '') + '</div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + (item.type === 'movie' ? 'Film' : 'S' + Number(entry.season || 1) + ' · B' + Number(entry.episode || 1)) + '</div></button>';
            }).join('');
            setContent('<div class="eyebrow">Kişisel koleksiyon</div><h1 class="page-heading">' + (state.libraryView === 'continue' ? 'İzlemeye devam et' : 'İzleme geçmişi') + '</h1>' + tabMarkup + (localCards ? '<div class="results-grid">' + localCards + '</div>' : '<div class="empty-state"><strong>Henüz içerik yok</strong><p>İzlemeye başladığınız filmler ve bölümler burada görünür.</p></div>') + (state.libraryView === 'history' && entries.length ? '<div class="action-row"><button class="quiet-button focusable" data-action="clear-history">Geçmişi temizle</button></div>' : ''));
            focusDefault(); return;
        }
        var markup = (state.library || []).map(function (raw) {
            var item = libraryMedia(raw); if (!item || !item.id) return '';
            var key = registerMedia(item), poster = safeUrl(item.poster_url);
            return '<button class="media-card focusable" type="button" data-action="open-media" data-key="' + escapeHTML(key) + '"><div class="poster' + (poster ? '' : ' broken') + '">' + (poster ? '<img class="poster-image" src="' + escapeHTML(poster) + '" alt="" loading="lazy">' : '') + '<span class="poster-fallback">' + escapeHTML(item.title) + '</span></div><div class="media-title">' + escapeHTML(item.title) + '</div><div class="media-meta">' + escapeHTML(item.year || mediaKind(item)) + ' · ' + escapeHTML(mediaKind(item)) + '</div></button>';
        }).join('');
        setContent('<div class="eyebrow">Kaydettikleriniz</div><h1 class="page-heading">Listem</h1>' + tabMarkup + '<p class="page-subtitle">' + state.library.length + ' Atlas sunucusuna kaydedilmiş içerik</p>' + (markup ? '<div class="results-grid">' + markup + '</div>' : '<div class="empty-state"><strong>Listeniz boş</strong><p>Bir içeriğin ayrıntılarını açıp “Listeme ekle” seçeneğiyle buraya kaydedin.</p><button class="secondary-button focusable" data-action="tab" data-tab="home">Ana sayfaya göz at</button></div>'));
        focusDefault();
    }

    function isInLibrary(item) {
        if (!item || !state.library) return false;
        return state.library.some(function (entry) { return Number(entry.tmdb_id) === Number(item.id) && (entry.type || 'movie') === item.type; });
    }

    function openMedia(key) {
        var item = state.mediaByKey[key];
        if (!item) { toast('Bu içerik artık mevcut değil.'); return; }
        state.returnScreen = state.screen === 'details' ? state.returnScreen : state.screen;
        state.currentMedia = item;
        state.currentDetails = null;
        state.selectedSeason = 1;
        state.episodes = [];
        state.screen = 'details';
        renderDetails();
        api('/api/tmdb/details?id=' + encodeURIComponent(item.id) + '&type=' + encodeURIComponent(item.type), 45000).then(function (details) {
            state.currentDetails = details || {};
            var seasons = Array.isArray(state.currentDetails.seasons) ? state.currentDetails.seasons : [];
            var firstSeason = seasons.filter(function (season) { return Number(season.season_number) > 0; })[0] || seasons[0];
            state.selectedSeason = firstSeason ? Number(firstSeason.season_number || 1) : 1;
            state.episodes = Array.isArray(state.currentDetails.episodes) ? state.currentDetails.episodes : [];
            renderDetails();
        }).catch(function (err) {
            state.currentDetails = { error: err.message };
            renderDetails();
        });
    }

    function detailValue(key, fallback) {
        var d = state.currentDetails || {};
        var item = state.currentMedia || {};
        return safeText(d[key] || item[key], fallback || '');
    }

    function renderDetails() {
        var item = state.currentMedia;
        if (!item) { setScreen(state.returnScreen || 'home'); return; }
        var d = state.currentDetails || {};
        var title = detailValue('title', item.title);
        var overview = detailValue('overview', item.overview || 'Açıklama bulunmuyor.');
        var poster = safeUrl(detailValue('poster_url', item.poster_url));
        var backdrop = safeUrl(detailValue('backdrop_url', item.backdrop_url || item.poster_url));
        var rating = Number(d.rating || item.rating || 0);
        var seasons = Array.isArray(d.seasons) ? d.seasons.filter(function (season) { return Number(season.season_number) >= 0; }) : [];
        var isSeries = item.type === 'series' || item.type === 'tv' || item.type === 'anime';
        var genres = Array.isArray(d.genres) ? d.genres : (item.genres || []);
        var genreMarkup = genres.slice(0, 6).map(function (genre) { return '<span class="genre-pill">' + escapeHTML(genre) + '</span>'; }).join('');
        var seasonsMarkup = '';
        var episodesMarkup = '';
        if (isSeries && seasons.length) {
            seasonsMarkup = '<section class="detail-lists"><div class="section-heading"><h2>Sezonlar ve bölümler</h2><span>' + (state.episodeLoading ? 'Bölümler yükleniyor…' : '') + '</span></div><div class="season-row">' + seasons.map(function (season) {
                var num = Number(season.season_number || season.number || 1);
                var name = safeText(season.name, 'Sezon ' + num);
                return '<button class="season-button focusable ' + (num === Number(state.selectedSeason) ? 'active' : '') + '" type="button" data-action="select-season" data-season="' + num + '">' + escapeHTML(name) + '</button>';
            }).join('') + '</div><div id="episodeList" class="episode-list">' + renderEpisodeRows() + '</div></section>';
        } else if (isSeries && state.episodeLoading) {
            seasonsMarkup = '<section class="detail-lists"><div class="loading-state"><div class="spinner"></div><span>Bölümler yükleniyor…</span></div></section>';
        }
        if (d.error) {
            seasonsMarkup += '<p class="page-subtitle">Ayrıntılar yenilenemedi: ' + escapeHTML(d.error) + '</p>';
        }
        var cast = Array.isArray(d.cast) ? d.cast.slice(0, 12) : [];
        var castMarkup = cast.length ? '<section class="detail-lists"><div class="section-heading"><h2>Oyuncular</h2><span>Filmografi için seçin</span></div><div class="cast-row">' + cast.map(function (member) { var photo = safeUrl(member.profile_url); return '<button class="cast-card focusable" type="button" data-action="open-person" data-person="' + Number(member.id || 0) + '" data-name="' + escapeHTML(member.name || '') + '">' + (photo ? '<img src="' + escapeHTML(photo) + '" alt="">' : '<span class="cast-placeholder">' + escapeHTML((member.name || '?').slice(0,1)) + '</span>') + '<strong>' + escapeHTML(member.name || 'Oyuncu') + '</strong><span>' + escapeHTML(member.character || '') + '</span></button>'; }).join('') + '</div></section>' : '';
        setContent('<div class="detail-page">' +
            (backdrop ? '<img class="detail-backdrop" src="' + escapeHTML(backdrop) + '" alt="">' : '') + '<div class="detail-gradient"></div>' +
            '<div class="detail-content"><button class="quiet-button focusable autofocus" type="button" data-action="detail-back">‹  Geri</button><div class="detail-main">' +
                (poster ? '<img class="detail-poster" src="' + escapeHTML(poster) + '" alt="' + escapeHTML(title) + '">' : '<div class="detail-poster"></div>') +
                '<div class="detail-copy"><div class="eyebrow">' + escapeHTML(mediaKind(item)) + '</div><h1>' + escapeHTML(title) + '</h1><div class="hero-meta">' + (rating ? '<span class="rating">★ ' + escapeHTML(rating.toFixed(1)) + '</span>' : '') + (detailValue('year', item.year) ? '<span>' + escapeHTML(detailValue('year', item.year)) + '</span>' : '') + (Number(d.runtime) ? '<span>' + Number(d.runtime) + ' dk</span>' : '') + '</div>' +
                '<div class="detail-genres">' + genreMarkup + '</div><p class="detail-description">' + escapeHTML(overview) + '</p>' +
                '<div class="action-row"><button class="primary-button focusable" type="button" data-action="resume-detail">▶  ' + (getContinueEntry(item) ? 'Devam Et' : 'Oynat') + '</button><button class="quiet-button focusable" type="button" data-action="play-media">Baştan Oynat</button><button class="secondary-button focusable" type="button" data-action="choose-source">Kaynak seç</button><button class="quiet-button focusable" type="button" data-action="toggle-library">' + (isInLibrary(item) ? '✓  Listemde' : '+  Listeme ekle') + '</button></div></div>' +
            '</div>' + seasonsMarkup + castMarkup +
            (Array.isArray(d.recommendations) && d.recommendations.length ? '<div class="detail-lists">' + section('Bunları da beğenebilirsiniz', d.recommendations, 'Öneriler') + '</div>' : '') +
            '</div></div>');
        focusDefault();
    }

    function renderEpisodeRows() {
        if (state.episodeLoading) return '<div class="loading-state" style="min-height:130px"><div class="spinner"></div><span>Bölümler yükleniyor…</span></div>';
        if (!state.episodes || !state.episodes.length) return '<div class="empty-state" style="min-height:100px;padding:20px"><span>Bu sezon için bölüm listesi bulunmuyor.</span></div>';
        return state.episodes.map(function (episode) {
            var still = safeUrl(episode.still_path || episode.still_url || (episode.stillPath ? 'https://image.tmdb.org/t/p/w500' + episode.stillPath : ''));
            var number = Number(episode.episode_number || 1);
            return '<button class="episode-row focusable" type="button" data-action="play-episode" data-episode="' + number + '" data-season="' + Number(episode.season_number || state.selectedSeason) + '"><span class="episode-number">' + number + '</span>' + (still ? '<img class="episode-still" src="' + escapeHTML(still) + '" alt="">' : '') + '<span class="episode-copy"><strong>' + escapeHTML(safeText(episode.name, 'Bölüm ' + number)) + '</strong><span>' + escapeHTML(safeText(episode.overview, episode.air_date || episode.airDate || '')) + '</span></span><span class="episode-play">▶</span></button>';
        }).join('');
    }

    function chooseSeason(season) {
        var number = Number(season || 1);
        state.selectedSeason = number;
        state.episodeLoading = true;
        state.episodes = [];
        renderDetails();
        api('/api/tmdb/season?id=' + encodeURIComponent(state.currentMedia.id) + '&season=' + encodeURIComponent(number), 40000).then(function (data) {
            state.episodes = Array.isArray(data.episodes) ? data.episodes : [];
            state.episodeLoading = false;
            renderDetails();
        }).catch(function (err) {
            state.episodeLoading = false;
            state.episodes = [];
            renderDetails();
            toast(err.message || 'Bu sezon yüklenemedi.');
        });
    }

    function toggleLibrary() {
        var item = state.currentMedia;
        if (!item) return;
        if (isInLibrary(item)) {
            var entry = state.library.filter(function (candidate) { return Number(candidate.tmdb_id) === Number(item.id) && (candidate.type || 'movie') === item.type; })[0];
            if (!entry) return;
            postAPI('/api/library/remove', { id: entry.id }, 20000).then(function () {
                state.library = state.library.filter(function (candidate) { return candidate.id !== entry.id; });
                state.libraryLoaded = true;
                toast('Listemden kaldırıldı.');
                renderDetails();
            }).catch(function (err) { toast(err.message || 'Listem güncellenemedi.'); });
            return;
        }
        var payload = {
            id: (item.type === 'movie' ? 'movie:' : 'tv:') + item.id,
            tmdb_id: item.id,
            title: item.title,
            original_title: item.original_title,
            year: item.year,
            type: item.type,
            poster_url: item.poster_url,
            backdrop_url: item.backdrop_url,
            overview: item.overview
        };
        postAPI('/api/library/add', payload, 20000).then(function (response) {
            if (response && response.item) state.library.push(response.item);
            else state.library.push(payload);
            state.libraryLoaded = true;
            toast('Listeme eklendi.');
            renderDetails();
        }).catch(function (err) { toast(err.message || 'Listem güncellenemedi.'); });
    }

    function buildVODStreamUrl(item, season, episode, provider, audio) {
        var args = {
            type: item.type || 'movie',
            tmdb_id: item.id,
            title: item.title,
            original_title: item.original_title || '',
            year: item.year || '',
            season: season || 1,
            episode: episode || 1
        };
        if (provider) args.provider = provider;
        if (audio) args.audio = audio;
        return playbackUrlWithAuth(state.base + '/stream/resolve?' + queryString(args));
    }

    function buildLiveStreamUrl(channel, provider) {
        return playbackUrlWithAuth(state.base + '/live/stream?' + queryString({ id: channel.id, source: provider || undefined }));
    }

    function startVOD(item, season, episode, provider, audio, resumeMs) {
        if (!item) return;
        var seasonNumber = Number(season || 1);
        var episodeNumber = Number(episode || 1);
        var sourceContext = {
            kind: 'vod', item: item, season: seasonNumber, episode: episodeNumber,
            provider: provider || '', audio: audio || ''
        };
        var resumeKey = String(item.type) + ':' + String(item.id) + ':s' + seasonNumber + 'e' + episodeNumber;
        var resume = resumeMs === undefined || resumeMs === null ? getResumePosition(item, seasonNumber, episodeNumber) : Math.max(0, Number(resumeMs));
        var url = buildVODStreamUrl(item, seasonNumber, episodeNumber, provider, audio);
        var title = item.title;
        var subtitle = mediaKind(item) + (item.type === 'series' || item.type === 'anime' ? ' · Sezon ' + seasonNumber + ' · Bölüm ' + episodeNumber : '');
        openPlayer(url, title, subtitle, false, null, -1, sourceContext, resume);
        state.player.resumeKey = resumeKey; state.player.resumeItem = item; state.player.resumeSeason = seasonNumber; state.player.resumeEpisode = episodeNumber;
        recordWatchPosition(resume);
        window.clearInterval(state.player.resumeTimer);
        state.player.resumeTimer = window.setInterval(function () { if (state.player.active && !state.player.isLive) recordWatchPosition(currentPlaybackPositionMs()); }, 10000);
    }

    function startLive(channel, queue, provider) {
        if (!channel) return;
        var list = queue && queue.length ? queue : state.filteredChannels;
        var index = list.findIndex(function (entry) { return entry.id === channel.id; });
        if (index < 0) index = 0;
        var url = buildLiveStreamUrl(channel, provider);
        var epg = state.liveEPG[channel.id] || state.liveEPG[channel.key] || {};
        var subtitle = epg.now && epg.now.title ? epg.now.title : safeText(channel.clean_group || channel.group, 'Canlı TV');
        openPlayer(url, channel.name, subtitle, true, list, index, {
            kind: 'live', channel: channel, provider: provider || ''
        }, 0);
    }

    function openPlayer(url, title, subtitle, isLive, queue, index, sourceContext, resumeMs) {
        var layer = $('#playerLayer');
        var video = $('#htmlVideo');
        if (!layer) return;
        state.player.lastFocus = document.activeElement;
        state.player.active = true;
        state.player.url = url;
        state.player.title = title || 'Atlas TV';
        state.player.subtitle = subtitle || '';
        state.player.isLive = !!isLive;
        state.player.channelQueue = queue || [];
        state.player.channelIndex = index;
        state.player.sourceContext = sourceContext || null;
        if (isLive) { state.player.resumeKey = ''; state.player.resumeItem = null; window.clearInterval(state.player.resumeTimer); }
        state.player.sourcePickerOpen = false;
        state.player.sourceRequestId += 1;
        state.player.playing = false;
        state.player.mode = '';
        $('#playerTitle').textContent = state.player.title;
        $('#playerSubtitle').textContent = state.player.subtitle;
        $('#playerLiveTag').hidden = !isLive;
        $('#playerHint').textContent = isLive ? '↑ / ↓ kanal değiştir · Kaynak: sağlayıcı seç · Geri: çıkış' : '← / → denetimleri gez · 15 sn tuşlarıyla sar · Kaynak: seç';
        setPlayerMessage(isLive ? 'Canlı TV’ye bağlanılıyor…' : 'Çalışan yayın aranıyor…');
        layer.classList.remove('controls-hidden', 'html-fallback');
        layer.classList.add('active');
        layer.setAttribute('aria-hidden', 'false');
        if (video) {
            try { video.pause(); } catch (err) {}
            video.removeAttribute('src');
            video.load();
        }
        showPlayerControls();
        window.setTimeout(function () {
            if (state.player.active) {
                var playButton = $('#playPauseButton');
                if (playButton) playButton.focus();
            }
        }, 70);
        window.setTimeout(function () {
            if (!state.player.active || state.player.url !== url) return;
            var avplay = window.webapis && webapis.avplay;
            if (avplay && typeof avplay.open === 'function' && typeof avplay.prepareAsync === 'function') playWithAVPlay(url, resumeMs || 0);
            else playWithHTML(url, resumeMs || 0);
        }, 30);
    }

    function setPlayerMessage(message) {
        var element = $('#playerMessage');
        if (element) element.textContent = message || '';
    }

    function sourceOptionMarkup(provider, audio, title, description, quality, selected) {
        return '<button class="source-option focusable' + (selected ? ' selected autofocus' : '') + '" type="button" data-action="player-source-select" data-provider="' + escapeHTML(provider || '') + '" data-audio="' + escapeHTML(audio || '') + '" aria-pressed="' + (selected ? 'true' : 'false') + '"><span class="device-symbol">' + (selected ? '✓' : '▶') + '</span><span><strong>' + escapeHTML(title || 'Kaynak') + '</strong><span>' + escapeHTML(description || '') + '</span></span><span class="source-quality">' + escapeHTML(quality || 'Otomatik') + '</span></button>';
    }

    function choosePlayerSource() {
        if (!state.player.active || !state.player.sourceContext) {
            showModal('Kaynak seçilemiyor', 'Bu yayın için sağlayıcı bilgisi bulunamadı.', '<div class="action-row"><button class="quiet-button focusable autofocus" type="button" data-action="modal-close">Kapat</button></div>');
            return;
        }
        var context = state.player.sourceContext;
        var isLive = context.kind === 'live';
        var requestId = ++state.player.sourceRequestId;
        state.player.sourcePickerOpen = true;
        showPlayerControls();
        showModal(isLive ? 'Canlı yayın kaynağını seçin' : 'Yayın sağlayıcısını seçin', isLive ? 'Bu kanal için kullanılabilir yayın kaynakları aranıyor.' : 'Bu içerik için sağlayıcı ve ses kaynağı seçin.', '<div class="loading-state" style="min-height:130px"><div class="spinner"></div><span>Sağlayıcılar aranıyor…</span></div>');

        var path;
        var timeout;
        if (isLive) {
            if (!context.channel || !context.channel.id) {
                showModal('Kaynak seçilemiyor', 'Canlı kanal bilgisi bulunamadı.', '<div class="action-row"><button class="quiet-button focusable autofocus" type="button" data-action="modal-close">Kapat</button></div>');
                return;
            }
            path = '/api/live/sources?' + queryString({ id: context.channel.id });
            timeout = 45000;
        } else {
            var item = context.item || {};
            path = '/api/sources?' + queryString({
                type: item.type || 'movie',
                tmdb_id: item.id || 0,
                title: item.title || '',
                original_title: item.original_title || '',
                year: item.year || '',
                season: context.season || 1,
                episode: context.episode || 1
            });
            timeout = 60000;
        }

        api(path, timeout).then(function (response) {
            if (!state.player.active || !state.player.sourcePickerOpen || requestId !== state.player.sourceRequestId) return;
            var sources = response && Array.isArray(response.sources) ? response.sources : [];
            var current = state.player.sourceContext || {};
            var rows = [];
            var automaticDescription = isLive ? 'Atlas uygun canlı yayın kaynağını seçecek.' : 'Atlas sağlayıcıları ve ses seçeneklerini otomatik deneyecek.';
            rows.push(sourceOptionMarkup('', '', 'Otomatik (Önerilen)', automaticDescription, 'OTOMATİK', !current.provider && !current.audio));

            if (isLive) {
                sources.forEach(function (source) {
                    var provider = source && source.name ? String(source.name) : '';
                    if (!provider) return;
                    var status = source.alive ? '● Aktif' : '○ Çevrimdışı';
                    var detail = [source.title, source.format, status].filter(Boolean).join(' · ');
                    rows.push(sourceOptionMarkup(provider, '', provider, detail, source.quality || 'HD', current.provider === provider));
                });
            } else {
                sources.forEach(function (source) {
                    var provider = source && source.provider_id ? String(source.provider_id) : '';
                    if (!provider) return;
                    var audio = source.audio_type || '';
                    var audioLabel = source.audio_label || ({ dub: 'Türkçe dublaj', sub: 'Altyazılı', original: 'Orijinal ses', en_dub: 'İngilizce dublaj' }[audio] || audio);
                    var detail = [source.format, audioLabel, source.has_subtitles ? 'Altyazı var' : ''].filter(Boolean).join(' · ');
                    var quality = source.quality || (source.available_qualities || []).join(' / ') || 'Otomatik';
                    var selected = current.provider === provider && (current.audio || '') === audio;
                    rows.push(sourceOptionMarkup(provider, audio, source.provider_name || provider, detail || source.title, quality, selected));
                });
            }

            var emptyMessage = sources.length ? '' : '<p class="device-help">Ek sağlayıcı bulunamadı. Otomatik seçeneği kullanmaya devam edebilirsiniz.</p>';
            var heading = isLive ? 'Canlı yayın kaynağını seçin' : 'Yayın sağlayıcısını seçin';
            var description = isLive ? 'Seçiminiz bu kanal değiştirilene kadar kullanılır.' : 'Seçilen sağlayıcıyla oynatma yeniden başlatılır; mümkünse mevcut konum korunur.';
            showModal(heading, description, '<div class="source-list">' + rows.join('') + '</div>' + emptyMessage);
        }).catch(function (err) {
            if (!state.player.active || !state.player.sourcePickerOpen || requestId !== state.player.sourceRequestId) return;
            showModal('Sağlayıcılar yüklenemedi', err.message || 'Yayın sağlayıcıları alınamadı.', '<div class="action-row"><button class="primary-button focusable autofocus" type="button" data-action="player-sources">Yeniden dene</button><button class="quiet-button focusable" type="button" data-action="modal-close">Kapat</button></div>');
        });
    }

    function currentPlaybackPositionMs() {
        try {
            if (state.player.mode === 'avplay' && window.webapis && webapis.avplay && webapis.avplay.getCurrentTime) {
                return Math.max(0, Number(webapis.avplay.getCurrentTime()) || 0);
            }
            if (state.player.mode === 'html') {
                var video = $('#htmlVideo');
                return video ? Math.max(0, Math.round((Number(video.currentTime) || 0) * 1000)) : 0;
            }
        } catch (err) {}
        return 0;
    }

    function switchPlayerSource(provider, audio) {
        if (!state.player.active || !state.player.sourceContext) return;
        var context = state.player.sourceContext;
        var resumeMs = state.player.isLive ? 0 : currentPlaybackPositionMs();
        var url;
        context.provider = provider || '';
        if (context.kind === 'live') {
            url = buildLiveStreamUrl(context.channel, context.provider);
        } else {
            context.audio = audio || '';
            url = buildVODStreamUrl(context.item, context.season, context.episode, context.provider, context.audio);
        }
        state.player.sourceRequestId += 1;
        state.player.sourcePickerOpen = false;
        closeModal();
        restartPlayerStream(url, resumeMs);
    }

    function restartPlayerStream(url, resumeMs) {
        if (!state.player.active) return;
        var layer = $('#playerLayer');
        var video = $('#htmlVideo');
        state.player.url = url;
        state.player.playing = false;
        state.player.mode = '';
        if (video) {
            try { video.pause(); } catch (err) {}
            video.removeAttribute('src');
            try { video.load(); } catch (loadErr) {}
        }
        if (layer) layer.classList.remove('html-fallback');
        setPlayerMessage('Yeni yayın kaynağı yükleniyor…');
        showPlayerControls();
        var playButton = $('#playPauseButton');
        if (playButton) playButton.focus();
        window.setTimeout(function () {
            if (!state.player.active || state.player.url !== url) return;
            var avplay = window.webapis && webapis.avplay;
            if (avplay && typeof avplay.open === 'function' && typeof avplay.prepareAsync === 'function') playWithAVPlay(url, resumeMs || 0);
            else playWithHTML(url, resumeMs || 0);
        }, 30);
    }

    function playWithAVPlay(url, resumeMs) {
        var avplay = window.webapis && webapis.avplay;
        if (!avplay) { playWithHTML(url, resumeMs); return; }
        state.player.mode = 'avplay';
        var isCurrent = function () { return state.player.active && state.player.mode === 'avplay' && state.player.url === url; };
        try {
            try {
                var oldState = avplay.getState ? avplay.getState() : 'NONE';
                if (oldState !== 'NONE') {
                    try { avplay.stop(); } catch (stopErr) {}
                    try { avplay.close(); } catch (closeErr) {}
                }
            } catch (stateErr) {}
            avplay.open(url);
            if (typeof avplay.setDisplayRect === 'function') avplay.setDisplayRect(0, 0, 1920, 1080);
            if (typeof avplay.setDisplayMethod === 'function') {
                try { avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (displayErr) {}
            }
            if (typeof avplay.setListener === 'function') {
                avplay.setListener({
                    onbufferingstart: function () { if (isCurrent()) setPlayerMessage('Yayın yükleniyor…'); },
                    onbufferingprogress: function (percent) { if (isCurrent() && percent < 100) setPlayerMessage('Yükleniyor: ' + percent + '%…'); },
                    onbufferingcomplete: function () { if (isCurrent()) setPlayerMessage(''); },
                    onstreamcompleted: function () { if (!isCurrent()) return; state.player.playing = false; setPlayerMessage('Oynatma tamamlandı. Geri ile dönün.'); updatePlayPauseButton(); },
                    onerror: function (error) { if (!isCurrent()) return; state.player.playing = false; setPlayerMessage('TV bu yayını oynatamadı. ' + (error ? String(error) : 'Başka bir içerik veya kaynak deneyin.')); updatePlayPauseButton(); },
                    onevent: function () {},
                    onsubtitlechange: function () {}
                });
            }
            setPlayerMessage('Çalışan yayın aranıyor…');
            avplay.prepareAsync(function () {
                if (!isCurrent()) return;
                var beginPlayback = function () {
                    if (!isCurrent()) return;
                    try {
                        avplay.play();
                        state.player.playing = true;
                        setPlayerMessage('');
                        updatePlayPauseButton();
                    } catch (err) { setPlayerMessage('Oynatma başlatılamadı: ' + (err.message || 'bilinmeyen hata')); }
                };
                if (Number(resumeMs) > 0 && typeof avplay.seekTo === 'function') {
                    try { avplay.seekTo(Math.floor(Number(resumeMs)), beginPlayback, beginPlayback); return; }
                    catch (seekErr) {}
                }
                beginPlayback();
            }, function (error) {
                if (!isCurrent()) return;
                state.player.playing = false;
                setPlayerMessage('Yayın hazırlanamadı. Telefon bağlantısını kontrol edin veya başka bir kaynak deneyin.');
                updatePlayPauseButton();
                if (window.console && console.warn) console.warn('Atlas AVPlay hazırlığı başarısız', error);
            });
        } catch (err) {
            if (state.player.url === url) state.player.mode = '';
            setPlayerMessage('Samsung oynatıcı hatası: ' + (err.message || 'desteklenmeyen yayın'));
            if (window.console && console.warn) console.warn('Atlas AVPlay hatası', err);
        }
    }

    function playWithHTML(url, resumeMs) {
        var layer = $('#playerLayer');
        var video = $('#htmlVideo');
        if (!video) return;
        state.player.mode = 'html';
        var isCurrent = function () { return state.player.active && state.player.mode === 'html' && state.player.url === url; };
        layer.classList.add('html-fallback');
        video.controls = false;
        video.autoplay = true;
        video.playsInline = true;
        video.onloadedmetadata = function () {
            if (!isCurrent() || !(Number(resumeMs) > 0)) return;
            try { video.currentTime = Number(resumeMs) / 1000; } catch (err) {}
        };
        video.onplaying = function () { if (!isCurrent()) return; state.player.playing = true; setPlayerMessage(''); updatePlayPauseButton(); };
        video.onwaiting = function () { if (isCurrent()) setPlayerMessage('Yayın yükleniyor…'); };
        video.onerror = function () { if (!isCurrent()) return; state.player.playing = false; setPlayerMessage('Bu TV yayını HTML5 ile oynatamadı. AVPlay destekli bir Samsung TV kullanın veya başka bir kaynak deneyin.'); updatePlayPauseButton(); };
        video.onended = function () { if (!isCurrent()) return; state.player.playing = false; setPlayerMessage('Oynatma tamamlandı. Geri ile dönün.'); updatePlayPauseButton(); };
        video.src = url;
        try {
            var promise = video.play();
            if (promise && promise.catch) promise.catch(function () { if (isCurrent()) setPlayerMessage('Videoyu başlatmak için Oynat’a basın.'); });
        } catch (err) { setPlayerMessage('Video başlatılamadı: ' + (err.message || 'desteklenmeyen yayın')); }
    }

    function updatePlayPauseButton() {
        var button = $('#playPauseButton');
        if (!button) return;
        button.textContent = state.player.playing ? 'Ⅱ' : '▶';
        button.setAttribute('aria-label', state.player.playing ? 'Duraklat' : 'Oynat');
    }

    function showPlayerControls() {
        var layer = $('#playerLayer');
        if (!layer || !state.player.active) return;
        layer.classList.remove('controls-hidden');
        window.clearTimeout(state.player.controlsTimer);
        state.player.controlsTimer = window.setTimeout(function () {
            if (state.player.active) layer.classList.add('controls-hidden');
        }, 5000);
    }

    function togglePlayback() {
        if (!state.player.active) return;
        showPlayerControls();
        try {
            if (state.player.mode === 'avplay' && window.webapis && webapis.avplay) {
                var av = webapis.avplay;
                if (state.player.playing) av.pause(); else av.play();
                state.player.playing = !state.player.playing;
            } else if (state.player.mode === 'html') {
                var video = $('#htmlVideo');
                if (video.paused) { video.play(); state.player.playing = true; }
                else { video.pause(); state.player.playing = false; }
            }
        } catch (err) { setPlayerMessage('Oynatma denetimi kullanılamıyor.'); }
        updatePlayPauseButton();
    }

    function seekBy(delta) {
        if (!state.player.active || state.player.isLive) return;
        showPlayerControls();
        try {
            if (state.player.mode === 'avplay' && window.webapis && webapis.avplay) {
                var av = webapis.avplay;
                var current = Number(av.getCurrentTime() || 0);
                var duration = Number(av.getDuration ? av.getDuration() : 0);
                var target = Math.max(0, current + delta);
                if (duration > 0) target = Math.min(target, duration);
                av.seekTo(target, function () {}, function () {});
            } else if (state.player.mode === 'html') {
                var video = $('#htmlVideo');
                var targetTime = Math.max(0, (video.currentTime || 0) + delta / 1000);
                if (isFinite(video.duration)) targetTime = Math.min(targetTime, video.duration);
                video.currentTime = targetTime;
            }
        } catch (err) {}
    }

    function zapLive(delta) {
        var queue = state.player.channelQueue;
        if (!state.player.active || !state.player.isLive || !queue || queue.length < 2) return;
        var next = (state.player.channelIndex + delta + queue.length) % queue.length;
        state.player.channelIndex = next;
        var channel = queue[next];
        if (!channel) return;
        var epg = state.liveEPG[channel.id] || state.liveEPG[channel.key] || {};
        state.player.title = channel.name;
        state.player.subtitle = epg.now && epg.now.title ? epg.now.title : safeText(channel.clean_group || channel.group, 'Canlı TV');
        $('#playerTitle').textContent = state.player.title;
        $('#playerSubtitle').textContent = state.player.subtitle;
        setPlayerMessage('Kanala geçiliyor: ' + channel.name + '…');
        state.player.sourceContext = { kind: 'live', channel: channel, provider: '' };
        state.player.sourcePickerOpen = false;
        state.player.sourceRequestId += 1;
        restartPlayerStream(buildLiveStreamUrl(channel, ''), 0);
    }

    function closePlayer() {
        if (!state.player.active) return;
        window.clearTimeout(state.player.controlsTimer);
        if (!state.player.isLive) recordWatchPosition(currentPlaybackPositionMs());
        window.clearInterval(state.player.resumeTimer);
        try {
            if (state.player.mode === 'avplay' && window.webapis && webapis.avplay) {
                try { webapis.avplay.stop(); } catch (stopErr) {}
                try { webapis.avplay.close(); } catch (closeErr) {}
            }
        } catch (err) {}
        var video = $('#htmlVideo');
        if (video) {
            try { video.pause(); } catch (err2) {}
            video.removeAttribute('src');
            video.load();
            video.onloadedmetadata = null;
            video.onplaying = null;
            video.onwaiting = null;
            video.onerror = null;
            video.onended = null;
        }
        var layer = $('#playerLayer');
        if (layer) {
            layer.classList.remove('active', 'html-fallback', 'controls-hidden');
            layer.setAttribute('aria-hidden', 'true');
        }
        var lastFocus = state.player.lastFocus;
        state.player.active = false;
        state.player.mode = '';
        state.player.playing = false;
        state.player.url = '';
        state.player.sourceContext = null;
        state.player.sourcePickerOpen = false;
        state.player.sourceRequestId += 1;
        if (lastFocus && document.contains(lastFocus) && typeof lastFocus.focus === 'function') lastFocus.focus();
        if (state.screen === 'home') renderHome();
        else if (state.screen === 'library' && (state.libraryView === 'continue' || state.libraryView === 'history')) renderLibrary();
    }

    function showModal(title, description, content) {
        var root = $('#modalRoot');
        if (!root.children.length) state.modalLastFocus = document.activeElement;
        root.innerHTML = '<div class="modal-backdrop" data-action="modal-backdrop"><section class="modal-card" role="dialog" aria-modal="true"><div class="modal-head"><div><h2>' + escapeHTML(title) + '</h2><p>' + escapeHTML(description || '') + '</p></div><button class="modal-close focusable" type="button" data-action="modal-close" aria-label="Kapat">×</button></div>' + content + '</section></div>';
        window.setTimeout(function () { var button = $('.modal-card .autofocus') || $('.modal-card .source-option') || $('.modal-card .focusable'); if (button) button.focus(); }, 50);
    }

    function closeModal() {
        if (state.player.sourcePickerOpen) {
            state.player.sourcePickerOpen = false;
            state.player.sourceRequestId += 1;
        }
        $('#modalRoot').innerHTML = '';
        var restore = state.modalLastFocus;
        state.modalLastFocus = null;
        if (restore && document.contains(restore) && typeof restore.focus === 'function') restore.focus();
    }

    function chooseSource(item, season, episode) {
        state.sourceContext = { item: item, season: season || 1, episode: episode || 1 };
        showModal('Kaynaklar aranıyor…', 'Telefondaki kullanılabilir sağlayıcılar kontrol ediliyor.', '<div class="loading-state" style="min-height:150px"><div class="spinner"></div><span>Bu işlem birkaç saniye sürebilir.</span></div>');
        var params = {
            type: item.type,
            tmdb_id: item.id,
            title: item.title,
            original_title: item.original_title || '',
            year: item.year || '',
            season: season || 1,
            episode: episode || 1
        };
        api('/api/sources?' + queryString(params), 60000).then(function (response) {
            var sources = response && Array.isArray(response.sources) ? response.sources : [];
            if (!sources.length) {
                showModal('Doğrulanmış kaynak bulunamadı', 'Atlas’ın otomatik oynatma seçeneğini kullanabilirsiniz. Oynat’a bastığınızda sunucu sağlayıcılarını deneyecek.', '<div class="action-row"><button class="primary-button focusable autofocus" type="button" data-action="modal-autoplay">▶  Otomatik oynat</button></div>');
                return;
            }
            var rows = sources.map(function (source) {
                var details = [source.format, source.audio_label || source.audio_type, source.has_subtitles ? 'Altyazı' : ''].filter(Boolean).join(' · ');
                return '<button class="source-option focusable" type="button" data-action="source-play" data-provider="' + escapeHTML(source.provider_id) + '" data-audio="' + escapeHTML(source.audio_type || '') + '"><span class="device-symbol">▶</span><span><strong>' + escapeHTML(source.provider_name || source.provider_id || 'Kaynak') + '</strong><span>' + escapeHTML(details || source.title || 'Doğrulanmış sağlayıcı') + '</span></span><span class="source-quality">' + escapeHTML(source.quality || (source.available_qualities || []).join(' / ') || 'Otomatik') + '</span></button>';
            }).join('');
            showModal('Kaynak seçin', 'Doğrulanmış yayın kaynakları: ' + item.title + '.', '<div class="source-list">' + rows + '</div><div class="action-row" style="margin-top:16px"><button class="quiet-button focusable" type="button" data-action="modal-autoplay">Otomatik kaynağı kullan</button></div>');
        }).catch(function (err) {
            showModal('Kaynak araması başarısız', err.message || 'Atlas sağlayıcıları kontrol edemedi.', '<div class="action-row"><button class="primary-button focusable autofocus" type="button" data-action="modal-autoplay">▶  Otomatik oynat</button><button class="quiet-button focusable" type="button" data-action="modal-close">Kapat</button></div>');
        });
    }

    function goBack() {
        if ($('#modalRoot').children.length) { closeModal(); return; }
        if (state.player.active) { closePlayer(); return; }
        if (state.screen === 'catalog') { if (state.catalogBackScreen === 'details') renderDetails(); else setScreen('home'); return; }
        if (state.screen === 'details') {
            var target = state.returnScreen || 'home';
            state.currentMedia = null;
            state.currentDetails = null;
            setScreen(target === 'details' ? 'home' : target);
            return;
        }
        if (state.screen !== 'home') { setScreen('home'); return; }
        setScreen('devices');
    }

    function nearestFocusable(dx, dy, scope) {
        var current = document.activeElement;
        if (!current || current === document.body) return null;
        var activeModal = $('#modalRoot .modal-card');
        var candidates = $$('.focusable, button:not([disabled]), input:not([disabled]), select:not([disabled])', activeModal || scope || document).filter(function (el) {
            return !el.disabled && el !== current && el.offsetWidth > 0 && el.offsetHeight > 0 && !el.closest('[hidden]');
        });
        if (!candidates.length || !current.getBoundingClientRect) return null;
        var from = current.getBoundingClientRect();
        var cx = from.left + from.width / 2;
        var cy = from.top + from.height / 2;
        var best = null;
        var bestScore = Infinity;
        candidates.forEach(function (el) {
            var rect = el.getBoundingClientRect();
            var x = rect.left + rect.width / 2;
            var y = rect.top + rect.height / 2;
            var main = dx ? (x - cx) * dx : (y - cy) * dy;
            if (main <= 6) return;
            var cross = dx ? Math.abs(y - cy) : Math.abs(x - cx);
            var score = main + cross * 2.15;
            if (score < bestScore) { bestScore = score; best = el; }
        });
        return best;
    }

    function isTextEntry(element) {
        return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA');
    }

    function leaveTextEntry(input) {
        if (!input) return;
        var target = null;
        if (input.id === 'serverAddress') target = $('#connectForm button[type="submit"]');
        else if (input.id === 'searchInput') target = $('#searchForm button[type="submit"]');
        else if (input.id === 'channelSearch') target = $('#channelGroup');
        var fallback = nearestFocusable(0, 1);
        input.blur();
        if (target && !target.disabled && target.focus) target.focus();
        else if (fallback) fallback.focus();
    }

    function handleBackKey() {
        var now = Date.now();
        if (handleBackKey.lastAt && now - handleBackKey.lastAt < 250) return;
        handleBackKey.lastAt = now;
        var active = document.activeElement;
        if (isTextEntry(active)) { leaveTextEntry(active); return; }
        goBack();
    }

    function isBackKey(event) {
        var code = event.keyCode || event.which;
        var active = document.activeElement;
        if ((code === 8 || event.key === 'Backspace') && isTextEntry(active)) return false;
        return code === 10009 || code === 27 || code === 8 || event.key === 'Escape' || event.key === 'Backspace';
    }

    function onKeyDown(event) {
        var code = event.keyCode || event.which;
        if ($('#modalRoot').children.length) {
            if (isBackKey(event)) { event.preventDefault(); handleBackKey(); return; }
            if (code === 13 || code === 32 || code === 415) {
                var modalActive = document.activeElement;
                if (modalActive && typeof modalActive.click === 'function') { event.preventDefault(); modalActive.click(); }
                return;
            }
            if (code === 37 || code === 38 || code === 39 || code === 40) {
                var modalTarget = nearestFocusable(code === 37 ? -1 : (code === 39 ? 1 : 0), code === 38 ? -1 : (code === 40 ? 1 : 0));
                if (modalTarget) { event.preventDefault(); modalTarget.focus(); }
                return;
            }
            return;
        }
        if (state.player.active) {
            showPlayerControls();
            if (isBackKey(event)) { event.preventDefault(); handleBackKey(); return; }
            if (code === 13 || code === 32 || code === 415) {
                event.preventDefault();
                if (document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-action')) document.activeElement.click();
                else togglePlayback();
                return;
            }
            if (code === 37 || code === 39) {
                event.preventDefault();
                var playerControls = $('#playerControls');
                var focusedControl = document.activeElement && document.activeElement.closest && document.activeElement.closest('#playerControls');
                var playerTarget = focusedControl ? nearestFocusable(code === 37 ? -1 : 1, 0, playerControls) : null;
                if (playerTarget) playerTarget.focus();
                else if (!focusedControl && !state.player.isLive) seekBy(code === 37 ? -15000 : 15000);
                return;
            }
            if (code === 38 || code === 427) { event.preventDefault(); if (state.player.isLive) zapLive(-1); return; }
            if (code === 40 || code === 428) { event.preventDefault(); if (state.player.isLive) zapLive(1); return; }
            if (code === 19 || code === 179) { event.preventDefault(); togglePlayback(); return; }
            return;
        }

        var activeEl = document.activeElement;
        if (isTextEntry(activeEl)) {
            if (isBackKey(event)) { event.preventDefault(); handleBackKey(); return; }
            if (code === 13) {
                event.preventDefault();
                if (activeEl.id === 'serverAddress') connectToServer(activeEl.value, false).catch(function () {});
                else if (activeEl.id === 'lanUsername' || activeEl.id === 'lanPassword') { var addressField = $('#serverAddress'); connectToServer(addressField ? addressField.value : '', false).catch(function () {}); }
                else if (activeEl.id === 'searchInput') runSearch(activeEl.value);
                else leaveTextEntry(activeEl);
                return;
            }
            if (code === 38 || code === 40) {
                var verticalTarget = nearestFocusable(0, code === 38 ? -1 : 1);
                if (verticalTarget) { event.preventDefault(); verticalTarget.focus(); }
                return;
            }
            if (code === 37 || code === 39) {
                var atStart = activeEl.selectionStart === 0 && activeEl.selectionEnd === 0;
                var atEnd = activeEl.selectionStart === activeEl.value.length && activeEl.selectionEnd === activeEl.value.length;
                var horizontalTarget = (code === 37 && atStart) ? nearestFocusable(-1, 0) : ((code === 39 && atEnd) ? nearestFocusable(1, 0) : null);
                if (horizontalTarget) { event.preventDefault(); horizontalTarget.focus(); }
                return;
            }
            return;
        }

        if (isBackKey(event)) { event.preventDefault(); handleBackKey(); return; }
        if (code === 13) {
            var active = document.activeElement;
            if (active && typeof active.click === 'function') { event.preventDefault(); active.click(); }
            return;
        }
        if (document.activeElement && document.activeElement.tagName === 'SELECT') return;
        if (code === 37 || code === 38 || code === 39 || code === 40) {
            var target = nearestFocusable(code === 37 ? -1 : (code === 39 ? 1 : 0), code === 38 ? -1 : (code === 40 ? 1 : 0));
            if (target) { event.preventDefault(); target.focus(); }
        }
    }

    function onClick(event) {
        var target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
        if (!target) return;
        var action = target.getAttribute('data-action');
        if (action === 'tab') { setScreen(target.getAttribute('data-tab')); return; }
        if (action === 'search-type') { state.searchType = target.getAttribute('data-type') || 'all'; renderSearch(); return; }
        if (action === 'recent-search') { runSearch(target.getAttribute('data-query') || ''); return; }
        if (action === 'open-catalog') { openCatalog(target.getAttribute('data-title'), target.getAttribute('data-category'), target.getAttribute('data-type'), target.getAttribute('data-genre')); return; }
        if (action === 'catalog-more') { if (state.catalog.error) loadCatalogPage(state.catalog.page || 1, true); else loadCatalogPage(state.catalog.page + 1, false); return; }
        if (action === 'catalog-back') { if (state.catalogBackScreen === 'details') renderDetails(); else setScreen('home'); return; }
        if (action === 'catalog-type') { state.catalog.type = target.getAttribute('data-type'); loadCatalogPage(1, true); return; }
        if (action === 'resume-media') { var resumeItem = state.mediaByKey[target.getAttribute('data-key')]; if (resumeItem) startVOD(resumeItem, target.getAttribute('data-season'), target.getAttribute('data-episode')); return; }
        if (action === 'resume-detail') { var detailItem = state.currentMedia; if (detailItem) { var resumeEntry = getContinueEntry(detailItem); startVOD(detailItem, resumeEntry ? resumeEntry.season : (state.selectedSeason || 1), resumeEntry ? resumeEntry.episode : 1); } return; }
        if (action === 'devices') { state.connectError = ''; renderDevices(); return; }
        if (action === 'scan') { scanNetwork(); return; }
        if (action === 'connect-found' || action === 'connect-saved') { connectToServer(target.getAttribute('data-base'), false).catch(function () {}); return; }
        if (action === 'forget-server') { forgetServer(target.getAttribute('data-base')); return; }
        if (action === 'open-media') { openMedia(target.getAttribute('data-key')); return; }
        if (action === 'play-quick') { var quick = state.mediaByKey[target.getAttribute('data-key')]; if (quick) startVOD(quick, 1, 1, ''); return; }
        if (action === 'retry-home') { loadHome(true); return; }
        if (action === 'retry-live') { loadLive(true); return; }
        if (action === 'retry-library') { loadLibrary(true); return; }
        if (action === 'library-view') { state.libraryView = target.getAttribute('data-view'); renderLibrary(); return; }
        if (action === 'remove-favorite') { var removeId = target.getAttribute('data-channel'); state.liveFavorites = state.liveFavorites.filter(function (fav) { return String(fav.id) !== String(removeId); }); saveStoredList(STORAGE_FAVORITES, state.liveFavorites); renderLibrary(); return; }
        if (action === 'clear-history') { state.watchHistory = []; saveStoredList(STORAGE_HISTORY, []); renderLibrary(); return; }
        if (action === 'resume-history') { var historyItem = state.mediaByKey[target.getAttribute('data-key')]; if (historyItem) startVOD(historyItem, target.getAttribute('data-season'), target.getAttribute('data-episode'), '', '', 0); return; }
        if (action === 'open-person') { openCatalog(target.getAttribute('data-name') + ' · Filmografi', '', '', 0, target.getAttribute('data-person')); return; }
        if (action === 'detail-back') { goBack(); return; }
        if (action === 'select-season') { chooseSeason(target.getAttribute('data-season')); return; }
        if (action === 'play-media') { startVOD(state.currentMedia, state.selectedSeason || 1, 1, ''); return; }
        if (action === 'play-episode') { startVOD(state.currentMedia, Number(target.getAttribute('data-season')), Number(target.getAttribute('data-episode')), ''); return; }
        if (action === 'choose-source') { chooseSource(state.currentMedia, state.selectedSeason || 1, 1); return; }
        if (action === 'toggle-library') { toggleLibrary(); return; }
        if (action === 'play-channel') { var channel = state.liveChannelById[target.getAttribute('data-channel')] || state.liveFavorites.find(function (fav) { return String(fav.id) === String(target.getAttribute('data-channel')); }); if (channel) startLive(channel, state.filteredChannels); return; }
        if (action === 'toggle-live-favorite') { toggleLiveFavorite(state.liveChannelById[target.getAttribute('data-channel')]); return; }
        if (action === 'open-guide') { openEPGGuide(); return; }
        if (action === 'guide-play') { var guideChannel = state.liveChannelById[target.getAttribute('data-channel')]; closeModal(); if (guideChannel) startLive(guideChannel, state.liveChannels); return; }
        if (action === 'live-page') { state.livePage += Number(target.getAttribute('data-delta') || 0); updateLiveGrid(); return; }
        if (action === 'player-close') { closePlayer(); return; }
        if (action === 'player-sources') { choosePlayerSource(); return; }
        if (action === 'player-source-select') { switchPlayerSource(target.getAttribute('data-provider') || '', target.getAttribute('data-audio') || ''); return; }
        if (action === 'player-toggle') { togglePlayback(); return; }
        if (action === 'player-back-15') { seekBy(-15000); return; }
        if (action === 'player-forward-15') { seekBy(15000); return; }
        if (action === 'modal-close') { closeModal(); return; }
        if (action === 'modal-backdrop' && event.target === target) { closeModal(); return; }
        if (action === 'modal-autoplay') {
            var context = state.sourceContext;
            closeModal();
            if (context) startVOD(context.item, context.season, context.episode, '', '');
            return;
        }
        if (action === 'source-play') {
            var sourceContext = state.sourceContext;
            var provider = target.getAttribute('data-provider') || '';
            var audio = target.getAttribute('data-audio') || '';
            closeModal();
            if (sourceContext) startVOD(sourceContext.item, sourceContext.season, sourceContext.episode, provider, audio);
            return;
        }
    }

    function onSubmit(event) {
        if (event.target && event.target.id === 'connectForm') {
            event.preventDefault();
            var input = $('#serverAddress');
            if (input) connectToServer(input.value, false).catch(function () {});
        } else if (event.target && event.target.id === 'searchForm') {
            event.preventDefault();
            var search = $('#searchInput');
            runSearch(search ? search.value : '');
        }
    }

    function onInput(event) {
        if (!event.target) return;
        if (event.target.id === 'channelSearch') {
            state.liveQuery = event.target.value || '';
            state.livePage = 0;
            updateLiveGrid();
        }
        // Do not re-render or auto-search while the TV's on-screen keyboard is editing.
        // Submit explicitly with Enter or the Search button after the keyboard is dismissed.
    }

    function onChange(event) {
        if (event.target && event.target.id === 'channelGroup') {
            state.liveGroup = event.target.value || '';
            state.livePage = 0;
            updateLiveGrid();
        }
    }

    function onImageError(event) {
        var image = event.target;
        if (!image || !image.tagName || image.tagName.toLowerCase() !== 'img') return;
        if (image.classList.contains('poster-image')) {
            var poster = image.closest('.poster');
            if (poster) poster.classList.add('broken');
        } else if (image.classList.contains('channel-logo')) {
            var wrap = image.parentNode;
            if (wrap) wrap.innerHTML = '<span class="channel-logo-fallback">TV</span>';
        } else if (image.classList.contains('detail-poster') || image.classList.contains('episode-still') || image.classList.contains('hero-art') || image.classList.contains('detail-backdrop')) {
            image.style.display = 'none';
        }
    }

    function init() {
        loadSavedServers();
        state.liveFavorites = readStoredList(STORAGE_FAVORITES);
        state.continueWatching = readStoredList(STORAGE_CONTINUE);
        state.watchHistory = readStoredList(STORAGE_HISTORY);
        state.recentSearches = readStoredList(STORAGE_SEARCH_HISTORY);
        setConnectedChrome();
        document.addEventListener('click', onClick);
        document.addEventListener('submit', onSubmit);
        document.addEventListener('input', onInput);
        document.addEventListener('change', onChange);
        document.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('error', onImageError, true);
        document.addEventListener('tizenhwkey', function (event) {
            if (event.keyName === 'back') { event.preventDefault(); handleBackKey(); }
        });
        window.addEventListener('resize', function () {
            if (state.player.active && state.player.mode === 'avplay' && window.webapis && webapis.avplay) {
                try { webapis.avplay.setDisplayRect(0, 0, 1920, 1080); } catch (err) {}
            }
        });
        renderDevices();
        var last = '';
        try { last = localStorage.getItem(STORAGE_LAST) || ''; } catch (err) {}
        if (last) connectToServer(last, true).catch(function () {});
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
