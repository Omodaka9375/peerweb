// Peerster - Nostr messager on PeerWeb
// Depends on vendor/nostr-tools.bundle.js which exposes globalThis.NostrTools

const N = globalThis.NostrTools;

// ---------------------------------------------------------------- storage

const DB_NAME = 'emessage';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('channels')) db.createObjectStore('channels', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('messages')) db.createObjectStore('messages', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('profiles')) db.createObjectStore('profiles', { keyPath: 'pubkey' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    return dbPromise;
}

async function dbPut(store, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const guard = setTimeout(() => {
            console.warn(`IndexedDB write timed out for ${store}`);
            resolve(value);
        }, 4000);

        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value);
        tx.oncomplete = () => {
            clearTimeout(guard);
            resolve(value);
        };
        tx.onerror = () => {
            clearTimeout(guard);
            reject(tx.error);
        };
    });
}

async function dbGetAll(store) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        // Guard against browsers whose IndexedDB never settles a transaction.
        const guard = setTimeout(() => {
            console.warn(`IndexedDB read timed out for ${store}`);
            resolve([]);
        }, 4000);

        const tx = db.transaction(store, 'readonly');
        const request = tx.objectStore(store).getAll();
        request.onsuccess = () => {
            clearTimeout(guard);
            resolve(request.result || []);
        };
        request.onerror = () => {
            clearTimeout(guard);
            reject(request.error);
        };
    });
}

async function dbDelete(store, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

// ---------------------------------------------------------------- vault

const VAULT_KEY = 'emessage_vault';
const PLAIN_KEY = 'emessage_key_plain';
const RELAYS_KEY = 'emessage_relays';
const MUTED_KEY = 'emessage_muted';
const DEFAULT_RELAYS = [
    'wss://relay.primal.net',
    'wss://nos.lol',
    'wss://relay.nostr.net',
    'wss://purplepag.es'
];

function bytesToB64(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

function b64ToBytes(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

function hexToBytes(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return bytes;
}

function bytesToHex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function decodeSecret(input) {
    if (input.startsWith('nsec')) {
        const decoded = N.nip19.decode(input);
        if (decoded.type !== 'nsec') throw new Error('Not an nsec');
        return decoded.data instanceof Uint8Array ? decoded.data : hexToBytes(decoded.data);
    }
    if (!/^[0-9a-f]{64}$/i.test(input)) throw new Error('Invalid hex key');
    return hexToBytes(input);
}

async function deriveAesKey(pin, salt) {
    // deriveBits + importKey is more widely supported than PBKDF2 deriveKey.
    const baseKey = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(pin),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' },
        baseKey,
        256
    );
    return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function vaultSupported() {
    return typeof crypto !== 'undefined'
        && Boolean(crypto.subtle)
        && typeof crypto.subtle.deriveBits === 'function'
        && typeof crypto.subtle.encrypt === 'function';
}

async function saveSecret(hexSecret, pin) {
    if (!pin) {
        localStorage.removeItem(VAULT_KEY);
        localStorage.setItem(PLAIN_KEY, hexSecret);
        return;
    }
    localStorage.removeItem(PLAIN_KEY);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(pin, salt);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(hexSecret));
    localStorage.setItem(VAULT_KEY, JSON.stringify({
        salt: bytesToB64(salt),
        iv: bytesToB64(iv),
        data: bytesToB64(new Uint8Array(data))
    }));
}

async function loadSecret(pin) {
    const sealed = localStorage.getItem(VAULT_KEY);
    if (sealed) {
        const vault = JSON.parse(sealed);
        const key = await deriveAesKey(pin, b64ToBytes(vault.salt));
        const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: b64ToBytes(vault.iv) },
            key,
            b64ToBytes(vault.data)
        );
        return new TextDecoder().decode(plain);
    }
    return localStorage.getItem(PLAIN_KEY);
}

function isVaultEncrypted() {
    return Boolean(localStorage.getItem(VAULT_KEY));
}

function hasStoredKey() {
    return isVaultEncrypted() || Boolean(localStorage.getItem(PLAIN_KEY));
}

function loadRelays() {
    try {
        const stored = JSON.parse(localStorage.getItem(RELAYS_KEY));
        if (Array.isArray(stored) && stored.length) return stored;
    } catch (error) {
        console.warn('Unable to read relays', error);
    }
    return [...DEFAULT_RELAYS];
}

function saveRelays(relays) {
    localStorage.setItem(RELAYS_KEY, JSON.stringify(relays));
}

function loadMuted() {
    try {
        const stored = JSON.parse(localStorage.getItem(MUTED_KEY));
        if (Array.isArray(stored)) return stored;
    } catch (error) {
        console.warn('Unable to read muted list', error);
    }
    return [];
}

function saveMuted(pubkeys) {
    localStorage.setItem(MUTED_KEY, JSON.stringify([...pubkeys]));
}

// ---------------------------------------------------------------- state

const state = {
    secretKey: null,
    publicKey: null,
    signer: null,
    relays: loadRelays(),
    pool: null,
    currentChannel: null,
    isDirectMessage: false,
    subscriptions: new Map(),
    replyTo: null,
    unread: new Map(),
    seen: new Set(),
    muted: new Set(loadMuted()),
    reactions: new Map(),
    nip05: new Map(),
    profileModalPubkey: null
};

const allChannels = new Map();
const dmEntries = new Map();
const profiles = new Map();

// ---------------------------------------------------------------- dom

