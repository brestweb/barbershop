// Web API Key из настроек проекта Firebase (не секрет)
const FIREBASE_API_KEY = 'AIzaSyCmpCy4s1FDy0FHDN2Ws_feo2O2bHqdTTE';
// Тот же URL, что и в script.js
const FIREBASE_URL = 'https://barbershop-eb185-default-rtdb.europe-west1.firebasedatabase.app';
// Стандартный каталог: показывается, пока в базе пусто
const DEFAULT_CATALOG = {
    masters: [
        { name: 'Артём', role: 'Top Barber, стаж 8 лет. Фейды и сложные переходы', photo: '', instagram: 'https://instagram.com/' },
        { name: 'Максим', role: 'Senior Barber, стаж 5 лет. Борода и королевское бритье', photo: '', instagram: 'https://instagram.com/' },
        { name: 'Илья', role: 'Barber, стаж 2 года. Кропы и классика', photo: '', instagram: 'https://instagram.com/' }
    ],
    services: [
        ['Стрижки', 'Мужская стрижка', 45], ['Стрижки', 'Стрижка машинкой', 25], ['Стрижки', 'Детская стрижка', 35],
        ['Борода и бритье', 'Моделирование бороды', 35], ['Борода и бритье', 'Королевское бритье', 40],
        ['Комплексы', 'Стрижка + борода', 70], ['Комплексы', 'Комплекс «Отец и сын»', 70]
    ].map(([category, name, price]) => ({ category, name, price, duration: '' }))
};
let catalog = DEFAULT_CATALOG;
const DEFAULT_DAY = ['10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00', '20:30'];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// Дата устройства в формате YYYY-MM-DD (без перевода в UTC)
const pad = n => String(n).padStart(2, '0');
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (shift = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + shift);
    return localDate(d);
};
let bookings = {};
let schedule = {};

let session = JSON.parse(localStorage.getItem('session') || 'null');

function saveSession(idToken, refreshToken, seconds) {
    // Обновляем через 50 минут, не дожидаясь конца часового срока
    session = { idToken, refreshToken, expires: Date.now() + Math.min(seconds - 60, 3000) * 1000 };
    session.v = 2;
    localStorage.setItem('session', JSON.stringify(session));
}

function logout() {
    session = null;
    localStorage.removeItem('session');
    bookings = {};
    $('cards').innerHTML = '';
    $('app').hidden = true;
    $('login').hidden = false;
}

let refreshing = null;

async function getToken(force = false) {
    if (!session?.refreshToken) {
        logout();
        throw new Error('Войдите заново');
    }
    if (!force && session.v === 2 && session.idToken && Date.now() < session.expires) return session.idToken;
    // Параллельные запросы ждут одно общее обновление
    refreshing ||= renewToken().finally(() => { refreshing = null; });
    return refreshing;
}

