const historyListEl = document.getElementById('historyList');
const currentOrderListEl = document.getElementById('currentOrderList');
const refreshHistoryBtnEl = document.getElementById('refreshHistoryBtn');
const backMenuBtnEl = document.getElementById('backMenuBtn');
const authStatusEl = document.getElementById('authStatus');
const goLoginBtnEl = document.getElementById('goLoginBtn');
const goRegisterBtnEl = document.getElementById('goRegisterBtn');
const logoutBtnEl = document.getElementById('logoutBtn');

let cachedAllDishes = null;
const MAX_HISTORY_IMAGE_BYTES = 2 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];

function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
    });
}

async function getAllDishes() {
    if (Array.isArray(cachedAllDishes) && cachedAllDishes.length) {
        return cachedAllDishes;
    }
    const dishes = await loadMenu('all');
    cachedAllDishes = Array.isArray(dishes) ? dishes : [];
    return cachedAllDishes;
}

async function pickDishForCurrentOrder() {
    const dishes = await getAllDishes();
    if (!dishes.length) {
        throw new Error('菜单为空，无法添加菜品');
    }

    const preview = dishes
        .slice(0, 15)
        .map((dish) => `${dish.id}. ${dish.name || '未命名菜品'}（${dish.category || '未分类'}）`)
        .join('\n');

    const suffix = dishes.length > 15 ? '\n...（仅展示前 15 项）' : '';
    const input = window.prompt(`输入要添加的菜品 ID：\n${preview}${suffix}`);
    if (input === null) {
        return null;
    }

    const dishId = Number(input.trim());
    if (!Number.isInteger(dishId) || dishId <= 0) {
        throw new Error('请输入正确的菜品 ID');
    }

    const selected = dishes.find((dish) => Number(dish.id) === dishId);
    if (!selected) {
        throw new Error('未找到该菜品');
    }

    return {
        id: selected.id,
        name: selected.name || '未命名菜品',
        category: selected.category || '未分类'
    };
}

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

function createColumnListItem() {
    const li = document.createElement('li');
    li.className = 'order-list-item-column';
    return li;
}

function getOrderItemCount(order) {
    return order.itemCount || (Array.isArray(order.items) ? order.items.length : 0);
}

function getOrderOwnerText(order, currentUser) {
    const ownerName = order.createdBy && order.createdBy.username ? order.createdBy.username : '未知下单人';
    const currentName = currentUser && currentUser.username ? currentUser.username : '';
    return `下单人：${ownerName}${ownerName && currentName && ownerName === currentName ? '（我）' : ''}`;
}

function formatOrderDateTime(isoValue) {
    if (!isoValue) {
        return '-';
    }
    const date = new Date(isoValue);
    if (Number.isNaN(date.getTime())) {
        return '-';
    }
    return date.toLocaleString();
}

function createHistoryImageBlock(orderId, historyImage) {
    if (!historyImage) {
        return null;
    }

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'order-media-row';

    const img = document.createElement('img');
    img.className = 'history-order-image';
    img.alt = `历史订单 #${orderId} 图片`;
    img.src = historyImage;

    mediaWrap.appendChild(img);
    return mediaWrap;
}

