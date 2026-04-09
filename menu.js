const menuListEl = document.getElementById('menuList');
const categoryFilterEl = document.getElementById('categoryFilter');
const searchInputEl = document.getElementById('searchInput');
const favoriteOnlyToggleEl = document.getElementById('favoriteOnlyToggle');
const favoriteListEl = document.getElementById('favoriteList');
const categoryManageSelectEl = document.getElementById('categoryManageSelect');
const newCategoryNameInputEl = document.getElementById('newCategoryNameInput');
const renameCategoryBtnEl = document.getElementById('renameCategoryBtn');
const deleteCategoryBtnEl = document.getElementById('deleteCategoryBtn');
const addFormEl = document.getElementById('addForm');
const orderListEl = document.getElementById('orderList');
const imgPreviewEl = document.getElementById('imgPreview');
const orderCountEl = document.getElementById('orderCount');
const clearOrderBtnEl = document.getElementById('clearOrderBtn');
const checkoutBtnEl = document.getElementById('checkoutBtn');
const goMyOrdersBtnEl = document.getElementById('goMyOrdersBtn');
const goHistoryBtnEl = document.getElementById('goHistoryBtn');
const syncStatusEl = document.getElementById('syncStatus');
const toastHostEl = document.getElementById('toastHost');
const adminTokenEl = document.getElementById('adminToken');
const saveTokenBtnEl = document.getElementById('saveTokenBtn');
const exportBackupBtnEl = document.getElementById('exportBackupBtn');
const importFileEl = document.getElementById('importFile');
const importModeEl = document.getElementById('importMode');
const dryRunImportBtnEl = document.getElementById('dryRunImportBtn');
const importNowBtnEl = document.getElementById('importNowBtn');
const loadSnapshotsBtnEl = document.getElementById('loadSnapshotsBtn');
const snapshotsListEl = document.getElementById('snapshotsList');
const importReportEl = document.getElementById('importReport');
const diyModulesListEl = document.getElementById('diyModulesList');
const saveLayoutBtnEl = document.getElementById('saveLayoutBtn');
const resetLayoutBtnEl = document.getElementById('resetLayoutBtn');
const appContainerEl = document.querySelector('.container');
const authStatusEl = document.getElementById('authStatus');
const goChangeUsernameBtnEl = document.getElementById('goChangeUsernameBtn');
const goChangePasswordBtnEl = document.getElementById('goChangePasswordBtn');
const goAdminRegisterBtnEl = document.getElementById('goAdminRegisterBtn');
const goLoginBtnEl = document.getElementById('goLoginBtn');
const goRegisterBtnEl = document.getElementById('goRegisterBtn');
const logoutBtnEl = document.getElementById('logoutBtn');

const dishNameEl = document.getElementById('dishName');
const dishCategoryEl = document.getElementById('dishCategory');
const dishIngredientsEl = document.getElementById('dishIngredients');
const dishMethodEl = document.getElementById('dishMethod');
const dishImgEl = document.getElementById('dishImg');
const editModalEl = document.getElementById('editModal');
const editFormEl = document.getElementById('editForm');
const editDishNameEl = document.getElementById('editDishName');
const editDishCategoryEl = document.getElementById('editDishCategory');
const editDishIngredientsEl = document.getElementById('editDishIngredients');
const editDishMethodEl = document.getElementById('editDishMethod');
const editDishImgEl = document.getElementById('editDishImg');
const editImgPreviewEl = document.getElementById('editImgPreview');
const clearEditImgBtnEl = document.getElementById('clearEditImgBtn');
const cancelEditBtnEl = document.getElementById('cancelEditBtn');
const deleteModalEl = document.getElementById('deleteModal');
const deleteDishNameEl = document.getElementById('deleteDishName');
const cancelDeleteBtnEl = document.getElementById('cancelDeleteBtn');
const confirmDeleteBtnEl = document.getElementById('confirmDeleteBtn');
const orderNoticeModalEl = document.getElementById('orderNoticeModal');
const orderNoticeTextEl = document.getElementById('orderNoticeText');
const orderNoticeViewHistoryBtnEl = document.getElementById('orderNoticeViewHistoryBtn');
const orderNoticeCloseBtnEl = document.getElementById('orderNoticeCloseBtn');

let currentMenu = [];
let allMenu = [];
let orderItems = [];
let realtimeRefreshTimer = null;
let editingDish = null;
let isEditImageCleared = false;
const MAX_CLIENT_IMAGE_BYTES = 2 * 1024 * 1024;
const ADMIN_TOKEN_KEY = 'admin_backup_token_v1';
const LAYOUT_CONFIG_KEY = 'menu_layout_config_v1';
const FAVORITE_DISH_IDS_KEY = 'favorite_dish_ids_v1';
const MODULE_COLLAPSE_KEY = 'module_collapse_state_v1';
const PENDING_CHECKOUT_KEY = 'pending_checkout_items_v1';

const LAYOUT_MODULES = [
    { id: 'moduleHero', name: '顶部欢迎' },
    { id: 'moduleMenu', name: '菜单列表' },
    { id: 'moduleFavorite', name: '我的收藏' },
    { id: 'moduleAdd', name: '上新表单' },
    { id: 'moduleOrder', name: '已点菜品' },
    { id: 'moduleDIY', name: '页面DIY' },
    { id: 'moduleAdmin', name: '管理员工具' }
];

let layoutState = {
    order: LAYOUT_MODULES.map((item) => item.id),
    hidden: []
};
let favoriteDishIds = new Set();
let draggingModuleId = null;
let deletingDish = null;
let collapseState = {};