const loadingScreen = document.getElementById('loadingScreen');
const loadingStatus = document.querySelector('.loading-status');
const loginModal = document.getElementById('loginModal');
const loginTitle = document.getElementById('loginTitle');
const loginHint = document.getElementById('loginHint');
const privateKeyInput = document.getElementById('privateKeyInput');
const pinInput = document.getElementById('pinInput');
const pinGroup = document.getElementById('pinGroup');
const keyGroup = document.getElementById('keyGroup');
const connectBtn = document.getElementById('connectBtn');
const nip07Btn = document.getElementById('nip07Btn');
const forgetBtn = document.getElementById('forgetBtn');
const newChannelBtn = document.getElementById('newChannelBtn');
const newDMBtn = document.getElementById('newDMBtn');
const relayBtn = document.getElementById('relayBtn');
const channelList = document.getElementById('channelList');
const dmList = document.getElementById('dmList');
const messageContainer = document.getElementById('messageContainer');
const messageInput = document.getElementById('messageInput');
const sendMessageBtn = document.getElementById('sendMessageBtn');
const currentChannelTitle = document.getElementById('currentChannel');
const usernameSpan = document.querySelector('.username');
const npubSpan = document.querySelector('.npub');
const newChannelModal = document.getElementById('newChannelModal');
const newDMModal = document.getElementById('newDMModal');
const channelNameInput = document.getElementById('channelName');
const channelDescriptionInput = document.getElementById('channelDescription');
const channelPictureInput = document.getElementById('channelPicture');
const channelBannerInput = document.getElementById('channelBanner');
const createChannelBtn = document.getElementById('createChannelBtn');
const dmPubkeyInput = document.getElementById('dmPubkey');
const startDMBtn = document.getElementById('startDMBtn');
const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
const toggleNavigationBtn = document.getElementById('toggleNavigationBtn');
const appSidebar = document.querySelector('.sidebar');
const rightSidebar = document.getElementById('rightSidebar');
const channelProfileModal = document.getElementById('channelProfileModal');
const channelProfileAvatar = document.getElementById('channelProfileAvatar');
const channelProfileName = document.getElementById('channelProfileName');
const channelProfileId = document.getElementById('channelProfileId');
const channelProfileAbout = document.getElementById('channelProfileAbout');
const channelProfileStats = document.getElementById('channelProfileStats');
const headerAvatar = document.getElementById('headerAvatar');
const conversationId = document.getElementById('conversationId');
const emptyState = document.getElementById('emptyState');
const replyBar = document.getElementById('replyBar');
const replyPreview = document.getElementById('replyPreview');
const cancelReplyBtn = document.getElementById('cancelReplyBtn');
const relayModal = document.getElementById('relayModal');
const relayList = document.getElementById('relayList');
const relayInput = document.getElementById('relayInput');
const addRelayBtn = document.getElementById('addRelayBtn');
const mutedList = document.getElementById('mutedList');
const channelSearch = document.getElementById('channelSearch');
const messageSearchBar = document.getElementById('messageSearchBar');
const messageSearchInput = document.getElementById('messageSearchInput');
const toggleSearchBtn = document.getElementById('toggleSearchBtn');
const exportChatBtn = document.getElementById('exportChatBtn');
const muteUserBtn = document.getElementById('muteUserBtn');

// ---------------------------------------------------------------- signing

function makeLocalSigner(secretKey) {
    return {
        async signEvent(template) {
            return N.finalizeEvent(template, secretKey);
        },
        async nip04Encrypt(pubkey, plaintext) {
            return N.nip04.encrypt(secretKey, pubkey, plaintext);
        },
        async nip04Decrypt(pubkey, ciphertext) {
            return N.nip04.decrypt(secretKey, pubkey, ciphertext);
        }
    };
}

function makeExtensionSigner() {
    return {
        async signEvent(template) {
            return window.nostr.signEvent(template);
        }
    };
}

async function signTemplate(template) {
    return state.signer.signEvent(template);
}

async function publish(event) {
    const settled = await Promise.allSettled(state.pool.publish(state.relays, event));
    const ok = settled.filter(result => result.status === 'fulfilled').length;
    if (!ok) console.warn('Publish reached no relay');
    return ok;
}

// ---------------------------------------------------------------- init

function init() {
    state.pool = new N.SimplePool({ enableReconnect: true });

    connectBtn.addEventListener('click', handleConnect);
    nip07Btn.addEventListener('click', handleNip07);
    forgetBtn.addEventListener('click', handleForget);
    newChannelBtn.addEventListener('click', () => showModal(newChannelModal));
    newDMBtn.addEventListener('click', () => showModal(newDMModal));
    relayBtn.addEventListener('click', openRelayModal);
    sendMessageBtn.addEventListener('click', handleSendMessage);
    cancelReplyBtn.addEventListener('click', clearReply);
    addRelayBtn.addEventListener('click', handleAddRelay);
    muteUserBtn.addEventListener('click', toggleMuteCurrentProfile);
    exportChatBtn.addEventListener('click', exportConversation);

    channelSearch.addEventListener('input', () => {
        renderChannels();
        renderDMs();
    });

    toggleSearchBtn.addEventListener('click', () => {
        const hidden = messageSearchBar.classList.toggle('hidden');
        toggleSearchBtn.setAttribute('aria-expanded', String(!hidden));
        if (!hidden) messageSearchInput.focus();
        else {
            messageSearchInput.value = '';
            applyMessageFilter();
        }
    });

    messageSearchInput.addEventListener('input', applyMessageFilter);

    messageInput.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            handleSendMessage();
        }
    });

    messageInput.addEventListener('input', autoGrowComposer);

    createChannelBtn.addEventListener('click', handleNewChannel);
    startDMBtn.addEventListener('click', handleNewDM);

    document.querySelectorAll('.cancel-btn').forEach(button => {
        button.addEventListener('click', () => hideModal(button.closest('.modal')));
    });

    document.querySelectorAll('.modal').forEach(modal => {
        modal.addEventListener('click', event => {
            if (event.target === modal) hideModal(modal);
        });
    });

    toggleSidebarBtn.addEventListener('click', () => {
        const hidden = rightSidebar.classList.toggle('hidden');
        toggleSidebarBtn.setAttribute('aria-expanded', String(!hidden));
        if (!hidden) renderRightSidebar();
    });

    toggleNavigationBtn.addEventListener('click', () => {
        const open = appSidebar.classList.toggle('open');
        toggleNavigationBtn.setAttribute('aria-expanded', String(open));
    });

    document.querySelector('.channel-info').addEventListener('click', event => {
        if (event.target.closest('button')) return;
        if (state.isDirectMessage) showProfileModal(state.currentChannel);
        else if (state.currentChannel) showChannelProfile(state.currentChannel);
    });

    restoreSession();
}

// ---------------------------------------------------------------- auth

function showModal(modal) {
    modal.classList.add('active');
}

function hideModal(modal) {
    modal.classList.remove('active');
}

