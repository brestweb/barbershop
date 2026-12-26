// URL базы Firebase Realtime Database, без "/" в конце
const FIREBASE_URL = 'https://barbershop-eb185-default-rtdb.europe-west1.firebasedatabase.app';
// Токен бота от @BotFather (виден всем, кто откроет код сайта!)
const BOT_TOKEN = '9022542008:AAH5WJe5szihTKexeb_Z25g-D282B_v_eOM';
// ID чата, куда приходят заявки
const CHAT_ID = '-5341334678';
// Фото для уведомления в Telegram (Unsplash, автор Joshua Lawrence)
const PHOTO_URL = 'https://images.unsplash.com/photo-1621645582931-d1d3e6564943?fm=jpg&q=80&w=1200&fit=crop';
// Используется только в демо-режиме, пока FIREBASE_URL не заполнен
const DEMO_SLOTS = ['10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00', '20:30'];
const SERVICES = {
    'Стрижки': [['Мужская стрижка', 45], ['Стрижка машинкой', 25], ['Детская стрижка', 35]],
    'Борода и бритье': [['Моделирование бороды', 35], ['Королевское бритье', 40]],
    'Комплексы': [['Стрижка + борода', 70], ['Комплекс «Отец и сын»', 70]]
};
// name, грейд, стаж, специализация, Instagram
const MASTERS = [
    ['Артём', 'Top Barber', '8 лет', 'Фейды и сложные переходы', 'https://instagram.com/'],
    ['Максим', 'Senior Barber', '5 лет', 'Борода и королевское бритье', 'https://instagram.com/'],
    ['Илья', 'Barber', '2 года', 'Кропы и классика', 'https://instagram.com/']
];

const $ = id => document.getElementById(id);
const hasDb = FIREBASE_URL.startsWith('https://');
const hasBot = !BOT_TOKEN.startsWith('ВСТАВЬТЕ') && !CHAT_ID.startsWith('ВСТАВЬТЕ');
let booked = [];
let schedule = {};
let failed = false;
let date, time = '';
let visible = 5;
let loading = false;
let requestId = 0;

// Время Бреста (UTC+3), независимо от настроек телефона
const brest = (days = 0) => new Date(Date.now() + 3 * 3600000 + days * 86400000);
const dayKey = i => brest(i).toISOString().slice(0, 10);
const nowMinutes = () => brest().getUTCHours() * 60 + brest().getUTCMinutes();
const toMinutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
// Окна, открытые барбером на дату; пустой массив означает выходной
const slotsFor = d => hasDb
    ? Object.values(schedule[d] || {}).filter(Boolean).sort()
    : DEMO_SLOTS;
const isFree = (d, t) =>
    slotsFor(d).includes(t) &&
    !(d === dayKey(0) && toMinutes(t) - nowMinutes() < 30) &&
    !booked.some(b => b.master === $('master').value && b.date === d && b.time === t);
