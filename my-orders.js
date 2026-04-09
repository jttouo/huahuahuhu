const myCurrentListEl = document.getElementById('myCurrentList');
const myHistoryListEl = document.getElementById('myHistoryList');
const refreshBtnEl = document.getElementById('refreshBtn');
const backMenuBtnEl = document.getElementById('backMenuBtn');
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

function isMineOrder(order, user) {
    if (!order || !user) return false;
    if (order.isMine === true) return true;
    const ownerId = Number(order && order.createdBy ? order.createdBy.id : null);
    return Number.isInteger(ownerId) && ownerId === Number(user.id);
}

function renderOrderList(listEl, orders, statusText) {
    listEl.innerHTML = '';

    if (!orders.length) {
        const li = document.createElement('li');
        li.className = 'empty-row';
        li.textContent = '暂无订单';
        listEl.appendChild(li);
        return;
    }

    orders.forEach((order) => {
        const li = document.createElement('li');
        li.style.flexDirection = 'column';
        li.style.alignItems = 'flex-start';

        const title = document.createElement('strong');
        title.textContent = `订单 #${order.orderId} · ${order.itemCount || (order.items ? order.items.length : 0)} 项 · ${statusText}`;

        const time = document.createElement('span');
        time.className = 'muted-text';
        time.textContent = new Date(order.createdAt).toLocaleString();

        const items = document.createElement('div');
        items.textContent = '菜品：';

        const dishItems = Array.isArray(order.items) ? order.items : [];
        if (!dishItems.length) {
            const dash = document.createElement('span');
            dash.textContent = '-';
            items.appendChild(dash);
        } else {
            dishItems.forEach((dish, index) => {
                if (index > 0) {
                    const separator = document.createElement('span');
                    separator.textContent = '、';
                    items.appendChild(separator);
                }

                const detailBtn = document.createElement('button');
                detailBtn.type = 'button';
                detailBtn.className = 'secondary-btn';
                detailBtn.textContent = dish && dish.name ? dish.name : '未命名菜品';
                detailBtn.addEventListener('click', () => {
                    if (!dish || !dish.id) return;
                    window.location.href = `detail.html?id=${dish.id}`;
                });
                items.appendChild(detailBtn);
            });
        }

        li.appendChild(title);
        li.appendChild(time);
        li.appendChild(items);
        listEl.appendChild(li);
    });
}

async function loadMyOrders() {
    const user = getAuthUser();
    if (!user) {
        myCurrentListEl.innerHTML = '<li>请先登录</li>';
        myHistoryListEl.innerHTML = '<li>请先登录</li>';
        return;
    }

    const [currentResult, historyResult] = await Promise.all([
        loadCurrentOrders()
            .then((result) => ({ ok: true, result }))
            .catch((error) => ({ ok: false, error })),
        loadOrderHistory()
            .then((result) => ({ ok: true, result }))
            .catch((error) => ({ ok: false, error }))
    ]);

    if (!currentResult.ok || !historyResult.ok) {
        const err = currentResult.ok ? historyResult.error : currentResult.error;
        if (Number(err && err.status) === 401) {
            clearAuthSession();
            refreshAuthBar();
            myCurrentListEl.innerHTML = '<li>请先登录</li>';
            myHistoryListEl.innerHTML = '<li>请先登录</li>';
            setTimeout(() => {
                window.location.href = 'login.html';
            }, 300);
            return;
        }

        const message = err && err.message ? err.message : '未知错误';
        myCurrentListEl.innerHTML = `<li>加载失败：${message}</li>`;
        myHistoryListEl.innerHTML = `<li>加载失败：${message}</li>`;
        return;
    }

    const currentOrders = Array.isArray(currentResult.result.orders) ? currentResult.result.orders : [];
    const historyOrders = Array.isArray(historyResult.result.history) ? historyResult.result.history : [];

    const myCurrentOrders = currentOrders.filter((order) => isMineOrder(order, user));
    const myHistoryOrders = historyOrders.filter((order) => isMineOrder(order, user));

    renderOrderList(myCurrentListEl, myCurrentOrders, '制作中');
    renderOrderList(myHistoryListEl, myHistoryOrders, '已完成');
}

async function init() {
    setupAuthActions();

    const session = await syncAuthSession();
    refreshAuthBar();

    if (!session.ok) {
        myCurrentListEl.innerHTML = '<li>请先登录</li>';
        myHistoryListEl.innerHTML = '<li>请先登录</li>';
        setTimeout(() => {
            window.location.href = 'login.html';
        }, 300);
        return;
    }

    refreshBtnEl.addEventListener('click', loadMyOrders);
    backMenuBtnEl.addEventListener('click', () => {
        window.location.href = 'menu.html';
    });

    await loadMyOrders();
}

init();