function createHistoryManageActions(order, historyImage, reloadOrders) {
    const actions = document.createElement('div');
    actions.className = 'modal-actions actions-spaced-top';

    const uploadInput = document.createElement('input');
    uploadInput.type = 'file';
    uploadInput.accept = 'image/*';
    uploadInput.hidden = true;

    const safetyTip = document.createElement('span');
    safetyTip.className = 'muted-text image-safety-tip';
    safetyTip.textContent = '仅支持 PNG/JPG/WebP/GIF，且不超过 2MB';

    let uploadBtn = null;
    let removeImageBtn = null;
    let deleteBtn = null;
    let actionBusy = false;

    const setBusy = (busy, uploading = false) => {
        actionBusy = busy;
        if (uploadBtn) {
            uploadBtn.disabled = busy;
            uploadBtn.textContent = busy && uploading ? '上传中...' : (historyImage ? '更换图片' : '添加图片');
        }
        if (removeImageBtn) {
            removeImageBtn.disabled = busy;
            removeImageBtn.textContent = busy ? '处理中...' : '删除图片';
        }
        if (deleteBtn) {
            deleteBtn.disabled = busy;
            deleteBtn.textContent = busy ? '处理中...' : '删除历史订单';
        }
    };

    uploadInput.addEventListener('change', async () => {
        if (actionBusy) {
            uploadInput.value = '';
            return;
        }

        const selected = uploadInput.files && uploadInput.files[0] ? uploadInput.files[0] : null;
        uploadInput.value = '';
        if (!selected) {
            return;
        }

        const fileType = String(selected.type || '').toLowerCase();
        if (!ACCEPTED_IMAGE_TYPES.includes(fileType)) {
            alert('图片格式不支持，请选择 PNG/JPG/WebP/GIF');
            return;
        }

        if (selected.size <= 0) {
            alert('图片文件无效，请重新选择');
            return;
        }

        if (selected.size > MAX_HISTORY_IMAGE_BYTES) {
            alert('图片过大，请选择 2MB 以内图片');
            return;
        }

        if (historyImage && !confirm(`当前订单 #${order.orderId} 已有图片，确认覆盖吗？`)) {
            return;
        }

        try {
            setBusy(true, true);
            const dataUrl = await fileToDataUrl(selected);
            await updateHistoryOrderImage(order.orderId, { orderImage: dataUrl });
            await reloadOrders();
        } catch (err) {
            alert(`上传图片失败：${err.message}`);
        } finally {
            setBusy(false);
        }
    });

    uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'secondary-btn';
    uploadBtn.textContent = historyImage ? '更换图片' : '添加图片';
    uploadBtn.addEventListener('click', () => {
        if (actionBusy) {
            return;
        }
        uploadInput.click();
    });
    actions.appendChild(uploadBtn);
    actions.appendChild(uploadInput);
    actions.appendChild(safetyTip);

    if (historyImage) {
        removeImageBtn = document.createElement('button');
        removeImageBtn.type = 'button';
        removeImageBtn.className = 'delete-btn';
        removeImageBtn.textContent = '删除图片';
        removeImageBtn.addEventListener('click', async () => {
            if (actionBusy) {
                return;
            }
            if (!confirm(`确认删除历史订单 #${order.orderId} 的图片吗？`)) {
                return;
            }
            try {
                setBusy(true);
                await updateHistoryOrderImage(order.orderId, { orderImage: '' });
                await reloadOrders();
            } catch (err) {
                alert(`删除图片失败：${err.message}`);
            } finally {
                setBusy(false);
            }
        });
        actions.appendChild(removeImageBtn);
    }

    deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-btn';
    deleteBtn.textContent = '删除历史订单';
    deleteBtn.addEventListener('click', async () => {
        if (actionBusy) {
            return;
        }
        if (!confirm(`确认删除历史订单 #${order.orderId} 吗？`)) {
            return;
        }
        try {
            setBusy(true);
            await deleteHistoryOrder(order.orderId);
            await reloadOrders();
        } catch (err) {
            alert(`删除失败：${err.message}`);
        } finally {
            setBusy(false);
        }
    });
    actions.appendChild(deleteBtn);

    return actions;
}

function createDishDetailButton(dish) {
    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'secondary-btn';
    detailBtn.textContent = dish && dish.name ? dish.name : '未命名菜品';
    detailBtn.addEventListener('click', () => {
        if (!dish || !dish.id) return;
        window.location.href = `detail.html?id=${dish.id}`;
    });
    return detailBtn;
}

function createOrderItemsRow(dishItems, options = {}) {
    const canManage = Boolean(options.canManage);
    const onRemoveAt = typeof options.onRemoveAt === 'function' ? options.onRemoveAt : null;

    const items = document.createElement('div');
    items.textContent = '菜品：';

    if (!Array.isArray(dishItems) || !dishItems.length) {
        const dash = document.createElement('span');
        dash.textContent = '-';
        items.appendChild(dash);
        return items;
    }

    dishItems.forEach((dish, index) => {
        if (index > 0) {
            const separator = document.createElement('span');
            separator.textContent = '、';
            items.appendChild(separator);
        }

        const detailBtn = createDishDetailButton(dish);
        items.appendChild(detailBtn);

        if (canManage && onRemoveAt) {
            const removeDishBtn = document.createElement('button');
            removeDishBtn.type = 'button';
            removeDishBtn.className = 'delete-btn';
            removeDishBtn.textContent = '移除';
            removeDishBtn.addEventListener('click', async () => {
                if (removeDishBtn.disabled) {
                    return;
                }
                try {
                    removeDishBtn.disabled = true;
                    removeDishBtn.textContent = '处理中...';
                    await onRemoveAt(index);
                } catch (err) {
                    alert(`编辑失败：${err.message}`);
                } finally {
                    removeDishBtn.disabled = false;
                    removeDishBtn.textContent = '移除';
                }
            });
            items.appendChild(removeDishBtn);
        }
    });

    return items;
}