const freeSlots = d => slotsFor(d).filter(t => isFree(d, t));
const pretty = d => new Date(d + 'T12:00Z').toLocaleDateString('ru-RU',
    { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}

function updateStatus() {
    const open = nowMinutes() >= 600 && nowMinutes() < 1260;
    $('status').textContent = open ? 'Открыто сейчас' : 'Откроемся в 10:00';
    $('status').classList.toggle('open', open);
}

function showServices(category) {
    $('tabs').innerHTML = Object.keys(SERVICES).map(c =>
        `<button type="button" class="chip ${c === category ? 'active' : ''}" data-tab="${c}">${c}</button>`).join('');
    $('serviceList').innerHTML = SERVICES[category].map(([name, price]) =>
        `<div class="card row"><div><h3>${name}</h3><small>${price} BYN</small></div>
     <button type="button" class="btn small" data-service="${name}">Выбрать</button></div>`).join('');
}

function render() {
    const keys = Array.from({ length: visible }, (_, i) => dayKey(i));
    $('days').innerHTML = keys.map(d => {
        const n = freeSlots(d).length;
        return `<button type="button" class="chip ${d === date ? 'active' : ''}" data-day="${d}">
      ${pretty(d)}<small>${n ? 'Окон: ' + n : slotsFor(d).length ? 'Нет мест' : 'Выходной'}</small></button>`;
    }).join('') + (visible < 21 ? '<button type="button" class="chip" id="more">+ Ещё 5 дней</button>' : '');
    if (!isFree(date, time)) time = '';
    // Занятые и прошедшие часы клиенту не показываем
    const free = freeSlots(date);
    $('slots').innerHTML = loading || failed ? '' : free.map(t =>
        `<button type="button" class="chip ${t === time ? 'active' : ''}" data-time="${t}">${t}</button>`).join('') ||
        '<p style="grid-column:1/-1">На этот день свободных окон нет. Можно записаться в лист ожидания.</p>';
    $('submit').disabled = loading || failed;
}

// Если на выбранный день мест нет, переходим к ближайшему свободному
function autoJump() {
    $('hint').hidden = true;
    if (freeSlots(date).length) return;
    const all = Array.from({ length: 21 }, (_, i) => dayKey(i));
    const index = all.findIndex((d, i) => d > date && freeSlots(d).length);
    const next = index >= 0 ? index : all.findIndex(d => freeSlots(d).length);
    $('hint').hidden = false;
    if (next < 0) {
        $('hint').textContent = 'Все дни заняты. Оставьте заявку в лист ожидания.';
        return;
    }
    date = all[next];
    visible = Math.max(visible, Math.min(21, Math.ceil((next + 1) / 5) * 5));
    $('hint').textContent = 'На выбранную дату мест нет, мы подобрали ближайший свободный день';
}

async function load() {
    const master = $('master').value;
    const [bookings, plan] = await Promise.all(['bookings', 'schedule/' + encodeURIComponent(master)].map(async path => {
        const response = await fetch(`${FIREBASE_URL}/${path}.json`, { cache: 'no-store' });
        if (!response.ok) throw new Error('database');
        return response.json();
    }));
    // Пока шла загрузка, клиент мог выбрать другого мастера
    if (master !== $('master').value) return;
    booked = Object.values(bookings || {});
    schedule = plan || {};
}

// jump: перейти на ближайший день с окнами (при открытии и смене мастера)
async function refresh(jump = false) {
    const id = ++requestId;
    refresh.jump ||= jump;
    $('hint').hidden = true;
    if (hasDb) {
        loading = true;
        $('loader').hidden = false;
        render();
        let error = false;
        try {
            await load();
        } catch {
            error = true;
        }
        if (id !== requestId) return;
        failed = error;
        loading = false;
        $('loader').hidden = true;
        if (failed) toast('Не удалось загрузить расписание. Обновите страницу.');
    }
    if (refresh.jump && !failed) autoJump();
    refresh.jump = false;
    render();
}

async function send(waiting) {
    const name = $('name').value.trim();
    const phone = '+' + $('phone').value.replace(/\D/g, '');
    if (name.length < 2) return toast('Введите имя');
    if (phone.length !== 13) return toast('Введите номер полностью');
    if (!waiting && (!time || !isFree(date, time))) return toast('Выберите свободное время');
    const data = {
        type: waiting ? 'wait' : 'booking',
        master: $('master').value,
        service: $('service').value,
        date: waiting ? '' : date,
        time: waiting ? '' : time,
        name, phone,
        createdAt: new Date().toISOString()
    };
    const button = $(waiting ? 'waitBtn' : 'submit');
    const label = button.textContent;
    $('submit').disabled = $('waitBtn').disabled = true;
    button.textContent = 'Отправка...';
    const safe = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    try {
        if (hasDb) {
            let url = `${FIREBASE_URL}/bookings.json`;
            const options = { method: 'POST', body: JSON.stringify(data) };
            if (!waiting) {
                await load(); // свежие записи и график перед отправкой
                if (!isFree(data.date, data.time)) throw new Error('busy');
                const key = `${data.master}_${data.date}_${data.time.replace(':', '-')}`;
                url = `${FIREBASE_URL}/bookings/${encodeURIComponent(key)}.json`;
                // Запись создаётся, только если это время ещё пустое
                options.method = 'PUT';
                options.headers = { 'if-match': 'null_etag' };
            }
            const response = await fetch(url, options);
            if (response.status === 412) throw new Error('busy');
            if (!response.ok) throw new Error('database');
        }
        if (hasBot) {
            const line = '━━━━━━━━━━━━━━';
            const caption = [
                `<b>${waiting ? '⏳ [ЛИСТ ОЖИДАНИЯ]' : '✂️ НОВАЯ ЗАПИСЬ'}</b>`,
                '<b>BLADE &amp; TIMBER</b>',
                line,
                `👤 <b>Клиент:</b> ${safe(name)}`,
                `📞 <b>Телефон:</b> ${phone}`,
                line,
                `💈 <b>Услуга:</b> ${safe(data.service)}`,
                `🧔 <b>Мастер:</b> ${data.master}`,
                `📅 <b>Дата:</b> ${waiting ? 'ближайшая свободная' : pretty(data.date)}`,
                `🕒 <b>Время:</b> ${waiting ? 'по согласованию' : data.time}`
            ].join('\n');
            const telegram = async (method, fields) => {
                const response = await fetch('https://' + 'api.telegram.org/bot' + BOT_TOKEN + '/' + method, {
                    method: 'POST',
                    body: new URLSearchParams({ chat_id: CHAT_ID, parse_mode: 'HTML', ...fields })
                });
                if (!response.ok) throw new Error('telegram');
            };
            try {
                // Если фото не отправилось, шлём ту же карточку текстом
                await telegram('sendPhoto', { photo: PHOTO_URL, caption })
                    .catch(() => telegram('sendMessage', { text: caption }));
            } catch (error) {
                // Если заявка уже в базе, она не потеряна
                if (!hasDb) throw error;
            }
        }
        if (!waiting) booked.push(data);
        $('form').hidden = true;
        $('done').hidden = false;
        $('done').innerHTML = `<h3>${waiting ? 'Вы в листе ожидания' : 'Вы записаны'}</h3>
      <p>${data.service}<br>Мастер: ${data.master}<br>${waiting ? 'Позвоним, когда освободится время.' : pretty(date) + ', ' + time}</p>
      ${hasDb || hasBot ? '' : '<p class="hint">Демо-режим: заявка никуда не отправлена.</p>'}
      <button type="button" class="btn wide" id="again">Новая запись</button>`;
        time = '';
    } catch (error) {
        toast(error.message === 'busy' ? 'Это время только что заняли. Выберите другое.' : 'Не отправилось. Попробуйте ещё раз.');
        if (error.message === 'busy') await refresh();
    }
    button.textContent = label;
    $('submit').disabled = $('waitBtn').disabled = false;
    render();
}

$('service').innerHTML = Object.values(SERVICES).flat()
    .map(([n, p]) => `<option value="${n}">${n}, ${p} BYN</option>`).join('');
$('master').innerHTML = MASTERS.map(m => `<option>${m[0]}</option>`).join('');
$('masterList').innerHTML = MASTERS.map(([name, grade, exp, skill, link]) =>
    `<article class="card"><div class="avatar">${name[0]}</div><h3>${name}</h3>
   <p>${grade}, стаж ${exp}<br>${skill}<br><a href="${link}" target="_blank" rel="noopener">Instagram</a></p>
   <button type="button" class="btn wide" data-master="${name}">Записаться к мастеру</button></article>`).join('');

document.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el) return;
    const d = el.dataset;
    if (d.tab) showServices(d.tab);
    if (d.service || d.master) {
        $('form').hidden = false;
        $('done').hidden = true;
        if (d.service) $('service').value = d.service;
        if (d.master) {
            $('master').value = d.master;
            refresh(true);
        }
        $('booking').scrollIntoView();
    }
    if (d.day) {
        date = d.day;
        time = '';
        refresh();
    }
    if (d.time) {
        time = d.time;
        render();
    }
    if (el.id === 'more') {
        visible = Math.min(21, visible + 5);
        render();
    }
    if (el.id === 'waitBtn') send(true);
    if (el.id === 'again') {
        $('done').hidden = true;
        $('form').hidden = false;
        refresh();
    }
    if (el.id === 'promo') {
        const fail = () => toast('Ваш промокод: FIRST20');
        if (navigator.clipboard) {
            navigator.clipboard.writeText('FIRST20').then(() => toast('Промокод FIRST20 скопирован'), fail);
        } else fail();
    }
});
$('master').addEventListener('change', () => refresh(true));
$('form').addEventListener('submit', event => {
    event.preventDefault();
    send(false);
});
$('phone').addEventListener('input', event => {
    let n = event.target.value.replace(/\D/g, '');
    if ('375'.startsWith(n)) n = '';
    else if (n.startsWith('375') || n.startsWith('80')) n = n.slice(n.startsWith('80') ? 2 : 3);
    n = n.slice(0, 9);
    let value = '+375 (' + n.slice(0, 2);
    if (n.length > 2) value += ') ' + n.slice(2, 5);
    if (n.length > 5) value += '-' + n.slice(5, 7);
    if (n.length > 7) value += '-' + n.slice(7);
    event.target.value = value;
});
$('phone').addEventListener('focus', e => { e.target.value ||= '+375 ('; });

date = dayKey(0);
showServices('Стрижки');
updateStatus();
refresh(true);
setInterval(() => {
    updateStatus();
    if (date < dayKey(0)) date = dayKey(0);
    render();
}, 60000);