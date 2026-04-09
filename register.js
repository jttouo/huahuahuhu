const registerFormEl = document.getElementById('registerForm');
const registerUsernameEl = document.getElementById('registerUsername');
const registerPasswordEl = document.getElementById('registerPassword');
const registerMessageEl = document.getElementById('registerMessage');
const goLoginBtnEl = document.getElementById('goLoginBtn');
const backMenuBtnEl = document.getElementById('backMenuBtn');

(async () => {
    const session = await syncAuthSession();
    if (session.ok) {
        window.location.href = 'menu.html';
    }
})();

registerFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = registerUsernameEl.value.trim();
    const password = registerPasswordEl.value.trim();

    if (!username || !password) {
        registerMessageEl.textContent = '请输入用户名和密码';
        return;
    }

    try {
        await registerUser({ username, password });
        registerMessageEl.textContent = '注册成功，请前往登录';
    } catch (err) {
        registerMessageEl.textContent = `注册失败：${err.message}`;
    }
});

goLoginBtnEl.addEventListener('click', () => {
    window.location.href = 'login.html';
});

backMenuBtnEl.addEventListener('click', () => {
    window.location.href = 'menu.html';
});