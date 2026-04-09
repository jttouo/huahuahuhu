const adminRegisterFormEl = document.getElementById('adminRegisterForm');
const adminUsernameEl = document.getElementById('adminUsername');
const adminPasswordEl = document.getElementById('adminPassword');
const adminRegisterMessageEl = document.getElementById('adminRegisterMessage');
const backMenuBtnEl = document.getElementById('backMenuBtn');

(async () => {
    const session = await syncAuthSession();
    const user = session && session.user ? session.user : getAuthUser();
    const isAdmin = Boolean(user && String(user.role || '').toLowerCase() === 'admin');

    if (!session.ok) {
        window.location.href = 'login.html';
        return;
    }

    if (!isAdmin) {
        adminRegisterMessageEl.textContent = '仅管理员可访问该页面';
        setTimeout(() => {
            window.location.href = 'menu.html';
        }, 500);
    }
})();

adminRegisterFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();

    const username = adminUsernameEl.value.trim();
    const password = adminPasswordEl.value.trim();

    if (!username || !password) {
        adminRegisterMessageEl.textContent = '请输入用户名和密码';
        return;
    }

    try {
        const result = await registerAdminUser({ username, password });
        const roleText = result && result.user && result.user.role ? result.user.role : 'admin';
        adminRegisterMessageEl.textContent = `创建成功：${result.user.username}（${roleText}）`;
        adminRegisterFormEl.reset();
    } catch (err) {
        adminRegisterMessageEl.textContent = `创建失败：${err.message}`;
    }
});

backMenuBtnEl.addEventListener('click', () => {
    window.location.href = 'menu.html';
});