function showLogin() {
    const encrypted = isVaultEncrypted();
    loginTitle.textContent = encrypted ? 'Unlock Peerster' : 'Connect to Nostr';
    loginHint.textContent = encrypted
        ? 'Enter your PIN to decrypt the stored key on this device.'
        : 'Enter a private key, or use a browser signer extension.';
    keyGroup.classList.toggle('hidden', encrypted);
    pinGroup.classList.remove('hidden');
    pinGroup.querySelector('label').textContent = encrypted
        ? 'PIN'
        : 'PIN (optional, encrypts the stored key)';
    pinInput.placeholder = encrypted ? 'Enter PIN' : 'Leave empty to store unencrypted';
    forgetBtn.classList.toggle('hidden', !encrypted);
    loadingScreen.classList.add('hidden');
    showModal(loginModal);
}

async function restoreSession() {
    if (isVaultEncrypted()) {
        showLogin();
        return;
    }

    if (hasStoredKey()) {
        try {
            const hex = await loadSecret();
            const secretKey = hexToBytes(hex);
            await startSession({ secretKey, publicKey: N.getPublicKey(secretKey), signer: makeLocalSigner(secretKey) });
            return;
        } catch (error) {
            console.error('Stored key could not be used', error);
        }
    }

    showLogin();
}

async function handleConnect() {
    // Encrypted vault: the only input is the PIN, no key needed.
    if (isVaultEncrypted()) {
        const pin = pinInput.value.trim();
        if (!pin) {
            alert('Enter your PIN');
            return;
        }
        loadingScreen.classList.remove('hidden');
        loadingStatus.textContent = 'Unlocking...';
        try {
            const hex = await loadSecret(pin);
            const secretKey = hexToBytes(hex);
            await startSession({ secretKey, publicKey: N.getPublicKey(secretKey), signer: makeLocalSigner(secretKey) });
            pinInput.value = '';
            hideModal(loginModal);
        } catch (error) {
            console.error('Unlock failed', error);
            alert('Wrong PIN');
            loadingScreen.classList.add('hidden');
        }
        return;
    }

    const raw = privateKeyInput.value.trim();
    if (!raw) {
        alert('Enter a private key');
        return;
    }

    let secretKey;
    try {
        secretKey = decodeSecret(raw);
    } catch (error) {
        alert('Invalid private key');
        return;
    }

    loadingScreen.classList.remove('hidden');
    loadingStatus.textContent = 'Connecting...';

    const pin = pinInput.value.trim();
    if (pin && !vaultSupported()) {
        alert('This browser cannot encrypt the key. Connects without PIN.');
    }

    try {
        let saveError = null;
        try {
            await saveSecret(bytesToHex(secretKey), pin && vaultSupported() ? pin : '');
        } catch (error) {
            saveError = error;
            await saveSecret(bytesToHex(secretKey), '');
        }
        await startSession({ secretKey, publicKey: N.getPublicKey(secretKey), signer: makeLocalSigner(secretKey) });
        privateKeyInput.value = '';
        pinInput.value = '';
        hideModal(loginModal);
        if (saveError) console.warn('Key stored unencrypted', saveError);
    } catch (error) {
        console.error('Connect failed', error);
        alert('Connection failed');
        loadingScreen.classList.add('hidden');
    }
}

async function handleNip07() {
    if (!window.nostr) {
        alert('No browser signer found. Install a NIP-07 extension such as Alby or nos2x.');
        return;
    }
    loadingScreen.classList.remove('hidden');
    loadingStatus.textContent = 'Waiting for signer...';
    try {
        const publicKey = await window.nostr.getPublicKey();
        await startSession({ publicKey, signer: makeExtensionSigner() });
        hideModal(loginModal);
    } catch (error) {
        console.error('Extension login failed', error);
        alert('Extension signer refused the request');
        loadingScreen.classList.add('hidden');
    }
}

function handleForget() {
    localStorage.removeItem(VAULT_KEY);
    localStorage.removeItem(PLAIN_KEY);
    location.reload();
}

async function startSession({ secretKey = null, publicKey, signer }) {
    state.secretKey = secretKey;
    state.publicKey = publicKey;
    state.signer = signer;

    const npub = N.nip19.npubEncode(publicKey);
    profiles.set(publicKey, {
        pubkey: publicKey,
        name: npub.slice(0, 12) + '...',
        picture: null,
        banner: null,
        about: '',
        complete: false
    });
    updateProfileDisplay(publicKey);

    await hydrateFromDb();
    loadingScreen.classList.add('hidden');

    loadProfile(publicKey).catch(console.error);
    subscribeChannels();
    subscribeInbox();
    if (secretKey) subscribeGiftWraps();
}

// ---------------------------------------------------------------- cache

async function hydrateFromDb() {
    const [channels, messages, cachedProfiles] = await Promise.all([
        dbGetAll('channels'),
        dbGetAll('messages'),
        dbGetAll('profiles')
    ]);

    for (const channel of channels) allChannels.set(channel.id, channel);
    for (const profile of cachedProfiles) profiles.set(profile.pubkey, profile);

    for (const message of messages) {
        if (message.kind === 4 || message.kind === 14) {
            if (!dmEntries.has(message.conversation)) dmEntries.set(message.conversation, makeDmEntry(message.conversation));
        }
    }

    renderChannels();
    renderDMs();
}

function makeDmEntry(pubkey) {
    const profile = profiles.get(pubkey);
    return {
        id: pubkey,
        pubkey,
        name: profile?.name || N.nip19.npubEncode(pubkey).slice(0, 12) + '...'
    };
}

// ---------------------------------------------------------------- relays

function openRelayModal() {
    renderRelayList();
    renderMutedList();
    showModal(relayModal);
}

function renderMutedList() {
    mutedList.replaceChildren();
    if (!state.muted.size) {
        mutedList.appendChild(emptyHint('No muted users.'));
        return;
    }
    for (const pubkey of state.muted) {
        const row = document.createElement('div');
        row.className = 'relay-row';

        const label = document.createElement('span');
        label.className = 'relay-url';
        label.textContent = profiles.get(pubkey)?.name || N.nip19.npubEncode(pubkey).slice(0, 16) + '...';

        const unmute = document.createElement('button');
        unmute.type = 'button';
        unmute.className = 'msg-action';
        unmute.textContent = 'Unmute';
        unmute.addEventListener('click', () => setMuted(pubkey, false));

        row.append(label, unmute);
        mutedList.appendChild(row);
    }
}

