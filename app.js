const tg = window.Telegram?.WebApp;
tg?.ready(); tg?.expand();
const initData = tg?.initData || '';
const $ = (s) => document.querySelector(s);
let me = null;
const cards = $('#cards');
const notice = $('#notice');

function say(message, error = false) { notice.textContent = message; notice.classList.toggle('error', error); notice.classList.remove('hidden'); }
function clearNotice() { notice.classList.add('hidden'); }
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `tma ${initData}`, ...(options.headers || {}) } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить запрос');
  return result;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function dateLabel(value) {
  const date = new Date(value);
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(date);
}
function renderGiveaway(g) {
  const ended = g.status === 'finished' || Date.parse(g.endsAt) <= Date.now();
  const state = g.status === 'finished' ? 'ИТОГИ ПОДВЕДЕНЫ' : ended ? 'ОЖИДАЕТ ИТОГОВ' : 'РОЗЫГРЫШ ИДЁТ';
  let action = '';
  if (g.status === 'open' && !ended) action = `<button class="entry-button" data-join="${esc(g.id)}" ${g.joined ? 'disabled' : ''}>${g.joined ? 'Вы участвуете ✓' : 'Участвовать →'}</button>`;
  else if (g.status === 'open' && ended && g.isAdmin) action = `<button class="draw-button" data-draw="${esc(g.id)}">Подвести итоги</button>`;
  else if (g.status === 'open' && ended) action = `<span>Ожидаем итоги организатора</span>`;
  else action = `<span>Победитель: <b>${esc(g.winner?.name || '—')}</b></span>`;
  const description = g.description ? `<p class="description">${esc(g.description)}</p>` : '<p class="description">Пусть удача заглянет именно к тебе.</p>';
  return `<article class="card"><div class="card-top"><span class="tag ${g.status === 'finished' ? 'done' : ''}">${state}</span><span class="prize-icon">✦</span></div><h3>${esc(g.title)}</h3><p class="prize">${esc(g.prize)}</p>${description}<div class="card-meta"><span>${g.status === 'finished' ? `Завершён ${dateLabel(g.finishedAt || g.endsAt)}` : `Итоги ${dateLabel(g.endsAt)}`}<br>♧ ${g.participantCount} участников</span><span class="admin-tools">${action}</span></div></article>`;
}
async function refresh() {
  clearNotice();
  const [{ giveaways }] = await Promise.all([api('/api/giveaways')]);
  cards.innerHTML = giveaways.map(renderGiveaway).join('');
  $('#empty').classList.toggle('hidden', giveaways.length > 0);
}
async function init() {
  try {
    const response = await api('/api/me'); me = response;
    $('#user-name').textContent = me.user.name || (me.user.username ? `@${me.user.username}` : 'Гость мастерской');
    $('#avatar').textContent = (me.user.name || '✦').trim().charAt(0).toUpperCase();
    $('#create-open').classList.toggle('hidden', !me.isAdmin);
    await refresh();
  } catch (error) {
    say(initData ? error.message : 'Откройте BOR из Telegram, чтобы участвовать в розыгрышах.', true);
    $('#empty').classList.remove('hidden');
  }
}

$('#create-open').addEventListener('click', () => {
  const date = new Date(Date.now() + 86400_000); date.setMinutes(0, 0, 0);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('#create-form').elements.endsAt.value = local; $('#form-error').textContent = ''; $('#create-dialog').showModal();
});
$('#create-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries()); payload.endsAt = new Date(payload.endsAt).toISOString();
  try { await api('/api/giveaways', { method: 'POST', body: JSON.stringify(payload) }); $('#create-dialog').close(); event.currentTarget.reset(); await refresh(); say('Новый подарок появился на полке.'); }
  catch (error) { $('#form-error').textContent = error.message; }
});
document.addEventListener('click', async (event) => {
  const close = event.target.closest('[data-close]'); if (close) { close.closest('dialog').close(); return; }
  const join = event.target.closest('[data-join]');
  if (join) { join.disabled = true; try { await api(`/api/giveaways/${encodeURIComponent(join.dataset.join)}/join`, { method: 'POST' }); await refresh(); say('Готово! Вы участвуете в розыгрыше.'); } catch (error) { say(error.message, true); } return; }
  const draw = event.target.closest('[data-draw]');
  if (draw) { draw.disabled = true; try { const { giveaway } = await api(`/api/giveaways/${encodeURIComponent(draw.dataset.draw)}/draw`, { method: 'POST' }); await refresh(); $('#winner-name').textContent = giveaway.winner.name; $('#winner-prize').textContent = `Приз: ${giveaway.prize}`; $('#winner-dialog').showModal(); } catch (error) { say(error.message, true); } }
});
init();
