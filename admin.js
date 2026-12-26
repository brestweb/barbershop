// Web API Key из настроек проекта Firebase (не секрет)
const FIREBASE_API_KEY = 'AIzaSyCmpCy4sIFOy0fH0NZwa_feo2O2bHqcTTE';
// Тот же URL, что и в script.js
const FIREBASE_URL = 'https://barbershop-eb185-default-rtdb.europe-west1.firebasedatabase.app';

// Имена и услуги должны совпадать с script.js
const MASTERS = ['Артём', 'Максим', 'Илья'];
const SERVICES = ['Мужская стрижка', 'Стрижка машинкой', 'Детская стрижка', 'Моделирование бороды',
    'Королевское бритье', 'Стрижка + борода', 'Комплекс «Отец и сын»'];
const DEFAULT_DAY = ['10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00', '20:30'];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = (shift = 0) => new Date(Date.now() + 3 * 3600000 + shift * 86400000).toISOString().slice(0, 10);
let bookings = {};
let schedule = {};

let session = JSON.parse(localStorage.getItem('session') || 'null');

function saveSession(idToken, refreshToken, seconds) {
    session = { idToken, refreshToken, expires: Date.now() + (seconds - 60) * 1000 };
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

async function getToken(force = false) {
    if (!session) throw new Error('Войдите заново');
    if (!force && Date.now() < session.expires) return session.idToken;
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

async function api(path, options = {}) {
    const auth = encodeURIComponent(await getToken());
    const response = await fetch(`${FIREBASE_URL}/${path}.json?auth=${auth}`, { cache: 'no-store', ...options });
    if (response.status === 401 || response.status === 403) {
        throw new Error('База отклонила запрос: время уже занято или нет прав');
    }
    if (!response.ok) throw new Error('Ошибка базы: ' + response.status);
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

async function load() {
    if (!FIREBASE_URL.startsWith('https://')) throw new Error('Вставьте FIREBASE_URL в admin.js');
    let busy;
    [bookings, schedule, busy] = (await Promise.all(['bookings', 'schedule', 'busy'].map(p => api(p))))
        .map(x => x || {});
    // Старые записи без отметки о занятости: добавляем её
    for (const b of Object.values(bookings)) {
        if (b.type === 'booking' && b.date >= day() && !busy[slotKey(b)]) {
            await api('busy/' + encodeURIComponent(slotKey(b)), { method: 'PUT', body: JSON.stringify(slotOf(b)) });
            busy[slotKey(b)] = slotOf(b);
        }
    }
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

const options = list => list.map(x => `<option>${x}</option>`).join('');
['mMaster', 'pMaster'].forEach(id => { $(id).innerHTML = options(MASTERS); });
$('filter').innerHTML += options(MASTERS);
$('mService').innerHTML = options(SERVICES);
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
    if (el.id === 'tabList' || el.id === 'tabPlan') {
        const list = el.id === 'tabList';
        $('list').hidden = !list;
        $('plan').hidden = list;
        $('tabList').classList.toggle('on', list);
        $('tabPlan').classList.toggle('on', !list);
        run(load);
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

// Тихий вход по сохранённому токену
if (session) {
    getToken(true).then(enter, error => {
        if (session) enter(); // нет сети: покажем панель с сообщением об ошибке
    });
} else {
    $('login').hidden = false;
}