/* 우리반 사진전시관 프런트엔드 */
const $ = (s) => document.querySelector(s);
const PHASE_LABEL = { drawing: '그리는 중', viewing: '관람·별점', results: '결과' };
const CANVAS_W = 1280, CANVAS_H = 960, MAX_UNDO = 15;

const state = {
  token: localStorage.getItem('gallery_token'),
  user: JSON.parse(localStorage.getItem('gallery_user') || 'null'),
  exhibitions: [],
  openId: null,
  openPhase: null,
  endsAt: null,
  viewEndsAt: null,
  painter: null,
};

/* ---------- 공통 ---------- */

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { logout(); throw new Error(data.error || '다시 로그인해 주세요.'); }
  if (!res.ok) throw new Error(data.error || '요청에 실패했습니다.');
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

function starsHTML(avg) {
  const full = Math.round(avg);
  return '★'.repeat(full) + '☆'.repeat(5 - full);
}

// 기본 alert/confirm 창 대신 화면 안의 메시지 창을 씁니다. (exe에서 기본 창이 입력을 막는 문제 방지)
function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function ask(msg) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <p>${esc(msg)}</p>
        <div class="row" style="justify-content:flex-end">
          <button class="btn ghost" data-v="0">취소</button>
          <button class="btn primary" data-v="1">확인</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { wrap.remove(); resolve(b.dataset.v === '1'); };
    });
  });
}

/* ---------- 로그인 ---------- */

function showLogin(msg = '') {
  $('#app').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  $('#login-err').textContent = msg;
}

function logout() {
  localStorage.removeItem('gallery_token');
  localStorage.removeItem('gallery_user');
  state.token = null; state.user = null;
  clearInterval(state.poll); clearInterval(state.tick);
  showLogin();
}

async function login() {
  $('#login-err').textContent = '';
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: { username: $('#login-id').value, password: $('#login-pw').value },
    });
    state.token = data.token; state.user = data.user;
    localStorage.setItem('gallery_token', data.token);
    localStorage.setItem('gallery_user', JSON.stringify(data.user));
    start();
  } catch (e) {
    $('#login-err').textContent = e.message;
  }
}

function start() {
  $('#login-view').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#who').textContent = `${state.user.display_name} · ${state.user.role === 'admin' ? '최고관리자' : '학생'}`;
  $('#avatar').textContent = (state.user.display_name || '?').slice(0, 1);
  $('#admin').classList.toggle('hidden', state.user.role !== 'admin');
  refresh();
  clearInterval(state.poll); clearInterval(state.tick);
  state.poll = setInterval(refresh, 4000);
  state.tick = setInterval(updateTimers, 1000);
}

/* ---------- 목록·배너·관리 ---------- */

async function refresh() {
  try {
    const data = await api('/api/exhibitions');
    state.exhibitions = data.exhibitions;
    renderChips();
    if (state.user.role === 'admin') renderAdminList();
    // 열어 둔 전시관의 단계가 바뀌었으면 화면을 새로 그림
    if (state.openId) {
      const ex = state.exhibitions.find((e) => e.id === state.openId);
      if (ex && ex.phase !== state.openPhase) openExhibition(state.openId);
    }
  } catch (e) {
    if (!String(e.message).includes('로그인')) console.warn(e.message);
  }
}

function renderChips() {
  const box = $('#chips');
  if (!state.exhibitions.length) {
    box.innerHTML = '<div class="empty"><div class="big-emoji">🖼️</div>아직 전시관이 없어요. 선생님이 곧 만들어 줄 거예요!</div>';
    return;
  }
  box.innerHTML = state.exhibitions.map((ex) => `
    <button class="chip ${ex.phase}" data-id="${ex.id}">
      ${esc(ex.title)}
      <small>${PHASE_LABEL[ex.phase]}</small>
    </button>`).join('');
  box.querySelectorAll('.chip').forEach((b) => b.onclick = () => openExhibition(b.dataset.id));
}