function setMuted(pubkey, muted) {
    if (muted) state.muted.add(pubkey);
    else state.muted.delete(pubkey);
    saveMuted(state.muted);
    renderMutedList();
    updateMuteButton();

    if (!state.currentChannel) return;
    messageContainer.replaceChildren();
    renderCachedConversation(state.currentChannel).catch(console.error);
}

async function renderCachedConversation(id) {
    const cached = (await dbGetAll('messages'))
        .filter(row => row.conversation === id)
        .sort((a, b) => a.created_at - b.created_at);
    for (const row of cached) displayChannelMessage(row);
}

function isMuted(pubkey) {
    return state.muted.has(pubkey);
}

function toggleMuteCurrentProfile() {
    const pubkey = state.profileModalPubkey;
    if (!pubkey) return;
    setMuted(pubkey, !isMuted(pubkey));
}

function updateMuteButton() {
    const pubkey = state.profileModalPubkey;
    if (!pubkey) return;
    muteUserBtn.textContent = isMuted(pubkey) ? 'Unmute user' : 'Mute user';
}

function renderRelayList() {
    relayList.replaceChildren();
    for (const url of state.relays) {
        const row = document.createElement('div');
        row.className = 'relay-row';

        const label = document.createElement('span');
        label.className = 'relay-url';
        label.textContent = url;

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'icon-btn';
        remove.setAttribute('aria-label', `Remove ${url}`);
        remove.textContent = 'x';
        remove.addEventListener('click', () => {
            if (state.relays.length <= 1) {
                alert('At least one relay is required');
                return;
            }
            state.relays = state.relays.filter(item => item !== url);
            saveRelays(state.relays);
            renderRelayList();
        });

        row.append(label, remove);
        relayList.appendChild(row);
    }
}

function handleAddRelay() {
    const url = relayInput.value.trim();
    if (!/^wss:\/\/[^\s]+$/i.test(url)) {
        alert('Relay must be a wss:// URL');
        return;
    }
    if (state.relays.includes(url)) {
        alert('Relay already in the list');
        return;
    }
    state.relays.push(url);
    saveRelays(state.relays);
    relayInput.value = '';
    renderRelayList();
}

// ---------------------------------------------------------------- channels

function parseChannelMetadata(content) {
    try {
        const meta = JSON.parse(content);
        return {
            name: meta.name || content,
            about: meta.about || '',
            picture: meta.picture || null,
            banner: meta.banner || null
        };
    } catch (error) {
        return { name: content, about: '', picture: null, banner: null };
    }
}

function subscribeChannels() {
    const sub = state.pool.subscribeMany(state.relays, { kinds: [40], limit: 100 }, {
        onevent(event) {
            const meta = parseChannelMetadata(event.content);
            const channel = {
                id: event.id,
                name: meta.name,
                about: meta.about,
                picture: meta.picture,
                banner: meta.banner,
                created_at: event.created_at,
                pubkey: event.pubkey
            };
            if (!allChannels.has(channel.id)) dbPut('channels', channel).catch(console.error);
            allChannels.set(channel.id, channel);
            renderChannels();
        }
    });
    state.subscriptions.set('channels', sub);
}

function query() {
    return (channelSearch.value || '').trim().toLowerCase();
}

function renderChannels() {
    channelList.replaceChildren();
    channelList.className = 'section-list channel-list';

    if (!allChannels.size) {
        channelList.appendChild(emptyHint('No channels yet.'));
        return;
    }

    const needle = query();
    const sorted = [...allChannels.values()]
        .filter(channel => !needle || channel.name.toLowerCase().includes(needle))
        .sort((a, b) => b.created_at - a.created_at);
    if (!sorted.length) {
        channelList.appendChild(emptyHint('No channels match that search.'));
        return;
    }
    for (const channel of sorted) {
        channelList.appendChild(renderListItem({
            id: channel.id,
            name: channel.name,
            picture: channel.picture,
            isDm: false,
            active: !state.isDirectMessage && state.currentChannel === channel.id
        }));
    }
}

function renderListItem({ id, name, picture, isDm, active }) {
    const row = document.createElement('div');
    row.className = 'list-item';
    if (active) row.classList.add('active');
    row.dataset.pubkey = id;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    paintAvatar(avatar, picture, name);

    const label = document.createElement('span');
    label.className = 'name';
    label.textContent = name;

    row.append(avatar, label);

    const unread = state.unread.get(id) || 0;
    if (unread > 0) {
        const badge = document.createElement('span');
        badge.className = 'unread-badge';
        badge.textContent = unread > 99 ? '99+' : String(unread);
        row.appendChild(badge);
    }

    row.addEventListener('click', () => selectChannel(id, isDm));
    return row;
}

function emptyHint(text) {
    const div = document.createElement('div');
    div.className = 'list-empty';
    div.textContent = text;
    return div;
}

// ---------------------------------------------------------------- inbox / DMs

function subscribeInbox() {
    state.subscriptions.set('dm-own', state.pool.subscribeMany(state.relays, {
        kinds: [4],
        authors: [state.publicKey]
    }, { onevent: handleLegacyDm }));

    state.subscriptions.set('dm-in', state.pool.subscribeMany(state.relays, {
        kinds: [4],
        '#p': [state.publicKey]
    }, { onevent: handleLegacyDm }));
}

function handleLegacyDm(event) {
    if (event.kind !== 4) return;
    const isMine = event.pubkey === state.publicKey;
    const recipient = event.tags.find(tag => tag[0] === 'p')?.[1];
    const other = isMine ? recipient : event.pubkey;
    if (!other) return;

    if (!dmEntries.has(other)) {
        dmEntries.set(other, makeDmEntry(other));
        renderDMs();
    }

    displayMessage(event, other).catch(console.error);
}

function subscribeGiftWraps() {
    state.subscriptions.set('giftwrap', state.pool.subscribeMany(state.relays, {
        kinds: [1059],
        '#p': [state.publicKey]
    }, { onevent: handleGiftWrap }));
}