function loadCollapseStateFromStorage() {
    try {
        const raw = localStorage.getItem(MODULE_COLLAPSE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        collapseState = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
        collapseState = {};
    }
}

function saveCollapseStateToStorage() {
    localStorage.setItem(MODULE_COLLAPSE_KEY, JSON.stringify(collapseState));
}

function isModuleExpanded(moduleId) {
    if (!moduleId) return true;
    if (typeof collapseState[moduleId] === 'boolean') {
        return collapseState[moduleId];
    }
    return true;
}

function setModuleExpanded(moduleId, expanded) {
    if (!moduleId) return;
    collapseState[moduleId] = Boolean(expanded);
    saveCollapseStateToStorage();
}

function applyModuleCollapsedClass(moduleEl, expanded) {
    if (!moduleEl) return;
    moduleEl.classList.toggle('module-collapsed', !expanded);
}

function getModuleHeadingEl(moduleEl) {
    if (!moduleEl) return null;
    const sectionHead = moduleEl.querySelector(':scope > .section-head');
    if (sectionHead) {
        return sectionHead.querySelector('h1, h2');
    }
    return moduleEl.querySelector(':scope > h1, :scope > h2');
}

function renderModuleCollapsedState(moduleEl, moduleId) {
    const expanded = isModuleExpanded(moduleId);
    applyModuleCollapsedClass(moduleEl, expanded);

    const headingEl = getModuleHeadingEl(moduleEl);
    if (headingEl) {
        headingEl.classList.toggle('module-summary-collapsed', !expanded);
    }
}

function setupDetailsSummaryArrows() {
    const detailsSummaries = document.querySelectorAll('details > summary');
    detailsSummaries.forEach((summaryEl) => {
        summaryEl.classList.add('module-summary');

        const detailsEl = summaryEl.parentElement;
        if (!detailsEl) return;

        summaryEl.classList.toggle('module-summary-collapsed', !detailsEl.open);

        if (!summaryEl.dataset.summaryArrowBound) {
            detailsEl.addEventListener('toggle', () => {
                summaryEl.classList.toggle('module-summary-collapsed', !detailsEl.open);
            });
            summaryEl.dataset.summaryArrowBound = '1';
        }
    });
}

function setupModuleCollapse() {
    loadCollapseStateFromStorage();

    const modules = document.querySelectorAll('[data-module-id]');
    modules.forEach((moduleEl) => {
        const moduleId = moduleEl.dataset.moduleId;
        const expanded = isModuleExpanded(moduleId);

        if (moduleEl.tagName === 'DETAILS') {
            const summaryEl = moduleEl.querySelector(':scope > summary');
            if (summaryEl) {
                summaryEl.classList.add('module-summary');
                summaryEl.classList.toggle('module-summary-collapsed', !expanded);
            }
            moduleEl.open = expanded;
            moduleEl.addEventListener('toggle', () => {
                if (summaryEl) {
                    summaryEl.classList.toggle('module-summary-collapsed', !moduleEl.open);
                }
                setModuleExpanded(moduleId, moduleEl.open);
            });
            return;
        }

        const headingEl = getModuleHeadingEl(moduleEl);
        if (!headingEl) return;

        headingEl.classList.add('module-summary');
        if (!headingEl.hasAttribute('tabindex')) {
            headingEl.setAttribute('tabindex', '0');
        }
        headingEl.setAttribute('role', 'button');

        if (!headingEl.dataset.collapseBound) {
            const toggle = () => {
                const nextExpanded = moduleEl.classList.contains('module-collapsed');
                setModuleExpanded(moduleId, nextExpanded);
                renderModuleCollapsedState(moduleEl, moduleId);
            };

            headingEl.addEventListener('click', toggle);
            headingEl.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle();
                }
            });

            headingEl.dataset.collapseBound = '1';
        }

        renderModuleCollapsedState(moduleEl, moduleId);
    });
}

function showToast(message, type = 'info') {
    if (!toastHostEl) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toastHostEl.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 180);
    }, 2200);
}

function refreshAuthBar() {
    const user = getAuthUser();
    const loggedIn = isAuthenticated();
    const isAdmin = Boolean(user && String(user.role || '').toLowerCase() === 'admin');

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

    if (goChangePasswordBtnEl) {
        goChangePasswordBtnEl.hidden = !loggedIn;
    }

    if (goChangeUsernameBtnEl) {
        goChangeUsernameBtnEl.hidden = !loggedIn;
    }

    if (goAdminRegisterBtnEl) {
        goAdminRegisterBtnEl.hidden = !(loggedIn && isAdmin);
    }
}

function ensureLoggedIn(actionText) {
    if (isAuthenticated()) return true;
    showToast(`请先登录后再${actionText}`, 'error');
    setTimeout(() => {
        window.location.href = 'login.html';
    }, 150);
    return false;
}

function loadFavoritesFromStorage() {
    try {
        const raw = localStorage.getItem(FAVORITE_DISH_IDS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        favoriteDishIds = new Set(Array.isArray(arr) ? arr.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0) : []);
    } catch (err) {
        favoriteDishIds = new Set();
    }
}

function saveFavoritesToStorage() {
    localStorage.setItem(FAVORITE_DISH_IDS_KEY, JSON.stringify(Array.from(favoriteDishIds)));
}

function toggleFavoriteDish(dishId) {
    if (favoriteDishIds.has(dishId)) {
        favoriteDishIds.delete(dishId);
        showToast('已取消收藏', 'info');
    } else {
        favoriteDishIds.add(dishId);
        showToast('已加入收藏', 'success');
    }
    saveFavoritesToStorage();
    renderMenu(currentMenu);
    renderFavoriteList();
    if (favoriteOnlyToggleEl && favoriteOnlyToggleEl.checked) {
        reloadMenu();
    }
}

