const changeUsernameFormEl = document.getElementById('changeUsernameForm');
const newUsernameEl = document.getElementById('newUsername');
const changeUsernameMessageEl = document.getElementById('changeUsernameMessage');
const backMenuBtnEl = document.getElementById('backMenuBtn');

(async () => {
    const session = await syncAuthSession();
    if (!session.ok) {
        window.location.href = 'login.html';
        return;
    }

    const user = session.user || getAuthUser();
    if (user && user.username && newUsernameEl) {
        newUsernameEl.value = user.username;
    }
})();

changeUsernameFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();

    const newUsername = newUsernameEl.value.trim();
    if (!newUsername) {
        changeUsernameMessageEl.textContent = '请输入新用户名';
        return;
    }

    try {
        const result = await changeUsername({ newUsername });
        changeUsernameMessageEl.textContent = `修改成功，当前用户名：${result.user.username}`;
        setTimeout(() => {
            window.location.href = 'menu.html';
        }, 300);
    } catch (err) {
        changeUsernameMessageEl.textContent = `修改失败：${err.message}`;
    }
});

backMenuBtnEl.addEventListener('click', () => {
    window.location.href = 'menu.html';
});
