const API_BASE_URL = (() => {
    const configuredBase = String(window.APP_API_BASE || '').trim();
    if (configuredBase) {
        let normalized = configuredBase.replace(/\/+$/, '');

        // Keep frontend stable when APP_API_BASE is set without "/api".
        if (!/\/api$/i.test(normalized)) {
            normalized = `${normalized}/api`;
        }

        return normalized;
    }

    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        return `${window.location.origin}/api`;
    }

    return 'http://localhost:3000/api';
})();

const API_TIMEOUT_MS = 10000;
const API_RETRY_MAX = 2;
const API_RETRY_BASE_DELAY_MS = 500;
const API_DEBOUNCE_WINDOW_MS = 350;
const AUTH_TOKEN_KEY = 'auth_token_v1';
const AUTH_USER_KEY = 'auth_user_v1';
const API_IN_FLIGHT_REQUESTS = new Map();
const API_LAST_START_AT = new Map();

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryHttpStatus(status) {
    return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

function buildRequestError(responseStatus, payloadMessage) {
    const message = payloadMessage || `请求失败: ${responseStatus}`;
    const error = new Error(message);
    error.status = responseStatus;
    return error;
}

function buildRequestFingerprint(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const body = options.body ? String(options.body) : '';
    return `${method} ${path} ${body}`;
}

function getAuthToken() {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
}

function getAuthUser() {
    try {
        const raw = localStorage.getItem(AUTH_USER_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (err) {
        return null;
    }
}

function isAuthenticated() {
    return Boolean(getAuthToken());
}

function saveAuthSession(token, user) {
    localStorage.setItem(AUTH_TOKEN_KEY, String(token || ''));
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user || null));
}

function clearAuthSession() {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
}

function buildApiUrl(path) {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return `${API_BASE_URL}${normalizedPath}`;
}

async function apiRequest(path, options = {}) {
    const requestKey = buildRequestFingerprint(path, options);
    const existing = API_IN_FLIGHT_REQUESTS.get(requestKey);
    if (existing) {
        return existing;
    }

    const headers = {
        ...(options.headers || {})
    };

    const authToken = getAuthToken();
    if (authToken && !headers['x-auth-token']) {
        headers['x-auth-token'] = authToken;
    }

    if (options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
    }

    const requestPromise = (async () => {
        const now = Date.now();
        const lastStart = Number(API_LAST_START_AT.get(requestKey) || 0);
        const delta = now - lastStart;
        if (delta >= 0 && delta < API_DEBOUNCE_WINDOW_MS) {
            await sleep(API_DEBOUNCE_WINDOW_MS - delta);
        }
        API_LAST_START_AT.set(requestKey, Date.now());

        for (let attempt = 0; attempt <= API_RETRY_MAX; attempt += 1) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

            try {
                const response = await fetch(buildApiUrl(path), {
                    ...options,
                    headers,
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) {
                    let payloadMessage = '';
                    try {
                        const payload = await response.json();
                        if (payload && payload.message) {
                            payloadMessage = payload.message;
                        }
                    } catch (err) {
                        // ignore json parse error and keep default message
                    }

                    if (attempt < API_RETRY_MAX && shouldRetryHttpStatus(response.status)) {
                        const retryAfterSec = Number(response.headers.get('Retry-After') || 0);
                        const retryDelay = retryAfterSec > 0
                            ? retryAfterSec * 1000
                            : API_RETRY_BASE_DELAY_MS * (attempt + 1);
                        await sleep(retryDelay);
                        continue;
                    }

                    throw buildRequestError(response.status, payloadMessage);
                }

                if (response.status === 204) {
                    return null;
                }

                return response.json();
            } catch (err) {
                clearTimeout(timeoutId);

                if (typeof err.status === 'number') {
                    throw err;
                }

                const isTimeout = err && err.name === 'AbortError';
                const hasNetworkError = err instanceof TypeError;
                const transient = isTimeout || hasNetworkError;

                if (attempt < API_RETRY_MAX && transient) {
                    await sleep(API_RETRY_BASE_DELAY_MS * (attempt + 1));
                    continue;
                }

                if (isTimeout) {
                    throw new Error('请求超时，请检查网络后重试');
                }

                if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) {
                    throw new Error('当前网络已断开，请连接网络后重试');
                }

                throw new Error('网络异常，请稍后重试');
            }
        }

        throw new Error('网络异常，请稍后重试');
    })();

    API_IN_FLIGHT_REQUESTS.set(requestKey, requestPromise);
    try {
        return await requestPromise;
    } finally {
        if (API_IN_FLIGHT_REQUESTS.get(requestKey) === requestPromise) {
            API_IN_FLIGHT_REQUESTS.delete(requestKey);
        }
    }
}