function normalizeLayoutState(input) {
    const defaultOrder = LAYOUT_MODULES.map((item) => item.id);
    const incomingOrder = Array.isArray(input && input.order) ? input.order : [];
    const filteredOrder = incomingOrder.filter((id) => defaultOrder.includes(id));
    const missing = defaultOrder.filter((id) => !filteredOrder.includes(id));
    const order = [...filteredOrder, ...missing];

    const hiddenList = Array.isArray(input && input.hidden) ? input.hidden : [];
    const hidden = hiddenList.filter((id) => defaultOrder.includes(id));

    return { order, hidden };
}

function loadLayoutStateFromStorage() {
    try {
        const raw = localStorage.getItem(LAYOUT_CONFIG_KEY);
        if (!raw) return normalizeLayoutState(null);
        const parsed = JSON.parse(raw);
        return normalizeLayoutState(parsed);
    } catch (err) {
        return normalizeLayoutState(null);
    }
}

function saveLayoutStateToStorage() {
    localStorage.setItem(LAYOUT_CONFIG_KEY, JSON.stringify(layoutState));
}

function applyLayoutState() {
    if (!appContainerEl) return;

    layoutState.order.forEach((id) => {
        const moduleEl = document.getElementById(id);
        if (moduleEl) {
            appContainerEl.appendChild(moduleEl);
        }
    });

    LAYOUT_MODULES.forEach((item) => {
        const moduleEl = document.getElementById(item.id);
        if (!moduleEl) return;
        moduleEl.classList.toggle('module-hidden', layoutState.hidden.includes(item.id));
    });
}

function moveLayoutModule(index, direction) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= layoutState.order.length) return;

    const nextOrder = [...layoutState.order];
    const temp = nextOrder[index];
    nextOrder[index] = nextOrder[nextIndex];
    nextOrder[nextIndex] = temp;
    layoutState.order = nextOrder;
    applyLayoutState();
    saveLayoutStateToStorage();
    renderLayoutEditor();
}

function reorderLayoutByModuleIds(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return;

    const order = [...layoutState.order];
    const from = order.indexOf(sourceId);
    const to = order.indexOf(targetId);
    if (from === -1 || to === -1) return;

    order.splice(from, 1);
    order.splice(to, 0, sourceId);
    layoutState.order = order;
    applyLayoutState();
    saveLayoutStateToStorage();
    renderLayoutEditor();
}

function toggleLayoutModuleVisibility(moduleId, visible) {
    if (visible) {
        layoutState.hidden = layoutState.hidden.filter((id) => id !== moduleId);
    } else if (!layoutState.hidden.includes(moduleId)) {
        layoutState.hidden.push(moduleId);
    }

    applyLayoutState();
    saveLayoutStateToStorage();
    renderLayoutEditor();
}

function syncLayoutStateFromEditor() {
    if (!diyModulesListEl) return;

    const items = Array.from(diyModulesListEl.querySelectorAll('.layout-item'));
    const order = [];
    const hidden = [];

    items.forEach((item) => {
        const moduleId = item.dataset.moduleId;
        if (!moduleId) return;
        order.push(moduleId);

        const checkbox = item.querySelector('input[type="checkbox"]');
        if (checkbox && !checkbox.checked) {
            hidden.push(moduleId);
        }
    });

    layoutState = normalizeLayoutState({ order, hidden });
}

function renderLayoutEditor() {
    if (!diyModulesListEl) return;
    diyModulesListEl.innerHTML = '';

    layoutState.order.forEach((moduleId, index) => {
        const moduleMeta = LAYOUT_MODULES.find((item) => item.id === moduleId);
        if (!moduleMeta) return;

        const li = document.createElement('li');
        li.className = 'layout-item';
        li.draggable = true;
        li.dataset.moduleId = moduleId;

        li.addEventListener('dragstart', () => {
            draggingModuleId = moduleId;
            li.classList.add('dragging');
        });

        li.addEventListener('dragend', () => {
            draggingModuleId = null;
            li.classList.remove('dragging');
        });

        li.addEventListener('dragover', (event) => {
            event.preventDefault();
            li.classList.add('drag-over');
        });

        li.addEventListener('dragleave', () => {
            li.classList.remove('drag-over');
        });

        li.addEventListener('drop', (event) => {
            event.preventDefault();
            li.classList.remove('drag-over');
            reorderLayoutByModuleIds(draggingModuleId, moduleId);
        });

        const left = document.createElement('div');
        left.className = 'layout-item-left';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = !layoutState.hidden.includes(moduleId);
        checkbox.addEventListener('change', () => {
            toggleLayoutModuleVisibility(moduleId, checkbox.checked);
        });

        const label = document.createElement('span');
        label.textContent = moduleMeta.name;
        left.appendChild(checkbox);
        left.appendChild(label);

        const right = document.createElement('div');
        right.className = 'layout-item-actions';

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'secondary-btn';
        upBtn.textContent = '上移';
        upBtn.disabled = index === 0;
        upBtn.addEventListener('click', () => moveLayoutModule(index, -1));

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'secondary-btn';
        downBtn.textContent = '下移';
        downBtn.disabled = index === layoutState.order.length - 1;
        downBtn.addEventListener('click', () => moveLayoutModule(index, 1));

        right.appendChild(upBtn);
        right.appendChild(downBtn);
        li.appendChild(left);
        li.appendChild(right);
        diyModulesListEl.appendChild(li);
    });
}

function setupLayoutBuilder() {
    layoutState = loadLayoutStateFromStorage();
    applyLayoutState();
    renderLayoutEditor();

    if (saveLayoutBtnEl) {
        saveLayoutBtnEl.addEventListener('click', () => {
            syncLayoutStateFromEditor();
            applyLayoutState();
            saveLayoutStateToStorage();
            showToast('布局已保存', 'success');
        });
    }

    if (resetLayoutBtnEl) {
        resetLayoutBtnEl.addEventListener('click', () => {
            layoutState = normalizeLayoutState(null);
            applyLayoutState();
            renderLayoutEditor();
            saveLayoutStateToStorage();
            showToast('已恢复默认布局', 'info');
        });
    }
}