function renderAdminList() {
  const box = $('#admin-list');
  if (!state.exhibitions.length) { box.innerHTML = ''; return; }
  box.innerHTML = state.exhibitions.map((ex) => `
    <div class="admin-row">
      <div>
        <div class="title">${esc(ex.title)}</div>
        <div class="sub">${PHASE_LABEL[ex.phase]}${ex.phase === 'drawing' ? ' · 남은 시간 ' + fmt(new Date(ex.draw_end_at) - Date.now()) : ''}</div>
      </div>
      <div class="row">
        <button class="btn small soft" data-act="extend" data-id="${ex.id}" data-min="5">+5분</button>
        <button class="btn small soft" data-act="extend" data-id="${ex.id}" data-min="10">+10분</button>
        <button class="btn small" data-act="end" data-id="${ex.id}">지금 끝내기</button>
        <button class="btn small danger" data-act="delete" data-id="${ex.id}">삭제</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button[data-act]').forEach((b) => b.onclick = () => adminAct(b));
}

async function adminAct(btn) {
  const { act, id, min } = btn.dataset;
  try {
    if (act === 'extend') await api(`/api/exhibitions/${id}/extend`, { method: 'POST', body: { minutes: Number(min) } });
    if (act === 'end') {
      if (!(await ask('그림 시간을 지금 끝낼까요? 바로 관람·별점 단계로 넘어갑니다.'))) return;
      await api(`/api/exhibitions/${id}/end`, { method: 'POST', body: {} });
    }
    if (act === 'delete') {
      if (!(await ask('이 전시관과 모든 작품, 별점을 삭제할까요? 되돌릴 수 없습니다.'))) return;
      await api(`/api/exhibitions/${id}`, { method: 'DELETE' });
      if (state.openId === id) closeStage();
    }
    await refresh();
    if (state.openId === id) openExhibition(id);
  } catch (e) { toast(e.message); }
}

$('#create-btn').onclick = async () => {
  try {
    await api('/api/exhibitions', {
      method: 'POST',
      body: { title: $('#new-title').value, minutes: $('#new-minutes').value },
    });
    $('#new-title').value = '';
    await refresh();
  } catch (e) { toast(e.message); }
};

/* ---------- 전시관 화면 ---------- */

function closeStage() {
  state.openId = null; state.openPhase = null;
  stopPainter();
  $('#stage').classList.add('hidden');
  $('#stage').innerHTML = '';
}

async function openExhibition(id) {
  let data;
  try { data = await api(`/api/exhibitions/${id}`); }
  catch (e) { toast(e.message); return; }
  const { exhibition: ex, items } = data;
  state.openId = id;
  state.openPhase = ex.phase;
  state.endsAt = new Date(ex.draw_end_at).getTime();
  state.viewEndsAt = state.endsAt + ex.view_seconds * 1000;
  const stage = $('#stage');
  stage.classList.remove('hidden');
  stopPainter();

  if (ex.phase === 'drawing') renderDrawing(ex, items);
  else if (ex.phase === 'viewing') renderViewing(ex, items);
  else renderResults(ex, items);
  updateTimers();
  stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function headerHTML(ex, timerLabel, count) {
  return `
    <div class="stage-head">
      <div>
        <h2>${esc(ex.title)}</h2>
        <span class="phase ${ex.phase}">${PHASE_LABEL[ex.phase]}</span>${count === undefined ? '' : `<span class="pill">🖼️ 작품 ${count}점</span>`}
      </div>
      <div class="timer-box">
        <span class="timer-label">${timerLabel}</span>
        <span class="timer" id="timer"></span>
      </div>
    </div>`;
}

/* 그림 시간: 그림 도구 또는 사진 올리기 */
function renderDrawing(ex, items) {
  const mine = items.find((i) => i.mine);
  const stage = $('#stage');
  stage.innerHTML = `
    ${headerHTML(ex, '그림 시간 남은 시간')}
    ${mine && !state.redrawing ? `
      <div class="muted" style="margin-bottom:10px">✅ 이미 제출했어요. 그림 시간 안에 다시 제출할 수 있어요.</div>
      <img src="${esc(mine.image_url)}" style="max-width:100%; border:2px solid var(--ink); border-radius:12px" />
      <div class="row" style="margin-top:10px"><button class="btn" id="redraw">다시 그리기 / 사진 바꾸기</button></div>
    ` : `
      <div class="row" style="margin-bottom:10px">
        <button class="btn" id="tab-draw">🎨 그림 그리기</button>
        <button class="btn" id="tab-photo">📷 사진 올리기</button>
      </div>
      <div id="draw-area"></div>
    `}`;
  if (mine && !state.redrawing) { $('#redraw').onclick = () => { state.redrawing = true; renderDrawing(ex, items); }; return; }
  $('#tab-draw').onclick = () => showDrawTab(ex, items);
  $('#tab-photo').onclick = () => showPhotoTab(ex);
  showDrawTab(ex, items);
}

function showPhotoTab(ex) {
  stopPainter();
  $('#draw-area').innerHTML = `
    <input type="file" id="photo-file" accept="image/*" />
    <div class="row" style="margin-top:10px"><button class="btn primary" id="photo-submit">사진 제출하기</button></div>
    <div class="muted" id="photo-msg" style="margin-top:6px"></div>`;
  $('#photo-submit').onclick = async () => {
    const f = $('#photo-file').files[0];
    if (!f) return toast('사진을 골라 주세요.');
    $('#photo-msg').textContent = '올리는 중…';
    try {
      const blob = await resizeImage(f, 1600, 0.88);
      await submitBlob(ex.id, blob, 'photo', 'photo.jpg');
    } catch (e) { $('#photo-msg').textContent = ''; toast(e.message); }
  };
}

function showDrawTab(ex) {
  $('#draw-area').innerHTML = `
    <div class="studio">
      <div class="tools" id="tools"></div>
      <div class="canvas-wrap"><canvas id="paint" width="${CANVAS_W}" height="${CANVAS_H}"></canvas></div>
    </div>
    <div class="submit-row">
      <button class="btn primary big" id="draw-submit">🚀 그림 제출하기</button>
      <span class="muted" id="draw-msg"></span>
    </div>`;
  state.painter = createPainter($('#paint'), $('#tools'));
  $('#draw-submit').onclick = async () => {
    $('#draw-msg').textContent = '제출하는 중…';
    try {
      const blob = await state.painter.exportPNG();
      await submitBlob(ex.id, blob, 'drawing', 'drawing.png');
    } catch (e) { $('#draw-msg').textContent = ''; toast(e.message); }
  };
}

async function submitBlob(exId, blob, kind, name) {
  const fd = new FormData();
  fd.append('image', blob, name);
  fd.append('kind', kind);
  await api(`/api/exhibitions/${exId}/artworks`, { method: 'POST', body: fd });
  state.redrawing = false;
  toast('제출했어요!');
  await openExhibition(exId);
  refresh();
}

/* 관람·별점 */
function renderViewing(ex, items) {
  const stage = $('#stage');
  stage.innerHTML = `
    ${headerHTML(ex, '관람 남은 시간', items.length)}
    <p class="muted" style="margin:0 0 16px">작품을 천천히 살펴보고 별점을 주세요. 내 작품에는 별점을 줄 수 없어요.</p>
    <div class="grid">
      ${items.map((it) => `
        <div class="art ${it.mine ? 'mine' : ''}">
          <div class="frame"><img src="${esc(it.image_url)}" loading="lazy" /></div>
          <div class="meta">
            <div class="who-line">${it.mine ? '<span class="badge mine">🎨 내 작품</span>' : '<span class="anon">작품 감상 중</span>'}</div>
            <div class="stars">
              <span class="star-pick" data-art="${it.id}">
                ${[1, 2, 3, 4, 5].map((n) => `<button data-n="${n}" class="${it.my_stars >= n ? 'on' : ''}" ${it.mine ? 'disabled' : ''} title="${n}점">★</button>`).join('')}
              </span>
              <span class="muted">${it.my_stars ? it.my_stars + '점 줬어요' : (it.mine ? '' : '별점을 골라 주세요')}</span>
            </div>
          </div>
        </div>`).join('') || '<div class="empty-state"><div class="big-emoji">🎨</div>아직 제출된 작품이 없어요</div>'}
    </div>`;
  stage.querySelectorAll('.star-pick button[data-n]').forEach((b) => {
    b.onclick = async () => {
      const artId = b.parentElement.dataset.art;
      try {
        await api(`/api/artworks/${artId}/rate`, { method: 'POST', body: { stars: Number(b.dataset.n) } });
        b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', Number(x.dataset.n) <= Number(b.dataset.n)));
        const label = b.parentElement.parentElement.querySelector('.muted');
        if (label) label.textContent = `${b.dataset.n}점 줬어요`;
      } catch (e) { toast(e.message); }
    };
  });
}

/* 결과: 등수·별점·작가 이름 */
function renderResults(ex, items) {
  const medal = (r) => (r === 1 ? 'r1' : r === 2 ? 'r2' : r === 3 ? 'r3' : '');
  $('#stage').innerHTML = `
    ${headerHTML(ex, '투표 결과', items.length)}
    <div class="grid">
      ${items.map((it) => `
        <div class="art">
          <div class="frame"><img src="${esc(it.image_url)}" loading="lazy" /></div>
          <div class="meta">
            <div class="who-line">
              <span class="badge ${medal(it.rank)}">${it.rank}등</span>
              <span>${esc(it.artist)}</span>
            </div>
            <div class="stars">
              <span class="star-show">${starsHTML(it.avg)}</span>
              <span class="score">${it.avg.toFixed(1)}점</span>
              <span class="muted">· ${it.count}명 평가</span>
            </div>
          </div>
        </div>`).join('') || '<div class="empty-state"><div class="big-emoji">🎨</div>아직 제출된 작품이 없어요</div>'}
    </div>`;
}

/* 남은 시간 표시 */
function updateTimers() {
  const el = $('#timer');
  if (!el || !state.openId) return;
  const now = Date.now();
  if (state.openPhase === 'drawing') {
    el.textContent = fmt(state.endsAt - now);
    if (now >= state.endsAt) refresh();
  } else if (state.openPhase === 'viewing') {
    el.textContent = fmt(state.viewEndsAt - now);
    if (now >= state.viewEndsAt) refresh();
  } else {
    el.textContent = '';
  }
}

/* ---------- 사진 크기 줄이기 ---------- */

async function resizeImage(file, maxSide, quality) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
}

/* ---------- 그림 도구 ---------- */

const BRUSHES = {
  pencil: { label: '✏️ 연필', min: 1, max: 10, alpha: 0.9, comp: 'source-over', pressure: true },
  pen:    { label: '🖊️ 펜', min: 1, max: 24, alpha: 1, comp: 'source-over', pressure: false },
  brush:  { label: '🖌️ 붓', min: 4, max: 60, alpha: 0.95, comp: 'source-over', pressure: true },
  marker: { label: '🖍️ 마커', min: 10, max: 40, alpha: 0.45, comp: 'multiply', pressure: false },
  eraser: { label: '🧽 지우개', min: 6, max: 90, alpha: 1, comp: 'destination-out', pressure: false },
};

function createPainter(canvas, toolsBox) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const undoStack = [];
  let tool = 'pencil', color = '#2b2d42', size = 4, drawing = false, last = null;

  const snapshot = () => {
    undoStack.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  };

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height, p: e.pressure || 0.5 };
  };

  const lineWidth = (p) => {
    const b = BRUSHES[tool];
    const s = Math.max(b.min, Math.min(b.max, size));
    return b.pressure ? s * (0.35 + p * 1.1) : s;
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    snapshot();
    drawing = true;
    last = pos(e);
    // 점 하나만 찍어도 보이도록
    const b = BRUSHES[tool];
    ctx.save();
    ctx.globalCompositeOperation = b.comp;
    ctx.globalAlpha = b.alpha;
    ctx.fillStyle = tool === 'eraser' ? '#000' : color;
    ctx.beginPath();
    ctx.arc(last.x, last.y, lineWidth(last.p) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const cur = pos(e);
    const b = BRUSHES[tool];
    ctx.save();
    ctx.globalCompositeOperation = b.comp;
    ctx.globalAlpha = b.alpha;
    ctx.strokeStyle = tool === 'eraser' ? '#000' : color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth((last.p + cur.p) / 2);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(cur.x, cur.y);
    ctx.stroke();
    ctx.restore();
    last = cur;
  });

  const end = () => { drawing = false; last = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  // 도구 버튼
  toolsBox.innerHTML = `
    ${Object.entries(BRUSHES).map(([k, v]) => `<button class="tool ${k === tool ? 'on' : ''}" data-tool="${k}">${v.label}</button>`).join('')}
    <span class="sep"></span>
    <label>색 <input type="color" id="pc" value="${color}" title="색" /></label>
    <label>굵기 <input type="range" id="ps" min="1" max="60" value="${size}" /></label>
    <span class="sep"></span>
    <button class="tool act" id="undo">↶ 되돌리기</button>
    <button class="tool act" id="clear">🗑️ 전체 지우기</button>`;
  toolsBox.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => {
    tool = b.dataset.tool;
    toolsBox.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x === b));
  });
  toolsBox.querySelector('#pc').oninput = (e) => { color = e.target.value; };
  toolsBox.querySelector('#ps').oninput = (e) => { size = Number(e.target.value); };
  toolsBox.querySelector('#undo').onclick = () => {
    const prev = undoStack.pop();
    if (prev) ctx.putImageData(prev, 0, 0);
  };
  toolsBox.querySelector('#clear').onclick = async () => {
    if (!(await ask('그림을 모두 지울까요?'))) return;
    snapshot();
    ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.restore();
  };

  // 되돌리기 단축키
  const keyHandler = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); toolsBox.querySelector('#undo').click(); }
  };
  document.addEventListener('keydown', keyHandler);
  state.painterCleanup = () => document.removeEventListener('keydown', keyHandler);

  return {
    exportPNG() {
      // 투명 부분이 없도록 흰 바탕을 깔고 저장
      const out = document.createElement('canvas');
      out.width = canvas.width; out.height = canvas.height;
      const octx = out.getContext('2d');
      octx.fillStyle = '#fff';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(canvas, 0, 0);
      return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
    },
  };
}

function stopPainter() {
  if (state.painterCleanup) { state.painterCleanup(); state.painterCleanup = null; }
  state.painter = null;
}

/* ---------- 시작 ---------- */

$('#login-btn').onclick = login;
$('#login-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
$('#logout').onclick = logout;

if (state.token && state.user) start();
else showLogin();
