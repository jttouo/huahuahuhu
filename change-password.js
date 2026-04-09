const changePasswordFormEl = document.getElementById('changePasswordForm');
const currentPasswordEl = document.getElementById('currentPassword');
const newPasswordEl = document.getElementById('newPassword');
const changePasswordMessageEl = document.getElementById('changePasswordMessage');
const backMenuBtnEl = document.getElementById('backMenuBtn');
const goLoginBtnEl = document.getElementById('goLoginBtn');

(async () => {
    const session = await syncAuthSession();
    if (!session.ok) {
        window.location.href = 'login.html';
    }
})();

changePasswordFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();

    const currentPassword = currentPasswordEl.value.trim();
    const newPassword = newPasswordEl.value.trim();

    if (!currentPassword || !newPassword) {
        changePasswordMessageEl.textContent = '请填写当前密码和新密码';
        return;
    }

    try {
        const result = await changePassword({ currentPassword, newPassword });
        clearAuthSession();
        changePasswordMessageEl.textContent = (result && result.message) ? result.message : '密码修改成功，请重新登录';
        setTimeout(() => {
            window.location.href = 'login.html';
        }, 400);
    } catch (err) {
        changePasswordMessageEl.textContent = `修改失败：${err.message}`;
    }
});

backMenuBtnEl.addEventListener('click', () => {
    window.location.href = 'menu.html';
});

goLoginBtnEl.addEventListener('click', () => {
    window.location.href = 'login.html';
});