function setSyncStatus(status) {
    if (!syncStatusEl) return;

    syncStatusEl.className = `sync-status sync-${status}`;
    if (status === 'online') syncStatusEl.textContent = '已连接';
    if (status === 'connecting') syncStatusEl.textContent = '连接中';
    if (status === 'syncing') syncStatusEl.textContent = '同步中';
    if (status === 'offline') syncStatusEl.textContent = '重连中';
}

function getAdminToken() {
    return (adminTokenEl && adminTokenEl.value ? adminTokenEl.value.trim() : '');
}

function saveAdminTokenToStorage() {
    const token = getAdminToken();
    if (!token) {
        localStorage.removeItem(ADMIN_TOKEN_KEY);
        showToast('已清除本地 Token', 'info');
        return;
    }
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    showToast('Token 已保存到本地', 'success');
}

function loadAdminTokenFromStorage() {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY) || '';
    if (adminTokenEl) {
        adminTokenEl.value = token;
    }
}

function triggerJsonDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function renderImportReport(payload) {
    if (!importReportEl) return;
    if (!payload) {
        importReportEl.textContent = '';
        return;
    }

    const report = payload.report || { overwrittenDishIds: [], addedDishIds: [] };
    const modeText = payload.mode || '-';
    const dryRunText = payload.dryRun ? '是' : '否';
    importReportEl.textContent = `模式: ${modeText} | 预检: ${dryRunText} | 菜品数: ${payload.dishes || 0} | 覆盖: ${report.overwrittenDishIds.length} | 新增: ${report.addedDishIds.length}`;
}

function renderSnapshots(items) {
    if (!snapshotsListEl) return;
    snapshotsListEl.innerHTML = '';

    if (!items || !items.length) {
        const empty = document.createElement('li');
        empty.className = 'empty-row';
        empty.textContent = '暂无快照';
        snapshotsListEl.appendChild(empty);
        return;
    }

    items.forEach((item) => {
        const li = document.createElement('li');
        const info = document.createElement('span');
        info.textContent = `${item.fileName} (${Math.ceil(item.size / 1024)}KB)`;

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'secondary-btn';
        restoreBtn.textContent = '恢复';
        restoreBtn.addEventListener('click', async () => {
            if (!confirm(`确认恢复快照？\n${item.fileName}`)) {
                return;
            }

            try {
                await restoreSnapshotAdmin(getAdminToken(), item.fileName);
                await reloadMenu();
                showToast('恢复成功', 'success');
                await loadSnapshots();
            } catch (err) {
                showToast(`恢复失败：${err.message}`, 'error');
            }
        });

        li.appendChild(info);
        li.appendChild(restoreBtn);
        snapshotsListEl.appendChild(li);
    });
}

async function loadSnapshots() {
    try {
        const result = await getSnapshotsAdmin(getAdminToken());
        renderSnapshots(result.snapshots || []);
    } catch (err) {
        renderSnapshots([]);
        showToast(`快照获取失败：${err.message}`, 'error');
    }
}

async function parseImportFile() {
    const file = importFileEl && importFileEl.files ? importFileEl.files[0] : null;
    if (!file) {
        throw new Error('请选择导入 JSON 文件');
    }

    const text = await file.text();
    try {
        return JSON.parse(text);
    } catch (err) {
        throw new Error('导入文件不是有效 JSON');
    }
}

async function handleImport(dryRun) {
    const token = getAdminToken();
    if (!token) {
        throw new Error('请先输入管理员 Token');
    }

    const payload = await parseImportFile();
    const mode = (importModeEl && importModeEl.value) ? importModeEl.value : 'replace';
    const result = await importBackupAdmin(token, payload, mode, dryRun);
    renderImportReport(result);
    return result;
}

function setupAdminPanel() {
    loadAdminTokenFromStorage();
    renderImportReport(null);

    if (saveTokenBtnEl) {
        saveTokenBtnEl.addEventListener('click', saveAdminTokenToStorage);
    }

    if (exportBackupBtnEl) {
        exportBackupBtnEl.addEventListener('click', async () => {
            try {
                const token = getAdminToken();
                if (!token) throw new Error('请先输入管理员 Token');
                const { blob, fileName } = await downloadBackupAdmin(token);
                triggerJsonDownload(blob, fileName);
                showToast('备份下载已开始', 'success');
            } catch (err) {
                showToast(`导出失败：${err.message}`, 'error');
            }
        });
    }

    if (dryRunImportBtnEl) {
        dryRunImportBtnEl.addEventListener('click', async () => {
            try {
                const result = await handleImport(true);
                showToast(`预检通过，覆盖 ${result.report?.overwrittenDishIds?.length || 0} 项`, 'info');
            } catch (err) {
                showToast(`预检失败：${err.message}`, 'error');
            }
        });
    }

    if (importNowBtnEl) {
        importNowBtnEl.addEventListener('click', async () => {
            if (!confirm('确认执行导入？该操作会修改当前数据。')) {
                return;
            }

            try {
                const result = await handleImport(false);
                await reloadMenu();
                await loadSnapshots();
                showToast(`导入成功，快照: ${result.snapshot || '已创建'}`, 'success');
            } catch (err) {
                showToast(`导入失败：${err.message}`, 'error');
            }
        });
    }

    if (loadSnapshotsBtnEl) {
        loadSnapshotsBtnEl.addEventListener('click', loadSnapshots);
    }
}

