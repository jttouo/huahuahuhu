const params = new URLSearchParams(window.location.search);
const id = Number(params.get('id'));
const detailBox = document.getElementById('detailBox');

function appendMetaRow(label, value) {
    const row = document.createElement('p');
    row.className = 'detail-meta-row';

    const strong = document.createElement('strong');
    strong.textContent = `${label}：`;

    row.appendChild(strong);
    row.appendChild(document.createTextNode(value));
    detailBox.appendChild(row);
}

function splitLines(value) {
    return String(value || '')
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean);
}

function appendModule(title, lines, ordered) {
    const section = document.createElement('section');
    section.className = 'detail-module';

    const heading = document.createElement('h3');
    heading.textContent = title;
    section.appendChild(heading);

    if (!lines.length) {
        const empty = document.createElement('p');
        empty.className = 'muted-text';
        empty.textContent = '暂未填写';
        section.appendChild(empty);
    } else {
        const list = document.createElement(ordered ? 'ol' : 'ul');
        list.className = 'detail-list';
        lines.forEach((line) => {
            const li = document.createElement('li');
            li.textContent = line;
            list.appendChild(li);
        });
        section.appendChild(list);
    }

    detailBox.appendChild(section);
}

async function initDetail() {
    if (!Number.isFinite(id) || id <= 0) {
        detailBox.textContent = '菜品ID无效。';
        return;
    }

    try {
        detailBox.textContent = '加载中...';
        const dish = await getDishById(id);
        detailBox.innerHTML = '';

        if (dish.img) {
            const img = document.createElement('img');
            img.src = dish.img;
            img.alt = dish.name || '菜品图片';
            img.style.width = '120px';
            img.style.height = '120px';
            img.style.objectFit = 'cover';
            img.style.borderRadius = '8px';
            img.style.display = 'block';
            img.style.marginBottom = '12px';
            detailBox.appendChild(img);
        }

        appendMetaRow('名称', dish.name || '未命名');
        appendMetaRow('分类', dish.category || '未分类');

        appendModule('原料', splitLines(dish.ingredients), false);
        appendModule('做法', splitLines(dish.method), true);
    } catch (err) {
        detailBox.textContent = `加载失败：${err.message}`;
    }
}

initDetail();
