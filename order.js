const PENDING_CHECKOUT_KEY = 'pending_checkout_items_v1';

const checkoutListEl = document.getElementById('checkoutList');
const submitOrderBtnEl = document.getElementById('submitOrderBtn');
const goHistoryBtnEl = document.getElementById('goHistoryBtn');
const backMenuBtnEl = document.getElementById('backMenuBtn');
const checkoutMessageEl = document.getElementById('checkoutMessage');
const authStatusEl = document.getElementById('authStatus');
const goLoginBtnEl = document.getElementById('goLoginBtn');
const goRegisterBtnEl = document.getElementById('goRegisterBtn');
const logoutBtnEl = document.getElementById('logoutBtn');

function refreshAuthBar() {
    const user = getAuthUser();
    const loggedIn = isAuthenticated();

    if (authStatusEl) {
        authStatusEl.textContent = loggedIn && user ? `当前用户：${user.username}` : '未登录';
    }
    if (logoutBtnEl) {
        logoutBtnEl.hidden = !loggedIn;
    }
    if (goLoginBtnEl) {
        goLoginBtnEl.hidden = loggedIn;
    }
    if (goRegisterBtnEl) {
        goRegisterBtnEl.hidden = loggedIn;
    }
}

function setupAuthActions() {
    refreshAuthBar();

    if (goLoginBtnEl) {
        goLoginBtnEl.addEventListener('click', () => {
            window.location.href = 'login.html';
        });
    }

    if (goRegisterBtnEl) {
        goRegisterBtnEl.addEventListener('click', () => {
            window.location.href = 'register.html';
        });
    }

    if (logoutBtnEl) {
        logoutBtnEl.addEventListener('click', async () => {
            try {
                await logoutUser();
            } catch (err) {
                // Ignore network failure and clear local state.
            }
            clearAuthSession();
            refreshAuthBar();
            window.location.href = 'menu.html';
        });
    }
}

function getPendingItems() {
    try {
        const raw = sessionStorage.getItem(PENDING_CHECKOUT_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        return [];
    }
}

function renderPendingItems(items) {
    checkoutListEl.innerHTML = '';

    const loggedIn = isAuthenticated();

    if (!items.length) {
        const li = document.createElement('li');
        li.className = 'empty-row';
        li.textContent = '暂无待下单菜品，请先从菜单中添加';
        checkoutListEl.appendChild(li);
        submitOrderBtnEl.disabled = true;
        return;
    }

    submitOrderBtnEl.disabled = !loggedIn;
    items.forEach((item, index) => {
        const li = document.createElement('li');
        const left = document.createElement('div');

        const indexLabel = document.createElement('span');
        indexLabel.textContent = `${index + 1}. `;

        const nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'secondary-btn';
        nameBtn.textContent = item.name || '未命名菜品';
        nameBtn.addEventListener('click', () => {
            if (!item || !item.id) return;
            window.location.href = `detail.html?id=${item.id}`;
        });

        left.appendChild(indexLabel);
        left.appendChild(nameBtn);

        const right = document.createElement('span');
        right.className = 'dish-category';
        right.textContent = item.category || '未分类';

        li.appendChild(left);
        li.appendChild(right);
        checkoutListEl.appendChild(li);
    });
}

async function submitOrder() {
    if (!isAuthenticated()) {
        checkoutMessageEl.textContent = '请先登录再进行下单';
        return;
    }

    const items = getPendingItems();
    if (!items.length) {
        checkoutMessageEl.textContent = '没有可下单的菜品';
        return;
    }

    try {
        submitOrderBtnEl.disabled = true;
        submitOrderBtnEl.textContent = '下单中...';

        const result = await checkoutOrder({ items });
        sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
        checkoutMessageEl.textContent = `下单成功，订单号 #${result.order.orderId}，状态：制作中`;
        renderPendingItems([]);
    } catch (err) {
        checkoutMessageEl.textContent = `下单失败：${err.message}`;
    } finally {
        submitOrderBtnEl.textContent = '确认下单';
        submitOrderBtnEl.disabled = getPendingItems().length === 0;
    }
}

async function init() {
    setupAuthActions();

    const session = await syncAuthSession();
    if (!session.ok) {
        refreshAuthBar();
        checkoutMessageEl.textContent = '请先登录再进行下单';
        submitOrderBtnEl.disabled = true;
        setTimeout(() => {
            window.location.href = 'login.html';
        }, 300);
        return;
    }

    refreshAuthBar();

    renderPendingItems(getPendingItems());

    submitOrderBtnEl.addEventListener('click', submitOrder);
    goHistoryBtnEl.addEventListener('click', () => {
        window.location.href = 'history.html';
    });
    backMenuBtnEl.addEventListener('click', () => {
        window.location.href = 'menu.html';
    });
}

init();