async function renewToken() {
    const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_API_KEY}`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken })
    });
    const result = await response.json();
    if (!response.ok) {
        // 400: токен отозван; при сбое сети вход не сбрасываем
        if (response.status === 400) logout();
        throw new Error('Не удалось обновить вход');
    }
    saveSession(result.id_token, result.refresh_token, Number(result.expires_in));
    return session.idToken;
}

// UID из токена: именно он должен стоять в правилах базы
function tokenUid() {
    try {
        return JSON.parse(atob(session.idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).user_id;
    } catch {
        return 'неизвестен';
    }
}

async function api(path, options = {}) {
    const request = async force => {
        const auth = encodeURIComponent(await getToken(force));
        return fetch(`${FIREBASE_URL}/${path}.json?auth=${auth}`, { cache: 'no-store', ...options });
    };
    let response = await request(false);
    // Токен мог стать недействительным раньше срока: обновляем и повторяем один раз
    if (response.status === 401 || response.status === 403) response = await request(true);
    if (!response.ok) {
        const details = (await response.json().catch(() => null))?.error || response.status;
        const hint = response.status === 401 || response.status === 403
            ? `. Проверьте, что правила опубликованы и в них указан UID ${tokenUid()}. При записи клиента: возможно, время уже занято`
            : '';
        throw new Error(`Ошибка базы (${path || 'запись'}): ${details}${hint}`);
    }
    return response.json();
}

const slotKey = b => `${b.master}_${b.date}_${b.time.replace(':', '-')}`;
const slotOf = b => ({ master: b.master, date: b.date, time: b.time });

// Показывает ошибку вместо тихого сбоя
async function run(task, success = '') {
    $('message').textContent = 'Подождите…';
    try {
        await task();
        $('message').textContent = success;
    } catch (error) {
        $('message').textContent = error.message;
    }
}

// Читает свежий каталог, меняет и сохраняет. Пустые списки заполняет стандартными
async function syncCatalog(change) {
    const data = await api('catalog') || {};
    const list = key => {
        const items = Object.values(data[key] || {}).filter(Boolean);
        return items.length ? items : [...DEFAULT_CATALOG[key]];
    };
    const next = { masters: list('masters'), services: list('services') };
    const empty = !data.masters || !data.services;
    if (change) change(next);
    if (change || empty) await api('catalog', { method: 'PUT', body: JSON.stringify(next) });
    catalog = next;
    renderCatalog();
}

function renderCatalog() {
    const names = catalog.masters.map(m => m.name);
    const fill = (id, list, first = '') => {
        const chosen = $(id).value;
        $(id).innerHTML = first + list.map(x => `<option>${esc(x)}</option>`).join('');
        if (list.includes(chosen)) $(id).value = chosen;
    };
    fill('mMaster', names);
    fill('pMaster', names);
    fill('filter', names, '<option value="">Все мастера</option>');
    fill('mService', catalog.services.map(x => x.name));
    $('categories').innerHTML = [...new Set(catalog.services.map(x => x.category))]
        .map(c => `<option value="${esc(c)}">`).join('');
    $('masterList').innerHTML = catalog.masters.map(m => `<div class="card">
    <b>${esc(m.name)}</b><br>${esc(m.role)}<br>
    <button data-delmaster="${esc(m.name)}">Удалить</button></div>`).join('');
    $('serviceList').innerHTML = catalog.services.map(x => `<div class="card">
    <b>${esc(x.name)}</b><br><small>${esc(x.category)}${x.duration ? ', ' + esc(x.duration) + ' мин' : ''}</small>
    <div class="row"><input type="number" min="0" step="any" value="${esc(x.price)}" aria-label="Цена, BYN">
    <button data-price="${esc(x.name)}">Сохранить</button>
    <button data-delservice="${esc(x.name)}">Удалить</button></div></div>`).join('');
}

// Удаляет прошедшие записи и окна одним запросом. Время берётся с устройства
async function cleanup(busy) {
    const d = new Date();
    const now = `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const past = (date, time) => /^\d{4}-\d\d-\d\d$/.test(date) && `${date}T${time}` <= now;
    const changes = {};
    for (const [id, b] of Object.entries(bookings)) {
        if (b.type === 'booking' && past(b.date, b.time)) {
            changes[`bookings/${id}`] = changes[`busy/${id}`] = null;
            delete bookings[id];
        }
    }
    for (const [id, b] of Object.entries(busy)) {
        if (past(b.date, b.time)) {
            changes[`busy/${id}`] = null;
            delete busy[id];
        }
    }
    for (const [master, dates] of Object.entries(schedule)) {
        for (const [date, value] of Object.entries(dates || {})) {
            if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
            const times = Object.values(value || {}).filter(Boolean);
            const left = times.filter(t => !past(date, t));
            if (left.length === times.length) continue;
            changes[`schedule/${master}/${date}`] = left.length ? left : null;
            if (left.length) dates[date] = left;
            else delete dates[date];
        }
    }
    if (Object.keys(changes).length) await api('', { method: 'PATCH', body: JSON.stringify(changes) });
}

async function load() {
    if (!FIREBASE_URL.startsWith('https://')) throw new Error('Вставьте FIREBASE_URL в admin.js');
    let busy;
    [bookings, schedule, busy] = (await Promise.all(['bookings', 'schedule', 'busy'].map(p => api(p))))
        .map(x => x || {});
    await cleanup(busy);
    // Старые записи без отметки о занятости: добавляем её
    for (const b of Object.values(bookings)) {
        if (b.type === 'booking' && b.date >= day() && !busy[slotKey(b)]) {
            await api('busy/' + encodeURIComponent(slotKey(b)), { method: 'PUT', body: JSON.stringify(slotOf(b)) });
            busy[slotKey(b)] = slotOf(b);
        }
    }
    await syncCatalog();
    renderCards();
    renderPlan();
}

