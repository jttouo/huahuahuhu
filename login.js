const loginFormEl = document.getElementById('loginForm');
const loginUsernameEl = document.getElementById('loginUsername');
const loginPasswordEl = document.getElementById('loginPassword');
const loginMessageEl = document.getElementById('loginMessage');
const goRegisterBtnEl = document.getElementById('goRegisterBtn');
const backMenuBtnEl = document.getElementById('backMenuBtn');

(async () => {
    const session = await syncAuthSession();
    if (session.ok) {
        window.location.href = 'menu.html';
    }
})();

loginFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = loginUsernameEl.value.trim();
    const password = loginPasswordEl.value.trim();

    if (!username || !password) {
        loginMessageEl.textContent = '请输入用户名和密码';
        return;
    }

    try {
        await loginUser({ username, password });
        loginMessageEl.textContent = '登录成功，正在跳转...';
        setTimeout(() => {
            window.location.href = 'menu.html';
        }, 200);
    } catch (err) {
        loginMessageEl.textContent = `登录失败：${err.message}`;
    }
});

goRegisterBtnEl.addEventListener('click', () => {
    window.location.href = 'register.html';
});

backMenuBtnEl.addEventListener('click', () => {
    window.location.href = 'menu.html';
});