function renderCategories(menu) {
    const categories = Array.from(new Set(menu.map((item) => item.category || '未分类')));

    const currentValue = categoryFilterEl.value || 'all';
    categoryFilterEl.innerHTML = '<option value="all">全部</option>';

    categories.forEach((category) => {
        const option = document.createElement('option');
        option.value = category;
        option.textContent = category;
        categoryFilterEl.appendChild(option);
    });

    categoryFilterEl.value = categories.includes(currentValue) ? currentValue : 'all';

    if (categoryManageSelectEl) {
        const selected = categoryManageSelectEl.value || '';
        categoryManageSelectEl.innerHTML = '<option value="">选择分类</option>';
        categories.forEach((category) => {
            const option = document.createElement('option');
            option.value = category;
            option.textContent = category;
            categoryManageSelectEl.appendChild(option);
        });
        categoryManageSelectEl.value = categories.includes(selected) ? selected : '';
    }
}

function renderMenu(menu) {
    menuListEl.innerHTML = '';

    if (!menu.length) {
        const empty = document.createElement('li');
        empty.className = 'empty-row';
        empty.textContent = '暂无菜品';
        menuListEl.appendChild(empty);
        return;
    }

    menu.forEach((dish) => {
        const li = document.createElement('li');
        li.className = 'menu-item';

        const info = document.createElement('div');
        info.className = 'dish-info';
        const title = document.createElement('strong');
        title.textContent = dish.name || '未命名菜品';
        const categoryTag = document.createElement('span');
        categoryTag.className = 'dish-category';
        categoryTag.textContent = dish.category || '未分类';
        info.appendChild(title);
        info.appendChild(categoryTag);

        if (dish.img) {
            const thumb = document.createElement('img');
            thumb.src = dish.img;
            thumb.alt = dish.name;
            thumb.className = 'dish-thumb';
            info.appendChild(thumb);
        }

        const actions = document.createElement('div');
        actions.className = 'actions';

        const addBtn = document.createElement('button');
        addBtn.className = 'order-btn';
        addBtn.textContent = '点餐';
        addBtn.addEventListener('click', () => addToOrder(dish.id));

        const detailBtn = document.createElement('button');
        detailBtn.textContent = '详情';
        detailBtn.className = 'detail-btn';
        detailBtn.addEventListener('click', () => {
            window.location.href = `detail.html?id=${dish.id}`;
        });

        const editBtn = document.createElement('button');
        editBtn.className = 'edit-btn';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', () => openEditModal(dish));

        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'delete-btn';
        deleteBtn.textContent = '删除';
        deleteBtn.addEventListener('click', () => openDeleteModal(dish));

        const favoriteBtn = document.createElement('button');
        favoriteBtn.className = 'secondary-btn favorite-btn';
        favoriteBtn.textContent = favoriteDishIds.has(dish.id) ? '已收藏' : '收藏';
        favoriteBtn.addEventListener('click', () => toggleFavoriteDish(dish.id));

        actions.appendChild(addBtn);
        actions.appendChild(detailBtn);
        actions.appendChild(editBtn);
        actions.appendChild(deleteBtn);
        actions.appendChild(favoriteBtn);

        li.appendChild(info);
        li.appendChild(actions);
        menuListEl.appendChild(li);
    });
}

function renderFavoriteList() {
    if (!favoriteListEl) return;
    favoriteListEl.innerHTML = '';

    const favorites = allMenu.filter((item) => favoriteDishIds.has(Number(item.id)));
    if (!favorites.length) {
        const empty = document.createElement('li');
        empty.className = 'empty-row';
        empty.textContent = '还没有收藏菜品';
        favoriteListEl.appendChild(empty);
        return;
    }

    favorites.forEach((dish) => {
        const li = document.createElement('li');

        const info = document.createElement('div');
        info.className = 'dish-info';
        const title = document.createElement('strong');
        title.textContent = dish.name || '未命名菜品';
        const categoryTag = document.createElement('span');
        categoryTag.className = 'dish-category';
        categoryTag.textContent = dish.category || '未分类';
        info.appendChild(title);
        info.appendChild(categoryTag);

        const actions = document.createElement('div');
        actions.className = 'actions';

        const detailBtn = document.createElement('button');
        detailBtn.type = 'button';
        detailBtn.className = 'detail-btn';
        detailBtn.textContent = '详情';
        detailBtn.addEventListener('click', () => {
            window.location.href = `detail.html?id=${dish.id}`;
        });

        const addOrderBtn = document.createElement('button');
        addOrderBtn.type = 'button';
        addOrderBtn.className = 'order-btn';
        addOrderBtn.textContent = '点一份';
        addOrderBtn.addEventListener('click', () => addToOrder(dish.id));

        const unFavoriteBtn = document.createElement('button');
        unFavoriteBtn.type = 'button';
        unFavoriteBtn.className = 'secondary-btn';
        unFavoriteBtn.textContent = '取消收藏';
        unFavoriteBtn.addEventListener('click', () => toggleFavoriteDish(dish.id));

        actions.appendChild(detailBtn);
        actions.appendChild(addOrderBtn);
        actions.appendChild(unFavoriteBtn);
        li.appendChild(info);
        li.appendChild(actions);
        favoriteListEl.appendChild(li);
    });
}

function addToOrder(dishId) {
    const dish = allMenu.find((item) => item.id === dishId);
    if (!dish) return;

    orderItems.push(dish);
    renderOrder();
    showToast(`已添加: ${dish.name}`, 'success');
}

function removeOrderItem(index) {
    orderItems.splice(index, 1);
    renderOrder();
}

function renderOrder() {
    orderListEl.innerHTML = '';
    orderCountEl.textContent = `已点 ${orderItems.length} 项`;
    clearOrderBtnEl.disabled = orderItems.length === 0;
    if (checkoutBtnEl) {
        checkoutBtnEl.disabled = orderItems.length === 0;
    }

    if (!orderItems.length) {
        const empty = document.createElement('li');
        empty.className = 'empty-row';
        empty.textContent = '还没有点餐，先从上面选一道吧';
        orderListEl.appendChild(empty);
        return;
    }

    orderItems.forEach((item, index) => {
        const li = document.createElement('li');
        const left = document.createElement('span');
        left.textContent = `${index + 1}. ${item.name}`;

        const right = document.createElement('div');
        right.className = 'order-actions';
        const categoryTag = document.createElement('span');
        categoryTag.className = 'dish-category';
        categoryTag.textContent = item.category || '未分类';
        right.appendChild(categoryTag);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-btn';
        removeBtn.textContent = '移除';
        removeBtn.addEventListener('click', () => removeOrderItem(index));

        right.appendChild(removeBtn);
        li.appendChild(left);
        li.appendChild(right);
        orderListEl.appendChild(li);
    });
}