function renderCards() {
    const period = $('period').value;
    const items = Object.entries(bookings).filter(([, b]) => {
        if ($('filter').value && b.master !== $('filter').value) return false;
        if (period === 'wait') return b.type === 'wait';
        if (b.type === 'wait') return false;
        if (period === 'future') return b.date >= day();
        return b.date === day(period === 'today' ? 0 : 1);
    }).sort(([, a], [, b]) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    $('cards').innerHTML = items.map(([id, b]) => `<article class="card">
    <b>${b.type === 'wait' ? 'Лист ожидания' : esc(b.time) + ', ' + esc(b.date)}</b><br>
    ${esc(b.name)}<br>
    ${b.phone ? `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a><br>` : ''}
    ${esc(b.service)}, мастер ${esc(b.master)}<br>
    <button data-cancel="${esc(id)}">Отменить запись</button></article>`).join('') || '<p>Записей нет.</p>';
}

const windowsFor = (master, date) =>
    Object.values(schedule[master]?.[date] || {}).filter(Boolean).sort();

function renderPlan() {
    const master = $('pMaster').value;
    const date = $('pDate').value;
    const label = d => new Date(d + 'T12:00Z').toLocaleDateString('ru-RU',
        { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    $('dates').innerHTML = Array.from({ length: 14 }, (_, i) => day(i)).map(d =>
        `<button data-date="${d}" class="${d === date ? 'on' : ''}">${label(d)}<br>
     <small>окон: ${windowsFor(master, d).length}</small></button>`).join('');
    $('dayTitle').textContent = label(date);
    const open = windowsFor(master, date);
    const taken = Object.values(bookings)
        .filter(b => b.master === master && b.date === date).map(b => b.time);
    // Брони показываем, даже если окно уже убрано из графика
    $('windows').innerHTML = [...new Set([...open, ...taken])].sort().map(t => {
        const busy = taken.includes(t);
        const remove = open.includes(t);
        return `<button class="${busy ? 'busy' : ''}" ${remove ? `data-remove="${esc(t)}"` : 'disabled'}>
      ${esc(t)}${remove ? ' ×' : ''}${busy ? '<br><small>Занято клиентом</small>' : ''}</button>`;
    }).join('') || '<p style="grid-column:1/-1">Выходной: окон нет.</p>';
}

// Читает свежий список, меняет его и сразу сохраняет в Firebase
function changeDay(change, success) {
    const master = $('pMaster').value;
    const date = $('pDate').value;
    if (!date || date < day()) return alert('Выберите сегодняшнюю или будущую дату');
    if (changeDay.busy) return;
    changeDay.busy = true;
    run(async () => {
        const path = `schedule/${encodeURIComponent(master)}/${date}`;
        const current = Object.values(await api(path) || {}).filter(Boolean);
        const next = [...new Set(change(current))].sort();
        await api(path, { method: 'PUT', body: JSON.stringify(next) });
        schedule[master] = { ...schedule[master], [date]: next };
        renderPlan();
    }, success).finally(() => { changeDay.busy = false; });
}

function enter() {
    $('login').hidden = true;
    $('app').hidden = false;
    run(async () => {
        await load();
    });
}

renderCatalog();
$('mDate').value = $('mDate').min = $('pDate').value = $('pDate').min = day();

$('login').onsubmit = async event => {
    event.preventDefault();
    $('loginError').textContent = 'Входим…';
    try {
        const response = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: $('email').value.trim(), password: $('password').value, returnSecureToken: true })
        });
        const result = await response.json();
        if (!response.ok) throw new Error();
        saveSession(result.idToken, result.refreshToken, Number(result.expiresIn));
        $('password').value = $('loginError').textContent = '';
        enter();
    } catch {
        $('loginError').textContent = 'Не удалось войти. Проверьте email, пароль, ключ и интернет.';
    }
};
$('period').onchange = $('filter').onchange = renderCards;
$('pMaster').onchange = $('pDate').onchange = renderPlan;

