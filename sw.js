const CACHE_NAME = 'shoga-viewer-v12';
const SHELL_ASSETS = ['./', './index.html', './manifest.json', './app.js'];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(SHELL_ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(
            keys.filter(key => key.startsWith('shoga-viewer-') && key !== CACHE_NAME)
                .map(key => caches.delete(key))
        )).then(() => self.clients.claim())
    );
});

function isStaticAppAsset(url) {
    const root = new URL(self.registration.scope);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return false;
    const relativePath = url.pathname.slice(root.pathname.length);
    if (url.search || !relativePath || relativePath.includes('..')) return false;
    return relativePath === 'index.html' ||
        relativePath === 'manifest.json' ||
        relativePath === 'app.js' ||
        relativePath === 'hls.min.js' ||
        (/^(src|unpkg)\//.test(relativePath) && /\.(js|css|wasm)$/.test(relativePath)) ||
        /^icon(?:-[-\w]+)?\.(?:svg|png)$/.test(relativePath);
}

function isAppShellNavigation(url) {
    const root = new URL(self.registration.scope);
    return url.origin === root.origin && !url.search && !url.hash &&
        (url.pathname === root.pathname || url.pathname === root.pathname + 'index.html');
}

async function openAppCache() {
    try { return await caches.open(CACHE_NAME); } catch (error) {
        console.warn('[Shoga offline cache]', error?.message || error);
        return null;
    }
}

async function readAppCache(cache, request) {
    if (!cache) return undefined;
    try { return await cache.match(request); } catch (error) {
        console.warn('[Shoga offline cache]', error?.message || error);
        return undefined;
    }
}

async function fetchAndCache(request, cache) {
    const response = await fetch(request);
    if (!cache) return response;
    const requestUrl = new URL(request.url);
    const responseUrl = response.url ? new URL(response.url) : requestUrl;
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (response.ok && response.type !== 'opaque' &&
        responseUrl.origin === requestUrl.origin &&
        responseUrl.pathname === requestUrl.pathname &&
        !/\b(?:no-store|private)\b/i.test(cacheControl)) {
        try { await cache.put(request, response.clone()); } catch (error) {

            console.warn('[Shoga offline cache]', error?.message || error);
        }
    }
    return response;
}

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || request.headers.has('Authorization') ||
        request.headers.has('Range')) return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin ||
        /[?&](?:api_key|token|access_token)=/i.test(url.search) ||
        /\/(?:Users|Items|Videos|Audio|Sessions|System)\//i.test(url.pathname)) return;

    if (request.mode === 'navigate') {


        if (!isAppShellNavigation(url)) return;
        event.respondWith((async () => {
            const cache = await openAppCache();
            try {
                return await fetchAndCache(request, cache);
            } catch (error) {
                const fallback = await readAppCache(cache, './index.html');
                if (fallback) return fallback;
                throw error;
            }
        })());
        return;
    }

    if (!isStaticAppAsset(url)) return;
    event.respondWith((async () => {
        const cache = await openAppCache();
        const cached = await readAppCache(cache, request);
        if (cached) {
            event.waitUntil(fetchAndCache(request, cache).catch(() => {}));
            return cached;
        }
        return fetchAndCache(request, cache);
    })());
});