async function handleGiftWrap(event) {
    if (!state.secretKey || state.seen.has(event.id)) return;
    state.seen.add(event.id);

    try {
        const rumor = N.nip59.unwrapEvent(event, state.secretKey);
        if (!rumor || rumor.kind !== 14) return;

        const other = rumor.pubkey === state.publicKey
            ? rumor.tags.find(tag => tag[0] === 'p')?.[1]
            : rumor.pubkey;
        if (!other) return;

        if (!dmEntries.has(other)) {
            dmEntries.set(other, makeDmEntry(other));
            renderDMs();
        }

        const row = {
            id: rumor.id,
            conversation: other,
            kind: 14,
            created_at: rumor.created_at,
            pubkey: rumor.pubkey,
            content: rumor.content,
            tags: rumor.tags || []
        };
        await dbPut('messages', row);

        if (state.currentChannel === other) displayChannelMessage(row);
        else bumpUnread(other);
    } catch (error) {
        // Wraps for other keys, or already processed.
    }
}

function bumpUnread(id) {
    if (state.currentChannel === id) return;
    state.unread.set(id, (state.unread.get(id) || 0) + 1);
    renderChannels();
    renderDMs();
}

function renderDMs() {
    dmList.replaceChildren();
    dmList.className = 'section-list dm-list';

    if (!dmEntries.size) {
        dmList.appendChild(emptyHint('No direct messages.'));
        return;
    }

    const needle = query();
    for (const dm of dmEntries.values()) {
        const profile = profiles.get(dm.pubkey);
        const name = profile?.name || dm.name;
        if (needle && !name.toLowerCase().includes(needle) && !dm.pubkey.toLowerCase().includes(needle)) continue;
        dmList.appendChild(renderListItem({
            id: dm.id,
            name,
            picture: profile?.picture || null,
            isDm: true,
            active: state.isDirectMessage && state.currentChannel === dm.id
        }));
    }
}

// ---------------------------------------------------------------- modals

async function handleNewChannel() {
    const name = channelNameInput.value.trim();
    if (!name) {
        alert('Enter a channel name');
        return;
    }

    const about = channelDescriptionInput.value.trim();
    const picture = channelPictureInput.value.trim() || null;
    const banner = channelBannerInput.value.trim() || null;

    const template = {
        kind: 40,
        content: JSON.stringify({ name, about, picture, banner }),
        created_at: Math.floor(Date.now() / 1000),
        tags: []
    };

    try {
        const event = await signTemplate(template);
        await publish(event);
        const channel = {
            id: event.id,
            name,
            about,
            picture,
            banner,
            created_at: template.created_at,
            pubkey: state.publicKey
        };
        allChannels.set(channel.id, channel);
        await dbPut('channels', channel);
        renderChannels();
        hideModal(newChannelModal);
        channelNameInput.value = '';
        channelDescriptionInput.value = '';
        channelPictureInput.value = '';
        channelBannerInput.value = '';
    } catch (error) {
        console.error('Channel creation failed', error);
        alert('Failed to create channel');
    }
}

function handleNewDM() {
    const raw = dmPubkeyInput.value.trim();
    if (!raw) {
        alert('Enter a public key');
        return;
    }

    try {
        const pubkey = raw.startsWith('npub') ? N.nip19.decode(raw).data : raw;
        if (!/^[0-9a-f]{64}$/i.test(pubkey)) throw new Error('Invalid npub');
        if (!dmEntries.has(pubkey)) dmEntries.set(pubkey, makeDmEntry(pubkey));
        renderDMs();
        hideModal(newDMModal);
        dmPubkeyInput.value = '';
        selectChannel(pubkey, true);
    } catch (error) {
        alert('Invalid public key');
    }
}

// ---------------------------------------------------------------- conversation

function selectChannel(id, isDm) {
    if (state.currentChannel === id && state.isDirectMessage === isDm) return;

    for (const [key, sub] of [...state.subscriptions]) {
        if (key === id || key.startsWith(id + '-')) {
            sub.close();
            state.subscriptions.delete(key);
        }
    }

    state.currentChannel = id;
    state.isDirectMessage = isDm;
    clearReply();
    state.unread.delete(id);
    messageContainer.replaceChildren();
    emptyState.classList.add('hidden');
    messageContainer.classList.remove('hidden');

    if (isDm) {
        const profile = profiles.get(id);
        const name = profile?.name || makeDmEntry(id).name;
        currentChannelTitle.textContent = name;
        paintAvatar(headerAvatar, profile?.picture, name);
        conversationId.textContent = N.nip19.npubEncode(id).slice(0, 20) + '...';
        headerAvatar.classList.remove('channel-avatar');
        headerAvatar.classList.add('dm-avatar');
        loadProfile(id).catch(console.error);
    } else {
        const channel = allChannels.get(id);
        const name = channel?.name || 'Unknown';
        currentChannelTitle.textContent = name;
        paintAvatar(headerAvatar, channel?.picture, name);
        conversationId.textContent = id.slice(0, 20) + '...';
        headerAvatar.classList.remove('dm-avatar');
        headerAvatar.classList.add('channel-avatar');

        state.subscriptions.set(id, state.pool.subscribeMany(state.relays, {
            kinds: [42],
            '#e': [id]
        }, {
            onevent(event) {
                persistChannelMessage(event, id).catch(console.error);
            }
        }));

        // Reactions (NIP-25) and deletions (NIP-09) reference messages by "e" tag.
        state.subscriptions.set(id + '-react', state.pool.subscribeMany(state.relays, {
            kinds: [7],
            '#e': [id]
        }, {
            onevent(event) {
                const target = event.tags.find(tag => tag[0] === 'e')?.[1];
                if (target) applyReaction(target, event.content, event.pubkey === state.publicKey);
            }
        }));

        state.subscriptions.set(id + '-del', state.pool.subscribeMany(state.relays, {
            kinds: [5]
        }, {
            onevent(event) {
                for (const tag of event.tags) {
                    if (tag[0] === 'e' && tag[1]) {
                        dbDelete('messages', tag[1]).catch(console.error);
                        messageContainer.querySelector(`[data-id="${tag[1]}"]`)?.remove();
                    }
                }
            }
        }));
    }

    loadConversation(id, isDm).catch(console.error);
    appSidebar.classList.remove('open');
    toggleNavigationBtn.setAttribute('aria-expanded', 'false');
    renderChannels();
    renderDMs();
    renderRightSidebar();
}