function goToCheckoutPage() {
    if (!ensureLoggedIn('下单')) {
        return;
    }

    if (!orderItems.length) {
        showToast('请先添加菜品再下单', 'info');
        return;
    }

    const payload = orderItems.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category || '未分类'
    }));
    sessionStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify(payload));
    window.location.href = 'order.html';
}

function closeOrderNoticeModal() {
    if (orderNoticeModalEl) {
        orderNoticeModalEl.hidden = true;
    }
}

function openOrderNoticeModal(text) {
    if (!orderNoticeModalEl) return;
    if (orderNoticeTextEl) {
        orderNoticeTextEl.textContent = text || '有人提交了新订单';
    }
    orderNoticeModalEl.hidden = false;
}

function setupOrderNoticeModal() {
    if (!orderNoticeModalEl) return;

    if (orderNoticeCloseBtnEl) {
        orderNoticeCloseBtnEl.addEventListener('click', closeOrderNoticeModal);
    }

    if (orderNoticeViewHistoryBtnEl) {
        orderNoticeViewHistoryBtnEl.addEventListener('click', () => {
            closeOrderNoticeModal();
            window.location.href = 'history.html';
        });
    }

    orderNoticeModalEl.addEventListener('click', (event) => {
        if (event.target === orderNoticeModalEl) {
            closeOrderNoticeModal();
        }
    });
}

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('图片读取失败'));
        reader.readAsDataURL(file);
    });
}

function validateImageFile(file) {
    if (!file) return true;
    if (!file.type.startsWith('image/')) {
        showToast('仅支持图片文件', 'error');
        return false;
    }
    if (file.size > MAX_CLIENT_IMAGE_BYTES) {
        showToast('图片过大，请选择 2MB 以内图片', 'error');
        return false;
    }
    return true;
}

function setEditPreview(imgBase64) {
    if (!imgBase64) {
        editImgPreviewEl.innerHTML = '';
        return;
    }

    editImgPreviewEl.innerHTML = `<img src="${imgBase64}" alt="编辑预览" class="preview-image">`;
}

function openEditModal(dish) {
    if (!ensureLoggedIn('编辑')) {
        return;
    }

    editingDish = { ...dish };
    isEditImageCleared = false;
    editDishNameEl.value = dish.name || '';
    editDishCategoryEl.value = dish.category || '未分类';
    editDishIngredientsEl.value = dish.ingredients || '';
    editDishMethodEl.value = dish.method || '';
    editDishImgEl.value = '';
    setEditPreview(dish.img || '');
    editModalEl.hidden = false;
}

function closeEditModal() {
    editingDish = null;
    isEditImageCleared = false;
    editFormEl.reset();
    setEditPreview('');
    editModalEl.hidden = true;
}

async function getImagePayloadFromForm() {
    const file = dishImgEl.files && dishImgEl.files[0];
    if (!file) return '';
    if (!validateImageFile(file)) return null;

    return fileToBase64(file);
}

async function reloadMenu() {
    const maxAttempts = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            setSyncStatus('syncing');
            allMenu = await loadMenu('all');
            renderCategories(allMenu);
            currentMenu = applyMenuFilters(allMenu);
            renderMenu(currentMenu);
            renderFavoriteList();
            setSyncStatus('online');
            return;
        } catch (err) {
            lastError = err;
            const isRateLimited = Number(err && err.status) === 429 || /429|Too many requests/i.test(String(err && err.message));
            const isTimeout = /超时/.test(String(err && err.message));

            if ((isRateLimited || isTimeout) && attempt < maxAttempts) {
                await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
                continue;
            }

            break;
        }
    }

    setSyncStatus('offline');
    menuListEl.innerHTML = `<li>加载菜单失败：${lastError ? lastError.message : '未知错误'}</li>`;
    showToast(`加载失败：${lastError ? lastError.message : '未知错误'}`, 'error');
}

function applyMenuFilters(menu) {
    const selectedCategory = categoryFilterEl ? (categoryFilterEl.value || 'all') : 'all';
    const favoriteOnly = favoriteOnlyToggleEl && favoriteOnlyToggleEl.checked;
    const keyword = (searchInputEl && searchInputEl.value ? searchInputEl.value.trim().toLowerCase() : '');

    let result = selectedCategory === 'all'
        ? [...menu]
        : menu.filter((item) => (item.category || '未分类') === selectedCategory);

    if (favoriteOnly) {
        result = result.filter((item) => favoriteDishIds.has(Number(item.id)));
    }

    if (keyword) {
        result = result.filter((item) => {
            const haystack = [
                item.name || '',
                item.category || '',
                item.ingredients || ''
            ].join(' ').toLowerCase();
            return haystack.includes(keyword);
        });
    }

    return result;
}

async function handleUpdateDish(id, payload) {
    try {
        await updateDish(id, payload);
        await reloadMenu();
        showToast('更新成功', 'success');
    } catch (err) {
        showToast(`更新失败：${err.message}`, 'error');
        throw err;
    }
}

async function handleDeleteDish(id) {
    try {
        await removeDish(id);
        favoriteDishIds.delete(Number(id));
        saveFavoritesToStorage();
        orderItems = orderItems.filter((item) => item.id !== id);
        renderOrder();
        await reloadMenu();
        showToast('删除成功', 'success');
    } catch (err) {
        showToast(`删除失败：${err.message}`, 'error');
    }
}

