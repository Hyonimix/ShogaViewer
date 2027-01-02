/*
 * Shoga Viewer
 * Copyright (c) 2026 D5 Kan
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

let MAX_GL_TEXTURE_SIZE = 4096;
let _sharedGlCanvas = document.createElement('canvas');
let _sharedGl = _sharedGlCanvas.getContext('webgl2', { antialias: false, depth: false, alpha: true, preserveDrawingBuffer: true }) || _sharedGlCanvas.getContext('webgl', { antialias: false, depth: false, alpha: true, preserveDrawingBuffer: true });
let _shaderCache = new Map();

function forceLoseContext(gl) {
    if (!gl) return;
    const ext = gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    _sharedGl = null;
    _shaderCache.clear();
}

function getGL() {
    if (!_sharedGl || _sharedGl.isContextLost()) {
        console.warn('WebGL Context is lost or null. Recreating...');
        _shaderCache.clear();
        _sharedGlCanvas = document.createElement('canvas');
        _sharedGl = _sharedGlCanvas.getContext('webgl2', { antialias: false, depth: false, alpha: true, preserveDrawingBuffer: true }) || _sharedGlCanvas.getContext('webgl', { antialias: false, depth: false, alpha: true, preserveDrawingBuffer: true });
        if (_sharedGl) {
            try { MAX_GL_TEXTURE_SIZE = _sharedGl.getParameter(_sharedGl.MAX_TEXTURE_SIZE); } catch (e) { console.error('Failed to get MAX_TEXTURE_SIZE', e); }
        } else {
            console.error('WebGL context creation completely failed.');
        }
    }
    return _sharedGl;
}

const escapeHtml = (str) => {
    if (!str) return '';
    return str.replace(/[&<>"']/g, (m) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[m]));
};

try {
    if (_sharedGl) MAX_GL_TEXTURE_SIZE = _sharedGl.getParameter(_sharedGl.MAX_TEXTURE_SIZE);
} catch (e) { }

function getDynamicMaxArea() {
    const mem = navigator.deviceMemory || 8;
    if (mem <= 4) return 4194304;
    if (mem <= 8) return 8388608;
    return 16777216;
}

const appContext = (typeof window !== 'undefined' && window.ShogaAppContext) ? window.ShogaAppContext : null;
const MEDIA_VIDEO_EXT_RE = appContext ? appContext.MEDIA_VIDEO_EXT_RE : /\.(mp4|webm|mkv|mov|m4v|avi)$/i;
const isSupportedMediaName = appContext ? appContext.isSupportedMediaName : (name) => /\.(mp4|webm|mkv|mov|m4v|avi|jpg|jpeg|png|gif|webp|avif|bmp|ico)$/i.test(name || '');
const isVideoFileLike = appContext ? appContext.isVideoFileLike : (file) => !!file && ((file.type || '').startsWith('video/') || MEDIA_VIDEO_EXT_RE.test(file.name || ''));
const isSupportedMediaFile = appContext
    ? appContext.isSupportedMediaFile
    : (file) => !!file && (((file.type || '').startsWith('image/')) || isVideoFileLike(file) || isSupportedMediaName(file.name || ''));
const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true });
const compareByNameAsc = appContext && appContext.compareByNameAsc ? appContext.compareByNameAsc : ((a, b) => NATURAL_COLLATOR.compare(a.name, b.name));
const compareByNameDesc = appContext && appContext.compareByNameDesc ? appContext.compareByNameDesc : ((a, b) => NATURAL_COLLATOR.compare(b.name, a.name));
const fileLogicFactory = (typeof window !== 'undefined' && window.ShogaFileLogicFactory) ? window.ShogaFileLogicFactory : null;
const fileLogic = fileLogicFactory && fileLogicFactory.createFileLogic
    ? fileLogicFactory.createFileLogic({ isVideoFileLike, compareByNameAsc, compareByNameDesc, compareMediaAware: appContext && appContext.compareMediaAware ? appContext.compareMediaAware : null })
    : null;

let files = [];
let currentFolders = [];
let dirStack = [];
let currentIndex = 0;
let imageLayoutMode = localStorage.getItem('shoga-image-layout') || 'SINGLE';
let videoLayoutMode = localStorage.getItem('shoga-video-layout') || 'SINGLE';

const isVideoFile = fileLogic && fileLogic.isVideoFile ? fileLogic.isVideoFile : ((file) => isVideoFileLike(file));

function getCurrentLayoutMode() {
    if (fileLogic && fileLogic.resolveLayoutMode) {
        return fileLogic.resolveLayoutMode(files, currentIndex, imageLayoutMode, videoLayoutMode);
    }
    if (files.length === 0 || currentIndex < 0 || currentIndex >= files.length) return imageLayoutMode;
    return isVideoFile(files[currentIndex]) ? videoLayoutMode : imageLayoutMode;
}

let readDir = localStorage.getItem('shoga-read-dir') || 'LTR';
let fitMode = localStorage.getItem('shoga-fit-mode') || 'AUTO';
let firstPageCover = localStorage.getItem('shoga-first-page-cover') === 'true';
let viewMode = 'IDLE';

let folderSortMode = 'name-asc';
let fileSortMode = 'name-asc';
const fileSortFn = fileLogic && fileLogic.buildFileSortFn
    ? fileLogic.buildFileSortFn(() => fileSortMode)
    : ((a, b) => {
        const aIsVideo = isVideoFile(a);
        const bIsVideo = isVideoFile(b);
        if (aIsVideo && !bIsVideo) return -1;
        if (!aIsVideo && bIsVideo) return 1;
        if (fileSortMode === 'name-asc') return compareByNameAsc(a, b);
        return compareByNameDesc(a, b);
    });

let folderFilterText = '';
let fileFilterText = '';
let bookmarkFilterText = '';

let currentTitle = 'Shoga Viewer';
let bookmarks = [];
let isGridRendered = false;
let recentsEnabled = localStorage.getItem('shoga-recents-enabled') !== 'false';

let upscaleMode = localStorage.getItem('shoga-upscale-mode');
if (!upscaleMode) upscaleMode = 'BILINEAR';

let is4xEnabled = localStorage.getItem('shoga-4x-enabled') !== 'false';

const upscaleCache = new Map();

let preloadQueueTimer = null;
let isPreloading = false;
let preloadGeneration = 0;
let activePreloadCacheWork = null;
function cancelUpscalePreloading() {
    ++preloadGeneration;
    if (activePreloadCacheWork) releaseUpscaleWork(activePreloadCacheWork);
    activePreloadCacheWork = null;
    clearTimeout(preloadQueueTimer);
    preloadQueueTimer = null;
    isPreloading = false;
}
let lightweightPreloadQueue = [];
let isLightweightPreloading = false;
let activeLightweightIndex = -1;
let lightweightPreloadGeneration = 0;
const PRELOAD_DELAY_SHORT = 50;
const PRELOAD_DELAY_DEFER = 200;
function resetLightweightPreloadState() {
    ++lightweightPreloadGeneration;
    lightweightPreloadQueue = [];
    activeLightweightIndex = -1;
    isLightweightPreloading = false;
}
function schedulePreloadNext(delayMs, expectedGeneration = preloadGeneration) {
    if (expectedGeneration !== preloadGeneration) return;
    clearTimeout(preloadQueueTimer);
    preloadQueueTimer = setTimeout(() => {
        preloadQueueTimer = null;
        if (expectedGeneration === preloadGeneration) processNextPreload();
    }, delayMs);
}
function shouldDeferPreloadWork() {
    if (runtimeTools && runtimeTools.shouldDeferPreload) {
        return runtimeTools.shouldDeferPreload(
            isPanning,
            isDragging,
            dom.body.classList.contains('animating'),
            upscaleTasks
        );
    }
    return isPanning || isDragging || dom.body.classList.contains('animating') || upscaleTasks > 0;
}

let isSingleFileMode = false;
let pendingBookmarkRestoreId = null;

let prevIndex = -1, nextIndex = -1;

const isHighMemMode = (navigator.deviceMemory || 8) >= 16;
const maxZoomLimit = 25;

let isLowEndHardware = (navigator.deviceMemory || 8) <= 4 ||
    (navigator.hardwareConcurrency || 4) <= 4 || !!navigator.connection?.saveData;
const shogaVerboseMediaLogs = localStorage.getItem('shoga-dev-hud') === 'true' ||
    new URLSearchParams(window.location.search).get('debug') === '1';
const runtimeTools = (typeof window !== 'undefined' && window.ShogaRuntimeTools) ? window.ShogaRuntimeTools : null;
const lowSpecRuntime = runtimeTools && runtimeTools.createLowSpecRuntimeState
    ? runtimeTools.createLowSpecRuntimeState()
    : { videoEl: null, imageEl: null, queuePumpScheduled: false, rafTaskQueued: false, reusableCanvases: [] };
const getCanvas2DContext = runtimeTools && runtimeTools.getCanvas2DContext
    ? runtimeTools.getCanvas2DContext
    : function getCanvas2DContextFallback(canvas) {
        if (!canvas) return null;
        if (!canvas._ctx2d) canvas._ctx2d = canvas.getContext('2d', { alpha: false });
        return canvas._ctx2d;
    };
const scheduleFrameTask = runtimeTools && runtimeTools.scheduleFrameTask
    ? (task) => runtimeTools.scheduleFrameTask(lowSpecRuntime, task)
    : function scheduleFrameTaskFallback(task) {
        if (lowSpecRuntime.rafTaskQueued) return;
        lowSpecRuntime.rafTaskQueued = true;
        requestAnimationFrame(() => {
            lowSpecRuntime.rafTaskQueued = false;
            task();
        });
    };
const getReusableCanvas = runtimeTools && runtimeTools.getReusableCanvas
    ? () => runtimeTools.getReusableCanvas(lowSpecRuntime)
    : function getReusableCanvasFallback() {
        return lowSpecRuntime.reusableCanvases.pop() || document.createElement('canvas');
    };
const releaseReusableCanvas = runtimeTools && runtimeTools.releaseReusableCanvas
    ? (canvas) => runtimeTools.releaseReusableCanvas(lowSpecRuntime, canvas, isLowEndHardware)
    : function releaseReusableCanvasFallback(canvas) {
        if (!canvas) return;
        canvas.width = 0;
        canvas.height = 0;
        if (lowSpecRuntime.reusableCanvases.length < (isLowEndHardware ? 8 : 16)) {
            lowSpecRuntime.reusableCanvases.push(canvas);
        }
    };

function scheduleLightweightQueuePump() {
    if (runtimeTools && runtimeTools.scheduleLightweightQueuePump) {
        runtimeTools.scheduleLightweightQueuePump(lowSpecRuntime, isLowEndHardware, scheduleFrameTask, processLightweightQueue);
        return;
    }
    if (lowSpecRuntime.queuePumpScheduled) return;
    lowSpecRuntime.queuePumpScheduled = true;
    if (isLowEndHardware) {
        requestAnimationFrame(() => {
            lowSpecRuntime.queuePumpScheduled = false;
            processLightweightQueue();
        });
    } else {
        scheduleFrameTask(() => {
            lowSpecRuntime.queuePumpScheduled = false;
            processLightweightQueue();
        });
    }
}

async function initializeHardwareDetection() {
    const mem = navigator.deviceMemory || 8;
    const cores = navigator.hardwareConcurrency || 4;
    const ua = navigator.userAgent.toLowerCase();

    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const isSaveData = connection ? connection.saveData : false;

    let isARM = false;
    let isX86 = false;
    let archName = 'Unknown';

    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        try {
            const hints = await navigator.userAgentData.getHighEntropyValues(['architecture']);
            archName = hints.architecture ? hints.architecture.toLowerCase() : 'unknown';
            isARM = archName.includes('arm');
            isX86 = archName.includes('x86');
        } catch (e) { }
    }

    if (archName === 'Unknown' || archName === 'unknown') {
        isARM = ua.includes('arm') || ua.includes('aarch64');
        isX86 = !isARM && (ua.includes('x86') || ua.includes('x64') || ua.includes('win64') || ua.includes('wow64') || ua.includes('amd64') || ua.includes('intel'));
        archName = isARM ? 'ARM (Fallback)' : (isX86 ? 'x86/x64 (Fallback)' : 'Unknown');
    }

    const isMobile = ua.includes('mobi') || ua.includes('android') || ua.includes('iphone') || ua.includes('ipad') || ua.includes('tablet');
    const isCrOS = ua.includes('cros');

    let gpu = 'unknown';
    try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        if (gl) {
            const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
            if (debugInfo) {
                gpu = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL).toLowerCase();
            }
        }
    } catch (e) { }

    const isSoftwareGPU = gpu.includes('swiftshader') || gpu.includes('llvmpipe') || gpu.includes('software');

    let isLowEnd = false;
    let reason = '';

    if (isSaveData) {
        isLowEnd = true;
        reason = 'Data Saver Enabled';
    } else if (isSoftwareGPU) {
        isLowEnd = true;
        reason = `Software Rendering (${gpu})`;
    } else if (mem <= 4) {
        isLowEnd = true;
        reason = `Low Memory (${mem}GB)`;
    } else if (cores <= 4) {
        isLowEnd = true;
        reason = `Low Cores (${cores} cores)`;
    } else if (isCrOS && isARM) {
        isLowEnd = true;
        reason = `ARM Chromebook (${cores} cores, ${mem}GB)`;
    }

    const deviceType = isCrOS ? 'Chromebook' : (isMobile ? 'Mobile/Tablet' : 'Desktop');

    if (shogaVerboseMediaLogs) {
        console.group('Hardware Detection');
        console.log(`Device Type: ${deviceType}`);
        console.log(`Architecture: ${archName}`);
        console.log(`Memory: ~${mem} GB`);
        console.log(`Logical Cores: ${cores}`);
        console.log(`GPU: ${gpu}`);
        console.log(`Data Saver: ${isSaveData ? 'On' : 'Off'}`);
        console.log(`Result: ${isLowEnd ? 'Low-End' : 'Good'} (${reason || 'Standard'})`);
        console.groupEnd();
    }

    isLowEndHardware = isLowEnd;
}
initializeHardwareDetection();

let currentZoom = 1;
let panX = 0, panY = 0;
let isPanning = false;
let isDragging = false;
let axisLocked = null;

let startX = 0, startY = 0;
let initialPanX = 0, initialPanY = 0;
let pointers = [];
let maxPointersDuringTap = 0;
let initialDistance = 0, initialZoom = 1;

let lastTap = 0;
let lastSingleTapTime = 0;
let singleTapTimeout = null;
let viewerTapGeneration = 0;

let navTimeout = null;
let pendingIndex = null;
let viewerNavigationFrame = null;
let viewerNavigationGeneration = 0;

let upscaleDebounceTimer = null;
let currentRenderToken = 0;
let currentAnimationId = null;
let bounceBackTimer = null;

const deferredBlobRevocations = new Set();
const upscaleWorkOwners = new Map();

function beginUpscaleWork(cacheKey, actualCacheKey) {
    const keys = [...new Set([cacheKey, actualCacheKey])];
    if (keys.some(key => upscaleCache.get(key) === 'processing')) return null;
    const work = { keys };
    const replaced = new Set();
    for (const key of keys) {
        const previous = upscaleCache.get(key);
        if (typeof previous === 'string' && previous.startsWith('blob:')) replaced.add(previous);
        upscaleWorkOwners.set(key, work);
        upscaleCache.set(key, 'processing');
    }
    revokeUnretainedCachedUrls(replaced);
    return work;
}

function ownsUpscaleWork(work) {
    return !!work && work.keys.every(key => upscaleWorkOwners.get(key) === work &&
        upscaleCache.get(key) === 'processing');
}

function releaseUpscaleWork(work) {
    if (!work) return;
    for (const key of work.keys) {
        if (upscaleWorkOwners.get(key) !== work) continue;
        upscaleWorkOwners.delete(key);
        if (upscaleCache.get(key) === 'processing') upscaleCache.delete(key);
    }
}

function finishUpscaleWork(work, value) {
    if (!ownsUpscaleWork(work)) {
        releaseUpscaleWork(work);
        return false;
    }
    for (const key of work.keys) {
        upscaleWorkOwners.delete(key);
        upscaleCache.set(key, value);
    }
    return true;
}

function collectLiveMediaBlobUrls() {
    const liveUrls = new Set();
    for (const media of document.querySelectorAll('img, video')) {
        for (const url of [media.src, media.currentSrc, media.dataset.originalUrl,
            media.dataset.pendingSwapUrl, media.dataset.jellyfinBlobUrl, media.dataset.adaptiveBlobUrl]) {
            if (typeof url === 'string' && url.startsWith('blob:')) liveUrls.add(url);
        }
    }
    return liveUrls;
}
function isMediaObjectUrlInUse(url, liveUrls = null) {
    if (typeof url !== 'string' || !url.startsWith('blob:')) return false;
    return (liveUrls || collectLiveMediaBlobUrls()).has(url);
}
function safeRevokeBlobUrl(url, liveUrls = null) {
    if (typeof url !== 'string' || !url.startsWith('blob:')) return false;
    if (isMediaObjectUrlInUse(url, liveUrls)) {
        deferredBlobRevocations.add(url);
        return false;
    }
    URL.revokeObjectURL(url);
    deferredBlobRevocations.delete(url);
    return true;
}
function collectCachedBlobUrls() {
    return new Set([...urlCache.values(), ...upscaleCache.values()]);
}
function revokeUnretainedCachedUrls(removedUrls, liveUrls = null) {
    if (!removedUrls.size) return 0;
    const retained = collectCachedBlobUrls();
    liveUrls = liveUrls || collectLiveMediaBlobUrls();
    let revoked = 0;
    for (const url of removedUrls) {
        if (!retained.has(url) && safeRevokeBlobUrl(url, liveUrls)) revoked++;
    }
    return revoked;
}
function releaseDeferredBlobUrls(liveUrls = null) {
    if (!deferredBlobRevocations.size) return 0;
    liveUrls = liveUrls || collectLiveMediaBlobUrls();
    const retained = collectCachedBlobUrls();
    let revoked = 0;
    for (const url of deferredBlobRevocations) {
        if (retained.has(url)) deferredBlobRevocations.delete(url);
        else if (safeRevokeBlobUrl(url, liveUrls)) revoked++;
    }
    return revoked;
}
function isUpscaleCacheKeyActive(key, activeUrls) {
    for (const originalUrl of activeUrls) {
        if (originalUrl && key.startsWith(originalUrl + '_')) return true;
    }
    return false;
}
function deleteUpscaleCacheForSource(originalUrl) {
    if (!originalUrl) return;
    const removedUrls = new Set();
    for (const [key, value] of upscaleCache.entries()) {
        if (!key.startsWith(originalUrl + '_')) continue;
        upscaleCache.delete(key);
        upscaleWorkOwners.delete(key);
        if (typeof value === 'string' && value.startsWith('blob:')) removedUrls.add(value);
    }
    revokeUnretainedCachedUrls(removedUrls);
}

function evictInactiveUpscaleCache(activeUrls, liveUrls = collectLiveMediaBlobUrls(), removedUrls = new Set()) {
    for (const [key, value] of upscaleCache.entries()) {
        if (value === 'processing' || isUpscaleCacheKeyActive(key, activeUrls) ||
            isMediaObjectUrlInUse(value, liveUrls)) continue;
        upscaleCache.delete(key);
        if (typeof value === 'string' && value.startsWith('blob:')) removedUrls.add(value);
    }
    return revokeUnretainedCachedUrls(removedUrls, liveUrls);
}

const urlCache = new Map();
function setCachedUrl(index, url) {
    const prev = urlCache.get(index);
    urlCache.set(index, url);
    if (prev && prev !== url) revokeUnretainedCachedUrls(new Set([prev]));
}
function deleteCachedUrl(index, liveUrls = null) {
    const prev = urlCache.get(index);
    urlCache.delete(index);
    if (prev) revokeUnretainedCachedUrls(new Set([prev]), liveUrls);
}
function clearMediaCaches() {
    const removedUrls = collectCachedBlobUrls();
    urlCache.clear();
    upscaleCache.clear();
    upscaleWorkOwners.clear();
    revokeUnretainedCachedUrls(removedUrls);
}

const DB_NAME = 'ShogaViewerDB';
const STORE_HANDLES = 'FileSystemHandles';
const STORE_BOOKMARKS = 'Bookmarks';

let upscaleTasks = 0;
const upscaleIndicatorController = runtimeTools && runtimeTools.createUpscaleIndicatorController
    ? runtimeTools.createUpscaleIndicatorController({
        indicatorEl: document.getElementById('upscale-indicator'),
        saveBtn: document.getElementById('btn-save'),
        onCountChange: (count) => { upscaleTasks = count; }
    })
    : null;
const taskQueueFactory = (typeof window !== 'undefined' && window.ShogaTaskQueueFactory) ? window.ShogaTaskQueueFactory : null;
const taskQueueAdapter = taskQueueFactory && taskQueueFactory.createAsyncTaskQueue
    ? taskQueueFactory.createAsyncTaskQueue({ onError: (e) => console.error('Task failed', e) })
    : null;

async function checkAnimated(file) {
    if (!file) return false;
    if (isVideoFile(file)) return true;
    if (file.isAnimated !== undefined) return file.isAnimated;
    const format = animationImageFormat(file);
    if (!format || (file.isJellyfin && format === 'avif')) return false;
    if (file.isJellyfin || format === 'apng') return true;
    try {
        const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
        file.isAnimated = animationHeaderState(bytes, format) !== false;
    } catch (_) {
        file.isAnimated = true;
    }
    return file.isAnimated;
}

function animationImageFormat(file) {
    const type = String(file?.type || '').toLowerCase();
    const match = /^image\/(gif|apng|webp|png|avif)$/.exec(type);
    if (match) return match[1];
    return /\.(gif|apng|webp|png|avif)$/i.exec(file?.name || '')?.[1].toLowerCase() || null;
}

// Some encoders leave disposal unspecified for independent transparent frames.
// Only edit a private buffer, and publish it only after validating the entire GIF.
async function viewerGifBlob(blob) {
    if (blob.size > (isLowEndHardware ? 8 : 32) * 1024 * 1024) return blob;
    try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (animationHeaderState(bytes, 'gif', true) === true) {
            return new Blob([bytes], { type: 'image/gif' });
        }
    } catch (_) { /* Keep native decoding available when the copy fails. */ }
    return blob;
}

function animationHeaderState(bytes, format, repairDisposal = false) {
    const ascii = (offset, value) => [...value].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (format === 'apng') return true;
    if (format === 'gif') {
        if (bytes.length < 13 || !(ascii(0, 'GIF87a') || ascii(0, 'GIF89a'))) return null;
        let p = 13 + ((bytes[10] & 128) ? 3 * (2 << (bytes[10] & 7)) : 0);
        let frames = 0;
        let control = -1;
        while (p < bytes.length) {
            const tag = bytes[p++];
            if (tag === 0x3b) {
                if (repairDisposal) return frames > 1 && control === -1 && p === bytes.length;
                return frames === 1 ? false : null;
            }
            if (tag === 0x2c) {
                if (++frames > 1 && !repairDisposal) return true;
                if (p + 9 > bytes.length) return null;
                if (repairDisposal) {
                    if (control < 0 || view.getUint32(p) !== 0 ||
                        view.getUint32(p + 4) !== view.getUint32(6)) return null;
                    bytes[control] |= 2 << 2; // Restore to background before the next frame.
                    control = -1;
                }
                const flags = bytes[p + 8];
                p += 9 + ((flags & 128) ? 3 * (2 << (flags & 7)) : 0) + 1;
            } else if (tag === 0x21) {
                const label = bytes[p++];
                if (repairDisposal && label === 0xf9) {
                    // Transparency enabled, no disposal or user input flags.
                    if (control !== -1 || bytes[p] !== 4 || bytes[p + 1] !== 1 || bytes[p + 5] !== 0) return null;
                    control = p + 1;
                } else if (repairDisposal && label !== 0xff && label !== 0xfe) return null;
            } else return null;
            let length;
            do {
                if (p >= bytes.length) return null;
                length = bytes[p++];
                p += length;
            } while (length);
        }
        return null;
    }
    if (format === 'webp') {
        if (bytes.length < 20 || !ascii(0, 'RIFF') || !ascii(8, 'WEBP')) return null;
        for (let offset = 12; offset + 8 <= bytes.length;) {
            const length = view.getUint32(offset + 4, true);
            if (ascii(offset, 'VP8X')) return length >= 10 && offset + 9 <= bytes.length ? !!(bytes[offset + 8] & 2) : null;
            if (ascii(offset, 'VP8 ') || ascii(offset, 'VP8L')) return false;
            const next = offset + 8 + length + (length & 1);
            if (next > bytes.length) return null;
            offset = next;
        }
        return null;
    }
    if (format === 'png') {
        if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return null;
        return adaptivePngMayAnimate(bytes);
    }
    if (format === 'avif') {
        if (bytes.length < 16 || !ascii(4, 'ftyp')) return null;
        const end = view.getUint32(0);
        if (end < 16 || end > bytes.length) return null;
        let still = ascii(8, 'avif');
        if (ascii(8, 'avis')) return true;
        for (let offset = 16; offset + 4 <= end; offset += 4) {
            if (ascii(offset, 'avis')) return true;
            still ||= ascii(offset, 'avif');
        }
        return still ? false : null;
    }
    return null;
}

function jellyfinPhotoMime(item) {
    for (const name of [item.Path, item.MediaSources?.[0]?.Path, item.Name]) {
        const ext = /\.([a-z0-9]+)$/i.exec(name || '')?.[1].toLowerCase();
        if (['gif', 'apng', 'webp', 'png'].includes(ext)) return 'image/' + ext;
        if (['jpg', 'jpeg'].includes(ext)) return 'image/jpeg';
    }
    const container = String(item.MediaSources?.[0]?.Container || item.Container || '').toLowerCase();
    return ['gif', 'apng', 'webp', 'png'].includes(container) ? 'image/' + container : 'image/jpeg';
}

function enqueueTask(isValid, run, onCancel) {
    if (taskQueueAdapter) {
        taskQueueAdapter.enqueue(isValid, run, onCancel);
        return;
    }
    Promise.resolve().then(async () => {
        try {
            if (!isValid()) {
                if (onCancel) await onCancel();
                return;
            }
            await run();
        } catch (error) {
            console.error('Task failed', error);
        }
    });
}

let ffmpegInstance = null;
let ffmpegLoadPromise = null;
let isTranscoding = false;
let transcodeAbortController = null;
const scriptLoader = runtimeTools && runtimeTools.createScriptLoader ? runtimeTools.createScriptLoader() : null;

async function loadFFmpeg() {
    if (ffmpegLoadPromise) return ffmpegLoadPromise;
    if (ffmpegInstance) return ffmpegInstance;

    const loading = (async () => {
        const importScript = async (src) => {
            if (scriptLoader) return scriptLoader.loadScript(src);
            return new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = src;
                script.onload = () => {
                    script.onload = null;
                    script.onerror = null;
                    resolve();
                };
                script.onerror = () => {
                    script.onload = null;
                    script.onerror = null;
                    if (script.parentNode) script.parentNode.removeChild(script);
                    reject(new Error('Failed to load script: ' + src));
                };
                document.head.appendChild(script);
            });
        };
        const getFFmpegNamespace = () => window.FFmpegWASM || window.FFmpeg;
        if (!getFFmpegNamespace()) await importScript('./unpkg/ffmpeg.js');
        if (!window.FFmpegUtil) await importScript('./unpkg/index.js');
        const ffmpegNamespace = getFFmpegNamespace();
        if (!ffmpegNamespace || !ffmpegNamespace.FFmpeg) throw new Error('FFmpeg library failed to initialize.');
        const { FFmpeg } = ffmpegNamespace;
        const instance = new FFmpeg();
        ffmpegInstance = instance;
        try {
            const resolveAssetUrl = (rel) => {
                try { return window.location && window.location.href ? new URL(rel, window.location.href).href : rel; }
                catch (_) { return rel; }
            };
            await instance.load({
                coreURL: resolveAssetUrl('./unpkg/ffmpeg-core.js'),
                wasmURL: resolveAssetUrl('./unpkg/ffmpeg-core.wasm'),
            });
            if (ffmpegInstance !== instance) throw new Error('FFmpeg initialization was cancelled.');
            return instance;
        } catch (error) {
            if (ffmpegInstance === instance) {
                ffmpegInstance = null;
                try { instance.terminate(); } catch (_) { }
            }
            throw error;
        }
    })();

    ffmpegLoadPromise = loading;
    try {
        return await loading;
    } finally {
        if (ffmpegLoadPromise === loading) ffmpegLoadPromise = null;
    }
}

async function handleVideoTranscode(file, idx, videoEl) {
    if (file.isJellyfin) {
        showImageRetryButton(videoEl, idx, 'SERVER STREAM FAILED — TAP TO RETRY');
        return;
    }
    if (isTranscoding) return;

    if (isLowEndHardware && localStorage.getItem('shoga-hide-transcode-warning') !== 'true') {
        const proceed = await new Promise((resolve) => {
            const modal = document.getElementById('transcode-warning-modal');
            const btnCancel = document.getElementById('btn-tw-cancel');
            const btnProceed = document.getElementById('btn-tw-proceed');
            const cbSkip = document.getElementById('transcode-warning-skip');

            modal.classList.add('active');

            const cleanup = (result) => {
                modal.classList.remove('active');
                btnCancel.onclick = null;
                btnProceed.onclick = null;
                if (result && cbSkip.checked) {
                    localStorage.setItem('shoga-hide-transcode-warning', 'true');
                }
                resolve(result);
            };

            btnCancel.onclick = () => cleanup(false);
            btnProceed.onclick = () => cleanup(true);
        });

        if (!proceed) {
            showImageRetryButton(videoEl, idx, 'TRANSCODE CANCELLED — TAP TO RETRY');
            return;
        }
    }

    if (files[idx] !== file || !videoEl.isConnected || viewMode !== 'VIEWER') return;

    isTranscoding = true;

    const modal = document.getElementById('transcode-modal');
    const progressBar = document.getElementById('transcode-progress-bar');
    const progressText = document.getElementById('transcode-progress-text');
    const btnCancel = document.getElementById('btn-transcode-cancel');

    modal.classList.add('active');
    progressBar.style.width = '0%';
    progressText.textContent = '0%';

    transcodeAbortController = new AbortController();
    const jobController = transcodeAbortController;
    const sourceList = files;
    const sourceFile = file;
    const isCurrentTranscode = () => transcodeAbortController === jobController &&
        !jobController.signal.aborted && files === sourceList && files[idx] === sourceFile &&
        viewMode === 'VIEWER' && videoEl.isConnected;
    let progressEmitter = null;
    let progressListener = null;

    const cleanup = () => {
        if (transcodeAbortController !== jobController) return;
        if (progressEmitter && progressListener && typeof progressEmitter.off === 'function') {
            try { progressEmitter.off('progress', progressListener); } catch (_) { }
        }
        progressEmitter = null;
        progressListener = null;
        isTranscoding = false;
        modal.classList.remove('active');
        btnCancel.onclick = null;
        transcodeAbortController = null;
    };

    btnCancel.onclick = () => {
        if (transcodeAbortController !== jobController) return;
        if (ffmpegInstance) {
            try { ffmpegInstance.terminate(); } catch (_) { }
            ffmpegInstance = null;
        }
        jobController.abort();
        cleanup();
        if (viewMode === 'VIEWER' && videoEl.isConnected && files[idx] === sourceFile) {
            showImageRetryButton(videoEl, idx, 'TRANSCODE CANCELLED — TAP TO RETRY');
        }
    };

    try {
        const ffmpeg = await loadFFmpeg();
        if (!isCurrentTranscode()) throw new Error('Aborted or stale transcode');
        const { fetchFile } = window.FFmpegUtil;

        progressListener = ({ progress }) => {
            if (!isCurrentTranscode()) return;
            const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
            progressBar.style.width = `${percent}%`;
            progressText.textContent = `${percent}%`;
        };
        progressEmitter = ffmpeg;
        ffmpeg.on('progress', progressListener);

        const inputName = 'input' + file.name.substring(file.name.lastIndexOf('.'));
        const outputName = 'output.mp4';

        const inputBytes = await fetchFile(file);
        if (!isCurrentTranscode()) throw new Error('Aborted or stale transcode');
        await ffmpeg.writeFile(inputName, inputBytes);

        await ffmpeg.exec(['-i', inputName, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', outputName]);

        if (!isCurrentTranscode()) throw new Error('Aborted or stale transcode');

        const data = await ffmpeg.readFile(outputName);
        if (!isCurrentTranscode()) throw new Error('Aborted or stale transcode');
        const blob = new Blob([data], { type: 'video/mp4' });
        const newUrl = URL.createObjectURL(blob);

        setCachedUrl(idx, newUrl);

        files[idx] = new File([blob], file.name + '.mp4', { type: 'video/mp4' });

        videoEl.src = newUrl;
        videoEl.play().catch(e => { });

        let cleanupFailed = false;
        for (const tempName of [inputName, outputName]) {
            try { await ffmpeg.deleteFile(tempName); }
            catch (error) {
                cleanupFailed = true;
                console.warn('[Transcode] temporary-file cleanup failed:', error);
            }
        }
        if (cleanupFailed && ffmpegInstance === ffmpeg) {
            try { ffmpeg.terminate(); } catch (_) { }
            ffmpegInstance = null;
        }
        cleanup();
    } catch (e) {
        console.error('Transcoding failed:', e);
        if (isTranscoding && transcodeAbortController === jobController) btnCancel.click();
    }
}

function showUpscaleIndicator() {
    if (upscaleIndicatorController) {
        upscaleIndicatorController.show();
        return;
    }
    upscaleTasks++;
    document.getElementById('upscale-indicator').style.display = 'flex';
    document.getElementById('btn-save').disabled = true;
}
function hideUpscaleIndicator() {
    if (upscaleIndicatorController) {
        upscaleIndicatorController.hide();
        return;
    }
    upscaleTasks = Math.max(0, upscaleTasks - 1);
    if (upscaleTasks === 0) {
        document.getElementById('upscale-indicator').style.display = 'none';
        document.getElementById('btn-save').disabled = false;
    }
}

function setLoadingCancel(action = null) {
    const button = document.getElementById('loading-cancel');
    if (button) {
        button.hidden = typeof action !== 'function';
        button.onclick = typeof action === 'function' ? action : null;
    }
}

function showLoading(title = 'PROCESSING', text = '', onCancel = null) {
    setLoadingCancel(onCancel);
    if (!showLoading._controller && runtimeTools && runtimeTools.createLoadingController) {
        showLoading._controller = runtimeTools.createLoadingController({
            overlay: document.getElementById('loading-overlay'),
            progressElement: dom.loadingProgress,
        });
    }
    if (showLoading._controller) {
        showLoading._controller.show(title, text);
        return;
    }
    const overlay = document.getElementById('loading-overlay');
    const titleEl = overlay.querySelector('div:nth-child(2)');
    if (titleEl) titleEl.textContent = title;
    if (dom.loadingProgress) dom.loadingProgress.textContent = text;
    overlay.style.display = 'flex';
}
function updateLoading(text) {
    if (showLoading._controller) {
        showLoading._controller.update(text);
        return;
    }
    if (dom.loadingProgress) dom.loadingProgress.textContent = text;
}
function hideLoading() {
    setLoadingCancel();
    if (showLoading._controller) {
        showLoading._controller.hide();
        return;
    }
    if (dom.loadingProgress) dom.loadingProgress.textContent = '';
    document.getElementById('loading-overlay').style.display = 'none';
}

let _dbInstance = null;
function initDB() {
    if (_dbInstance) return Promise.resolve(_dbInstance);
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 3);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_HANDLES)) {
                db.createObjectStore(STORE_HANDLES);
            }
            if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
                db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' });
            }
        };
        req.onsuccess = (e) => {
            _dbInstance = e.target.result;
            _dbInstance.onclose = () => { _dbInstance = null; };
            _dbInstance.onversionchange = () => { _dbInstance.close(); _dbInstance = null; };
            resolve(_dbInstance);
        };
        req.onerror = (e) => reject(e.target.error);
    });
}

async function saveBookmarkToDB(bookmark) {
    try {
        const db = await initDB();
        return new Promise((resolve, reject) => {
            try {
                const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
                tx.objectStore(STORE_BOOKMARKS).put(bookmark);
                tx.oncomplete = () => { resolve(); };
                tx.onerror = (e) => { reject(e.target.error); };
            } catch (err) {
                reject(err);
            }
        });
    } catch (e) { throw e; }
}

async function updateStoredBookmark(id, changes) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
        const store = tx.objectStore(STORE_BOOKMARKS);
        const request = store.get(id);
        let updated = false;
        request.onsuccess = () => {
            if (!request.result) return;
            store.put({ ...request.result, ...changes });
            updated = true;
        };
        tx.oncomplete = () => resolve(updated);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
    });
}

async function loadBookmarksFromDB() {
    try {
        const db = await initDB();
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
                const req = tx.objectStore(STORE_BOOKMARKS).getAll();
                req.onsuccess = () => { resolve(req.result || []); };
                req.onerror = () => { resolve([]); };
            } catch (err) {
                resolve([]);
            }
        });
    } catch (e) {
        return [];
    }
}

async function deleteBookmarkFromDB(id) {
    try {
        const db = await initDB();
        return new Promise((resolve, reject) => {
            try {
                const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
                tx.objectStore(STORE_BOOKMARKS).delete(id);
                tx.oncomplete = () => { resolve(); };
                tx.onerror = (e) => { reject(e.target.error); };
            } catch (err) {
                reject(err);
            }
        });
    } catch (e) { throw e; }
}

async function saveDirHandle(handle) {
    if (!recentsEnabled) return;
    try {
        const db = await initDB();
        return new Promise((resolve, reject) => {
            try {
                const tx = db.transaction(STORE_HANDLES, 'readwrite');
                const store = tx.objectStore(STORE_HANDLES);
                const req = store.get('recent-handles');
                req.onsuccess = () => {
                    try {
                        let handles = req.result || [];
                        handles = handles.filter(h => h.name !== handle.name);
                        handles.unshift({ name: handle.name, handle: handle, ts: Date.now() });
                        handles = handles.slice(0, 5);
                        store.put(handles, 'recent-handles');
                    } catch (e) {
                        try { tx.abort(); } catch (e2) { }
                        reject(e);
                    }
                };
                tx.oncomplete = () => { resolve(); };
                tx.onerror = (e) => { reject(e.target.error); };
            } catch (err) {
                reject(err);
            }
        });
    } catch (err) { }
}

async function loadDirHandles() {
    try {
        const db = await initDB();
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_HANDLES, 'readonly');
                const req = tx.objectStore(STORE_HANDLES).get('recent-handles');
                req.onsuccess = () => { resolve(req.result || []); };
                req.onerror = () => { resolve([]); };
            } catch (err) {
                resolve([]);
            }
        });
    } catch (err) { return []; }
}

async function clearDirHandles() {
    try {
        const db = await initDB();
        return new Promise((resolve, reject) => {
            try {
                const tx = db.transaction(STORE_HANDLES, 'readwrite');
                tx.objectStore(STORE_HANDLES).delete('recent-handles');
                tx.oncomplete = () => { resolve(); };
                tx.onerror = (e) => { reject(e.target.error); };
            } catch (err) {
                reject(err);
            }
        });
    } catch (e) { }
}

async function verifyPermission(fileHandle) {
    try {
        const options = { mode: 'read' };
        if ((await fileHandle.queryPermission(options)) === 'granted') return true;
        if ((await fileHandle.requestPermission(options)) === 'granted') return true;
        return false;
    } catch (e) {
        return false;
    }
}

const dom = {
    body: document.body,
    btnMobileBack: document.getElementById('btn-mobile-back'),
    btnScrollTop: document.getElementById('btn-scroll-top'),
    topBar: document.getElementById('top-bar'),
    btnOpenMain: document.getElementById('btn-open-main'),
    openDropdown: document.getElementById('open-dropdown'),
    btnSave: document.getElementById('btn-save'),
    btnHome: document.getElementById('btn-home'),
    btnOpenFiles: document.getElementById('btn-open-files'),
    btnOpenDir: document.getElementById('btn-open-dir'),
    btnOpenJellyfin: document.getElementById('btn-open-jellyfin'),
    jellyfinModal: document.getElementById('jellyfin-modal'),
    jfUrl: document.getElementById('jf-url'),
    jfUser: document.getElementById('jf-user'),
    jfPass: document.getElementById('jf-pass'),
    jfAutoLogin: document.getElementById('jf-auto-login'),
    jfError: document.getElementById('jf-error'),
    btnJfCancel: document.getElementById('btn-jf-cancel'),
    btnJfConnect: document.getElementById('btn-jf-connect'),
    fallbackInputFiles: document.getElementById('fallback-input-files'),
    fallbackInputDir: document.getElementById('fallback-input-dir'),
    recentsSection: document.getElementById('recents-section'),
    btnToggleRecents: document.getElementById('btn-toggle-recents'),
    btnClearRecents: document.getElementById('btn-clear-recents'),
    recentsList: document.getElementById('recents-list'),
    btnGrid: document.getElementById('btn-grid'),
    btnInfo: document.getElementById('btn-info'),
    btnBookmarks: document.getElementById('btn-bookmarks'),
    btnSettings: document.getElementById('btn-settings'),
    settingsPanel: document.getElementById('settings-panel'),
    coverSettingGroup: document.getElementById('cover-setting-group'),
    infoPanel: document.getElementById('info-panel'),
    infoContent: document.getElementById('info-content'),
    licensePanel: document.getElementById('license-panel'),
    attributionLink: document.querySelector('.attribution-link'),
    bookmarksPanel: document.getElementById('bookmarks-panel'),
    btnAddBookmark: document.getElementById('btn-add-bookmark'),
    btnClearBookmarks: document.getElementById('btn-clear-bookmarks'),
    btnSearchBookmarks: document.getElementById('btn-search-bookmarks'),
    bookmarkSearchWrapper: document.getElementById('bookmark-search-wrapper'),
    bookmarkFilterInput: document.getElementById('bookmark-filter-input'),
    bookmarkClearBtn: document.getElementById('bookmark-clear-btn'),
    bookmarksList: document.getElementById('bookmarks-list'),
    loadingProgress: document.getElementById('loading-progress'),
    idleScreen: document.getElementById('idle-screen'),
    ptrIndicator: document.getElementById('ptr-indicator'),
    gridArea: document.getElementById('grid-area'),
    viewerArea: document.getElementById('viewer-area'),
    viewerSlider: document.getElementById('viewer-slider'),
    viewerContent: document.getElementById('viewer-content'),
    slots: {
        prev: document.getElementById('slot-prev'),
        curr: document.getElementById('slot-curr'),
        next: document.getElementById('slot-next')
    }
};

dom.btnSave.style.display = 'none';

const __swipeStyle = document.createElement('style');
__swipeStyle.textContent = `
    html, body { overscroll-behavior-x: none !important; }
    #grid-area, #bookmarks-panel { touch-action: pan-y !important; }
`;
document.head.appendChild(__swipeStyle);


function shouldShowScrollTop(scrollTop, viewportHeight, wasVisible) {
    const threshold = Math.max(320, viewportHeight * 0.8);
    return scrollTop >= threshold - (wasVisible ? 64 : 0);
}

function backArrowContrast(rgb) {
    const luminance = values => values.map(value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const arrow = rgb.map(value => 153 + value * 0.4);
    return (luminance(arrow) + 0.05) / (luminance(rgb) + 0.05);
}

function needsBackContrast(ratios, wasEnhanced) {
    return ratios.some(ratio => ratio === null || ratio < (wasEnhanced ? 3.5 : 3.2));
}

function mediaSourcePoint(rect, width, height, fit, position, x, y) {
    if (!width || !height || !rect.width || !rect.height) return null;
    let drawnWidth = rect.width;
    let drawnHeight = rect.height;
    if (fit === 'contain' || fit === 'cover') {
        const scale = Math[fit === 'cover' ? 'max' : 'min'](rect.width / width, rect.height / height);
        drawnWidth = width * scale;
        drawnHeight = height * scale;
    }
    const [horizontal, vertical] = position.split(/\s+/);
    const fraction = value => value === 'left' || value === 'top' ? 0 :
        value === 'right' || value === 'bottom' ? 1 :
        value?.endsWith('%') ? parseFloat(value) / 100 : 0.5;
    const localX = x - rect.left - (rect.width - drawnWidth) * fraction(horizontal);
    const localY = y - rect.top - (rect.height - drawnHeight) * fraction(vertical);
    if (localX < 0 || localY < 0 || localX >= drawnWidth || localY >= drawnHeight) return null;
    return [Math.min(width - 1, Math.floor(localX * width / drawnWidth)),
        Math.min(height - 1, Math.floor(localY * height / drawnHeight))];
}

let backContrastContext = null;
const unreadableBackMedia = new WeakMap();
function sampleNavigationArrow(button, x, y) {
    const hit = document.elementsFromPoint(x, y).find(node => !button.contains(node));
    const tile = viewMode === 'GRID' ? hit?.closest('.grid-item') : null;
    const media = tile ? tile.querySelector('canvas.loaded') :
        viewMode === 'VIEWER' && hit?.matches('img, video') && dom.viewerArea.contains(hit) ? hit : null;
    const background = tile ? 30 : 18;
    if (!media) {
        if (viewMode === 'GRID' && hit && dom.gridArea.contains(hit) &&
            hit.matches('span, input, button, svg, svg *')) return null;
        return backArrowContrast([background, background, background]);
    }
    const width = media.naturalWidth ?? media.videoWidth ?? media.width;
    const height = media.naturalHeight ?? media.videoHeight ?? media.height;
    const style = getComputedStyle(media);
    const point = mediaSourcePoint(media.getBoundingClientRect(), width, height,
        style.objectFit, style.objectPosition, x, y);
    if (!point) return backArrowContrast([background, background, background]);
    const source = media.currentSrc || media.src || '';
    if (unreadableBackMedia.has(media) && unreadableBackMedia.get(media) === source) return null;
    try {
        if (!backContrastContext) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            backContrastContext = canvas.getContext('2d', { willReadFrequently: true });
        }
        if (!backContrastContext) return null;
        backContrastContext.clearRect(0, 0, 1, 1);
        backContrastContext.drawImage(media, point[0], point[1], 1, 1, 0, 0, 1, 1);
        const pixel = backContrastContext.getImageData(0, 0, 1, 1).data;
        const alpha = pixel[3] / 255 * Number(style.opacity);
        return backArrowContrast([0, 1, 2].map(i => pixel[i] * alpha + background * (1 - alpha)));
    } catch (error) {
        if (error?.name === 'SecurityError') unreadableBackMedia.set(media, source);
        if (backContrastContext) backContrastContext.canvas.width = 1;
        return null;
    }
}

function backButtonIsVisible() {
    return dom.btnMobileBack && !document.hidden && viewMode !== 'IDLE' &&
        !(viewMode === 'VIEWER' && dom.body.classList.contains('ui-hidden'));
}

function scrollTopButtonIsVisible() {
    return dom.btnScrollTop && !document.hidden && viewMode === 'GRID' &&
        dom.btnScrollTop.classList.contains('is-visible');
}

const backArrowPoints = [[0.25, 0.5], [0.5, 0.5], [0.75, 0.5], [0.45, 0.28], [0.45, 0.72]];
const scrollTopArrowPoints = [[0.5, 0.25], [0.5, 0.5], [0.5, 0.75], [0.28, 0.45], [0.72, 0.45]];

function updateNavigationContrast(button, points) {
    const rect = button.querySelector('svg')?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    const ratios = points.map(([x, y]) =>
        sampleNavigationArrow(button, rect.left + rect.width * x, rect.top + rect.height * y));
    const enhanced = button.classList.contains('needs-contrast');
    button.classList.toggle('needs-contrast', needsBackContrast(ratios, enhanced));
}

let navigationContrastTimer = null;
function scheduleNavigationContrastUpdate() {
    const backVisible = backButtonIsVisible();
    const topVisible = scrollTopButtonIsVisible();
    if (!backVisible) dom.btnMobileBack?.classList.remove('needs-contrast');
    if (!topVisible) dom.btnScrollTop?.classList.remove('needs-contrast');
    if (!backVisible && !topVisible) {
        if (navigationContrastTimer !== null) clearTimeout(navigationContrastTimer);
        navigationContrastTimer = null;
        return;
    }
    if (navigationContrastTimer !== null) return;
    navigationContrastTimer = setTimeout(() => {
        navigationContrastTimer = null;
        if (backButtonIsVisible()) updateNavigationContrast(dom.btnMobileBack, backArrowPoints);
        if (scrollTopButtonIsVisible()) updateNavigationContrast(dom.btnScrollTop, scrollTopArrowPoints);
        if (viewMode === 'VIEWER' && backButtonIsVisible()) scheduleNavigationContrastUpdate();
    }, 160);
}

function updateGridNavigation() {
    const button = dom.btnScrollTop;
    if (button) {
        const visible = viewMode === 'GRID' && shouldShowScrollTop(dom.gridArea.scrollTop,
            dom.gridArea.clientHeight, button.classList.contains('is-visible'));
        if (button.classList.contains('is-visible') !== visible) {
            button.classList.toggle('is-visible', visible);
            button.tabIndex = visible ? 0 : -1;
            button.setAttribute('aria-hidden', String(!visible));
        }
    }
    scheduleNavigationContrastUpdate();
}

function markGridThumbnailLoaded(canvas, success = true) {
    canvas._thumbnailReady = success;
    if (success) {
        canvas._shogaPixelRevision = {};
        setGridThumbnailGeometry(canvas, canvas.width / canvas.height);
        rememberGridPreview(canvas);
    }
    canvas.classList.toggle('thumbnail-failed', !success);
    canvas.classList.add('loaded');
    if (viewMode === 'GRID') scheduleNavigationContrastUpdate();
    else if (success && viewMode === 'VIEWER') refreshViewerGridPlaceholder(canvas);
}

dom.gridArea.addEventListener('scroll', updateGridNavigation, { passive: true });
window.addEventListener('resize', updateGridNavigation, { passive: true });
document.addEventListener('visibilitychange', scheduleNavigationContrastUpdate);
dom.gridArea.addEventListener('transitionend', event => {
    if (event.target.matches('canvas.loaded, .grid-search-input-wrapper')) updateGridNavigation();
});
dom.btnScrollTop?.addEventListener('transitionend', event => {
    if (event.target === dom.btnScrollTop && event.propertyName === 'transform' && scrollTopButtonIsVisible()) {
        scheduleNavigationContrastUpdate();
    }
});
dom.btnScrollTop?.addEventListener('click', event => {
    event.stopPropagation();
    if (viewMode !== 'GRID') return;
    dom.gridArea.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
});

function switchToIdle() {
    cancelGridGesture();
    cancelViewerInteraction();
    cancelUpscalePreloading();
    pointers = []; isPanning = false; isDragging = false; initialDistance = 0;
    viewMode = 'IDLE';
    if (isTranscoding) document.getElementById('btn-transcode-cancel')?.click();
    dom.body.dataset.viewMode = 'IDLE';
    dom.gridArea.style.display = 'none';
    dom.viewerArea.style.display = 'none';
    dom.btnGrid.style.display = 'none';
    dom.btnInfo.style.display = 'none';
    dom.btnSave.style.display = 'none';
    if (dom.btnMobileBack) dom.btnMobileBack.style.display = 'none';
    dom.idleScreen.style.display = 'flex';
    dom.body.classList.remove('ui-hidden');
    updateGridNavigation();
}

(async () => {
    bookmarks = await loadBookmarksFromDB();
    renderBookmarks();
    if (window.showDirectoryPicker) {
        dom.recentsSection.style.display = 'block';
        dom.btnToggleRecents.textContent = recentsEnabled ? 'ON' : 'OFF';
        dom.btnToggleRecents.classList.toggle('off', !recentsEnabled);
        renderRecents();
    }

    document.getElementById('upscale-off').classList.remove('active');
    if (upscaleMode === 'BILINEAR') {
        document.getElementById('upscale-bilinear').classList.add('active');
    } else if (upscaleMode === 'ADPTV_SHOGA') {
        document.getElementById('upscale-adptv').classList.add('active');
    } else if (upscaleMode === 'FSR') {
        document.getElementById('upscale-fsr').classList.add('active');
    } else if (upscaleMode === 'XBRZ') {
        document.getElementById('upscale-xbrz').classList.add('active');
    } else if (upscaleMode === 'ANIME4K') {
        document.getElementById('upscale-anime4k').classList.add('active');
    } else {
        document.getElementById('upscale-off').classList.add('active');
    }

    document.querySelectorAll('#mode-single, #mode-spread').forEach(b => b.classList.remove('active'));
    document.getElementById(imageLayoutMode === 'SINGLE' ? 'mode-single' : 'mode-spread').classList.add('active');
    if (imageLayoutMode === 'SPREAD') dom.coverSettingGroup.classList.add('visible');
    else dom.coverSettingGroup.classList.remove('visible');

    document.querySelectorAll('#cover-inline, #cover-isolated').forEach(b => b.classList.remove('active'));
    document.getElementById(firstPageCover ? 'cover-isolated' : 'cover-inline').classList.add('active');

    document.querySelectorAll('#dir-ltr, #dir-rtl').forEach(b => b.classList.remove('active'));
    document.getElementById(readDir === 'LTR' ? 'dir-ltr' : 'dir-rtl').classList.add('active');

    document.querySelectorAll('#fit-auto, #fit-contain, #fit-width, #fit-height, #fit-original').forEach(b => b.classList.remove('active'));
    document.getElementById('fit-' + fitMode.toLowerCase()).classList.add('active');

    const x4Tag = document.getElementById('upscale-x4-tag');

    if (isHighMemMode) {
        x4Tag.style.display = 'inline';
        x4Tag.style.color = is4xEnabled ? '#3a82f6' : '#666666';

        x4Tag.addEventListener('click', () => {
            is4xEnabled = !is4xEnabled;
            localStorage.setItem('shoga-4x-enabled', is4xEnabled);
            x4Tag.style.color = is4xEnabled ? '#3a82f6' : '#666666';

            if (upscaleMode !== 'OFF') {
                for (let [k, v] of upscaleCache.entries()) {
                    if (v === 'error') upscaleCache.delete(k);
                }
                clearTimeout(upscaleDebounceTimer);
                upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
                startPreloadQueue();
            }
        });
    }

    const urlParams = new URLSearchParams(window.location.search);
    const imgUrl = urlParams.get('imgUrl');
    if (imgUrl) {
        showLoading('DOWNLOADING', 'Fetching remote image...');
        try {
            const resp = await fetch(imgUrl);
            const blob = await resp.blob();
            const fileName = imgUrl.split('/').pop().split('?')[0] || 'remote-image';
            const file = new File([blob], fileName, { type: blob.type });
            processFileList([file], 'REMOTE IMAGE');
        } catch (e) { }
        finally { hideLoading(); }
    }
})();

function closeAllPanels() {
    dom.settingsPanel.classList.add('hidden');
    dom.btnSettings.setAttribute('aria-expanded', 'false');
    dom.infoPanel.classList.add('hidden');
    dom.licensePanel.classList.add('hidden');
    dom.openDropdown.classList.remove('active');
    dom.btnOpenMain.setAttribute('aria-expanded', 'false');
    dom.bookmarksPanel.classList.remove('active');
    dom.btnBookmarks.setAttribute('aria-expanded', 'false');
}

function showSearchChoiceModal() {
    return new Promise((resolve) => {
        let modal = document.getElementById('search-choice-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'search-choice-modal';
            modal.className = 'modal-overlay';
            modal.innerHTML = `
                <div class="modal-content">
                    <div class="panel-title" style="font-size: 0.9rem; color: var(--text-primary); border: none;">SEARCH NAVIGATION</div>
                    <div style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.5; margin: 5px 0 10px 0;">Select the target for your search:</div>
                    <div class="button-group">
                        <button id="modal-search-file">FILE</button>
                        <button id="modal-search-folder">FOLDER</button>
                    </div>
                    <button id="modal-search-cancel" style="background: transparent; border: 1px solid rgba(255,255,255,0.1); margin-top: 5px;">CANCEL</button>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const btnFile = document.getElementById('modal-search-file');
        const btnFolder = document.getElementById('modal-search-folder');
        const btnCancel = document.getElementById('modal-search-cancel');

        modal.classList.add('active');

        const cleanup = (result) => {
            modal.classList.remove('active');
            btnFile.onclick = null;
            btnFolder.onclick = null;
            if (btnCancel) btnCancel.onclick = null;
            resolve(result);
        };

        btnFile.onclick = () => cleanup('file');
        btnFolder.onclick = () => cleanup('folder');
        if (btnCancel) btnCancel.onclick = () => cleanup(null);
        modal.onclick = (e) => { if (e.target === modal) cleanup(null); };
    });
}

function isCurrentGridThumbnail(canvas, file) {
    if (!canvas?.isConnected || !file || canvas.fileData !== file || !dom.gridArea.contains(canvas)) return false;
    const index = Number(canvas.parentElement?.dataset.index);
    return Number.isInteger(index) && files[index] === file;
}

const lazyThumbnailObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
        const canvas = entry.target;
        const file = canvas.fileData;
        if (entry.isIntersecting && isCurrentGridThumbnail(canvas, file)) {
            if (canvas._thumbnailReady) {
                nearbyMediumThumbnails.set(canvas, file);
            } else if (!canvas.classList.contains('loaded')) {
                cancelMediumGridThumbnail(false);
                gridThumbnailScheduler.enqueue(canvas, file);
            }
        } else {
            nearbyMediumThumbnails.delete(canvas);
            gridThumbnailAttempts.delete(canvas);
            if (activeMediumThumbnail?.canvas === canvas) cancelMediumGridThumbnail(false);
            cancelGridThumbnailFade(canvas);
            gridThumbnailScheduler.remove(canvas);
        }
    }
    void gridThumbnailScheduler.pump();
    scheduleMediumGridThumbnail();
}, { root: dom.gridArea, rootMargin: '200px' });

async function processLightweightQueue() {
    if (isLightweightPreloading || lightweightPreloadQueue.length === 0) return;
    if (typeof gridThumbnailScheduler !== 'undefined' && gridThumbnailScheduler.hasWork()) return;
    if (viewMode !== 'GRID') {
        resetLightweightPreloadState();
        return;
    }

    const generation = lightweightPreloadGeneration;
    const sourceFiles = files;
    const idx = lightweightPreloadQueue.shift();
    isLightweightPreloading = true;
    activeLightweightIndex = idx;

    let img = null;
    let decodeTimeout = null;
    try {
        const file = sourceFiles[idx];
        if (file && !file.isBroken && !file.isJellyfin && !isVideoFileLike(file)) {
            if (typeof adaptiveLocalExceedsDisplay === 'function' && await adaptiveLocalExceedsDisplay(file)) return;
            if (generation !== lightweightPreloadGeneration || sourceFiles !== files) return;
            const url = getFileUrl(idx);
            img = new Image();
            img.src = url;
            await Promise.race([
                img.decode(),
                new Promise(resolve => {
                    decodeTimeout = setTimeout(resolve, 3500);
                })
            ]);
        }
    } catch (_) {
    } finally {
        clearTimeout(decodeTimeout);
        if (img) img.removeAttribute('src');
        if (generation !== lightweightPreloadGeneration || sourceFiles !== files) return;
        activeLightweightIndex = -1;
        isLightweightPreloading = false;
        if (viewMode === 'GRID' && lightweightPreloadQueue.length > 0) {
            scheduleLightweightQueuePump();
        }
    }
}

function thumbnailConcurrency(memory, cores) {
    if (memory <= 1 || cores <= 1) return 1;
    return memory >= 8 && cores >= 6 ? 4 : memory >= 4 && cores >= 4 ? 3 : 2;
}

function thumbnailImageDimensions(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length >= 29 && view.getUint32(0) === 0x89504e47 &&
        view.getUint32(4) === 0x0d0a1a0a && view.getUint32(8) === 13 &&
        view.getUint32(12) === 0x49484452 && bytes[24] <= 8) {
        const width = view.getUint32(16), height = view.getUint32(20);
        return width && height ? [width, height] : null;
    }
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    while (offset < bytes.length) {
        if (bytes[offset++] !== 0xff) return null;
        while (offset < bytes.length && bytes[offset] === 0xff) offset++;
        if (offset + 3 > bytes.length) return null;
        const marker = bytes[offset++];
        if (marker === 0xda || marker === 0xd9 || marker === 0 || marker === 0xd8) return null;
        const length = view.getUint16(offset);
        if (length < 2 || offset + length > bytes.length) return null;
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
            if (length < 8 || bytes[offset + 2] !== 8) return null;
            const height = view.getUint16(offset + 3), width = view.getUint16(offset + 5);
            return width && height ? [width, height] : null;
        }
        offset += length;
    }
    return null;
}

const localThumbnailDimensions = new WeakMap();

async function canParallelizeThumbnail(file, memory) {
    return !!await boundedLocalThumbnailDimensions(file, memory);
}

function boundedLocalThumbnailDimensions(file, memory) {
    if (!file || typeof file !== 'object') return null;
    let pending = localThumbnailDimensions.get(file);
    if (!pending) {
        pending = readBoundedLocalThumbnailDimensions(file, memory);
        localThumbnailDimensions.set(file, pending);
    }
    return pending;
}

async function readBoundedLocalThumbnailDimensions(file, memory) {
    if (!file || file.isJellyfin || !Number.isFinite(file.size) || file.size <= 0 ||
        file.size > 4 * 1024 * 1024 ||
        !(/^(image\/(?:jpeg|png))$/i.test(file.type || '') || /\.(?:jpe?g|png)$/i.test(file.name || ''))) return false;
    try {
        let headerTimer;
        let buffer;
        try {
            buffer = await Promise.race([
                file.slice(0, 65536).arrayBuffer(),
                new Promise(resolve => { headerTimer = setTimeout(() => resolve(null), 2000); })
            ]);
        } finally {
            clearTimeout(headerTimer);
        }
        if (!buffer) return false;
        const dimensions = thumbnailImageDimensions(new Uint8Array(buffer));
        const maxPixels = memory >= 4 ? 6_000_000 : 4_000_000;
        return dimensions && dimensions[0] * dimensions[1] <= maxPixels &&
            Math.max(...dimensions) <= 8192 &&
            Math.max(...dimensions) / Math.min(...dimensions) <= 8 ? dimensions : null;
    } catch (_) {
        return false;
    }
}

function createGridThumbnailScheduler(options) {
    const pending = new Map();
    const active = new Set();
    let exclusive = false;
    let pumping = false;

    function report(file, canvas, error) {
        try { options.onError(file, canvas, error); } catch (_) { }
    }

    async function pump() {
        if (pumping) return;
        pumping = true;
        try {
            while (options.isReady() && !exclusive && active.size < options.getLimit()) {
                let candidate = null;
                let bestPriority = Infinity;
                for (const [canvas, task] of pending) {
                    if (!options.isValid(canvas)) {
                        pending.delete(canvas);
                        continue;
                    }
                    const priority = options.getPriority(canvas, task.file);
                    if (priority < bestPriority) {
                        bestPriority = priority;
                        candidate = task;
                    }
                }
                if (!candidate) break;
                const { canvas, file } = candidate;
                if (candidate.parallel === undefined) {
                    try {
                        candidate.parallel = options.getLimit() > 1 && await options.classify(file);
                    } catch (_) {
                        candidate.parallel = false;
                    }
                }
                if (pending.get(canvas) !== candidate || !options.isValid(canvas)) {
                    if (pending.get(canvas) === candidate) pending.delete(canvas);
                    continue;
                }
                if (!options.isReady() || active.size >= options.getLimit()) break;
                if (!Number.isFinite(options.getPriority(canvas, file))) continue;
                if (!candidate.parallel && active.size > 0) break;
                pending.delete(canvas);
                active.add(canvas);
                exclusive = !candidate.parallel;
                let result;
                Promise.resolve().then(() => {
                    if (!options.isValid(canvas)) return;
                    options.onStart(canvas);
                    return options.run(file, canvas);
                }).then(value => { result = value; })
                    .catch(error => report(file, canvas, error)).finally(() => {
                        active.delete(canvas);
                        if (!candidate.parallel) exclusive = false;
                        try { options.onSettled?.(canvas, file, result, candidate.parallel); } catch (error) { report(file, canvas, error); }
                        void pump();
                    });
            }
        } finally {
            pumping = false;
        }
    }

    return {
        enqueue(canvas, file) {
            if (!pending.has(canvas) && !active.has(canvas)) pending.set(canvas, { canvas, file });
        },
        remove(canvas) { pending.delete(canvas); },
        clear() { pending.clear(); },
        hasWork() { return pending.size > 0 || active.size > 0; },
        pump,
    };
}

function reportThumbnailError(file, canvas, error) {
    console.warn('[Grid thumbnail]', file?.name, error?.message || error);
    if (!isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
    try {
        paintThumbnailFallback(canvas, isLowEndHardware ? 150 : 300);
    } catch (_) { }
    markGridThumbnailLoaded(canvas, false);
}

function paintThumbnailFallback(canvas, size) {
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (ctx) {
        ctx.fillStyle = '#1e1e1e';
        ctx.fillRect(0, 0, size, size);
    }
}

const activeRemoteThumbnails = new Map();
let gridThumbnailEpoch = 0;
const pendingRemoteThumbnailRetries = new Map();
let remoteThumbnailRetryTimer = null;

function cancelRemoteThumbnailTransfers() {
    cancelMediumGridThumbnail();
    for (const controller of activeRemoteThumbnails.values()) controller.abort();
}

function pumpRemoteThumbnailRetries() {
    clearTimeout(remoteThumbnailRetryTimer);
    remoteThumbnailRetryTimer = null;
    if (viewMode !== 'GRID' || document.hidden || activeJellyfinFolderController) return;
    const now = Date.now();
    let next = Infinity;
    for (const [canvas, retry] of pendingRemoteThumbnailRetries) {
        if (!canvas.isConnected || canvas.fileData !== retry.file || retry.epoch !== gridThumbnailEpoch || canvas._thumbnailReady) {
            pendingRemoteThumbnailRetries.delete(canvas);
        } else if (retry.at <= now) {
            pendingRemoteThumbnailRetries.delete(canvas);
            canvas._shogaThumbnailRetryCount = (canvas._shogaThumbnailRetryCount || 0) + 1;
            canvas.classList.remove('loaded', 'thumbnail-failed');
            lazyThumbnailObserver.observe(canvas);
        } else {
            next = Math.min(next, retry.at);
        }
    }
    if (Number.isFinite(next)) remoteThumbnailRetryTimer = setTimeout(pumpRemoteThumbnailRetries, Math.max(0, next - now));
}

function scheduleRemoteThumbnailRetry(file, canvas, error) {
    if (!isRetryableJellyfinImageError(error) || (canvas._shogaThumbnailRetryCount || 0) >= 1 ||
        (error?.retryAfterMs || 0) > 60000) return;
    pendingRemoteThumbnailRetries.set(canvas, {
        file, epoch: gridThumbnailEpoch, at: Date.now() + Math.max(3000, error?.retryAfterMs || 0),
    });
    pumpRemoteThumbnailRetries();
}

function resumeRemoteThumbnailTransfers() {
    pumpRemoteThumbnailRetries();
    void gridThumbnailScheduler.pump();
    scheduleMediumGridThumbnail();
}

function remoteThumbnailConcurrency(memory, cores) {
    if (memory <= 1 || cores <= 1) return 1;
    return memory >= 8 && cores >= 6 ? 4 : memory >= 4 && cores >= 4 ? 3 : 2;
}

async function runGridThumbnail(file, canvas) {
    if (!file.isJellyfin) return generateHighPerfThumbnail(file, canvas);
    const controller = new AbortController();
    const epoch = gridThumbnailEpoch;
    activeRemoteThumbnails.set(canvas, controller);
    try {
        await generateHighPerfThumbnail(file, canvas, controller.signal);
        return controller.signal.aborted && epoch === gridThumbnailEpoch ? epoch : undefined;
    } finally {
        if (activeRemoteThumbnails.get(canvas) === controller) activeRemoteThumbnails.delete(canvas);
    }
}

function gridThumbnailPriority(canvas, file) {
    const item = canvas.parentElement;
    if (!item) return Infinity;
    const viewport = dom.gridArea.getBoundingClientRect();
    const tile = item.getBoundingClientRect();
    if (!tile.width || !tile.height || !viewport.height) return Infinity;
    const distance = Math.max(0, viewport.top - tile.bottom, tile.top - viewport.bottom);
    if (distance > 200) return Infinity;
    return (distance ? 100000 + distance * 100 : Math.abs(tile.top - viewport.top)) +
        (!file.isJellyfin && isVideoFileLike(file) ? 10000 : 0);
}

const gridThumbnailScheduler = createGridThumbnailScheduler({
    getLimit: () => dirStack[dirStack.length - 1]?.isJellyfin ?
        remoteThumbnailConcurrency(navigator.deviceMemory || 2, navigator.hardwareConcurrency || 2) :
        thumbnailConcurrency(navigator.deviceMemory || 2, navigator.hardwareConcurrency || 2),
    isReady: () => viewMode === 'GRID' && !document.hidden && !activeJellyfinFolderController,
    isValid: canvas => isCurrentGridThumbnail(canvas, canvas.fileData) && !canvas.classList.contains('loaded'),
    getPriority: gridThumbnailPriority,
    classify: file => file.isJellyfin || (!isVideoFileLike(file) && canParallelizeThumbnail(file, navigator.deviceMemory || 2)),
    onStart: canvas => lazyThumbnailObserver.unobserve(canvas),
    run: runGridThumbnail,
    onSettled: (canvas, file, canceledEpoch, parallel) => {
        if (canceledEpoch === gridThumbnailEpoch && isCurrentGridThumbnail(canvas, file) && !canvas.classList.contains('loaded')) {
            lazyThumbnailObserver.observe(canvas);
        }
        if (viewMode !== 'GRID' || document.hidden) return;
        if (!isLowEndHardware && parallel && !file.isJellyfin && !isVideoFileLike(file) &&
            canvas._thumbnailReady && isCurrentGridThumbnail(canvas, file) && !file.isBroken) {
            const index = Number(canvas.parentElement.dataset.index);
            if (lightweightPreloadQueue.length < 2 && !lightweightPreloadQueue.includes(index) && !urlCache.has(index)) {
                lightweightPreloadQueue.push(index);
            }
        }
        if (canvas._thumbnailReady && isCurrentGridThumbnail(canvas, file)) lazyThumbnailObserver.observe(canvas);
        if (!gridThumbnailScheduler.hasWork() && lightweightPreloadQueue.length > 0) scheduleLightweightQueuePump();
        scheduleMediumGridThumbnail();
    },
    onError: reportThumbnailError,
});

const nearbyMediumThumbnails = new Map();
const upgradedGridThumbnails = new Set();
const gridThumbnailAttempts = new WeakMap();
const nativeGridThumbnails = new WeakSet();
const localPreviewSizes = new WeakMap();
let activeMediumThumbnail = null;
let mediumThumbnailTimer = null;
let remoteUpgradeAfter = 0;
const activeGridThumbnailFades = new Map();
const GRID_THUMBNAIL_FADE_MS = 2400;

function cancelMediumGridThumbnail(cancelFades = true) {
    if (cancelFades) cancelGridThumbnailFade();
    clearTimeout(mediumThumbnailTimer);
    mediumThumbnailTimer = null;
    activeMediumThumbnail?.controller.abort();
}

function scheduleMediumGridThumbnail() {
    if (viewMode !== 'GRID' || document.hidden || activeJellyfinFolderController ||
        mediumThumbnailTimer !== null || !nearbyMediumThumbnails.size) return;
    mediumThumbnailTimer = setTimeout(() => {
        mediumThumbnailTimer = null;
        void pumpMediumGridThumbnail();
    }, 240);
}

function gridThumbnailTierWidth(tier) {
    return (isLowEndHardware ? [75, 112, 150] : [150, 225, 300])[tier];
}

function visibleGridThumbnailPriority(canvas, file) {
    const tile = canvas.parentElement?.getBoundingClientRect();
    const viewport = dom.gridArea.getBoundingClientRect();
    if (!tile || tile.bottom <= viewport.top || tile.top >= viewport.bottom ||
        tile.right <= viewport.left || tile.left >= viewport.right) return Infinity;
    return gridThumbnailPriority(canvas, file);
}

function mediumGridThumbnailAllowed(file) {
    if (file.isBroken) return false;
    const connection = navigator.connection;
    return !file.isJellyfin || (Date.now() >= remoteUpgradeAfter && !connection?.saveData &&
        !['slow-2g', '2g', '3g'].includes(connection?.effectiveType) &&
        !pendingRemoteThumbnailRetries.size && !activeRemoteThumbnails.size);
}

async function boundedRemotePreviewBitmap(file, width, quality, signal) {
    const blob = await jellyfinImageBlob(file, width, signal, {
        thumbnail: true, maxHeight: width * 4, quality,
        allowOriginalFallback: false, thumbnailFormat: null, priority: 'low', timeoutMs: 6000,
    });
    const bytes = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    const [w, h] = jellyfinOriginalImageInfo(bytes)?.dimensions || [];
    if (!(w > 0 && h > 0 && w <= width && h <= width * 4) || signal?.aborted) {
        throw new Error('Remote thumbnail dimensions exceed the requested bounds.');
    }
    return /^image\/(?:gif|apng|webp)$/i.test(blob.type || '') ?
        decodeMotionThumbnail(blob, width, signal) : decodeThumbnailBitmap(blob, undefined, signal);
}

function thumbnailTargetWidth(size, width, height) {
    return Math.max(1, Math.floor(Math.min(width, size, size * 4 * width / height)));
}

function boundedLocalPreviewSize(file) {
    if (!localPreviewSizes.has(file)) localPreviewSizes.set(file, readLocalPreviewSize(file));
    return localPreviewSizes.get(file);
}

async function readLocalPreviewSize(file) {
    const memory = isLowEndHardware ? 2 : navigator.deviceMemory || 2;
    if (!(file.size > 0 && file.size <= 4 * 1024 * 1024)) return null;
    const deadline = createJellyfinRequestDeadline(undefined, 2000);
    try {
        const bytes = await deadline.race(async () => new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
        const info = jellyfinOriginalImageInfo(bytes);
        let [width, height] = info?.dimensions || [];
        if (!(width > 0 && height > 0 && width * height <= (memory >= 4 ? 6_000_000 : 4_000_000) &&
            Math.max(width, height) <= 8192)) return null;
        if (info.mime === 'image/jpeg' && adaptiveJpegOrientation(bytes) >= 5) [width, height] = [height, width];
        return [width, height];
    } catch (_) {
        return null;
    } finally {
        deadline.dispose();
    }
}

function localPreviewOptions(size, dimensions, quality) {
    const [width, height] = dimensions;
    const target = thumbnailTargetWidth(size, width, height);
    return target < width || height > size * 4 ? {
        resizeWidth: target,
        resizeHeight: Math.max(1, Math.min(size * 4, Math.round(height * target / width))),
        resizeQuality: quality,
    } : undefined;
}

async function stageThumbnail(file, size, tier, signal, videoFrame = null) {
    const canvas = document.createElement('canvas');
    let bitmap;
    try {
        if (file.isJellyfin && !videoFrame) {
            bitmap = await boundedRemotePreviewBitmap(file, size, tier === 1 ? 65 : 80, signal);
        } else if (isVideoFileLike(file)) {
            if (videoFrame) {
                drawBoundedThumbnail(videoFrame, canvas, size, videoFrame.videoWidth, videoFrame.videoHeight);
            } else if (!file.isJellyfin && file.size > 0 &&
                file.size <= (isLowEndHardware ? 32 : 96) * 1024 * 1024) {
                await withLocalThumbnailFrame(file, signal, video => {
                    const width = video.videoWidth, height = video.videoHeight;
                    if (width * height > (isLowEndHardware ? 2_100_000 : 8_400_000)) {
                        throw new Error('Video frame exceeds preview limits.');
                    }
                    drawBoundedThumbnail(video, canvas, size, width, height);
                });
            } else {
                throw new Error('Video preview source exceeds local limits.');
            }
        } else {
            const dimensions = await boundedLocalPreviewSize(file);
            if (!dimensions || signal?.aborted) throw new Error('Local preview source unavailable.');
            const options = localPreviewOptions(size, dimensions, tier === 1 ? 'medium' : 'high');
            try {
                bitmap = await decodeThumbnailBitmap(file, options, signal);
            } catch (error) {
                if (signal?.aborted) throw error;
                await withLocalImageThumbnailFrame(file, signal, img => {
                    if (signal?.aborted) throw error;
                    drawBoundedThumbnail(img, canvas, size, img.naturalWidth, img.naturalHeight);
                });
            }
            if (!options) nativeGridThumbnails.add(canvas);
        }
        if (signal?.aborted) throw new Error('Preview canceled.');
        if (bitmap) drawBoundedThumbnail(bitmap, canvas, size, bitmap.width, bitmap.height);
        return canvas;
    } catch (error) {
        canvas.width = canvas.height = 0;
        throw error;
    } finally {
        bitmap?.close?.();
    }
}

function discardOffscreenGridThumbnail(canvas) {
    cancelGridThumbnailFade(canvas);
    const file = canvas.fileData;
    upgradedGridThumbnails.delete(canvas);
    nearbyMediumThumbnails.delete(canvas);
    gridThumbnailAttempts.delete(canvas);
    if (viewerGridPreviews.get(file)?.deref() === canvas) {
        viewerGridPreviews.delete(file);
        forgetViewerPreviewPixels(file);
    }
    canvas.width = canvas.height = 1;
    canvas._thumbnailReady = false;
    delete canvas._shogaThumbnailTier;
    delete canvas._shogaGridAspect;
    canvas.style.removeProperty('--thumbnail-aspect');
    canvas.style.removeProperty('--thumbnail-inverse-aspect');
    canvas.classList.remove('loaded');
    if (isCurrentGridThumbnail(canvas, file)) {
        lazyThumbnailObserver.unobserve(canvas);
        lazyThumbnailObserver.observe(canvas);
    }
}

function setGridThumbnailGeometry(canvas, aspect) {
    if (!(Number.isFinite(aspect) && aspect > 0)) return;
    canvas._shogaGridAspect = aspect;
    canvas.style.setProperty('--thumbnail-aspect', aspect);
    canvas.style.setProperty('--thumbnail-inverse-aspect', 1 / aspect);
}

function gridThumbnailFadeLimit() {
    return isLowEndHardware ? 4 : 8;
}

function cancelGridThumbnailFade(canvas) {
    if (canvas === undefined) {
        for (const target of activeGridThumbnailFades.keys()) cancelGridThumbnailFade(target);
        return;
    }
    const fade = activeGridThumbnailFades.get(canvas);
    if (!fade) return;
    activeGridThumbnailFades.delete(canvas);
    clearTimeout(fade.timer);
    fade.previous.removeEventListener('animationend', fade.finish);
    fade.previous.remove();
    fade.previous.width = fade.previous.height = 0;
}

function startGridThumbnailFade(previous, staged, file, aspect) {
    try {
        if (viewMode !== 'GRID' || document.hidden ||
            typeof matchMedia !== 'function' ||
            matchMedia('(prefers-reduced-motion: reduce)').matches ||
            !Number.isFinite(visibleGridThumbnailPriority(staged, file)) ||
            activeGridThumbnailFades.size >= gridThumbnailFadeLimit()) return false;
        const fade = { previous, staged, timer: null, finish: null };
        fade.finish = () => {
            if (activeGridThumbnailFades.get(staged) !== fade) return;
            cancelGridThumbnailFade(staged);
            scheduleMediumGridThumbnail();
        };
        activeGridThumbnailFades.set(staged, fade);
        setGridThumbnailGeometry(previous, aspect);
        previous.className = 'thumbnail-crossfade';
        previous._thumbnailReady = false;
        previous.fileData = null;
        previous.setAttribute('aria-hidden', 'true');
        previous.addEventListener('animationend', fade.finish, { once: true });
        staged.after(previous);
        fade.timer = setTimeout(fade.finish, GRID_THUMBNAIL_FADE_MS + 200);
        return true;
    } catch (_) {
        if (activeGridThumbnailFades.get(staged)?.previous === previous) cancelGridThumbnailFade(staged);
        return false;
    }
}

function commitGridThumbnail(canvas, staged, file, tier) {
    cancelGridThumbnailFade(canvas);
    const aspect = canvas._shogaGridAspect || canvas.width / canvas.height;
    setGridThumbnailGeometry(staged, aspect);
    staged.className = canvas.className;
    staged.fileData = file;
    staged._thumbnailReady = true;
    staged._shogaThumbnailTier = tier;
    staged._shogaPixelRevision = {};
    canvas.replaceWith(staged);
    upgradedGridThumbnails.delete(canvas);
    upgradedGridThumbnails.add(staged);
    lazyThumbnailObserver.unobserve(canvas);
    lazyThumbnailObserver.observe(staged);
    nearbyMediumThumbnails.delete(canvas);
    nearbyMediumThumbnails.set(staged, file);
    if (!startGridThumbnailFade(canvas, staged, file, aspect)) {
        canvas.width = canvas.height = 0;
    }
}

async function pumpMediumGridThumbnail() {
    if (activeMediumThumbnail || viewMode !== 'GRID' || document.hidden || activeJellyfinFolderController ||
        gridThumbnailScheduler.hasWork() || activeGridThumbnailFades.size >= gridThumbnailFadeLimit()) return;
    if (isLightweightPreloading) {
        scheduleMediumGridThumbnail();
        return;
    }
    for (const canvas of upgradedGridThumbnails) {
        if (!isCurrentGridThumbnail(canvas, canvas.fileData)) discardOffscreenGridThumbnail(canvas);
    }

    const visibleCount = Array.from(nearbyMediumThumbnails).filter(([canvas, file]) => isCurrentGridThumbnail(canvas, file) && canvas._thumbnailReady && Number.isFinite(visibleGridThumbnailPriority(canvas, file))).length;
    const width = gridThumbnailTierWidth(2);
    const cacheLimit = Math.min(Math.floor((isLowEndHardware ? 24 : 96) * 1024 * 1024 / (16 * width * width)), Math.max(isLowEndHardware ? 8 : 20, visibleCount));
    let selected;
    for (const [canvas, file] of nearbyMediumThumbnails) {
        if (activeGridThumbnailFades.has(canvas) || !isCurrentGridThumbnail(canvas, file) ||
            !canvas._thumbnailReady || !mediumGridThumbnailAllowed(file)) continue;
        const tier = (canvas._shogaThumbnailTier || 0) + 1;
        if (tier > 2 || gridThumbnailAttempts.get(canvas) === gridThumbnailEpoch) continue;
        const priority = visibleGridThumbnailPriority(canvas, file);
        if (!Number.isFinite(priority)) continue;
        const eviction = !upgradedGridThumbnails.has(canvas) && !nativeGridThumbnails.has(canvas) &&
            upgradedGridThumbnails.size >= cacheLimit ?
            Array.from(upgradedGridThumbnails).find(other =>
                !Number.isFinite(visibleGridThumbnailPriority(other, other.fileData))) : null;
        if (eviction === undefined) continue;
        if (!selected || tier < selected.tier || (tier === selected.tier && priority < selected.priority)) {
            selected = { canvas, file, tier, priority, eviction };
        }
    }
    if (!selected) return;

    const { canvas, file, tier, eviction } = selected;
    const epoch = gridThumbnailEpoch;
    const controller = new AbortController();
    activeMediumThumbnail = { canvas, controller };
    const signal = controller.signal;
    const canPaint = () => !signal.aborted && epoch === gridThumbnailEpoch &&
        viewMode === 'GRID' && !document.hidden && !activeJellyfinFolderController &&
        !gridThumbnailScheduler.hasWork() && nearbyMediumThumbnails.get(canvas) === file &&
        isCurrentGridThumbnail(canvas, file) && Number.isFinite(visibleGridThumbnailPriority(canvas, file)) &&
        mediumGridThumbnailAllowed(file);
    let staged;
    try {
        if (nativeGridThumbnails.has(canvas)) {
            canvas._shogaThumbnailTier = tier;
            return;
        }
        staged = await stageThumbnail(file, gridThumbnailTierWidth(tier), tier, signal);
        if (!canPaint() || (eviction && Number.isFinite(visibleGridThumbnailPriority(eviction, eviction.fileData)))) return;
        if (isVideoFileLike(file)) drawVideoThumbnailPlaySymbol(staged.getContext('2d'), staged);
        commitGridThumbnail(canvas, staged, file, tier);
        const committed = staged;
        staged = null;
        if (eviction) discardOffscreenGridThumbnail(eviction);
        rememberGridPreview(committed, true);
        scheduleNavigationContrastUpdate();
    } catch (error) {
        if (canPaint()) gridThumbnailAttempts.set(canvas, epoch);
        if (file.isJellyfin && error?.status === 429) {
            remoteUpgradeAfter = Date.now() + Math.max(3000, error.retryAfterMs || 0);
        }
    } finally {
        if (staged) staged.width = staged.height = 0;
        activeMediumThumbnail = null;
        scheduleMediumGridThumbnail();
    }
}

function resetGridThumbnailObservation() {
    ++gridThumbnailEpoch;
    lazyThumbnailObserver.disconnect();
    nearbyMediumThumbnails.clear();
    cancelMediumGridThumbnail();
    gridThumbnailScheduler.clear();
    cancelRemoteThumbnailTransfers();
    activeRemoteThumbnails.clear();
    clearTimeout(remoteThumbnailRetryTimer);
    remoteThumbnailRetryTimer = null;
    pendingRemoteThumbnailRetries.clear();
}

dom.gridArea.addEventListener('scroll', () => {
    cancelMediumGridThumbnail(false);
    void gridThumbnailScheduler.pump();
    scheduleMediumGridThumbnail();
}, { passive: true });
document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelMediumGridThumbnail();
    else if (viewMode === 'GRID') resumeRemoteThumbnailTransfers();
});

async function decodeThumbnailBitmap(blob, options, signal) {
    const deadline = createJellyfinRequestDeadline(signal, 8000);
    try {
        return await deadline.race(async () => {
            const bitmap = await createImageBitmap(blob, options);
            if (deadline.signal.aborted) {
                bitmap.close?.();
                throw new Error('Thumbnail decoding canceled.');
            }
            return bitmap;
        });
    } finally {
        deadline.dispose();
    }
}

async function loadJellyfinThumbnail(file, size, signal) {
    let reduced = false;
    const animationFormat = file?.isJellyfin ? animationImageFormat(file) : null;
    const motion = ['gif', 'apng', 'webp', 'png'].includes(animationFormat);
    let thumbnailFormat = motion && (animationFormat !== 'png' || file.isAnimated === true) ? null : 'Jpg';
    let alternateTried = false;
    let original = false;
    const attempts = motion ? 5 : 3;
    for (let attempt = 0; attempt < attempts; attempt++) {
        let decoding = false;
        try {
            const slowNetwork = typeof viewerPreviewSize === 'function' && viewerPreviewSize(file) > 0;
            const blob = await jellyfinImageBlob(file, reduced ? Math.ceil(size / 2) : size, signal,
                { thumbnail: true, reduced, allowOriginalFallback: !motion && !slowNetwork,
                    ...(motion ? { thumbnailFormat, original, motionOriginal: original } : {}) });
            decoding = true;
            if (motion || /^image\/(?:gif|apng|webp)$/i.test(blob.type || '')) {
                return await decodeMotionThumbnail(blob, size, signal);
            }
            return await decodeThumbnailBitmap(blob, undefined, signal);
        } catch (error) {
            if (signal?.aborted || attempt === attempts - 1) throw error;
            const conversionFailed = decoding || error?.code === 'JELLYFIN_IMAGE_TOO_LARGE' ||
                [400, 404, 415, 422].includes(error?.status) ||
                (error?.status >= 500 && error?.status <= 599);
            if (motion && conversionFailed) {
                if (original) throw error;
                if (!alternateTried) {
                    alternateTried = true;
                    thumbnailFormat = thumbnailFormat ? null : 'Jpg';
                    if (error?.code === 'JELLYFIN_IMAGE_TOO_LARGE') reduced = true;
                } else {
                    original = true;
                }
                continue;
            }
            if (!reduced && (decoding || error?.code === 'JELLYFIN_IMAGE_TOO_LARGE')) {
                reduced = true;
                continue;
            }
            if (!isRetryableJellyfinImageError(error) ||
                !await waitForJellyfinImageRetry(signal, error, 300 * (attempt + 1))) throw error;
        }
    }
}

function drawBoundedThumbnail(source, canvas, size, width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error('Invalid thumbnail dimensions.');
    }
    const scale = Math.min(1, size / width, size * 4 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d', { alpha: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return ctx;
}

function withLocalThumbnailFrame(file, signal, draw) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(Object.assign(new Error('Video preview canceled.'), { name: 'AbortError' }));
            return;
        }
        const video = document.createElement('video');
        const sourceUrl = URL.createObjectURL(file);
        const started = Date.now();
        let completed = false;
        let playAttempted = false;
        let lastError = null;
        let timeout, retryTimer;
        const cancel = () => finish(Object.assign(new Error('Video preview canceled.'), { name: 'AbortError' }));

        function finish(error) {
            if (completed) return;
            completed = true;
            clearTimeout(timeout);
            clearTimeout(retryTimer);
            signal?.removeEventListener('abort', cancel);
            video.onloadedmetadata = video.onloadeddata = video.oncanplay = video.onseeked =
                video.ontimeupdate = video.onplaying = video.onerror = null;
            try { video.pause(); } catch (_) {}
            try { video.removeAttribute('src'); video.load(); } catch (_) {}
            URL.revokeObjectURL(sourceUrl);
            if (error) reject(error);
            else resolve();
        }

        function drawFrame() {
            if (completed || video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
            try {
                draw(video);
                finish();
                return true;
            } catch (error) {
                lastError = error;
                return false;
            }
        }

        function poll() {
            if (completed || drawFrame()) return;
            if (!playAttempted && video.readyState >= 1 && Date.now() - started >= 750) {
                playAttempted = true;
                try { Promise.resolve(video.play()).catch(() => {}); } catch (_) {}
                if (completed || drawFrame()) return;
            }
            retryTimer = setTimeout(poll, 120);
        }

        timeout = setTimeout(() => finish(lastError || new Error('Video preview timed out.')), 7000);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) { cancel(); return; }
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.onloadedmetadata = video.onloadeddata = video.oncanplay =
            video.onseeked = video.ontimeupdate = video.onplaying = drawFrame;
        video.onerror = () => finish(new Error('Video preview unavailable.'));
        try {
            video.src = sourceUrl;
            video.load();
            if (!completed && !drawFrame()) retryTimer = setTimeout(poll, 120);
        } catch (error) {
            finish(error);
        }
    });
}

function withLocalImageThumbnailFrame(file, signal, draw) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(Object.assign(new Error('Image preview canceled.'), { name: 'AbortError' }));
            return;
        }
        const img = new Image();
        const sourceUrl = URL.createObjectURL(file);
        let completed = false;
        let timeout;
        const cancel = () => finish(Object.assign(new Error('Image preview canceled.'), { name: 'AbortError' }));
        function finish(error) {
            if (completed) return;
            completed = true;
            clearTimeout(timeout);
            signal?.removeEventListener('abort', cancel);
            img.onload = img.onerror = null;
            try { img.removeAttribute('src'); } catch (_) {}
            URL.revokeObjectURL(sourceUrl);
            if (error) reject(error);
            else resolve();
        }
        timeout = setTimeout(() => finish(new Error('Image preview timed out.')), 7000);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) { cancel(); return; }
        img.onload = () => {
            if (completed) return;
            if (!img.naturalWidth || !img.naturalHeight) {
                finish(new Error('Image preview unavailable.'));
                return;
            }
            try { draw(img); finish(); } catch (error) { finish(error); }
        };
        img.onerror = () => finish(new Error('Image preview unavailable.'));
        try { img.src = sourceUrl; } catch (error) { finish(error); }
    });
}

async function decodeMotionThumbnail(blob, size, signal) {
    const nativeFrame = async () => {
        const canvas = document.createElement('canvas');
        try {
            await withLocalImageThumbnailFrame(blob, signal, img => {
                drawBoundedThumbnail(img, canvas, size, img.naturalWidth, img.naturalHeight);
            });
            canvas.close = () => { canvas.width = canvas.height = 0; };
            return canvas;
        } catch (error) {
            canvas.width = canvas.height = 0;
            throw error;
        }
    };
    if (blob._shogaOriginal) {
        try {
            return await nativeFrame();
        } catch (error) {
            if (signal?.aborted) throw error;
            return decodeThumbnailBitmap(blob, undefined, signal);
        }
    }
    try {
        return await decodeThumbnailBitmap(blob, undefined, signal);
    } catch (error) {
        if (signal?.aborted) throw error;
        return nativeFrame();
    }
}

async function generateHighPerfThumbnail(file, canvas, signal) {
    const THUMB_SIZE = gridThumbnailTierWidth(0);
    if (!isCurrentGridThumbnail(canvas, file)) return;

    if (file.isJellyfin) {
        if (canvas._thumbnailReady) return;
        let bitmap = null;
        let success = false;
        try {
            bitmap = await loadJellyfinThumbnail(file, THUMB_SIZE, signal);
            if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
            const ctx = drawBoundedThumbnail(bitmap, canvas, THUMB_SIZE, bitmap.width, bitmap.height);
            if (isVideoFileLike(file)) {
                drawVideoThumbnailPlaySymbol(ctx, canvas);
            }
            success = true;
        } catch (error) {
            if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
            console.warn('[Jellyfin thumbnail]', error?.name || 'Error', error?.status || '');
            paintThumbnailFallback(canvas, THUMB_SIZE);
            scheduleRemoteThumbnailRetry(file, canvas, error);
        } finally {
            bitmap?.close?.();
            if (isCurrentGridThumbnail(canvas, file) && !signal?.aborted && !canvas._thumbnailReady) markGridThumbnailLoaded(canvas, success);
        }
        return;
    }

    if (isVideoFileLike(file)) {
        let success = canvas._thumbnailReady === true;
        try {
            if (!success) await withLocalThumbnailFrame(file, signal, video => {
                if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted) return;
                if (!canvas._thumbnailReady) {
                    const ctx = drawBoundedThumbnail(video, canvas, THUMB_SIZE, video.videoWidth, video.videoHeight);
                    drawVideoThumbnailPlaySymbol(ctx, canvas);
                }
                success = true;
            });
        } catch (_) {
            if (isCurrentGridThumbnail(canvas, file) && !signal?.aborted && !canvas._thumbnailReady) {
                paintThumbnailFallback(canvas, THUMB_SIZE);
            }
        } finally {
            if (isCurrentGridThumbnail(canvas, file) && !signal?.aborted && !canvas._thumbnailReady) {
                markGridThumbnailLoaded(canvas, success);
            }
        }
        return;
    }

    if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted) return;
    let bitmap = null;
    let dimensions = null;
    let nativeAttempted = false;
    try {
        const format = animationImageFormat(file);
        const native = format === 'gif' || format === 'apng' || (format && await checkAnimated(file));
        if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
        if (native) {
            nativeAttempted = true;
            try {
                await withLocalImageThumbnailFrame(file, signal, img => {
                    if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
                    drawBoundedThumbnail(img, canvas, THUMB_SIZE, img.naturalWidth, img.naturalHeight);
                    markGridThumbnailLoaded(canvas, true);
                });
                return;
            } catch (error) {
                if (signal?.aborted || !isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
            }
        }
        dimensions = await boundedLocalPreviewSize(file);
        if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted) return;
        const options = native ? undefined : dimensions ? localPreviewOptions(THUMB_SIZE, dimensions, 'low') :
            { resizeWidth: THUMB_SIZE, resizeQuality: 'low' };
        bitmap = await decodeThumbnailBitmap(file, options, signal);
        if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
        if (dimensions && !options) nativeGridThumbnails.add(canvas);
        drawBoundedThumbnail(bitmap, canvas, THUMB_SIZE, bitmap.width, bitmap.height);
        markGridThumbnailLoaded(canvas);
    } catch (error) {
        bitmap?.close?.();
        bitmap = null;
        if (signal?.aborted || !isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
        if (nativeAttempted || (error?.name === 'AbortError' && !dimensions && !animationImageFormat(file))) {
            reportThumbnailError(file, canvas, error);
            return;
        }
        try {
            await withLocalImageThumbnailFrame(file, signal, img => {
                if (!isCurrentGridThumbnail(canvas, file) || signal?.aborted || canvas._thumbnailReady) return;
                drawBoundedThumbnail(img, canvas, THUMB_SIZE, img.naturalWidth, img.naturalHeight);
                if (dimensions && !localPreviewOptions(THUMB_SIZE, dimensions, 'low')) nativeGridThumbnails.add(canvas);
                markGridThumbnailLoaded(canvas, true);
            });
        } catch (fallbackError) {
            if (!signal?.aborted && isCurrentGridThumbnail(canvas, file) && !canvas._thumbnailReady) {
                reportThumbnailError(file, canvas, fallbackError);
            }
        }
    } finally {
        bitmap?.close?.();
    }
}

function refreshGridThumbnailFromImage(img, file, index) {
    if (files[index] !== file || !isViewerImageReady(img, file)) return;
    const canvas = dom.gridArea.querySelector(`.grid-item[data-index="${index}"] canvas:not(.thumbnail-crossfade)`);
    if (!canvas || !isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
    let staged;
    try {
        staged = document.createElement('canvas');
        drawBoundedThumbnail(img, staged, gridThumbnailTierWidth(0), img.naturalWidth, img.naturalHeight);
        if (!isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
        canvas.width = staged.width;
        canvas.height = staged.height;
        canvas.getContext('2d', { alpha: true }).drawImage(staged, 0, 0);
        canvas._shogaThumbnailTier = 0;
        pendingRemoteThumbnailRetries.delete(canvas);
        markGridThumbnailLoaded(canvas, true);
        lazyThumbnailObserver.observe(canvas);
    } catch (_) {
    } finally {
        if (staged) staged.width = staged.height = 0;
    }
}

function refreshGridThumbnailFromVideo(video, file, index) {
    if (!video?.isConnected || files[index] !== file || video.readyState < 2 ||
        video.seeking || !video.videoWidth || !video.videoHeight) return;
    const canvas = dom.gridArea.querySelector(`.grid-item[data-index="${index}"] canvas:not(.thumbnail-crossfade)`);
    if (!canvas || !isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
    let staged;
    try {
        const high = upgradedGridThumbnails.size < (isLowEndHardware ? 8 : 20);
        staged = document.createElement('canvas');
        const size = gridThumbnailTierWidth(high ? 2 : 0);
        const ctx = drawBoundedThumbnail(video, staged, size, video.videoWidth, video.videoHeight);
        drawVideoThumbnailPlaySymbol(ctx, staged);
        if (!isCurrentGridThumbnail(canvas, file) || canvas._thumbnailReady) return;
        canvas.width = staged.width;
        canvas.height = staged.height;
        canvas.getContext('2d', { alpha: true }).drawImage(staged, 0, 0);
        if (high) {
            canvas._shogaThumbnailTier = 2;
            upgradedGridThumbnails.add(canvas);
        }
        markGridThumbnailLoaded(canvas, true);
        lazyThumbnailObserver.observe(canvas);
    } catch (_) {
        if (isCurrentGridThumbnail(canvas, file) && !canvas._thumbnailReady) {
            try { paintThumbnailFallback(canvas, gridThumbnailTierWidth(0)); } catch (_) {}
        }
    } finally {
        if (staged) staged.width = staged.height = 0;
    }
}

function drawVideoThumbnailPlaySymbol(ctx, canvas) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2 - 6, canvas.height / 2 - 8);
    ctx.lineTo(canvas.width / 2 + 10, canvas.height / 2);
    ctx.lineTo(canvas.width / 2 - 6, canvas.height / 2 + 8);
    ctx.fill();
}

function bookmarkThumbnailOrder(group, direction) {
    return direction === 'RTL' && group.length === 2 ? [...group].reverse() : group;
}

async function captureThumbnail(group, direction, frameForFile = () => null) {
    const ordered = bookmarkThumbnailOrder(group, direction);
    if (!ordered.length || ordered.length > 2 || ordered.some(file => !file)) return null;
    const size = ordered.length === 2 ? (isLowEndHardware ? 100 : 200) : (isLowEndHardware ? 200 : 400);
    const output = document.createElement('canvas');
    const frames = new Map();
    const gridPages = new Map();
    const owned = [];
    try {
        for (const file of ordered.filter(isVideoFileLike)) {
            const video = frameForFile(file);
            if (!video || video.readyState < 2 || video.seeking || !video.videoWidth || !video.videoHeight) continue;
            const frame = document.createElement('canvas');
            owned.push(frame);
            try {
                drawBoundedThumbnail(video, frame, size, video.videoWidth, video.videoHeight);
                frames.set(file, frame);
            } catch (_) { }
        }
        for (const file of ordered) {
            if (frames.has(file)) continue;
            const grid = getGridPlaceholderCanvas(files.indexOf(file), file);
            if (grid?._shogaThumbnailTier !== 2) continue;
            const reusable = grid.width >= size || nativeGridThumbnails.has(grid);
            if (!reusable && !isVideoFileLike(file)) continue;
            const snapshot = document.createElement('canvas');
            owned.push(snapshot);
            drawBoundedThumbnail(grid, snapshot, size, grid.width, grid.height);
            gridPages.set(file, { snapshot, reusable });
        }
        const pages = [];
        for (const file of ordered) {
            const frame = frames.get(file);
            const gridPage = gridPages.get(file);
            if (frame || gridPage?.reusable) {
                pages.push(frame || gridPage.snapshot);
                continue;
            }
            try {
                const page = await stageThumbnail(file, size, 2);
                owned.push(page);
                pages.push(page);
            } catch (_) {
                if (!gridPage) return null;
                pages.push(gridPage.snapshot);
            }
        }
        const pageSizes = pages.map(page => {
            const width = thumbnailTargetWidth(size, page.width, page.height);
            return { width, height: Math.max(1, Math.min(size * 4, Math.round(page.height * width / page.width))) };
        });
        output.width = pageSizes.reduce((sum, page) => sum + page.width, 0);
        output.height = Math.max(...pageSizes.map(page => page.height)) || (isLowEndHardware ? 150 : 300);
        const ctx = output.getContext('2d', { alpha: false });
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, output.width, output.height);
        let x = 0;
        for (const [index, page] of pages.entries()) {
            const { width, height } = pageSizes[index];
            ctx.drawImage(page, x, (output.height - height) / 2, width, height);
            x += width;
        }
        const encoded = output.toDataURL('image/jpeg', 0.8);
        return encoded.startsWith('data:image/jpeg;base64,') ? encoded : null;
    } catch (_) {
        return null;
    } finally {
        output.width = output.height = 0;
        for (const page of owned) page.width = page.height = 0;
    }
}

function bookmarkRemoteIdentity(group) {
    if (!group.length || !group.every(file => file?.isJellyfin && file.id &&
        file.serverUrl === jellyfinConfig.serverUrl && file.accessToken === jellyfinConfig.accessToken)) return null;
    return { serverUrl: jellyfinConfig.serverUrl, userId: jellyfinConfig.userId, ids: group.map(file => file.id) };
}

async function refreshRestoredBookmarkThumbnail(bk, group, verifiedLocal, generation) {
    if (bk.thumbnailQuality === 'high' || !group.length || bookmarkRefreshes.has(bk.id)) return;
    const savedSource = bk.state.thumbnailSource;
    const currentSource = bookmarkRemoteIdentity(group);
    const sameRemote = savedSource?.serverUrl && savedSource.serverUrl === currentSource?.serverUrl &&
        savedSource.userId === currentSource.userId && Array.isArray(savedSource.ids) && savedSource.ids.length === currentSource.ids.length &&
        savedSource.ids.every((id, index) => id === currentSource.ids[index]);
    if (!verifiedLocal && !sameRemote) return;
    bookmarkRefreshes.add(bk.id);
    try {
        const thumbnail = await captureThumbnail(group, bk.state.readDir);
        if (!thumbnail || generation !== directoryScanGeneration || !bookmarks.includes(bk)) return;
        if (sameRemote && !bookmarkRemoteIdentity(group)) return;
        if (await updateStoredBookmark(bk.id, { thumbnail, thumbnailQuality: 'high' }) && bookmarks.includes(bk)) {
            Object.assign(bk, { thumbnail, thumbnailQuality: 'high' });
            renderBookmarks();
        }
    } catch (error) {
        console.error(error);
    } finally {
        bookmarkRefreshes.delete(bk.id);
    }
}

const bookmarkRefreshes = new Set();


async function renderRecents() {
    dom.recentsList.innerHTML = '';
    const handles = await loadDirHandles();
    handles.forEach(item => {
        const btn = document.createElement('button');
        btn.className = 'recent-item';
        btn.textContent = item.name;
        btn.style.fontSize = '0.75rem';
        btn.addEventListener('click', async () => {
            dom.openDropdown.classList.remove('active');
            const selectionGeneration = beginLocalMediaSelection();
            if (await verifyPermission(item.handle) && selectionGeneration === directoryScanGeneration) {
                dirStack = [{ handle: item.handle, name: item.name }];
                await processDirectoryHandle(item.handle, item.name);
            }
        });
        dom.recentsList.appendChild(btn);
    });
    if (handles.length === 0) {
        const empty = document.createElement('div');
        empty.style.padding = '10px 15px';
        empty.style.color = 'var(--text-secondary)';
        empty.style.fontSize = '0.7rem';
        empty.style.textAlign = 'center';
        empty.textContent = 'NO RECENT SESSIONS';
        dom.recentsList.appendChild(empty);
    }
}

dom.btnToggleRecents.addEventListener('click', (e) => {
    e.stopPropagation();
    recentsEnabled = !recentsEnabled;
    localStorage.setItem('shoga-recents-enabled', recentsEnabled);
    dom.btnToggleRecents.textContent = recentsEnabled ? 'ON' : 'OFF';
    dom.btnToggleRecents.classList.toggle('off', !recentsEnabled);
});

dom.btnClearRecents.addEventListener('click', async (e) => {
    e.stopPropagation();
    await clearDirHandles();
    renderRecents();
});

function showConfirmModal(title, message) {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirm-modal');
        const titleEl = document.getElementById('modal-title');
        const messageEl = document.getElementById('modal-message');
        const btnCancel = document.getElementById('modal-cancel');
        const btnConfirm = document.getElementById('modal-confirm');

        titleEl.textContent = title;
        messageEl.textContent = message;
        modal.classList.add('active');

        const cleanup = (result) => {
            modal.classList.remove('active');
            btnConfirm.onclick = null;
            btnCancel.onclick = null;
            resolve(result);
        };

        btnConfirm.onclick = () => cleanup(true);
        btnCancel.onclick = () => cleanup(false);
        modal.onclick = (e) => { if (e.target === modal) cleanup(false); };
    });
}

function showAlertModal(title, message, allowRetry = false) {
    showAlertModal._dismiss?.(false);
    return new Promise(resolve => {
        const modal = document.getElementById('alert-modal');
        const titleEl = document.getElementById('alert-modal-title');
        const messageEl = document.getElementById('alert-modal-message');
        const btnOk = document.getElementById('alert-modal-ok');
        const btnRetry = document.getElementById('alert-modal-retry');
        titleEl.textContent = title;
        messageEl.textContent = message;
        modal.classList.add('active');
        const cleanup = (retry = false) => {
            if (showAlertModal._dismiss !== cleanup) return;
            showAlertModal._dismiss = null;
            modal.classList.remove('active');
            btnOk.onclick = null;
            if (btnRetry) {
                btnRetry.onclick = null;
                btnRetry.hidden = true;
            }
            resolve(retry);
        };
        showAlertModal._dismiss = cleanup;
        btnOk.onclick = () => cleanup();
        if (btnRetry) {
            btnRetry.hidden = !allowRetry;
            btnRetry.textContent = typeof allowRetry === 'string' ? allowRetry : 'RETRY';
            btnRetry.onclick = allowRetry ? () => cleanup(true) : null;
        }
        btnOk.focus?.({ preventScroll: true });
    });
}

const toggleBookmarkClearBtn = () => {
    if (dom.bookmarkFilterInput.value) {
        dom.bookmarkClearBtn.style.opacity = '1';
        dom.bookmarkClearBtn.style.pointerEvents = 'auto';
    } else {
        dom.bookmarkClearBtn.style.opacity = '0';
        dom.bookmarkClearBtn.style.pointerEvents = 'none';
    }
}

function filterSearchNodes(root, selector, text) {
    const query = String(text || '').toLowerCase();
    for (const node of root.querySelectorAll(selector)) {
        const display = !query || (node.dataset.search || '').includes(query) ? '' : 'none';
        if (node.style.display !== display) node.style.display = display;
    }
}

const applyBookmarkFilter = () => {
    filterSearchNodes(dom.bookmarksList, '.bookmark-item', bookmarkFilterText);
};

dom.btnSearchBookmarks.addEventListener('click', () => {
    dom.bookmarkSearchWrapper.classList.toggle('visible');
    if (dom.bookmarkSearchWrapper.classList.contains('visible')) {
        dom.bookmarkFilterInput.focus();
    } else {
        dom.bookmarkFilterInput.value = '';
        bookmarkFilterText = '';
        applyBookmarkFilter();
        toggleBookmarkClearBtn();
    }
});

dom.bookmarkFilterInput.addEventListener('input', (e) => {
    bookmarkFilterText = e.target.value;
    toggleBookmarkClearBtn();
    applyBookmarkFilter();
});

dom.bookmarkClearBtn.addEventListener('click', () => {
    dom.bookmarkFilterInput.value = '';
    bookmarkFilterText = '';
    toggleBookmarkClearBtn();
    applyBookmarkFilter();
    dom.bookmarkFilterInput.focus();
});

function renderBookmarks() {
    const oldRects = new Map();
    Array.from(dom.bookmarksList.children).forEach(child => {
        if (child.dataset.id) {
            oldRects.set(child.dataset.id, child.getBoundingClientRect().top);
        }
    });

    dom.bookmarksList.innerHTML = '';
    bookmarks.sort((a, b) => b.lastAccessed - a.lastAccessed).forEach(bk => {
        const el = document.createElement('div');
        el.className = 'bookmark-item';
        el.dataset.id = bk.id;
        el.dataset.search = bk.title.toLowerCase();
        el.innerHTML = `
            <div style="position:relative;">
                <img class="bookmark-thumb">
                <button class="btn-delete-bookmark" style="position:absolute; top:5px; right:5px; padding:4px; background:rgba(0,0,0,0.6); border:none; border-radius:50%; min-width:auto;">
                    <svg viewBox="0 0 24 24" width="14" height="14" stroke="#ef4444" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
            <div class="bookmark-title">${escapeHtml(bk.title)}</div>
            <div class="bookmark-meta"></div>
        `;
        const image = el.querySelector('.bookmark-thumb');
        if (typeof bk.thumbnail === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/i.test(bk.thumbnail)) {
            image.src = bk.thumbnail;
        } else {
            image.remove();
        }
        const page = Number.isInteger(bk.state?.currentIndex) ? Math.max(0, bk.state.currentIndex) + 1 : 1;
        const pageCount = Array.isArray(bk.state?.fileNames) ? bk.state.fileNames.length : 0;
        el.querySelector('.bookmark-meta').textContent = `Page ${page} / ${pageCount} • ${String(bk.state?.layoutMode || 'SINGLE')}`;
        el.addEventListener('click', async (e) => {
            if (e.target.closest('.btn-delete-bookmark')) {
                e.stopPropagation();
                const confirmed = await showConfirmModal('DELETE BOOKMARK', `Remove "${bk.title}"?`);
                if (!confirmed) return;

                bookmarks = bookmarks.filter(b => b.id !== bk.id);
                try {
                    await deleteBookmarkFromDB(bk.id);
                } catch (err) { console.error(err); }
                renderBookmarks();
            } else {
                await restoreBookmark(bk.id);
            }
        });
        dom.bookmarksList.appendChild(el);
    });

    applyBookmarkFilter();
    if (oldRects.size > 0) {
        Array.from(dom.bookmarksList.children).forEach(child => {
            const id = child.dataset.id;
            const oldTop = oldRects.get(id);
            if (oldTop !== undefined) {
                const newTop = child.getBoundingClientRect().top;
                const deltaY = oldTop - newTop;
                if (deltaY !== 0) {
                    child.style.transform = `translateY(${deltaY}px)`;
                    child.style.transition = 'none';
                    requestAnimationFrame(() => {
                        child.style.transform = '';
                        child.style.transition = 'transform 0.4s cubic-bezier(0.25, 1, 0.5, 1), background 0.2s';
                    });
                }
            }
        });
    }
}

async function restoreBookmark(id) {
    const bk = bookmarks.find(b => b.id === id);
    if (!bk) return;
    const bookmarkTarget = bk.state.dirStack?.[bk.state.dirStack.length - 1];
    const isRemoteBookmark = !!bookmarkTarget?.isJellyfin;
    const restoreGeneration = isRemoteBookmark ? beginLocalMediaSelection() : directoryScanGeneration;

    bk.lastAccessed = Date.now();
    try {
        await updateStoredBookmark(id, { lastAccessed: bk.lastAccessed });
    } catch (err) { console.error(err); }

    if (!bookmarks.includes(bk) || restoreGeneration !== directoryScanGeneration) return;
    renderBookmarks();
    dom.bookmarksList.scrollTo({ top: 0, behavior: 'smooth' });

    dom.bookmarksList.style.pointerEvents = 'none';
    await new Promise(resolve => setTimeout(resolve, 350));
    dom.bookmarksList.style.pointerEvents = 'auto';
    if (!bookmarks.includes(bk) || restoreGeneration !== directoryScanGeneration) return;

    let restoredFiles = [];
    let verifiedLocal = false;
    const currentFolder = dirStack[dirStack.length - 1];
    const sameSource = isRemoteBookmark ?
        currentFolder?.isJellyfin && currentFolder.id === bookmarkTarget.id &&
        !!jellyfinConfig.accessToken && files.every(file => file.isJellyfin &&
            file.serverUrl === jellyfinConfig.serverUrl && file.accessToken === jellyfinConfig.accessToken) :
        !currentFolder?.isJellyfin;

    if (!isRemoteBookmark && currentFolder?.handle && bookmarkTarget?.handle) {
        try {
            verifiedLocal = await currentFolder.handle.isSameEntry(bookmarkTarget.handle);
        } catch (_) { }
    }

    if (currentTitle === bk.title && sameSource && (!bookmarkTarget?.handle || verifiedLocal)) {
        const nameMap = new Map();
        files.forEach(f => nameMap.set(f.name, f));

        bk.state.fileNames.forEach(name => {
            if (nameMap.has(name)) restoredFiles.push(nameMap.get(name));
        });
    }

    if (restoredFiles.length === 0) {
        let autoRestored = false;

        if (bk.state.dirStack && bk.state.dirStack.length > 0) {
            const target = bk.state.dirStack[bk.state.dirStack.length - 1];
            try {
                if (target.isJellyfin) {
                    if (!jellyfinConfig.accessToken) {
                        pendingBookmarkRestoreId = id;
                        closeAllPanels();
                        switchToIdle();
                        void showJellyfinLogin(true);
                        return;
                    }
                    const { serverUrl, accessToken, userId } = jellyfinConfig;
                    let url = `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?Fields=MediaSources,Path&SortBy=SortName`;
                    if (target.id) url += `&ParentId=${encodeURIComponent(target.id)}`;

                    const result = await fetchJellyfinBookmarkItems(url, accessToken, restoreGeneration);
                    if (!result || restoreGeneration !== directoryScanGeneration ||
                        accessToken !== jellyfinConfig.accessToken || serverUrl !== jellyfinConfig.serverUrl) return;
                    const { response: res, data } = result;
                    if (res.ok && Array.isArray(data?.Items)) {
                        const newFolders = [];
                        const newFiles = [];
                        data.Items.forEach(item => {
                            if (item.IsFolder) {
                                newFolders.push({ name: item.Name, isJellyfin: true, id: item.Id });
                            } else if (item.MediaType === 'Video' || item.MediaType === 'Photo') {
                                let mimeType = item.MediaType === 'Video' ? 'video/mp4' : jellyfinPhotoMime(item);
                                let ext = item.MediaType === 'Video' ? '.mp4' : '.jpg';
                                let hasExt = /\.[a-z0-9]+$/i.test(item.Name);
                                newFiles.push({
                                    name: hasExt ? item.Name : item.Name + ext,
                                    _baseName: item.Name,
                                    type: mimeType, size: 0, isJellyfin: true, id: item.Id, mediaSourceId: item.MediaSources?.[0]?.Id || item.Id, serverUrl: serverUrl, accessToken: accessToken
                                });
                            }
                        });
                        const newFilesSorted = newFiles.sort(fileSortFn);
                        const newNameMap = new Map();
                        newFilesSorted.forEach(f => newNameMap.set(f._baseName, f));

                        bk.state.fileNames.forEach(name => {
                            const baseName = name.replace(/\.[^/.]+$/, "");
                            if (newNameMap.has(baseName)) {
                                restoredFiles.push(newNameMap.get(baseName));
                            }
                        });

                        if (restoredFiles.length > 0) {
                            autoRestored = true;
                            currentFolders = newFolders;
                            dirStack = bk.state.dirStack.map(entry => ({ ...entry }));
                        } else {
                            throw new Error('The bookmarked media is no longer present in this Jellyfin folder.');
                        }
                    } else if (res.status === 401) {
                        clearSavedJellyfinSession(accessToken);
                        jellyfinConfig.accessToken = '';
                        try { localStorage.removeItem('shoga-jf-token'); } catch (_) { }
                        pendingBookmarkRestoreId = id;
                        closeAllPanels();
                        switchToIdle();
                        showJellyfinLogin();
                        return;
                    } else {
                        throw jellyfinHttpError(res, 'bookmark listing');
                    }
                } else if (await verifyPermission(target.handle)) {
                    const fileList = [];
                    const folderList = [];
                    const fileEntries = [];
                    for await (const entry of target.handle.values()) {
                        if (entry.kind === 'file') {
                            fileEntries.push(entry);
                        } else if (entry.kind === 'directory') {
                            folderList.push(entry);
                        }
                    }
                    const CHUNK_SIZE = 100;
                    for (let i = 0; i < fileEntries.length; i += CHUNK_SIZE) {
                        const chunk = fileEntries.slice(i, i + CHUNK_SIZE);
                        const files = await Promise.all(chunk.map(async (entry) => {
                            try {
                                if (/\.(txt|json|xml|html|css|js|md|csv|zip|rar|7z|mp3|wav)$/i.test(entry.name)) return null;
                                const file = await entry.getFile();
                                if (isSupportedMediaFile(file)) return file;
                            } catch (err) { }
                            return null;
                        }));
                        fileList.push(...files.filter(f => f !== null));
                    }
                    const newFiles = fileList.sort(fileSortFn);
                    const newNameMap = new Map();
                    newFiles.forEach(f => newNameMap.set(f.name, f));
                    bk.state.fileNames.forEach(name => {
                        if (newNameMap.has(name)) restoredFiles.push(newNameMap.get(name));
                    });
                    if (restoredFiles.length > 0) {
                        autoRestored = true;
                        currentFolders = folderList;
                        dirStack = bk.state.dirStack;
                        verifiedLocal = true;
                    }
                }
            } catch (error) {
                if (isRemoteBookmark) {
                    if (restoreGeneration !== directoryScanGeneration) return;
                    const message = error?.name === 'AbortError' ? 'The bookmark request timed out. Retry when the server is ready.' :
                        error instanceof TypeError ? 'The Jellyfin library could not be reached. Check the connection.' :
                        (error?.message || 'Unable to restore the Jellyfin bookmark.');
                    const retry = await showAlertModal('JELLYFIN CONNECTION', message, true);
                    if (retry && restoreGeneration === directoryScanGeneration) void restoreBookmark(id);
                    return;
                }
            }
        }

        if (isRemoteBookmark && !autoRestored) return;
        if (!autoRestored && window.showDirectoryPicker) {
            const handles = await loadDirHandles();
            const matchedItem = handles.find(h => h.name === bk.title);
            if (matchedItem) {
                if (await verifyPermission(matchedItem.handle)) {
                    const fileList = [];
                    const folderList = [];
                    const fileEntries = [];
                    for await (const entry of matchedItem.handle.values()) {
                        if (entry.kind === 'file') {
                            fileEntries.push(entry);
                        } else if (entry.kind === 'directory') {
                            folderList.push(entry);
                        }
                    }
                    const CHUNK_SIZE = 100;
                    for (let i = 0; i < fileEntries.length; i += CHUNK_SIZE) {
                        const chunk = fileEntries.slice(i, i + CHUNK_SIZE);
                        const files = await Promise.all(chunk.map(async (entry) => {
                            try {
                                if (/\.(txt|json|xml|html|css|js|md|csv|zip|rar|7z|mp3|wav)$/i.test(entry.name)) return null;
                                const file = await entry.getFile();
                                if (isSupportedMediaFile(file)) return file;
                            } catch (err) { }
                            return null;
                        }));
                        fileList.push(...files.filter(f => f !== null));
                    }
                    const newFiles = fileList.sort(fileSortFn);
                    const newNameMap = new Map();
                    newFiles.forEach(f => newNameMap.set(f.name, f));
                    bk.state.fileNames.forEach(name => {
                        if (newNameMap.has(name)) restoredFiles.push(newNameMap.get(name));
                    });
                    if (restoredFiles.length > 0) {
                        autoRestored = true;
                        currentFolders = folderList;
                        dirStack = [{ handle: matchedItem.handle, name: matchedItem.name }];
                    }
                }
            }
        }

        if (!autoRestored) {
            if (files.length > 0) {
                restoredFiles = files;
            } else {
                pendingBookmarkRestoreId = id;
                const idleTitle = dom.idleScreen.querySelector('h1');
                const idleDesc = dom.idleScreen.querySelector('p');
                if (idleTitle) idleTitle.textContent = 'RESTORE BOOKMARK';
                if (idleDesc) idleDesc.textContent = `Please select the folder:[ ${bk.title} ]`;
                closeAllPanels();
                switchToIdle();

                const selectFolder = await showAlertModal('RESTORE BOOKMARK',
                    'Choose the original folder to restore this bookmark.', 'SELECT DIRECTORY');
                if (pendingBookmarkRestoreId !== id) return;
                if (!selectFolder) {
                    pendingBookmarkRestoreId = null;
                    return;
                }
                if (typeof window.showDirectoryPicker === 'function') void handleDirectoryPicker();
                else dom.fallbackInputDir.click();
                return;
            }
        }
    }

    if (!bookmarks.includes(bk) || restoreGeneration !== directoryScanGeneration) return;
    if (restoredFiles.length === 0) {
        pendingBookmarkRestoreId = null;
        switchToIdle();
        return;
    }

    pendingBookmarkRestoreId = null;
    destroyAllHls();

    clearThumbnailPreviews();
    clearMediaCaches();

    resetLightweightPreloadState();

    files = restoredFiles;
    currentTitle = bk.state.title;
    document.title = currentTitle;

    const targetName = bk.state.currentFileName;
    const foundIndex = files.findIndex(f => f.name === targetName);
    currentIndex = foundIndex !== -1 ? foundIndex : bk.state.currentIndex;
    if (currentIndex >= files.length) currentIndex = Math.max(0, files.length - 1);

    const savedMode = bk.state.layoutMode || 'SINGLE';
    if (files[currentIndex] && isVideoFile(files[currentIndex])) {
        videoLayoutMode = savedMode;
    } else {
        imageLayoutMode = savedMode;
    }
    readDir = bk.state.readDir;
    fitMode = bk.state.fitMode;
    firstPageCover = bk.state.firstPageCover;

    isGridRendered = false;

    document.querySelectorAll('#mode-single, #mode-spread').forEach(b => b.classList.remove('active'));
    document.getElementById(getCurrentLayoutMode() === 'SINGLE' ? 'mode-single' : 'mode-spread').classList.add('active');

    if (getCurrentLayoutMode() === 'SPREAD') dom.coverSettingGroup.classList.add('visible');
    else dom.coverSettingGroup.classList.remove('visible');

    document.querySelectorAll('#cover-inline, #cover-isolated').forEach(b => b.classList.remove('active'));
    document.getElementById(firstPageCover ? 'cover-isolated' : 'cover-inline').classList.add('active');

    document.querySelectorAll('#dir-ltr, #dir-rtl').forEach(b => b.classList.remove('active'));
    document.getElementById(readDir === 'LTR' ? 'dir-ltr' : 'dir-rtl').classList.add('active');

    document.querySelectorAll('#fit-auto, #fit-contain, #fit-width, #fit-height, #fit-original').forEach(b => b.classList.remove('active'));
    document.getElementById('fit-' + fitMode.toLowerCase()).classList.add('active');

    closeAllPanels();
    if (files.length > 0) dom.idleScreen.style.display = 'none';
    switchToViewer();
    const sameSequence = bk.state.currentFileName === files[currentIndex]?.name &&
        bk.state.fileNames.length === files.length &&
        bk.state.fileNames.every((name, index) => name === files[index]?.name);
    if (sameSequence && restoreGeneration === directoryScanGeneration && bookmarks.includes(bk)) {
        const group = getSpreadGroup(currentIndex).map(index => files[index]);
        void refreshRestoredBookmarkThumbnail(bk, group, verifiedLocal, restoreGeneration);
    }
}

let pendingBookmarkAdd = null;
let clearingBookmarks = false;

dom.btnAddBookmark.addEventListener('click', async () => {
    if (files.length === 0 || viewMode !== 'VIEWER' || pendingBookmarkAdd || clearingBookmarks) return;

    const group = getSpreadGroup(currentIndex).map(index => files[index]);
    const state = {
        fileNames: files.map(file => file.name),
        currentIndex,
        currentFileName: files[currentIndex]?.name || null,
        layoutMode: getCurrentLayoutMode(),
        readDir,
        fitMode,
        firstPageCover,
        title: currentTitle,
        dirStack: dirStack.map(({ handle, name, isJellyfin, id }) => ({ handle, name, isJellyfin, id })),
        thumbnailSource: bookmarkRemoteIdentity(group),
    };
    let id = Date.now();
    while (bookmarks.some(bk => bk.id === id)) id++;
    const bk = { id, title: state.title, state, thumbnail: null, lastAccessed: id };
    const frameForFile = file => Array.from(dom.viewerContent.querySelectorAll('video.shoga-main-media:not(.crossfade-clone)'))
        .find(video => video._shogaReadyVideoFile === file && files[Number(video.dataset.fileIndex)] === file);

    dom.btnAddBookmark.style.opacity = '0.5';
    dom.btnAddBookmark.textContent = '...';
    pendingBookmarkAdd = (async () => {
        const thumbnail = await captureThumbnail(group, state.readDir, frameForFile);
        if (clearingBookmarks) return;
        if (thumbnail && (!state.thumbnailSource || bookmarkRemoteIdentity(group))) {
            bk.thumbnail = thumbnail;
            bk.thumbnailQuality = 'high';
        }
        await saveBookmarkToDB(bk);
        bookmarks.push(bk);
        renderBookmarks();
    })();
    try {
        await pendingBookmarkAdd;
    } catch (error) {
        console.error(error);
        void showAlertModal('BOOKMARK', 'The bookmark could not be saved. Try adding it again.');
    } finally {
        pendingBookmarkAdd = null;
        dom.btnAddBookmark.style.opacity = '1';
        dom.btnAddBookmark.textContent = '+ ADD';
    }
});

dom.btnClearBookmarks.addEventListener('click', async () => {
    const confirmed = await showConfirmModal('DELETE ALL BOOKMARKS', 'Are you sure you want to permanently clear all items?');
    if (!confirmed || clearingBookmarks) return;
    clearingBookmarks = true;
    try {
        await pendingBookmarkAdd?.catch(() => {});
        const removed = bookmarks.splice(0);
        for (const bk of removed) {
            try {
                await deleteBookmarkFromDB(bk.id);
            } catch (error) {
                bookmarks.push(bk);
                console.error(error);
            }
        }
        renderBookmarks();
    } finally {
        clearingBookmarks = false;
    }
});

function destroyAllHls() {
    document.querySelectorAll('video').forEach(v => {
        if (v.hlsInstance) {
            v.hlsInstance.destroy();
            delete v.hlsInstance;
        }
        v.removeAttribute('src');
        v.load();
    });
}

function getRenderableOriginalUrl(mediaEl) {
    if (mediaEl?.dataset?.adaptiveBlobUrl) return mediaEl.dataset.adaptiveBlobUrl;
    if (mediaEl?.dataset?.jellyfinBlobUrl) return mediaEl.dataset.jellyfinBlobUrl;
    const file = files[Number(mediaEl?.dataset?.fileIndex)];
    if (file?.isJellyfin && !isVideoFileLike(file)) return null;
    return mediaEl?.dataset?.originalUrl || null;
}

function getFileUrl(index) {
    if (index < 0 || index >= files.length) return null;
    const file = files[index];

    if (file.isJellyfin) {
        if (isVideoFileLike(file)) {
            const mem = navigator.deviceMemory || 4;
            const cores = navigator.hardwareConcurrency || 4;

            let maxVideoBitrate = 40000000;
            let maxWidth = 3840;
            let maxFramerate = 60;

            if (mem <= 2 || cores <= 2) {
                maxVideoBitrate = 4000000;
                maxWidth = 1280;
                maxFramerate = 30;
            } else if (mem <= 4) {
                maxVideoBitrate = 8000000;
                maxWidth = 1920;
                maxFramerate = 30;
            }

            let targetVideoBitrate = maxVideoBitrate;
            let targetAudioBitrate = 320000;

            if (navigator.connection && navigator.connection.downlink) {
                const estimatedBps = navigator.connection.downlink * 1000000 * 0.8;
                targetVideoBitrate = Math.max(2000000, Math.min(maxVideoBitrate, Math.round(estimatedBps)));
                if (targetVideoBitrate < 5000000) targetAudioBitrate = 128000;
            }

            if (!file.playSessionId) {
                const uniqueStr = Math.random().toString(36).substr(2, 9);
                file.playSessionId = `shoga-ps-${uniqueStr}`;
                file.deviceId = `shoga-dev-${uniqueStr}`;
            }

            return `${file.serverUrl}/Videos/${file.id}/master.m3u8?DeviceId=${file.deviceId}&PlaySessionId=${file.playSessionId}&MediaSourceId=${encodeURIComponent(file.mediaSourceId || file.id)}&VideoCodec=h264&AudioCodec=aac&RequireAvc=true&VideoBitDepth=8&VideoBitrate=${targetVideoBitrate}&AudioBitrate=${targetAudioBitrate}&MaxWidth=${maxWidth}&MaxFramerate=${maxFramerate}`;
        } else {
            const targetWidth = isLowEndHardware ? 1920 : 3840;
            return jellyfinImageUrl(file, targetWidth);
        }
    }

    if (urlCache.has(index)) {
        const url = urlCache.get(index);
        urlCache.delete(index);
        urlCache.set(index, url);
        return url;
    }
    const url = URL.createObjectURL(file);
    urlCache.set(index, url);
    if (urlCache.size > 128) {
        const queued = new Set(lightweightPreloadQueue);
        const liveUrls = collectLiveMediaBlobUrls();
        for (const [key, candidate] of urlCache) {
            if (Math.abs(key - currentIndex) > 16 && !queued.has(key) && key !== activeLightweightIndex &&
                !isMediaObjectUrlInUse(candidate, liveUrls)) {
                deleteCachedUrl(key, liveUrls);
                break;
            }
        }
    }
    return url;
}

setTimeout(() => { if (viewMode === 'IDLE') dom.body.classList.remove('ui-hidden'); }, 100);

dom.btnOpenMain.addEventListener('click', (e) => {
    e.stopPropagation();
    pendingBookmarkRestoreId = null;
    const isActive = dom.openDropdown.classList.contains('active');
    closeAllPanels();
    if (!isActive) {
        dom.openDropdown.classList.add('active');
        dom.btnOpenMain.setAttribute('aria-expanded', 'true');
    }
});

async function saveCurrentImage() {
    if (files.length === 0 || viewMode !== 'VIEWER') return;

    const indices = getSpreadGroup(currentIndex);
    const mediaEls = Array.from(dom.viewerContent.querySelectorAll('.shoga-main-media:not(.crossfade-clone)'));

    for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        const originalFile = files[idx];
        let blobToSave = originalFile;
        let fileName = originalFile.name;
        let baseName = fileName.substring(0, fileName.lastIndexOf('.')) || fileName;
        let ext = fileName.includes('.') ? fileName.substring(fileName.lastIndexOf('.')) : '';

        if (originalFile.isJellyfin) {
            try {
                if (isVideoFileLike(originalFile)) {
                    console.warn('[Jellyfin save] Direct video saving is not supported by the image saver.');
                    continue;
                }
                blobToSave = await jellyfinImageBlob(originalFile, isLowEndHardware ? 1920 : 3840);
            } catch (e) { continue; }
        }

        const mediaEl = mediaEls.find(el => parseInt(el.dataset.fileIndex) === idx);

        if (mediaEl && mediaEl.tagName.toLowerCase() === 'IMG' && mediaEl.dataset.upscaleAppliedTier && upscaleCache.has(mediaEl.dataset.upscaleAppliedTier)) {
            const cacheKey = mediaEl.dataset.upscaleAppliedTier;
            const cachedUrl = upscaleCache.get(cacheKey);

            if (cachedUrl !== 'error' && cachedUrl !== 'skipped' && cachedUrl !== 'processing' && cachedUrl.startsWith('blob:')) {
                try {
                    const resp = await fetch(cachedUrl);
                    blobToSave = await resp.blob();
                    ext = (blobToSave.type === 'image/png') ? '.png' : '.jpg';

                    let modeName = '';
                    if (cacheKey.includes('_FSR_')) modeName = 'FSR_ShogaPlus';
                    else if (cacheKey.includes('_ANIME4K_')) modeName = 'Anime4K';
                    else if (cacheKey.includes('_XBRZ_')) modeName = 'xBRZ';
                    else if (cacheKey.includes('_ADPTV_SHOGA_')) modeName = 'Adptv_ShogaPlus';

                    let ratioMatch = cacheKey.match(/_([\d\.]+)$/);
                    let ratioSuffix = ratioMatch ? `_${ratioMatch[1]}x` : '';

                    if (modeName) {
                        fileName = `${baseName}_${modeName}${ratioSuffix}${ext}`;
                    }
                } catch (e) { }
            }
        }

        const link = document.createElement('a');
        link.href = URL.createObjectURL(blobToSave);
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);

        if (indices.length > 1) {
            await new Promise(r => setTimeout(r, 500));
        }
    }
}

dom.btnSave.addEventListener('click', (e) => {
    e.stopPropagation();
    saveCurrentImage();
});

dom.btnHome.addEventListener('click', () => {
    beginLocalMediaSelection();
    jellyfinFolderSnapshots.clear();
    pendingBookmarkRestoreId = null;
    dom.openDropdown.classList.remove('active');
    destroyAllHls();
    currentFolders = [];
    dirStack = [];
    currentIndex = 0;

    clearThumbnailPreviews();
    clearMediaCaches();

    resetLightweightPreloadState();

    currentTitle = 'Shoga Viewer';
    document.title = currentTitle;
    resetGridThumbnailObservation();
    dom.gridArea.replaceChildren();
    clearViewerMediaSlots();
    isGridRendered = false;
    switchToIdle();
});

dom.btnOpenFiles.addEventListener('click', () => {
    beginLocalMediaSelection();
    dom.openDropdown.classList.remove('active');
    dom.fallbackInputFiles.click();
});

let directoryScanGeneration = 0;
function beginLocalMediaSelection() {
    cancelGridGesture();
    const generation = ++directoryScanGeneration;
    cancelJellyfinFolderLoad();
    hideLoading();
    return generation;
}

async function processDirectoryHandle(handle, titleOverride = null, gridScrollTop = 0, rootSelection = false) {
    const scanGeneration = ++directoryScanGeneration;
    cancelJellyfinFolderLoad();
    showLoading('SCANNING DIRECTORY', 'Preparing...');
    let failure = null;
    try {
        const fileList = [];
        const newFolders = [];
        const fileEntries = [];
        for await (const entry of handle.values()) {
            if (scanGeneration !== directoryScanGeneration) return;
            if (entry.kind === 'file') fileEntries.push(entry);
            else if (entry.kind === 'directory') newFolders.push(entry);
        }

        const CHUNK_SIZE = 100;
        const totalFiles = fileEntries.length;
        let processedCount = 0;
        for (let i = 0; i < totalFiles; i += CHUNK_SIZE) {
            if (scanGeneration !== directoryScanGeneration) return;
            const chunk = fileEntries.slice(i, i + CHUNK_SIZE);
            const openedFiles = await Promise.all(chunk.map(async entry => {
                try {
                    if (/\.(txt|json|xml|html|css|js|md|csv|zip|rar|7z|mp3|wav)$/i.test(entry.name)) return null;
                    const file = await entry.getFile();
                    return isSupportedMediaFile(file) ? file : null;
                } catch (error) {
                    return null;
                }
            }));
            if (scanGeneration !== directoryScanGeneration) return;
            fileList.push(...openedFiles.filter(file => file !== null));
            processedCount += chunk.length;
            const percent = totalFiles ? Math.round((processedCount / totalFiles) * 100) : 0;
            updateLoading(processedCount + ' / ' + totalFiles + ' (' + percent + '%)');
        }
        if (scanGeneration !== directoryScanGeneration) return;
        if (rootSelection) dirStack = [{ handle, name: handle.name }];
        currentFolders = newFolders;
        processFileList(fileList, titleOverride || handle.name, gridScrollTop, true);
        return true;
    } catch (error) {
        if (scanGeneration === directoryScanGeneration) failure = error;
    } finally {
        if (scanGeneration === directoryScanGeneration) hideLoading();
    }
    if (failure && scanGeneration === directoryScanGeneration) {
        console.warn('[Directory scan]', failure?.name || 'Error');
        void showAlertModal('DIRECTORY ACCESS', 'Unable to read the selected directory. Check its permissions or try another folder.');
    }
    return false;
}

async function handleDirectoryPicker() {
    if (handleDirectoryPicker.active) {
        if (handleDirectoryPicker.active.generation !== directoryScanGeneration) {
            void showAlertModal('DIRECTORY PICKER', 'The previous system folder chooser is still pending. Close it before opening another one.');
        }
        return;
    }
    const pickerGeneration = beginLocalMediaSelection();
    const request = { generation: pickerGeneration };
    handleDirectoryPicker.active = request;
    const isCurrent = () => pickerGeneration === directoryScanGeneration;
    showLoading('OPENING DIRECTORY PICKER', 'Waiting for the system folder chooser…', () => {
        if (!isCurrent()) return;
        ++directoryScanGeneration;
        pendingBookmarkRestoreId = null;
        hideLoading();
    });
    const slowTimer = setTimeout(() => {
        if (isCurrent()) updateLoading('The system folder chooser is still opening…');
    }, 2500);
    let handle;
    let failure;
    try {
        handle = await window.showDirectoryPicker();
    } catch (error) {
        failure = error;
    } finally {
        clearTimeout(slowTimer);
        if (handleDirectoryPicker.active === request) handleDirectoryPicker.active = null;
        if (isCurrent()) hideLoading();
    }
    if (!isCurrent()) return;
    if (failure || !handle) {
        pendingBookmarkRestoreId = null;
        if (failure && failure.name !== 'AbortError') {
            console.warn('[Directory picker]', failure.name || 'Error');
            const alternate = await showAlertModal('DIRECTORY PICKER',
                'The system folder chooser could not open. Use the alternate picker to open supported files from a folder, without subfolder navigation.', 'USE ALTERNATE PICKER');
            if (alternate && isCurrent()) dom.fallbackInputDir.click();
        }
        return;
    }
    if (await processDirectoryHandle(handle, null, 0, true)) {
        void Promise.resolve().then(() => saveDirHandle(handle)).then(() => renderRecents()).catch(() => {});
    }
}

dom.btnOpenDir.addEventListener('click', () => {
    dom.openDropdown.classList.remove('active');
    if (typeof window.showDirectoryPicker === 'function') {
        void handleDirectoryPicker();
    } else {
        beginLocalMediaSelection();
        dom.fallbackInputDir.click();
    }
});

let jellyfinConfig = { serverUrl: '', accessToken: '', userId: '' };

const JELLYFIN_LOGIN_HINT_KEY = 'shoga-jf-login-hint';
const JELLYFIN_AUTO_LOGIN_KEY = 'shoga-jf-auto-login';
const JELLYFIN_SAVED_SESSION_KEY = 'shoga-jf-session-v1';
let jellyfinCredentialGeneration = 0;
let activeJellyfinCredentialLookup = null;
let jellyfinAutoLoginEnabled = false;
let jellyfinAutoSubmitting = false;
let jellyfinAutoLoginRequested = false;
let jellyfinLogoutPending = false;

try { jellyfinAutoLoginEnabled = localStorage.getItem(JELLYFIN_AUTO_LOGIN_KEY) === 'true'; } catch (_) { }

function cancelJellyfinCredentialLookup() {
    ++jellyfinCredentialGeneration;
    activeJellyfinCredentialLookup?.abort();
    activeJellyfinCredentialLookup = null;
    if (dom.btnJfConnect?.textContent === 'CHECKING...') dom.btnJfConnect.textContent = 'CONNECT';
}

function setJellyfinAutoLogin(enabled) {
    jellyfinAutoLoginEnabled = !!enabled;
    if (!jellyfinAutoLoginEnabled) {
        jellyfinAutoLoginRequested = false;
        cancelJellyfinCredentialLookup();
        clearSavedJellyfinSession();
    }
    try { localStorage.setItem(JELLYFIN_AUTO_LOGIN_KEY, String(jellyfinAutoLoginEnabled)); } catch (_) { }
    dom.jfAutoLogin?.setAttribute('aria-checked', String(jellyfinAutoLoginEnabled));
}

function normalizeJellyfinLoginUrl(rawUrl) {
    try {
        const parsed = new URL(String(rawUrl || '').trim());
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
            parsed.search || parsed.hash) return '';
        return parsed.href.replace(/\/+$/, '');
    } catch (_) {
        return '';
    }
}

function jellyfinCredentialName(serverUrl) {
    return 'Shoga Viewer — ' + serverUrl;
}

function jellyfinCredentialId(serverUrl, username) {
    return 'shoga-jellyfin:' + encodeURIComponent(serverUrl) + ':' + encodeURIComponent(username);
}

function isMatchingJellyfinCredential(credential, hint) {
    return credential?.type === 'password' && typeof credential.password === 'string' && !!credential.password &&
        (credential.id === jellyfinCredentialId(hint.serverUrl, hint.username) ||
            (credential.id === hint.username && credential.name === jellyfinCredentialName(hint.serverUrl)));
}

function readJellyfinLoginHint() {
    try {
        const hint = JSON.parse(localStorage.getItem(JELLYFIN_LOGIN_HINT_KEY) || 'null');
        if (hint && typeof hint.username === 'string' && hint.username &&
            typeof hint.serverUrl === 'string' && normalizeJellyfinLoginUrl(hint.serverUrl) === hint.serverUrl) {
            return { serverUrl: hint.serverUrl, username: hint.username };
        }
    } catch (_) { }
    return null;
}

function clearSavedJellyfinSession(accessToken = null) {
    try {
        if (accessToken !== null) {
            const saved = JSON.parse(localStorage.getItem(JELLYFIN_SAVED_SESSION_KEY) || 'null');
            if (saved?.accessToken !== accessToken) return;
        }
        localStorage.removeItem(JELLYFIN_SAVED_SESSION_KEY);
    } catch (_) { }
}

function isValidJellyfinSession(session) {
    return !!session && typeof session.serverUrl === 'string' &&
        normalizeJellyfinLoginUrl(session.serverUrl) === session.serverUrl &&
        typeof session.username === 'string' && !!session.username &&
        typeof session.userId === 'string' && !!session.userId &&
        typeof session.accessToken === 'string' && /^[A-Za-z0-9._~+\/=-]+$/.test(session.accessToken);
}

function rememberJellyfinSession(session, username) {
    if (!jellyfinAutoLoginEnabled) return false;
    const saved = { serverUrl: session.serverUrl, username, userId: session.userId, accessToken: session.accessToken };
    if (!isValidJellyfinSession(saved)) return false;
    try {
        if (localStorage.getItem(JELLYFIN_AUTO_LOGIN_KEY) !== 'true') return false;
        localStorage.setItem(JELLYFIN_SAVED_SESSION_KEY, JSON.stringify(saved));
        return true;
    } catch (_) { return false; }
}

function readSavedJellyfinSession(hint = readJellyfinLoginHint()) {
    if (!jellyfinAutoLoginEnabled || !hint) return null;
    try {
        if (localStorage.getItem(JELLYFIN_AUTO_LOGIN_KEY) !== 'true') return null;
        const saved = JSON.parse(localStorage.getItem(JELLYFIN_SAVED_SESSION_KEY) || 'null');
        if (!isValidJellyfinSession(saved) || saved.serverUrl !== hint.serverUrl ||
            saved.username !== hint.username) return null;
        return saved;
    } catch (_) { return null; }
}

function finishJellyfinLogin() {
    dom.jellyfinModal.classList.remove('active');
    dom.jfPass.value = '';
    if (pendingBookmarkRestoreId) {
        const bookmarkId = pendingBookmarkRestoreId;
        pendingBookmarkRestoreId = null;
        void restoreBookmark(bookmarkId);
    } else {
        void loadJellyfinFolder();
    }
}

function resumeSavedJellyfinSession(hint) {
    if (!hint || normalizeJellyfinLoginUrl(dom.jfUrl.value) !== hint.serverUrl) return false;
    const username = dom.jfUser.value.trim();
    if (username && username !== hint.username && username !== jellyfinCredentialId(hint.serverUrl, hint.username)) return false;
    const saved = readSavedJellyfinSession(hint);
    if (!saved) return false;
    cancelJellyfinCredentialLookup();
    jellyfinAutoLoginRequested = false;
    dom.jfUser.value = saved.username;
    lastJellyfinFormUrl = saved.serverUrl;
    lastJellyfinFormUser = saved.username;
    jellyfinConfig = { serverUrl: saved.serverUrl, accessToken: saved.accessToken, userId: saved.userId };
    finishJellyfinLogin();
    return true;
}

async function rememberJellyfinLogin(serverUrl, username, password, storePassword = true) {
    try {
        localStorage.setItem('shoga-jf-url', serverUrl);
        localStorage.setItem(JELLYFIN_LOGIN_HINT_KEY, JSON.stringify({ serverUrl, username }));
    } catch (_) { }
    if (!storePassword || typeof PasswordCredential !== 'function' || !navigator.credentials?.store || !password) return;
    try {
        await navigator.credentials.store(new PasswordCredential({
            id: jellyfinCredentialId(serverUrl, username), password, name: jellyfinCredentialName(serverUrl)
        }));
    } catch (_) {
    }
}

function initializeJellyfinLoginFields() {
    const hint = readJellyfinLoginHint();
    let savedUrl = '';
    try { savedUrl = localStorage.getItem('shoga-jf-url') || ''; } catch (_) { }
    if (savedUrl) dom.jfUrl.value = savedUrl;
    if (hint && normalizeJellyfinLoginUrl(dom.jfUrl.value) === hint.serverUrl && !dom.jfUser.value) {
        dom.jfUser.value = hint.username;
    }
}

function getJellyfinBrowserCredential(mediation, timeoutMs) {
    const controller = new AbortController();
    activeJellyfinCredentialLookup = controller;
    let timer;
    let settleCanceled;
    const canceled = new Promise(resolve => { settleCanceled = resolve; });
    const onAbort = () => settleCanceled(null);
    controller.signal.addEventListener('abort', onAbort, { once: true });
    let request;
    try {
        request = Promise.resolve(navigator.credentials.get({
            password: true, mediation, signal: controller.signal
        })).catch(() => null);
    } catch (_) {
        request = Promise.resolve(null);
    }
    timer = setTimeout(() => controller.abort(), timeoutMs);
    return Promise.race([request, canceled]).finally(() => {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', onAbort);
        if (activeJellyfinCredentialLookup === controller) activeJellyfinCredentialLookup = null;
    });
}

function isScopedJellyfinForm(hint = readJellyfinLoginHint()) {
    return !!hint && normalizeJellyfinLoginUrl(dom.jfUrl.value) === hint.serverUrl &&
        dom.jfUser.value === jellyfinCredentialId(hint.serverUrl, hint.username);
}

function hasNativeJellyfinAutofill() {
    try { return !!dom.jfPass.matches?.(':-webkit-autofill'); } catch (_) { return false; }
}

async function restoreJellyfinLogin(verifyFilled = false, allowMediation = false) {
    cancelJellyfinCredentialLookup();
    const generation = jellyfinCredentialGeneration;
    const hint = readJellyfinLoginHint();
    if (!hint || normalizeJellyfinLoginUrl(dom.jfUrl.value) !== hint.serverUrl) return false;
    const scopedId = jellyfinCredentialId(hint.serverUrl, hint.username);
    if (isScopedJellyfinForm(hint) && dom.jfPass.value) {
        dom.jfUser.value = hint.username;
        return true;
    }
    if (dom.jfUser.value && dom.jfUser.value !== scopedId && dom.jfUser.value.trim() !== hint.username) return false;
    if (!dom.jfUser.value) dom.jfUser.value = hint.username;
    const previousPassword = dom.jfPass.value;
    if ((previousPassword && !verifyFilled) || !navigator.credentials?.get) return false;
    const url = dom.jfUrl.value;
    const isCurrent = () => generation === jellyfinCredentialGeneration &&
        dom.jellyfinModal.classList.contains('active') && dom.jfUrl.value === url &&
        (dom.jfUser.value === scopedId || dom.jfUser.value.trim() === hint.username);
    const acceptNative = () => {
        if (!isCurrent() || !isScopedJellyfinForm(hint) || !dom.jfPass.value ||
            !hasNativeJellyfinAutofill()) return false;
        dom.jfUser.value = hint.username;
        return true;
    };
    const canMediate = allowMediation && jellyfinAutoLoginEnabled && !jellyfinLogoutPending;
    const immediateMediation = canMediate && navigator.userActivation?.isActive;
    let credential = await getJellyfinBrowserCredential(immediateMediation ? 'optional' : 'silent',
        immediateMediation ? 20000 : 3500);
    if (!isCurrent()) return false;
    if (acceptNative()) return true;
    if (!isMatchingJellyfinCredential(credential, hint) && canMediate && !immediateMediation &&
        jellyfinAutoLoginEnabled && !jellyfinLogoutPending && dom.jfPass.value === previousPassword) {
        credential = await getJellyfinBrowserCredential('optional', 20000);
    }
    if (acceptNative()) return true;
    if (!isCurrent() || !isMatchingJellyfinCredential(credential, hint) ||
        (dom.jfPass.value !== previousPassword && dom.jfPass.value !== credential.password) ||
        (previousPassword && previousPassword !== credential.password)) return false;
    dom.jfUser.value = hint.username;
    dom.jfPass.value = credential.password;
    return true;
}

function submitJellyfinLogin(automatic) {
    if (dom.btnJfConnect.disabled || activeJellyfinLoginController || jellyfinLogoutPending) return;
    const form = dom.btnJfConnect.form;
    jellyfinAutoSubmitting = automatic;
    try {
        if (typeof form?.requestSubmit === 'function') form.requestSubmit(dom.btnJfConnect);
        else dom.btnJfConnect.click();
    } finally {
        jellyfinAutoSubmitting = false;
    }
}

async function showJellyfinLogin(allowAutoLogin = false) {
    dom.jellyfinModal.classList.add('active');
    if (dom.jfError) dom.jfError.style.display = 'none';
    const hint = readJellyfinLoginHint();
    if (hint && !dom.jfUrl.value) dom.jfUrl.value = hint.serverUrl;
    const shouldAutoLogin = allowAutoLogin && jellyfinAutoLoginEnabled && !jellyfinLogoutPending;
    jellyfinAutoLoginRequested = shouldAutoLogin;
    if (shouldAutoLogin && !activeJellyfinLoginController && !dom.btnJfConnect.disabled &&
        resumeSavedJellyfinSession(hint)) return;
    const restoration = restoreJellyfinLogin(shouldAutoLogin, shouldAutoLogin);
    const generation = jellyfinCredentialGeneration;
    lastJellyfinFormUrl = normalizeJellyfinLoginUrl(dom.jfUrl.value);
    lastJellyfinFormUser = isScopedJellyfinForm(hint) ? hint.username : dom.jfUser.value.trim();
    if (shouldAutoLogin && hint && !dom.btnJfConnect.disabled && activeJellyfinCredentialLookup) {
        dom.btnJfConnect.textContent = 'CHECKING...';
    }
    const restored = await restoration;
    if (generation !== jellyfinCredentialGeneration) return;
    if (dom.btnJfConnect?.textContent === 'CHECKING...') dom.btnJfConnect.textContent = 'CONNECT';
    if (!shouldAutoLogin || !jellyfinAutoLoginEnabled || jellyfinLogoutPending ||
        !jellyfinAutoLoginRequested || activeJellyfinLoginController ||
        !dom.jellyfinModal.classList.contains('active') || dom.btnJfConnect.disabled) return;
    if (!restored) return;
    jellyfinAutoLoginRequested = false;
    lastJellyfinFormUser = dom.jfUser.value.trim();
    submitJellyfinLogin(true);
}

initializeJellyfinLoginFields();
dom.jfAutoLogin?.setAttribute('aria-checked', String(jellyfinAutoLoginEnabled));
dom.jfAutoLogin?.addEventListener('click', () => {
    setJellyfinAutoLogin(!jellyfinAutoLoginEnabled);
    if (jellyfinAutoLoginEnabled && !activeJellyfinLoginController && !dom.btnJfConnect.disabled) {
        if (normalizeJellyfinLoginUrl(dom.jfUrl.value) && dom.jfUser.value.trim() && dom.jfPass.value) {
            submitJellyfinLogin(false);
        } else {
            void showJellyfinLogin(true);
        }
    } else if (!jellyfinAutoLoginEnabled && !activeJellyfinLoginController) {
        dom.jfError.style.display = 'none';
    }
});
let lastJellyfinFormUrl = normalizeJellyfinLoginUrl(dom.jfUrl.value);
let lastJellyfinFormUser = dom.jfUser.value.trim();
function handleJellyfinLoginFieldChange() {
    const url = normalizeJellyfinLoginUrl(dom.jfUrl.value);
    const hint = readJellyfinLoginHint();
    if (hint && url === hint.serverUrl && dom.jfUser.value === jellyfinCredentialId(hint.serverUrl, hint.username)) {
        lastJellyfinFormUrl = url;
        lastJellyfinFormUser = hint.username;
        if (jellyfinAutoLoginRequested && dom.jfPass.value && hasNativeJellyfinAutofill() &&
            !activeJellyfinLoginController && !dom.btnJfConnect.disabled &&
            dom.jellyfinModal.classList.contains('active')) void showJellyfinLogin(true);
        return;
    }
    cancelJellyfinCredentialLookup();
    if (dom.jfError && !activeJellyfinLoginController) dom.jfError.style.display = 'none';
    const username = dom.jfUser.value.trim();
    if (url !== lastJellyfinFormUrl || username !== lastJellyfinFormUser) {
        jellyfinAutoLoginRequested = false;
        dom.jfPass.value = '';
    }
    lastJellyfinFormUrl = url;
    lastJellyfinFormUser = username;
}
dom.jfUrl.addEventListener('input', handleJellyfinLoginFieldChange);
dom.jfUser.addEventListener('input', handleJellyfinLoginFieldChange);
dom.jfPass.addEventListener('input', () => {
    if (isScopedJellyfinForm() && jellyfinAutoLoginRequested && dom.jfPass.value && hasNativeJellyfinAutofill() &&
        !activeJellyfinLoginController && !dom.btnJfConnect.disabled &&
        dom.jellyfinModal.classList.contains('active')) {
        void showJellyfinLogin(true);
        return;
    }
    cancelJellyfinCredentialLookup();
    if (!activeJellyfinLoginController) dom.jfError.style.display = 'none';
});

dom.btnOpenJellyfin.addEventListener('click', () => {
    dom.openDropdown.classList.remove('active');
    if (jellyfinConfig.accessToken) {
        loadJellyfinFolder();
    } else {
        void showJellyfinLogin(true);
    }
});

let activeJellyfinLoginController = null;
dom.btnJfCancel.addEventListener('click', () => {
    jellyfinAutoLoginRequested = false;
    cancelJellyfinCredentialLookup();
    dom.jfPass.value = '';
    activeJellyfinLoginController?.abort();
    activeJellyfinLoginController = null;
    dom.btnJfConnect.disabled = jellyfinLogoutPending;
    dom.btnJfConnect.textContent = jellyfinLogoutPending ? 'LOGGING OUT...' : 'CONNECT';
    dom.jellyfinModal.dataset.loginToken = 'cancelled-' + Date.now();
    dom.jellyfinModal.classList.remove('active');
    dom.jfError.style.display = 'none';
    pendingBookmarkRestoreId = null;
});

const JELLYFIN_CLIENT_DEVICE_ID = (() => {
    const saved = localStorage.getItem('shoga-jf-device-id');
    if (saved) return saved;
    const generated = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'shoga-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('shoga-jf-device-id', generated);
    return generated;
})();

function jellyfinAuthorization(accessToken = '') {
    const identity = 'MediaBrowser Client="Shoga Viewer", Device="Chrome", DeviceId="' +
        JELLYFIN_CLIENT_DEVICE_ID + '", Version="1.0.0"';
    return accessToken ? identity + ', Token="' + accessToken + '"' : identity;
}

function jellyfinHttpError(response, action) {
    const status = response.status;
    let message = 'Jellyfin ' + action + ' failed (HTTP ' + status + ').';
    if (status === 401) message = 'Jellyfin rejected authentication (HTTP 401). Check credentials or sign in again.';
    else if (status === 403) message = 'Jellyfin denied access (HTTP 403). Check the user access policy.';
    else if (status === 404) message = 'Jellyfin API endpoint was not found (HTTP 404). Check the server base URL.';
    else if (status === 429 || status >= 500) message = 'Jellyfin server is temporarily unavailable (HTTP ' + status + ').';
    const error = new Error(message);
    error.status = status;
    error.retryable = status === 429 || status >= 500;
    const retryAfter = response.headers?.get?.('Retry-After');
    if (retryAfter) {
        const seconds = Number(retryAfter);
        const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(delay)) error.retryAfterMs = Math.max(0, delay);
    }
    return error;
}

function createJellyfinRequestDeadline(signal, timeoutMs) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    let rejectAbort;
    const canceled = new Promise((_, reject) => { rejectAbort = reject; });
    const onAbort = () => {
        const error = new Error('Jellyfin request canceled or timed out.');
        error.name = 'AbortError';
        rejectAbort(error);
    };
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
    }
    const timeout = setTimeout(abort, timeoutMs);
    return {
        signal: controller.signal,
        race: operation => controller.signal.aborted ? canceled : Promise.race([operation(), canceled]),
        abort,
        dispose() {
            clearTimeout(timeout);
            controller.signal.removeEventListener('abort', onAbort);
            if (signal) signal.removeEventListener('abort', abort);
        },
    };
}

async function jellyfinFetchJson(url, options = {}) {
    const { timeoutMs = 15000, signal, ...requestOptions } = options;
    const deadline = createJellyfinRequestDeadline(signal, timeoutMs);
    try {
        return await deadline.race(async () => {
            const response = await fetch(url, {
                ...requestOptions,
                credentials: 'omit',
                cache: 'no-store',
                signal: deadline.signal
            });
            if (!response.ok) return { response, data: null };
            let data;
            try {
                data = await response.json();
            } catch (error) {
                if (deadline.signal.aborted) throw error;
                throw new Error('Invalid JSON response from Jellyfin.');
            }
            return { response, data };
        });
    } finally {
        deadline.dispose();
    }
}

const adaptiveImageNetworkSamples = new Map();

function adaptivePreviewSize(connection, sample) {
    const c = connection || {};
    const measured = sample && Date.now() - sample.at < 120000 ? sample.mbps : Infinity;
    const downlink = Math.min(Number(c.downlink) > 0 ? Number(c.downlink) : Infinity, measured);
    const rtt = Number(c.rtt) || 0;
    if (c.saveData || /^(slow-2g|2g)$/.test(c.effectiveType || '') || downlink < 0.8 || rtt >= 900) return 240;
    if (c.effectiveType === '3g' || downlink < 3 || rtt >= 350) return 360;
    if (downlink < 8 || rtt >= 150) return 480;
    return 0;
}

function viewerPreviewSize(file) {
    return adaptivePreviewSize(typeof navigator === 'undefined' ? null : navigator.connection,
        adaptiveImageNetworkSamples.get(file?.serverUrl));
}

function recordAdaptiveImageTransfer(file, bytes, elapsed) {
    if (!file?.serverUrl || bytes < 16384 || elapsed < 100) return;
    const mbps = bytes * 8 / elapsed / 1000;
    const previous = adaptiveImageNetworkSamples.get(file.serverUrl);
    const value = previous && Date.now() - previous.at < 120000 ? previous.mbps * 0.65 + mbps * 0.35 : mbps;
    adaptiveImageNetworkSamples.delete(file.serverUrl);
    adaptiveImageNetworkSamples.set(file.serverUrl, { mbps: value, at: Date.now() });
    if (adaptiveImageNetworkSamples.size > 8) adaptiveImageNetworkSamples.delete(adaptiveImageNetworkSamples.keys().next().value);
}

function jellyfinImageUrl(file, maxWidth, imageType = 'Primary') {
    const type = imageType === 'Thumb' || imageType === 'Backdrop/0' ? imageType : 'Primary';
    return file.serverUrl + '/Items/' + encodeURIComponent(file.id) + '/Images/' + type + '?maxWidth=' + maxWidth;
}

function isRetryableJellyfinImageError(error) {
    return error?.retryable === true || error?.status === 429 ||
        (error?.status >= 500 && error?.status <= 599) ||
        error?.name === 'AbortError' || error instanceof TypeError;
}

function waitForJellyfinImageRetry(signal, error, delayMs) {
    const delay = Math.max(delayMs, error?.retryAfterMs || 0);
    if (signal?.aborted || delay > 5000) return Promise.resolve(false);
    return new Promise(resolve => {
        let timer;
        const finish = allowed => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            resolve(allowed);
        };
        const cancel = () => finish(false);
        timer = setTimeout(() => finish(!signal?.aborted), delay);
        signal?.addEventListener('abort', cancel, { once: true });
    });
}

function jellyfinImageSizeError() {
    const error = new Error('Jellyfin image exceeds the device-safe transfer limit.');
    error.code = 'JELLYFIN_IMAGE_TOO_LARGE';
    return error;
}

function jellyfinOriginalImageInfo(bytes) {
    const ascii = (offset, value) => value.split('').every((character, i) => bytes[offset + i] === character.charCodeAt(0));
    const dimensions = thumbnailImageDimensions(bytes);
    if (dimensions) return { dimensions, mime: bytes[0] === 0xff ? 'image/jpeg' : 'image/png' };
    if (bytes.length >= 29 && bytes[0] === 137 && ascii(1, 'PNG') && bytes[4] === 13 && bytes[5] === 10 &&
        bytes[6] === 26 && bytes[7] === 10 && ascii(12, 'IHDR') && bytes[24] === 16) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (view.getUint32(8) === 13) return { dimensions: [view.getUint32(16), view.getUint32(20)], mime: 'image/png' };
    }
    if (bytes.length >= 10 && (ascii(0, 'GIF87a') || ascii(0, 'GIF89a'))) {
        return { dimensions: [bytes[6] | bytes[7] << 8, bytes[8] | bytes[9] << 8], mime: 'image/gif' };
    }
    if (bytes.length >= 30 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
        if (ascii(12, 'VP8X')) {
            return { dimensions: [1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16),
                1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16)], mime: 'image/webp' };
        }
        if (ascii(12, 'VP8L') && bytes[20] === 0x2f) {
            return { dimensions: [1 + (bytes[21] | (bytes[22] & 63) << 8),
                1 + ((bytes[22] >> 6) | bytes[23] << 2 | (bytes[24] & 15) << 10)], mime: 'image/webp' };
        }
        if (ascii(12, 'VP8 ') && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
            return { dimensions: [(bytes[26] | bytes[27] << 8) & 0x3fff,
                (bytes[28] | bytes[29] << 8) & 0x3fff], mime: 'image/webp' };
        }
    }
    return null;
}

async function validateJellyfinOriginalImage(blob, lowMemory) {
    const info = jellyfinOriginalImageInfo(new Uint8Array(await blob.slice(0, 65536).arrayBuffer()));
    const [width, height] = info?.dimensions || [];
    if (!width || !height || width * height > (lowMemory ? 8_000_000 : 20_000_000) ||
        Math.max(width, height) > (lowMemory ? 8192 : 12000)) {
        throw new Error('Jellyfin original image has unknown or unsafe dimensions.');
    }
    return blob.type === info.mime ? blob : blob.slice(0, blob.size, info.mime);
}

const jellyfinVideoThumbnailTypes = new WeakMap();

async function jellyfinImageBlob(file, maxWidth, signal, options = {}) {
    if (file?.isJellyfin && options.thumbnail && !options.original && isVideoFileLike(file)) {
        const types = ['Primary', 'Thumb', 'Backdrop/0'];
        const preferred = jellyfinVideoThumbnailTypes.get(file);
        const order = preferred ? [preferred, ...types.filter(type => type !== preferred)] : types;
        let lastError;
        for (const imageType of order) {
            if (signal?.aborted && lastError) throw lastError;
            try {
                const blob = await fetchJellyfinImageBlob(file, maxWidth, signal,
                    { ...options, imageType, allowOriginalFallback: false });
                jellyfinVideoThumbnailTypes.set(file, imageType);
                return blob;
            } catch (error) {
                if (signal?.aborted || (error?.status !== 404 && error?.status !== 415)) throw error;
                lastError = error;
            }
        }
        throw lastError;
    }
    try {
        return await fetchJellyfinImageBlob(file, maxWidth, signal, options);
    } catch (error) {
        if (signal?.aborted || options.original || options.allowOriginalFallback === false || !file.isJellyfin || !file.type?.startsWith('image/') ||
            (error?.status !== 404 && error?.status !== 415)) throw error;
        return fetchJellyfinImageBlob(file, maxWidth, signal, { ...options, original: true });
    }
}

async function probeJellyfinAnimation(file, format, signal) {
    const deadline = createJellyfinRequestDeadline(signal, 3500);
    try {
        return await deadline.race(async () => {
            const response = await fetch(file.serverUrl + '/Items/' + encodeURIComponent(file.id) + '/File', {
                headers: { Authorization: jellyfinAuthorization(file.accessToken), Range: 'bytes=0-65535' },
                credentials: 'omit', cache: 'no-store', signal: deadline.signal
            });
            if (!response.ok) {
                void response.body?.cancel?.().catch(() => {});
                return null;
            }
            const reader = response.body?.getReader?.();
            if (!reader) return null;
            const bytes = new Uint8Array(65536);
            let length = 0;
            try {
                while (length < bytes.length) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    const chunk = value.subarray(0, bytes.length - length);
                    bytes.set(chunk, length);
                    length += chunk.length;
                }
            } finally {
                void reader.cancel().catch(() => {});
                try { reader.releaseLock(); } catch (_) {}
            }
            return animationHeaderState(bytes.subarray(0, length), format);
        });
    } catch (_) {
        return null;
    } finally {
        deadline.dispose();
    }
}

async function fetchJellyfinImageBlob(file, maxWidth, signal, { thumbnail = false, reduced = false, original = false, maxHeight = null, quality = null, timeoutMs = null, priority = 'auto', thumbnailFormat = 'Jpg', imageType = 'Primary', motionOriginal = false } = {}) {
    const deadline = createJellyfinRequestDeadline(signal, timeoutMs || (thumbnail ? 9000 : 30000));
    const started = Date.now();
    const lowMemory = typeof isLowEndHardware !== 'undefined' && isLowEndHardware;
    const maxBytes = (thumbnail ? (original ? (motionOriginal ? (lowMemory ? 8 : 16) : (lowMemory ? 4 : 8)) : 2) : (lowMemory ? 16 : 64)) * 1024 * 1024;
    const url = original ? file.serverUrl + '/Items/' + encodeURIComponent(file.id) + '/File' :
        jellyfinImageUrl(file, maxWidth, imageType) +
        (maxHeight || thumbnail || reduced ? '&maxHeight=' + (maxHeight || maxWidth * 4) : '') +
        (quality !== null || thumbnail ? '&quality=' + (quality ?? 50) : '') +
        (thumbnail && thumbnailFormat ? '&format=' + thumbnailFormat : '');
    try {
        return await deadline.race(async () => {
        const response = await fetch(url, {
            headers: { Authorization: jellyfinAuthorization(file.accessToken) },
            credentials: 'omit',
            cache: 'no-store',
            priority,
            signal: deadline.signal
        });
        if (!response.ok) {
            void response.body?.cancel?.().catch(() => {});
            throw jellyfinHttpError(response, 'image');
        }
        const type = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (type && !type.startsWith('image/') && type !== 'application/octet-stream') {
            void response.body?.cancel?.().catch(() => {});
            throw new Error('Jellyfin returned non-image content.');
        }
        const declaredSize = Number(response.headers.get('Content-Length')) || 0;
        if (declaredSize > maxBytes) {
            void response.body?.cancel?.().catch(() => {});
            throw jellyfinImageSizeError();
        }

        const reader = response.body?.getReader?.();
        let blob;
        if (reader) {
            const chunks = [];
            let received = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (deadline.signal.aborted) throw new DOMException('Image request aborted', 'AbortError');
                    received += value.byteLength;
                    if (received > maxBytes) {
                        void reader.cancel().catch(() => {});
                        throw jellyfinImageSizeError();
                    }
                    chunks.push(value);
                }
            } finally {
                if (deadline.signal.aborted) void reader.cancel().catch(() => {});
                try { reader.releaseLock(); } catch (_) { }
            }
            blob = new Blob(chunks, { type: type || 'image/jpeg' });
        } else {
            blob = await response.blob();
        }
        if (deadline.signal.aborted) throw new DOMException('Image request aborted', 'AbortError');
        if (!blob.size) throw new Error('Jellyfin returned an empty image.');
        if (blob.size > maxBytes) throw jellyfinImageSizeError();
        if (!thumbnail) recordAdaptiveImageTransfer(file, blob.size, Date.now() - started);
        if (!original) return blob;
        const validated = await validateJellyfinOriginalImage(blob, lowMemory);
        validated._shogaOriginal = true;
        return validated;
        });
    } finally {
        deadline.dispose();
    }
}

async function jellyfinImageBitmap(file, maxWidth, options = {}) {
    const blob = await jellyfinImageBlob(file, maxWidth, undefined, options);
    return createImageBitmap(blob);
}

function jellyfinHlsConfig(file) {
    if (!file?.isJellyfin) return { startLevel: -1 };
    const trustedOrigin = new URL(file.serverUrl).origin;
    return {
        startLevel: -1,
        xhrSetup: (xhr, url) => {
            if (new URL(url, location.href).origin !== trustedOrigin) return;
            if (xhr.readyState === XMLHttpRequest.UNSENT) xhr.open('GET', url, true);
            xhr.setRequestHeader('Authorization', jellyfinAuthorization(file.accessToken));
        }
    };
}
function jellyfinHlsSource(url, file) {
    if (!file?.isJellyfin) return url;
    const parsed = new URL(url);
    parsed.searchParams.delete('api_key');
    return parsed.href;
}
function jellyfinNativeMediaUrl(url, file, preferMp4 = false) {
    const streamUrl = preferMp4 ? url.replace('/master.m3u8', '/stream.mp4') : url;
    if (!file?.isJellyfin) return streamUrl;
    const parsed = new URL(streamUrl);
    parsed.searchParams.set('api_key', file.accessToken);
    return parsed.href;
}

document.getElementById('jf-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (jellyfinLogoutPending || !dom.jellyfinModal.classList.contains('active')) return;
    const automatic = jellyfinAutoSubmitting;
    jellyfinAutoLoginRequested = false;
    cancelJellyfinCredentialLookup();
    const rawUrl = dom.jfUrl.value.trim().replace(/\/+$/, '');
    const hint = readJellyfinLoginHint();
    if (hint && normalizeJellyfinLoginUrl(rawUrl) === hint.serverUrl &&
        dom.jfUser.value === jellyfinCredentialId(hint.serverUrl, hint.username)) dom.jfUser.value = hint.username;
    const username = dom.jfUser.value.trim();
    const password = dom.jfPass.value;
    activeJellyfinLoginController?.abort();
    const loginController = new AbortController();
    activeJellyfinLoginController = loginController;
    const loginToken = String(Date.now()) + '-' + Math.random().toString(36).slice(2);
    dom.jellyfinModal.dataset.loginToken = loginToken;
    dom.btnJfConnect.disabled = true;
    dom.btnJfConnect.textContent = 'CONNECTING...';
    dom.jfError.style.display = 'none';
    let phase = 'discovery';
    let serverVerified = false;

    try {
        const parsed = new URL(rawUrl);
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
            throw new Error('Enter a Jellyfin HTTP(S) base URL without credentials, query or fragment.');
        }
        if (!username) throw new Error('Enter your Jellyfin username.');
        if (username.startsWith('shoga-jellyfin:')) {
            dom.jfPass.value = '';
            throw new Error('The saved sign-in belongs to another Jellyfin server or account.');
        }
        if (location.protocol === 'https:' && parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
            throw new Error('HTTPS apps cannot connect to insecure HTTP Jellyfin servers. Configure HTTPS for Jellyfin.');
        }
        const url = parsed.href.replace(/\/+$/, '');

        if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.permissions?.request) {
            const origins = [parsed.origin + '/*'];
            const granted = automatic ? (chrome.permissions.contains && await new Promise(resolve => {
                chrome.permissions.contains({ origins }, allowed => resolve(!!allowed && !chrome.runtime.lastError));
            })) : await new Promise((resolve, reject) => {
                chrome.permissions.request({ origins }, allowed => {
                    const permissionError = chrome.runtime.lastError;
                    if (permissionError) reject(new Error('Chrome host permission: ' + permissionError.message));
                    else resolve(allowed);
                });
            });
            if (!granted) throw new Error(automatic ?
                'Connect manually once to grant access to this Jellyfin host.' : 'Permission denied for the Jellyfin host.');
        }

        const { response: discovery, data: serverInfo } = await jellyfinFetchJson(url + '/System/Info/Public', {
            signal: loginController.signal
        });
        if (!discovery.ok) throw jellyfinHttpError(discovery, 'discovery');
        if (!serverInfo || (!serverInfo.Id && !serverInfo.Version)) {
            throw new Error('The address does not appear to be a Jellyfin API endpoint.');
        }
        serverVerified = true;
        phase = 'sign-in';

        for (let attempt = 0; attempt < 2; attempt++) {
            if (dom.jellyfinModal.dataset.loginToken !== loginToken || !dom.jellyfinModal.classList.contains('active')) return;
            try {
                const { response: auth, data } = await jellyfinFetchJson(url + '/Users/AuthenticateByName', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: jellyfinAuthorization() },
                    body: JSON.stringify({ Username: username, Pw: password }),
                    signal: loginController.signal
                });
                if (!auth.ok) throw jellyfinHttpError(auth, 'sign-in');
                if (!data?.AccessToken || !data?.User?.Id) throw new Error('Jellyfin returned an incomplete sign-in response.');
                if (dom.jellyfinModal.dataset.loginToken !== loginToken || !dom.jellyfinModal.classList.contains('active')) return;
                jellyfinConfig = { serverUrl: url, accessToken: data.AccessToken, userId: data.User.Id };
                void rememberJellyfinLogin(url, username, password, !automatic);
                rememberJellyfinSession(jellyfinConfig, username);
                finishJellyfinLogin();
                return;
            } catch (error) {
                if (!error.retryable || attempt === 1) throw error;
                dom.btnJfConnect.textContent = 'RETRYING...';
                await new Promise(resolve => setTimeout(resolve, 800));
            }
        }
    } catch (error) {
        if (dom.jellyfinModal.dataset.loginToken !== loginToken) return;
        let message = error?.message || String(error);
        if (error?.name === 'AbortError') {
            message = 'Jellyfin ' + phase + ' timed out. Check the server and reverse proxy.';
        } else if (error instanceof TypeError) {
            message = serverVerified
                ? 'Jellyfin sign-in failed at the browser/network layer. Check CORS preflight and connectivity.'
                : 'Jellyfin cannot be reached. Check HTTPS, connectivity and Jellyfin CORS settings.';
        }
        console.error('[Jellyfin]', phase, error?.name || 'Error', message);
        if (automatic) {
            dom.jfPass.value = '';
            message = error?.status === 401 ? 'Incorrect username or password.' :
                error?.status === 403 ? 'Access denied.' : 'Unable to connect.';
        }
        dom.jfError.textContent = message;
        dom.jfError.style.display = 'block';
    } finally {
        if (activeJellyfinLoginController === loginController) activeJellyfinLoginController = null;
        if (dom.jellyfinModal.dataset.loginToken === loginToken) {
            dom.btnJfConnect.disabled = false;
            dom.btnJfConnect.textContent = 'CONNECT';
        }
    }
});

dom.btnJfConnect.disabled = false;

async function revokeJellyfinSession(serverUrl, accessToken) {
    if (!serverUrl || !accessToken) return true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const response = await fetch(serverUrl + '/Sessions/Logout', {
            method: 'POST',
            headers: { Authorization: jellyfinAuthorization(accessToken) },
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            signal: controller.signal,
        });
        return response.ok || response.status === 401;
    } catch (_) {
        return false;
    } finally {
        clearTimeout(timeout);
    }
}

async function logoutJellyfin() {
    if (jellyfinLogoutPending || viewMode !== 'GRID' || !dirStack[dirStack.length - 1]?.isJellyfin) return;
    const { serverUrl, accessToken } = jellyfinConfig;
    jellyfinLogoutPending = true;
    setJellyfinAutoLogin(false);
    dom.btnJfCancel.click();
    clearThumbnailPreviews();
    jellyfinConfig = { serverUrl: '', accessToken: '', userId: '' };
    try { localStorage.removeItem('shoga-jf-token'); } catch (_) { }
    ++currentRenderToken;
    for (const file of files) {
        if (file.isJellyfin) file.accessToken = '';
    }
    files = [];
    pendingBookmarkRestoreId = null;
    folderFilterText = '';
    fileFilterText = '';
    dom.btnHome.click();
    dom.btnJfConnect.disabled = true;
    dom.btnJfConnect.textContent = 'LOGGING OUT...';
    void showJellyfinLogin(false);
    let revoked = false;
    try {
        revoked = await revokeJellyfinSession(serverUrl, accessToken);
    } finally {
        jellyfinLogoutPending = false;
        dom.btnJfConnect.disabled = false;
        dom.btnJfConnect.textContent = 'CONNECT';
    }
    if (!revoked && dom.jellyfinModal.classList.contains('active')) {
        dom.jfError.textContent = 'Disconnected locally. Jellyfin could not confirm server logout.';
        dom.jfError.style.display = 'block';
    }
}

function createJellyfinLogoutButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'subtle-icon-btn jf-logout-btn';
    button.title = 'Log out of Jellyfin';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17l5-5-5-5M15 12H3M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5"></path></svg>';
    button.addEventListener('click', event => {
        event.stopPropagation();
        void logoutJellyfin();
    });
    return button;
}

let jellyfinFolderGeneration = 0;
let activeJellyfinFolderController = null;
const jellyfinFolderSnapshots = new Map();
function cancelJellyfinFolderLoad() {
    ++jellyfinFolderGeneration;
    const previous = activeJellyfinFolderController;
    activeJellyfinFolderController = null;
    previous?.abort();
}


async function fetchJellyfinFolderItems(url, accessToken, signal, onProgress = updateLoading) {
    const pageSize = 200;
    const deadline = Date.now() + 60000;
    const items = [];
    const seen = new Set();
    let offset = 0;
    let expectedTotal = null;
    let response;
    do {
        const remaining = deadline - Date.now();
        if (signal.aborted || remaining <= 0) {
            const error = new Error('Jellyfin library request canceled or timed out.');
            error.name = 'AbortError';
            throw error;
        }
        const page = await jellyfinFetchJson(url + '&StartIndex=' + offset + '&Limit=' + pageSize, {
            headers: { Authorization: jellyfinAuthorization(accessToken) },
            signal,
            timeoutMs: Math.min(15000, remaining)
        });
        if (signal.aborted) {
            const error = new Error('Jellyfin library request canceled.');
            error.name = 'AbortError';
            throw error;
        }
        response = page.response;
        if (!response.ok) return { response, data: null };
        const data = page.data;
        if (!Array.isArray(data?.Items)) throw new Error('Jellyfin returned an invalid library response.');
        if (offset === 0 && Number.isSafeInteger(data.TotalRecordCount) && data.TotalRecordCount >= data.Items.length) {
            expectedTotal = data.TotalRecordCount;
        }
        let added = 0;
        for (const item of data.Items) {
            if (!item || typeof item.Id !== 'string' || !item.Id || typeof item.Name !== 'string') continue;
            if (seen.has(item.Id)) continue;
            seen.add(item.Id);
            items.push(item);
            added++;
        }
        if (!data.Items.length) {
            if (expectedTotal !== null && offset < expectedTotal) {
                throw new Error('Jellyfin returned an incomplete library listing. Retry the folder.');
            }
            break;
        }
        if (offset > 0 && !added) throw new Error('Jellyfin repeated a library page. Check server compatibility and retry.');
        offset += data.Items.length;
        if (expectedTotal !== null) {
            onProgress('Fetching items… ' + Math.min(offset, expectedTotal) + ' / ' + expectedTotal);
            if (offset >= expectedTotal) break;
        } else {
            onProgress('Fetching items… ' + offset);
            if (data.Items.length !== pageSize) break;
        }
    } while (true);
    return { response, data: { Items: items } };
}


async function fetchJellyfinBookmarkItems(url, accessToken, restoreGeneration) {
    if (restoreGeneration !== directoryScanGeneration) return null;
    cancelJellyfinFolderLoad();
    const generation = jellyfinFolderGeneration;
    const controller = new AbortController();
    activeJellyfinFolderController = controller;
    const isCurrent = () => generation === jellyfinFolderGeneration && restoreGeneration === directoryScanGeneration;
    showLoading('RESTORING BOOKMARK', 'Fetching items…', () => {
        if (!isCurrent()) return;
        ++directoryScanGeneration;
        cancelJellyfinFolderLoad();
        hideLoading();
    });
    try {
        const result = await fetchJellyfinFolderItems(url, accessToken, controller.signal, message => {
            if (isCurrent()) updateLoading(message);
        });
        return isCurrent() ? result : null;
    } catch (error) {
        if (!isCurrent()) return null;
        throw error;
    } finally {
        if (activeJellyfinFolderController === controller) activeJellyfinFolderController = null;
        if (isCurrent()) hideLoading();
    }
}

function rememberJellyfinFolderSnapshot(entry, session, folders, mediaFiles) {
    if (!entry?.isJellyfin || !session.accessToken || folders.length + mediaFiles.length > 4000) return;
    jellyfinFolderSnapshots.delete(entry);
    jellyfinFolderSnapshots.set(entry, {
        session, accessToken: session.accessToken, at: Date.now(),
        folders: folders.map(folder => ({ name: folder.name, id: folder.id, isJellyfin: true })),
        files: mediaFiles.map(file => ({
            name: file.name, id: file.id, type: file.type, mediaSourceId: file.mediaSourceId,
            isJellyfin: true, size: 0,
        })),
    });
    while (jellyfinFolderSnapshots.size > 4) jellyfinFolderSnapshots.delete(jellyfinFolderSnapshots.keys().next().value);
}

function readJellyfinFolderSnapshot(entry, session) {
    const cached = jellyfinFolderSnapshots.get(entry);
    if (!cached) return null;
    if (cached.session !== session || !session.accessToken || cached.accessToken !== session.accessToken ||
        Date.now() - cached.at > 5 * 60 * 1000) {
        jellyfinFolderSnapshots.delete(entry);
        return null;
    }
    return {
        folders: cached.folders.map(folder => ({ ...folder })),
        files: cached.files.map(file => ({ ...file, serverUrl: session.serverUrl, accessToken: session.accessToken })),
    };
}

async function fetchJellyfinNavigationItems(url, accessToken, signal, retryParent) {
    try {
        const result = await fetchJellyfinFolderItems(url, accessToken, signal);
        if (!retryParent || result.response.ok || !isRetryableJellyfinImageError(jellyfinHttpError(result.response, 'item listing'))) return result;
        const error = jellyfinHttpError(result.response, 'item listing');
        if (!await waitForJellyfinImageRetry(signal, error, 500)) return result;
    } catch (error) {
        if (!retryParent || signal.aborted || !isRetryableJellyfinImageError(error) ||
            !await waitForJellyfinImageRetry(signal, error, 500)) throw error;
    }
    return fetchJellyfinFolderItems(url, accessToken, signal);
}

async function loadJellyfinFolder(parentId = null, folderName = 'Jellyfin', gridScrollTop = 0, navigation = null) {
    if (jellyfinLogoutPending) return false;
    if (!jellyfinConfig.accessToken) {
        void showJellyfinLogin(false);
        return false;
    }
    cancelUpscalePreloading();
    ++directoryScanGeneration;
    cancelJellyfinFolderLoad();
    const folderController = new AbortController();
    activeJellyfinFolderController = folderController;
    if (typeof history !== 'undefined') armShogaBackEntry();
    cancelRemoteThumbnailTransfers();
    const loadGeneration = jellyfinFolderGeneration;
    const isCurrent = () => loadGeneration === jellyfinFolderGeneration;
    let failure = null;
    let reauthenticate = false;
    showLoading('CONNECTING JELLYFIN', 'Fetching items…', () => {
        if (!isCurrent()) return;
        cancelJellyfinFolderLoad();
        cancelGridGesture();
        hideLoading();
        resumeRemoteThumbnailTransfers();
    });
    try {
        const { serverUrl, accessToken, userId } = jellyfinConfig;
        let url = `${serverUrl}/Users/${encodeURIComponent(userId)}/Items?Fields=MediaSources,Path&SortBy=SortName`;
        if (parentId) url += `&ParentId=${encodeURIComponent(parentId)}`;

        const snapshot = navigation?.restoreSnapshot ? readJellyfinFolderSnapshot(navigation.stack.at(-1), jellyfinConfig) : null;
        let data;
        if (!snapshot) {
            const result = await fetchJellyfinNavigationItems(url, accessToken, folderController.signal, !!navigation?.restoreSnapshot);
            if (!isCurrent() || accessToken !== jellyfinConfig.accessToken || serverUrl !== jellyfinConfig.serverUrl) return false;
            if (!result.response.ok) {
                if (result.response.status === 401) {
                    clearSavedJellyfinSession(accessToken);
                    jellyfinConfig.accessToken = '';
                    jellyfinFolderSnapshots.clear();
                    reauthenticate = true;
                }
                throw jellyfinHttpError(result.response, 'item listing');
            }
            data = result.data;
            if (!data || !Array.isArray(data.Items)) throw new Error('Jellyfin returned an invalid library response.');
        }

        updateLoading('Parsing data...');

        if (!isCurrent() || accessToken !== jellyfinConfig.accessToken || serverUrl !== jellyfinConfig.serverUrl) return false;

        const newFolders = snapshot ? snapshot.folders : [];
        const newFiles = snapshot ? snapshot.files : [];

        if (!snapshot) data.Items.forEach(item => {
            if (item.IsFolder) {
                newFolders.push({
                    name: item.Name,
                    isJellyfin: true,
                    id: item.Id
                });
            } else if (item.MediaType === 'Video' || item.MediaType === 'Photo') {
                let mimeType = item.MediaType === 'Video' ? 'video/mp4' : jellyfinPhotoMime(item);
                let ext = item.MediaType === 'Video' ? '.mp4' : '.jpg';
                let hasExt = /\.[a-z0-9]+$/i.test(item.Name);
                newFiles.push({
                    name: hasExt ? item.Name : item.Name + ext,
                    type: mimeType,
                    size: 0,
                    isJellyfin: true,
                    id: item.Id,
                    mediaSourceId: item.MediaSources?.[0]?.Id || item.Id,
                    serverUrl: serverUrl,
                    accessToken: accessToken
                });
            }
        });

        if (viewMode === 'VIEWER') cancelViewerInteraction();
        clearThumbnailPreviews();
        clearMediaCaches();
        currentFolders = newFolders;
        files = newFiles.sort(fileSortFn);
        currentIndex = 0;
        isGridRendered = false;
        isSingleFileMode = false;

        resetLightweightPreloadState();

        if (navigation) {
            dirStack = navigation.stack;
            folderFilterText = navigation.folderFilterText || '';
            fileFilterText = navigation.fileFilterText || '';
        } else if (!parentId) {
            jellyfinFolderSnapshots.clear();
            dirStack = [{ isJellyfin: true, id: null, name: 'Jellyfin' }];
            folderFilterText = '';
            fileFilterText = '';
        }

        resetGridThumbnailObservation();
        dom.gridArea.replaceChildren();
        clearViewerMediaSlots();
        if (!dom.viewerContent.parentElement) dom.slots.curr.appendChild(dom.viewerContent);

        resetTransform(false);
        currentTitle = folderName;
        document.title = currentTitle;

        dom.idleScreen.style.display = 'none';
        switchToGrid(gridScrollTop);
        const currentEntry = dirStack.at(-1);
        if (!snapshot && currentEntry?.id === parentId) rememberJellyfinFolderSnapshot(currentEntry, jellyfinConfig, currentFolders, files);
        return true;
    } catch (err) {
        if (!isCurrent()) return false;
        console.warn('[Jellyfin item listing]', err?.name || 'Error', err?.status || '');
        failure = err?.name === 'AbortError' ? 'The library request timed out. Check the server or reverse proxy and retry.' :
            err instanceof TypeError ? 'The library could not be reached. Check the network, HTTPS and Jellyfin CORS settings.' :
            (err?.message || 'Unable to load the Jellyfin library.');
    } finally {
        if (activeJellyfinFolderController === folderController) activeJellyfinFolderController = null;
        if (isCurrent()) {
            hideLoading();
            resumeRemoteThumbnailTransfers();
        }
    }

    if (!isCurrent() || !failure) return false;
    cancelGridGesture();
    if (reauthenticate) {
        void showJellyfinLogin(false);
        dom.jfError.textContent = 'Session expired. Sign in again.';
        dom.jfError.style.display = 'block';
        return false;
    }
    const retry = await showAlertModal('JELLYFIN CONNECTION', failure, true);
    if (retry && isCurrent()) return loadJellyfinFolder(parentId, folderName, gridScrollTop, navigation);
    return false;
}

const handleFileInput = (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    const mediaFiles = selectedFiles.filter(isSupportedMediaFile);
    if (!mediaFiles.length) return;

    beginLocalMediaSelection();
    showLoading('READING FILES', 'Processing input...');
    try {
        dirStack = [];
        currentFolders = [];
        let title = 'Shoga Viewer';
        if (selectedFiles[0].webkitRelativePath) {
            title = selectedFiles[0].webkitRelativePath.split('/')[0] || title;
        }
        processFileList(mediaFiles, title);
    } finally {
        hideLoading();
    }
};
dom.fallbackInputFiles.addEventListener('change', handleFileInput);
dom.fallbackInputDir.addEventListener('change', handleFileInput);

dom.btnSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = dom.settingsPanel.classList.contains('hidden');
    closeAllPanels();
    if (isHidden) {
        dom.settingsPanel.classList.remove('hidden');
        dom.btnSettings.setAttribute('aria-expanded', 'true');
    }
});

dom.btnInfo.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = dom.infoPanel.classList.contains('hidden');
    closeAllPanels();
    if (isHidden) {
        dom.infoPanel.classList.remove('hidden');
        updateInfoPanel();
    }
});

dom.btnBookmarks.addEventListener('click', (e) => {
    e.stopPropagation();
    const isActive = dom.bookmarksPanel.classList.contains('active');
    closeAllPanels();
    if (!isActive) {
        dom.bookmarksPanel.classList.add('active');
        dom.btnBookmarks.setAttribute('aria-expanded', 'true');
        renderBookmarks();
    }
});

dom.btnGrid.addEventListener('click', () => switchToGrid());

dom.attributionLink.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = dom.licensePanel.classList.contains('hidden');
    closeAllPanels();
    if (isHidden) dom.licensePanel.classList.remove('hidden');
});

let lastPanelSwipeTime = 0;

document.addEventListener('click', (e) => {
    if (Date.now() - lastPanelSwipeTime < 100) return;
    if (!dom.settingsPanel.contains(e.target) && e.target !== dom.btnSettings) dom.settingsPanel.classList.add('hidden');
    if (!dom.infoPanel.contains(e.target) && e.target !== dom.btnInfo) dom.infoPanel.classList.add('hidden');
    if (!dom.licensePanel.contains(e.target) && e.target !== dom.attributionLink) dom.licensePanel.classList.add('hidden');
    if (!dom.openDropdown.contains(e.target) && e.target !== dom.btnOpenMain) dom.openDropdown.classList.remove('active');
    if (dom.jellyfinModal && !dom.jellyfinModal.contains(e.target) && e.target !== dom.btnOpenJellyfin && !dom.btnOpenJellyfin.contains(e.target) && dom.jellyfinModal.classList.contains('active')) dom.btnJfCancel.click();
    if (!dom.bookmarksPanel.contains(e.target) && e.target !== dom.btnBookmarks && !dom.btnBookmarks.contains(e.target) && !dom.bookmarkSearchWrapper.contains(e.target)) dom.bookmarksPanel.classList.remove('active');
});

function bindGroup(ids, callback) {
    ids.forEach(id => {
        document.getElementById(id).addEventListener('click', (e) => {
            ids.forEach(i => document.getElementById(i).classList.remove('active'));
            e.target.classList.add('active');
            callback(id);
        });
    });
}

function applyViewerSettingChange(action) {
    if (action) action();

    if (files.length > 0 && viewMode === 'VIEWER') {
        dom.viewerContent.querySelectorAll('.crossfade-clone').forEach(el => el.remove());
        dom.viewerContent.querySelectorAll('img').forEach(img => {
            delete img.dataset.pendingSwapUrl;
            if (img.pendingUpscaleSwap) {
                img.pendingUpscaleSwap();
                delete img.pendingUpscaleSwap;
            }
        });

        clearViewerMediaSlots();
    }

    renderViewer();
}

bindGroup(['mode-single', 'mode-spread'], id => {
    applyViewerSettingChange(() => {
        const mode = id === 'mode-single' ? 'SINGLE' : 'SPREAD';
        if (files.length > 0 && isVideoFile(files[currentIndex])) {
            videoLayoutMode = mode;
            localStorage.setItem('shoga-video-layout', mode);
        } else {
            imageLayoutMode = mode;
            localStorage.setItem('shoga-image-layout', mode);
        }

        if (mode === 'SPREAD') {
            dom.coverSettingGroup.classList.add('visible');
        } else {
            dom.coverSettingGroup.classList.remove('visible');
        }
    });
});
bindGroup(['cover-inline', 'cover-isolated'], id => {
    applyViewerSettingChange(() => {
        firstPageCover = id === 'cover-isolated';
        localStorage.setItem('shoga-first-page-cover', firstPageCover);
    });
});
bindGroup(['dir-ltr', 'dir-rtl'], id => {
    applyViewerSettingChange(() => {
        readDir = id === 'dir-ltr' ? 'LTR' : 'RTL';
        localStorage.setItem('shoga-read-dir', readDir);
    });
});
bindGroup(['fit-auto', 'fit-contain', 'fit-width', 'fit-height', 'fit-original'], id => {
    applyViewerSettingChange(() => {
        fitMode = id.replace('fit-', '').toUpperCase();
        localStorage.setItem('shoga-fit-mode', fitMode);
    });
});
bindGroup(['upscale-off', 'upscale-bilinear', 'upscale-adptv', 'upscale-anime4k', 'upscale-xbrz', 'upscale-fsr'], id => {
    cancelUpscalePreloading();
    if (id === 'upscale-off') upscaleMode = 'OFF';
    else if (id === 'upscale-bilinear') upscaleMode = 'BILINEAR';
    else if (id === 'upscale-adptv') upscaleMode = 'ADPTV_SHOGA';
    else if (id === 'upscale-anime4k') upscaleMode = 'ANIME4K';
    else if (id === 'upscale-xbrz') upscaleMode = 'XBRZ';
    else upscaleMode = 'FSR';

    console.log(`Mode changed to: ${upscaleMode}`);
    localStorage.setItem('shoga-upscale-mode', upscaleMode);

    if (upscaleMode !== 'OFF') {
        for (let [k, v] of upscaleCache.entries()) {
            if (v === 'error') upscaleCache.delete(k);
        }
        if (viewMode === 'VIEWER') {
            dom.viewerSlider.querySelectorAll('.view-slot img.shoga-main-media:not(.crossfade-clone)').forEach(img => {
                if (!img.dataset.upscaleAppliedTier) {
                    executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
                }
            });
        }
        clearTimeout(upscaleDebounceTimer);
        upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
        startPreloadQueue();
    } else {
        if (viewMode === 'VIEWER') {
            const imgs = dom.viewerSlider.querySelectorAll('img.shoga-main-media:not(.crossfade-clone)');
            imgs.forEach(img => {
                if (img.dataset.upscaleAppliedTier) {
                    executeCrossfadeSwap(img, getRenderableOriginalUrl(img), null);
                }
            });
        }
    }
});

function drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH) {
    if (!gl || gl.isContextLost()) { console.error('Context lost in drawWebGL'); throw new Error('Context lost'); }
    if (gl.canvas.width !== cw || gl.canvas.height !== ch) {
        gl.canvas.width = cw;
        gl.canvas.height = ch;
    }
    gl.viewport(0, 0, cw, ch);

    const shaderHash = vsSource.length + '_' + fsSource.length;
    let program = _shaderCache.get(shaderHash);

    if (!program) {
        const compileShader = (type, source) => {
            const shader = gl.createShader(type);
            if (!shader) throw new Error('OOM');
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            return shader;
        };

        const vs = compileShader(gl.VERTEX_SHADER, vsSource);
        const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
        program = gl.createProgram();
        if (!program) {
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            throw new Error('OOM');
        }
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);

        gl.deleteShader(vs);
        gl.deleteShader(fs);
        _shaderCache.set(shaderHash, program);
    }

    gl.useProgram(program);

    const positionBuffer = gl.createBuffer();
    if (!positionBuffer || gl.getError() === gl.OUT_OF_MEMORY) {
        forceLoseContext(gl);
        console.error('OOM creating buffer in drawWebGL'); throw new Error('OOM');
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -1, -1, 1, -1, -1, 1,
        -1, 1, 1, -1, 1, 1
    ]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture || gl.getError() === gl.OUT_OF_MEMORY) {
        if (positionBuffer) gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM creating texture in drawWebGL'); throw new Error('OOM');
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (gl.getError() === gl.OUT_OF_MEMORY) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM texImage2D in drawWebGL'); throw new Error('OOM');
    }

    gl.uniform1i(gl.getUniformLocation(program, 'u_image'), 0);
    gl.uniform2f(gl.getUniformLocation(program, 'u_texSize'), texW, texH);

    return { program, texture, positionBuffer };
}

function renderFSR(img, canvas, cw, ch, texW, texH, sharpness = 2) {
    const gl = getGL();
    if (!gl) { console.error('GL context is null in renderFSR'); return; }

    const vsSource = `
        attribute vec2 a_position;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_position * 0.5 + 0.5;
            v_texCoord.y = 1.0 - v_texCoord.y;
        }
    `;

    const fsSource = `
        precision highp float;
        varying vec2 v_texCoord;
        uniform sampler2D u_image;
        uniform vec2 u_texSize;
        uniform float u_sharpness;

        void main() {
            vec2 pp = v_texCoord * u_texSize - vec2(0.5);
            vec2 fp = floor(pp);
            vec2 p0 = (fp + vec2(0.5)) / u_texSize;
            vec2 d = 1.0 / u_texSize;

            vec3 c00 = texture2D(u_image, p0 + vec2(-d.x, -d.y)).rgb;
            vec3 c10 = texture2D(u_image, p0 + vec2(0.0, -d.y)).rgb;
            vec3 c20 = texture2D(u_image, p0 + vec2(d.x, -d.y)).rgb;
            vec3 c01 = texture2D(u_image, p0 + vec2(-d.x, 0.0)).rgb;
            vec3 c11 = texture2D(u_image, p0).rgb;
            vec3 c21 = texture2D(u_image, p0 + vec2(d.x, 0.0)).rgb;
            vec3 c02 = texture2D(u_image, p0 + vec2(-d.x, d.y)).rgb;
            vec3 c12 = texture2D(u_image, p0 + vec2(0.0, d.y)).rgb;
            vec3 c22 = texture2D(u_image, p0 + vec2(d.x, d.y)).rgb;

            float l00 = dot(c00, vec3(0.5, 1.0, 0.25));
            float l10 = dot(c10, vec3(0.5, 1.0, 0.25));
            float l20 = dot(c20, vec3(0.5, 1.0, 0.25));
            float l01 = dot(c01, vec3(0.5, 1.0, 0.25));
            float l11 = dot(c11, vec3(0.5, 1.0, 0.25));
            float l21 = dot(c21, vec3(0.5, 1.0, 0.25));
            float l02 = dot(c02, vec3(0.5, 1.0, 0.25));
            float l12 = dot(c12, vec3(0.5, 1.0, 0.25));
            float l22 = dot(c22, vec3(0.5, 1.0, 0.25));

            float dirX = abs(l01 + l21 - 2.0 * l11) * 2.0 + abs(l00 + l20 - 2.0 * l10) + abs(l02 + l22 - 2.0 * l12);
            float dirY = abs(l10 + l12 - 2.0 * l11) * 2.0 + abs(l00 + l02 - 2.0 * l01) + abs(l20 + l22 - 2.0 * l21);
            
            vec3 dirColor = vec3(0.0);
            if (dirX > dirY) {
                dirColor = c11 * 0.5 + c01 * 0.25 + c21 * 0.25;
            } else {
                dirColor = c11 * 0.5 + c10 * 0.25 + c12 * 0.25;
            }
            
            vec3 color = mix(c11, dirColor, 0.25);
            
            float minL = min(min(l10, l12), min(l01, l21));
            float maxL = max(max(l10, l12), max(l01, l21));
            float contrast = maxL - minL;
            
            if (contrast > 0.0) {
                float sharp = u_sharpness * (1.0 + contrast);
                color = color + (color - (c10 + c12 + c01 + c21) * 0.25) * sharp;
                
                vec3 minC = min(min(c10, c12), min(c01, c21));
                vec3 maxC = max(max(c10, c12), max(c01, c21));
                color = clamp(color, minC, maxC);
            }

            gl_FragColor = vec4(color, 1.0);
        }
    `;

    const { program, texture, positionBuffer } = drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH);
    gl.uniform1f(gl.getUniformLocation(program, 'u_sharpness'), sharpness);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();
    if (gl.getError() === gl.OUT_OF_MEMORY || gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM or Context Lost in renderFSR'); throw new Error('OOM');
    }

    const ctx = getCanvas2DContext(canvas);
    ctx.drawImage(gl.canvas, 0, 0, cw, ch);

    gl.deleteTexture(texture);
    gl.deleteBuffer(positionBuffer);
}

function renderAntiJaggies(img, canvas, cw, ch, texW, texH) {
    const gl = getGL();
    if (!gl) { console.error('GL context is null in renderAntiJaggies'); return; }

    const vsSource = `
        attribute vec2 a_position;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_position * 0.5 + 0.5;
            v_texCoord.y = 1.0 - v_texCoord.y;
        }
    `;

    const fsSource = `
        precision highp float;
        varying vec2 v_texCoord;
        uniform sampler2D u_image;
        uniform vec2 u_texSize;

        void main() {
            vec2 d = 1.0 / u_texSize;
            vec2 p = v_texCoord;
            
            vec3 c = texture2D(u_image, p).rgb;
            vec3 n = texture2D(u_image, p + vec2(0.0, -d.y)).rgb;
            vec3 s = texture2D(u_image, p + vec2(0.0, d.y)).rgb;
            vec3 w = texture2D(u_image, p + vec2(-d.x, 0.0)).rgb;
            vec3 e = texture2D(u_image, p + vec2(d.x, 0.0)).rgb;
            
            float lC = dot(c, vec3(0.299, 0.587, 0.114));
            float lN = dot(n, vec3(0.299, 0.587, 0.114));
            float lS = dot(s, vec3(0.299, 0.587, 0.114));
            float lW = dot(w, vec3(0.299, 0.587, 0.114));
            float lE = dot(e, vec3(0.299, 0.587, 0.114));
            
            float lMin = min(min(min(lC, lN), min(lS, lW)), lE);
            float lMax = max(max(max(lC, lN), max(lS, lW)), lE);
            float contrast = lMax - lMin;
            
            if (contrast < 0.12) {
                gl_FragColor = vec4(c, 1.0);
                return;
            }
            
            float lNW = dot(texture2D(u_image, p + vec2(-d.x, -d.y)).rgb, vec3(0.299, 0.587, 0.114));
            float lNE = dot(texture2D(u_image, p + vec2(d.x, -d.y)).rgb, vec3(0.299, 0.587, 0.114));
            float lSW = dot(texture2D(u_image, p + vec2(-d.x, d.y)).rgb, vec3(0.299, 0.587, 0.114));
            float lSE = dot(texture2D(u_image, p + vec2(d.x, d.y)).rgb, vec3(0.299, 0.587, 0.114));
            
            float dirX = -((lNW + lNE) - (lSW + lSE));
            float dirY =  ((lNW + lSW) - (lNE + lSE));
            
            vec2 dir = vec2(dirX, dirY);
            float dirReduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 0.0078125);
            float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
            
            dir = min(vec2(8.0, 8.0), max(vec2(-8.0, -8.0), dir * rcpDirMin)) * d;
            
            vec2 edgeDir = normalize(dir + vec2(0.00001)) * d;
            vec3 sampleA = texture2D(u_image, p + edgeDir).rgb;
            vec3 sampleB = texture2D(u_image, p - edgeDir).rgb;
            
            vec3 morphColor = c;
            float lA = dot(sampleA, vec3(0.299, 0.587, 0.114));
            float lB = dot(sampleB, vec3(0.299, 0.587, 0.114));
            
            if (lA < lC && lB < lC) {
                morphColor = mix(c, min(sampleA, sampleB), 0.6);
            } else if (lA > lC && lB > lC) {
                morphColor = mix(c, max(sampleA, sampleB), 0.6);
            }
            
            vec3 res1 = (texture2D(u_image, p + dir * (1.0/3.0 - 0.5)).rgb + texture2D(u_image, p + dir * (2.0/3.0 - 0.5)).rgb) * 0.5;
            vec3 res2 = res1 * 0.5 + (texture2D(u_image, p + dir * (0.0/3.0 - 0.5)).rgb + texture2D(u_image, p + dir * (3.0/3.0 - 0.5)).rgb) * 0.25;
            
            float lRes2 = dot(res2, vec3(0.299, 0.587, 0.114));
            vec3 fxaaColor = (lRes2 < lMin || lRes2 > lMax) ? res1 : res2;
            
            gl_FragColor = vec4(mix(morphColor, fxaaColor, 0.75), 1.0);
        }
    `;
    const { program, texture, positionBuffer } = drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();
    if (gl.getError() === gl.OUT_OF_MEMORY || gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM or Context Lost in renderAntiJaggies'); throw new Error('OOM');
    }

    const ctx = getCanvas2DContext(canvas);
    ctx.drawImage(gl.canvas, 0, 0, cw, ch);

    gl.deleteTexture(texture);
    gl.deleteBuffer(positionBuffer);
}

function renderAdptvShogaPlus(img, canvas, cw, ch, texW, texH, scale) {
    const gl = getGL();
    if (!gl) { console.error('GL context is null in renderAdptvShogaPlus'); return; }

    const vsSource = `
        attribute vec2 a_position;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_position * 0.5 + 0.5;
            v_texCoord.y = 1.0 - v_texCoord.y;
        }
    `;

    const fsSource = `
        precision highp float;
        varying vec2 v_texCoord;
        uniform sampler2D u_image;
        uniform vec2 u_texSize;
        uniform float u_scale;

        void main() {
            vec2 d_src = 1.0 / u_texSize;
            vec2 d_tgt = d_src / u_scale;
            vec2 p = v_texCoord;
            
            vec3 c = texture2D(u_image, p).rgb;
            
            vec3 n_low = texture2D(u_image, p + vec2(0.0, -d_src.y)).rgb;
            vec3 s_low = texture2D(u_image, p + vec2(0.0, d_src.y)).rgb;
            vec3 w_low = texture2D(u_image, p + vec2(-d_src.x, 0.0)).rgb;
            vec3 e_low = texture2D(u_image, p + vec2(d_src.x, 0.0)).rgb;
            
            vec3 nw_low = texture2D(u_image, p + vec2(-d_src.x, -d_src.y)).rgb;
            vec3 ne_low = texture2D(u_image, p + vec2(d_src.x, -d_src.y)).rgb;
            vec3 sw_low = texture2D(u_image, p + vec2(-d_src.x, d_src.y)).rgb;
            vec3 se_low = texture2D(u_image, p + vec2(d_src.x, d_src.y)).rgb;
            
            vec3 blur = (n_low + s_low + w_low + e_low) * 0.15 + (nw_low + ne_low + sw_low + se_low) * 0.1;
            vec3 delta = (c - blur) * 1.8;
            
            vec3 n = texture2D(u_image, p + vec2(0.0, -d_tgt.y)).rgb;
            vec3 s = texture2D(u_image, p + vec2(0.0, d_tgt.y)).rgb;
            vec3 w = texture2D(u_image, p + vec2(-d_tgt.x, 0.0)).rgb;
            vec3 e = texture2D(u_image, p + vec2(d_tgt.x, 0.0)).rgb;
            
            float lC = dot(c, vec3(0.299, 0.587, 0.114));
            float lN = dot(n, vec3(0.299, 0.587, 0.114));
            float lS = dot(s, vec3(0.299, 0.587, 0.114));
            float lW = dot(w, vec3(0.299, 0.587, 0.114));
            float lE = dot(e, vec3(0.299, 0.587, 0.114));
            
            float lMin = min(min(min(lC, lN), min(lS, lW)), lE);
            float lMax = max(max(max(lC, lN), max(lS, lW)), lE);
            float contrast = lMax - lMin;
            
            vec3 finalColor = c;
            
            if (contrast < 0.08) {
                finalColor = c + delta * 0.5;
            } else {
                vec3 nw = texture2D(u_image, p + vec2(-d_tgt.x, -d_tgt.y)).rgb;
                vec3 ne = texture2D(u_image, p + vec2(d_tgt.x, -d_tgt.y)).rgb;
                vec3 sw = texture2D(u_image, p + vec2(-d_tgt.x, d_tgt.y)).rgb;
                vec3 se = texture2D(u_image, p + vec2(d_tgt.x, d_tgt.y)).rgb;
                
                float lNW = dot(nw, vec3(0.299, 0.587, 0.114));
                float lNE = dot(ne, vec3(0.299, 0.587, 0.114));
                float lSW = dot(sw, vec3(0.299, 0.587, 0.114));
                float lSE = dot(se, vec3(0.299, 0.587, 0.114));
                
                float dirX = -((lNW + lNE) - (lSW + lSE));
                float dirY =  ((lNW + lSW) - (lNE + lSE));
                
                vec2 dir = vec2(dirX, dirY);
                float dirReduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 0.0078125);
                float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
                
                dir = min(vec2(8.0, 8.0), max(vec2(-8.0, -8.0), dir * rcpDirMin)) * d_tgt;
                
                vec2 edgeDir = normalize(dir + vec2(0.00001)) * d_tgt;
                vec3 sampleA = texture2D(u_image, p + edgeDir).rgb;
                vec3 sampleB = texture2D(u_image, p - edgeDir).rgb;
                
                vec3 morphColor = c;
                float lA = dot(sampleA, vec3(0.299, 0.587, 0.114));
                float lB = dot(sampleB, vec3(0.299, 0.587, 0.114));
                
                if (lA < lC && lB < lC) {
                    morphColor = mix(c, min(sampleA, sampleB), 0.6);
                } else if (lA > lC && lB > lC) {
                    morphColor = mix(c, max(sampleA, sampleB), 0.6);
                }
                
                vec3 res1 = (texture2D(u_image, p + dir * (1.0/3.0 - 0.5)).rgb + texture2D(u_image, p + dir * (2.0/3.0 - 0.5)).rgb) * 0.5;
                vec3 res2 = res1 * 0.5 + (texture2D(u_image, p + dir * (0.0/3.0 - 0.5)).rgb + texture2D(u_image, p + dir * (3.0/3.0 - 0.5)).rgb) * 0.25;
                
                float lRes2 = dot(res2, vec3(0.299, 0.587, 0.114));
                vec3 fxaaColor = (lRes2 < lMin || lRes2 > lMax) ? res1 : res2;
                
                vec3 baseColor = mix(morphColor, fxaaColor, 0.6);
                finalColor = baseColor + delta;
            }
            
            vec3 minC = min(min(min(c, n_low), min(s_low, w_low)), e_low);
            vec3 maxC = max(max(max(c, n_low), max(s_low, w_low)), e_low);
            vec3 minC_diag = min(min(min(nw_low, ne_low), min(sw_low, se_low)), minC);
            vec3 maxC_diag = max(max(max(nw_low, ne_low), max(sw_low, se_low)), maxC);
            
            vec3 overshoot = (maxC_diag - minC_diag) * 0.05;
            finalColor = clamp(finalColor, minC_diag - overshoot, maxC_diag + overshoot);
            
            gl_FragColor = vec4(finalColor, 1.0);
        }
    `;
    const { program, texture, positionBuffer } = drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH);
    gl.uniform1f(gl.getUniformLocation(program, 'u_scale'), scale);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();
    if (gl.getError() === gl.OUT_OF_MEMORY || gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM or Context Lost in renderAdptvShogaPlus'); throw new Error('OOM');
    }

    const ctx = getCanvas2DContext(canvas);
    ctx.drawImage(gl.canvas, 0, 0, cw, ch);

    gl.deleteTexture(texture);
    gl.deleteBuffer(positionBuffer);
}

function renderAnime4KLite(img, canvas, cw, ch, texW, texH) {
    const gl = getGL();
    if (!gl) { console.error('GL context is null in renderAnime4KLite'); return; }

    const vsSource = `
        attribute vec2 a_position;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_position * 0.5 + 0.5;
            v_texCoord.y = 1.0 - v_texCoord.y;
        }
    `;

    const fsSource = `
        precision highp float;
        varying vec2 v_texCoord;
        uniform sampler2D u_image;
        uniform vec2 u_texSize;

        void main() {
            vec2 d = 1.0 / u_texSize;
            vec3 c = texture2D(u_image, v_texCoord).rgb;
            
            vec3 u = texture2D(u_image, v_texCoord + vec2(0.0, -d.y)).rgb;
            vec3 d_c = texture2D(u_image, v_texCoord + vec2(0.0, d.y)).rgb;
            vec3 l = texture2D(u_image, v_texCoord + vec2(-d.x, 0.0)).rgb;
            vec3 r = texture2D(u_image, v_texCoord + vec2(d.x, 0.0)).rgb;
            
            vec3 min_c = min(min(u, d_c), min(l, r));
            vec3 max_c = max(max(u, d_c), max(l, r));
            
            vec3 blurred = (c + u + d_c + l + r) / 5.0;
            vec3 sharpened = c + (c - blurred) * 1.5;
            
            sharpened = clamp(sharpened, min_c, max_c);
            
            gl_FragColor = vec4(sharpened, 1.0);
        }
    `;
    const { program, texture, positionBuffer } = drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();
    if (gl.getError() === gl.OUT_OF_MEMORY || gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM or Context Lost in renderAnime4KLite'); throw new Error('OOM');
    }

    const ctx = getCanvas2DContext(canvas);
    ctx.drawImage(gl.canvas, 0, 0, cw, ch);

    gl.deleteTexture(texture);
    gl.deleteBuffer(positionBuffer);
}

function renderXBRZLite(img, canvas, cw, ch, texW, texH) {
    const gl = getGL();
    if (!gl) { console.error('GL context is null in renderXBRZLite'); return; }

    const vsSource = `
        attribute vec2 a_position;
        varying vec2 v_texCoord;
        void main() {
            gl_Position = vec4(a_position, 0.0, 1.0);
            v_texCoord = a_position * 0.5 + 0.5;
            v_texCoord.y = 1.0 - v_texCoord.y;
        }
    `;

    const fsSource = `
        precision highp float;
        varying vec2 v_texCoord;
        uniform sampler2D u_image;
        uniform vec2 u_texSize;

        void main() {
            vec2 d = 1.0 / u_texSize;
            vec2 p = v_texCoord;
            
            vec3 c = texture2D(u_image, p).rgb;
            vec3 u = texture2D(u_image, p + vec2(0.0, -d.y)).rgb;
            vec3 b = texture2D(u_image, p + vec2(0.0, d.y)).rgb;
            vec3 l = texture2D(u_image, p + vec2(-d.x, 0.0)).rgb;
            vec3 r = texture2D(u_image, p + vec2(d.x, 0.0)).rgb;
            
            float d_ul = length(u - l);
            float d_ur = length(u - r);
            float d_bl = length(b - l);
            float d_br = length(b - r);
            
            vec3 outColor = c;
            vec2 f = fract(p * u_texSize);
            
            if (f.x < 0.5 && f.y < 0.5 && d_ul < length(c - texture2D(u_image, p + vec2(-d.x, -d.y)).rgb)) {
                outColor = mix(c, (u+l)*0.5, 0.5);
            } else if (f.x > 0.5 && f.y < 0.5 && d_ur < length(c - texture2D(u_image, p + vec2(d.x, -d.y)).rgb)) {
                outColor = mix(c, (u+r)*0.5, 0.5);
            } else if (f.x < 0.5 && f.y > 0.5 && d_bl < length(c - texture2D(u_image, p + vec2(-d.x, d.y)).rgb)) {
                outColor = mix(c, (b+l)*0.5, 0.5);
            } else if (f.x > 0.5 && f.y > 0.5 && d_br < length(c - texture2D(u_image, p + vec2(d.x, d.y)).rgb)) {
                outColor = mix(c, (b+r)*0.5, 0.5);
            }
            
            gl_FragColor = vec4(outColor, 1.0);
        }
    `;
    const { program, texture, positionBuffer } = drawWebGL(gl, vsSource, fsSource, img, cw, ch, texW, texH);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.finish();
    if (gl.getError() === gl.OUT_OF_MEMORY || gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(positionBuffer);
        forceLoseContext(gl);
        console.error('OOM or Context Lost in renderXBRZLite'); throw new Error('OOM');
    }

    const ctx = getCanvas2DContext(canvas);
    ctx.drawImage(gl.canvas, 0, 0, cw, ch);

    gl.deleteTexture(texture);
    gl.deleteBuffer(positionBuffer);
}

function createStepDownscaledCanvas(srcImg, targetW, targetH) {
    let curW = srcImg.naturalWidth || srcImg.width;
    let curH = srcImg.naturalHeight || srcImg.height;
    if (curW === targetW && curH === targetH) {
        let c = document.createElement('canvas');
        c.width = targetW; c.height = targetH;
        c.getContext('2d', { alpha: false }).drawImage(srcImg, 0, 0);
        return c;
    }
    let curCanvas = document.createElement('canvas');
    if (curW * 0.5 >= targetW && curH * 0.5 >= targetH) {
        curW = Math.floor(curW * 0.5);
        curH = Math.floor(curH * 0.5);
    }
    curCanvas.width = curW;
    curCanvas.height = curH;
    let curCtx = curCanvas.getContext('2d', { alpha: false });
    curCtx.drawImage(srcImg, 0, 0, curW, curH);

    while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
        curW = Math.floor(curW * 0.5);
        curH = Math.floor(curH * 0.5);
        let nextCanvas = document.createElement('canvas');
        nextCanvas.width = curW;
        nextCanvas.height = curH;
        let nextCtx = nextCanvas.getContext('2d', { alpha: false });
        nextCtx.drawImage(curCanvas, 0, 0, curW, curH);
        curCanvas.width = 0; curCanvas.height = 0;
        curCanvas = nextCanvas;
    }

    let finalCanvas = document.createElement('canvas');
    finalCanvas.width = targetW;
    finalCanvas.height = targetH;
    let finalCtx = finalCanvas.getContext('2d', { alpha: false });
    finalCtx.drawImage(curCanvas, 0, 0, targetW, targetH);
    curCanvas.width = 0; curCanvas.height = 0;
    return finalCanvas;
}

async function performUpscale(srcImg, actualMode, renderRatio, targetRatio, nw, nh, upscaleW, upscaleH, isValid) {
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = upscaleW;
    finalCanvas.height = upscaleH;
    const finalCtx = finalCanvas.getContext('2d', { alpha: false });

    const PADDING = 4;
    let TILE_SIZE = Math.floor(MAX_GL_TEXTURE_SIZE / renderRatio) - (PADDING * 2);
    let maxTileSize = isLowEndHardware ? 512 : 1024;
    TILE_SIZE = Math.max(256, Math.min(maxTileSize, TILE_SIZE));

    const chunkCanvas = document.createElement('canvas');
    const chunkCtx = chunkCanvas.getContext('2d', { alpha: false });
    const upChunkCanvas = document.createElement('canvas');
    const intermediateCanvas = actualMode === 'FSR' ? document.createElement('canvas') : null;

    for (let y = 0; y < nh; y += TILE_SIZE) {
        for (let x = 0; x < nw; x += TILE_SIZE) {
            if (isValid && !isValid()) {
                chunkCanvas.width = 0; chunkCanvas.height = 0;
                upChunkCanvas.width = 0; upChunkCanvas.height = 0;
                if (intermediateCanvas) { intermediateCanvas.width = 0; intermediateCanvas.height = 0; }
                finalCanvas.width = 0; finalCanvas.height = 0;
                return null;
            }

            const srcX = Math.max(0, x - PADDING);
            const srcY = Math.max(0, y - PADDING);
            const srcW = Math.min(nw - srcX, TILE_SIZE + (x - srcX) + PADDING);
            const srcH = Math.min(nh - srcY, TILE_SIZE + (y - srcY) + PADDING);

            chunkCanvas.width = srcW;
            chunkCanvas.height = srcH;
            chunkCtx.drawImage(srcImg, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);

            const upChunkW = Math.ceil(srcW * renderRatio);
            const upChunkH = Math.ceil(srcH * renderRatio);
            upChunkCanvas.width = upChunkW;
            upChunkCanvas.height = upChunkH;

            if (actualMode === 'FSR') {
                intermediateCanvas.width = upChunkW;
                intermediateCanvas.height = upChunkH;
                renderFSR(chunkCanvas, intermediateCanvas, upChunkW, upChunkH, srcW, srcH, 0.2);
                renderAntiJaggies(intermediateCanvas, upChunkCanvas, upChunkW, upChunkH, upChunkW, upChunkH);
            } else if (actualMode === 'ANIME4K') {
                renderAnime4KLite(chunkCanvas, upChunkCanvas, upChunkW, upChunkH, srcW, srcH);
            } else if (actualMode === 'XBRZ') {
                renderXBRZLite(chunkCanvas, upChunkCanvas, upChunkW, upChunkH, srcW, srcH);
            } else if (actualMode === 'ADPTV_SHOGA') {
                renderAdptvShogaPlus(chunkCanvas, upChunkCanvas, upChunkW, upChunkH, srcW, srcH, renderRatio);
            }

            let finalChunk = upChunkCanvas;
            if (renderRatio > targetRatio) {
                const downW = Math.ceil(srcW * targetRatio);
                const downH = Math.ceil(srcH * targetRatio);
                finalChunk = createStepDownscaledCanvas(upChunkCanvas, downW, downH);
            }

            const outX = Math.round((x - srcX) * targetRatio);
            const outY = Math.round((y - srcY) * targetRatio);
            const outW = Math.round(Math.min(TILE_SIZE, nw - x) * targetRatio);
            const outH = Math.round(Math.min(TILE_SIZE, nh - y) * targetRatio);
            const destX = Math.round(x * targetRatio);
            const destY = Math.round(y * targetRatio);

            const overlap = 4;
            const drawW = Math.min(outW + overlap, finalChunk.width - outX, upscaleW - destX);
            const drawH = Math.min(outH + overlap, finalChunk.height - outY, upscaleH - destY);

            finalCtx.drawImage(
                finalChunk,
                outX, outY, drawW, drawH,
                destX, destY, drawW, drawH
            );

            if (finalChunk !== upChunkCanvas) {
                finalChunk.width = 0; finalChunk.height = 0;
            }

            await new Promise(r => setTimeout(r, 0));
        }
    }

    chunkCanvas.width = 0;
    chunkCanvas.height = 0;
    upChunkCanvas.width = 0;
    upChunkCanvas.height = 0;
    if (intermediateCanvas) {
        intermediateCanvas.width = 0;
        intermediateCanvas.height = 0;
    }

    return finalCanvas;
}

async function processNextPreload() {
    const generation = preloadGeneration;
    const sourceFiles = files;
    const sourceMode = upscaleMode;
    const isCurrentPreload = () => generation === preloadGeneration &&
        sourceFiles === files && sourceMode === upscaleMode && viewMode === 'VIEWER';
    if (upscaleMode === 'OFF' || viewMode !== 'VIEWER') {
        isPreloading = false;
        return;
    }
    if (shouldDeferPreloadWork()) {
        schedulePreloadNext(PRELOAD_DELAY_DEFER, generation);
        return;
    }

    let targetIndex = -1;
    let targetCheckRatio = -1;
    let MAX_PRELOAD = isLowEndHardware ? 2 : 16;
    let actualMode = upscaleMode;
    let isBilinear = actualMode === 'BILINEAR';
    let preloadLogQueue = [];
    let targetItemMode = actualMode;
    let targetItemIsBilinear = isBilinear;

    for (let i = 1; i <= MAX_PRELOAD; i++) {
        let rightIdx = currentIndex + i;
        let leftIdx = currentIndex - i;
        let checkOrder = readDir === 'LTR' ? [rightIdx, leftIdx] : [leftIdx, rightIdx];

        for (let idx of checkOrder) {
            if (idx >= 0 && idx < files.length) {
                if (files[idx] && files[idx].isBroken) continue;

                let isAnim = await checkAnimated(files[idx]);
                if (!isCurrentPreload()) return;
                if (shogaVerboseMediaLogs) preloadLogQueue.push(`[Index ${idx}] Type: ${files[idx]?.type}, isAnim: ${isAnim}`);
                if (isAnim || isVideoFileLike(files[idx])) {
                    if (shogaVerboseMediaLogs) preloadLogQueue.push(` -> Skipped (Anim/Video)`);
                    continue;
                }

                if (files[idx].isJellyfin) continue;
                if (typeof adaptiveLocalExceedsDisplay === 'function' && await adaptiveLocalExceedsDisplay(files[idx], getCurrentLayoutMode() === 'SPREAD')) {
                    if (!isCurrentPreload()) return;
                    continue;
                }
                if (!isCurrentPreload()) return;
                const origUrl = getFileUrl(idx);
                let itemMode = actualMode;
                let itemIsBilinear = isBilinear;
                let checkRatio = (isHighMemMode && is4xEnabled && !itemIsBilinear && itemMode !== 'ADPTV_SHOGA') ? 4.0 : (itemIsBilinear ? 1.0 : 2.0);

                if (itemMode === 'ADPTV_SHOGA') {
                    if (files[idx].nw) {
                        let displayW = window.innerWidth * currentZoom;
                        let displayH = window.innerHeight * currentZoom;
                        if (getCurrentLayoutMode() === 'SPREAD' && getSpreadGroup(idx).length === 2) displayW *= 0.5;
                        let dRatio = displayW / files[idx].nw;
                        checkRatio = Math.ceil(dRatio * 10) / 10;
                        if (checkRatio < 0.1) checkRatio = 0.1;
                        const maxArea = getDynamicMaxArea();
                        while ((files[idx].nw * checkRatio * files[idx].nh * checkRatio > maxArea || files[idx].nw * checkRatio > 16384 || files[idx].nh * checkRatio > 16384) && checkRatio > 1.0) {
                            checkRatio = Math.max(1.0, checkRatio - 0.1);
                        }
                        checkRatio = Math.round(checkRatio * 10) / 10;

                        if (checkRatio < 1.0 && (files[idx].nw >= displayW * 2 || files[idx].nh >= displayH * 2)) {
                            itemMode = 'BILINEAR';
                            itemIsBilinear = true;
                            checkRatio = 1.0;
                        }
                    } else {
                        checkRatio = -1;
                    }
                }

                let needsProcessing = true;
                if (checkRatio === -1) {
                    needsProcessing = false;
                    if (shogaVerboseMediaLogs) preloadLogQueue.push(` -> Needs Dimension Data`);
                } else {
                    for (let [key, cacheVal] of upscaleCache.entries()) {
                        if (key.startsWith(origUrl + '_' + itemMode + '_')) {
                            let cachedRatio = parseFloat(key.split('_').pop());
                            if (!isNaN(cachedRatio) && cachedRatio >= checkRatio) {
                                needsProcessing = false;
                                if (shogaVerboseMediaLogs) preloadLogQueue.push(cacheVal === 'error' ? ' -> Failed (retry on mode change)' : ' -> Already processed');
                                break;
                            }
                        }
                    }
                }

                if (needsProcessing) {
                    targetIndex = idx;
                    targetCheckRatio = checkRatio;
                    targetItemMode = itemMode;
                    targetItemIsBilinear = itemIsBilinear;
                    if (shogaVerboseMediaLogs) preloadLogQueue.push(` -> Selected for Preload (Target Ratio: ${checkRatio})`);
                    break;
                }
            }
        }
        if (targetIndex !== -1) break;
    }

    if (shogaVerboseMediaLogs && preloadLogQueue.length > 0) {
        console.groupCollapsed(`[Preload] Evaluated items`);
        console.log(preloadLogQueue.join('\n'));
        console.groupEnd();
    }

    if (targetIndex === -1) {
        isPreloading = false;
        return;
    }

    if (!isCurrentPreload()) return;
    const idx = targetIndex;
    const origUrl = getFileUrl(idx);
    actualMode = targetItemMode;
    isBilinear = targetItemIsBilinear;

    if (isBilinear) {
        const cacheKey = origUrl + '_' + actualMode + '_1';
        upscaleCache.set(cacheKey, origUrl);
        schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
        return;
    }

    const srcImg = new Image();
    srcImg.crossOrigin = "anonymous";
    srcImg.onload = async () => {
        if (!isCurrentPreload()) return;
        if (shouldDeferPreloadWork()) {
            schedulePreloadNext(PRELOAD_DELAY_DEFER, generation);
            return;
        }
        if (!isCurrentPreload() || !files[idx] || getFileUrl(idx) !== origUrl) {
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }
        const nw = srcImg.naturalWidth;
        const nh = srcImg.naturalHeight;
        if (!nw || !nh) {
            console.warn('Preload skipped: missing image dimensions');
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }

        if (files[idx] && !files[idx].nw) {
            files[idx].nw = nw;
            files[idx].nh = nh;
        }

        let originalTargetRatio = (isHighMemMode && is4xEnabled && !isBilinear && actualMode !== 'ADPTV_SHOGA') ? 4.0 : (isBilinear ? 1.0 : 2.0);
        let currentRatio = originalTargetRatio;
        let fallbackActive = false;

        if (actualMode === 'ADPTV_SHOGA') {
            let displayW = window.innerWidth * currentZoom;
            let displayH = window.innerHeight * currentZoom;
            if (getCurrentLayoutMode() === 'SPREAD' && getSpreadGroup(idx).length === 2) displayW *= 0.5;
            let dRatio = displayW / nw;
            currentRatio = Math.ceil(dRatio * 10) / 10;
            if (currentRatio < 0.1) currentRatio = 0.1;

            const maxArea = getDynamicMaxArea();
            while ((nw * currentRatio * nh * currentRatio > maxArea || nw * currentRatio > 16384 || nh * currentRatio > 16384) && currentRatio > 1.0) {
                currentRatio = Math.max(1.0, currentRatio - 0.1);
            }
            currentRatio = Math.round(currentRatio * 10) / 10;

            if (currentRatio < 1.0 && (nw >= displayW * 2 || nh >= displayH * 2)) {
                actualMode = 'BILINEAR';
                isBilinear = true;
                currentRatio = 1.0;
                originalTargetRatio = 1.0;
            } else {
                originalTargetRatio = currentRatio;
            }
        } else {
            if (originalTargetRatio === 4.0 && (nw * 4.0 > 16384 || nh * 4.0 > 16384)) {
                currentRatio = 2.0;
                fallbackActive = true;
            }
        }

        const cacheKey = origUrl + '_' + actualMode + '_' + originalTargetRatio;
        const actualCacheKey = origUrl + '_' + actualMode + '_' + currentRatio;

        if (viewMode !== 'VIEWER' || Math.abs(idx - currentIndex) > 16) {
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }

        if (upscaleCache.has(cacheKey)) {
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }

        const work = beginUpscaleWork(cacheKey, actualCacheKey);
        if (!work) {
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }
        activePreloadCacheWork = work;
        const releaseWork = () => {
            releaseUpscaleWork(work);
            if (activePreloadCacheWork === work) activePreloadCacheWork = null;
        };
        const finishWork = value => {
            const committed = finishUpscaleWork(work, value);
            if (activePreloadCacheWork === work) activePreloadCacheWork = null;
            return committed;
        };

        const upscaleW = Math.ceil(nw * currentRatio);
        const upscaleH = Math.ceil(nh * currentRatio);

        if (actualMode !== 'ADPTV_SHOGA' && (upscaleW > 16384 || upscaleH > 16384)) {
            finishWork(origUrl);
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            return;
        }

        try {
            const runSinglePass = async (inputImg, inW, inH, ratio) => {
                return new Promise((resolve, reject) => {
                    let isValid = () => isCurrentPreload() && ownsUpscaleWork(work) && viewMode === 'VIEWER' && Math.abs(idx - currentIndex) <= 16 && !isPanning && !isDragging;
                    enqueueTask(
                        isValid,
                        async () => {
                            if (!isValid()) { resolve(null); return; }
                            try {
                                let outW = Math.ceil(inW * ratio);
                                let outH = Math.ceil(inH * ratio);
                                let resCanvas;

                                let renderRatio = ratio;
                                const bypassThreshold = isLowEndHardware ? 0.8 : (isHighMemMode ? 0.3 : 0.5);
                                let bypassSuperSampling = ratio <= bypassThreshold;

                                if (actualMode === 'ADPTV_SHOGA' && !bypassSuperSampling) {
                                    renderRatio = ratio < 1.0 ? 1.0 : Math.max(1.5, ratio);
                                    const maxArea = getDynamicMaxArea();
                                    while ((inW * renderRatio * inH * renderRatio > maxArea || inW * renderRatio > 16384 || inH * renderRatio > 16384) && renderRatio > ratio) {
                                        renderRatio = Math.max(ratio, renderRatio - 0.1);
                                    }
                                }

                                if ((actualMode !== 'ADPTV_SHOGA' && ratio < 1.0) || (actualMode === 'ADPTV_SHOGA' && bypassSuperSampling)) {
                                    resCanvas = createStepDownscaledCanvas(inputImg, outW, outH);
                                } else {
                                    let MAX_DIM = MAX_GL_TEXTURE_SIZE;
                                    let MAX_AREA = getDynamicMaxArea();
                                    let requiresTiling = (inW * renderRatio > MAX_DIM || inH * renderRatio > MAX_DIM || (inW * renderRatio) * (inH * renderRatio) > MAX_AREA);

                                    if (requiresTiling || renderRatio > ratio) {
                                        resCanvas = await performUpscale(inputImg, actualMode, renderRatio, ratio, inW, inH, outW, outH, isValid);
                                    } else {
                                        resCanvas = document.createElement('canvas');
                                        resCanvas.width = outW;
                                        resCanvas.height = outH;
                                        if (actualMode === 'FSR') {
                                            const intermediateCanvas = document.createElement('canvas');
                                            intermediateCanvas.width = outW;
                                            intermediateCanvas.height = outH;
                                            renderFSR(inputImg, intermediateCanvas, outW, outH, inW, inH, 0.2);
                                            renderAntiJaggies(intermediateCanvas, resCanvas, outW, outH, outW, outH);
                                            intermediateCanvas.width = 0; intermediateCanvas.height = 0;
                                        } else if (actualMode === 'ANIME4K') {
                                            renderAnime4KLite(inputImg, resCanvas, outW, outH, inW, inH);
                                        } else if (actualMode === 'XBRZ') {
                                            renderXBRZLite(inputImg, resCanvas, outW, outH, inW, inH);
                                        } else if (actualMode === 'ADPTV_SHOGA') {
                                            renderAdptvShogaPlus(inputImg, resCanvas, outW, outH, inW, inH, renderRatio);
                                        }
                                    }
                                }
                                resolve(resCanvas);
                            } catch (e) { reject(e); }
                        },
                        () => resolve(null)
                    );
                });
            };

            let finalCanvas;
            let pass1Canvas = null;
            if (currentRatio === 4.0) {
                pass1Canvas = await runSinglePass(srcImg, nw, nh, 2.0);
                if (!pass1Canvas) {
                    releaseWork();
                    schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
                    return;
                }
                finalCanvas = await runSinglePass(pass1Canvas, nw * 2.0, nh * 2.0, 2.0);
                pass1Canvas.width = 0; pass1Canvas.height = 0;
            } else {
                finalCanvas = await runSinglePass(srcImg, nw, nh, currentRatio);
            }
            if (!finalCanvas) {
                releaseWork();
                schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
                return;
            }

            if (!isCurrentPreload() || !ownsUpscaleWork(work)) {
                finalCanvas.width = 0; finalCanvas.height = 0;
                releaseWork();
                return;
            }
            const fileType = files[idx].type;
            const mime = (fileType === 'image/png' || fileType === 'image/webp' || fileType === 'image/gif') ? 'image/png' : 'image/jpeg';

            finalCanvas.toBlob(blob => {
                finalCanvas.width = 0; finalCanvas.height = 0;
                if (!isCurrentPreload() || !ownsUpscaleWork(work) || !files[idx] || getFileUrl(idx) !== origUrl) {
                    releaseWork();
                    return;
                }
                if (!blob) {
                    console.error('Preload Canvas toBlob failed');
                    finishWork('error');
                    schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
                    return;
                }
                const newUrl = URL.createObjectURL(blob);
                if (upscaleCache.size >= 64) {
                    const activeUrls = new Set();
                    for (let i = Math.max(0, currentIndex - 16); i <= Math.min(files.length - 1, currentIndex + 16); i++) {
                        if (files[i]) {
                            if (files[i].isJellyfin) activeUrls.add(getFileUrl(i));
                            else if (urlCache.has(i)) activeUrls.add(urlCache.get(i));
                        }
                    }
                    evictInactiveUpscaleCache(activeUrls);
                }
                if (!finishWork(newUrl)) {
                    safeRevokeBlobUrl(newUrl);
                    return;
                }

                clearTimeout(upscaleDebounceTimer);
                upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 100);

                schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
            }, mime, 0.92);
        } catch (e) {
            if (!isCurrentPreload() || !ownsUpscaleWork(work)) {
                releaseWork();
                return;
            }
            console.error('Preload upscaling process failed:', e);
            finishWork('error');
            schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
        }
    };
    srcImg.onerror = (err) => {
        if (!isCurrentPreload()) return;
        console.warn('Preload source image unavailable:', err);
        upscaleCache.set(origUrl + '_' + actualMode + '_' + targetCheckRatio, 'error');
        schedulePreloadNext(PRELOAD_DELAY_SHORT, generation);
    };
    srcImg.src = origUrl;
}

function startPreloadQueue() {
    if (upscaleMode === 'OFF' || viewMode !== 'VIEWER') return;
    if (isPreloading) return;
    isPreloading = true;
    processNextPreload();
}


function isViewerImageReady(img, file) {
    return img?.isConnected && img.tagName === 'IMG' && img._shogaSourceFile === file &&
        img._shogaLoadReady === true && img.complete && img.naturalWidth > 0;
}

function invalidateViewerImageSwap(img) {
    if (!img?.dataset) return;
    if (img._shogaUpscaleWork) {
        releaseUpscaleWork(img._shogaUpscaleWork);
        delete img._shogaUpscaleWork;
    }
    img._shogaSwapGeneration = (img._shogaSwapGeneration || 0) + 1;
    delete img.dataset.pendingSwapUrl;
    delete img.dataset.upscaleProcessingKey;
    delete img.pendingUpscaleSwap;
}

function handleViewerImageFailure(img, fileIndex, sourceFile, isCurrentLoad) {
    if (!isCurrentLoad() || files[fileIndex] !== sourceFile) return;
    img._shogaLoadReady = false;
    invalidateViewerImageSwap(img);
    if (viewMode !== 'VIEWER' || !dom.viewerContent.contains(img)) {
        img.dataset.loadFailed = 'true';
        return;
    }
    showImageRetryButton(img, fileIndex);
    if (sourceFile.isJellyfin) populateAdjacentViewerSlots(currentRenderToken);
}

function createJellyfinViewerRequestPool(getLimit, getPriority) {
    const pending = [];
    let active = 0;
    function pump() {
        while (active < getLimit() && pending.length) {
            let best = 0;
            for (let i = 1; i < pending.length; i++) {
                if (getPriority(pending[i].img) < getPriority(pending[best].img)) best = i;
            }
            const task = pending.splice(best, 1)[0];
            task.signal.removeEventListener('abort', task.cancel);
            if (task.signal.aborted) {
                task.resolve(null);
                continue;
            }
            active++;
            Promise.resolve().then(() => task.signal.aborted ? null : task.run())
                .then(task.resolve, task.reject).finally(() => {
                    active--;
                    pump();
                });
        }
    }
    return (img, signal, run) => new Promise((resolve, reject) => {
        if (signal.aborted) { resolve(null); return; }
        const task = { img, signal, run, resolve, reject };
        task.cancel = () => {
            const index = pending.indexOf(task);
            if (index >= 0) pending.splice(index, 1);
            resolve(null);
        };
        pending.push(task);
        signal.addEventListener('abort', task.cancel, { once: true });
        pump();
    });
}

const queueJellyfinViewerRequest = createJellyfinViewerRequestPool(
    () => isLowEndHardware ? 2 : 3,
    img => dom.viewerContent.contains(img) ? 0 : 1
);

function adaptiveResolutionBounds(viewWidth, viewHeight, dpr, screenWidth, screenHeight, zoom, spread, lowMemory) {
    const ratio = Number.isFinite(Number(dpr)) && Number(dpr) > 0 ? Number(dpr) : 1;
    const w = Math.max(1, Math.min(Number(viewWidth) || 1, Number(screenWidth) || Infinity));
    const h = Math.max(1, Math.min(Number(viewHeight) || 1, Number(screenHeight) || Infinity));
    const z = Math.max(1, Number(zoom) || 1);
    const tier = z <= 1.2 ? 1 : Math.pow(1.5, Math.ceil(Math.log(z / 1.2) / Math.log(1.5) - 1e-9));
    const baseWidth = Math.max(1, Math.floor(w * ratio / (spread ? 2 : 1)));
    const baseHeight = Math.max(1, Math.floor(h * ratio));
    const width = baseWidth * tier, height = baseHeight * tier;
    const maxPixels = lowMemory ? 8000000 : 20000000;
    const maxEdge = lowMemory ? 8192 : 12000;
    const cap = Math.min(1, maxEdge / width, maxEdge / height, Math.sqrt(maxPixels / (width * height)));
    return { width: Math.max(1, Math.floor(width * cap)), height: Math.max(1, Math.floor(height * cap)),
        baseWidth, baseHeight, zoom: z, original: false };
}

function viewerResolutionPlan(img, file, zoom = 1) {
    const slot = img.parentElement || dom.viewerContent;
    const spread = img.classList.contains('spread-left') || img.classList.contains('spread-right');
    const plan = adaptiveResolutionBounds(slot.clientWidth || window.innerWidth, slot.clientHeight || window.innerHeight,
        window.devicePixelRatio, window.screen?.width, window.screen?.height, zoom, spread, isLowEndHardware);
    const width = file._shogaAdaptiveNativeWidth, height = file._shogaAdaptiveNativeHeight;
    const originalSafe = width * height <= (isLowEndHardware ? 8000000 : 20000000) &&
        Math.max(width, height) <= (isLowEndHardware ? 8192 : 12000);
    const nativeDemand = plan.zoom >= 2 && plan.baseWidth * plan.zoom >= width * 0.9 &&
        plan.baseHeight * plan.zoom >= height * 0.9;
    plan.original = !!(width && height && originalSafe && (nativeDemand ||
        (!file.isJellyfin && width <= plan.width && height <= plan.height && plan.zoom <= 1.2)));
    plan.nativeWidth = width;
    plan.nativeHeight = height;
    return plan;
}

async function adaptiveLocalExceedsDisplay(file, spread = false) {
    if (!isAdaptiveLocalCandidate(file) || !await getAdaptiveLocalDimensions(file)) return false;
    const plan = adaptiveResolutionBounds(window.innerWidth, window.innerHeight, window.devicePixelRatio,
        window.screen?.width, window.screen?.height, 1, spread, isLowEndHardware);
    return file._shogaAdaptiveNativeWidth > plan.width || file._shogaAdaptiveNativeHeight > plan.height;
}

function isAdaptiveLocalCandidate(file) {
    return !!file && !file.isJellyfin && /^image\/(?:jpeg|png|webp)$/.test(file.type || '') &&
        typeof createImageBitmap === 'function';
}

function adaptiveJpegOrientation(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return 1;
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const length = view.getUint16(offset + 2), end = offset + 2 + length;
        if (length < 2 || end > bytes.length) break;
        if (marker === 0xe1 && length >= 16 && view.getUint32(offset + 4) === 0x45786966 &&
            view.getUint16(offset + 8) === 0) {
            const tiff = offset + 10, endian = view.getUint16(tiff);
            if (endian !== 0x4949 && endian !== 0x4d4d) return 1;
            const little = endian === 0x4949;
            if (view.getUint16(tiff + 2, little) !== 42) return 1;
            const ifd = tiff + view.getUint32(tiff + 4, little);
            if (ifd < tiff || ifd + 2 > end) return 1;
            const count = view.getUint16(ifd, little);
            for (let i = 0; i < count; i++) {
                const p = ifd + 2 + i * 12;
                if (p + 12 > end) return 1;
                if (view.getUint16(p, little) === 0x0112 && view.getUint16(p + 2, little) === 3 &&
                    view.getUint32(p + 4, little) === 1) return view.getUint16(p + 8, little);
            }
        }
        offset = end;
    }
    return 1;
}

function adaptivePngMayAnimate(bytes) {
    if (bytes.length < 8) return true;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 8; offset + 8 <= bytes.length;) {
        const length = view.getUint32(offset), type = view.getUint32(offset + 4);
        if (type === 0x6163544c) return true;
        if (type === 0x49444154) return false;
        if (length > bytes.length - offset - 12) return true;
        offset += length + 12;
    }
    return true;
}

async function getAdaptiveLocalDimensions(file) {
    if (file._shogaAdaptiveNativeWidth && file._shogaAdaptiveNativeHeight) return true;
    if (file._shogaAdaptiveDimensionsChecked) return false;
    if (file._shogaAdaptiveDimensionsPending) return file._shogaAdaptiveDimensionsPending;
    file._shogaAdaptiveDimensionsPending = readAdaptiveLocalDimensions(file);
    try {
        return await file._shogaAdaptiveDimensionsPending;
    } finally {
        file._shogaAdaptiveDimensionsChecked = true;
        delete file._shogaAdaptiveDimensionsPending;
    }
}

async function readAdaptiveLocalDimensions(file) {
    try {
        const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
        const info = jellyfinOriginalImageInfo(bytes);
        let [width, height] = info?.dimensions || [];
        if (!width || !height) return false;
        if (info.mime === 'image/jpeg' && adaptiveJpegOrientation(bytes) >= 5) [width, height] = [height, width];
        if (info.mime === 'image/png' && adaptivePngMayAnimate(bytes)) return false;
        file._shogaAdaptiveNativeWidth = width;
        file._shogaAdaptiveNativeHeight = height;
        return true;
    } catch (_) {
        return false;
    }
}

async function adaptiveLocalBlob(file, plan, signal, width = file._shogaAdaptiveNativeWidth, height = file._shogaAdaptiveNativeHeight) {
    const targetWidth = Math.max(1, Math.floor(width * Math.min(1, plan.width / width, plan.height / height)));
    if (signal?.aborted || !Number.isFinite(targetWidth)) return null;
    let bitmap;
    const canvas = document.createElement('canvas');
    try {
        bitmap = await decodeThumbnailBitmap(file, { resizeWidth: targetWidth, resizeQuality: 'high' }, signal);
        if (signal?.aborted) return null;
        const scale = Math.min(1, plan.width / bitmap.width, plan.height / bitmap.height);
        canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
        canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
        const ctx = canvas.getContext('2d', { alpha: true });
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return await new Promise(resolve => canvas.toBlob(resolve,
            file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', 0.84));
    } finally {
        bitmap?.close?.();
        canvas.width = canvas.height = 0;
    }
}

async function prepareAdaptiveLocalImage(img, file, isCurrentLoad, originalUrl, isAnimated) {
    if (isAnimated && animationImageFormat(file) === 'gif') {
        const display = await viewerGifBlob(file);
        if (display === file || !isCurrentLoad()) return originalUrl;
        img.dataset.adaptiveBlobUrl = URL.createObjectURL(display);
        return img.dataset.adaptiveBlobUrl;
    }
    if (isAnimated || !isAdaptiveLocalCandidate(file) || !await getAdaptiveLocalDimensions(file) || !isCurrentLoad()) return originalUrl;
    const plan = viewerResolutionPlan(img, file);
    if (plan.original) {
        img._shogaAdaptiveResolution = { ...plan, original: true };
        return originalUrl;
    }
    const controller = new AbortController();
    img._fetchAbortController = controller;
    try {
        const blob = await adaptiveLocalBlob(file, plan, controller.signal);
        if (!blob || controller.signal.aborted || !isCurrentLoad()) return originalUrl;
        const url = URL.createObjectURL(blob);
        deleteUpscaleCacheForSource(originalUrl);
        img.dataset.adaptiveBlobUrl = url;
        img._shogaAdaptiveResolution = plan;
        return url;
    } catch (_) {
        if (isCurrentLoad()) img._shogaAdaptiveResolution = { ...plan, original: true };
        return originalUrl;
    } finally {
        if (img._fetchAbortController === controller) delete img._fetchAbortController;
    }
}

function rememberAdaptiveViewerDimensions(img, file) {
    const plan = img._shogaAdaptiveResolution;
    if (!plan || !img.naturalWidth || !img.naturalHeight ||
        img.src !== (img.dataset.jellyfinBlobUrl || img.dataset.adaptiveBlobUrl || img.dataset.originalUrl)) return;
    plan.pixelWidth = img.naturalWidth;
    plan.pixelHeight = img.naturalHeight;
    if (file.isJellyfin && !plan.reduced &&
        (plan.original || (img.naturalWidth < plan.width - 1 && img.naturalHeight < plan.height - 1))) {
        file._shogaAdaptiveNativeWidth = img.naturalWidth;
        file._shogaAdaptiveNativeHeight = img.naturalHeight;
    }
}

function adaptiveUpgradeFitsDemand(candidate, demand) {
    if (!candidate || !demand) return false;
    if (candidate.original && !demand.original) return false;
    return candidate.original || (candidate.width <= demand.width * 1.15 && candidate.height <= demand.height * 1.15);
}

function needsAdaptiveViewerUpgrade(current, target) {
    if (!current || current.original) return false;
    if (current.reduced && target.zoom <= 1.2 && target.baseWidth === current.baseWidth && target.baseHeight === current.baseHeight) return false;
    if (target.original) return true;
    if (target.nativeWidth && target.nativeHeight && current.pixelWidth >= target.nativeWidth &&
        current.pixelHeight >= target.nativeHeight) return false;
    return target.width > current.width * 1.12 || target.height > current.height * 1.12;
}

function settleAdaptiveViewerSwap(img, work, commit = false) {
    const swap = work?.swap;
    if (!swap) return;
    delete work.swap;
    if (img._shogaLoadEpoch !== swap.epoch || img._shogaSourceFile !== swap.file ||
        img._shogaAdaptiveUpgrade !== work) return;
    if (img.src === swap.url) {
        if (!commit) img.src = swap.previous;
    } else if (img.src !== swap.previous) return;
    img.onload = swap.onload;
    img.onerror = swap.onerror;
}

function cancelAdaptiveViewerUpgrade(img) {
    const work = img?._shogaAdaptiveUpgrade;
    if (!work) return;
    settleAdaptiveViewerSwap(img, work);
    delete img._shogaAdaptiveUpgrade;
    work.controller.abort();
    work.overlay?.remove();
}

let adaptiveViewerUpgradeTimer = null;

function scheduleAdaptiveViewerUpgrade() {
    clearTimeout(adaptiveViewerUpgradeTimer);
    if (viewMode !== 'VIEWER') return;
    adaptiveViewerUpgradeTimer = setTimeout(() => {
        adaptiveViewerUpgradeTimer = null;
        if (viewMode !== 'VIEWER') return;
        if (isDragging || isPanning || dom.body.classList.contains('animating')) {
            scheduleAdaptiveViewerUpgrade();
            return;
        }
        for (const img of dom.viewerContent.querySelectorAll('img.shoga-main-media:not(.crossfade-clone)')) {
            const file = img._shogaSourceFile;
            if (!file || !img._shogaAdaptiveResolution) continue;
            const target = viewerResolutionPlan(img, file, currentZoom);
            if (img._shogaAdaptiveUpgrade) {
                if (!needsAdaptiveViewerUpgrade(img._shogaAdaptiveResolution, target) ||
                    !adaptiveUpgradeFitsDemand(img._shogaAdaptiveUpgrade.target, target)) {
                    cancelAdaptiveViewerUpgrade(img);
                } else continue;
            }
            if (isViewerImageReady(img, file) && needsAdaptiveViewerUpgrade(img._shogaAdaptiveResolution, target)) {
                void upgradeAdaptiveViewerImage(img, file, target);
            }
        }
    }, 200);
}

async function upgradeAdaptiveViewerImage(img, file, target) {
    const key = [target.width, target.height, target.original].join(':');
    if (img._shogaAdaptiveFailure?.key === key && Date.now() - img._shogaAdaptiveFailure.at < 10000) return;
    const controller = new AbortController();
    const work = { controller, overlay: null, target };
    img._shogaAdaptiveUpgrade = work;
    const epoch = img._shogaLoadEpoch, token = currentRenderToken, index = Number(img.dataset.fileIndex);
    const current = () => img._shogaAdaptiveUpgrade === work && !controller.signal.aborted &&
        token === currentRenderToken && viewMode === 'VIEWER' && img.isConnected &&
        dom.viewerContent.contains(img) && files[index] === file && img._shogaSourceFile === file && img._shogaLoadEpoch === epoch;
    const oldPlan = img._shogaAdaptiveResolution, oldSrc = img.src;
    const urlKey = file.isJellyfin ? 'jellyfinBlobUrl' : 'adaptiveBlobUrl';
    const oldVariant = img.dataset[urlKey];
    let url = null, ownsUrl = false, committed = false, demandChanged = false;
    try {
        invalidateViewerImageSwap(img);
        if (file.isJellyfin) {
            let blob = img._shogaAdaptiveOriginalBlob;
            if (blob && !target.original) blob = await adaptiveLocalBlob(blob, target, controller.signal,
                file._shogaAdaptiveNativeWidth, file._shogaAdaptiveNativeHeight);
            else if (!blob) blob = await queueJellyfinViewerRequest(img, controller.signal, () => current() ?
                fetchJellyfinImageBlob(file, target.width, controller.signal, {
                    maxHeight: target.height, quality: 88, original: target.original
                }) : null);
            if (!blob || !current()) return;
            if (!target.original) {
                const bounded = await boundAdaptiveRemoteBlob(blob, target, controller.signal);
                if (!bounded || !current()) return;
                blob = bounded.blob;
            }
            url = URL.createObjectURL(blob);
            ownsUrl = true;
        } else if (target.original) {
            url = img.dataset.originalUrl;
        } else {
            const blob = await adaptiveLocalBlob(file, target, controller.signal);
            if (!blob || !current()) return;
            url = URL.createObjectURL(blob);
            ownsUrl = true;
        }
        if (!url || !current()) return;
        const overlay = new Image();
        work.overlay = overlay;
        overlay.decoding = 'async';
        overlay.src = url;
        await overlay.decode();
        if (!current()) return;
        const stillNeeded = viewerResolutionPlan(img, file, currentZoom);
        if (!needsAdaptiveViewerUpgrade(oldPlan, stillNeeded) || !adaptiveUpgradeFitsDemand(target, stillNeeded)) {
            demandChanged = true;
            return;
        }
        if (!target.original && overlay.naturalWidth <= (oldPlan.pixelWidth || img.naturalWidth) &&
            overlay.naturalHeight <= (oldPlan.pixelHeight || img.naturalHeight)) {
            if (file.isJellyfin && overlay.naturalWidth < target.width - 1 && overlay.naturalHeight < target.height - 1) {
                file._shogaAdaptiveNativeWidth = overlay.naturalWidth;
                file._shogaAdaptiveNativeHeight = overlay.naturalHeight;
            }
            img._shogaAdaptiveResolution = { ...target, pixelWidth: oldPlan.pixelWidth, pixelHeight: oldPlan.pixelHeight };
            committed = true;
            return;
        }
        const style = window.getComputedStyle(img);
        overlay.className = 'crossfade-clone' +
            (img.classList.contains('spread-left') ? ' spread-left' : img.classList.contains('spread-right') ? ' spread-right' : '');
        overlay.alt = '';
        overlay.setAttribute('aria-hidden', 'true');
        Object.assign(overlay.style, {
            position: 'absolute', left: img.offsetLeft + 'px', top: img.offsetTop + 'px',
            width: img.offsetWidth + 'px', height: img.offsetHeight + 'px',
            maxWidth: 'none', maxHeight: 'none', objectFit: style.objectFit, objectPosition: style.objectPosition,
            imageRendering: 'auto', pointerEvents: 'none', zIndex: '10', opacity: '0'
        });
        const duration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 180;
        overlay.style.transition = duration ? 'opacity 180ms ease-out' : 'none';
        img.parentElement.appendChild(overlay);
        void overlay.offsetWidth;
        overlay.style.opacity = '1';
        if (duration && !await waitForJellyfinImageRetry(controller.signal, {}, duration + 20)) return;
        if (!current()) return;
        const finalDemand = viewerResolutionPlan(img, file, currentZoom);
        if (!needsAdaptiveViewerUpgrade(oldPlan, finalDemand) || !adaptiveUpgradeFitsDemand(target, finalDemand)) {
            demandChanged = true;
            return;
        }
        const newPlan = { ...target, pixelWidth: overlay.naturalWidth, pixelHeight: overlay.naturalHeight };
        work.swap = { epoch, file, url, previous: oldSrc, onload: img.onload, onerror: img.onerror };
        img.onload = null;
        img.onerror = null;
        try {
            img.src = url;
            await img.decode();
            if (!current()) return;
            invalidateViewerImageSwap(img);
            deleteUpscaleCacheForSource(img.dataset.originalUrl);
            if (ownsUrl) img.dataset[urlKey] = url;
            else delete img.dataset[urlKey];
            img._shogaAdaptiveResolution = newPlan;
            rememberAdaptiveViewerDimensions(img, file);
            if (upscaleMode === 'OFF') delete img.dataset.upscaleAppliedTier;
            else img.dataset.upscaleAppliedTier = 'NATIVE_BILINEAR';
            img._shogaLoadReady = true;
            committed = true;
            ownsUrl = false;
            if (oldVariant && oldVariant !== url) safeRevokeBlobUrl(oldVariant);
            if (target.original) delete img._shogaAdaptiveOriginalBlob;
            delete img._shogaAdaptiveFailure;
        } finally {
            settleAdaptiveViewerSwap(img, work, committed);
        }
    } catch (_) {
        if (current()) img._shogaAdaptiveFailure = { key, at: Date.now() };
    } finally {
        work.overlay?.remove();
        if (ownsUrl && url) safeRevokeBlobUrl(url);
        if (img._shogaAdaptiveUpgrade === work) {
            delete img._shogaAdaptiveUpgrade;
            if ((committed || demandChanged) && img.isConnected && dom.viewerContent.contains(img) && token === currentRenderToken) {
                scheduleAdaptiveViewerUpgrade();
                if (committed) {
                    clearTimeout(upscaleDebounceTimer);
                    upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
                }
            }
        }
        releaseDeferredBlobUrls();
    }
}

async function boundAdaptiveRemoteBlob(blob, plan, signal, knownAnimated = false) {
    const bytes = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    const info = jellyfinOriginalImageInfo(bytes);
    let [width, height] = info?.dimensions || [];
    if (info?.mime === 'image/jpeg' && adaptiveJpegOrientation(bytes) >= 5) [width, height] = [height, width];
    const animated = knownAnimated || blob.type === 'image/gif' || blob.type === 'image/apng' ||
        info?.mime === 'image/gif' || (info?.mime === 'image/png' && adaptivePngMayAnimate(bytes)) ||
        (info?.mime === 'image/webp' && bytes.length >= 21 &&
            String.fromCharCode(...bytes.slice(12, 16)) === 'VP8X' && (bytes[20] & 2) !== 0);
    if (signal?.aborted) return null;
    if (animated || plan.original || !width || !height || (width <= plan.width && height <= plan.height)) {
        return { blob, animated, width, height, original: !!blob._shogaOriginal };
    }
    if (Math.max(width, height) > 16384 || width * height > (isLowEndHardware ? 20000000 : 48000000)) {
        throw jellyfinImageSizeError();
    }
    const derivative = await adaptiveLocalBlob(blob, plan, signal, width, height);
    if (signal?.aborted) return null;
    if (!derivative) throw new Error('Image resizing failed.');
    return { blob: derivative, animated: false, width, height, original: false,
        source: blob._shogaOriginal ? blob : null };
}

async function fetchViewerJellyfinImage(img, sourceFile, isCurrentLoad, fallback = false) {
    img._fetchAbortController?.abort();
    const controller = new AbortController();
    img._fetchAbortController = controller;
    try {
        let blob;
        let reduced = fallback;
        const format = animationImageFormat(sourceFile);
        let preserveAnimation = sourceFile.isAnimated === true ||
            (['gif', 'apng', 'webp', 'png'].includes(format) && sourceFile.isAnimated !== false);
        const plan = viewerResolutionPlan(img, sourceFile);
        const preview = img._shogaPreviewRequest;
        const previewSize = viewerPreviewSize(sourceFile);
        if (preview?.ready && previewSize && dom.viewerContent.contains(img)) {
            await Promise.race([preview.ready, waitForJellyfinImageRetry(controller.signal, {}, previewSize <= 240 ? 700 : 400)]);
            if (controller.signal.aborted || !isCurrentLoad()) return null;
        }
        let requestedPlan = plan;
        for (let attempt = 0; attempt < 3; attempt++) {
            if (!isCurrentLoad() || controller.signal.aborted) return null;
            try {
                requestedPlan = reduced ? { ...plan, width: Math.max(1, Math.floor(plan.width / 2)),
                    height: Math.max(1, Math.floor(plan.height / 2)), reduced: true } : plan;
                blob = await queueJellyfinViewerRequest(img, controller.signal, async () => {
                    if (!isCurrentLoad() || controller.signal.aborted) return null;
                    if (preserveAnimation && sourceFile.isAnimated === undefined && ['webp', 'png'].includes(format)) {
                        const animated = await probeJellyfinAnimation(sourceFile, format, controller.signal);
                        if (!isCurrentLoad() || controller.signal.aborted) return null;
                        if (animated !== null) sourceFile.isAnimated = animated;
                        preserveAnimation = animated !== false;
                    }
                    return jellyfinImageBlob(sourceFile, requestedPlan.width, controller.signal, {
                        maxHeight: requestedPlan.height, reduced, quality: reduced ? 72 : 86, original: preserveAnimation
                    });
                });
                break;
            } catch (error) {
                if (!isCurrentLoad() || controller.signal.aborted) return null;
                if (attempt === 2 || !dom.viewerContent.contains(img)) throw error;
                if (preserveAnimation && error?.code === 'JELLYFIN_IMAGE_TOO_LARGE') throw error;
                if (!reduced && error?.code === 'JELLYFIN_IMAGE_TOO_LARGE') {
                    reduced = true;
                    continue;
                }
                if (!isRetryableJellyfinImageError(error) ||
                    !await waitForJellyfinImageRetry(controller.signal, error, 300 * (attempt + 1))) {
                    if (!isCurrentLoad() || controller.signal.aborted) return null;
                    throw error;
                }
            }
        }
        if (!blob || !isCurrentLoad() || controller.signal.aborted) return null;
        const bounded = await boundAdaptiveRemoteBlob(blob, requestedPlan, controller.signal,
            sourceFile.isAnimated === true || format === 'gif' || format === 'apng');
        if (!bounded || !isCurrentLoad() || controller.signal.aborted) return null;
        if (bounded.animated || blob._shogaOriginal) sourceFile.isAnimated = bounded.animated;
        if (bounded.source || bounded.original) {
            if (bounded.width && bounded.height) {
                sourceFile._shogaAdaptiveNativeWidth = bounded.width;
                sourceFile._shogaAdaptiveNativeHeight = bounded.height;
            }
            if (bounded.source?.size <= (isLowEndHardware ? 8 : 24) * 1024 * 1024) {
                img._shogaAdaptiveOriginalBlob = bounded.source;
            }
        }
        blob = format === 'gif' ? await viewerGifBlob(bounded.blob) : bounded.blob;
        if (!isCurrentLoad() || controller.signal.aborted) return null;
        const blobUrl = URL.createObjectURL(blob);
        if (!bounded.animated) img._shogaAdaptiveResolution = { ...requestedPlan, original: bounded.original };
        else delete img._shogaAdaptiveResolution;
        const previous = img.dataset.jellyfinBlobUrl;
        img.dataset.jellyfinBlobUrl = blobUrl;
        if (previous && previous !== blobUrl) safeRevokeBlobUrl(previous);
        sourceFile.size = blob.size;
        return blobUrl;
    } finally {
        if (img._fetchAbortController === controller) delete img._fetchAbortController;
    }
}

async function recoverViewerImage(img, fileIndex, sourceFile, isCurrentLoad, decodeFailed = false) {
    if (!isCurrentLoad() || !img.complete || (!decodeFailed && img.naturalWidth > 0) || img._shogaRecovering ||
        (img.getAttribute && !img.getAttribute('src'))) return;
    img._shogaLoadReady = false;
    img._shogaRecovering = true;
    try {
        const original = getRenderableOriginalUrl(img);
        const failedTier = img.dataset.upscaleAppliedTier || img.dataset.upscaleProcessingKey;
        const failedSource = img.src;
        invalidateViewerImageSwap(img);
        delete img.dataset.upscaleAppliedTier;
        if (failedTier && upscaleCache.get(failedTier) === failedSource) {
            upscaleCache.set(failedTier, 'error');
            revokeUnretainedCachedUrls(new Set([failedSource]));
        }
        if (original && failedSource && failedSource !== original) {
            img.src = original;
            return;
        }
        img._shogaRetryCount = (img._shogaRetryCount || 0) + 1;
        if (img._shogaRetryCount > 2) {
            handleViewerImageFailure(img, fileIndex, sourceFile, isCurrentLoad);
            return;
        }
        if (sourceFile.isJellyfin) {
            const blobUrl = await fetchViewerJellyfinImage(img, sourceFile, isCurrentLoad, true);
            if (blobUrl && isCurrentLoad()) img.src = blobUrl;
        } else {
            if (!isCurrentLoad()) return;
            const oldUrl = img.dataset.originalUrl;
            if (img.dataset.adaptiveBlobUrl) {
                const derivative = img.dataset.adaptiveBlobUrl;
                delete img.dataset.adaptiveBlobUrl;
                delete img._shogaAdaptiveResolution;
                safeRevokeBlobUrl(derivative);
            }
            const newUrl = URL.createObjectURL(sourceFile);
            setCachedUrl(fileIndex, newUrl);
            deleteUpscaleCacheForSource(oldUrl);
            img.dataset.originalUrl = newUrl;
            img.src = newUrl;
        }
    } catch (error) {
        if (isCurrentLoad()) handleViewerImageFailure(img, fileIndex, sourceFile, isCurrentLoad);
    } finally {
        if (isCurrentLoad()) img._shogaRecovering = false;
    }
}

const executeCrossfadeSwap = (img, targetUrl, tierName) => {
    const fIdx = parseInt(img.dataset.fileIndex, 10);
    const fileObj = !isNaN(fIdx) ? files[fIdx] : null;
    if (!targetUrl || !fileObj || img._shogaAdaptiveUpgrade || !isViewerImageReady(img, fileObj) || !img.parentElement) return;
    lockMediaElementToOriginalDimensions(img, fileObj);

    if (img.src === targetUrl || img.dataset.pendingSwapUrl === targetUrl) {
        if (img.src === targetUrl) {
            if (tierName) {
                img.dataset.upscaleAppliedTier = tierName;
                if (tierName === 'NATIVE_BILINEAR') delete img.dataset.upscaleProcessingKey;
            } else {
                delete img.dataset.upscaleAppliedTier;
                delete img.dataset.upscaleProcessingKey;
            }
        }
        return;
    }

    const swapGeneration = (img._shogaSwapGeneration || 0) + 1;
    img._shogaSwapGeneration = swapGeneration;
    const isCurrentSwap = () => viewMode === 'VIEWER' && img.isConnected && files[fIdx] === fileObj &&
        img._shogaSourceFile === fileObj && img._shogaSwapGeneration === swapGeneration &&
        img.dataset.pendingSwapUrl === targetUrl;
    let zoom = img.closest('#viewer-content') ? currentZoom : 1;
    if (zoom > 1.1) {
        img.dataset.pendingSwapUrl = targetUrl;
        const loader = new Image();
        loader.onload = () => {
            if (!isCurrentSwap()) return;
            loader.decode().then(() => {
                if (!isCurrentSwap()) return;

                const computedStyle = window.getComputedStyle(img);
                const overlay = new Image();
                overlay.src = targetUrl;
                overlay.className = img.className;
                overlay.classList.add('crossfade-clone');
                if (tierName) overlay.dataset.upscaleAppliedTier = tierName;

                overlay.style.cssText = img.style.cssText;
                overlay.style.position = 'absolute';
                overlay.style.width = img.offsetWidth + 'px';
                overlay.style.height = img.offsetHeight + 'px';
                overlay.style.left = img.offsetLeft + 'px';
                overlay.style.top = img.offsetTop + 'px';
                overlay.style.zIndex = '10';
                overlay.style.opacity = '1';
                overlay.style.transition = 'none';
                overlay.style.pointerEvents = 'none';
                overlay.style.objectFit = computedStyle.objectFit;
                overlay.style.objectPosition = computedStyle.objectPosition;
                overlay.style.willChange = 'opacity, transform';
                overlay.style.transform = 'translateZ(0)';

                img.parentElement.style.position = 'relative';
                img.parentElement.appendChild(overlay);

                img.src = targetUrl;
                if (tierName) {
                    img.dataset.upscaleAppliedTier = tierName;
                    if (tierName === 'NATIVE_BILINEAR') delete img.dataset.upscaleProcessingKey;
                } else {
                    delete img.dataset.upscaleAppliedTier;
                    delete img.dataset.upscaleProcessingKey;
                }

                img.decode().then(() => {
                    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                }).catch(() => {
                    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                });
            }).catch(() => {
                if (!isCurrentSwap()) return;
                img.src = targetUrl;
                if (tierName) {
                    img.dataset.upscaleAppliedTier = tierName;
                    if (tierName === 'NATIVE_BILINEAR') delete img.dataset.upscaleProcessingKey;
                } else {
                    delete img.dataset.upscaleAppliedTier;
                    delete img.dataset.upscaleProcessingKey;
                }
            });
        };
        loader.onerror = () => {
            if (isCurrentSwap()) {
                delete img.dataset.pendingSwapUrl;
                if (img.dataset.upscaleProcessingKey === tierName) delete img.dataset.upscaleProcessingKey;
            }
        };
        loader.src = targetUrl;
        return;
    }

    img.dataset.pendingSwapUrl = targetUrl;

    const preloader = new Image();
    preloader.onload = () => {
        if (!isCurrentSwap()) return;
        if (!img.parentElement || !img.isConnected) return;

        img.parentElement.style.position = 'relative';

        const overlay = new Image();
        overlay.src = targetUrl;
        overlay.className = img.className;
        overlay.classList.add('crossfade-clone');
        if (tierName) {
            overlay.dataset.upscaleAppliedTier = tierName;
        }

        const computedStyle = window.getComputedStyle(img);

        overlay.style.cssText = img.style.cssText;
        overlay.style.position = 'absolute';
        overlay.style.width = img.offsetWidth + 'px';
        overlay.style.height = img.offsetHeight + 'px';
        overlay.style.left = img.offsetLeft + 'px';
        overlay.style.top = img.offsetTop + 'px';
        overlay.style.zIndex = '10';
        overlay.style.opacity = '0';
        overlay.style.transition = 'opacity 1.5s ease-in-out';
        overlay.style.pointerEvents = 'none';
        overlay.style.objectFit = computedStyle.objectFit;
        overlay.style.objectPosition = computedStyle.objectPosition;
        overlay.style.willChange = 'opacity, transform';
        overlay.style.transform = 'translateZ(0)';

        img.parentElement.appendChild(overlay);

        overlay.decode().then(() => {
            if (!img.isConnected) {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                return;
            }
            if (!isCurrentSwap()) {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                return;
            }

            void overlay.offsetWidth;

            overlay.style.opacity = '1';
            setTimeout(() => {
                if (!img.isConnected) {
                    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                    return;
                }
                if (isCurrentSwap()) {
                    img.src = targetUrl;
                    if (tierName) {
                        img.dataset.upscaleAppliedTier = tierName;
                        if (tierName === 'NATIVE_BILINEAR') delete img.dataset.upscaleProcessingKey;
                    } else {
                        delete img.dataset.upscaleAppliedTier;
                        delete img.dataset.upscaleProcessingKey;
                    }

                    img.decode().then(() => {
                        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                    }).catch(() => {
                        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                    });
                } else {
                    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                }
            }, 1550);
        }).catch(() => {
            if (!img.isConnected) {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                return;
            }
            if (isCurrentSwap()) {
                img.src = targetUrl;
                if (tierName) {
                    img.dataset.upscaleAppliedTier = tierName;
                    if (tierName === 'NATIVE_BILINEAR') delete img.dataset.upscaleProcessingKey;
                } else {
                    delete img.dataset.upscaleAppliedTier;
                    delete img.dataset.upscaleProcessingKey;
                }
            }
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        });
    };
    preloader.onerror = (err) => {
        console.warn('Crossfade image load failed:', err);
        if (isCurrentSwap()) {
            delete img.dataset.pendingSwapUrl;
            if (img.dataset.upscaleProcessingKey === tierName) delete img.dataset.upscaleProcessingKey;
        }
    };
    preloader.src = targetUrl;
};

function applyUpscaleOverlays() {
    if (upscaleMode === 'OFF' || viewMode !== 'VIEWER') return;
    if (dom.body.classList.contains('animating')) return;

    const imgs = dom.viewerContent.querySelectorAll('.shoga-main-media:not(.crossfade-clone)');
    const renderToken = currentRenderToken;

    const warningIds = {
        'FSR': 'warning-fsr',
        'ANIME4K': 'warning-anime4k',
        'XBRZ': 'warning-xbrz'
    };

    Object.values(warningIds).forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    let overlayLogQueue = [];

    Promise.all(Array.from(imgs).map(async (img) => {
        const fIdx = parseInt(img.dataset.fileIndex);
        if (isNaN(fIdx) || !files[fIdx] || files[fIdx].isBroken) return;
        const fileObj = files[fIdx];
        if (img._shogaAdaptiveUpgrade || !isViewerImageReady(img, fileObj) || !getRenderableOriginalUrl(img)) return;

        let isAnim = await checkAnimated(fileObj);
        if (renderToken !== currentRenderToken || viewMode !== 'VIEWER' ||
            files[fIdx] !== fileObj || !dom.viewerContent.contains(img) || img._shogaAdaptiveUpgrade || !isViewerImageReady(img, fileObj)) return;
        if (shogaVerboseMediaLogs) overlayLogQueue.push(`[Index ${fIdx}] Type: ${fileObj.type}, isAnim: ${isAnim}`);
        if (isAnim || isVideoFileLike(fileObj)) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> Skipped (Anim/Video)`);
            return;
        }

        let nw = img._shogaAdaptiveResolution?.pixelWidth || fileObj.nw;
        let nh = img._shogaAdaptiveResolution?.pixelHeight || fileObj.nh;
        if (!nw || !nh) {
            syncLoadedImageOriginalDimensions(img, fileObj);
            nw = fileObj.nw;
            nh = fileObj.nh;
            if (!nw || !nh) {
                if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> nw/nh missing, waiting for load.`);
                if (!img.complete) {
                    if (!img.dataset.loadListenerAttached) {
                        img.dataset.loadListenerAttached = 'true';
                        img.addEventListener('load', () => {
                            delete img.dataset.loadListenerAttached;
                            clearTimeout(upscaleDebounceTimer);
                            upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 100);
                        }, { once: true });
                    }
                }
                return;
            }
        }
        lockMediaElementToOriginalDimensions(img, fileObj);

        let actualMode = upscaleMode;
        let isBilinear = actualMode === 'BILINEAR';
        let originalTargetRatio = (isHighMemMode && is4xEnabled && !isBilinear && actualMode !== 'ADPTV_SHOGA') ? 4.0 : (isBilinear ? 1.0 : 2.0);
        let targetRatio = originalTargetRatio;

        let fallbackActive = false;

        if (actualMode === 'ADPTV_SHOGA') {
            let displayW = window.innerWidth * currentZoom;
            let displayH = window.innerHeight * currentZoom;
            if (getCurrentLayoutMode() === 'SPREAD' && getSpreadGroup(fIdx).length === 2) displayW *= 0.5;
            let dynamicRatio = displayW / nw;
            targetRatio = Math.ceil(dynamicRatio * 10) / 10;
            if (targetRatio < 0.1) targetRatio = 0.1;

            const maxArea = getDynamicMaxArea();
            while ((nw * targetRatio * nh * targetRatio > maxArea || nw * targetRatio > 16384 || nh * targetRatio > 16384) && targetRatio > 1.0) {
                targetRatio = Math.max(1.0, targetRatio - 0.1);
            }
            targetRatio = Math.round(targetRatio * 10) / 10;

            if (targetRatio < 1.0 && (nw >= displayW * 2 || nh >= displayH * 2)) {
                actualMode = 'BILINEAR';
                isBilinear = true;
                targetRatio = 1.0;
                originalTargetRatio = 1.0;
            } else {
                originalTargetRatio = targetRatio;
            }
        } else {
            if (targetRatio === 4.0 && (nw * 4.0 > 16384 || nh * 4.0 > 16384)) {
                targetRatio = 2.0;
                fallbackActive = true;
                const warningEl = document.getElementById(warningIds[actualMode]);
                if (warningEl) warningEl.style.display = 'flex';
            }
        }

        if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> Target ratio: ${targetRatio}, fallbackActive: ${fallbackActive}`);

        if (isBilinear) {
            if (img.dataset.upscaleAppliedTier !== 'NATIVE_BILINEAR') {
                executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
            }
            return;
        }

        let currentlyAppliedRatio = -1;
        if (img.dataset.upscaleAppliedTier && img.dataset.upscaleAppliedTier.startsWith(img.dataset.originalUrl + '_' + actualMode + '_')) {
            currentlyAppliedRatio = parseFloat(img.dataset.upscaleAppliedTier.split('_').pop());
        }
        if (!isNaN(currentlyAppliedRatio) && currentlyAppliedRatio >= targetRatio) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> Already met or exceeded target ratio`);
            return;
        }

        let bestCachedKey = null;
        let bestCachedRatio = -1;
        let isProcessingHigher = false;
        let hasSkippedOrError = false;

        for (let [key, cacheVal] of upscaleCache.entries()) {
            if (key.startsWith(img.dataset.originalUrl + '_' + actualMode + '_')) {
                let cachedRatio = parseFloat(key.split('_').pop());
                if (!isNaN(cachedRatio) && cachedRatio >= targetRatio) {
                    if (cacheVal === 'processing') {
                        isProcessingHigher = true;
                    } else if (cacheVal === 'skipped' || cacheVal === 'error') {
                        if (cachedRatio === targetRatio || (fallbackActive && cachedRatio === originalTargetRatio)) {
                            hasSkippedOrError = true;
                        }
                    } else {
                        if (bestCachedRatio === -1 || cachedRatio < bestCachedRatio) {
                            bestCachedKey = key;
                            bestCachedRatio = cachedRatio;
                        }
                    }
                }
            }
        }

        if (bestCachedKey) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> Cache hit: ${bestCachedKey}`);
            if (img.dataset.upscaleAppliedTier === bestCachedKey || img.dataset.upscaleProcessingKey === bestCachedKey) return;
            img.dataset.upscaleProcessingKey = bestCachedKey;
            executeCrossfadeSwap(img, upscaleCache.get(bestCachedKey), bestCachedKey);
            return;
        }

        if (isProcessingHigher) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> isProcessingHigher, skipping`);
            return;
        }

        if (hasSkippedOrError) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> hasSkippedOrError, falling back to NATIVE_BILINEAR`);
            if (img.dataset.upscaleAppliedTier !== 'NATIVE_BILINEAR') {
                executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
            }
            return;
        }

        const cacheKey = img.dataset.originalUrl + '_' + actualMode + '_' + originalTargetRatio;
        const actualCacheKey = img.dataset.originalUrl + '_' + actualMode + '_' + targetRatio;

        if (img.dataset.upscaleAppliedTier === cacheKey || img.dataset.upscaleProcessingKey === cacheKey) return;

        if (isPanning || isDragging) {
            if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> isPanning/isDragging, skipping upscale`);
            return;
        }

        if (shogaVerboseMediaLogs) overlayLogQueue.push(` -> Starting upscale process, cacheKey: ${cacheKey}`);
        const work = beginUpscaleWork(cacheKey, actualCacheKey);
        if (!work) return;
        img.dataset.upscaleProcessingKey = cacheKey;
        img._shogaUpscaleWork = work;
        const clearWorkReference = () => {
            if (img._shogaUpscaleWork !== work) return;
            delete img._shogaUpscaleWork;
            if (img.dataset.upscaleProcessingKey === cacheKey) delete img.dataset.upscaleProcessingKey;
        };
        const releaseWork = () => {
            releaseUpscaleWork(work);
            clearWorkReference();
        };
        const finishWork = value => {
            const committed = finishUpscaleWork(work, value);
            clearWorkReference();
            return committed;
        };

        const isCurrentUpscale = () => renderToken === currentRenderToken && viewMode === 'VIEWER' &&
            files[fIdx] === fileObj && img.isConnected && dom.viewerContent.contains(img) &&
            img._shogaUpscaleWork === work && ownsUpscaleWork(work) &&
            img.dataset.upscaleProcessingKey === cacheKey;
        const process = async () => {
            showUpscaleIndicator();
            const srcImg = new Image();
            srcImg.crossOrigin = "anonymous";
            srcImg.onload = async () => {
                if (!isCurrentUpscale()) {
                    releaseWork();
                    hideUpscaleIndicator();
                    return;
                }
                try {
                    const runSinglePass = async (inputImg, inW, inH, ratio) => {
                        return new Promise((resolve, reject) => {
                            let isValid = () => isCurrentUpscale() && !isPanning && !isDragging;
                            enqueueTask(
                                isValid,
                                async () => {
                                    if (!isValid()) { resolve(null); return; }
                                    try {
                                        let outW = Math.ceil(inW * ratio);
                                        let outH = Math.ceil(inH * ratio);
                                        let resCanvas;

                                        let renderRatio = ratio;
                                        const bypassThreshold = isLowEndHardware ? 0.8 : (isHighMemMode ? 0.3 : 0.5);
                                        let bypassSuperSampling = ratio <= bypassThreshold;

                                        if (actualMode === 'ADPTV_SHOGA' && !bypassSuperSampling) {
                                            renderRatio = ratio < 1.0 ? 1.0 : Math.max(1.5, ratio);
                                            const maxArea = getDynamicMaxArea();
                                            while ((inW * renderRatio * inH * renderRatio > maxArea || inW * renderRatio > 16384 || inH * renderRatio > 16384) && renderRatio > ratio) {
                                                renderRatio = Math.max(ratio, renderRatio - 0.1);
                                            }
                                        }

                                        if ((actualMode !== 'ADPTV_SHOGA' && ratio < 1.0) || (actualMode === 'ADPTV_SHOGA' && bypassSuperSampling)) {
                                            resCanvas = createStepDownscaledCanvas(inputImg, outW, outH);
                                        } else {
                                            let MAX_DIM = MAX_GL_TEXTURE_SIZE;
                                            let MAX_AREA = getDynamicMaxArea();
                                            let requiresTiling = (inW * renderRatio > MAX_DIM || inH * renderRatio > MAX_DIM || (inW * renderRatio) * (inH * renderRatio) > MAX_AREA);

                                            if (requiresTiling || renderRatio > ratio) {
                                                resCanvas = await performUpscale(inputImg, actualMode, renderRatio, ratio, inW, inH, outW, outH, isValid);
                                            } else {
                                                resCanvas = document.createElement('canvas');
                                                resCanvas.width = outW;
                                                resCanvas.height = outH;
                                                if (actualMode === 'FSR') {
                                                    const intermediateCanvas = document.createElement('canvas');
                                                    intermediateCanvas.width = outW;
                                                    intermediateCanvas.height = outH;
                                                    renderFSR(inputImg, intermediateCanvas, outW, outH, inW, inH, 0.2);
                                                    renderAntiJaggies(intermediateCanvas, resCanvas, outW, outH, outW, outH);
                                                    intermediateCanvas.width = 0; intermediateCanvas.height = 0;
                                                } else if (actualMode === 'ANIME4K') {
                                                    renderAnime4KLite(inputImg, resCanvas, outW, outH, inW, inH);
                                                } else if (actualMode === 'XBRZ') {
                                                    renderXBRZLite(inputImg, resCanvas, outW, outH, inW, inH);
                                                } else if (actualMode === 'ADPTV_SHOGA') {
                                                    renderAdptvShogaPlus(inputImg, resCanvas, outW, outH, inW, inH, renderRatio);
                                                }
                                            }
                                        }
                                        resolve(resCanvas);
                                    } catch (e) { reject(e); }
                                },
                                () => resolve(null)
                            );
                        });
                    };

                    const convertToUrl = (canvas) => {
                        return new Promise(resolve => {
                            const fileType = fileObj.type || 'image/jpeg';
                            const mime = (fileType === 'image/png' || fileType === 'image/webp' || fileType === 'image/gif') ? 'image/png' : 'image/jpeg';
                            canvas.toBlob(blob => resolve(blob ? URL.createObjectURL(blob) : null), mime, 0.92);
                        });
                    };

                    let finalUrl = null;
                    let p1Url = null;
                    try {
                        if (targetRatio === 4.0 && actualMode !== 'ADPTV_SHOGA') {
                            let p1Canvas = await runSinglePass(srcImg, nw, nh, 2.0);
                            if (!p1Canvas) {
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            p1Url = await convertToUrl(p1Canvas);
                            if (p1Url && isCurrentUpscale()) executeCrossfadeSwap(img, p1Url, 'STEP_2X');

                            let p2Canvas = await runSinglePass(p1Canvas, nw * 2.0, nh * 2.0, 2.0);
                            p1Canvas.width = 0; p1Canvas.height = 0;
                            if (!p2Canvas) {
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            finalUrl = await convertToUrl(p2Canvas);
                            p2Canvas.width = 0; p2Canvas.height = 0;
                        } else if (actualMode === 'ADPTV_SHOGA' && targetRatio > 1.0) {
                            if (currentlyAppliedRatio < 1.0) {
                                let p1Canvas = await runSinglePass(srcImg, nw, nh, 1.0);
                                if (!p1Canvas) {
                                    releaseWork();
                                    hideUpscaleIndicator();
                                    return;
                                }
                                p1Url = await convertToUrl(p1Canvas);
                                p1Canvas.width = 0; p1Canvas.height = 0;
                                if (p1Url && isCurrentUpscale()) executeCrossfadeSwap(img, p1Url, 'STEP_1X_ADPTV');
                            }

                            let finalCanvas = await runSinglePass(srcImg, nw, nh, targetRatio);
                            if (!finalCanvas) {
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            finalUrl = await convertToUrl(finalCanvas);
                            finalCanvas.width = 0; finalCanvas.height = 0;
                        } else {
                            let finalCanvas = await runSinglePass(srcImg, nw, nh, targetRatio);
                            if (!finalCanvas) {
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            finalUrl = await convertToUrl(finalCanvas);
                            finalCanvas.width = 0; finalCanvas.height = 0;
                        }

                        if (finalUrl) {
                            if (!isCurrentUpscale()) {
                                URL.revokeObjectURL(finalUrl);
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            if (upscaleCache.size >= 64) {
                                const activeUrls = new Set();
                                for (let i = Math.max(0, currentIndex - 16); i <= Math.min(files.length - 1, currentIndex + 16); i++) {
                                    if (files[i]) {
                                        if (files[i].isJellyfin) activeUrls.add(getFileUrl(i));
                                        else if (urlCache.has(i)) activeUrls.add(urlCache.get(i));
                                    }
                                }
                                evictInactiveUpscaleCache(activeUrls);
                            }
                            if (!finishWork(finalUrl)) {
                                safeRevokeBlobUrl(finalUrl);
                                hideUpscaleIndicator();
                                return;
                            }
                            executeCrossfadeSwap(img, finalUrl, cacheKey);
                            hideUpscaleIndicator();
                        } else {
                            console.warn('Canvas toBlob failed');
                            if (!isCurrentUpscale()) {
                                releaseWork();
                                hideUpscaleIndicator();
                                return;
                            }
                            finishWork('error');
                            executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
                            hideUpscaleIndicator();
                        }
                    } catch (e) {
                        console.error('Upscaling process failed:', e);
                        if (!isCurrentUpscale()) {
                            releaseWork();
                            hideUpscaleIndicator();
                            return;
                        }
                        finishWork('error');
                        executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
                        hideUpscaleIndicator();
                    } finally {
                        if (p1Url) safeRevokeBlobUrl(p1Url);
                    }
                } catch (e) {
                    console.error('Upscaling process setup failed:', e);
                    if (!isCurrentUpscale()) {
                        releaseWork();
                        hideUpscaleIndicator();
                        return;
                    }
                    finishWork('error');
                    executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
                    hideUpscaleIndicator();
                }
            };
            srcImg.onerror = (err) => {
                console.warn('Upscaling source image load failed:', err);
                if (!isCurrentUpscale()) {
                    releaseWork();
                    hideUpscaleIndicator();
                    return;
                }
                finishWork('error');
                executeCrossfadeSwap(img, getRenderableOriginalUrl(img), 'NATIVE_BILINEAR');
                hideUpscaleIndicator();
            };
            srcImg.src = getRenderableOriginalUrl(img);
        };

        if (img.complete) process();
        else {
            if (!img.dataset.processListenerAttached) {
                img.dataset.processListenerAttached = 'true';
                img.addEventListener('load', () => {
                    delete img.dataset.processListenerAttached;
                    process();
                }, { once: true });
            }
        }
    })).then(() => {
        if (shogaVerboseMediaLogs && overlayLogQueue.length > 0) {
            console.groupCollapsed(`[UpscaleOverlays] Evaluated ${imgs.length} items`);
            console.log(overlayLogQueue.join('\n'));
            console.groupEnd();
        }
        startPreloadQueue();
    });
}

function processFileList(fileList, title, gridScrollTop = 0, showEmptyDirectory = false) {
    if (viewMode === 'VIEWER') cancelViewerInteraction();
    cancelUpscalePreloading();
    destroyAllHls();
    clearThumbnailPreviews();
    clearMediaCaches();

    resetLightweightPreloadState();

    files = fileList.sort(fileSortFn);

    currentIndex = 0;
    isGridRendered = false;
    isSingleFileMode = false;

    resetGridThumbnailObservation();
    dom.gridArea.replaceChildren();
    clearViewerMediaSlots();
    if (!dom.viewerContent.parentElement) dom.slots.curr.appendChild(dom.viewerContent);

    resetTransform(false);

    if (title) {
        currentTitle = title;
        document.title = currentTitle;
    } else {
        currentTitle = 'Shoga Viewer';
        document.title = currentTitle;
    }

    const hasEntries = files.length > 0 || currentFolders.length > 0;
    if (hasEntries || showEmptyDirectory) {
        dom.idleScreen.style.display = 'none';
        const idleTitle = dom.idleScreen.querySelector('h1');
        const idleDesc = dom.idleScreen.querySelector('p');
        if (idleTitle) idleTitle.textContent = 'SHOGA';
        if (idleDesc) idleDesc.textContent = 'VISUAL INTELLIGENCE ENGINE';

        if (pendingBookmarkRestoreId && hasEntries) {
            const id = pendingBookmarkRestoreId;
            pendingBookmarkRestoreId = null;
            restoreBookmark(id);
        } else {
            pendingBookmarkRestoreId = null;
            switchToGrid(gridScrollTop);
        }
    }
}

function loadGridDirectory(entry, scrollTop = 0, preserveGesture = false, navigation = null) {
    if (!preserveGesture) cancelGridGesture();
    return entry.isJellyfin ? (navigation ? loadJellyfinFolder(entry.id, entry.name, scrollTop, navigation) :
        loadJellyfinFolder(entry.id, entry.name, scrollTop)) :
        processDirectoryHandle(entry.handle, entry.name, scrollTop);
}

function gridParentNavigation() {
    const stack = dirStack.slice(0, -1);
    const parent = stack[stack.length - 1];
    if (!parent) return null;
    const navigation = { stack, folderFilterText: parent.folderFilterText || '', fileFilterText: parent.fileFilterText || '', restoreSnapshot: !!parent.isJellyfin };
    if (!parent.isJellyfin) {
        dirStack = stack;
        folderFilterText = navigation.folderFilterText;
        fileFilterText = navigation.fileFilterText;
    }
    return { parent, navigation: parent.isJellyfin ? navigation : null };
}

function navigateGridParent() {
    const target = gridParentNavigation();
    if (target) return loadGridDirectory(target.parent, target.parent.scrollTop || 0, false, target.navigation);
}

function collectReusableGridThumbnails(root) {
    const thumbnails = new Map();
    for (const canvas of root.querySelectorAll('.grid-item canvas.loaded')) {
        if (canvas._thumbnailReady === true && canvas.fileData) thumbnails.set(canvas.fileData, canvas);
    }
    return thumbnails;
}

function takeGridThumbnail(thumbnails, file) {
    const existing = thumbnails.get(file);
    if (existing) {
        thumbnails.delete(file);
        return existing;
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    canvas.fileData = file;
    return canvas;
}

function gridTileMetrics(contentWidth, gap) {
    if (!Number.isFinite(contentWidth) || contentWidth <= 0) return null;
    gap = Number.isFinite(gap) ? Math.max(0, gap) : 0;
    const columns = Math.max(1, Math.floor((contentWidth + gap) / (120 + gap)));
    return { columns, size: (contentWidth - gap * (columns - 1)) / columns };
}

function updateGridTileMetrics() {
    if (viewMode !== 'GRID') return;
    const grid = dom.gridArea;
    const style = getComputedStyle(grid);
    const width = grid.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    const metrics = gridTileMetrics(width, parseFloat(style.columnGap));
    if (!metrics) return;
    const columns = String(metrics.columns);
    const size = metrics.size + 'px';
    if (grid.style.getPropertyValue('--grid-column-count') !== columns) grid.style.setProperty('--grid-column-count', columns);
    if (grid.style.getPropertyValue('--grid-tile-size') !== size) grid.style.setProperty('--grid-tile-size', size);
}

function switchToGrid(initialScrollTop = null) {
    if (gridPointer || gridGestureDirectoryGeneration !== directoryScanGeneration) cancelGridGesture();
    if (viewMode === 'VIEWER') {
        cancelViewerInteraction();
        cancelUpscalePreloading();
    }
    const leavingViewerOnLowMemory = viewMode === 'VIEWER' && (isLowEndHardware || !!files[currentIndex]?.isJellyfin);
    destroyAllHls();
    if (leavingViewerOnLowMemory) {
        currentRenderToken++;
        clearViewerMediaSlots();
        clearMediaCaches();
        releaseDeferredBlobUrls();
    }
    pointers = []; isPanning = false; isDragging = false; initialDistance = 0;
    viewMode = 'GRID';
    if (typeof history !== 'undefined') armShogaBackEntry();
    if (isTranscoding) document.getElementById('btn-transcode-cancel')?.click();
    dom.body.dataset.viewMode = 'GRID';
    dom.body.classList.remove('ui-hidden');
    dom.gridArea.style.display = 'grid';
    dom.viewerArea.style.display = 'none';
    updateGridTileMetrics();
    dom.btnGrid.style.display = 'none';
    dom.btnInfo.style.display = 'none';
    dom.btnSave.style.display = 'none';
    if (dom.btnMobileBack) dom.btnMobileBack.style.display = 'block';

    if (isGridRendered) {
        const currentItem = dom.gridArea.querySelector(`.grid-item[data-index="${currentIndex}"]`);
        if (currentItem) {
            currentItem.scrollIntoView({ block: 'center' });
        }
        updateGridNavigation();
        if (dirStack.at(-1)?.isJellyfin || files[currentIndex]?.isJellyfin) resumeRemoteThumbnailTransfers();
        else {
            void gridThumbnailScheduler.pump();
            scheduleMediumGridThumbnail();
        }
        return;
    }

    const scrollTop = Number.isFinite(initialScrollTop) ? Math.max(0, initialScrollTop) : dom.gridArea.scrollTop;
    const reusableThumbnails = collectReusableGridThumbnails(dom.gridArea);
    resetGridThumbnailObservation();
    dom.gridArea.innerHTML = '';

    const headerContainer = document.createElement('div');
    headerContainer.style.gridColumn = '1 / -1';
    headerContainer.style.display = 'flex';
    headerContainer.style.justifyContent = 'space-between';
    headerContainer.style.alignItems = 'center';
    headerContainer.style.marginBottom = '15px';

    const titleSpan = document.createElement('span');
    titleSpan.textContent = currentTitle;
    titleSpan.style.fontSize = '0.85rem';
    titleSpan.style.color = 'var(--text-secondary)';
    titleSpan.style.letterSpacing = '1px';
    titleSpan.style.fontWeight = '600';
    titleSpan.style.paddingLeft = '5px';
    if (dirStack[dirStack.length - 1]?.isJellyfin) {
        headerContainer.className = 'jf-grid-header';
        headerContainer.appendChild(createJellyfinLogoutButton());
    }
    headerContainer.appendChild(titleSpan);

    const controlsWrapper = document.createElement('div');
    controlsWrapper.className = 'header-controls-wrapper';

    const btnGridSearch = document.createElement('button');
    btnGridSearch.className = 'btn-grid-search subtle-icon-btn';
    btnGridSearch.style.display = 'none';
    btnGridSearch.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;
    btnGridSearch.addEventListener('click', () => {
        controlsWrapper.classList.toggle('search-active');
    });
    controlsWrapper.appendChild(btnGridSearch);

    const createSearchFilter = (type) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'grid-search-input-wrapper';
        wrapper.style.position = 'relative';
        wrapper.style.display = 'flex';
        wrapper.style.alignItems = 'center';

        const filterInput = document.createElement('input');
        filterInput.type = 'text';
        filterInput.className = type === 'folder' ? 'folder-filter-input' : 'file-filter-input';
        filterInput.id = type === 'folder' ? 'folder-filter-input' : 'file-filter-input';
        filterInput.placeholder = type === 'folder' ? 'Folder...' : 'File...';
        filterInput.value = type === 'folder' ? folderFilterText : fileFilterText;
        filterInput.style.paddingRight = '26px';

        const clearBtn = document.createElement('button');
        clearBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
        clearBtn.style.position = 'absolute';
        clearBtn.style.right = '4px';
        clearBtn.style.background = 'transparent';
        clearBtn.style.border = 'none';
        clearBtn.style.color = 'var(--text-secondary)';
        clearBtn.style.padding = '4px';
        clearBtn.style.cursor = 'pointer';
        clearBtn.style.opacity = (type === 'folder' ? folderFilterText : fileFilterText) ? '1' : '0';
        clearBtn.style.transition = 'opacity 0.2s, color 0.2s';
        clearBtn.style.pointerEvents = (type === 'folder' ? folderFilterText : fileFilterText) ? 'auto' : 'none';

        clearBtn.addEventListener('mouseover', () => clearBtn.style.color = 'var(--text-primary)');
        clearBtn.addEventListener('mouseout', () => clearBtn.style.color = 'var(--text-secondary)');

        const toggleClearBtn = () => {
            if (filterInput.value) {
                clearBtn.style.opacity = '1';
                clearBtn.style.pointerEvents = 'auto';
            } else {
                clearBtn.style.opacity = '0';
                clearBtn.style.pointerEvents = 'none';
            }
        };

        const applyFilter = () => {
            const selector = type === 'folder' ? '.folder-item' : '.grid-item';
            const query = type === 'folder' ? folderFilterText : fileFilterText;
            filterSearchNodes(dom.gridArea, selector, query);
            updateGridTileMetrics();
            updateGridNavigation();
        };

        filterInput.addEventListener('input', (e) => {
            if (type === 'folder') folderFilterText = e.target.value;
            else fileFilterText = e.target.value;
            toggleClearBtn();
            applyFilter();
        });

        clearBtn.addEventListener('click', () => {
            filterInput.value = '';
            if (type === 'folder') folderFilterText = '';
            else fileFilterText = '';
            toggleClearBtn();
            applyFilter();
            filterInput.focus();
        });

        wrapper.appendChild(filterInput);
        wrapper.appendChild(clearBtn);
        return wrapper;
    };

    if (currentFolders.length > 0) {
        const sortGroup = document.createElement('div');
        sortGroup.className = 'folder-sort-group';

        const createSortBtn = (mode, svgPath) => {
            const b = document.createElement('button');
            b.className = `folder-sort-btn ${folderSortMode === mode ? 'active' : ''}`;
            b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg>`;
            b.addEventListener('click', () => {
                if (folderSortMode === mode) return;
                folderSortMode = mode;
                isGridRendered = false;
                switchToGrid();
            });
            return b;
        };

        sortGroup.appendChild(createSortBtn('name-asc', '<path d="M6 3v18"></path><path d="M10 7l-4-4-4 4"></path><path d="M20 5h-5"></path><path d="M19 11h-4"></path><path d="M18 17h-4"></path>'));
        sortGroup.appendChild(createSortBtn('name-desc', '<path d="M6 21V3"></path><path d="M10 17l-4 4-4-4"></path><path d="M20 5h-5"></path><path d="M19 11h-4"></path><path d="M18 17h-4"></path>'));

        controlsWrapper.appendChild(sortGroup);
        controlsWrapper.appendChild(createSearchFilter('folder'));
    }

    if (files.length > 0) {
        const fileSortGroup = document.createElement('div');
        fileSortGroup.className = 'folder-sort-group';

        const createFileSortBtn = (mode, svgPath) => {
            const b = document.createElement('button');
            b.className = `folder-sort-btn ${fileSortMode === mode ? 'active' : ''}`;
            b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg>`;
            b.addEventListener('click', () => {
                if (fileSortMode === mode) return;
                fileSortMode = mode;

                const currentFile = files[currentIndex];
                files.sort(fileSortFn);

                if (currentFile) {
                    const newIndex = files.indexOf(currentFile);
                    if (newIndex !== -1) currentIndex = newIndex;
                }

                clearMediaCaches();

                resetLightweightPreloadState();

                isGridRendered = false;
                switchToGrid();
            });
            return b;
        };

        fileSortGroup.appendChild(createFileSortBtn('name-asc', '<path d="M6 3v18"></path><path d="M10 7l-4-4-4 4"></path><path d="M20 5h-5"></path><path d="M19 11h-4"></path><path d="M18 17h-4"></path>'));
        fileSortGroup.appendChild(createFileSortBtn('name-desc', '<path d="M6 21V3"></path><path d="M10 17l-4 4-4-4"></path><path d="M20 5h-5"></path><path d="M19 11h-4"></path><path d="M18 17h-4"></path>'));

        controlsWrapper.appendChild(fileSortGroup);
        controlsWrapper.appendChild(createSearchFilter('file'));
    }

    headerContainer.appendChild(controlsWrapper);
    dom.gridArea.appendChild(headerContainer);

    if (currentFolders.length > 0) {
        const folderContainer = document.createElement('div');
        folderContainer.style.gridColumn = '1 / -1';
        folderContainer.style.display = 'flex';
        folderContainer.style.flexWrap = 'wrap';
        folderContainer.style.gap = '10px';
        folderContainer.style.marginBottom = '20px';

        let displayFolders = [...currentFolders];
        if (folderSortMode === 'name-asc') displayFolders.sort(compareByNameAsc);
        else if (folderSortMode === 'name-desc') displayFolders.sort(compareByNameDesc);

        displayFolders.forEach(folder => {
            const folderItem = document.createElement('div');
            folderItem.className = 'folder-item';

            folderItem.dataset.search = folder.name.toLowerCase();

            folderItem.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg> <span>${escapeHtml(folder.name)}</span>`;
            folderItem.addEventListener('click', async (event) => {
                if (event.detail !== 0 && Math.hypot(event.clientX - gridClickStartX, event.clientY - gridClickStartY) > 10) return;
                if (dirStack.length > 0) {
                    dirStack[dirStack.length - 1].scrollTop = dom.gridArea.scrollTop;
                    dirStack[dirStack.length - 1].folderFilterText = folderFilterText;
                    dirStack[dirStack.length - 1].fileFilterText = fileFilterText;
                }
                const entry = folder.isJellyfin ?
                    { isJellyfin: true, id: folder.id, name: folder.name } :
                    { handle: folder, name: folder.name };
                Object.assign(entry, { scrollTop: 0, folderFilterText: '', fileFilterText: '' });
                if (entry.isJellyfin) {
                    await loadGridDirectory(entry, 0, false, { stack: [...dirStack, entry], pushHistory: true });
                } else {
                    folderFilterText = '';
                    fileFilterText = '';
                    dirStack.push(entry);
                    await loadGridDirectory(entry);
                }
            });
            folderContainer.appendChild(folderItem);
        });
        dom.gridArea.appendChild(folderContainer);
    }

    const fileFragment = document.createDocumentFragment();
    const thumbnailsToObserve = [];
    for (let index = 0, len = files.length; index < len; index++) {
        const file = files[index];
        const item = document.createElement('div');
        item.className = 'grid-item';
        item.dataset.index = index;
        item.dataset.search = file.name.toLowerCase();
        const canvas = takeGridThumbnail(reusableThumbnails, file);
        const badge = document.createElement('div');
        badge.className = 'index-badge';
        badge.textContent = String((index + 1) | 0);
        item.appendChild(canvas);
        item.appendChild(badge);
        fileFragment.appendChild(item);
        thumbnailsToObserve.push(canvas);
    }
    dom.gridArea.appendChild(fileFragment);
    for (const canvas of upgradedGridThumbnails) {
        if (!isCurrentGridThumbnail(canvas, canvas.fileData)) discardOffscreenGridThumbnail(canvas);
    }
    filterSearchNodes(dom.gridArea, '.folder-item', folderFilterText);
    filterSearchNodes(dom.gridArea, '.grid-item', fileFilterText);
    updateGridTileMetrics();
    for (const canvas of thumbnailsToObserve) lazyThumbnailObserver.observe(canvas);
    isGridRendered = true;
    dom.gridArea.scrollTo({ top: scrollTop, behavior: 'instant' });
    updateGridNavigation();
}

if (typeof ResizeObserver !== 'undefined') {
    const gridLayoutObserver = new ResizeObserver(updateGridTileMetrics);
    gridLayoutObserver.observe(dom.gridArea);
}
window.addEventListener('resize', updateGridTileMetrics, { passive: true });

let gridClickStartX = 0;
let gridClickStartY = 0;
dom.gridArea.addEventListener('pointerdown', (e) => {
    gridClickStartX = e.clientX;
    gridClickStartY = e.clientY;
});

dom.gridArea.addEventListener('click', (e) => {
    if (Math.hypot(e.clientX - gridClickStartX, e.clientY - gridClickStartY) > 10) return;
    const item = e.target.closest('.grid-item');
    if (item) {
        currentIndex = parseInt(item.dataset.index, 10);
        resetLightweightPreloadState();
        switchToViewer();
    }
});

let gridPtrStartY = 0;
let gridPtrDistance = 0;
let isGridPulling = false;
const GRID_PTR_THRESHOLD = 80;

let gridSwipeStartX = 0;
let gridSwipeStartY = 0;
let gridSwipeStartTime = 0;
let isGridSwiping = false;

let gridPointer = null;
let gridGestureFrame = null;
let gridGestureTimer = null;
let gridGestureGeneration = 0;
let gridGestureDirectoryGeneration = 0;

function releaseGridPointer() {
    const pointer = gridPointer;
    gridPointer = null;
    try {
        if (pointer?.target.hasPointerCapture(pointer.pointerId)) {
            pointer.target.releasePointerCapture(pointer.pointerId);
        }
    } catch (_) { }
}

function cancelGridGesture() {
    ++gridGestureGeneration;
    if (gridGestureFrame !== null) cancelAnimationFrame(gridGestureFrame);
    if (gridGestureTimer !== null) clearTimeout(gridGestureTimer);
    gridGestureFrame = null;
    gridGestureTimer = null;
    releaseGridPointer();
    isGridSwiping = false;
    isGridPulling = false;
    gridPtrDistance = 0;
    dom.gridArea.classList.remove('pulling');
    dom.gridArea.style.transform = '';
    dom.gridArea.style.transition = '';
    dom.ptrIndicator.style.opacity = 0;
    dom.ptrIndicator.style.display = 'none';
    dom.ptrIndicator.style.transform = 'translateX(-50%) rotate(0deg)';
    dom.ptrIndicator.style.transition = '';
    gridGestureDirectoryGeneration = directoryScanGeneration;
}

function isCurrentGridGesture(generation) {
    return generation === gridGestureGeneration && viewMode === 'GRID' &&
        gridGestureDirectoryGeneration === directoryScanGeneration;
}

function scheduleGridGestureTimeout(generation, callback, delay) {
    if (gridGestureTimer !== null) clearTimeout(gridGestureTimer);
    gridGestureTimer = setTimeout(() => {
        if (generation !== gridGestureGeneration) return;
        gridGestureTimer = null;
        if (!isCurrentGridGesture(generation)) {
            cancelGridGesture();
            return;
        }
        callback();
    }, delay);
}

function updateGridUI() {
    if (isGridSwiping && dirStack.length > 1 && !isGridPulling && gridPointer) {
        const dx = gridPointer.clientX - gridSwipeStartX;
        dom.gridArea.style.transform = dx > 10 ? `translateX(${(dx - 10) * 0.65}px)` : '';
    } else if (isGridPulling) {
        dom.gridArea.style.transform = `translateY(${gridPtrDistance}px)`;
        dom.ptrIndicator.style.opacity = Math.min(gridPtrDistance / GRID_PTR_THRESHOLD, 1);
        dom.ptrIndicator.style.transform = `translateX(-50%) rotate(${gridPtrDistance * 2}deg)`;
    }
}

function scheduleGridUI() {
    if (gridGestureFrame !== null) return;
    const generation = gridGestureGeneration;
    gridGestureFrame = requestAnimationFrame(() => {
        if (generation !== gridGestureGeneration) return;
        gridGestureFrame = null;
        if (isCurrentGridGesture(generation)) updateGridUI();
    });
}

dom.gridArea.addEventListener('pointerdown', (e) => {
    if (viewMode !== 'GRID' || e.button !== 0 || e.isPrimary === false || gridPointer ||
        e.target.closest('button, input, select, textarea, a, [contenteditable="true"]')) return;
    if (dom.bookmarksPanel.classList.contains('active')) {
        const rect = dom.bookmarksPanel.getBoundingClientRect();
        if (e.clientX >= rect.left - 300) return;
    }
    if (dom.gridArea.scrollTop > 0 && dirStack.length <= 1) return;
    cancelGridGesture();
    gridPointer = { pointerId: e.pointerId, clientX: e.clientX, target: e.target };
    if (dom.gridArea.scrollTop <= 0) {
        isGridPulling = true;
        gridPtrStartY = e.clientY;
    }
    if (dirStack.length > 1) {
        isGridSwiping = true;
        gridSwipeStartX = e.clientX;
        gridSwipeStartY = e.clientY;
        gridSwipeStartTime = Date.now();
        dom.gridArea.style.transition = 'none';
        try { e.target.setPointerCapture(e.pointerId); } catch (_) { }
    }
});

dom.gridArea.addEventListener('pointermove', (e) => {
    if (!gridPointer || e.pointerId !== gridPointer.pointerId ||
        !isCurrentGridGesture(gridGestureGeneration)) return;
    gridPointer.clientX = e.clientX;

    if (isGridSwiping && dirStack.length > 1) {
        const dx = e.clientX - gridSwipeStartX;
        const dy = Math.abs(e.clientY - gridSwipeStartY);

        if (Math.abs(dx) > dy && Math.abs(dx) > 5) {
            if (e.cancelable) e.preventDefault();
            if (dx > 0 && isGridPulling) {
                isGridPulling = false;
                gridPtrDistance = 0;
                dom.gridArea.classList.remove('pulling');
                dom.ptrIndicator.style.opacity = 0;
                dom.ptrIndicator.style.display = 'none';
                dom.ptrIndicator.style.transform = 'translateX(-50%) rotate(0deg)';
                dom.gridArea.style.transform = '';
            }
        }

        if (dx > 10 && !isGridPulling) {
            scheduleGridUI();
            return;
        }
    }

    if (!isGridPulling) return;
    const dy = e.clientY - gridPtrStartY;

    if (dy > 0 && dom.gridArea.scrollTop <= 0) {
        if (!dom.gridArea.classList.contains('pulling')) {
            dom.gridArea.classList.add('pulling');
            dom.ptrIndicator.style.display = 'block';
        }
        gridPtrDistance = dy * 0.4;
        scheduleGridUI();
        if (e.cancelable) e.preventDefault();
    } else if (dy <= 0) {
        gridPtrDistance = 0;
        isGridPulling = false;
        dom.gridArea.classList.remove('pulling');
        dom.ptrIndicator.style.opacity = 0;
        dom.ptrIndicator.style.display = 'none';
        dom.gridArea.style.transform = '';
    }
}, { passive: false });

dom.gridArea.addEventListener('touchmove', (e) => {
    const touch = e.touches[0];
    if (viewMode === 'GRID' && touch && gridPointer && isGridSwiping && dirStack.length > 1) {
        const dx = touch.clientX - gridSwipeStartX;
        const dy = Math.abs(touch.clientY - gridSwipeStartY);
        if (Math.abs(dx) > dy && Math.abs(dx) > 5 && e.cancelable) e.preventDefault();
    }
}, { passive: false });

async function runGridGestureLoad(generation, entry, scrollTop, fromSwipe, navigation = null) {
    try {
        const loading = loadGridDirectory(entry, scrollTop, true, navigation);
        gridGestureDirectoryGeneration = directoryScanGeneration;
        const loaded = await loading;
        if (loaded === false) {
            if (generation === gridGestureGeneration) cancelGridGesture();
            return;
        }
        if (!isCurrentGridGesture(generation)) {
            if (generation === gridGestureGeneration) cancelGridGesture();
            return;
        }
        if (fromSwipe) {
            dom.gridArea.style.transition = 'none';
            dom.gridArea.style.transform = 'translateX(-15vw)';
            gridGestureFrame = requestAnimationFrame(() => {
                if (!isCurrentGridGesture(generation)) return;
                gridGestureFrame = null;
                void dom.gridArea.offsetWidth;
                dom.gridArea.style.transition = 'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)';
                dom.gridArea.style.transform = 'translateX(0px)';
                scheduleGridGestureTimeout(generation, cancelGridGesture, 300);
            });
        } else {
            dom.ptrIndicator.style.opacity = 0;
            dom.gridArea.style.transform = 'translateY(0px)';
            scheduleGridGestureTimeout(generation, cancelGridGesture, 300);
        }
    } catch (error) {
        if (generation === gridGestureGeneration) {
            cancelGridGesture();
            console.warn('[Grid gesture]', error?.message || error);
        }
    }
}

const endGridPull = async (e) => {
    if (!gridPointer || e.pointerId !== gridPointer.pointerId) return;
    const generation = gridGestureGeneration;
    if (e.type !== 'pointerup' || !isCurrentGridGesture(generation)) {
        cancelGridGesture();
        return;
    }

    const wasSwiping = isGridSwiping;
    const wasPulling = isGridPulling || dom.gridArea.classList.contains('pulling');
    const distance = gridPtrDistance;
    releaseGridPointer();
    isGridSwiping = false;
    isGridPulling = false;
    gridPtrDistance = 0;
    dom.gridArea.classList.remove('pulling');
    if (gridGestureFrame !== null) cancelAnimationFrame(gridGestureFrame);
    gridGestureFrame = null;

    if (wasSwiping) {
        const dx = e.clientX - gridSwipeStartX;
        const dy = Math.abs(e.clientY - gridSwipeStartY);
        const dt = Date.now() - gridSwipeStartTime;
        const velocity = dt > 0 ? dx / dt : 0;
        if (dirStack.length > 1 && dx > dy && (dx > 70 || (dx > 30 && velocity > 0.6))) {
            const source = dirStack[dirStack.length - 1];
            dom.ptrIndicator.style.opacity = 0;
            dom.gridArea.style.transition = 'transform 0.4s cubic-bezier(0.25, 1, 0.5, 1)';
            dom.gridArea.style.transform = 'translateX(100vw)';
            scheduleGridGestureTimeout(generation, () => {
                if (dirStack.length <= 1 || dirStack[dirStack.length - 1] !== source) {
                    cancelGridGesture();
                    return;
                }
                const target = gridParentNavigation();
                if (target) void runGridGestureLoad(generation, target.parent, target.parent.scrollTop || 0, true, target.navigation);
            }, 300);
            return;
        }
    }

    if (wasPulling && distance >= GRID_PTR_THRESHOLD && dirStack.length > 0) {
        const current = dirStack[dirStack.length - 1];
        const scrollTop = dom.gridArea.scrollTop;
        dom.ptrIndicator.style.transition = 'transform 0.5s linear';
        dom.ptrIndicator.style.transform = 'translateX(-50%) rotate(360deg)';
        dom.gridArea.style.transition = '';
        dom.gridArea.style.transform = 'translateY(40px)';
        try {
            const permitted = current.isJellyfin || await verifyPermission(current.handle);
            if (!isCurrentGridGesture(generation) || dirStack[dirStack.length - 1] !== current) {
                if (generation === gridGestureGeneration) cancelGridGesture();
                return;
            }
            if (permitted) {
                await runGridGestureLoad(generation, current, scrollTop, false);
                return;
            }
        } catch (_) {
            if (generation !== gridGestureGeneration) return;
        }
    }

    if (!isCurrentGridGesture(generation)) {
        if (generation === gridGestureGeneration) cancelGridGesture();
        return;
    }
    dom.gridArea.style.transition = 'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)';
    dom.ptrIndicator.style.opacity = 0;
    dom.gridArea.style.transform = 'translateX(0px) translateY(0px)';
    scheduleGridGestureTimeout(generation, cancelGridGesture, 300);
};

dom.gridArea.addEventListener('pointerup', endGridPull);
dom.gridArea.addEventListener('pointercancel', endGridPull);
dom.gridArea.addEventListener('pointerleave', endGridPull);
dom.gridArea.addEventListener('lostpointercapture', endGridPull);

function switchToViewer() {
    cancelGridGesture();
    cancelRemoteThumbnailTransfers();
    if (typeof history !== 'undefined') armShogaBackEntry();
    pointers = []; isPanning = false; isDragging = false; initialDistance = 0;
    viewMode = 'VIEWER';
    dom.body.dataset.viewMode = 'VIEWER';
    dom.gridArea.style.display = 'none';
    dom.viewerArea.style.display = 'block';
    dom.btnGrid.style.display = 'block';
    dom.btnInfo.style.display = 'block';
    dom.btnSave.style.display = 'block';
    if (dom.btnMobileBack) dom.btnMobileBack.style.display = 'block';
    dom.body.classList.add('ui-hidden');
    updateGridNavigation();
    renderViewer();
}

function getSpreadGroup(index) {
    if (index < 0 || index >= files.length) return [];
    const mode = isVideoFile(files[index]) ? videoLayoutMode : imageLayoutMode;
    if (mode === 'SINGLE') return [index];

    if (firstPageCover && index === 0) return [0];

    const offset = firstPageCover ? 1 : 0;
    const adjIndex = index - offset;
    const groupStart = Math.floor(adjIndex / 2) * 2 + offset;

    const group = [groupStart];
    if (groupStart + 1 < files.length) group.push(groupStart + 1);

    return group;
}

function updateIndices() {
    const currentGroup = getSpreadGroup(currentIndex);
    if (currentGroup.length === 0) { prevIndex = -1; nextIndex = -1; return; }

    prevIndex = currentGroup[0] - 1;
    nextIndex = currentGroup[currentGroup.length - 1] + 1;
}

function updateInfoPanel() {
    if (files.length === 0 || viewMode !== 'VIEWER') return;

    const rawGroup = getSpreadGroup(currentIndex);
    let indices = [...rawGroup];
    const mode = getCurrentLayoutMode();
    if (mode === 'SPREAD' && indices.length === 2 && readDir === 'RTL') {
        indices.reverse();
    }

    let html = '';
    indices.forEach((idx, i) => {
        const f = files[idx];
        const mediaEl = dom.viewerContent.querySelector(`.shoga-main-media[data-file-index="${idx}"]`);

        let sizeDisplay = (f.size / (1024 * 1024)).toFixed(2) + ' MB';
        if (f.size === 0 && f.isJellyfin) {
            sizeDisplay = isVideoFileLike(f) ? 'Unknown (Server Stream)' : 'Unknown (Pending)';
        }

        let w = f.nw || (mediaEl ? (mediaEl.naturalWidth || mediaEl.videoWidth) : 0);
        let h = f.nh || (mediaEl ? (mediaEl.naturalHeight || mediaEl.videoHeight) : 0);
        let dimDisplay = (w && h) ? `${w} x ${h}` : 'Unknown';

        let upscaleDisplay = 'Native / Bilinear';
        if (mediaEl && mediaEl.dataset.upscaleAppliedTier) {
            const tier = mediaEl.dataset.upscaleAppliedTier;
            if (tier !== 'NATIVE_BILINEAR') {
                const match = tier.match(/_(BILINEAR|ADPTV_SHOGA|ANIME4K|XBRZ|FSR)_?([\d\.]*)$/);
                if (match) {
                    upscaleDisplay = `${match[1]} (x${match[2] || '?'})`;
                } else {
                    const parts = tier.split('_');
                    if (parts.length > 1) {
                        let ratio = parts.pop();
                        upscaleDisplay = `${parts.pop()} (x${ratio})`;
                    } else {
                        upscaleDisplay = tier;
                    }
                }
            }
        }

        if (mode === 'SPREAD' && indices.length === 2) {
            html += `<div class="panel-title">${i === 0 ? 'LEFT PAGE' : 'RIGHT PAGE'}</div>`;
        }

        html += `<div class="info-row"><span class="info-label">FILENAME</span><span class="info-value">${escapeHtml(f.name)}</span></div>
                 <div class="info-row"><span class="info-label">TYPE</span><span class="info-value">${escapeHtml(f.type || 'Unknown')}</span></div>
                 <div class="info-row"><span class="info-label">SIZE</span><span class="info-value">${sizeDisplay}</span></div>
                 <div class="info-row"><span class="info-label">DIMENSIONS</span><span class="info-value">${dimDisplay}</span></div>
                 <div class="info-row"><span class="info-label">UPSCALE</span><span class="info-value">${escapeHtml(upscaleDisplay)}</span></div>
                 <div class="info-row"><span class="info-label">INDEX</span><span class="info-value">${idx + 1} / ${files.length}</span></div>`;

        if (i < indices.length - 1) {
            html += `<div class="info-divider"></div>`;
        }
    });

    dom.infoContent.innerHTML = html;
}

function showImageRetryButton(img, fileIndex, label = 'IMAGE LOAD FAILED — TAP TO RETRY') {
    if (!img?.isConnected || !img.parentNode) return;
    const sourceFile = files[fileIndex];
    const preview = img._placeholder;
    const keepPreview = preview?._shogaPixels && matchingViewerPlaceholder(preview, fileIndex, sourceFile) && preview.parentElement === img.parentElement;
    if (keepPreview) {
        cancelViewerPlaceholderRequest(img);
        delete img._placeholder;
        preview._shogaOwner = null;
    } else releaseViewerPlaceholder(img, true);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = img.className + ' broken-file-ui';
    retry.dataset.fileIndex = String(fileIndex);
    retry.style.display = 'flex';
    retry.style.flexDirection = 'column';
    retry.style.alignItems = 'center';
    retry.style.justifyContent = 'center';
    retry.style.width = '100%';
    retry.style.height = '100%';
    retry.style.color = '#e5e7eb';
    retry.style.backgroundColor = 'rgba(255,255,255,0.05)';
    retry.style.cursor = 'pointer';
    retry.textContent = label;
    if (keepPreview) {
        retry.textContent = 'RETRY';
        retry.setAttribute('aria-label', label);
        Object.assign(retry.style, {
            position: 'absolute', zIndex: '3', width: 'auto', height: 'auto',
            bottom: '16px', left: img.classList.contains('spread-right') ? '75%' :
                img.classList.contains('spread-left') ? '25%' : '50%',
            transform: 'translateX(-50%)', padding: '8px 14px', borderRadius: '8px',
            backgroundColor: 'rgba(0,0,0,0.75)'
        });
    }
    retry.addEventListener('click', event => {
        event.stopPropagation();
        if (!retry.isConnected || viewMode !== 'VIEWER' || !sourceFile || files[fileIndex] !== sourceFile) return;
        files[fileIndex].retryCount = 0;
        files[fileIndex].isBroken = false;
        renderViewer();
    });
    img.parentNode.replaceChild(retry, img);
    disposeDetachedSlotNode(img);
}


const viewerPreviewMemory = new Map();
let viewerGridPreviews = new WeakMap();

function getGridPlaceholderCanvas(index, file) {
    const remembered = viewerGridPreviews.get(file)?.deref();
    if (remembered?.fileData === file && remembered._thumbnailReady === true) return remembered;
    const canvas = dom.gridArea.querySelector(`.grid-item[data-index="${index}"] canvas.loaded`);
    return canvas?.fileData === file && canvas._thumbnailReady === true ? canvas : null;
}

function forgetViewerPreviewPixels(file) {
    const previous = viewerPreviewMemory.get(file);
    if (!previous) return;
    viewerPreviewMemory.delete(file);
    previous.canvas.width = previous.canvas.height = 0;
}

function clearThumbnailPreviews() {
    cancelMediumGridThumbnail();
    upgradedGridThumbnails.clear();
    for (const file of viewerPreviewMemory.keys()) forgetViewerPreviewPixels(file);
    viewerGridPreviews = new WeakMap();
}

function rememberGridPreview(canvas, upgraded = false) {
    const file = canvas.fileData;
    if (!file) return;
    if (typeof WeakRef === 'function') viewerGridPreviews.set(file, new WeakRef(canvas));
    if (upgraded || viewerPreviewMemory.has(file)) {
        replaceViewerPreviewPixels(file, canvas, canvas._shogaPixelRevision);
        refreshViewerGridPlaceholder(canvas);
    }
}

function copyViewerPreview(source) {
    const size = isLowEndHardware ? 160 : 320;
    const scale = Math.min(1, size / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    try {
        const context = canvas.getContext('2d', { alpha: true });
        if (!context) throw new Error('Preview context unavailable.');
        context.imageSmoothingQuality = 'high';
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        return canvas;
    } catch (_) {
        canvas.width = canvas.height = 0;
        return null;
    }
}

function replaceViewerPreviewPixels(file, source, gridRevision) {
    const canvas = copyViewerPreview(source);
    forgetViewerPreviewPixels(file);
    if (!canvas) return null;
    const entry = { canvas, revision: {}, gridRevision };
    viewerPreviewMemory.set(file, entry);
    if (viewerPreviewMemory.size > (isLowEndHardware ? 8 : 20)) {
        forgetViewerPreviewPixels(viewerPreviewMemory.keys().next().value);
    }
    return entry;
}

function getViewerPreviewPixels(index, file, source) {
    const cached = viewerPreviewMemory.get(file);
    const grid = getGridPlaceholderCanvas(index, file);
    if (cached && (!grid || cached.gridRevision === grid._shogaPixelRevision)) {
        viewerPreviewMemory.delete(file);
        viewerPreviewMemory.set(file, cached);
        return cached;
    }
    if (!grid && !source) return null;
    return replaceViewerPreviewPixels(file, grid || source, grid?._shogaPixelRevision);
}

function viewerPreviewMediaReady(media) {
    if (!media) return false;
    if (media.classList.contains('broken-file-ui')) return true;
    if (media.tagName === 'IMG') return media._shogaLoadReady === true && media.complete && media.naturalWidth > 0;
    return media.tagName === 'VIDEO' && media.readyState >= 2;
}

function matchingViewerPlaceholder(node, index, file) {
    return node?.classList?.contains('shoga-placeholder') &&
        node.dataset.fileIndex === String(index) && node._shogaSourceFile === file;
}

function cancelViewerPlaceholderRequest(media) {
    const request = media?._shogaPreviewRequest;
    if (!request) return;
    delete media._shogaPreviewRequest;
    clearTimeout(request.timer);
    request.controller.abort();
    request.finish?.();
}

function releaseViewerPlaceholder(media, immediate = false) {
    cancelViewerPlaceholderRequest(media);
    const preview = media?._placeholder;
    if (!preview) return;
    delete media._placeholder;
    if (preview._shogaOwner !== media) return;
    preview._shogaOwner = null;
    const generation = (preview._shogaFadeGeneration || 0) + 1;
    preview._shogaFadeGeneration = generation;
    if (immediate) {
        preview.remove();
        return;
    }
    preview.style.opacity = '0';
    setTimeout(() => {
        if (preview._shogaFadeGeneration === generation && !preview._shogaOwner) preview.remove();
    }, 300);
}

function ensureViewerPlaceholder(slot, index, file, sideClass = '', media = null, source = null) {
    if (!file || file.isBroken || viewerPreviewMediaReady(media)) return null;
    const previous = media?._placeholder;
    if (previous && (!matchingViewerPlaceholder(previous, index, file) ||
        previous.parentElement !== slot || previous._shogaOwner !== media)) {
        delete media._placeholder;
        if (previous._shogaOwner === media) {
            previous._shogaOwner = null;
            if (previous.parentElement === slot) previous.remove();
        }
    }
    let preview = Array.from(slot.children).find(node => matchingViewerPlaceholder(node, index, file));
    if (!preview) {
        preview = document.createElement('div');
        preview.dataset.fileIndex = String(index);
        preview._shogaSourceFile = file;
        preview.setAttribute('aria-hidden', 'true');
        slot.appendChild(preview);
    }
    preview.className = 'shoga-placeholder' + (sideClass ? ' ' + sideClass : '');
    preview._shogaFadeGeneration = (preview._shogaFadeGeneration || 0) + 1;
    preview.style.opacity = '';
    const width = file.nw || file._shogaAdaptiveNativeWidth;
    const height = file.nh || file._shogaAdaptiveNativeHeight;
    if (width > 0 && height > 0) {
        preview.style.setProperty('--preview-width', width + 'px');
        preview.style.setProperty('--preview-height', height + 'px');
    }
    // Grid video pixels contain a baked-in play icon, not a clean poster.
    const video = isVideoFileLike(file);
    const entry = video ? null : getViewerPreviewPixels(index, file, source);
    if (entry && preview._shogaPixels !== entry.revision) {
        const canvas = copyViewerPreview(entry.canvas);
        if (canvas) {
            preview.replaceChildren(canvas);
            preview._shogaPixels = entry.revision;
        }
    }
    preview.classList.toggle('shoga-placeholder-ready', !!preview._shogaPixels);
    preview.classList.toggle('shoga-placeholder-loading', !preview._shogaPixels);
    if (!preview._shogaPixels) preview.textContent = video ? 'Loading video…' : 'Loading page…';
    if (media) {
        if (preview._shogaOwner && preview._shogaOwner !== media && preview._shogaOwner._placeholder === preview) {
            delete preview._shogaOwner._placeholder;
        }
        preview._shogaOwner = media;
        media._placeholder = preview;
        if (preview._shogaPixels) cancelViewerPlaceholderRequest(media);
    }
    return preview;
}

function scheduleViewerPlaceholderRequest(slot, index, file, sideClass, media) {
    const size = file.isJellyfin && slot === dom.viewerContent ? viewerPreviewSize(file) : 0;
    if (!size) return;
    const pending = media._shogaPreviewRequest;
    if (pending?.file === file && pending.index === index) {
        pending.sideClass = sideClass;
        return;
    }
    if (pending) cancelViewerPlaceholderRequest(media);
    const controller = new AbortController();
    const request = { controller, file, index, sideClass, timer: null, ready: null, finish: null };
    request.ready = new Promise(resolve => { request.finish = resolve; });
    media._shogaPreviewRequest = request;
    const isCurrent = () => media._shogaPreviewRequest === request && !controller.signal.aborted &&
        viewMode === 'VIEWER' && media.isConnected && media.parentElement === slot &&
        files[index] === file && media.dataset.fileIndex === String(index) && !viewerPreviewMediaReady(media);
    request.timer = setTimeout(async () => {
        try {
            if (!isCurrent() || ensureViewerPlaceholder(slot, index, file, request.sideClass, media)?._shogaPixels) return;
            const queue = scheduleViewerPlaceholderRequest.queue ||= createJellyfinViewerRequestPool(() => 1, () => 0);
            await queue(media, controller.signal, async () => {
                if (!isCurrent() || ensureViewerPlaceholder(slot, index, file, request.sideClass, media)?._shogaPixels) return;
                const blob = await fetchJellyfinImageBlob(file, size, controller.signal, {
                    thumbnail: true, reduced: true, maxHeight: size, quality: 42, timeoutMs: 4000, priority: 'high'
                });
                if (!isCurrent()) return;
                const bitmap = await decodeThumbnailBitmap(blob, undefined, controller.signal);
                try {
                    if (isCurrent()) ensureViewerPlaceholder(slot, index, file, request.sideClass, media, bitmap);
                } finally {
                    bitmap?.close?.();
                }
            });
        } catch (_) {
        } finally {
            request.finish();
            if (media._shogaPreviewRequest === request) delete media._shogaPreviewRequest;
        }
    }, 0);
}

function attachViewerPlaceholder(slot, index, file, sideClass, media) {
    const preview = ensureViewerPlaceholder(slot, index, file, sideClass, media);
    if (preview && !preview._shogaPixels && !isVideoFileLike(file)) scheduleViewerPlaceholderRequest(slot, index, file, sideClass, media);
}

async function revealViewerImage(img, fileIndex, sourceFile, isCurrentLoad) {
    const src = img.src;
    const isCurrent = () => isCurrentLoad() && img.src === src;
    try {
        if (typeof img.decode === 'function') await img.decode();
    } catch (_) {
        if (isCurrent() && !img._shogaLoadReady) await recoverViewerImage(img, fileIndex, sourceFile, isCurrentLoad, true);
        return false;
    }
    const isDecoded = () => isCurrent() && img.complete && img.naturalWidth > 0;
    if (!isDecoded()) return false;
    syncLoadedImageOriginalDimensions(img, sourceFile);
    // Never composite a frozen preview over transparent animation frames.
    if (sourceFile.type === 'image/gif' || /\.gif$/i.test(sourceFile.name)) {
        releaseViewerPlaceholder(img, true);
    }
    img.style.transition = 'none';
    img.style.opacity = '1';
    if (img._placeholder) {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (!isDecoded()) return false;
    }
    return true;
}

function refreshViewerGridPlaceholder(canvas) {
    const file = canvas.fileData;
    const index = Number(canvas.parentElement?.dataset.index);
    if (!Number.isInteger(index) || files[index] !== file) return;
    for (const slot of [dom.viewerContent, dom.slots.prev, dom.slots.next]) {
        const media = Array.from(slot.children).find(node => node.classList.contains('shoga-main-media') &&
            node.dataset.fileIndex === String(index) && !node.classList.contains('crossfade-clone'));
        if (!media || viewerPreviewMediaReady(media) ||
            (media.tagName === 'IMG' && media._shogaSourceFile && media._shogaSourceFile !== file)) continue;
        const side = media.classList.contains('spread-left') ? 'spread-left' :
            media.classList.contains('spread-right') ? 'spread-right' : '';
        ensureViewerPlaceholder(slot, index, file, side, media);
    }
}

function populateSlot(slot, targetIndex, token = null, onComplete = null) {
    let loadPromises = [];
    if (targetIndex < 0 || targetIndex >= files.length) {
        clearViewerSlot(slot);
        if (onComplete) onComplete();
        return;
    }

    const rawGroup = getSpreadGroup(targetIndex);
    let indices = [...rawGroup];
    const mode = getCurrentLayoutMode();

    if (mode === 'SPREAD' && indices.length === 2) {
        if (readDir === 'RTL') indices.reverse();
    }

    let actualMode = upscaleMode;
    let isBilinear = actualMode === 'BILINEAR';
    let originalTargetRatio = (isHighMemMode && is4xEnabled && !isBilinear && actualMode !== 'ADPTV_SHOGA') ? 4.0 : (isBilinear ? 1.0 : 2.0);

    const currentItems = Array.from(slot.children).filter(el => el.classList.contains('shoga-main-media'));
    let needsRebuild = currentItems.length !== indices.length;
    if (!needsRebuild) {
        indices.forEach((idx, i) => {
            const isUIBroken = currentItems[i].classList.contains('broken-file-ui');
            const isFileBroken = files[idx] && files[idx].isBroken;
            const isVideo = files[idx] && isVideoFileLike(files[idx]);
            const isUIVideo = currentItems[i].tagName && currentItems[i].tagName.toLowerCase() === 'video';
            if (isUIBroken !== !!isFileBroken || isVideo !== isUIVideo || currentItems[i].dataset.fileIndex !== String(idx) ||
                (!isVideo && !isUIBroken && currentItems[i]._shogaSourceFile !== files[idx])) needsRebuild = true;
        });
    }

    if (needsRebuild) {
        const retainedPreviews = Array.from(slot.children).filter(node =>
            indices.some(index => !files[index]?.isBroken && matchingViewerPlaceholder(node, index, files[index])));
        clearViewerSlot(slot, retainedPreviews);
        const networkTasks = [];
        indices.forEach((idx, i) => {
            if (files[idx] && files[idx].isBroken) {
                const errDiv = document.createElement('div');
                errDiv.className = 'broken-file-ui';
                if (mode === 'SPREAD' && indices.length === 2) {
                    errDiv.classList.add(i === 0 ? 'spread-left' : 'spread-right');
                }
                errDiv.style.display = 'flex';
                errDiv.style.flexDirection = 'column';
                errDiv.style.alignItems = 'center';
                errDiv.style.justifyContent = 'center';
                errDiv.style.width = '100%';
                errDiv.style.height = '100%';
                errDiv.style.color = '#ef4444';
                errDiv.style.backgroundColor = 'rgba(255,255,255,0.05)';
                errDiv.innerHTML = `<svg viewBox="0 0 24 24" width="48" height="48" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg><div style="margin-top:10px; font-size:0.8rem; font-weight:600; letter-spacing:1px;">MEDIA CORRUPTED</div>`;
                slot.appendChild(errDiv);
                return;
            }

            const isVideo = files[idx] && isVideoFileLike(files[idx]);
            const mediaEl = document.createElement(isVideo ? 'video' : 'img');
            mediaEl.draggable = false;
            const url = getFileUrl(idx);

            if (mode === 'SPREAD' && indices.length === 2) {
                mediaEl.className = i === 0 ? 'spread-left' : 'spread-right';
            } else {
                mediaEl.className = '';
            }

            mediaEl.dataset.fileIndex = idx;
            mediaEl.dataset.originalUrl = url;
            mediaEl.classList.add('shoga-main-media');
            normalizeMediaElementLayout(mediaEl);

            const sideClass = mode === 'SPREAD' && indices.length === 2 ? (i === 0 ? 'spread-left' : 'spread-right') : '';
            attachViewerPlaceholder(slot, idx, files[idx], sideClass, mediaEl);

            if (isVideo) {
                mediaEl.controls = true;
                mediaEl.playsInline = true;
                mediaEl.loop = true;
                mediaEl.muted = true;

                mediaEl._shogaAutoplayAttempted = false;
                const handleVideoReady = function () {
                    if (this.isConnected && files[idx] === sourceVideoFile && this.readyState >= 2) {
                        this._shogaReadyVideoFile = sourceVideoFile;
                        refreshGridThumbnailFromVideo(this, sourceVideoFile, idx);
                        releaseViewerPlaceholder(this, true);
                        if (!this._shogaAutoplayAttempted && this.closest('#viewer-content') && this.paused) {
                            this._shogaAutoplayAttempted = true;
                            this.play().catch(() => { });
                        }
                    }
                };
                mediaEl.onloadeddata = handleVideoReady;
                mediaEl.oncanplay = handleVideoReady;
                mediaEl.onplaying = handleVideoReady;

                networkTasks.push({
                    idx, isPlaceholder: false, execute: () => {
                        if (url.includes('.m3u8')) {
                            if (window.Hls && Hls.isSupported()) {
                                const hls = new Hls(jellyfinHlsConfig(files[idx]));
                                hls.attachMedia(mediaEl);
                                hls.on(Hls.Events.MEDIA_ATTACHED, () => {
                                        if (!mediaEl.isConnected || files[idx] !== sourceVideoFile ||
                                                mediaEl.hlsInstance !== hls) return;
                                        hls.loadSource(jellyfinHlsSource(url, sourceVideoFile));
                                });
                                hls.on(Hls.Events.MANIFEST_PARSED, () => {
                                        if (!mediaEl.isConnected || files[idx] !== sourceVideoFile ||
                                                hls !== mediaEl.hlsInstance) return;
                                        if (!mediaEl._shogaAutoplayAttempted && mediaEl.closest('#viewer-content')) {
                                                mediaEl._shogaAutoplayAttempted = true;
                                                mediaEl.play().catch(() => { });
                                        }
                                });
                                hls.on(Hls.Events.ERROR, (event, data) => {
                                        if (!data?.fatal || !mediaEl.isConnected ||
                                                files[idx] !== sourceVideoFile || mediaEl.hlsInstance !== hls) return;
                                        delete mediaEl.hlsInstance;
                                        hls.destroy();
                                        mediaEl.src = jellyfinNativeMediaUrl(url, sourceVideoFile, true);
                                });
                                mediaEl.hlsInstance = hls;
                            } else if (mediaEl.canPlayType('application/vnd.apple.mpegurl')) {
                                mediaEl.src = jellyfinNativeMediaUrl(url, files[idx]);
                            } else {
                                mediaEl.src = jellyfinNativeMediaUrl(url, files[idx], true);
                            }
                        } else {
                            mediaEl.src = jellyfinNativeMediaUrl(url, files[idx]);
                        }
                    }
                });

                let vidResolve;
                loadPromises.push(new Promise(r => vidResolve = r));

                mediaEl.onloadedmetadata = function () {
                    if (!this.isConnected || files[idx] !== sourceVideoFile) { vidResolve(); return; }
                    if (!this.dataset.origNw) {
                        this.dataset.origNw = this.videoWidth;
                        this.dataset.origNh = this.videoHeight;
                        const currentIdx = parseInt(this.dataset.fileIndex, 10);
                        if (!isNaN(currentIdx) && files[currentIdx] && !files[currentIdx].nw) {
                            files[currentIdx].nw = this.videoWidth;
                            files[currentIdx].nh = this.videoHeight;
                        }
                        this.style.aspectRatio = `${this.videoWidth} / ${this.videoHeight}`;
                        this.style.setProperty('--orig-w', `${this.videoWidth}px`);
                        this.style.setProperty('--orig-h', `${this.videoHeight}px`);
                    }
                    vidResolve();
                };

                const sourceVideoFile = files[idx];
                mediaEl.onerror = function () {
                    if (!this.isConnected || files[idx] !== sourceVideoFile) { vidResolve(); return; }
                    releaseViewerPlaceholder(this, true);
                    if (this.error?.code === 4) {
                        handleVideoTranscode(sourceVideoFile, idx, this);
                    } else {
                        showImageRetryButton(this, idx, 'VIDEO LOAD FAILED — TAP TO RETRY');
                    }
                    vidResolve();
                };
                setTimeout(vidResolve, 1500);
                slot.appendChild(mediaEl);
            } else {
                const img = mediaEl;
                const sourceFile = files[idx];
                img._shogaSourceFile = sourceFile;
                img._shogaLoadReady = false;
                img._shogaRetryCount = 0;
                img._shogaRecovering = false;
                invalidateViewerImageSwap(img);
                const loadEpoch = (img._shogaLoadEpoch || 0) + 1;
                img._shogaLoadEpoch = loadEpoch;
                const isCurrentLoad = () => img.isConnected && img._shogaLoadEpoch === loadEpoch &&
                    img.dataset.fileIndex === String(idx) && files[idx] === sourceFile && img._shogaSourceFile === sourceFile;
                img.decoding = 'async';
                img.style.opacity = '0';
                img.style.transition = 'opacity 0.2s ease-out';

                let imgResolve;
                loadPromises.push(new Promise(r => imgResolve = r));
                setTimeout(imgResolve, isLowEndHardware ? 900 : 1600);

                networkTasks.push({
                    idx, isPlaceholder: false, execute: async () => {
                        let isAnim = await checkAnimated(sourceFile);
                        if (!isCurrentLoad()) { imgResolve(); return; }
                        let checkRatio = originalTargetRatio;
                        if (actualMode === 'ADPTV_SHOGA' && files[idx] && files[idx].nw) {
                            let displayW = window.innerWidth * currentZoom;
                            if (getCurrentLayoutMode() === 'SPREAD' && getSpreadGroup(idx).length === 2) displayW *= 0.5;
                            let dRatio = displayW / files[idx].nw;
                            checkRatio = Math.ceil(dRatio * 10) / 10;
                            if (checkRatio < 0.1) checkRatio = 0.1;
                            const maxArea = getDynamicMaxArea();
                            while ((files[idx].nw * checkRatio * files[idx].nh * checkRatio > maxArea || files[idx].nw * checkRatio > 16384 || files[idx].nh * checkRatio > 16384) && checkRatio > 1.0) {
                                checkRatio = Math.max(1.0, checkRatio - 0.1);
                            }
                            checkRatio = Math.round(checkRatio * 10) / 10;
                        } else if (originalTargetRatio === 4.0 && files[idx] && files[idx].nw) {
                            if (files[idx].nw * 4.0 > 16384 || files[idx].nh * 4.0 > 16384) {
                                checkRatio = 2.0;
                            }
                        }

                        let cacheKey = url + '_' + actualMode + '_' + checkRatio;
                        let cachedUrl = upscaleCache.get(cacheKey);
                        let bestCachedRatio = -1;

                        for (let [key, cacheVal] of upscaleCache.entries()) {
                            if (key.startsWith(url + '_' + actualMode + '_')) {
                                let cachedRatio = parseFloat(key.split('_').pop());
                                if (!isNaN(cachedRatio) && cachedRatio >= checkRatio) {
                                    if (cacheVal !== 'error' && cacheVal !== 'skipped' && cacheVal !== 'processing') {
                                        if (bestCachedRatio === -1 || cachedRatio < bestCachedRatio) {
                                            cacheKey = key;
                                            bestCachedRatio = cachedRatio;
                                            cachedUrl = cacheVal;
                                        }
                                    }
                                }
                            }
                        }

                        img.onload = async function () {
                            if (!await revealViewerImage(this, idx, sourceFile, isCurrentLoad)) {
                                imgResolve();
                                return;
                            }
                            rememberAdaptiveViewerDimensions(this, sourceFile);
                            if (sourceFile.isJellyfin && idx === currentIndex && dom.viewerContent.contains(this)) void updateUpscaleUIState();
                            this._shogaRetryCount = 0;
                            this._shogaLoadReady = true;
                            refreshGridThumbnailFromImage(this, sourceFile, idx);
                            delete this.dataset.loadFailed;
                            if (sourceFile.isJellyfin && dom.viewerContent.contains(this)) populateAdjacentViewerSlots(currentRenderToken);
                            releaseViewerPlaceholder(this);
                            if (dom.viewerContent.contains(this) && this._shogaAdaptiveResolution) scheduleAdaptiveViewerUpgrade();
                            clearTimeout(upscaleDebounceTimer);
                            upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
                            imgResolve();
                        };

                        img.onerror = function () {
                            void recoverViewerImage(this, idx, sourceFile, isCurrentLoad).finally(imgResolve);
                        };

                        let finalUrlToSet = url;
                        const adaptiveLocal = !sourceFile.isJellyfin && !isAnim && isAdaptiveLocalCandidate(sourceFile) &&
                            await getAdaptiveLocalDimensions(sourceFile) && !viewerResolutionPlan(img, sourceFile).original;
                        if (!isCurrentLoad()) { imgResolve(); return; }
                        let useCache = (!sourceFile.isJellyfin && !isAnim && !adaptiveLocal && upscaleMode !== 'OFF' && cachedUrl && cachedUrl !== 'error' && cachedUrl !== 'processing' && cachedUrl !== 'skipped');

                        if (useCache) {
                            lockMediaElementToOriginalDimensions(img, files[idx]);
                            img.src = cachedUrl;
                            img.dataset.upscaleAppliedTier = cacheKey;
                        } else {
                            if (sourceFile.isJellyfin) {
                                try {
                                    finalUrlToSet = await fetchViewerJellyfinImage(img, sourceFile, isCurrentLoad);
                                    if (!finalUrlToSet || !isCurrentLoad()) { imgResolve(); return; }
                                    if (!dom.infoPanel.classList.contains('hidden')) updateInfoPanel();
                                } catch (error) {
                                    handleViewerImageFailure(img, idx, sourceFile, isCurrentLoad);
                                    imgResolve();
                                    return;
                                }
                            }

                            if (!sourceFile.isJellyfin) finalUrlToSet = await prepareAdaptiveLocalImage(img, sourceFile, isCurrentLoad, finalUrlToSet, isAnim);
                            if (!isCurrentLoad()) { imgResolve(); return; }
                            lockMediaElementToOriginalDimensions(img, files[idx]);
                            img.src = finalUrlToSet;
                            if (upscaleMode !== 'OFF') {
                                img.dataset.upscaleAppliedTier = 'NATIVE_BILINEAR';
                            } else {
                                delete img.dataset.upscaleAppliedTier;
                            }
                        }
                    }
                });
                slot.appendChild(img);
            }
        });

        networkTasks.sort((a, b) => a.idx - b.idx);
        networkTasks.filter(t => t.isPlaceholder).forEach(t => t.execute());
        networkTasks.filter(t => !t.isPlaceholder).forEach(t => t.execute());

    } else {
        const networkTasks = [];
        indices.forEach((idx, i) => {
            if (files[idx] && files[idx].isBroken) return;

            const url = getFileUrl(idx);
            const mediaEl = currentItems[i];
            const expectedClass = (mode === 'SPREAD' && indices.length === 2) ? (i === 0 ? 'spread-left' : 'spread-right') : '';

            if (mediaEl.className !== (expectedClass ? expectedClass + ' shoga-main-media' : 'shoga-main-media')) {
                mediaEl.className = expectedClass;
                mediaEl.classList.add('shoga-main-media');
                normalizeMediaElementLayout(mediaEl);
            }

            const needsReload = mediaEl.dataset.loadFailed || mediaEl.dataset.originalUrl !== url ||
                (mediaEl.tagName.toLowerCase() === 'video' && !mediaEl.hasAttribute('src') && !mediaEl.hlsInstance);
            if (!needsReload && !viewerPreviewMediaReady(mediaEl)) attachViewerPlaceholder(slot, idx, files[idx], expectedClass, mediaEl);
            if (needsReload) {
                delete mediaEl.dataset.loadFailed;
                if (mediaEl.tagName === 'IMG') {
                    mediaEl._shogaLoadEpoch = (mediaEl._shogaLoadEpoch || 0) + 1;
                    mediaEl.onload = null;
                    mediaEl.onerror = null;
                    mediaEl._shogaLoadReady = false;
                    mediaEl.removeAttribute('src');
                    invalidateViewerImageSwap(mediaEl);
                }
                cancelAdaptiveViewerUpgrade(mediaEl);
                delete mediaEl._shogaAdaptiveResolution;
                delete mediaEl._shogaAdaptiveOriginalBlob;
                delete mediaEl._shogaAdaptiveFailure;
                if (mediaEl.dataset.adaptiveBlobUrl) {
                    const previous = mediaEl.dataset.adaptiveBlobUrl;
                    delete mediaEl.dataset.adaptiveBlobUrl;
                    safeRevokeBlobUrl(previous);
                }
                if (mediaEl._fetchAbortController) {
                    mediaEl._fetchAbortController.abort();
                    delete mediaEl._fetchAbortController;
                }
                if (mediaEl.dataset.jellyfinBlobUrl) {
                    const previousBlobUrl = mediaEl.dataset.jellyfinBlobUrl;
                    delete mediaEl.dataset.jellyfinBlobUrl;
                    safeRevokeBlobUrl(previousBlobUrl);
                }

                Array.from(slot.children).forEach(child => {
                    if (child.classList.contains('crossfade-clone')) {
                        if (expectedClass === '' || child.classList.contains(expectedClass)) {
                            child.remove();
                        }
                    }
                });

                mediaEl.className = expectedClass;

                mediaEl.dataset.fileIndex = idx;
                mediaEl.dataset.originalUrl = url;
                mediaEl.classList.add('shoga-main-media');
                normalizeMediaElementLayout(mediaEl);
                clearMediaElementOriginalDimensionLock(mediaEl);

                const isVideo = files[idx] && isVideoFileLike(files[idx]);

                cancelViewerPlaceholderRequest(mediaEl);
                attachViewerPlaceholder(slot, idx, files[idx], expectedClass, mediaEl);

                if (isVideo) {
                    let vidResolve;
                    loadPromises.push(new Promise(r => vidResolve = r));

                    delete mediaEl._shogaReadyVideoFile;
                    mediaEl._shogaAutoplayAttempted = false;
                    const handleVideoReady = function () {
                        if (this.isConnected && files[idx] === sourceVideoFile && this.readyState >= 2) {
                            this._shogaReadyVideoFile = sourceVideoFile;
                            refreshGridThumbnailFromVideo(this, sourceVideoFile, idx);
                            releaseViewerPlaceholder(this, true);
                            if (!this._shogaAutoplayAttempted && this.closest('#viewer-content') && this.paused) {
                                this._shogaAutoplayAttempted = true;
                                this.play().catch(() => { });
                            }
                        }
                    };
                    mediaEl.onloadeddata = handleVideoReady;
                    mediaEl.oncanplay = handleVideoReady;
                    mediaEl.onplaying = handleVideoReady;

                    networkTasks.push({
                        idx, isPlaceholder: false, execute: () => {
                            if (url.includes('.m3u8')) {
                                if (window.Hls && Hls.isSupported()) {
                                    if (mediaEl.hlsInstance) {
                                        mediaEl.hlsInstance.destroy();
                                        delete mediaEl.hlsInstance;
                                    }
                                    mediaEl.removeAttribute('src');
                                    mediaEl.load();

                                    const hls = new Hls(jellyfinHlsConfig(files[idx]));
                                    hls.attachMedia(mediaEl);
                                    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
                                            if (!mediaEl.isConnected || files[idx] !== sourceVideoFile ||
                                                    mediaEl.hlsInstance !== hls) return;
                                            hls.loadSource(jellyfinHlsSource(url, sourceVideoFile));
                                    });
                                    hls.on(Hls.Events.MANIFEST_PARSED, () => {
                                            if (!mediaEl.isConnected || files[idx] !== sourceVideoFile ||
                                                    hls !== mediaEl.hlsInstance) return;
                                            if (!mediaEl._shogaAutoplayAttempted && mediaEl.closest('#viewer-content')) {
                                                    mediaEl._shogaAutoplayAttempted = true;
                                                    mediaEl.play().catch(() => { });
                                            }
                                    });
                                    hls.on(Hls.Events.ERROR, (event, data) => {
                                            if (!data?.fatal || !mediaEl.isConnected ||
                                                    files[idx] !== sourceVideoFile || mediaEl.hlsInstance !== hls) return;
                                            delete mediaEl.hlsInstance;
                                            hls.destroy();
                                            mediaEl.src = jellyfinNativeMediaUrl(url, sourceVideoFile, true);
                                    });
                                    mediaEl.hlsInstance = hls;
                                } else if (mediaEl.canPlayType('application/vnd.apple.mpegurl')) {
                                    mediaEl.src = jellyfinNativeMediaUrl(url, files[idx]);
                                } else {
                                    mediaEl.src = jellyfinNativeMediaUrl(url, files[idx], true);
                                }
                            } else {
                                if (mediaEl.hlsInstance) {
                                    mediaEl.hlsInstance.destroy();
                                    delete mediaEl.hlsInstance;
                                }
                                mediaEl.removeAttribute('src');
                                mediaEl.load();
                                mediaEl.src = jellyfinNativeMediaUrl(url, files[idx]);
                            }
                        }
                    });
                    delete mediaEl.dataset.origNw;
                    delete mediaEl.dataset.origNh;

                    mediaEl.onloadedmetadata = function () { vidResolve(); };
                    const sourceVideoFile = files[idx];
                    mediaEl.onerror = function () {
                        if (!this.isConnected || files[idx] !== sourceVideoFile) { vidResolve(); return; }
                        releaseViewerPlaceholder(this, true);
                        if (this.error?.code === 4) {
                            handleVideoTranscode(sourceVideoFile, idx, this);
                        } else {
                            showImageRetryButton(this, idx, 'VIDEO LOAD FAILED — TAP TO RETRY');
                        }
                        vidResolve();
                    };
                    setTimeout(vidResolve, 1500);

                } else {
                    const img = mediaEl;
                    const sourceFile = files[idx];
                    img._shogaSourceFile = sourceFile;
                    img._shogaLoadReady = false;
                    img._shogaRetryCount = 0;
                    img._shogaRecovering = false;
                    invalidateViewerImageSwap(img);
                    const loadEpoch = (img._shogaLoadEpoch || 0) + 1;
                    img._shogaLoadEpoch = loadEpoch;
                    const isCurrentLoad = () => img.isConnected && img._shogaLoadEpoch === loadEpoch &&
                        img.dataset.fileIndex === String(idx) && files[idx] === sourceFile && img._shogaSourceFile === sourceFile;
                    img.decoding = 'async';
                    img.style.opacity = '0';
                    img.style.transition = 'opacity 0.2s ease-out';

                    let imgResolve;
                    loadPromises.push(new Promise(r => imgResolve = r));
                    setTimeout(imgResolve, isLowEndHardware ? 900 : 1600);

                    networkTasks.push({
                        idx, isPlaceholder: false, execute: async () => {
                            let itemMode = actualMode;
                            let isAnim = await checkAnimated(sourceFile);
                            if (!isCurrentLoad()) { imgResolve(); return; }
                            let checkRatio = originalTargetRatio;
                            if (itemMode === 'ADPTV_SHOGA' && files[idx] && files[idx].nw) {
                                let displayW = window.innerWidth * currentZoom;
                                let displayH = window.innerHeight * currentZoom;
                                if (getCurrentLayoutMode() === 'SPREAD' && getSpreadGroup(idx).length === 2) displayW *= 0.5;
                                let dRatio = displayW / files[idx].nw;
                                checkRatio = Math.ceil(dRatio * 10) / 10;
                                if (checkRatio < 0.1) checkRatio = 0.1;
                                const maxArea = getDynamicMaxArea();
                                while ((files[idx].nw * checkRatio * files[idx].nh * checkRatio > maxArea || files[idx].nw * checkRatio > 16384 || files[idx].nh * checkRatio > 16384) && checkRatio > 1.0) {
                                    checkRatio = Math.max(1.0, checkRatio - 0.1);
                                }
                                checkRatio = Math.round(checkRatio * 10) / 10;

                                if (checkRatio < 1.0 && (files[idx].nw >= displayW * 2 || files[idx].nh >= displayH * 2)) {
                                    itemMode = 'BILINEAR';
                                    checkRatio = 1.0;
                                }
                            } else if (originalTargetRatio === 4.0 && files[idx] && files[idx].nw) {
                                if (files[idx].nw * 4.0 > 16384 || files[idx].nh * 4.0 > 16384) {
                                    checkRatio = 2.0;
                                }
                            }

                            let cacheKey = url + '_' + itemMode + '_' + checkRatio;
                            let cachedUrl = upscaleCache.get(cacheKey);
                            let bestCachedRatio = -1;

                            for (let [key, cacheVal] of upscaleCache.entries()) {
                                if (key.startsWith(url + '_' + itemMode + '_')) {
                                    let cachedRatio = parseFloat(key.split('_').pop());
                                    if (!isNaN(cachedRatio) && cachedRatio >= checkRatio) {
                                        if (cacheVal !== 'error' && cacheVal !== 'skipped' && cacheVal !== 'processing') {
                                            if (bestCachedRatio === -1 || cachedRatio < bestCachedRatio) {
                                                cacheKey = key;
                                                bestCachedRatio = cachedRatio;
                                                cachedUrl = cacheVal;
                                            }
                                        }
                                    }
                                }
                            }

                            img.onload = async function () {
                                if (!await revealViewerImage(this, idx, sourceFile, isCurrentLoad)) {
                                    imgResolve();
                                    return;
                                }
                                rememberAdaptiveViewerDimensions(this, sourceFile);
                            if (sourceFile.isJellyfin && idx === currentIndex && dom.viewerContent.contains(this)) void updateUpscaleUIState();
                                this._shogaRetryCount = 0;
                                this._shogaLoadReady = true;
                                refreshGridThumbnailFromImage(this, sourceFile, idx);
                                delete this.dataset.loadFailed;
                                if (sourceFile.isJellyfin && dom.viewerContent.contains(this)) populateAdjacentViewerSlots(currentRenderToken);
                                releaseViewerPlaceholder(this);
                                if (dom.viewerContent.contains(this) && this._shogaAdaptiveResolution) scheduleAdaptiveViewerUpgrade();
                                clearTimeout(upscaleDebounceTimer);
                                upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
                                imgResolve();
                            };

                            img.onerror = function () {
                                void recoverViewerImage(this, idx, sourceFile, isCurrentLoad).finally(imgResolve);
                            };

                            let finalUrlToSet = url;
                            const adaptiveLocal = !sourceFile.isJellyfin && !isAnim && isAdaptiveLocalCandidate(sourceFile) &&
                                await getAdaptiveLocalDimensions(sourceFile) && !viewerResolutionPlan(img, sourceFile).original;
                            if (!isCurrentLoad()) { imgResolve(); return; }
                            let useCache = (!sourceFile.isJellyfin && !isAnim && !adaptiveLocal && upscaleMode !== 'OFF' && cachedUrl && cachedUrl !== 'error' && cachedUrl !== 'processing' && cachedUrl !== 'skipped');

                            if (useCache) {
                                lockMediaElementToOriginalDimensions(img, files[idx]);
                                img.src = cachedUrl;
                                img.dataset.upscaleAppliedTier = cacheKey;
                            } else {
                                if (sourceFile.isJellyfin) {
                                    try {
                                        finalUrlToSet = await fetchViewerJellyfinImage(img, sourceFile, isCurrentLoad);
                                        if (!finalUrlToSet || !isCurrentLoad()) { imgResolve(); return; }
                                        if (!dom.infoPanel.classList.contains('hidden')) updateInfoPanel();
                                    } catch (error) {
                                        handleViewerImageFailure(img, idx, sourceFile, isCurrentLoad);
                                        imgResolve();
                                        return;
                                    }
                                }

                                if (!sourceFile.isJellyfin) finalUrlToSet = await prepareAdaptiveLocalImage(img, sourceFile, isCurrentLoad, finalUrlToSet, isAnim);
                                if (!isCurrentLoad()) { imgResolve(); return; }
                                lockMediaElementToOriginalDimensions(img, files[idx]);
                                img.src = finalUrlToSet;
                                if (upscaleMode !== 'OFF') {
                                    img.dataset.upscaleAppliedTier = 'NATIVE_BILINEAR';
                                } else {
                                    delete img.dataset.upscaleAppliedTier;
                                }
                            }

                            delete img.dataset.upscaleProcessingKey;
                            delete img.dataset.pendingSwapUrl;
                            delete img.pendingUpscaleSwap;
                        }
                    });
                }
            }
        });

        networkTasks.sort((a, b) => a.idx - b.idx);
        networkTasks.filter(t => t.isPlaceholder).forEach(t => t.execute());
        networkTasks.filter(t => !t.isPlaceholder).forEach(t => t.execute());
    }

    if (onComplete) {
        if (loadPromises.length > 0) {
            Promise.all(loadPromises).finally(() => {
                if (token !== null && currentRenderToken !== token) return;
                onComplete();
            });
        } else {
            onComplete();
        }
    }
}

async function updateUpscaleUIState() {
    if (viewMode !== 'VIEWER' || files.length === 0) return;
    const currentFile = files[currentIndex];
    if (!currentFile) return;

    const isAnim = await checkAnimated(currentFile) || isVideoFileLike(currentFile);
    if (viewMode !== 'VIEWER' || files[currentIndex] !== currentFile) return;

    const advancedUpscaleButtons = document.querySelectorAll('#upscale-adptv, #upscale-anime4k, #upscale-xbrz, #upscale-fsr');
    const bilinearBtn = document.getElementById('upscale-bilinear');

    if (isAnim) {
        advancedUpscaleButtons.forEach(btn => {
            btn.disabled = true;
            btn.style.opacity = '0.3';
            btn.style.cursor = 'not-allowed';
            btn.title = 'Disabled for animated images';
        });
    } else {
        advancedUpscaleButtons.forEach(btn => {
            btn.disabled = false;
            btn.style.opacity = '';
            btn.style.cursor = '';
            if (btn.id === 'upscale-adptv') btn.title = 'Adaptive Shoga+';
            if (btn.id === 'upscale-anime4k') btn.title = 'Anime4K';
            if (btn.id === 'upscale-xbrz') btn.title = 'xBRZ';
            if (btn.id === 'upscale-fsr') btn.title = 'FSR Shoga+';
        });
    }

    if (bilinearBtn) {
        bilinearBtn.disabled = false;
        bilinearBtn.style.opacity = '';
        bilinearBtn.style.cursor = '';
        bilinearBtn.title = 'Bilinear';
    }
}

function normalizeMediaElementLayout(el) {
    if (!el) return;
    el.style.removeProperty('position');
    el.style.removeProperty('left');
    el.style.removeProperty('top');
    el.style.removeProperty('right');
    el.style.removeProperty('bottom');
    el.style.removeProperty('margin');
    el.style.removeProperty('width');
    el.style.removeProperty('height');
}

function clearMediaElementOriginalDimensionLock(el) {
    if (!el) return;

    delete el.dataset.origNw;
    delete el.dataset.origNh;
    el.style.removeProperty('--orig-w');
    el.style.removeProperty('--orig-h');
    el.style.removeProperty('aspect-ratio');
}

function lockMediaElementToOriginalDimensions(el, fileObj, width, height) {
    if (!el) return;

    const originalWidth = Number(width || (fileObj && fileObj.nw));
    const originalHeight = Number(height || (fileObj && fileObj.nh));
    if (!originalWidth || !originalHeight) return;

    if (fileObj) {
        fileObj.nw = originalWidth;
        fileObj.nh = originalHeight;
    }

    el.dataset.origNw = String(originalWidth);
    el.dataset.origNh = String(originalHeight);
    el.style.setProperty('--orig-w', `${originalWidth}px`);
    el.style.setProperty('--orig-h', `${originalHeight}px`);
    el.style.aspectRatio = `${originalWidth} / ${originalHeight}`;
}

function syncLoadedImageOriginalDimensions(img, fileObj) {
    if (!img || !fileObj) return;

    if (fileObj._shogaAdaptiveNativeWidth && fileObj._shogaAdaptiveNativeHeight &&
        (!fileObj.isJellyfin || !fileObj.nw || !fileObj.nh)) {
        lockMediaElementToOriginalDimensions(img, fileObj, fileObj._shogaAdaptiveNativeWidth, fileObj._shogaAdaptiveNativeHeight);
        return;
    }

    const isShowingOriginal = img.src === img.dataset.originalUrl || img.dataset.upscaleAppliedTier === 'NATIVE_BILINEAR' || !img.dataset.upscaleAppliedTier;
    if ((!fileObj.nw || !fileObj.nh) && isShowingOriginal && img.naturalWidth && img.naturalHeight) {
        lockMediaElementToOriginalDimensions(img, fileObj, img.naturalWidth, img.naturalHeight);
        return;
    }

    lockMediaElementToOriginalDimensions(img, fileObj);
}

function updateVideoPlayback() {
    if (viewMode !== 'VIEWER') return;
    dom.viewerSlider.querySelectorAll('video').forEach(v => {
        if (v.closest('#viewer-content')) {
            v.play().catch(e => { });
        } else {
            v.pause();
        }
    });
}

function cancelUnreadyJellyfinSideImages(slot) {
    for (const img of slot.children) {
        if (img.tagName !== 'IMG' || !img._shogaSourceFile?.isJellyfin || img._shogaLoadReady ||
            !img._fetchAbortController) continue;
        img._shogaLoadEpoch = (img._shogaLoadEpoch || 0) + 1;
        img.dataset.loadFailed = 'true';
        img.onload = null;
        img.onerror = null;
        img._fetchAbortController.abort();
        delete img._fetchAbortController;
    }
}

function currentJellyfinSpreadReady() {
    const images = Array.from(dom.viewerContent.children);
    return getSpreadGroup(currentIndex).every(index => {
        const file = files[index];
        if (!file?.isJellyfin || isVideoFileLike(file)) return true;
        const img = images.find(node => node.dataset?.fileIndex === String(index) && node.classList.contains('shoga-main-media'));
        return isViewerImageReady(img, file) || !!img?.classList.contains('broken-file-ui');
    });
}

let adjacentViewerPopulateToken = -1;
function populateAdjacentViewerSlots(token) {
    if (currentRenderToken !== token || viewMode !== 'VIEWER' || adjacentViewerPopulateToken === token) return;
    const remoteSpread = getSpreadGroup(currentIndex).some(index => files[index]?.isJellyfin && !isVideoFileLike(files[index]));
    if (remoteSpread && !currentJellyfinSpreadReady()) return;
    adjacentViewerPopulateToken = token;
    if (readDir === 'LTR') {
        populateSlot(dom.slots.prev, prevIndex, token);
        populateSlot(dom.slots.next, nextIndex, token);
    } else {
        populateSlot(dom.slots.prev, nextIndex, token);
        populateSlot(dom.slots.next, prevIndex, token);
    }
}

function renderViewer() {
    if (files.length === 0 || viewMode !== 'VIEWER') return;
    for (const node of dom.viewerContent.children) {
        if (node._shogaAdaptiveUpgrade) cancelAdaptiveViewerUpgrade(node);
    }
    cancelViewerInteraction();
    cancelUpscalePreloading();

    updateIndices();

    let fitClass = `fit-${fitMode.toLowerCase()}`;
    let mode = getCurrentLayoutMode();
    let spreadClass = mode === 'SPREAD' ? 'view-spread ' : '';

    dom.slots.prev.className = `view-slot ${spreadClass}${fitClass}`;
    dom.slots.curr.className = `view-slot ${spreadClass}${fitClass}`;
    dom.slots.next.className = `view-slot ${spreadClass}${fitClass}`;

    if (!dom.viewerContent.parentElement) dom.slots.curr.appendChild(dom.viewerContent);

    currentRenderToken++;
    const token = currentRenderToken;

    const preInjectPlaceholder = (slot, targetIndex) => {
        if (targetIndex < 0 || targetIndex >= files.length) {
            clearViewerSlot(slot);
            return;
        }
        const indices = [...getSpreadGroup(targetIndex)];
        if (mode === 'SPREAD' && indices.length === 2 && readDir === 'RTL') indices.reverse();
        const expected = new Set(indices.map(String));
        const stale = Array.from(slot.children).some(node =>
            node.classList.contains('shoga-main-media') &&
            (!expected.has(node.dataset.fileIndex) ||
                (node.tagName === 'IMG' && node._shogaSourceFile !== files[Number(node.dataset.fileIndex)])));
        if (stale) clearViewerSlot(slot);
        for (const node of Array.from(slot.children)) {
            if (node.classList.contains('shoga-placeholder') &&
                !indices.some(index => matchingViewerPlaceholder(node, index, files[index]))) node.remove();
            if (node._shogaPreviewRequest) cancelViewerPlaceholderRequest(node);
        }
        indices.forEach((index, position) => {
            const media = Array.from(slot.children).find(node => node.classList.contains('shoga-main-media') &&
                node.dataset.fileIndex === String(index) && !node.classList.contains('crossfade-clone'));
            const side = mode === 'SPREAD' && indices.length === 2 ? (position === 0 ? 'spread-left' : 'spread-right') : '';
            ensureViewerPlaceholder(slot, index, files[index], side, media || null);
        });
    };

    if (readDir === 'LTR') {
        preInjectPlaceholder(dom.slots.prev, prevIndex);
        preInjectPlaceholder(dom.slots.next, nextIndex);
    } else {
        preInjectPlaceholder(dom.slots.prev, nextIndex);
        preInjectPlaceholder(dom.slots.next, prevIndex);
    }

    const remoteSpread = getSpreadGroup(currentIndex).some(index => files[index]?.isJellyfin && !isVideoFileLike(files[index]));
    if (remoteSpread && !currentJellyfinSpreadReady()) {
        cancelUnreadyJellyfinSideImages(dom.slots.prev);
        cancelUnreadyJellyfinSideImages(dom.slots.next);
    }
    populateSlot(dom.viewerContent, currentIndex, token, () => populateAdjacentViewerSlots(token));

    resetTransform(false);

    if (!dom.body.classList.contains('animating')) {
        clearTimeout(upscaleDebounceTimer);
    }

    updateUpscaleUIState();
    updateVideoPlayback();

    document.querySelectorAll('#mode-single, #mode-spread').forEach(b => b.classList.remove('active'));
    document.getElementById(mode === 'SINGLE' ? 'mode-single' : 'mode-spread').classList.add('active');
    if (mode === 'SPREAD') dom.coverSettingGroup.classList.add('visible');
    else dom.coverSettingGroup.classList.remove('visible');
}

function resetTransform(smooth = true) {

    currentZoom = 1; panX = 0; panY = 0;
    if (currentAnimationId !== null) {
        cancelAnimationFrame(currentAnimationId);
        currentAnimationId = null;
    }
    if (smooth) {
        dom.body.classList.add('animating');
        dom.viewerSlider.style.transform = `translateX(0px)`;
        applyContentTransform();
        setTimeout(() => dom.body.classList.remove('animating'), 350);
    } else {
        dom.viewerSlider.style.transform = `translateX(0px)`;
        applyContentTransform();
    }
}

function applyContentTransform() {
    if (currentAnimationId !== null) cancelAnimationFrame(currentAnimationId);
    currentAnimationId = requestAnimationFrame(() => {
        currentAnimationId = null;
        dom.viewerContent.style.transform = `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${currentZoom})`;
        if (!isDragging && !isPanning && !dom.body.classList.contains('animating')) {
            clearTimeout(upscaleDebounceTimer);
            upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
        }
        if (typeof scheduleAdaptiveViewerUpgrade === 'function') scheduleAdaptiveViewerUpgrade();
    });
}

function cleanCaches() {
    let revokedUrls = 0;
    const activeUrls = new Set();
    const radius = isLowEndHardware ? 4 : 16;
    const evictionDistance = isLowEndHardware ? 8 : 32;
    for (let i = Math.max(0, currentIndex - radius); i <= Math.min(files.length - 1, currentIndex + radius); i++) {
        if (!files[i]) continue;
        const url = files[i].isJellyfin ? getFileUrl(i) : urlCache.get(i);
        if (url) activeUrls.add(url);
    }
    const liveUrls = collectLiveMediaBlobUrls();
    const queued = new Set(lightweightPreloadQueue);
    const removedUrls = new Set();
    for (const [idx, url] of urlCache.entries()) {
        if (Math.abs(idx - currentIndex) <= evictionDistance ||
            queued.has(idx) || idx === activeLightweightIndex ||
            isMediaObjectUrlInUse(url, liveUrls)) continue;
        urlCache.delete(idx);
        removedUrls.add(url);
    }
    revokedUrls += evictInactiveUpscaleCache(activeUrls, liveUrls, removedUrls);
    revokedUrls += releaseDeferredBlobUrls(liveUrls);
    if (revokedUrls > 0) console.debug('[Cache Clean]', revokedUrls, 'URLs released');
}

function disposeDetachedSlotNode(node) {
    if (!node || node.isConnected) return;
    const mediaNodes = [node];
    if (node.querySelectorAll) mediaNodes.push(...node.querySelectorAll('img, video'));
    for (const media of mediaNodes) {
        if (media._shogaPreviewRequest) cancelViewerPlaceholderRequest(media);
        if (media._shogaAdaptiveUpgrade) cancelAdaptiveViewerUpgrade(media);
        delete media._shogaAdaptiveOriginalBlob;
        delete media._shogaAdaptiveResolution;
        if (media.dataset?.adaptiveBlobUrl) {
            const previous = media.dataset.adaptiveBlobUrl;
            delete media.dataset.adaptiveBlobUrl;
            safeRevokeBlobUrl(previous);
        }
        if (media._placeholder) {
            if (media._placeholder._shogaOwner === media) media._placeholder._shogaOwner = null;
            delete media._placeholder;
        }
        if (media._shogaLoadEpoch) media._shogaLoadEpoch++;
        if (media.tagName === 'IMG') {
            media.onload = null;
            media.onerror = null;
            media._shogaLoadReady = false;
            invalidateViewerImageSwap(media);
            media.removeAttribute?.('src');
        }
        if (media._fetchAbortController) {
            media._fetchAbortController.abort();
            delete media._fetchAbortController;
        }
        if (media.hlsInstance) {
            media.hlsInstance.destroy();
            delete media.hlsInstance;
        }
        if (media.dataset?.jellyfinBlobUrl) {
            const blobUrl = media.dataset.jellyfinBlobUrl;
            delete media.dataset.jellyfinBlobUrl;
            safeRevokeBlobUrl(blobUrl);
        }
        if (media.tagName === 'VIDEO') {
            media.onloadeddata = null;
            media.oncanplay = null;
            media.onplaying = null;
            media.onloadedmetadata = null;
            media.onerror = null;
            delete media._shogaAutoplayAttempted;
            media.removeAttribute('src');
            media.load();
        }
    }
}

function clearViewerSlot(slot, retained = []) {
    const keep = new Set(retained);
    const discarded = Array.from(slot.childNodes).filter(node => !keep.has(node));
    slot.replaceChildren(...retained);
    discarded.forEach(disposeDetachedSlotNode);
    releaseDeferredBlobUrls();
}

function clearViewerMediaSlots() {
    clearViewerSlot(dom.viewerContent);
    clearViewerSlot(dom.slots.prev);
    clearViewerSlot(dom.slots.next);
}

function cancelViewerNavigation() {
    const wasNavigating = navTimeout !== null || pendingIndex !== null || viewerNavigationFrame !== null;
    ++viewerNavigationGeneration;
    if (navTimeout !== null) clearTimeout(navTimeout);
    if (viewerNavigationFrame !== null) cancelAnimationFrame(viewerNavigationFrame);
    navTimeout = null;
    pendingIndex = null;
    viewerNavigationFrame = null;
    if (wasNavigating) {
        dom.body.classList.remove('animating');
        dom.viewerSlider.style.transform = 'translateX(0px)';
    }
}

function cancelViewerTap() {
    ++viewerTapGeneration;
    if (singleTapTimeout !== null) clearTimeout(singleTapTimeout);
    singleTapTimeout = null;
    lastSingleTapTime = 0;
}

function cancelViewerInteraction() {
    cancelViewerNavigation();
    cancelViewerTap();
    if (bounceBackTimer !== null) clearTimeout(bounceBackTimer);
    bounceBackTimer = null;
}

function scheduleViewerTap(action) {
    if (singleTapTimeout !== null) clearTimeout(singleTapTimeout);
    const generation = ++viewerTapGeneration;
    const renderToken = currentRenderToken;
    singleTapTimeout = setTimeout(() => {
        if (generation !== viewerTapGeneration) return;
        singleTapTimeout = null;
        lastSingleTapTime = 0;
        if (viewMode === 'VIEWER' && renderToken === currentRenderToken) action();
    }, 250);
}

function commitNavigation() {
    if (navTimeout === null && pendingIndex === null && viewerNavigationFrame === null) return;
    const targetIdx = pendingIndex;
    cancelViewerNavigation();
    if (viewMode !== 'VIEWER' || !Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= files.length) return;

    let direction = null;
    if (targetIdx === nextIndex) direction = 'next';
    else if (targetIdx === prevIndex) direction = 'prev';
    currentIndex = targetIdx;

    if (direction) {
        const oldCurrImgs = Array.from(dom.viewerContent.childNodes).filter(n => !n.classList?.contains('crossfade-clone'));
        let oldSideImgs, targetSideSlot;

        if (direction === 'next') {
            oldSideImgs = readDir === 'LTR' ? Array.from(dom.slots.next.childNodes) : Array.from(dom.slots.prev.childNodes);
            targetSideSlot = readDir === 'LTR' ? dom.slots.prev : dom.slots.next;
        } else {
            oldSideImgs = readDir === 'LTR' ? Array.from(dom.slots.prev.childNodes) : Array.from(dom.slots.next.childNodes);
            targetSideSlot = readDir === 'LTR' ? dom.slots.next : dom.slots.prev;
        }

        oldSideImgs = oldSideImgs.filter(n => !n.classList?.contains('crossfade-clone'));
        for (const node of [...oldCurrImgs, ...oldSideImgs]) {
            if (node.tagName === 'IMG') {
                if (node._shogaAdaptiveUpgrade) cancelAdaptiveViewerUpgrade(node);
                invalidateViewerImageSwap(node);
            }
        }

        if (oldCurrImgs.length > 0) {
            const discarded = Array.from(targetSideSlot.childNodes);
            targetSideSlot.replaceChildren(...oldCurrImgs);
            discarded.forEach(disposeDetachedSlotNode);
        }
        if (oldSideImgs.length > 0) {
            const discarded = Array.from(dom.viewerContent.childNodes);
            dom.viewerContent.replaceChildren(...oldSideImgs);
            discarded.forEach(disposeDetachedSlotNode);
        }
    }


    void dom.viewerSlider.offsetWidth;
    renderViewer();
    cleanCaches();
    updateVideoPlayback();
}

function navigateLogical(logicalDir) {
    if (viewMode !== 'VIEWER' || files.length === 0) return;
    dom.body.classList.add('ui-hidden');
    closeAllPanels();
    commitNavigation();
    cancelViewerInteraction();

    updateIndices();
    const targetIdx = logicalDir === 'next' ? nextIndex : prevIndex;
    const physicalDir = readDir === 'LTR' ? logicalDir : (logicalDir === 'next' ? 'prev' : 'next');
    const blocked = isSingleFileMode || targetIdx < 0 || targetIdx >= files.length;
    const generation = ++viewerNavigationGeneration;
    const isCurrent = () => viewMode === 'VIEWER' && generation === viewerNavigationGeneration;
    const distance = blocked ? 60 : window.innerWidth;
    const translationX = physicalDir === 'next' ? -distance : distance;
    if (!blocked) pendingIndex = targetIdx;

    viewerNavigationFrame = requestAnimationFrame(() => {
        if (!isCurrent()) return;
        viewerNavigationFrame = null;
        dom.body.classList.add('animating');
        dom.viewerSlider.style.transform = `translateX(${translationX}px)`;
    });

    if (blocked) {
        navTimeout = setTimeout(() => {
            if (!isCurrent()) return;
            if (viewerNavigationFrame !== null) cancelAnimationFrame(viewerNavigationFrame);
            viewerNavigationFrame = null;
            dom.viewerSlider.style.transform = 'translateX(0px)';
            navTimeout = setTimeout(() => {
                if (isCurrent()) cancelViewerNavigation();
            }, 200);
        }, 150);
        return;
    }

    navTimeout = setTimeout(() => {
        if (!isCurrent()) return;
        commitNavigation();
        if (!dom.infoPanel.classList.contains('hidden')) updateInfoPanel();
    }, 350);
}

function armShogaBackEntry() {
    const pending = getShogaBackAction();
    if (hasNativeShogaBack()) {
        const previous = armShogaBackEntry._watcher;
        if (!pending) {
            previous?.destroy();
            armShogaBackEntry._watcher = null;
            return;
        }
        if (previous) return;
        try {
            const watcher = new window.CloseWatcher();
            armShogaBackEntry._watcher = watcher;
            watcher.addEventListener('close', () => {
                if (armShogaBackEntry._watcher !== watcher) return;
                armShogaBackEntry._watcher = null;
                performShogaBackAction();
            }, { once: true });
            return;
        } catch (_) {
            armShogaBackEntry._watcher?.destroy();
            armShogaBackEntry._watcher = null;
        }
    }
    if (!pending || history.state?.shogaBackEntry) return;
    try { history.pushState({ shogaBackEntry: true }, ''); }
    catch (_) { }
}

function hasNativeShogaBack() {
    return typeof window.CloseWatcher === 'function' &&
        (/Android/i.test(navigator.userAgentData?.platform || '') ||
            /Android/i.test(navigator.userAgent || ''));
}

function getShogaBackAction() {
    if (showAlertModal._dismiss) return () => showAlertModal._dismiss(false);
    if (activeJellyfinFolderController) return () => {
        ++directoryScanGeneration;
        cancelJellyfinFolderLoad();
        hideLoading();
        resumeRemoteThumbnailTransfers();
    };
    if (document.getElementById('loading-overlay')?.style.display === 'flex') return () => {
        const cancel = document.getElementById('loading-cancel');
        if (cancel && !cancel.hidden && typeof cancel.onclick === 'function') cancel.onclick();
    };
    const modals = [
        ['transcode-warning-modal', 'btn-tw-cancel'],
        ['jellyfin-modal', 'btn-jf-cancel'],
        ['transcode-modal', 'btn-transcode-cancel'],
        ['search-choice-modal', 'modal-search-cancel'],
        ['confirm-modal', 'modal-cancel'],
    ];
    for (const [id, cancelId] of modals) {
        if (!document.getElementById(id)?.classList.contains('active')) continue;
        return () => {
            const cancel = document.getElementById(cancelId);
            if (typeof cancel?.onclick === 'function') cancel.onclick();
            else cancel?.click();
        };
    }
    if (!dom.settingsPanel.classList.contains('hidden') ||
        !dom.infoPanel.classList.contains('hidden') ||
        !dom.licensePanel.classList.contains('hidden') ||
        dom.openDropdown.classList.contains('active') ||
        dom.bookmarksPanel.classList.contains('active')) return closeAllPanels;
    if (viewMode === 'VIEWER') return () => switchToGrid();
    if (viewMode === 'GRID') return dirStack.length > 1
        ? () => { void navigateGridParent(); }
        : () => dom.btnHome.click();
    return null;
}

function performShogaBackAction() {
    const action = getShogaBackAction();
    try {
        if (action) action();
    } finally {
        armShogaBackEntry();
    }
    return !!action;
}

function handleShogaBrowserBack(event) {
    if (event.state?.shogaBackEntry) return;
    performShogaBackAction();
}

window.addEventListener('popstate', handleShogaBrowserBack);
window.addEventListener('pageshow', armShogaBackEntry);
const shogaBackObserver = new MutationObserver(armShogaBackEntry);
for (const panel of [
    dom.settingsPanel, dom.infoPanel, dom.licensePanel, dom.openDropdown, dom.bookmarksPanel,
    ...document.querySelectorAll('.modal-overlay'),
]) {
    if (panel) shogaBackObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
}
shogaBackObserver.observe(dom.body, { attributes: true, attributeFilter: ['data-view-mode'] });
shogaBackObserver.observe(document.getElementById('loading-overlay'), { attributes: true, attributeFilter: ['style'] });
armShogaBackEntry();


function cancelActivePointerGestures() {
    if (gridPointer) cancelGridGesture();
    cancelViewerPointerGesture();
}
window.addEventListener('blur', cancelActivePointerGestures);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelActivePointerGestures();
});

let wheelAccX = 0;
let wheelAccY = 0;
let wheelTimer = null;
let isWheelLocked = false;

const existingViewerWheel = dom.viewerArea.onwheel;
if (existingViewerWheel) dom.viewerArea.removeEventListener('wheel', existingViewerWheel);

dom.viewerArea.addEventListener('wheel', (e) => {
    if (viewMode !== 'VIEWER') return;
    closeAllPanels();
    if (navTimeout) commitNavigation();
    e.preventDefault();

    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        dom.body.classList.add('ui-hidden');
        const zoomFactor = -e.deltaY * 0.001;
        const newZoom = Math.max(0.1, Math.min(currentZoom * Math.exp(zoomFactor), maxZoomLimit));

        const cx = e.clientX - window.innerWidth / 2;
        const cy = e.clientY - window.innerHeight / 2;

        panX = cx - (cx - panX) * (newZoom / currentZoom);
        panY = cy - (cy - panY) * (newZoom / currentZoom);
        currentZoom = newZoom;

        applyContentTransform();

        clearTimeout(bounceBackTimer);
        bounceBackTimer = setTimeout(() => {
            bounceBackTimer = null;
            if (viewMode === 'VIEWER' && currentZoom < 1.0) {
                resetTransform(true);
            }
        }, 150);
        return;
    }

    if (currentZoom > 1) {
        panX -= e.deltaX * 1.5;
        panY -= e.deltaY * 1.5;
        applyContentTransform();
        return;
    }

    if (isWheelLocked) return;
    wheelAccX += e.deltaX;
    wheelAccY += e.deltaY;

    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
        wheelAccX = 0;
        wheelAccY = 0;
        isWheelLocked = false;
    }, 150);

    if (Math.abs(wheelAccX) > 600) {
        isWheelLocked = true;
        const dir = wheelAccX > 0 ? 'next' : 'prev';
        navigateLogical(readDir === 'LTR' ? dir : (dir === 'next' ? 'prev' : 'next'));
        wheelAccX = 0; wheelAccY = 0;
    }
}, { passive: false });

dom.gridArea.addEventListener('wheel', (e) => {
    if (viewMode !== 'GRID' || e.ctrlKey) return;

    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        if (isWheelLocked) {
            e.preventDefault();
            return;
        }
        wheelAccX += e.deltaX;
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => { wheelAccX = 0; isWheelLocked = false; }, 150);

        if (wheelAccX < -600 && dirStack.length > 1) {
            isWheelLocked = true;
            e.preventDefault();

            navigateGridParent();
            wheelAccX = 0;
        }
    }
}, { passive: false });

window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;

    if (viewMode === 'VIEWER' && !dom.bookmarksPanel.classList.contains('active')) {
        if (e.clientX > window.innerWidth - 80) {
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                if (isWheelLocked) return;
                wheelAccX += e.deltaX;
                clearTimeout(wheelTimer);
                wheelTimer = setTimeout(() => { wheelAccX = 0; isWheelLocked = false; }, 150);

                if (wheelAccX > 600) {
                    isWheelLocked = true;
                    closeAllPanels();
                    dom.bookmarksPanel.classList.add('active');
                    renderBookmarks();
                    wheelAccX = 0;
                }
            }
        }
    }

    if (dom.bookmarksPanel.classList.contains('active')) {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            if (isWheelLocked) return;
            wheelAccX += e.deltaX;
            clearTimeout(wheelTimer);
            wheelTimer = setTimeout(() => { wheelAccX = 0; isWheelLocked = false; }, 150);

            if (wheelAccX < -600) {
                isWheelLocked = true;
                dom.bookmarksPanel.classList.remove('active');
                wheelAccX = 0;
            }
        }
    }
}, { passive: false });

let vW = 0, vH = 0, cW = 0, cH = 0;

dom.viewerArea.addEventListener('dragstart', (e) => {
    e.preventDefault();
});

function hitsVideoControls(event) {
    const video = event.target.closest?.('video');
    if (!video || document.fullscreenElement === video) return !!video;
    const rect = video.getBoundingClientRect();
    const controlsZone = Math.min(96, Math.max(72, rect.height * 0.2));
    return rect.height > 0 && rect.bottom - event.clientY <= controlsZone;
}

dom.viewerArea.addEventListener('pointerdown', (e) => {
    if (viewMode !== 'VIEWER' || e.target.closest('#top-bar') || e.target.closest('.panel') || e.target.closest('#bookmarks-panel') || e.target.closest('button, a, input, select, textarea')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (hitsVideoControls(e)) return;
    if (e.pointerType === 'mouse') e.preventDefault();

    closeAllPanels();
    if (navTimeout) commitNavigation();

    const now = Date.now();

    if (pointers.length === 0) {
        maxPointersDuringTap = 0;
        lastTap = now;
    }

    isPanning = true; isDragging = false; axisLocked = null;
    const existingIdx = pointers.findIndex(p => p.pointerId === e.pointerId);
    if (existingIdx !== -1) {
        pointers[existingIdx] = e;
    } else {
        pointers.push(e);
    }
    maxPointersDuringTap = Math.max(maxPointersDuringTap, pointers.length);

    // Route the ensuing click to the viewer, avoiding native video pause/fullscreen.
    try { dom.viewerArea.setPointerCapture(e.pointerId); } catch (err) { }

    if (pointers.length === 1) {
        startX = e.clientX; startY = e.clientY;
        initialPanX = panX; initialPanY = panY;

        vW = window.innerWidth;
        vH = window.innerHeight;
        cW = 0; cH = 0;
        dom.viewerContent.querySelectorAll('.shoga-main-media:not(.crossfade-clone)').forEach(el => {
            cW += el.offsetWidth;
            cH = Math.max(cH, el.offsetHeight);
        });

        if (currentZoom === 1 && (fitMode === 'AUTO' || fitMode === 'CONTAIN')) {
            cW = Math.min(cW, vW);
            cH = Math.min(cH, vH);
        }
    }
});

let uiHideProgress = 0;
let lastTickTime = 0;
let uiHideRAF = null;
let mouseMoveAccumulator = 0;
let prevMouseX = -1;
let prevMouseY = -1;
let lastKnownMouseY = -1;
let lastDragEndTime = 0;
let lastPointerType = 'mouse';
let isUiRevealedByClick = false;

function updateUiHideEngine(timestamp) {
    if (!lastTickTime) lastTickTime = timestamp;
    let deltaTime = timestamp - lastTickTime;
    lastTickTime = timestamp;

    const noPanelsOpen = dom.settingsPanel.classList.contains('hidden') && dom.infoPanel.classList.contains('hidden') && !dom.bookmarksPanel.classList.contains('active') && !dom.jellyfinModal.classList.contains('active');

    if (!noPanelsOpen || isDragging || isPanning) {
        uiHideRAF = requestAnimationFrame(updateUiHideEngine);
        return;
    }

    let timeSinceDrag = Date.now() - lastDragEndTime;
    let triggerAreaH = 0;
    if (timeSinceDrag > 3000) triggerAreaH = window.innerHeight * 0.25;
    else if (timeSinceDrag > 500) triggerAreaH = window.innerHeight * 0.125;

    let speedMultiplier = 1;
    if (lastPointerType === 'mouse') {
        if (lastKnownMouseY >= 0) {
            const isBottomMode = (window.innerWidth / window.innerHeight) <= (9 / 16);
            const effectiveLastKnownMouseY = isBottomMode ? window.innerHeight - lastKnownMouseY : lastKnownMouseY;

            if (effectiveLastKnownMouseY <= triggerAreaH) {
                speedMultiplier = 1;
            } else {
                if (isUiRevealedByClick) {
                    speedMultiplier = 1;
                } else {
                    let remainingSpace = Math.max(1, window.innerHeight - triggerAreaH);
                    let ratio = Math.max(0, Math.min(1, (effectiveLastKnownMouseY - triggerAreaH) / remainingSpace));
                    speedMultiplier = 2 + (ratio * 5);
                }
            }
        }
    }

    uiHideProgress += deltaTime * speedMultiplier;

    if (uiHideProgress >= 3000) {
        dom.body.classList.add('ui-hidden');
        uiHideProgress = 0;
        uiHideRAF = null;
    } else {
        uiHideRAF = requestAnimationFrame(updateUiHideEngine);
    }
}

function startUiHideEngine() {
    uiHideProgress = 0;
    if (!uiHideRAF) {
        lastTickTime = 0;
        uiHideRAF = requestAnimationFrame(updateUiHideEngine);
    }
}

const uiObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
        if (mutation.attributeName === 'class') {
            const hadUiHidden = mutation.oldValue ? mutation.oldValue.includes('ui-hidden') : false;
            const hasUiHidden = dom.body.classList.contains('ui-hidden');

            if (hadUiHidden === hasUiHidden) return;
            scheduleNavigationContrastUpdate();

            if (!hasUiHidden && viewMode === 'VIEWER') {
                startUiHideEngine();
            } else if (hasUiHidden) {
                if (uiHideRAF) {
                    cancelAnimationFrame(uiHideRAF);
                    uiHideRAF = null;
                }
                mouseMoveAccumulator = 0;
                prevMouseX = -1;
                prevMouseY = -1;
                isUiRevealedByClick = false;
            }
        }
    });
});
uiObserver.observe(dom.body, { attributes: true, attributeOldValue: true });

const infoPanelObserver = new MutationObserver(() => {
    if (!dom.infoPanel.classList.contains('hidden')) {
        updateInfoPanel();
    }
});
infoPanelObserver.observe(dom.viewerContent, { attributes: true, attributeFilter: ['data-upscale-applied-tier'], subtree: true });

dom.viewerArea.addEventListener('pointermove', (e) => {
    if (isDragging || isPanning) {
        lastDragEndTime = Date.now();
    }

    if (viewMode === 'VIEWER') {
        lastPointerType = e.pointerType;
        const noPanelsOpen = dom.settingsPanel.classList.contains('hidden') && dom.infoPanel.classList.contains('hidden') && !dom.bookmarksPanel.classList.contains('active') && !dom.jellyfinModal.classList.contains('active');

        if (e.pointerType === 'mouse') {
            lastKnownMouseY = e.clientY;
            let timeSinceDrag = Date.now() - lastDragEndTime;
            let triggerAreaH = 0;
            let moveThreshold = 100;

            if (timeSinceDrag > 3000) {
                triggerAreaH = window.innerHeight * 0.25;
                moveThreshold = 100;
            } else if (timeSinceDrag > 500) {
                triggerAreaH = window.innerHeight * 0.125;
                moveThreshold = 150;
            }

            const isBottomMode = (window.innerWidth / window.innerHeight) <= (9 / 16);
            const effectiveY = isBottomMode ? window.innerHeight - e.clientY : e.clientY;

            if (dom.body.classList.contains('ui-hidden')) {
                if (noPanelsOpen && !(isDragging || isPanning) && timeSinceDrag > 500) {
                    if (effectiveY <= triggerAreaH) {
                        if (prevMouseX !== -1 && prevMouseY !== -1) {
                            mouseMoveAccumulator += Math.hypot(e.clientX - prevMouseX, e.clientY - prevMouseY);
                        }
                        if (mouseMoveAccumulator > moveThreshold) {
                            isUiRevealedByClick = false;
                            dom.body.classList.remove('ui-hidden');
                            mouseMoveAccumulator = 0;
                        }
                    } else {
                        mouseMoveAccumulator = 0;
                    }
                } else {
                    mouseMoveAccumulator = 0;
                }
            } else {
                mouseMoveAccumulator = 0;
                if (noPanelsOpen && effectiveY <= triggerAreaH) startUiHideEngine();
            }
            prevMouseX = e.clientX;
            prevMouseY = e.clientY;
        } else {
            if (!dom.body.classList.contains('ui-hidden') && noPanelsOpen) {
                startUiHideEngine();
            }
        }
    }

    if (!isPanning || navTimeout) return;
    const idx = pointers.findIndex(p => p.pointerId === e.pointerId);
    if (idx !== -1) pointers[idx] = e;
    else return;

    maxPointersDuringTap = Math.max(maxPointersDuringTap, pointers.length);

    if (pointers.length === 1) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        if (!isDragging && Math.hypot(dx, dy) > 10) {
            isDragging = true;
            try {
                if (!dom.viewerArea.hasPointerCapture || !dom.viewerArea.hasPointerCapture(e.pointerId)) {
                    dom.viewerArea.setPointerCapture(e.pointerId);
                }
            } catch (err) { }
            dom.body.classList.add('ui-hidden');

            const totalW = cW * currentZoom;
            const maxH = cH * currentZoom;

            const overflowX = totalW > vW + 2;
            const overflowY = maxH > vH + 2;

            if (currentZoom === 1 && !overflowX && !overflowY) {
                axisLocked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
            } else {
                axisLocked = null;
            }
        }

        if (isDragging) {
            if (axisLocked === 'x') {
                let physicalDir = dx > 0 ? 'prev' : 'next';
                let logicalDir = readDir === 'LTR' ? physicalDir : (physicalDir === 'next' ? 'prev' : 'next');
                updateIndices();
                let targetIdx = logicalDir === 'next' ? nextIndex : prevIndex;
                let isBlocked = isSingleFileMode || targetIdx < 0 || targetIdx >= files.length;

                let applyDx = dx;
                if (isBlocked) {
                    applyDx = dx * 0.2;
                }
                dom.viewerSlider.style.transform = `translateX(${applyDx}px)`;
            } else if (axisLocked === 'y') {
                panY = dy * 0.2;
                applyContentTransform();
            } else {
                const totalW = cW * currentZoom;
                const maxH = cH * currentZoom;

                let maxPx = Math.max(0, (totalW - vW) / 2);
                let maxPy = Math.max(0, (maxH - vH) / 2);

                let targetPanX = initialPanX + dx;
                let targetPanY = initialPanY + dy;

                let overscrollX = 0;
                if (targetPanX > maxPx) {
                    overscrollX = targetPanX - maxPx;
                    targetPanX = maxPx + overscrollX * 0.3;
                } else if (targetPanX < -maxPx) {
                    overscrollX = targetPanX - (-maxPx);
                    targetPanX = -maxPx + overscrollX * 0.3;
                }

                if (targetPanY > maxPy) {
                    targetPanY = maxPy + (targetPanY - maxPy) * 0.3;
                } else if (targetPanY < -maxPy) {
                    targetPanY = -maxPy + (targetPanY - (-maxPy)) * 0.3;
                }

                panX = targetPanX;
                panY = targetPanY;
                applyContentTransform();

                if (Math.abs(overscrollX) > 0) {
                    dom.viewerSlider.style.transform = `translateX(${overscrollX * 0.5}px)`;
                } else {
                    dom.viewerSlider.style.transform = `translateX(0px)`;
                }
            }
        }
    } else if (pointers.length === 2) {
        if (maxPointersDuringTap >= 3) return;
        const dist = Math.hypot(pointers[0].clientX - pointers[1].clientX, pointers[0].clientY - pointers[1].clientY);
        const center = { x: (pointers[0].clientX + pointers[1].clientX) / 2, y: (pointers[0].clientY + pointers[1].clientY) / 2 };

        if (initialDistance === 0) {
            initialDistance = dist; initialZoom = currentZoom;
            startX = center.x; startY = center.y;
            initialPanX = panX; initialPanY = panY;
        } else {
            if (Math.abs(dist - initialDistance) < 5) return;
            const scale = dist / initialDistance;
            const newZoom = Math.max(0.1, Math.min(initialZoom * scale, maxZoomLimit));

            const cx = center.x - vW / 2;
            const cy = center.y - vH / 2;
            panX = cx - (cx - initialPanX - (center.x - startX)) * (newZoom / initialZoom);
            panY = cy - (cy - initialPanY - (center.y - startY)) * (newZoom / initialZoom);
            currentZoom = newZoom;

            applyContentTransform();
        }
    }
});

function cancelViewerPointerGesture() {
    if (!isPanning && !pointers.length) return;
    const captured = pointers;
    pointers = [];
    isPanning = false;
    isDragging = false;
    axisLocked = null;
    initialDistance = 0;
    maxPointersDuringTap = 0;
    cancelViewerTap();
    for (const pointer of captured) {
        try {
            if (dom.viewerArea.hasPointerCapture(pointer.pointerId)) dom.viewerArea.releasePointerCapture(pointer.pointerId);
        } catch (_) { }
    }
    if (viewMode !== 'VIEWER') return;
    dom.viewerSlider.style.transform = 'translateX(0px)';
    if (currentZoom < 1) {
        resetTransform(false);
        return;
    }
    const maxX = Math.max(0, (cW * currentZoom - vW) / 2);
    const maxY = Math.max(0, (cH * currentZoom - vH) / 2);
    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
    applyContentTransform();
}

function handlePointerEnd(e) {
    if (viewMode !== 'VIEWER' || !isPanning || !pointers.some(pointer => pointer.pointerId === e.pointerId)) return;
    if (e.type !== 'pointerup') {
        cancelViewerPointerGesture();
        return;
    }

    const idx = pointers.findIndex(p => p.pointerId === e.pointerId);
    pointers.splice(idx, 1);
    try {
        if (dom.viewerArea.hasPointerCapture(e.pointerId)) {
            dom.viewerArea.releasePointerCapture(e.pointerId);
        }
    } catch (err) { }

    if (pointers.length === 0) {
        initialDistance = 0;
        const now = Date.now();
        const tapDuration = now - lastTap;

        if (currentZoom < 1.0) {
            resetTransform(true);
            isPanning = false; isDragging = false;
            return;
        }

        if (tapDuration < 300 && maxPointersDuringTap >= 3) {
            applyViewerSettingChange(() => {
                firstPageCover = !firstPageCover;
                document.querySelectorAll('#cover-inline, #cover-isolated').forEach(b => b.classList.remove('active'));
                document.getElementById(firstPageCover ? 'cover-isolated' : 'cover-inline').classList.add('active');
            });
            isPanning = false; isDragging = false;
            return;
        }

        if (isDragging) {
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            if (axisLocked === 'x') {
                let physicalDir = dx > 0 ? 'prev' : 'next';
                let logicalDir = readDir === 'LTR' ? physicalDir : (physicalDir === 'next' ? 'prev' : 'next');
                updateIndices();
                let targetIdx = logicalDir === 'next' ? nextIndex : prevIndex;
                let isBlocked = isSingleFileMode || targetIdx < 0 || targetIdx >= files.length;

                const isVideo = files.length > 0 && isVideoFile(files[currentIndex]);
                const swipeMultiplier = isVideo ? 1.5 : 1;
                const threshold = vW * (e.pointerType === 'touch' ? 0.075 : 0.15) * swipeMultiplier;

                if (Math.abs(dx) > threshold && !isBlocked) {
                    navigateLogical(logicalDir);
                } else resetTransform(true);
            } else if (axisLocked === 'y') {
                if (dy > vH * 0.15) {
                    switchToGrid();
                } else {
                    panY = 0; applyContentTransform();
                }
            } else {
                const totalW = cW * currentZoom;
                const maxH = cH * currentZoom;

                let maxPx = Math.max(0, (totalW - vW) / 2);
                let maxPy = Math.max(0, (maxH - vH) / 2);

                let rawPanX = initialPanX + dx;
                let overscrollX = 0;
                if (rawPanX > maxPx) overscrollX = rawPanX - maxPx;
                else if (rawPanX < -maxPx) overscrollX = rawPanX - (-maxPx);

                const isVideo = files.length > 0 && isVideoFile(files[currentIndex]);
                const swipeMultiplier = isVideo ? 1.5 : 1;
                const threshold = vW * (e.pointerType === 'touch' ? 0.075 : 0.15) * swipeMultiplier;

                if (Math.abs(overscrollX) > threshold) {
                    const physicalDir = overscrollX > 0 ? 'prev' : 'next';
                    const logicalDir = readDir === 'LTR' ? physicalDir : (physicalDir === 'next' ? 'prev' : 'next');
                    navigateLogical(logicalDir);
                } else {
                    panX = Math.max(-maxPx, Math.min(maxPx, panX));
                    panY = Math.max(-maxPy, Math.min(maxPy, panY));
                    dom.body.classList.add('animating');
                    dom.viewerSlider.style.transform = `translateX(0px)`;
                    applyContentTransform();
                    setTimeout(() => dom.body.classList.remove('animating'), 350);
                }
            }
        } else {
            const clickX = e.clientX;
            const clickY = e.clientY;

            if (tapDuration < 300 && maxPointersDuringTap === 1) {
                if (now - lastSingleTapTime < 300) {
                    cancelViewerTap();
                    if (currentZoom !== 1 || fitMode !== 'AUTO') {
                        dom.viewerContent.querySelectorAll('.crossfade-clone').forEach(el => el.remove());

                        let currentW = 0;
                        let currentH = 0;
                        dom.viewerContent.querySelectorAll('.shoga-main-media:not(.crossfade-clone)').forEach(el => {
                            currentW += el.offsetWidth;
                            currentH = Math.max(currentH, el.offsetHeight);
                        });

                        let targetScale = 1;
                        if (fitMode !== 'AUTO' && currentW > 0 && currentH > 0) {
                            targetScale = Math.min(window.innerWidth / currentW, window.innerHeight / currentH);
                        }

                        panX = 0;
                        panY = 0;
                        currentZoom = targetScale;

                        dom.body.classList.add('animating');
                        applyContentTransform();

                        setTimeout(() => {
                            dom.body.classList.remove('animating');

                            dom.viewerContent.querySelectorAll('.crossfade-clone').forEach(el => el.remove());

                            fitMode = 'AUTO';
                            localStorage.setItem('shoga-fit-mode', 'AUTO');
                            document.querySelectorAll('#fit-auto, #fit-contain, #fit-width, #fit-height, #fit-original').forEach(b => b.classList.remove('active'));
                            document.getElementById('fit-auto').classList.add('active');

                            let spreadClass = getCurrentLayoutMode() === 'SPREAD' ? 'view-spread ' : '';
                            dom.slots.prev.className = `view-slot ${spreadClass}fit-auto`;
                            dom.slots.curr.className = `view-slot ${spreadClass}fit-auto`;
                            dom.slots.next.className = `view-slot ${spreadClass}fit-auto`;

                            currentZoom = 1;
                            panX = 0;
                            panY = 0;
                            dom.viewerContent.style.transform = `translate(0px, 0px) scale(1)`;

                            clearTimeout(upscaleDebounceTimer);
                            upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 50);
                        }, 260);
                    } else {
                        let newZoom = 2.5;
                        const imgRef = dom.viewerContent.querySelector('.shoga-main-media:not(.crossfade-clone)');
                        if (imgRef && (imgRef.dataset.origNw || imgRef.naturalWidth || imgRef.videoWidth) && (imgRef.dataset.origNh || imgRef.naturalHeight || imgRef.videoHeight)) {
                            const w = Number(imgRef.dataset.origNw) || imgRef.naturalWidth || imgRef.videoWidth;
                            const h = Number(imgRef.dataset.origNh) || imgRef.naturalHeight || imgRef.videoHeight;
                            const scaleRate = Math.min(imgRef.offsetWidth / w, imgRef.offsetHeight / h);
                            if (scaleRate > 0 && (imgRef.tagName !== 'VIDEO' || scaleRate < 1)) {
                                newZoom = Math.min(maxZoomLimit, 1 / scaleRate);
                            }
                        }
                        const cx = clickX - vW / 2;
                        const cy = clickY - vH / 2;
                        panX = cx - cx * newZoom;
                        panY = cy - cy * newZoom;
                        currentZoom = newZoom;
                        dom.body.classList.add('animating');
                        applyContentTransform();
                        setTimeout(() => {
                            dom.body.classList.remove('animating');
                            clearTimeout(upscaleDebounceTimer);
                            upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 50);
                        }, 350);
                    }
                } else {
                    lastSingleTapTime = now;
                    scheduleViewerTap(() => {
                        if (currentZoom === 1) {
                            const isVideo = files.length > 0 && isVideoFile(files[currentIndex]);
                            const edgeThreshold = vW * 0.15 * (isVideo ? 0.25 : 1);
                            if (clickX < edgeThreshold) navigateLogical(readDir === 'LTR' ? 'prev' : 'next');
                            else if (clickX > vW - edgeThreshold) navigateLogical(readDir === 'LTR' ? 'next' : 'prev');
                            else {
                                const wasHidden = dom.body.classList.contains('ui-hidden');
                                dom.body.classList.toggle('ui-hidden');
                                if (wasHidden && e.pointerType === 'mouse') isUiRevealedByClick = true;
                            }
                        } else {
                            const wasHidden = dom.body.classList.contains('ui-hidden');
                            dom.body.classList.toggle('ui-hidden');
                            if (wasHidden && e.pointerType === 'mouse') isUiRevealedByClick = true;
                        }
                    });
                }
            }
        }
        isPanning = false; isDragging = false;
        dom.viewerContent.querySelectorAll('img').forEach(img => {
            if (img.pendingUpscaleSwap) {
                img.pendingUpscaleSwap();
                delete img.pendingUpscaleSwap;
            }
        });
        clearTimeout(upscaleDebounceTimer);
        upscaleDebounceTimer = setTimeout(applyUpscaleOverlays, 300);
    } else {
        startX = pointers[0].clientX; startY = pointers[0].clientY;
        initialPanX = panX; initialPanY = panY;
        initialDistance = 0;
    }
}

dom.viewerArea.addEventListener('pointerup', handlePointerEnd);
dom.viewerArea.addEventListener('pointercancel', handlePointerEnd);
dom.viewerArea.addEventListener('lostpointercapture', handlePointerEnd);

window.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape' && hasNativeShogaBack() && !document.fullscreenElement) {
        if (performShogaBackAction()) e.preventDefault();
        return;
    }
    if (e.key === 'Escape') {
        const cancel = document.getElementById('loading-cancel');
        if (cancel && !cancel.hidden && cancel.onclick) {
            e.preventDefault();
            cancel.click();
            return;
        }
        if (showAlertModal._dismiss) {
            e.preventDefault();
            showAlertModal._dismiss(false);
            return;
        }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveCurrentImage();
        return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (dom.bookmarksPanel.classList.contains('active')) {
            if (!dom.bookmarkSearchWrapper.classList.contains('visible')) {
                dom.btnSearchBookmarks.click();
            } else {
                dom.bookmarkFilterInput.focus();
            }
            return;
        }

        if (viewMode === 'VIEWER') {
            dom.bookmarksPanel.classList.add('active');
            renderBookmarks();
            if (!dom.bookmarkSearchWrapper.classList.contains('visible')) {
                dom.btnSearchBookmarks.click();
            } else {
                dom.bookmarkFilterInput.focus();
            }
            return;
        }

        if (viewMode === 'GRID') {
            if (currentFolders.length > 0 && files.length === 0) {
                const input = document.getElementById('folder-filter-input');
                if (input) input.focus();
            } else if (files.length > 0 && currentFolders.length === 0) {
                const input = document.getElementById('file-filter-input');
                if (input) input.focus();
            } else if (currentFolders.length > 0 && files.length > 0) {
                const choice = await showSearchChoiceModal();
                if (choice === 'file') {
                    const input = document.getElementById('file-filter-input');
                    if (input) input.focus();
                } else if (choice === 'folder') {
                    const input = document.getElementById('folder-filter-input');
                    if (input) input.focus();
                }
            }
        }
        return;
    }

    if (viewMode === 'VIEWER') {
        if (e.key === 'ArrowRight') navigateLogical(readDir === 'LTR' ? 'next' : 'prev');
        if (e.key === 'ArrowLeft') navigateLogical(readDir === 'LTR' ? 'prev' : 'next');

        if (e.key === 'Escape') switchToGrid();

        if (e.key === 'f' || e.key === 'F11') {
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen();
            } else {
                if (document.exitFullscreen) document.exitFullscreen();
            }
        }

        if (e.key === '=' || e.key === '+') {
            dom.body.classList.add('ui-hidden');
            const newZoom = Math.min(currentZoom * 1.25, maxZoomLimit);
            panX = panX * (newZoom / currentZoom);
            panY = panY * (newZoom / currentZoom);
            currentZoom = newZoom;
            applyContentTransform();
        }
        if (e.key === '-') {
            dom.body.classList.add('ui-hidden');
            const newZoom = Math.max(currentZoom / 1.25, 0.1);
            panX = panX * (newZoom / currentZoom);
            panY = panY * (newZoom / currentZoom);
            currentZoom = newZoom;
            applyContentTransform();
        }
        if (e.key === '0') {
            dom.body.classList.add('ui-hidden');
            resetTransform(true);
        }
    }
});

const scrollRail = document.createElement('div');
scrollRail.id = 'grid-scroll-input';
scrollRail.setAttribute('aria-hidden', 'true');
const railStyle = document.createElement('style');
railStyle.textContent = '#grid-scroll-input {display:none} body[data-view-mode="GRID"] #grid-scroll-input {display:block;position:fixed;right:0;top:0;bottom:0;width:4px;z-index:51;touch-action:none}';
document.head.append(railStyle);
document.body.append(scrollRail);

let bookmarkDrag = null;
window.addEventListener('pointerdown', e => {
    if (!e.isPrimary) {
        bookmarkDrag = null;
        return;
    }
    bookmarkDrag = null;
    if (e.button !== 0 || dom.bookmarksPanel.classList.contains('active')) return;
    const rail = e.target === scrollRail;
    const viewer = dom.viewerArea.contains(e.target);
    if (!rail && !viewer && !dom.gridArea.contains(e.target)) return;
    if (viewer && currentZoom > 1.01) return;
    if (e.target.closest('button,a,input,select,textarea,[contenteditable="true"],.panel,#top-bar') || hitsVideoControls(e)) return;
    const width = Math.min(220, window.innerWidth * 0.25);
    if (!rail && e.clientX < window.innerWidth - width) return;
    bookmarkDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, rail, viewer,
        top: dom.gridArea.scrollTop, axis: '', opened: false };
    if (rail) {
        e.preventDefault();
        scrollRail.setPointerCapture(e.pointerId);
    }
}, true);

dom.gridArea.addEventListener('dragstart', e => {
    if (bookmarkDrag && e.target.closest('img')) e.preventDefault();
});

window.addEventListener('pointermove', e => {
    const drag = bookmarkDrag;
    if (!drag || drag.id !== e.pointerId) return;
    const dx = drag.x - e.clientX;
    const dy = e.clientY - drag.y;
    if (!drag.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
            if (!drag.rail) { bookmarkDrag = null; return; }
            drag.axis = 'scroll';
        } else if (dx > 0) {
            drag.axis = 'bookmark';
            if (!drag.rail) {
                if (drag.viewer) cancelViewerPointerGesture();
                else cancelGridGesture();
                const area = drag.viewer ? dom.viewerArea : dom.gridArea;
                try { area.setPointerCapture(e.pointerId); } catch (_) { }
            }
        } else { bookmarkDrag = null; return; }
    }
    e.preventDefault();
    e.stopPropagation();
    if (drag.axis === 'scroll') {
        const grid = dom.gridArea;
        const range = grid.scrollHeight - grid.clientHeight;
        const thumb = Math.max(18, grid.clientHeight ** 2 / grid.scrollHeight);
        if (range > 0) grid.scrollTop = drag.top + dy * range / Math.max(1, grid.clientHeight - thumb);
    } else if (!drag.opened && dx >= 50 && dx > Math.abs(dy)) {
        drag.opened = true;
        dom.btnBookmarks.click();
    }
}, { capture: true, passive: false });

function endBookmarkDrag(e) {
    const drag = bookmarkDrag;
    if (!drag || drag.id !== e.pointerId) return;
    bookmarkDrag = null;
    if (drag.axis === 'bookmark') {
        lastPanelSwipeTime = Date.now();
        e.stopPropagation();
    } else if (drag.rail && !drag.axis && e.type === 'pointerup') {
        const grid = dom.gridArea;
        const ratio = e.clientY / grid.clientHeight;
        if (ratio * grid.scrollHeight < grid.scrollTop) grid.scrollTop -= grid.clientHeight;
        else if (ratio * grid.scrollHeight > grid.scrollTop + grid.clientHeight) grid.scrollTop += grid.clientHeight;
    }
}
window.addEventListener('pointerup', endBookmarkDrag, true);
window.addEventListener('pointercancel', endBookmarkDrag, true);
window.addEventListener('blur', () => { bookmarkDrag = null; });
scrollRail.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    dom.gridArea.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? dom.gridArea.clientHeight : 1);
}, { passive: false });

let bmSwipeStartX = 0;
let bmSwipeStartY = 0;
let isBmSwiping = false;

window.addEventListener('pointerdown', (e) => {
    if (dom.bookmarksPanel.classList.contains('active')) {
        const rect = dom.bookmarksPanel.getBoundingClientRect();
        if (e.clientX >= rect.left - 300) {
            isBmSwiping = true;
            bmSwipeStartX = e.clientX;
            bmSwipeStartY = e.clientY;
            dom.bookmarksPanel.style.transition = 'none';
            try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
        }
    }
});

window.addEventListener('pointermove', (e) => {
    if (!isBmSwiping) return;
    const dx = e.clientX - bmSwipeStartX;
    const dy = Math.abs(e.clientY - bmSwipeStartY);

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 5) {
        if (e.cancelable) e.preventDefault();
    }

    if (dx > 0) {
        dom.bookmarksPanel.style.transform = `translateX(${dx}px)`;
    }
}, { passive: false });

if (dom.btnMobileBack) {
    dom.btnMobileBack.addEventListener('click', (e) => {
        e.stopPropagation();
        performShogaBackAction();
    });
}

const endBmSwipe = (e) => {
    if (!isBmSwiping) return;
    isBmSwiping = false;
    lastPanelSwipeTime = Date.now();
    try { if (e && e.target) e.target.releasePointerCapture(e.pointerId); } catch (err) { }

    if (e?.type === 'pointerup' && e.clientX !== undefined) {
        const dx = e.clientX - bmSwipeStartX;
        dom.bookmarksPanel.style.transition = 'transform 0.3s ease-out';
        if (dx > 60) {
            dom.bookmarksPanel.classList.remove('active');
            setTimeout(() => {
                dom.bookmarksPanel.style.transform = '';
                dom.bookmarksPanel.style.transition = '';
            }, 300);
        } else {
            dom.bookmarksPanel.style.transform = 'translateX(0px)';
            setTimeout(() => {
                dom.bookmarksPanel.style.transform = '';
                dom.bookmarksPanel.style.transition = '';
            }, 300);
        }
    } else {
        dom.bookmarksPanel.style.transform = '';
        dom.bookmarksPanel.style.transition = '';
    }
};

window.addEventListener('pointerup', endBmSwipe);
window.addEventListener('pointercancel', endBmSwipe);

window.addEventListener('touchmove', (e) => {
    if (!isBmSwiping) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - bmSwipeStartX;
    const dy = Math.abs(touch.clientY - bmSwipeStartY);
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 5) {
        if (e.cancelable) e.preventDefault();
    }
}, { passive: false });

if ('launchQueue' in window) {
    launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams.files.length) return;

        const filePromises = launchParams.files.map(handle => handle.getFile());
        const openedFiles = await Promise.all(filePromises);
        const validImages = openedFiles.filter(f => isSupportedMediaFile(f));

        if (validImages.length > 0) {
            processFileList(validImages, validImages[0].name);
            isSingleFileMode = validImages.length === 1;
            switchToViewer();

            if (isSingleFileMode) {
                const handle = launchParams.files[0];
                const handles = await loadDirHandles();
                for (const item of handles) {
                    try {
                        const path = await item.handle.resolve(handle);
                        if (path !== null) {
                            if (await verifyPermission(item.handle)) {
                                dirStack = [{ handle: item.handle, name: item.name }];
                                await processDirectoryHandle(item.handle, item.name);

                                const targetName = validImages[0].name;
                                const foundIndex = files.findIndex(f => f.name === targetName);
                                if (foundIndex !== -1) {
                                    currentIndex = foundIndex;
                                }

                                isSingleFileMode = false;
                                renderViewer();
                                break;
                            }
                        }
                    } catch (e) { }
                }
            }
        }
    });
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === "open_directory" && request.handle) {
            processDirectoryHandle(request.handle);
        }
    });
}

let resizeDebounce = null;
window.addEventListener('resize', () => {
    if (viewMode !== 'VIEWER') return;
    if (isLowEndHardware) {
        if (resizeDebounce) return;
        resizeDebounce = setTimeout(() => {
            resizeDebounce = null;
            const nextW = window.innerWidth | 0;
            const nextH = window.innerHeight | 0;
            if (nextW === vW && nextH === vH) return;
            vW = nextW;
            vH = nextH;
            scheduleFrameTask(() => resetTransform(false));
        }, 240);
        return;
    }

    clearTimeout(resizeDebounce);
    resizeDebounce = setTimeout(() => {
        const nextW = window.innerWidth | 0;
        const nextH = window.innerHeight | 0;
        if (nextW === vW && nextH === vH) return;
        vW = nextW;
        vH = nextH;
        scheduleFrameTask(() => resetTransform(false));
    }, 120);
});

/* SERVICEWORKER: PWA ONLY. DO NOT FORGET. */
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
            .then(registration => {
                console.log('Service Worker registered with scope:', registration.scope);
            })
            .catch(error => {
                console.log('Service Worker registration failed:', error);
            });
    });
}
/* -------------------------------------- */