async function loadConversation(id, isDm) {
    const cached = (await dbGetAll('messages'))
        .filter(row => row.conversation === id)
        .sort((a, b) => a.created_at - b.created_at);

    for (const row of cached) displayChannelMessage(row);

    if (isDm) {
        state.subscriptions.set(id + '-a', state.pool.subscribeMany(state.relays, {
            kinds: [4],
            authors: [state.publicKey],
            '#p': [id]
        }, { onevent: event => displayMessage(event, id).catch(console.error) }));

        state.subscriptions.set(id + '-b', state.pool.subscribeMany(state.relays, {
            kinds: [4],
            authors: [id],
            '#p': [state.publicKey]
        }, { onevent: event => displayMessage(event, id).catch(console.error) }));
    }
}

function persistChannelMessage(event, conversation) {
    return dbPut('messages', {
        id: event.id,
        conversation,
        kind: event.kind,
        created_at: event.created_at,
        pubkey: event.pubkey,
        content: event.content,
        tags: event.tags || []
    }).then(() => displayChannelMessage(event));
}

async function displayMessage(event, conversation) {
    let content = event.content;
    if (event.kind === 4) {
        try {
            const other = event.pubkey === state.publicKey ? conversation : event.pubkey;
            content = await state.signer.nip04Decrypt(other, event.content);
        } catch (error) {
            content = '[unable to decrypt]';
        }
    }

    const row = {
        id: event.id,
        conversation,
        kind: event.kind,
        created_at: event.created_at,
        pubkey: event.pubkey,
        content,
        tags: event.tags || []
    };
    await dbPut('messages', row);
    displayChannelMessage(row);
}

function displayChannelMessage(row) {
    if (isMuted(row.pubkey)) return;
    if (messageContainer.querySelector(`[data-id="${row.id}"]`)) return;

    const messageDiv = document.createElement('div');
    messageDiv.className = 'message';
    messageDiv.dataset.id = row.id;
    messageDiv.dataset.pubkey = row.pubkey;
    messageDiv.dataset.timestamp = String(row.created_at);
    if (row.pubkey === state.publicKey) messageDiv.classList.add('own');

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    const profile = profiles.get(row.pubkey);
    const displayName = profile?.name || N.nip19.npubEncode(row.pubkey).slice(0, 12) + '...';
    paintAvatar(avatar, profile?.picture, displayName);
    avatar.addEventListener('click', () => showProfileModal(row.pubkey));

    const wrapper = document.createElement('div');
    wrapper.className = 'message-wrapper';

    const author = document.createElement('div');
    author.className = 'name';
    author.textContent = displayName;
    author.addEventListener('click', () => showProfileModal(row.pubkey));

    // Only show the short npub tail when a real profile name exists.
    if (profile?.name) {
        const callSign = document.createElement('span');
        callSign.className = 'call-sign';
        callSign.textContent = N.nip19.npubEncode(row.pubkey).slice(5, 11);
        author.appendChild(callSign);
    }

    const timestamp = document.createElement('span');
    timestamp.className = 'timestamp';
    timestamp.textContent = new Date(row.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    author.appendChild(timestamp);

    const content = document.createElement('div');
    content.className = 'message-content';

    const parentQuote = findReplyParent(row);
    if (parentQuote) {
        const quote = document.createElement('div');
        quote.className = 'reply-quote';
        quote.textContent = parentQuote;
        content.appendChild(quote);
    }

    const text = document.createElement('span');
    text.textContent = row.content;
    content.appendChild(text);

    const actions = document.createElement('div');
    actions.className = 'message-actions';
    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'msg-action';
    replyBtn.textContent = 'Reply';
    replyBtn.addEventListener('click', () => setReply(row));
    actions.appendChild(replyBtn);

    const reactBtn = document.createElement('button');
    reactBtn.type = 'button';
    reactBtn.className = 'msg-action';
    reactBtn.textContent = row.reactedByMe ? '♥' : '♡';
    reactBtn.title = 'React with a heart';
    reactBtn.addEventListener('click', () => toggleReaction(row));
    actions.appendChild(reactBtn);

    if (row.pubkey === state.publicKey && row.kind === 42) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'msg-action';
        deleteBtn.textContent = 'Delete';
        deleteBtn.addEventListener('click', () => deleteMessage(row));
        actions.appendChild(deleteBtn);
    }

    wrapper.append(author, content, actions);
    messageDiv.append(avatar, wrapper);

    const reactionBar = document.createElement('div');
    reactionBar.className = 'reaction-bar';
    messageDiv.appendChild(reactionBar);
    renderReactions(row.id, reactionBar);

    insertOrdered(messageDiv, row.created_at);
}

function renderReactions(messageId, container) {
    container.replaceChildren();
    const reaction = state.reactions.get(messageId);
    if (!reaction || !reaction.count) return;

    const chip = document.createElement('span');
    chip.className = 'reaction-chip';
    chip.textContent = `♥ ${reaction.count}`;
    container.appendChild(chip);
}

async function toggleReaction(row) {
    if (!state.currentChannel) return;

    const reaction = state.reactions.get(row.id) || { count: 0, mine: false };
    const content = reaction.mine ? '-' : '+';
    const tags = [['e', row.id], ['p', row.pubkey]];

    try {
        const event = await signTemplate({
            kind: 7,
            content,
            created_at: Math.floor(Date.now() / 1000),
            tags
        });
        await publish(event);
        applyReaction(row.id, content, true);
        void event;
    } catch (error) {
        console.error('Reaction failed', error);
        alert('Failed to react');
    }
}

function applyReaction(messageId, content, mine) {
    const reaction = state.reactions.get(messageId) || { count: 0, mine: false };
    if (!mine) return;
    if (content === '+') {
        if (!reaction.mine) {
            reaction.mine = true;
            reaction.count += 1;
        }
    } else {
        if (reaction.mine) {
            reaction.mine = false;
            reaction.count = Math.max(0, reaction.count - 1);
        }
    }
    state.reactions.set(messageId, reaction);
    refreshReactionUI(messageId);
}

