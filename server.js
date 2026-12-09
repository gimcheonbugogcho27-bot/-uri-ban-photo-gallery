import express from 'express';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET, PORT = 3000 } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !JWT_SECRET) {
  console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET 환경변수를 설정해 주세요.');
  process.exit(1);
}

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const BUCKET = 'artworks';
const VIEW_SECONDS = 90;
const MAX_MINUTES = 240;
const ALLOWED_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((e) => {
    console.error(e);
    res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  });

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '최고관리자만 할 수 있습니다.' });
  next();
}

// 전시관 단계: 그림 시간 → 관람·별점(90초) → 결과
function phaseOf(ex, now = Date.now()) {
  const end = new Date(ex.draw_end_at).getTime();
  if (now < end) return 'drawing';
  if (now < end + ex.view_seconds * 1000) return 'viewing';
  return 'results';
}

function publicExhibition(ex) {
  return {
    id: ex.id,
    title: ex.title,
    draw_end_at: ex.draw_end_at,
    view_seconds: ex.view_seconds,
    phase: phaseOf(ex),
  };
}

function imageUrl(p) {
  return db.storage.from(BUCKET).getPublicUrl(p).data.publicUrl;
}

async function getExhibition(id) {
  const { data, error } = await db.from('exhibitions').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

function validMinutes(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= MAX_MINUTES ? n : null;
}

/* ---------- 로그인 ---------- */

app.post('/api/login', wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const { data, error } = await db.rpc('check_login', { p_username: username, p_password: password });
  if (error) throw error;
  const u = data?.[0];
  if (!u) return res.status(401).json({ error: '아이디 또는 비밀번호가 맞지 않습니다.' });
  const user = { id: u.id, username: u.username, display_name: u.display_name, role: u.role };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user });
}));

/* ---------- 전시관 ---------- */

app.get('/api/exhibitions', auth, wrap(async (req, res) => {
  const { data, error } = await db.from('exhibitions').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  res.json({ exhibitions: data.map(publicExhibition) });
}));

app.post('/api/exhibitions', auth, adminOnly, wrap(async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 60);
  const minutes = validMinutes(req.body?.minutes);
  if (!title) return res.status(400).json({ error: '전시관 이름을 입력하세요.' });
  if (!minutes) return res.status(400).json({ error: `그림 시간은 1~${MAX_MINUTES}분 사이로 입력하세요.` });
  const draw_end_at = new Date(Date.now() + minutes * 60000).toISOString();
  const { data, error } = await db
    .from('exhibitions')
    .insert({ title, draw_end_at, view_seconds: VIEW_SECONDS, created_by: req.user.id })
    .select()
    .single();
  if (error) throw error;
  res.status(201).json({ exhibition: publicExhibition(data) });
}));

// 그림 시간 추가 (끝난 뒤에 추가하면 지금부터 다시 시작)
app.post('/api/exhibitions/:id/extend', auth, adminOnly, wrap(async (req, res) => {
  const minutes = validMinutes(req.body?.minutes);
  if (!minutes) return res.status(400).json({ error: `추가할 시간은 1~${MAX_MINUTES}분입니다.` });
  const ex = await getExhibition(req.params.id);
  if (!ex) return res.status(404).json({ error: '전시관을 찾을 수 없습니다.' });
  const base = Math.max(new Date(ex.draw_end_at).getTime(), Date.now());
  const draw_end_at = new Date(base + minutes * 60000).toISOString();
  const { data, error } = await db.from('exhibitions').update({ draw_end_at }).eq('id', ex.id).select().single();
  if (error) throw error;
  res.json({ exhibition: publicExhibition(data) });
}));

// 그림 시간 지금 끝내기 → 바로 관람·별점 단계로
app.post('/api/exhibitions/:id/end', auth, adminOnly, wrap(async (req, res) => {
  const { data, error } = await db
    .from('exhibitions')
    .update({ draw_end_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: '전시관을 찾을 수 없습니다.' });
  res.json({ exhibition: publicExhibition(data) });
}));

app.delete('/api/exhibitions/:id', auth, adminOnly, wrap(async (req, res) => {
  const { data: arts, error: e1 } = await db.from('artworks').select('image_path').eq('exhibition_id', req.params.id);
  if (e1) throw e1;
  if (arts?.length) await db.storage.from(BUCKET).remove(arts.map((a) => a.image_path));
  const { error } = await db.from('exhibitions').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ ok: true });
}));

