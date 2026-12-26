const ADMIN_PIN = '2026';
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

async function api(path, options = {}) {
    const response = await fetch(`${FIREBASE_URL}/${path}.json`, { cache: 'no-store', ...options });
    if (response.status === 412) throw new Error('Это время уже занято');
    if (!response.ok) throw new Error('Ошибка базы: ' + response.status);
    return response.json();
}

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
    [bookings, schedule] = (await Promise.all([api('bookings'), api('schedule')])).map(x => x || {});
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

$('login').onsubmit = event => {
    event.preventDefault();
    if ($('pin').value !== ADMIN_PIN) return alert('Неверный пин-код');
    sessionStorage.setItem('admin', '1');
    enter();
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
        const key = `${data.master}_${data.date}_${data.time.replace(':', '-')}`;
        await api('bookings/' + encodeURIComponent(key), {
            method: 'PUT',
            headers: { 'if-match': 'null_etag' },
            body: JSON.stringify(data)
        });
        $('mName').value = $('mPhone').value = '';
        await load();
    }, 'Клиент записан').finally(() => { button.disabled = false; });
};

document.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el) return;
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
            await api('bookings/' + encodeURIComponent(d.cancel), { method: 'DELETE' });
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

if (sessionStorage.getItem('admin')) enter();