function createCurrentManageActions(order, dishItems, options = {}) {
    const isAdmin = Boolean(options.isAdmin);
    const canManage = Boolean(options.canManage);
    const reloadOrders = typeof options.reloadOrders === 'function' ? options.reloadOrders : loadOrders;

    const actions = document.createElement('div');
    actions.className = 'modal-actions actions-spaced-top';

    let actionBusy = false;
    let completeBtn = null;
    let addDishBtn = null;
    let deleteBtn = null;

    const setBusy = (busy, mode = '') => {
        actionBusy = busy;
        if (completeBtn) {
            completeBtn.disabled = busy;
            completeBtn.textContent = busy && mode === 'complete' ? '处理中...' : '完成订单';
        }
        if (addDishBtn) {
            addDishBtn.disabled = busy;
            addDishBtn.textContent = busy && mode === 'add' ? '添加中...' : '添加菜品';
        }
        if (deleteBtn) {
            deleteBtn.disabled = busy;
            deleteBtn.textContent = busy && mode === 'delete' ? '删除中...' : '删除订单';
        }
    };

    if (isAdmin) {
        completeBtn = document.createElement('button');
        completeBtn.type = 'button';
        completeBtn.textContent = '完成订单';
        completeBtn.addEventListener('click', async () => {
            if (actionBusy) {
                return;
            }
            try {
                setBusy(true, 'complete');
                await completeOrder(order.orderId);
                await reloadOrders();
            } catch (err) {
                alert(`完成失败：${err.message}`);
            } finally {
                setBusy(false);
            }
        });
        actions.appendChild(completeBtn);
    }

    if (canManage) {
        addDishBtn = document.createElement('button');
        addDishBtn.type = 'button';
        addDishBtn.className = 'secondary-btn';
        addDishBtn.textContent = '添加菜品';
        addDishBtn.addEventListener('click', async () => {
            if (actionBusy) {
                return;
            }
            try {
                setBusy(true, 'add');
                const selectedDish = await pickDishForCurrentOrder();
                if (!selectedDish) {
                    return;
                }

                const nextItems = [...dishItems, selectedDish];
                await updateCurrentOrder(order.orderId, { items: nextItems });
                await reloadOrders();
            } catch (err) {
                alert(`添加失败：${err.message}`);
            } finally {
                setBusy(false);
            }
        });
        actions.appendChild(addDishBtn);

        deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'delete-btn';
        deleteBtn.textContent = '删除订单';
        deleteBtn.addEventListener('click', async () => {
            if (actionBusy) {
                return;
            }
            if (!confirm(`确认删除制作中订单 #${order.orderId} 吗？`)) {
                return;
            }

            try {
                setBusy(true, 'delete');
                await deleteCurrentOrder(order.orderId);
                await reloadOrders();
            } catch (err) {
                alert(`删除失败：${err.message}`);
            } finally {
                setBusy(false);
            }
        });
        actions.appendChild(deleteBtn);
    }

    if (!canManage && !isAdmin) {
        const readOnlyTip = document.createElement('span');
        readOnlyTip.className = 'muted-text';
        readOnlyTip.textContent = '仅下单人或管理员可编辑/删除';
        actions.appendChild(readOnlyTip);
    }

    return actions;
}

function renderHistory(historyItems) {
    historyListEl.innerHTML = '';
    const currentUser = getAuthUser();
    const isAdmin = Boolean(currentUser && String(currentUser.role || '').toLowerCase() === 'admin');
    const completedOnly = Array.isArray(historyItems)
        ? historyItems.filter((order) => {
            const status = String(order && order.status ? order.status : '').trim();
            if (!status) return true;
            return status === '已完成';
        })
        : [];

    if (!completedOnly.length) {
        const li = document.createElement('li');
        li.className = 'empty-row';
        li.textContent = '暂无历史点餐记录';
        historyListEl.appendChild(li);
        return;
    }

    completedOnly.forEach((order) => {
        const li = createColumnListItem();

        const title = document.createElement('strong');
        const mineTag = order.isMine ? '我' : '他人';
        title.textContent = `[${mineTag}] 订单 #${order.orderId} · ${getOrderItemCount(order)} 项`;

        const orderTime = document.createElement('span');
        orderTime.className = 'muted-text';
        orderTime.textContent = `下单时间：${formatOrderDateTime(order.createdAt)}`;

        const completedTime = document.createElement('span');
        completedTime.className = 'muted-text';
        completedTime.textContent = `完成时间：${formatOrderDateTime(order.completedAt)}`;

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

        const owner = document.createElement('span');
        owner.className = 'muted-text';
        owner.textContent = getOrderOwnerText(order, currentUser);

        const historyImage = String(order && order.orderImage ? order.orderImage : '').trim();
        const imageBlock = createHistoryImageBlock(order.orderId, historyImage);

        const canManage = Boolean(order.isMine || isAdmin);
        const actions = canManage ? createHistoryManageActions(order, historyImage, loadOrders) : null;

        li.appendChild(title);
        li.appendChild(orderTime);
        li.appendChild(completedTime);
        li.appendChild(owner);
        li.appendChild(items);
        if (imageBlock) {
            li.appendChild(imageBlock);
        }
        if (actions) {
            li.appendChild(actions);
        }
        historyListEl.appendChild(li);
    });
}