$('manual').onsubmit = event => {
    event.preventDefault();
    const data = {
        type: 'booking',
        master: $('mMaster').value,
        service: $('mService').value,
        date: $('mDate').value,
        time: $('mTime').value,
        name: $('mName').value.trim(),
        phone: $('mPhone').value.replace(/[^\d+]/g, ''),
        createdAt: new Date().toISOString()
    };
    if (!data.time || !data.name) return alert('Укажите имя и свободное время');
    const button = event.submitter;
    button.disabled = true;
    run(async () => {
        const key = slotKey(data);
        await api('', {
            method: 'PATCH',
            body: JSON.stringify({ [`bookings/${key}`]: data, [`busy/${key}`]: slotOf(data) })
        });
        $('mName').value = $('mPhone').value = '';
        await load();
    }, 'Клиент записан').finally(() => { button.disabled = false; });
};

document.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el) return;
    if (el.id === 'logout') return logout();
    const d = el.dataset;
    const tabs = { tabList: 'list', tabPlan: 'plan', tabCatalog: 'catalog' };
    if (tabs[el.id]) {
        Object.entries(tabs).forEach(([button, section]) => {
            $(button).classList.toggle('on', button === el.id);
            $(section).hidden = button !== el.id;
        });
        run(load);
    }
    if (el.id === 'reload') run(load, 'Обновлено');
    if (d.price) {
        const value = el.parentElement.querySelector('input').value;
        if (value === '' || Number(value) < 0) return alert('Укажите цену');
        run(() => syncCatalog(c => {
            c.services = c.services.map(x => x.name === d.price ? { ...x, price: Number(value) } : x);
        }), 'Цена сохранена');
    }
    if (d.delservice && confirm(`Удалить услугу «${d.delservice}»?`)) {
        if (catalog.services.length < 2) return alert('Нужна хотя бы одна услуга');
        run(() => syncCatalog(c => { c.services = c.services.filter(x => x.name !== d.delservice); }), 'Услуга удалена');
    }
    if (d.delmaster) {
        if (catalog.masters.length < 2) return alert('Нужен хотя бы один мастер');
        const count = Object.values(bookings).filter(b => b.master === d.delmaster).length;
        if (!confirm(`Удалить мастера ${d.delmaster}? Его заявок: ${count}, они останутся в списке.`)) return;
        run(() => syncCatalog(c => { c.masters = c.masters.filter(m => m.name !== d.delmaster); }), 'Мастер удалён');
    }
    if (el.id === 'toggle') $('manual').hidden = !$('manual').hidden;
    if (d.cancel && confirm('Отменить эту запись?')) {
        run(async () => {
            // null удаляет анкету и освобождает слот одним запросом
            await api('', {
                method: 'PATCH',
                body: JSON.stringify({ [`bookings/${d.cancel}`]: null, [`busy/${d.cancel}`]: null })
            });
            await load();
        }, 'Запись отменена');
    }
    if (d.date) {
        $('pDate').value = d.date;
        renderPlan();
    }
    if (el.id === 'addTime') {
        const time = $('newTime').value.slice(0, 5);
        if (!time) return alert('Выберите время');
        changeDay(list => [...list, time], 'Окно добавлено: ' + time);
    }
    if (d.remove) changeDay(list => list.filter(t => t !== d.remove), 'Окно удалено');
    if (el.id === 'fill') changeDay(list => [...list, ...DEFAULT_DAY], 'Стандартный день добавлен');
    if (el.id === 'closeDay' && confirm('Убрать все окна на эту дату? Брони клиентов останутся.')) {
        changeDay(() => [], 'День закрыт');
    }
});

function addItem(form, key, item) {
    // Эти знаки запрещены в ключах Firebase
    if (!item.name || /[.#$\[\]\/]/.test(item.name)) return alert('Название без знаков . # $ [ ] /');
    run(async () => {
        await syncCatalog(c => {
            if (c[key].some(x => x.name === item.name)) throw new Error('Такое название уже есть');
            c[key].push(item);
        });
        form.reset();
    }, 'Добавлено');
}
const value = id => $(id).value.trim();
$('addMaster').onsubmit = event => {
    event.preventDefault();
    addItem(event.target, 'masters',
        { name: value('nName'), role: value('nRole'), photo: value('nPhoto'), instagram: value('nInsta') });
};
$('addService').onsubmit = event => {
    event.preventDefault();
    addItem(event.target, 'services', {
        category: value('sCategory'), name: value('sName'),
        price: Number(value('sPrice')), duration: Number(value('sDuration'))
    });
};

// Тихий вход по сохранённому токену
if (session) {
    getToken(true).then(enter, error => {
        if (session) enter(); // нет сети: покажем панель с сообщением об ошибке
    });
} else {
    $('login').hidden = false;
}