const ADMIN_PIN = '2026';
// Тот же URL, что и в script.js
const FIREBASE_URL = 'https://barbershop-eb185-default-rtdb.europe-west1.firebasedatabase.app';

// Имена и услуги должны совпадать с script.js
const MASTERS = ['Артём', 'Максим', 'Илья'];
const SERVICES = ['Мужская стрижка', 'Стрижка машинкой', 'Детская стрижка', 'Моделирование бороды',
    'Королевское бритье', 'Стрижка + борода', 'Комплекс «Отец и сын»'];
const HOURS = ['09:00', '10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00', '20:30', '21:30'];
const DEFAULT_HOURS = HOURS.slice(1, 9);
const WEEK = [['Пн', '1'], ['Вт', '2'], ['Ср', '3'], ['Чт', '4'], ['Пт', '5'], ['Сб', '6'], ['Вс', '0']];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = (shift = 0) => new Date(Date.now() + 3 * 3600000 + shift * 86400000).toISOString().slice(0, 10);
let bookings = {};
let schedule = {};
let draft;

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
    renderTimes();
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

function renderTimes() {
    const master = $('mMaster').value;
    const date = $('mDate').value;
    const hours = schedule[master] ? (schedule[master].slots || '').split(',').filter(Boolean) : DEFAULT_HOURS;
    const taken = Object.values(bookings).filter(b => b.master === master && b.date === date).map(b => b.time);
    // Барбер может записать и в свой выходной: это его решение
    $('mTime').innerHTML = hours.filter(t => !taken.includes(t)).map(t => `<option>${t}</option>`).join('');
}

function openPlan() {
    const plan = schedule[$('pMaster').value];
    const split = text => (text || '').split(',').filter(Boolean);
    draft = {
        days: new Set(plan ? split(plan.days) : WEEK.map(w => w[1])),
        slots: new Set(plan ? split(plan.slots) : DEFAULT_HOURS),
        closed: new Set(plan ? split(plan.closed) : [])
    };
    renderPlan();
}

function renderPlan() {
    $('weekdays').innerHTML = WEEK.map(([label, value]) =>
        `<button data-set="days" data-value="${value}" class="${draft.days.has(value) ? 'on' : ''}">${label}</button>`).join('');
    $('hours').innerHTML = HOURS.map(t =>
        `<button data-set="slots" data-value="${t}" class="${draft.slots.has(t) ? 'on' : ''}">${t}</button>`).join('');
    $('offList').innerHTML = [...draft.closed].sort().map(d =>
        `<button class="wide" data-remove="${esc(d)}">${esc(d)} ✕ убрать</button>`).join('');
}

function enter() {
    $('login').hidden = true;
    $('app').hidden = false;
    run(async () => {
        await load();
        openPlan();
    });
}

const options = list => list.map(x => `<option>${x}</option>`).join('');
['mMaster', 'pMaster'].forEach(id => { $(id).innerHTML = options(MASTERS); });
$('filter').innerHTML += options(MASTERS);
$('mService').innerHTML = options(SERVICES);
$('mDate').value = $('mDate').min = $('offDate').min = day();

$('login').onsubmit = event => {
    event.preventDefault();
    if ($('pin').value !== ADMIN_PIN) return alert('Неверный пин-код');
    sessionStorage.setItem('admin', '1');
    enter();
};
$('period').onchange = $('filter').onchange = renderCards;
$('mMaster').onchange = $('mDate').onchange = renderTimes;
$('pMaster').onchange = openPlan;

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
        run(async () => {
            await load();
            if (!list) openPlan();
        });
    }
    if (el.id === 'toggle') $('manual').hidden = !$('manual').hidden;
    if (d.cancel && confirm('Отменить эту запись?')) {
        run(async () => {
            await api('bookings/' + encodeURIComponent(d.cancel), { method: 'DELETE' });
            await load();
        }, 'Запись отменена');
    }
    if (d.set) {
        const set = draft[d.set];
        set.has(d.value) ? set.delete(d.value) : set.add(d.value);
        renderPlan();
    }
    if (el.id === 'addOff' && $('offDate').value) {
        draft.closed.add($('offDate').value);
        renderPlan();
    }
    if (d.remove) {
        draft.closed.delete(d.remove);
        renderPlan();
    }
    if (el.id === 'save') {
        const master = $('pMaster').value;
        const plan = {
            days: [...draft.days].join(','),
            slots: [...draft.slots].sort().join(','),
            closed: [...draft.closed].filter(x => x >= day()).join(',')
        };
        run(async () => {
            await api('schedule/' + encodeURIComponent(master), { method: 'PUT', body: JSON.stringify(plan) });
            schedule[master] = plan;
        }, 'График сохранён: ' + master);
    }
});

if (sessionStorage.getItem('admin')) enter();