// 전시관 상세: 단계에 따라 보여 줄 내용을 다르게 함
app.get('/api/exhibitions/:id', auth, wrap(async (req, res) => {
  const ex = await getExhibition(req.params.id);
  if (!ex) return res.status(404).json({ error: '전시관을 찾을 수 없습니다.' });
  const phase = phaseOf(ex);

  const { data: rows, error } = await db
    .from('artworks')
    .select('id, user_id, kind, image_path, created_at, users(display_name)')
    .eq('exhibition_id', ex.id)
    .order('created_at', { ascending: true });
  if (error) throw error;

  // 그림 시간 중에는 내 작품만 보입니다.
  const visible = phase === 'drawing' ? rows.filter((r) => r.user_id === req.user.id) : rows;

  let ratings = [];
  if (phase !== 'drawing' && visible.length) {
    const { data: rs, error: e2 } = await db
      .from('ratings')
      .select('artwork_id, rater_id, stars')
      .in('artwork_id', visible.map((v) => v.id));
    if (e2) throw e2;
    ratings = rs;
  }

  const items = visible.map((w) => {
    const rs = ratings.filter((r) => r.artwork_id === w.id);
    const count = rs.length;
    const avg = count ? rs.reduce((s, r) => s + r.stars, 0) / count : 0;
    const mine = w.user_id === req.user.id;
    const showName = phase === 'results' || mine;
    return {
      id: w.id,
      kind: w.kind,
      image_url: imageUrl(w.image_path),
      mine,
      artist: showName ? w.users?.display_name ?? '' : null,
      my_stars: rs.find((r) => r.rater_id === req.user.id)?.stars ?? null,
      avg: phase === 'results' ? Number(avg.toFixed(2)) : null,
      count: phase === 'results' ? count : null,
      rank: null,
    };
  });

  // 결과: 평균 별점 높은 순, 같으면 별점 준 사람 수가 많은 순. 완전히 같으면 공동 등수.
  if (phase === 'results') {
    items.sort((a, b) => b.avg - a.avg || b.count - a.count);
    items.forEach((it, i) => {
      const prev = items[i - 1];
      it.rank = prev && prev.avg === it.avg && prev.count === it.count ? prev.rank : i + 1;
    });
  }

  res.json({ exhibition: publicExhibition(ex), items });
}));

/* ---------- 작품 제출 (그림·사진) ---------- */

app.post('/api/exhibitions/:id/artworks', auth, upload.single('image'), wrap(async (req, res) => {
  const ex = await getExhibition(req.params.id);
  if (!ex) return res.status(404).json({ error: '전시관을 찾을 수 없습니다.' });
  if (phaseOf(ex) !== 'drawing') return res.status(403).json({ error: '그림 시간이 끝나서 제출할 수 없습니다.' });
  if (!req.file) return res.status(400).json({ error: '올릴 그림이나 사진을 선택하세요.' });
  const ext = ALLOWED_TYPES[req.file.mimetype];
  if (!ext) return res.status(400).json({ error: '이미지 파일(png, jpg, webp)만 올릴 수 있습니다.' });

  const kind = req.body?.kind === 'photo' ? 'photo' : 'drawing';
  const newPath = `${ex.id}/${req.user.id}-${Date.now()}.${ext}`;
  const up = await db.storage.from(BUCKET).upload(newPath, req.file.buffer, {
    contentType: req.file.mimetype,
    upsert: false,
  });
  if (up.error) throw up.error;

  const { data: old } = await db
    .from('artworks')
    .select('image_path')
    .eq('exhibition_id', ex.id)
    .eq('user_id', req.user.id)
    .maybeSingle();

  const { data, error } = await db
    .from('artworks')
    .upsert(
      { exhibition_id: ex.id, user_id: req.user.id, kind, image_path: newPath, created_at: new Date().toISOString() },
      { onConflict: 'exhibition_id,user_id' }
    )
    .select('id')
    .single();
  if (error) {
    await db.storage.from(BUCKET).remove([newPath]);
    throw error;
  }
  if (old?.image_path) await db.storage.from(BUCKET).remove([old.image_path]);
  res.status(201).json({ artwork: { id: data.id } });
}));

/* ---------- 별점 ---------- */

app.post('/api/artworks/:id/rate', auth, wrap(async (req, res) => {
  const stars = Number(req.body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    return res.status(400).json({ error: '별점은 1~5점입니다.' });
  }
  const { data: art, error } = await db
    .from('artworks')
    .select('id, user_id, exhibition_id')
    .eq('id', req.params.id)
    .maybeSingle();
  if (error) throw error;
  if (!art) return res.status(404).json({ error: '작품을 찾을 수 없습니다.' });

  const ex = await getExhibition(art.exhibition_id);
  if (phaseOf(ex) !== 'viewing') return res.status(403).json({ error: '별점은 관람 시간에만 줄 수 있습니다.' });
  if (art.user_id === req.user.id) return res.status(403).json({ error: '내 작품에는 별점을 줄 수 없습니다.' });

  const { error: e2 } = await db
    .from('ratings')
    .upsert({ artwork_id: art.id, rater_id: req.user.id, stars }, { onConflict: 'artwork_id,rater_id' });
  if (e2) throw e2;
  res.json({ ok: true, stars });
}));

app.use((err, req, res, next) => {
  res.status(400).json({ error: err.message || '요청을 처리할 수 없습니다.' });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`사진전시관 실행 중: http://localhost:${PORT}`));