function openDeleteModal(dish) {
    if (!ensureLoggedIn('编辑')) {
        return;
    }

    deletingDish = dish;
    if (deleteDishNameEl) {
        deleteDishNameEl.textContent = dish && dish.name ? dish.name : '该菜品';
    }
    if (deleteModalEl) {
        deleteModalEl.hidden = false;
    }
}

function closeDeleteModal() {
    deletingDish = null;
    if (deleteModalEl) {
        deleteModalEl.hidden = true;
    }
}

function setupDeleteModal() {
    if (cancelDeleteBtnEl) {
        cancelDeleteBtnEl.addEventListener('click', closeDeleteModal);
    }

    if (confirmDeleteBtnEl) {
        confirmDeleteBtnEl.addEventListener('click', async () => {
            if (!deletingDish || !deletingDish.id) {
                closeDeleteModal();
                return;
            }

            try {
                setSubmitLoading(confirmDeleteBtnEl, '删除中...', true);
                await handleDeleteDish(deletingDish.id);
                closeDeleteModal();
            } catch (err) {
                showToast(`删除失败：${err.message}`, 'error');
            } finally {
                setSubmitLoading(confirmDeleteBtnEl, '删除中...', false);
            }
        });
    }

    if (deleteModalEl) {
        deleteModalEl.addEventListener('click', (event) => {
            if (event.target === deleteModalEl) {
                closeDeleteModal();
            }
        });
    }

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && deleteModalEl && !deleteModalEl.hidden) {
            closeDeleteModal();
        }
    });
}

function setSubmitLoading(button, loadingText, isLoading) {
    if (!button) return;

    if (isLoading) {
        button.dataset.originalText = button.textContent;
        button.textContent = loadingText;
        button.disabled = true;
    } else {
        button.textContent = button.dataset.originalText || button.textContent;
        button.disabled = false;
    }
}

function setupForm() {
    addFormEl.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submitBtn = addFormEl.querySelector('button[type="submit"]');

        if (!ensureLoggedIn('编辑')) {
            return;
        }

        const name = dishNameEl.value.trim();
        const category = dishCategoryEl.value.trim() || '未分类';
        const ingredients = dishIngredientsEl.value.trim();
        const method = dishMethodEl.value.trim();

        if (!name) {
            showToast('请正确填写菜名', 'error');
            return;
        }

        try {
            setSubmitLoading(submitBtn, '提交中...', true);
            const img = await getImagePayloadFromForm();
            if (img === null) {
                return;
            }
            await createDish({ name, price: 0, category, img, ingredients, method });

            addFormEl.reset();
            imgPreviewEl.innerHTML = '';
            await reloadMenu();
            showToast('上新成功', 'success');
        } catch (err) {
            showToast(`新增失败：${err.message}`, 'error');
        } finally {
            setSubmitLoading(submitBtn, '提交中...', false);
        }
    });

    dishImgEl.addEventListener('change', async () => {
        const file = dishImgEl.files && dishImgEl.files[0];
        if (!file) {
            imgPreviewEl.innerHTML = '';
            return;
        }

        if (!validateImageFile(file)) {
            dishImgEl.value = '';
            imgPreviewEl.innerHTML = '';
            return;
        }

        try {
            const base64 = await fileToBase64(file);
            imgPreviewEl.innerHTML = `<img src="${base64}" alt="预览" class="preview-image">`;
        } catch (err) {
            imgPreviewEl.textContent = err.message;
        }
    });
}