function refreshReactionUI(messageId) {
    const node = messageContainer.querySelector(`[data-id="${messageId}"]`);
    if (!node) return;
    const container = node.querySelector('.reaction-bar');
    if (container) renderReactions(messageId, container);
    const reactBtn = node.querySelector('.message-actions button:nth-of-type(2)');
    if (reactBtn) reactBtn.textContent = state.reactions.get(messageId)?.mine ? '♥' : '♡';
}

async function deleteMessage(row) {
    if (row.pubkey !== state.publicKey) return;
    try {
        const event = await signTemplate({
            kind: 5,
            content: 'deleted',
            created_at: Math.floor(Date.now() / 1000),
            tags: [['e', row.id]]
        });
        await publish(event);
        await dbDelete('messages', row.id);
        messageContainer.querySelector(`[data-id="${row.id}"]`)?.remove();
    } catch (error) {
        console.error('Delete failed', error);
        alert('Failed to delete');
    }
}

function applyMessageFilter() {
    const needle = (messageSearchInput.value || '').trim().toLowerCase();
    messageContainer.querySelectorAll('.message').forEach(node => {
        const content = node.querySelector('.message-content')?.textContent.toLowerCase() || '';
        node.classList.toggle('search-hidden', Boolean(needle) && !content.includes(needle));
    });
}

function exportConversation() {
    if (!state.currentChannel) {
        alert('Select a conversation first');
        return;
    }
    const lines = [];
    for (const node of messageContainer.children) {
        if (node.classList.contains('search-hidden')) continue;
        const who = node.querySelector('.name')?.firstChild?.textContent || '?';
        const time = node.querySelector('.timestamp')?.textContent || '';
        const text = node.querySelector('.message-content')?.textContent || '';
        lines.push(`[${time}] ${who}: ${text}`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `peerster-${state.currentChannel.slice(0, 8)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
}

function findReplyParent(row) {
    const tags = row.tags || [];
    const reply = tags.find(tag => tag[0] === 'e' && tag[3] === 'reply');
    if (!reply) return null;
    const node = messageContainer.querySelector(`[data-id="${reply[1]}"] .message-content`);
    return node ? node.textContent.slice(0, 80) : null;
}

function insertOrdered(node, createdAt) {
    for (const child of messageContainer.children) {
        const time = Number(child.dataset.timestamp || 0);
        if (createdAt < time) {
            messageContainer.insertBefore(node, child);
            return;
        }
    }
    messageContainer.appendChild(node);
    messageContainer.scrollTop = messageContainer.scrollHeight;
}

function setReply(row) {
    state.replyTo = row;
    replyPreview.textContent = row.content.slice(0, 80);
    replyBar.classList.remove('hidden');
    messageInput.focus();
}

function clearReply() {
    state.replyTo = null;
    replyBar.classList.add('hidden');
    replyPreview.textContent = '';
}

// One row until the text actually wraps, then grow up to the CSS max-height.
function autoGrowComposer() {
    messageInput.style.height = 'auto';
    messageInput.style.height = `${Math.min(messageInput.scrollHeight, 132)}px`;
}

function resetComposer() {
    messageInput.value = '';
    messageInput.style.height = '';
    clearReply();
}

// ---------------------------------------------------------------- sending

async function handleSendMessage() {
    const content = messageInput.value.trim();
    if (!content) return;
    if (!state.currentChannel) {
        alert('Select a channel or DM first');
        return;
    }

    try {
        if (state.isDirectMessage) {
            if (!state.secretKey) {
                alert('Sending encrypted DMs needs a local key. Sign in with an nsec.');
                return;
            }
            const recipient = state.currentChannel;
            const wrap = N.nip17.wrapEvent(state.secretKey, { publicKey: recipient }, content);
            await publish(wrap);

            const row = {
                id: 'local-' + wrap.sig.slice(0, 40),
                conversation: recipient,
                kind: 14,
                created_at: wrap.created_at,
                pubkey: state.publicKey,
                content,
                tags: [['p', recipient]]
            };
            await dbPut('messages', row);
            displayChannelMessage(row);
        } else {
            const tags = [['e', state.currentChannel, '', 'root']];
            if (state.replyTo) {
                tags.push(['e', state.replyTo.id, '', 'reply', state.replyTo.pubkey]);
                tags.push(['p', state.replyTo.pubkey]);
            }

            const event = await signTemplate({
                kind: 42,
                content,
                created_at: Math.floor(Date.now() / 1000),
                tags
            });
            await publish(event);

            const row = {
                id: event.id,
                conversation: state.currentChannel,
                kind: 42,
                created_at: event.created_at,
                pubkey: event.pubkey,
                content,
                tags: event.tags
            };
            await dbPut('messages', row);
            displayChannelMessage(row);
        }

        resetComposer();
    } catch (error) {
        console.error('Send failed', error);
        alert('Failed to send message');
    }
}

// ---------------------------------------------------------------- profiles

async function loadProfile(pubkey) {
    const known = profiles.get(pubkey);
    if (known?.complete) return known;

    return new Promise(resolve => {
        let done = false;
        const finish = profile => {
            if (done) return;
            done = true;
            profiles.set(pubkey, profile);
            dbPut('profiles', profile).catch(console.error);
            updateProfileDisplay(pubkey);
            sub.close();
            resolve(profile);
        };

        const sub = state.pool.subscribeMany(state.relays, { kinds: [0], authors: [pubkey] }, {
            onevent(event) {
                try {
                    const meta = JSON.parse(event.content);
                    finish({
                        pubkey,
                        name: meta.name || meta.display_name || N.nip19.npubEncode(pubkey).slice(0, 12) + '...',
                        picture: meta.picture || null,
                        banner: meta.banner || null,
                        about: meta.about || '',
                        complete: true
                    });
                } catch (error) {
                    console.warn('Bad profile metadata', error);
                }
            }
        });

        setTimeout(() => finish({
            pubkey,
            name: N.nip19.npubEncode(pubkey).slice(0, 12) + '...',
            picture: null,
            banner: null,
            about: '',
            complete: true
        }), 4000);
    });
}

function updateProfileDisplay(pubkey) {
    const profile = profiles.get(pubkey);
    if (!profile) return;

    if (pubkey === state.publicKey) {
        const userAvatar = document.querySelector('.user-profile .avatar');
        if (userAvatar) paintAvatar(userAvatar, profile.picture, profile.name);
        if (usernameSpan) usernameSpan.textContent = profile.name;
        if (npubSpan) npubSpan.textContent = N.nip19.npubEncode(pubkey);
    }

    document.querySelectorAll(`[data-pubkey="${pubkey}"]`).forEach(element => {
        const avatar = element.querySelector('.avatar');
        if (avatar) paintAvatar(avatar, profile.picture, profile.name);
        const name = element.querySelector('.name');
        if (name) {
            const kept = Array.from(name.querySelectorAll('.call-sign, .timestamp'));
            name.textContent = profile.name;
            for (const node of kept) name.appendChild(node);
        }
    });

    if (state.currentChannel === pubkey) {
        currentChannelTitle.textContent = profile.name;
        paintAvatar(headerAvatar, profile.picture, profile.name);
    }
}

async function showProfileModal(pubkey) {
    state.profileModalPubkey = pubkey;
    let profile = profiles.get(pubkey);
    if (!profile) profile = await loadProfile(pubkey);
    if (!profile) return;

    const modal = document.getElementById('profileModal');
    paintAvatar(modal.querySelector('.profile-modal-avatar'), profile.picture, profile.name);
    modal.querySelector('.profile-modal-name').textContent = profile.name;
    modal.querySelector('.profile-modal-npub').textContent = N.nip19.npubEncode(pubkey);
    modal.querySelector('.profile-modal-about').textContent = profile.about || 'No bio available';
    updateMuteButton();
    showModal(modal);

    verifyNip05(pubkey, profile).catch(console.error);
}

async function verifyNip05(pubkey, profile) {
    if (!profile.nip05) return;
    if (state.nip05.has(pubkey)) return;
    state.nip05.set(pubkey, false);

    const [name, domain] = profile.nip05.split('@');
    if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) return;

    try {
        const response = await fetch(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name || '_')}`);
        if (!response.ok) return;
        const data = await response.json();
        const expected = data?.names?.[name || '_'];
        if (expected === pubkey) {
            state.nip05.set(pubkey, true);
            const badge = document.getElementById('profileModal').querySelector('.profile-modal-npub');
            badge.textContent = `${profile.nip05} ✓ ${N.nip19.npubEncode(pubkey)}`;
            badge.classList.add('nip05-verified');
        }
    } catch (error) {
        // No network or bad domain; ignore.
    }
}