async function loadMenu(category = 'all') {
    const query = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
    return apiRequest(`/dishes${query}`);
}

async function getDishById(id) {
    return apiRequest(`/dishes/${id}`);
}

async function createDish(payload) {
    return apiRequest('/dishes', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function updateDish(id, payload) {
    return apiRequest(`/dishes/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
    });
}

async function removeDish(id) {
    return apiRequest(`/dishes/${id}`, {
        method: 'DELETE'
    });
}

async function renameCategory(oldCategory, newCategory) {
    return apiRequest('/categories/rename', {
        method: 'PUT',
        body: JSON.stringify({ oldCategory, newCategory })
    });
}

async function deleteCategory(categoryName) {
    return apiRequest(`/categories/${encodeURIComponent(String(categoryName || '').trim())}`, {
        method: 'DELETE'
    });
}

async function checkoutOrder(payload) {
    return apiRequest('/orders/checkout', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function loadOrderHistory() {
    return apiRequest('/orders/history');
}

async function loadCurrentOrders() {
    return apiRequest('/orders/current');
}

async function completeOrder(orderId) {
    return apiRequest(`/orders/${encodeURIComponent(orderId)}/complete`, {
        method: 'POST'
    });
}

async function updateCurrentOrder(orderId, payload) {
    return apiRequest(`/orders/current/${encodeURIComponent(orderId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
    });
}

async function deleteCurrentOrder(orderId) {
    return apiRequest(`/orders/current/${encodeURIComponent(orderId)}`, {
        method: 'DELETE'
    });
}

async function deleteHistoryOrder(orderId) {
    return apiRequest(`/orders/history/${encodeURIComponent(orderId)}`, {
        method: 'DELETE'
    });
}

async function updateHistoryOrderImage(orderId, payload) {
    return apiRequest(`/orders/history/${encodeURIComponent(orderId)}/image`, {
        method: 'PUT',
        body: JSON.stringify(payload)
    });
}

async function registerUser(payload) {
    return apiRequest('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function registerAdminUser(payload) {
    return apiRequest('/auth/register-admin', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function changePassword(payload) {
    return apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function changeUsername(payload) {
    const result = await apiRequest('/auth/change-username', {
        method: 'POST',
        body: JSON.stringify(payload)
    });

    if (result && result.user) {
        saveAuthSession(getAuthToken(), result.user);
    }

    return result;
}

async function loginUser(payload) {
    const result = await apiRequest('/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload)
    });

    if (result && result.token) {
        saveAuthSession(result.token, result.user || null);
    }

    return result;
}

async function fetchAuthMe() {
    return apiRequest('/auth/me');
}

async function logoutUser() {
    return apiRequest('/auth/logout', {
        method: 'POST'
    });
}

async function syncAuthSession() {
    if (!isAuthenticated()) {
        return { ok: false, user: null };
    }

    try {
        const result = await fetchAuthMe();
        saveAuthSession(getAuthToken(), result.user || null);
        return { ok: true, user: result.user || null };
    } catch (err) {
        if (Number(err && err.status) === 401) {
            clearAuthSession();
        }
        return { ok: false, user: null };
    }
}

function getRealtimeStreamUrl() {
    return API_BASE_URL.replace(/\/api$/, '') + '/api/stream';
}

async function adminJsonRequest(path, token, options = {}) {
    const headers = {
        ...(options.headers || {}),
        'x-backup-token': token || ''
    };

    return apiRequest(path, {
        ...options,
        headers
    });
}

async function getSnapshotsAdmin(token) {
    return adminJsonRequest('/admin/snapshots', token);
}

async function restoreSnapshotAdmin(token, fileName) {
    return adminJsonRequest('/admin/restore', token, {
        method: 'POST',
        body: JSON.stringify({ fileName })
    });
}

async function importBackupAdmin(token, payload, mode = 'replace', dryRun = false) {
    const query = new URLSearchParams({ mode, dryRun: String(Boolean(dryRun)) });
    return adminJsonRequest(`/admin/import?${query.toString()}`, token, {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function downloadBackupAdmin(token) {
    const response = await fetch(buildApiUrl('/admin/backup'), {
        headers: {
            'x-backup-token': token || ''
        }
    });

    if (!response.ok) {
        let message = `请求失败: ${response.status}`;
        try {
            const payload = await response.json();
            if (payload && payload.message) {
                message = payload.message;
            }
        } catch (err) {}
        throw new Error(message);
    }

    const contentDisposition = response.headers.get('content-disposition') || '';
    const match = contentDisposition.match(/filename="([^"]+)"/i);
    const fileName = match ? match[1] : `menu-backup-${Date.now()}.json`;
    const blob = await response.blob();

    return { blob, fileName };
}