function setupEditModal() {
    cancelEditBtnEl.addEventListener('click', closeEditModal);
    clearEditImgBtnEl.addEventListener('click', () => {
        if (!editingDish) return;
        isEditImageCleared = true;
        editDishImgEl.value = '';
        setEditPreview('');
    });

    editModalEl.addEventListener('click', (event) => {
        if (event.target === editModalEl) {
            closeEditModal();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !editModalEl.hidden) {
            closeEditModal();
        }
    });

    editDishImgEl.addEventListener('change', async () => {
        const file = editDishImgEl.files && editDishImgEl.files[0];
        if (!file) {
            setEditPreview(editingDish && editingDish.img && !isEditImageCleared ? editingDish.img : '');
            return;
        }

        if (!validateImageFile(file)) {
            editDishImgEl.value = '';
            setEditPreview(editingDish && editingDish.img && !isEditImageCleared ? editingDish.img : '');
            return;
        }

        try {
            isEditImageCleared = false;
            const base64 = await fileToBase64(file);
            setEditPreview(base64);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    editFormEl.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submitBtn = editFormEl.querySelector('button[type="submit"]');

        if (!editingDish) {
            return;
        }

        const name = editDishNameEl.value.trim();
        const category = editDishCategoryEl.value.trim() || '未分类';
        const ingredients = editDishIngredientsEl.value.trim();
        const method = editDishMethodEl.value.trim();
        const selectedImage = editDishImgEl.files && editDishImgEl.files[0];

        if (!name) {
            showToast('请填写菜名', 'error');
            return;
        }

        try {
            setSubmitLoading(submitBtn, '保存中...', true);
            if (selectedImage && !validateImageFile(selectedImage)) {
                return;
            }
            const img = selectedImage
                ? await fileToBase64(selectedImage)
                : (isEditImageCleared ? '' : (editingDish.img || ''));

            await handleUpdateDish(editingDish.id, {
                name,
                category,
                price: Number(editingDish.price) || 0,
                img,
                ingredients,
                method
            });

            closeEditModal();
        } catch (err) {
            showToast(`更新失败：${err.message}`, 'error');
        } finally {
            setSubmitLoading(submitBtn, '保存中...', false);
        }
    });
}

function setupOrderActions() {
    clearOrderBtnEl.addEventListener('click', () => {
        if (!orderItems.length) return;
        orderItems = [];
        renderOrder();
        showToast('已清空', 'info');
    });

    if (checkoutBtnEl) {
        checkoutBtnEl.addEventListener('click', goToCheckoutPage);
    }

    if (goHistoryBtnEl) {
        goHistoryBtnEl.addEventListener('click', () => {
            if (!ensureLoggedIn('查看历史记录')) {
                return;
            }
            window.location.href = 'history.html';
        });
    }

    if (goMyOrdersBtnEl) {
        goMyOrdersBtnEl.addEventListener('click', () => {
            if (!ensureLoggedIn('查看我的订单')) {
                return;
            }
            window.location.href = 'my-orders.html';
        });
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

    if (goChangePasswordBtnEl) {
        goChangePasswordBtnEl.addEventListener('click', () => {
            window.location.href = 'change-password.html';
        });
    }

    if (goChangeUsernameBtnEl) {
        goChangeUsernameBtnEl.addEventListener('click', () => {
            window.location.href = 'change-username.html';
        });
    }

    if (goAdminRegisterBtnEl) {
        goAdminRegisterBtnEl.addEventListener('click', () => {
            window.location.href = 'admin-register.html';
        });
    }

    if (logoutBtnEl) {
        logoutBtnEl.addEventListener('click', async () => {
            try {
                await logoutUser();
            } catch (err) {
                // Local cleanup still proceeds even if network fails.
            }
            clearAuthSession();
            refreshAuthBar();
            showToast('已退出登录', 'info');
        });
    }
}

function setupCategoryFilter() {
    categoryFilterEl.addEventListener('change', async () => {
        await reloadMenu();
    });

    if (searchInputEl) {
        searchInputEl.addEventListener('input', async () => {
            await reloadMenu();
        });
    }

    if (favoriteOnlyToggleEl) {
        favoriteOnlyToggleEl.addEventListener('change', async () => {
            await reloadMenu();
        });
    }
}

function setupCategoryManager() {
    if (!categoryManageSelectEl || !renameCategoryBtnEl || !deleteCategoryBtnEl) {
        return;
    }

    renameCategoryBtnEl.addEventListener('click', async () => {
        if (!ensureLoggedIn('编辑分类')) {
            return;
        }

        const oldCategory = (categoryManageSelectEl.value || '').trim();
        const newCategory = (newCategoryNameInputEl && newCategoryNameInputEl.value ? newCategoryNameInputEl.value.trim() : '');

        if (!oldCategory) {
            showToast('请先选择要修改的分类', 'error');
            return;
        }

        if (!newCategory) {
            showToast('请输入新的分类名', 'error');
            return;
        }

        try {
            await renameCategory(oldCategory, newCategory);
            if (newCategoryNameInputEl) {
                newCategoryNameInputEl.value = '';
            }
            await reloadMenu();
            showToast('分类修改成功', 'success');
        } catch (err) {
            showToast(`分类修改失败：${err.message}`, 'error');
        }
    });

    deleteCategoryBtnEl.addEventListener('click', async () => {
        if (!ensureLoggedIn('编辑分类')) {
            return;
        }

        const categoryName = (categoryManageSelectEl.value || '').trim();
        if (!categoryName) {
            showToast('请先选择要删除的分类', 'error');
            return;
        }

        if (!confirm(`确认删除分类【${categoryName}】吗？\n该分类下菜品将移动到【未分类】。`)) {
            return;
        }

        try {
            await deleteCategory(categoryName);
            await reloadMenu();
            showToast('分类删除成功', 'success');
        } catch (err) {
            showToast(`分类删除失败：${err.message}`, 'error');
        }
    });
}

function setupRealtimeSync() {
    if (typeof EventSource === 'undefined') {
        setSyncStatus('offline');
        return;
    }

    const streamUrl = getRealtimeStreamUrl();
    const source = new EventSource(streamUrl);

    source.onopen = () => {
        setSyncStatus('online');
    };

    source.addEventListener('connected', () => {
        setSyncStatus('online');
    });

    source.addEventListener('dishes.changed', async () => {
        setSyncStatus('syncing');
        if (realtimeRefreshTimer) {
            clearTimeout(realtimeRefreshTimer);
        }

        realtimeRefreshTimer = setTimeout(async () => {
            await reloadMenu();
            realtimeRefreshTimer = null;
        }, 200);
    });

    source.addEventListener('orders.changed', (event) => {
        let payload = null;
        try {
            payload = JSON.parse(event.data || '{}');
        } catch (err) {
            payload = {};
        }

        if (!payload || payload.action !== 'checkout') {
            return;
        }

        const actor = payload && payload.createdBy ? payload.createdBy : null;
        const currentUser = getAuthUser();

        if (!actor || !currentUser) {
            return;
        }

        const isAdmin = String(currentUser.role || '').toLowerCase() === 'admin';
        if (!isAdmin) {
            return;
        }

        if (Number(actor.id) === Number(currentUser.id)) {
            return;
        }

        const count = Number(payload.itemCount) || 0;
        const countText = count > 0 ? `，共 ${count} 项` : '';
        openOrderNoticeModal(`${actor.username} 刚刚下单了${countText}`);
    });

    source.onerror = () => {
        setSyncStatus('offline');
    };
}

async function init() {
    setSyncStatus('connecting');
    await syncAuthSession();
    setupDetailsSummaryArrows();
    setupModuleCollapse();
    loadFavoritesFromStorage();
    setupLayoutBuilder();
    setupForm();
    setupEditModal();
    setupDeleteModal();
    setupAuthActions();
    setupCategoryFilter();
    setupCategoryManager();
    setupOrderActions();
    setupOrderNoticeModal();
    setupAdminPanel();
    setupRealtimeSync();
    renderOrder();
    await reloadMenu();
}

init();