function setBackgroundImage(element, image) {
    element.style.backgroundImage = `url(${JSON.stringify(image)})`;
}

function initialsOf(text, fallback = '?') {
    const trimmed = String(text || '').trim();
    if (!trimmed) return fallback;
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
    return trimmed.slice(0, 2).toUpperCase();
}

// Picture when available, monogram when not. Keeps every avatar deliberate.
function paintAvatar(element, picture, label) {
    if (picture) {
        setBackgroundImage(element, picture);
        element.classList.remove('monogram');
        element.textContent = '';
        return;
    }
    element.style.backgroundImage = 'none';
    element.classList.add('monogram');
    element.textContent = initialsOf(label);
}

// ---------------------------------------------------------------- sidebar

function renderRightSidebar() {
    rightSidebar.replaceChildren();
    if (!state.currentChannel) {
        rightSidebar.appendChild(sidebarHint('Select a channel to see its details.'));
        return;
    }

    if (state.isDirectMessage) {
        const profile = profiles.get(state.currentChannel) || makeDmEntry(state.currentChannel);
        rightSidebar.appendChild(createProfileCard({
            name: profile.name,
            picture: profile.picture,
            banner: profile.banner,
            about: profile.about
        }));
        return;
    }

    const channel = allChannels.get(state.currentChannel);
    if (!channel) {
        rightSidebar.appendChild(sidebarHint('Channel details are unavailable.'));
        return;
    }

    const card = createProfileCard({
        name: channel.name,
        picture: channel.picture,
        banner: channel.banner,
        about: channel.about
    });
    card.classList.add('channel-card');
    card.addEventListener('click', () => showChannelProfile(state.currentChannel));
    rightSidebar.appendChild(card);
}

function sidebarHint(text) {
    const hint = document.createElement('p');
    hint.className = 'sidebar-empty';
    hint.textContent = text;
    return hint;
}

function createProfileCard({ name, picture, banner, about }) {
    const card = document.createElement('div');
    card.className = 'profile-card';

    const bannerEl = document.createElement('div');
    bannerEl.className = 'banner';
    setBackgroundImage(bannerEl, banner || 'img/default-banner.svg');

    const content = document.createElement('div');
    content.className = 'content';

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    paintAvatar(avatar, picture, name);

    const nameEl = document.createElement('div');
    nameEl.className = 'name';
    nameEl.textContent = name;

    content.append(avatar, nameEl);

    if (about) {
        const aboutEl = document.createElement('div');
        aboutEl.className = 'about';
        aboutEl.textContent = about;
        content.appendChild(aboutEl);
    }

    card.append(bannerEl, content);
    return card;
}

function showChannelProfile(channelId) {
    const channel = allChannels.get(channelId);
    if (!channel) return;

    paintAvatar(channelProfileAvatar, channel.picture, channel.name);
    channelProfileName.textContent = channel.name;
    channelProfileId.textContent = `Channel ID: ${channel.id}`;
    channelProfileAbout.textContent = channel.about || 'No description available';
    channelProfileStats.replaceChildren(createChannelStat(messageContainer.children.length, 'Messages'));
    showModal(channelProfileModal);
}

function createChannelStat(value, label) {
    const stat = document.createElement('div');
    stat.className = 'channel-stat';
    const valueEl = document.createElement('span');
    valueEl.className = 'value';
    valueEl.textContent = String(value);
    const labelEl = document.createElement('span');
    labelEl.className = 'label';
    labelEl.textContent = label;
    stat.append(valueEl, labelEl);
    return stat;
}

init();
