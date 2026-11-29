const CACHE_NAME = 'shoga-viewer-v14';
const SHELL_ASSETS = [
    './', './index.html', './manifest.json', './app.js?v=14', './hls.min.js',
    './src/bootstrap/runtime-bridge.legacy.js', './src/bootstrap/app-adapters.legacy.js',
    './src/bootstrap/app-runtime-tools.legacy.js', './src/bootstrap/app-context.legacy.js',
    './src/bootstrap/app-file-logic.legacy.js', './src/bootstrap/app-task-queue.legacy.js',
    './src/bootstrap/runtime-bridge.js', './src/bootstrap/enhancements.js',
    './src/bootstrap/runtime-surface.js', './src/core/media.js', './src/core/sort.js',
    './src/state/store.js', './src/telemetry/perf.js', './src/ui/announcer.js',
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(SHELL_ASSETS.map(url => new Request(new URL(url, self.registration.scope), { cache: 'reload' }))))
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
    if (!relativePath || relativePath.includes('..') ||
        (url.search && !(relativePath === 'app.js' && url.search === '?v=14'))) return false;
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

async function fetchAndCache(request, cache, revalidate = false) {
    const response = await fetch(request, revalidate ? { cache: 'no-cache' } : undefined);
    if (!cache) return response;
    const requestUrl = new URL(request.url);
    const responseUrl = response.url ? new URL(response.url) : requestUrl;
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (response.ok && response.type !== 'opaque' &&
        responseUrl.origin === requestUrl.origin &&
        responseUrl.pathname === requestUrl.pathname &&
        responseUrl.search === requestUrl.search &&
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
                const response = await fetchAndCache(request, cache, true);
                if (response.ok || response.status < 500) return response;
                return await readAppCache(cache, './index.html') || response;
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
        const root = new URL(self.registration.scope);
        const relativePath = url.pathname.slice(root.pathname.length);

        if (relativePath === 'app.js' && url.search === '?v=14') {
            const cached = await readAppCache(cache, request);
            if (cached) return cached;
            return fetchAndCache(request, cache, true);
        }
        const executableShell = relativePath === 'index.html' || relativePath === 'manifest.json' ||
            relativePath === 'app.js' || relativePath === 'hls.min.js' || relativePath.startsWith('src/');
        if (executableShell) {
            try {
                const response = await fetchAndCache(request, cache, true);
                if (response.ok || response.status < 500) return response;
                return await readAppCache(cache, request) || response;
            } catch (error) {
                const fallback = await readAppCache(cache, request);
                if (fallback) return fallback;
                throw error;
            }
        }
        const cached = await readAppCache(cache, request);
        if (cached) {
            event.waitUntil(fetchAndCache(request, cache).catch(() => {}));
            return cached;
        }
        return fetchAndCache(request, cache);
    })());
});