function renderCurrentOrders(orderItems) {
    currentOrderListEl.innerHTML = '';
    const currentUser = getAuthUser();
    const isAdmin = Boolean(currentUser && String(currentUser.role || '').toLowerCase() === 'admin');

    if (!orderItems.length) {
        const li = document.createElement('li');
        li.className = 'empty-row';
        li.textContent = '当前没有制作中的订单';
        currentOrderListEl.appendChild(li);
        return;
    }

    orderItems.forEach((order) => {
        const li = createColumnListItem();
        const canManage = Boolean(order.isMine || isAdmin);

        const title = document.createElement('strong');
        const mineTag = order.isMine ? '我' : '他人';
        title.textContent = `[${mineTag}] 订单 #${order.orderId} · ${getOrderItemCount(order)} 项 · 制作中`;

        const time = document.createElement('span');
        time.className = 'muted-text';
        time.textContent = `下单时间：${new Date(order.createdAt).toLocaleString()}`;

        const owner = document.createElement('span');
        owner.className = 'muted-text';
        owner.textContent = getOrderOwnerText(order, currentUser);

        const dishItems = Array.isArray(order.items) ? order.items : [];
        const items = createOrderItemsRow(dishItems, {
            canManage,
            onRemoveAt: async (index) => {
                const nextItems = dishItems.filter((_, dishIndex) => dishIndex !== index);

                if (!nextItems.length) {
                    if (!confirm(`订单 #${order.orderId} 已无菜品，是否直接删除该订单？`)) {
                        return;
                    }
                    await deleteCurrentOrder(order.orderId);
                    await loadOrders();
                    return;
                }

                await updateCurrentOrder(order.orderId, { items: nextItems });
                await loadOrders();
            }
        });

        const actions = createCurrentManageActions(order, dishItems, {
            isAdmin,
            canManage,
            reloadOrders: loadOrders
        });

        li.appendChild(title);
        li.appendChild(time);
        li.appendChild(owner);
        li.appendChild(items);
        li.appendChild(actions);
        currentOrderListEl.appendChild(li);
    });
}

async function loadOrders() {
    const currentResult = await loadCurrentOrders()
        .then((result) => ({ ok: true, result }))
        .catch((error) => ({ ok: false, error }));

    if (!currentResult.ok) {
        const err = currentResult.error;
        if (Number(err && err.status) === 401) {
            clearAuthSession();
            refreshAuthBar();
            currentOrderListEl.innerHTML = '<li>请先登录再查看订单</li>';
            historyListEl.innerHTML = '<li>请先登录再查看历史记录</li>';
            setTimeout(() => {
                window.location.href = 'login.html';
            }, 300);
            return;
        }

        if (Number(err && err.status) === 404) {
            // Compatible with older backend versions without /orders/current.
            renderCurrentOrders([]);
        } else {
            currentOrderListEl.innerHTML = `<li>加载失败：${err.message}</li>`;
        }
    } else {
        renderCurrentOrders(currentResult.result.orders || []);
    }

    const historyResult = await loadOrderHistory()
        .then((result) => ({ ok: true, result }))
        .catch((error) => ({ ok: false, error }));

    if (!historyResult.ok) {
        const err = historyResult.error;
        if (Number(err && err.status) === 401) {
            clearAuthSession();
            refreshAuthBar();
            historyListEl.innerHTML = '<li>请先登录再查看历史记录</li>';
            setTimeout(() => {
                window.location.href = 'login.html';
            }, 300);
            return;
        }
        historyListEl.innerHTML = `<li>加载失败：${err.message}</li>`;
        return;
    }

    renderHistory(historyResult.result.history || []);
}

async function init() {
    setupAuthActions();

    const session = await syncAuthSession();
    refreshAuthBar();
    if (!session.ok) {
        historyListEl.innerHTML = '<li>请先登录再查看历史记录</li>';
        setTimeout(() => {
            window.location.href = 'login.html';
        }, 300);
        return;
    }

    refreshHistoryBtnEl.addEventListener('click', loadOrders);
    backMenuBtnEl.addEventListener('click', () => {
        window.location.href = 'menu.html';
    });

    loadOrders();
}

init();