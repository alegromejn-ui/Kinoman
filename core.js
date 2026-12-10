/* Kinoman: логіка. Дані фільмів беруться з OMDb API, а ваші списки, оцінки й нотатки лежать лише на цьому пристрої. */
(function () {
  'use strict';
  var KEY = 'kino_state_v1';
  var VERSION = 'v57';
  var FB = window.FB = {
    fetch: function (u, o) { return window.fetch(u, o); },
    jsonp: jsonpRequest,
    now: function () { return Date.now(); }
  };
  var S = null, listeners = [], saveFailed = false;

  // ---------- Допоміжне ----------
  function clean(v) { v = v == null ? '' : String(v).trim(); return v === 'N/A' ? '' : v; }
  function isId(id) { return /^tt\d{6,10}$/.test(String(id)); }
  function round1(n) { return Math.round(n * 10) / 10; }
  function validPoster(u) { u = clean(u); return /^https:\/\/[^\s"'<>]+$/.test(u) ? u : ''; }
  function minutesOf(s) { var m = /(\d+)\s*min/i.exec(clean(s)); return m ? Number(m[1]) : 0; }
  function listOf(s) { s = clean(s); return s ? s.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 12) : []; }
  function num(v) { var n = parseFloat(clean(v).replace(/,/g, '')); return isNaN(n) ? null : n; }
  function typeOf(t) { t = clean(t).toLowerCase(); return t === 'series' || t === 'episode' ? t : 'movie'; }
  function emit() { listeners.forEach(function (f) { try { f(); } catch (e) { /* ігноруємо */ } }); }
  function on(f) { listeners.push(f); }

  // ---------- Стан ----------
  function freshState() { return { v: 1, key: '', gemKey: '', tmdbKey: '', sync: { url: '', code: '', at: 0, bak: 0 }, tr: {}, rev: {}, imk: {}, imr: {}, nope: {}, osc: {}, recap: {}, qh: [], items: {}, cols: {}, gone: {}, mar: {}, fol: {}, meta: { created: FB.now(), lastBackup: 0 } }; }
  function imgPath(p) { p = String(p || ''); return /^\/[\w-]{5,60}\.(jpg|jpeg|png|webp)$/.test(p) ? p : ''; }
  function cleanCast(a) { return (Array.isArray(a) ? a : []).slice(0, 20).map(function (c) { return c && c.name ? { id: Math.max(0, Math.floor(Number(c.id) || 0)), name: String(c.name).slice(0, 80), character: String(c.character || '').slice(0, 100), photo: imgPath(c.photo) } : null; }).filter(Boolean); }
  function cleanSeasonEps(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 100).forEach(function (k) { var n = Math.floor(Number(o[k])); if (/^\d{1,3}$/.test(k) && Number(k) > 0 && n > 0 && n < 1000) r[k] = n; }); return r; }
  function cleanSeasonAir(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 100).forEach(function (k) { if (/^\d{1,3}$/.test(k) && Number(k) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(o[k]))) r[k] = String(o[k]); }); return r; }
  function cleanNextAir(o) { if (!o || !/^\d{4}-\d{2}-\d{2}$/.test(String(o.date))) return null; var sn = Math.floor(Number(o.s)), en = Math.floor(Number(o.e)); return { date: String(o.date), s: sn > 0 ? sn : 0, e: en > 0 ? en : 0, name: String(o.name || '').slice(0, 120) }; }
  function cleanRecs(a) { return (Array.isArray(a) ? a : []).slice(0, 20).map(function (r) { var id = Math.floor(Number(r && r.tid) || 0); return id > 0 && r.title ? { tid: id, mt: r.mt === 'tv' ? 'tv' : 'movie', title: String(r.title).slice(0, 120), year: /^\d{4}$/.test(String(r.year)) ? String(r.year) : '', poster: imgPath(r.poster) } : null; }).filter(Boolean); }
  function normalizeItem(x) {
    if (!x || !isId(x.id)) return null;
    var r = x.ratings || {};
    var seasons = {};
    if (x.seasons && typeof x.seasons === 'object') Object.keys(x.seasons).slice(0, 60).forEach(function (k) {
      if (!/^\d{1,3}$/.test(k) || !Array.isArray(x.seasons[k])) return;
      seasons[k] = x.seasons[k].slice(0, 200).map(function (e) { return { n: Number(e.n) || 0, title: String(e.title || '').slice(0, 120), rating: e.rating == null ? null : num(e.rating), released: String(e.released || '').slice(0, 20) }; }).filter(function (e) { return e.n > 0; });
    });
    var watched = {}; if (x.watched && typeof x.watched === 'object') Object.keys(x.watched).slice(0, 4000).forEach(function (k) { if (/^\d{1,3}x\d{1,4}$/.test(k) && x.watched[k]) watched[k] = 1; });
    // wt: коли позначку серії ставили або знімали — щоб синхронізація не губила й не воскрешала позначки
    var wt = {}; if (x.wt && typeof x.wt === 'object') Object.keys(x.wt).slice(0, 6000).forEach(function (k) { var t = Number(x.wt[k]); if (/^\d{1,3}x\d{1,4}$/.test(k) && t > 0) wt[k] = Math.floor(t); });
    var my = Number(x.myRating); my = my >= 1 && my <= 10 ? Math.round(my) : null;
    return {
      id: x.id, title: String(x.title || '').slice(0, 200), year: String(x.year || '').slice(0, 12), type: typeOf(x.type), poster: validPoster(x.poster),
      rated: String(x.rated || '').slice(0, 12), released: String(x.released || '').slice(0, 24), runtime: Math.max(0, Math.min(1000, Number(x.runtime) || 0)),
      genre: Array.isArray(x.genre) ? x.genre.map(String).slice(0, 12) : [], director: String(x.director || '').slice(0, 200), writer: String(x.writer || '').slice(0, 300), actors: String(x.actors || '').slice(0, 300),
      plot: String(x.plot || '').slice(0, 2000), language: String(x.language || '').slice(0, 100), country: String(x.country || '').slice(0, 100), awards: String(x.awards || '').slice(0, 300),
      ratings: { imdb: r.imdb == null ? null : num(r.imdb), votes: String(r.votes || '').slice(0, 20), rt: r.rt == null ? null : num(r.rt), meta: r.meta == null ? null : num(r.meta) },
      totalSeasons: Math.max(0, Math.min(100, Number(x.totalSeasons) || 0)),
      tmdbId: Number(x.tmdbId) > 0 ? Math.floor(Number(x.tmdbId)) : 0, mt: x.mt === 'tv' ? 'tv' : x.mt === 'movie' ? 'movie' : '', cast: cleanCast(x.cast), recs: cleanRecs(x.recs),
      titleUk: String(x.titleUk || '').slice(0, 200), plotUk: String(x.plotUk || '').slice(0, 2500),
      trailer: /^[\w-]{11}$/.test(String(x.trailer || '')) ? String(x.trailer) : '', seasonEps: cleanSeasonEps(x.seasonEps), nextAir: cleanNextAir(x.nextAir), lastAir: cleanNextAir(x.lastAir), planAt: /^\d{4}-\d{2}-\d{2}$/.test(String(x.planAt || '')) ? String(x.planAt) : '', tvStatus: String(x.tvStatus || '').slice(0, 40), arch: !!x.arch, tcoll: x.tcoll && Number(x.tcoll.id) > 0 && String(x.tcoll.name || '').trim() ? { id: Math.floor(Number(x.tcoll.id)), name: String(x.tcoll.name).trim().slice(0, 80) } : null, seasonAir: cleanSeasonAir(x.seasonAir), doneS: Math.max(0, Math.min(100, Math.floor(Number(x.doneS)) || 0)),
      xv: Number(x.xv) || 0, exAt: Number(x.exAt) || 0, cols: Array.isArray(x.cols) ? x.cols.map(String).filter(function (c) { return /^c[\w]{1,24}$/.test(c); }).slice(0, 50) : [],
      two: !!x.two, fam: !!x.fam, status: x.status === 'seen' ? 'seen' : x.status === 'watching' ? 'watching' : 'want', myRating: my, note: String(x.note || '').slice(0, 1000),
      addedAt: Number(x.addedAt) || 0, seenAt: Number(x.seenAt) || 0, updatedAt: Number(x.updatedAt) || 0, fetchedAt: Number(x.fetchedAt) || 0,
      seasons: seasons, watched: watched, wt: wt
    };
  }
  function cleanCols(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 50).forEach(function (k) { var c = o[k]; if (/^c\w{1,24}$/.test(k) && c && String(c.name || '').trim()) r[k] = { name: String(c.name).trim().slice(0, 40), at: Number(c.at) || 0, upd: Number(c.upd) || Number(c.at) || 0, del: !!c.del }; }); return r; }
  function cleanPart(p) { var id = Math.floor(Number(p && p.tid) || 0); return id > 0 && p.title ? { tid: id, mt: p.mt === 'tv' ? 'tv' : 'movie', title: String(p.title).slice(0, 120), year: /^\d{4}$/.test(String(p.year)) ? String(p.year) : '', poster: imgPath(p.poster) } : null; }
  function cleanMar(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 100).forEach(function (k) { var m = o[k]; if (!/^m[\w-]{1,30}$/.test(k) || !m || !String(m.name || '').trim()) return; var seen = {}, parts = (Array.isArray(m.parts) ? m.parts : []).map(cleanPart).filter(function (p) { if (!p || seen[p.mt + p.tid]) return false; seen[p.mt + p.tid] = 1; return true; }).slice(0, 60); if (!parts.length && !m.del) return; r[k] = { name: String(m.name).trim().slice(0, 80), src: m.src === 'ai' ? 'ai' : 'tmdb', parts: parts, at: Number(m.at) || 0, upd: Number(m.upd) || Number(m.at) || 0, del: !!m.del }; }); return r; }
  function cleanGone(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 5000).forEach(function (k) { if (isId(k) && Number(o[k]) > 0) r[k] = Number(o[k]); }); return r; }
  function cleanFol(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 200).forEach(function (k) { var p = o[k]; if (!/^[1-9]\d{0,8}$/.test(k) || !p || !String(p.name || '').trim()) return; r[k] = { name: String(p.name).trim().slice(0, 80), photo: imgPath(p.photo), dept: p.dept === 'dir' ? 'dir' : p.dept === 'act' ? 'act' : '', at: Number(p.at) || 0, upd: Number(p.upd) || Number(p.at) || 0, del: !!p.del }; }); return r; }
  function validSyncUrl(u) { u = String(u || '').trim(); return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,120}\/exec$/.test(u) ? u : ''; }
  function normalizeState(o) {
    var s = freshState(); if (!o || typeof o !== 'object') return s;
    s.key = typeof o.key === 'string' ? o.key.trim().slice(0, 64) : '';
    s.tmdbKey = typeof o.tmdbKey === 'string' ? o.tmdbKey.trim().slice(0, 600) : '';
    s.gemKey = typeof o.gemKey === 'string' ? o.gemKey.trim().slice(0, 200) : '';
    if (o.sync && typeof o.sync === 'object') s.sync = { url: validSyncUrl(o.sync.url), code: String(o.sync.code || '').slice(0, 100), at: Number(o.sync.at) || 0, bak: Number(o.sync.bak) || 0 };
    s.cols = cleanCols(o.cols); s.gone = cleanGone(o.gone); s.mar = cleanMar(o.mar); s.fol = cleanFol(o.fol);
    if (o.imk && typeof o.imk === 'object') Object.keys(o.imk).slice(-3000).forEach(function (k) { if (/^(movie|tv):\d{1,9}$/.test(k) && isId(o.imk[k])) s.imk[k] = o.imk[k]; });
    if (o.imr && typeof o.imr === 'object') Object.keys(o.imr).slice(-3000).forEach(function (k) { var v = o.imr[k]; if (isId(k) && v && num(v.r) != null) s.imr[k] = { r: num(v.r), at: Number(v.at) || 0 }; });
    if (o.osc && typeof o.osc === 'object') Object.keys(o.osc).slice(0, 200).forEach(function (k) { var v = o.osc[k]; if (!/^\d{4}:/.test(k) || !v || typeof v !== 'object') return; if (v.tid > 0) s.osc[k] = { tid: Math.floor(v.tid), mt: 'movie', title: String(v.title || '').slice(0, 200), year: String(v.year || '').slice(0, 4), poster: imgPath(v.poster), vote: num(v.vote) }; else if (v.none) s.osc[k] = { none: true, at: Number(v.at) || 0 }; });
    if (o.recap && typeof o.recap === 'object') Object.keys(o.recap).slice(-200).forEach(function (k) { var v = o.recap[k]; if (/^tt\d{5,10}:\d{1,3}(e\d{1,4})?$/.test(k) && v && typeof v === 'object') s.recap[k] = { t: String(v.t || '').slice(0, 2500), none: !!v.none, at: Number(v.at) || 0 }; });
    if (o.nope && typeof o.nope === 'object') Object.keys(o.nope).slice(-5000).forEach(function (k) { if (/^(movie|tv):\d{1,9}$/.test(k)) s.nope[k] = Number(o.nope[k]) || 1; });
    if (o.rev && typeof o.rev === 'object') Object.keys(o.rev).slice(-300).forEach(function (k) { var v = o.rev[k]; if (isId(k) && v && typeof v === 'object') s.rev[k] = { t: String(v.t || '').slice(0, 900), none: !!v.none, at: Number(v.at) || 0 }; });
    if (o.tr && typeof o.tr === 'object') Object.keys(o.tr).slice(0, 200).forEach(function (k) { var v = o.tr[k]; if (v && Array.isArray(v.titles)) s.tr[String(k).slice(0, 100)] = { titles: v.titles.map(function (x) { return String(x).slice(0, 120); }).filter(Boolean).slice(0, 3), year: /^\d{4}$/.test(String(v.year)) ? String(v.year) : '' }; });
    if (o.items && typeof o.items === 'object') Object.keys(o.items).slice(0, 5000).forEach(function (k) { var it = normalizeItem(o.items[k]); if (it) s.items[it.id] = it; });
    if (o.meta && typeof o.meta === 'object') { s.meta.created = Number(o.meta.created) || s.meta.created; s.meta.lastBackup = Number(o.meta.lastBackup) || 0;
      var cn = o.meta.cnt; if (cn && typeof cn === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(cn.d))) s.meta.cnt = { d: cn.d, omdb: Number(cn.omdb) || 0, gem: Number(cn.gem) || 0, tmdb: Number(cn.tmdb) || 0, omLimit: !!cn.omLimit, gemLimit: !!cn.gemLimit }; }
    if (Array.isArray(o.qh)) s.qh = o.qh.map(function (x) { return String(x || '').trim().slice(0, 80); }).filter(Boolean).slice(0, 8);
    return s;
  }
  function load() {
    try { var raw = localStorage.getItem(KEY); if (raw) { S = normalizeState(JSON.parse(raw)); return; } } catch (e) { /* пошкоджено: починаємо наново */ }
    S = freshState();
  }
  var saveSeq = 0;
  function save(silent) {
    saveSeq++;
    try { localStorage.setItem(KEY, JSON.stringify(S)); saveFailed = false; } catch (e) { saveFailed = true; }
    if (!silent) emit();
  }
  // Власні добірки «Для двох» і «Сімейні» вбудовані: переносимо позначки й прибираємо дубль
  function mergeTwoCol() {
    var n = 0;
    Object.keys(S.cols).forEach(function (cid) {
      var c = S.cols[cid]; if (!c || c.del) return;
      var nm = String(c.name).trim(), flag = /^для\s*двох$/i.test(nm) ? 'two' : /^сімейні$/i.test(nm) ? 'fam' : '';
      if (!flag) return;
      Object.keys(S.items).forEach(function (k) { var it = S.items[k], i = it.cols.indexOf(cid); if (i >= 0) { it.cols.splice(i, 1); it[flag] = true; it.updatedAt = stamp(it.updatedAt); n++; } });
      c.del = true; c.upd = stamp(c.upd);
    });
    return n;
  }
  function init() { if (!S) load(); var before = JSON.stringify(S.cols); mergeTwoCol(); if (JSON.stringify(S.cols) !== before) save(true); FB.state = S; }


  // ---------- Gemini (необов'язково): переклад пошуку й опису ----------
  var GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
  FB.geminiDelays = [1000, 2000, 4000];
  FB.sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function gemKeyOf() { return (S.gemKey || '').trim(); }
  function setGemKey(k) { S.gemKey = String(k || '').trim().slice(0, 200); save(); }
  function foreignGemKey() { try { return (localStorage.getItem('nutriplan_user_gemini_key') || '').trim(); } catch (e) { return ''; } }
  function useForeignGemKey() { var k = foreignGemKey(); if (!k) return false; setGemKey(k); return true; }
  async function gemErrorDetail(res) {
    var raw = ''; try { raw = await res.text(); } catch (e) { return ''; }
    raw = String(raw || '').trim(); if (!raw) return '';
    try { var o = JSON.parse(raw); var em = o && o.error; var m = em && (em.message || em.status); if (m) return String(m).slice(0, 300); } catch (e2) { /* не JSON */ }
    return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  async function gemini(payload) {
    var key = gemKeyOf(); if (!key) throw err('NEED_GEMINI');
    var used = 0, lastErr = null, softErr = null;
    for (var mi = 0; mi < GEMINI_MODELS.length; mi++) {
      var model = GEMINI_MODELS[mi];
      for (;;) {
        var res;
        try {
          // ключ іде лише в заголовку, ніколи в адресі
          bump('gem');
          res = await FB.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(payload) });
        } catch (ne) {
          lastErr = softErr = err('GEM_NETWORK');
          if (used >= FB.geminiDelays.length) break;
          await FB.sleep(FB.geminiDelays[used++]); continue;
        }
        if (res.ok) return await res.json();
        lastErr = err('GEM_HTTP'); lastErr.status = res.status; lastErr.model = model; lastErr.detail = await gemErrorDetail(res);
        if (res.status === 404) break;
        if (res.status === 429) bump('gem', 'gemLimit');
        if (res.status === 429 || res.status >= 500) { softErr = lastErr; if (used >= FB.geminiDelays.length) break; await FB.sleep(FB.geminiDelays[used++]); continue; }
        throw lastErr;
      }
    }
    if (lastErr && lastErr.status === 404 && softErr) throw softErr;
    throw lastErr || err('GEM_HTTP');
  }
  async function geminiJson(prompt, schema) {
    var data = await gemini({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema } });
    var parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    var text = (parts || []).map(function (p) { return p.text || ''; }).join('');
    try { return JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()); } catch (e) { throw err('GEM_BAD'); }
  }
  function describeGemError(e) {
    var c = e && e.code, st = c === 'GEM_HTTP' ? e.status : 0;
    if (c === 'NEED_GEMINI') return 'Щоб шукати українською, додайте ключ Gemini у розділі «Ще». Без нього шукайте назву англійською.';
    if (c === 'GEM_NETWORK') return 'Немає зв’язку з Gemini. Перевірте інтернет і спробуйте ще раз.';
    if (c === 'GEM_BAD') return 'Gemini відповів незрозуміло. Спробуйте ще раз.';
    if (st === 400 || st === 401 || st === 403) {
      var d = String((e && e.detail) || ''), low = d.toLowerCase();
      if (/leak/.test(low)) return 'Google вимкнув цей ключ Gemini, бо він був у відкритому доступі. Створіть новий на aistudio.google.com/apikey.';
      if (/not valid|invalid/.test(low)) return 'Google вважає ключ Gemini недійсним. Скопіюйте його ще раз повністю.';
      if (/referer|referrer/.test(low)) return 'Ключ Gemini обмежено за сайтом. У Google AI Studio зніміть це обмеження.';
      return 'Gemini відхилив запит (код ' + st + ')' + (d ? ': «' + d.slice(0, 140) + '»' : '') + '.';
    }
    if (st === 404) return 'Жодна з моделей Gemini недоступна для цього ключа.';
    if (st === 429) return 'Перевищено ліміт запитів Gemini. Зачекайте хвилину й спробуйте ще раз.';
    if (st >= 500) return 'Моделі Gemini зараз перевантажені (код ' + st + '). Спробуйте ще раз за кілька хвилин.';
    return null;
  }
  function hasCyrillic(s) { return /[Ѐ-ӿ]/.test(String(s)); }
  async function translateQuery(q) {
    var k = q.toLowerCase().replace(/\s+/g, ' ').trim();
    if (S.tr[k]) return S.tr[k];
    var o = await geminiJson('Користувач шукає фільм або серіал за назвою, яку написав українською, російською чи латиницею з помилками: «' + q.replace(/[«»"]/g, '') + '». Поверни JSON з полями titles (від одного до трьох варіантів оригінальної назви так, як вона записана на IMDb, найімовірніший першим; для іноземних стрічок міжнародна англійська назва) та year (рік першого виходу, якщо ти певен, інакше порожній рядок). Нічого не вигадуй: якщо не впізнаєш, дай найближчі за звучанням варіанти.',
      { type: 'OBJECT', properties: { titles: { type: 'ARRAY', items: { type: 'STRING' } }, year: { type: 'STRING' } }, required: ['titles'] });
    var titles = (Array.isArray(o.titles) ? o.titles : []).map(function (x) { return String(x).trim(); }).filter(Boolean).slice(0, 3);
    if (!titles.length) throw err('NOT_FOUND');
    var rec = { titles: titles, year: /^\d{4}$/.test(String(o.year || '')) ? String(o.year) : '' };
    var keys = Object.keys(S.tr); if (keys.length >= 150) delete S.tr[keys[0]];
    S.tr[k] = rec; save(true); return rec;
  }
  async function translateItem(it) {
    var o = await geminiJson('Ти перекладач для додатка про кіно. Фільм або серіал: «' + it.title + '» (' + it.year + '). Сюжет англійською: ' + (it.plot || '(немає)') + '\nПоверни JSON: title_uk (загальновживана українська назва в Україні, лише якщо ти її достеменно знаєш, інакше порожній рядок; нічого не вигадуй) і plot_uk (природний переклад сюжету українською, без нових подробиць; порожній рядок, якщо сюжету немає).',
      { type: 'OBJECT', properties: { title_uk: { type: 'STRING' }, plot_uk: { type: 'STRING' } }, required: ['title_uk', 'plot_uk'] });
    return { titleUk: String(o.title_uk || '').trim().slice(0, 200), plotUk: String(o.plot_uk || '').trim().slice(0, 2500) };
  }
  function setTranslation(id, t) { var it = S.items[id]; if (!it) return; it.titleUk = t.titleUk || ''; it.plotUk = t.plotUk || ''; it.updatedAt = stamp(it.updatedAt); save(true); }
  async function testGemini() { var o = await geminiJson('Поверни JSON {"ok":"так"}', { type: 'OBJECT', properties: { ok: { type: 'STRING' } }, required: ['ok'] }); return !!o; }


  // ---------- TMDB (необов'язково): склад акторів із фото, схожі фільми, українські назви ----------
  function tmdbKeyOf() { return (S.tmdbKey || '').trim(); }
  function setTmdbKey(k) { S.tmdbKey = String(k || '').trim().slice(0, 600); catCache = {}; save(); }
  function tmdbImg(path, size) { return imgPath(path) ? 'https://image.tmdb.org/t/p/' + (size || 'w185') + path : ''; }
  // Широкі кадри для ПК: окремий невеликий кеш у цьому браузері (не входить у копію даних і синхронізацію)
  var backs = null;
  function backsLoad() { if (backs) return backs; try { backs = JSON.parse(localStorage.getItem('kinoman_backs') || '{}'); } catch (e) { backs = null; } if (!backs || typeof backs !== 'object' || Array.isArray(backs)) backs = {}; return backs; }
  function backOf(id) { return imgPath(backsLoad()[id]); }
  function backKnown(id) { return Object.prototype.hasOwnProperty.call(backsLoad(), id); }
  function setBack(id, path) {
    if (!isId(id)) return; var b = backsLoad(), p = imgPath(path); if (b[id] === p) return; b[id] = p;
    var ks = Object.keys(b); if (ks.length > 900) ks.slice(0, ks.length - 900).forEach(function (k) { delete b[k]; });
    try { localStorage.setItem('kinoman_backs', JSON.stringify(b)); } catch (e) { /* лише на цей сеанс */ }
  }
  async function fetchBack(it) {
    if (!it || !isId(it.id)) return ''; if (backKnown(it.id) || !tmdbKeyOf()) return backOf(it.id);
    if (it.tmdbId > 0 && (it.mt === 'movie' || it.mt === 'tv')) { var d = await tmdb('/' + it.mt + '/' + it.tmdbId, { language: 'uk-UA' }); setBack(it.id, d && d.backdrop_path); }
    else { var f = await tmdb('/find/' + it.id, { external_source: 'imdb_id', language: 'uk-UA' }), mv = (f && f.movie_results) || [], tv = (f && f.tv_results) || [], hit = (it.type === 'series' ? tv[0] : mv[0]) || mv[0] || tv[0]; setBack(it.id, hit && hit.backdrop_path); }
    return backOf(it.id);
  }
  async function tmdb(path, params) {
    var key = tmdbKeyOf(); if (!key) throw err('NEED_TMDB');
    var q = []; Object.keys(params || {}).forEach(function (k) { q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k])); });
    var headers = { Accept: 'application/json' };
    // довгий «API Read Access Token» іде в заголовку; короткий ключ API TMDB приймає лише в адресі
    if (key.length > 60) headers.Authorization = 'Bearer ' + key; else q.push('api_key=' + encodeURIComponent(key));
    var res;
    bump('tmdb');
    try { res = await FB.fetch('https://api.themoviedb.org/3' + path + (q.length ? '?' + q.join('&') : ''), { headers: headers }); } catch (e) { throw err('TMDB_NETWORK'); }
    if (!res.ok) { var e2 = err('TMDB_HTTP'); e2.status = res.status; throw e2; }
    try { return await res.json(); } catch (e3) { throw err('TMDB_NETWORK'); }
  }
  function describeTmdbError(e) {
    var c = e && e.code, st = e && e.status;
    if (c === 'NEED_TMDB') return 'Додайте ключ TMDB у розділі «Ще».';
    if (c === 'TMDB_NETWORK') return 'Немає зв’язку з TMDB. Перевірте інтернет і спробуйте ще раз.';
    if (c === 'TMDB_HTTP') {
      if (st === 401) return 'TMDB не прийняв ключ. Скопіюйте його повністю: це «API Read Access Token» або «API Key» зі сторінки themoviedb.org/settings/api.';
      if (st === 404) return 'TMDB не знайшов цей фільм.';
      if (st === 429) return 'TMDB просить трохи зачекати. Спробуйте за хвилину.';
      if (st >= 500) return 'TMDB зараз недоступний (код ' + st + '). Спробуйте пізніше.';
      return 'TMDB повернув помилку (код ' + st + ').';
    }
    return null;
  }
  function yearOf(d) { var m = /^(\d{4})/.exec(String(d || '')); return m ? m[1] : ''; }
  async function tmdbExtras(it) {
    var f = await tmdb('/find/' + it.id, { external_source: 'imdb_id', language: 'uk-UA' });
    var movies = Array.isArray(f.movie_results) ? f.movie_results : [], tvs = Array.isArray(f.tv_results) ? f.tv_results : [];
    var pickTv = it.type === 'series' ? !!tvs[0] : (!movies[0] && !!tvs[0]);
    var hit = pickTv ? tvs[0] : movies[0];
    if (!hit || !(hit.id > 0)) return { none: true };
    var mt = pickTv ? 'tv' : 'movie';
    var d = await tmdb('/' + mt + '/' + hit.id, { language: 'uk-UA', append_to_response: 'credits,recommendations,videos', include_video_language: 'uk,en,null' });
    setBack(it.id, d.backdrop_path || hit.backdrop_path);
    var cast = cleanCast(((d.credits && d.credits.cast) || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).slice(0, 14).map(function (c) { return { id: c.id, name: c.name, character: c.character, photo: c.profile_path }; }));
    var recs = cleanRecs(((d.recommendations && d.recommendations.results) || []).filter(function (r) { return r && r.poster_path; }).slice(0, 14).map(function (r) { var rm = r.media_type === 'tv' || (!r.media_type && mt === 'tv') ? 'tv' : 'movie'; return { tid: r.id, mt: rm, title: r.title || r.name, year: yearOf(r.release_date || r.first_air_date), poster: r.poster_path }; }));
    var title = clean(mt === 'tv' ? d.name : d.title), orig = clean(mt === 'tv' ? d.original_name : d.original_title);
    var vids = ((d.videos && d.videos.results) || []).filter(function (v) { return v && v.site === 'YouTube' && /^[\w-]{11}$/.test(String(v.key)) && (v.type === 'Trailer' || v.type === 'Teaser'); });
    vids.sort(function (a, b) { var sc = function (v) { return (v.iso_639_1 === 'uk' ? 0 : v.iso_639_1 === 'en' ? 2 : 4) + (v.type === 'Trailer' ? 0 : 1) - (v.official ? 0.5 : 0); }; return sc(a) - sc(b); });
    var seasonEps = {}, seasonAir = {}; (Array.isArray(d.seasons) ? d.seasons : []).forEach(function (x) { if (x && x.season_number > 0 && x.episode_count > 0) seasonEps[x.season_number] = x.episode_count; if (x && x.season_number > 0 && x.air_date) seasonAir[x.season_number] = x.air_date; });
    var na = d.next_episode_to_air, la = d.last_episode_to_air;
    var tvx = mt === 'tv' ? { seasonEps: cleanSeasonEps(seasonEps), nextAir: na ? cleanNextAir({ date: na.air_date, s: na.season_number, e: na.episode_number, name: na.name }) : null, tvStatus: String(d.status || '') } : { seasonEps: {}, nextAir: null, tvStatus: '' };
    var lastAir = mt === 'tv' && la ? cleanNextAir({ date: la.air_date, s: la.season_number, e: la.episode_number, name: la.name }) : null;
    var bc = mt === 'movie' && d.belongs_to_collection && d.belongs_to_collection.id > 0 && d.belongs_to_collection.name ? { id: Math.floor(d.belongs_to_collection.id), name: clean(d.belongs_to_collection.name).slice(0, 80) } : null;
    return { xv: 3, tcoll: bc, seasonAir: mt === 'tv' ? cleanSeasonAir(seasonAir) : {}, lastAir: lastAir, trailer: vids[0] ? vids[0].key : '', seasonEps: tvx.seasonEps, nextAir: tvx.nextAir, tvStatus: tvx.tvStatus, tmdbId: hit.id, mt: mt, titleUk: title && title !== it.title && /[Ѐ-ӿ]/.test(title) ? title : '', plotUk: /[Ѐ-ӿ]/.test(String(d.overview || '')) ? String(d.overview).trim().slice(0, 2500) : '', cast: cast, recs: recs };
  }
  function setExtras(id, ex) {
    var it = S.items[id]; if (!it || !ex || ex.none) return;
    it.tmdbId = ex.tmdbId; it.mt = ex.mt; it.cast = ex.cast; it.recs = ex.recs; it.trailer = ex.trailer || ''; it.seasonEps = ex.seasonEps || {}; it.nextAir = ex.nextAir || null; it.lastAir = ex.lastAir || null; it.tvStatus = ex.tvStatus || ''; it.seasonAir = ex.seasonAir || {}; it.tcoll = ex.tcoll || null; it.xv = ex.xv || 0; it.exAt = FB.now();
    if (it.status === 'seen' && it.type === 'series' && !it.doneS) it.doneS = airedSeason(it, it.seenAt);
    if (ex.titleUk && !it.titleUk) it.titleUk = ex.titleUk;
    if (ex.plotUk && !it.plotUk) it.plotUk = ex.plotUk;
    it.updatedAt = stamp(it.updatedAt); save(true);
  }
  // Оцінки IMDb для обкладинок каталогу: лише ті, що вже відомі (списки й відкриті картки), без нових запитів до OMDb
  function capMap(m, n) { var ks = Object.keys(m); for (var i = 0; i < ks.length - n; i++) delete m[ks[i]]; }
  function rememberImdbId(mt, tid, id) { if (!S.imk) S.imk = {}; var k = (mt === 'tv' ? 'tv' : 'movie') + ':' + Math.floor(Number(tid)); if (S.imk[k] === id) return; S.imk[k] = id; capMap(S.imk, 3000); save(true); }
  function rememberImdbRating(id, r) { if (r == null || !isId(id)) return; if (!S.imr) S.imr = {}; S.imr[id] = { r: r, at: FB.now() }; capMap(S.imr, 3000); save(true); }
  var libIdx = null, libIdxKey = '';
  function imdbFor(mt, tid) {
    var k = (mt === 'tv' ? 'tv' : 'movie') + ':' + Math.floor(Number(tid));
    var sig = saveSeq + '|' + Object.keys(S.items).length;
    if (!libIdx || libIdxKey !== sig) { libIdx = {}; libIdxKey = sig; Object.keys(S.items).forEach(function (id) { var it = S.items[id]; if (it.tmdbId > 0 && it.mt) libIdx[it.mt + ':' + it.tmdbId] = id; }); }
    var id = libIdx[k] || (S.imk && S.imk[k]); if (!id) return null;
    var lib = S.items[id]; if (lib && lib.ratings && lib.ratings.imdb != null) return lib.ratings.imdb;
    var c = S.imr && S.imr[id]; return c ? c.r : null;
  }
  // «Не цікавить»: приховані з каталогу (лише на цьому пристрої)
  function nopeKey(mt, tid) { return (mt === 'tv' ? 'tv' : 'movie') + ':' + Math.floor(Number(tid)); }
  function isNope(mt, tid) { return !!(S.nope && S.nope[nopeKey(mt, tid)]); }
  function setNope(mt, tid, on) { if (!S.nope) S.nope = {}; var k = nopeKey(mt, tid); if (on) S.nope[k] = FB.now(); else delete S.nope[k]; capMap(S.nope, 5000); save(); }
  function nopeCount() { return Object.keys(S.nope || {}).length; }
  function clearNope() { S.nope = {}; save(); }
  async function tmdbImdbId(mt, tid) {
    var d = await tmdb('/' + (mt === 'tv' ? 'tv' : 'movie') + '/' + Math.floor(Number(tid)) + '/external_ids', {});
    var id = clean(d.imdb_id); if (!isId(id)) throw err('NO_IMDB');
    rememberImdbId(mt, tid, id);
    return id;
  }
  // Каталог для головної: добірки TMDB, кеш на годину лише в пам’яті
  var catCache = {};
  var CATS = [['movie', 'Фільми'], ['tv', 'Серіали'], ['toon', 'Мультики']];
  // Мультики показуємо окремо, а шоу (реаліті, токшоу, новини) не показуємо зовсім
  var EXCL = { movie: [16], tv: [16, 10764, 10767, 10763] };
  function ext(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b || {}) o[k] = b[k]; return o; }
  function dates(mt, from, to) { var f = mt === 'tv' ? 'first_air_date' : 'primary_release_date', o = {}; if (from) o[f + '.gte'] = from; if (to) o[f + '.lte'] = to; return o; }
  function best(vc, extra) { return ext({ sort_by: 'vote_average.desc', 'vote_count.gte': vc }, extra); }
  function collDefs(cat) {
    var L = [], yAgo = ymd(FB.now() - 365 * 86400000);
    function add(id, title, mt, path, p, toon, limit) { L.push({ id: id, title: title, mt: mt, path: path, p: p || {}, toon: !!toon, limit: limit || 0 }); }
    if (cat === 'tv') {
      add('t-trend', 'Топ-10 серіалів тижня', 'tv', '/trending/tv/week', {}, 0, 10); L[L.length - 1].top = true;
      add('t-now', 'Виходять зараз', 'tv', '/tv/on_the_air');
      add('t-top', 'Топ 100 серіалів за рейтингом', 'tv', '/discover/tv', best(1000), 0, 100);
      add('t-ua', 'Українські серіали', 'tv', '/discover/tv', { with_origin_country: 'UA' });
      add('t-pop', 'Популярні', 'tv', '/tv/popular');
      add('t-gems', 'Приховані перлини', 'tv', '/discover/tv', best(200, { 'vote_average.gte': 7.8, 'vote_count.lte': 1500 }));
      add('t-uatop', 'Українські серіали: топ 100 за рейтингом', 'tv', '/discover/tv', best(15, { with_origin_country: 'UA' }), 0, 100);
      add('t-2020', 'Найкращі 2020-х', 'tv', '/discover/tv', best(500, dates('tv', '2020-01-01', '2029-12-31')));
      add('t-2010', 'Найкращі 2010-х', 'tv', '/discover/tv', best(800, dates('tv', '2010-01-01', '2019-12-31')));
      add('t-2000', 'Найкращі 2000-х', 'tv', '/discover/tv', best(500, dates('tv', '2000-01-01', '2009-12-31')));
      add('t-1990', 'Класика 90-х', 'tv', '/discover/tv', best(300, dates('tv', '1990-01-01', '1999-12-31')));
      add('t-crime', 'Найкращі кримінальні', 'tv', '/discover/tv', best(800, { with_genres: '80' }));
      add('t-drama', 'Найкращі драми', 'tv', '/discover/tv', best(1000, { with_genres: '18' }));
      add('t-scifi', 'Фантастика й фентезі', 'tv', '/discover/tv', best(800, { with_genres: '10765' }));
      add('t-comedy', 'Найкращі комедії', 'tv', '/discover/tv', best(500, { with_genres: '35' }));
      add('t-action', 'Бойовики й пригоди', 'tv', '/discover/tv', best(800, { with_genres: '10759' }));
      add('t-mystery', 'Детективи й містика', 'tv', '/discover/tv', best(500, { with_genres: '9648' }));
      add('t-short', 'Легкі на вечір: серії до 30 хвилин', 'tv', '/discover/tv', best(300, { 'with_runtime.lte': 30 }));
    } else if (cat === 'toon') {
      add('c-trend', 'Топ-10 мультфільмів зараз', 'movie', '/discover/movie', ext({ with_genres: '16', sort_by: 'popularity.desc', 'vote_count.gte': 20 }, dates('movie', ymd(FB.now() - 240 * 86400000), ymd(FB.now()))), 1, 10); L[L.length - 1].top = true;
      add('c-pop', 'Мультфільми: популярні', 'movie', '/discover/movie', { with_genres: '16' }, 1);
      add('c-new', 'Нові мультфільми', 'movie', '/discover/movie', ext({ with_genres: '16' }, dates('movie', yAgo, '')), 1);
      add('c-top', 'Топ 100 мультфільмів за рейтингом', 'movie', '/discover/movie', best(1000, { with_genres: '16' }), 1, 100);
      add('c-ua', 'Українські мультфільми', 'movie', '/discover/movie', { with_genres: '16', with_origin_country: 'UA' }, 1);
      // Топ 100 за віком: вікові рейтинги США (у TMDB вони є майже для всіх мультфільмів)
      add('c-age0', 'Топ 100 для малечі (0+)', 'movie', '/discover/movie', best(150, { with_genres: '16', certification_country: 'US', certification: 'G' }), 1, 100);
      add('c-age6', 'Топ 100 для дітей (6+)', 'movie', '/discover/movie', best(300, { with_genres: '16', certification_country: 'US', certification: 'PG' }), 1, 100);
      add('c-age12', 'Топ 100 для підлітків (12+)', 'movie', '/discover/movie', best(100, { with_genres: '16', certification_country: 'US', certification: 'PG-13' }), 1, 100);
      add('c-age16', 'Топ 100 для дорослих (16+)', 'movie', '/discover/movie', best(50, { with_genres: '16', certification_country: 'US', certification: 'R|NC-17' }), 1, 100);
      add('c-fam', 'Для всієї родини', 'movie', '/discover/movie', { with_genres: '16,10751' }, 1);
      add('c-old', 'Класичні мультфільми', 'movie', '/discover/movie', best(500, ext({ with_genres: '16' }, dates('movie', '', '1999-12-31'))), 1);
      add('c-spop', 'Мультсеріали: популярні', 'tv', '/discover/tv', { with_genres: '16' }, 1);
      add('c-stop', 'Топ 100 мультсеріалів за рейтингом', 'tv', '/discover/tv', best(200, { with_genres: '16' }), 1, 100);
      add('c-scom', 'Комедійні мультсеріали', 'tv', '/discover/tv', { with_genres: '16,35' }, 1);
      add('c-am', 'Аніме: фільми', 'movie', '/discover/movie', best(300, { with_genres: '16', with_original_language: 'ja' }), 1);
      add('c-as', 'Аніме: серіали', 'tv', '/discover/tv', best(300, { with_genres: '16', with_original_language: 'ja' }), 1);
    } else {
      add('m-trend', 'Топ-10 фільмів тижня', 'movie', '/trending/movie/week', {}, 0, 10); L[L.length - 1].top = true;
      add('m-now', 'Зараз у кінотеатрах', 'movie', '/movie/now_playing', { region: 'UA' });
      add('m-top', 'Топ 100 фільмів за рейтингом', 'movie', '/discover/movie', best(5000), 0, 100);
      add('m-ua', 'Українське кіно', 'movie', '/discover/movie', { with_origin_country: 'UA', without_genres: '16' });
      add('m-pop', 'Популярні', 'movie', '/movie/popular');
      add('m-gems', 'Приховані перлини', 'movie', '/discover/movie', best(300, { 'vote_average.gte': 7.4, 'vote_count.lte': 2500 }));
      L.push({ id: 'm-oscar', title: 'Оскар: найкращий фільм', mt: 'movie', path: '', p: {}, toon: false, limit: 0, oscar: true });
      add('m-uatop', 'Українське кіно: топ 100 за рейтингом', 'movie', '/discover/movie', best(30, { with_origin_country: 'UA', without_genres: '16' }), 0, 100);
      add('m-2020', 'Найкращі 2020-х', 'movie', '/discover/movie', best(1000, dates('movie', '2020-01-01', '2029-12-31')));
      add('m-2010', 'Найкращі 2010-х', 'movie', '/discover/movie', best(2000, dates('movie', '2010-01-01', '2019-12-31')));
      add('m-2000', 'Найкращі 2000-х', 'movie', '/discover/movie', best(2000, dates('movie', '2000-01-01', '2009-12-31')));
      add('m-1990', 'Найкращі 90-х', 'movie', '/discover/movie', best(1500, dates('movie', '1990-01-01', '1999-12-31')));
      add('m-1980', 'Класика 80-х', 'movie', '/discover/movie', best(800, dates('movie', '1980-01-01', '1989-12-31')));
      add('m-old', 'Золота класика до 1980', 'movie', '/discover/movie', best(800, dates('movie', '', '1979-12-31')));
      add('m-short', 'Короткі: до 95 хвилин', 'movie', '/discover/movie', best(800, { 'with_runtime.lte': 95, 'with_runtime.gte': 60 }));
      add('m-fam', 'Для сімейного перегляду', 'movie', '/discover/movie', best(1000, { with_genres: '10751' }));
      add('m-com', 'Найкращі комедії', 'movie', '/discover/movie', best(2000, { with_genres: '35' }));
      add('m-thr', 'Найкращі трилери', 'movie', '/discover/movie', best(2000, { with_genres: '53' }));
      add('m-sf', 'Найкраща фантастика', 'movie', '/discover/movie', best(2000, { with_genres: '878' }));
      add('m-hor', 'Найкращі жахи', 'movie', '/discover/movie', best(1500, { with_genres: '27' }));
      add('m-act', 'Найкращі бойовики', 'movie', '/discover/movie', best(2000, { with_genres: '28' }));
      add('m-dra', 'Найкращі драми', 'movie', '/discover/movie', best(3000, { with_genres: '18' }));
    }
    // Новорічні: взимку (листопад–січень) стоять одразу після топу, решту року нижче
    var mon = new Date(FB.now()).getMonth(), season = mon >= 10 || mon === 0, ny = null;
    if (cat === 'toon') ny = { id: 'c-ny', title: 'Новорічні мультфільми', mt: 'movie', path: '/discover/movie', p: { with_genres: '16', 'vote_count.gte': 80 }, toon: true, limit: 0 };
    else if (cat !== 'tv') ny = { id: 'm-ny', title: 'Новорічні й різдвяні фільми', mt: 'movie', path: '/discover/movie', p: { 'vote_count.gte': 300 }, toon: false, limit: 0 };
    if (ny) { ny.kw = ['christmas', "new year's eve"]; ny.drop = ['ru']; ny.sorts = true; L.splice(season ? 1 : Math.min(L.length, 9), 0, ny); }
    return L;
  }
  // Топові студії анімації (ідентифікатори компаній TMDB); вибір студії не зачіпає фільтр «Без аніме й Азії»
  var STUDIOS = [['pixar', 'Pixar', 3], ['wda', 'Disney Animation', 6125], ['dw', 'DreamWorks', 521], ['illum', 'Illumination', 6704], ['sony', 'Sony Animation', 2251], ['bluesky', 'Blue Sky', 9383], ['laika', 'Laika', 11537], ['aardman', 'Aardman', 297], ['ghibli', 'Studio Ghibli', 10342]];
  // Серіали: телеканали й стрімінги (ідентифікатори мереж TMDB)
  var NETWORKS = [['hbo', 'HBO', 49], ['netflix', 'Netflix', 213], ['apple', 'Apple TV+', 2552], ['prime', 'Prime Video', 1024], ['disney', 'Disney+', 2739], ['hulu', 'Hulu', 453], ['amc', 'AMC', 174], ['fx', 'FX', 88], ['bbc', 'BBC', 4]];
  function studios(cat) { return (cat === 'tv' ? NETWORKS : STUDIOS).map(function (s) { return { id: (cat === 'tv' ? 'n-' : 's-') + s[0], name: s[1] }; }); }
  function studioDef(id) {
    var i;
    for (i = 0; i < STUDIOS.length; i++) if ('s-' + STUDIOS[i][0] === id) return { id: id, title: STUDIOS[i][1] + ': найкращі за рейтингом', mt: 'movie', path: '/discover/movie', p: best(100, { with_genres: '16', with_companies: String(STUDIOS[i][2]) }), toon: true, studio: true, limit: 100 };
    for (i = 0; i < NETWORKS.length; i++) if ('n-' + NETWORKS[i][0] === id) return { id: id, title: NETWORKS[i][1] + ': найкращі серіали за рейтингом', mt: 'tv', path: '/discover/tv', p: best(300, { with_networks: String(NETWORKS[i][2]) }), toon: false, studio: true, limit: 100 };
    return null;
  }
  function collDef(id) { var s = studioDef(id); if (s) return s; var cs = ['movie', 'tv', 'toon']; for (var i = 0; i < cs.length; i++) { var L = collDefs(cs[i]); for (var j = 0; j < L.length; j++) if (L[j].id === id) return L[j]; } return null; }
  // Мультики: за бажанням без аніме та азійської анімації (мова оригіналу ja, zh, ko)
  // Завжди увімкнено; аніме й азійські мультики відкриваються через «Студії» (Ghibli тощо)
  var ASIA = ['ja', 'zh', 'cn', 'ko'], west = true;
  function toonWest() { return west; }
  function setToonWest(v) { west = !!v; catCache = {}; }
  function tmdbItems(d, mt, skip, drop) {
    return (Array.isArray(d.results) ? d.results : []).filter(function (r) {
      if (!r || !(r.id > 0) || !imgPath(r.poster_path) || !clean(r.title || r.name)) return false;
      if (drop && drop.indexOf(r.original_language) >= 0) return false;
      return !(skip && Array.isArray(r.genre_ids) && r.genre_ids.some(function (g) { return skip.indexOf(g) >= 0; }));
    }).map(function (r) {
      var v = Number(r.vote_average); return { tid: Math.floor(r.id), mt: mt, title: clean(r.title || r.name), year: yearOf(r.release_date || r.first_air_date), poster: r.poster_path, vote: v > 0 ? round1(v) : null, back: imgPath(r.backdrop_path), plot: clean(r.overview).slice(0, 420) };
    });
  }
  // Одна добірка, сторінка за сторінкою (до 10 сторінок, по ~20 фільмів)
  // Фільтр «Топ N» за роком ('y2023') або десятиліттям ('d2010')
  function yearSpan(yr) {
    var m = /^([yd])(\d{4})$/.exec(String(yr || '')), a = m ? Number(m[2]) : 0; if (!m || a < 1900 || a > 2100) return null;
    return m[1] === 'y' ? { key: 'y' + a, from: a + '-01-01', to: a + '-12-31', dec: false } : { key: 'd' + a, from: a + '-01-01', to: (a + 9) + '-12-31', dec: true };
  }
  // Переможці «Оскара» в номінації «Найкращий фільм», від новіших до старіших (рік виходу фільму)
  var OSCARS = [[2025, "One Battle After Another"], [2024, "Anora"], [2023, "Oppenheimer"], [2022, "Everything Everywhere All at Once"], [2021, "CODA"], [2020, "Nomadland"], [2019, "Parasite"], [2018, "Green Book"], [2017, "The Shape of Water"], [2016, "Moonlight"], [2015, "Spotlight"], [2014, "Birdman"], [2013, "12 Years a Slave"], [2012, "Argo"], [2011, "The Artist"], [2010, "The King's Speech"], [2008, "The Hurt Locker"], [2008, "Slumdog Millionaire"], [2007, "No Country for Old Men"], [2006, "The Departed"], [2004, "Crash"], [2004, "Million Dollar Baby"], [2003, "The Lord of the Rings: The Return of the King"], [2002, "Chicago"], [2001, "A Beautiful Mind"], [2000, "Gladiator"], [1999, "American Beauty"], [1998, "Shakespeare in Love"], [1997, "Titanic"], [1996, "The English Patient"], [1995, "Braveheart"], [1994, "Forrest Gump"], [1993, "Schindler's List"], [1992, "Unforgiven"], [1991, "The Silence of the Lambs"], [1990, "Dances with Wolves"], [1989, "Driving Miss Daisy"], [1988, "Rain Man"], [1987, "The Last Emperor"], [1986, "Platoon"], [1985, "Out of Africa"], [1984, "Amadeus"], [1983, "Terms of Endearment"], [1982, "Gandhi"], [1981, "Chariots of Fire"], [1980, "Ordinary People"], [1979, "Kramer vs. Kramer"], [1978, "The Deer Hunter"], [1977, "Annie Hall"], [1976, "Rocky"], [1975, "One Flew Over the Cuckoo's Nest"], [1974, "The Godfather Part II"], [1973, "The Sting"], [1972, "The Godfather"], [1971, "The French Connection"], [1970, "Patton"], [1969, "Midnight Cowboy"], [1968, "Oliver!"], [1967, "In the Heat of the Night"], [1966, "A Man for All Seasons"], [1965, "The Sound of Music"], [1964, "My Fair Lady"], [1963, "Tom Jones"], [1962, "Lawrence of Arabia"], [1961, "West Side Story"], [1960, "The Apartment"], [1959, "Ben-Hur"], [1958, "Gigi"], [1957, "The Bridge on the River Kwai"], [1956, "Around the World in 80 Days"], [1955, "Marty"], [1954, "On the Waterfront"], [1953, "From Here to Eternity"], [1952, "The Greatest Show on Earth"], [1951, "An American in Paris"], [1950, "All About Eve"], [1949, "All the King's Men"], [1948, "Hamlet"], [1947, "Gentleman's Agreement"], [1946, "The Best Years of Our Lives"], [1945, "The Lost Weekend"], [1944, "Going My Way"], [1942, "Casablanca"], [1942, "Mrs. Miniver"], [1941, "How Green Was My Valley"], [1940, "Rebecca"], [1939, "Gone with the Wind"], [1938, "You Can't Take It with You"], [1937, "The Life of Emile Zola"], [1936, "The Great Ziegfeld"], [1935, "Mutiny on the Bounty"], [1934, "It Happened One Night"], [1933, "Cavalcade"], [1932, "Grand Hotel"], [1931, "Cimarron"], [1930, "All Quiet on the Western Front"], [1929, "The Broadway Melody"], [1927, "Wings"]];
  async function oscarPage(page) {
    if (!S.osc) S.osc = {};
    var part = OSCARS.slice((page - 1) * 20, page * 20);
    var items = await Promise.all(part.map(async function (o) {
      var k = o[0] + ':' + o[1], c = S.osc[k];
      if (c && c.tid) return c;
      if (c && c.none && FB.now() - c.at < 7 * 86400000) return null;
      var d = await tmdb('/search/movie', { query: o[1], primary_release_year: o[0], language: 'uk-UA', include_adult: 'false' }).catch(function () { return null; });
      if (d && !(d.results || []).length) d = await tmdb('/search/movie', { query: o[1], year: o[0] + 1, language: 'uk-UA', include_adult: 'false' }).catch(function () { return null; });
      var x = d ? tmdbItems(d, 'movie', null, null)[0] : null;
      S.osc[k] = x ? x : { none: true, at: FB.now() };
      return x || null;
    }));
    save(true);
    return { items: items.filter(Boolean).map(function (x) { return ext(x, {}); }), more: page * 20 < OSCARS.length };
  }
  // Теми TMDB шукаємо за назвою (а не за номером) і запам’ятовуємо в цьому браузері
  var kwMem = null;
  async function kwIds(names) {
    if (!kwMem) { try { kwMem = JSON.parse(localStorage.getItem('kinoman_kw') || '{}') || {}; } catch (e) { kwMem = {}; } }
    var out = [], dirty = false;
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      if (!(kwMem[n] > 0)) {
        var d = await tmdb('/search/keyword', { query: n, page: 1 }), rs = Array.isArray(d.results) ? d.results : [];
        var hit = rs.filter(function (r) { return r && String(r.name || '').toLowerCase() === n; })[0];
        if (hit && hit.id > 0) { kwMem[n] = Math.floor(hit.id); dirty = true; }
      }
      if (kwMem[n] > 0) out.push(kwMem[n]);
    }
    if (dirty) { try { localStorage.setItem('kinoman_kw', JSON.stringify(kwMem)); } catch (e) { /* лише на цей сеанс */ } }
    return out;
  }
  // Фільтри для підбірок з def.sorts: жанр (id TMDB) і віковий рейтинг США (certification.lte)
  var COLL_GENRES = [['35', 'Комедія'], ['10751', 'Сімейний'], ['10749', 'Мелодрама'], ['18', 'Драма'], ['14', 'Фентезі'], ['12', 'Пригоди'], ['28', 'Бойовик'], ['27', 'Жахи']];
  var COLL_AGES = [['G', '0+ для всіх'], ['PG', 'до 6+'], ['PG-13', 'до 12+'], ['R', 'до 16+']];
  function pick(list, v) { return list.some(function (o) { return o[0] === v; }) ? v : ''; }
  async function collection(id, page, yr, opt) {
    if (typeof opt === 'string') opt = { sort: opt }; opt = opt || {};
    var def = collDef(id); if (!def) return { items: [], more: false };
    if (def.oscar) { page = Math.max(1, Math.min(10, Math.floor(Number(page)) || 1)); var ok0 = 'c:' + id + ':' + page, oc = catCache[ok0]; if (oc && FB.now() - oc.t < 3600000) return oc.res; var ores = await oscarPage(page); catCache[ok0] = { t: FB.now(), res: ores }; return ores; }
    page = Math.max(1, Math.min(10, Math.floor(Number(page)) || 1)); if (def.limit) page = 1;
    var span = def.limit ? yearSpan(yr) : null, byVote = !!def.sorts && opt.sort === 'rating', gen = def.sorts ? pick(COLL_GENRES, opt.genre) : '', age = def.sorts ? pick(COLL_AGES, opt.age) : '';
    var drop = def.toon && !def.studio && west ? ASIA : null; if (def.drop) drop = (drop || []).concat(def.drop);
    var ck = 'c:' + id + ':' + page + (span ? ':' + span.key : '') + (drop ? ':w' : '') + (byVote ? ':r' : '') + (gen ? ':g' + gen : '') + (age ? ':a' + age : ''), c = catCache[ck]; if (c && FB.now() - c.t < 3600000) return c.res;
    var p = ext({ language: 'uk-UA', page: page, include_adult: 'false' }, def.p), disc = /^\/discover\//.test(def.path), skip = def.toon ? null : EXCL[def.mt];
    if (span) {
      p = ext(p, dates(def.mt, span.from, span.to));
      // за один рік голосів менше, ніж за всі роки, тому поріг м’якший
      var vc = Number(p['vote_count.gte']); if (vc > 0) p['vote_count.gte'] = Math.max(30, Math.round(vc / (span.dec ? 3 : 8)));
    }
    if (byVote) p.sort_by = 'vote_average.desc'; // підбірки з перемикачем: за рейтингом замість популярності
    if (gen) p.with_genres = p.with_genres ? p.with_genres + ',' + gen : gen;
    if (age) { p.certification_country = 'US'; p['certification.lte'] = age; }
    if (disc) { if (!p.sort_by) p.sort_by = 'popularity.desc'; if (skip) p.without_genres = skip.join('|'); }
    if (def.kw) { var kws = await kwIds(def.kw); if (!kws.length) return { items: [], more: false }; p.with_keywords = kws.join('|'); }
    var res;
    if (def.limit) {
      // «Топ N»: кілька сторінок за раз, з нумерацією місць
      var first = await tmdb(def.path, ext(p, { page: 1 })), last = Math.min(Math.ceil(def.limit / 20) + 1 + (drop ? 6 : 0), Number(first.total_pages) || 1), more = [];
      for (var pg = 2; pg <= last; pg++) more.push(tmdb(def.path, ext(p, { page: pg })));
      var ds = [first].concat(await Promise.all(more)), seen = {}, all = [];
      ds.forEach(function (d) { tmdbItems(d, def.mt, skip, drop).forEach(function (x) { if (!seen[x.tid]) { seen[x.tid] = 1; all.push(x); } }); });
      res = { items: all.slice(0, def.limit).map(function (x, i) { x.rank = i + 1; return x; }), more: false };
    } else {
      var d = await tmdb(def.path, p);
      res = { items: tmdbItems(d, def.mt, skip, drop), more: page < Math.min(10, Number(d.total_pages) || 1) };
    }
    catCache[ck] = { t: FB.now(), res: res }; return res;
  }
  // Підказки під час набору: TMDB шукає і українською, і англійською
  var sugCache = {}, sugKeys = [];
  async function suggest(q) {
    q = clean(q).slice(0, 80); if (q.length < 2) return [];
    var ck = q.toLowerCase(); if (sugCache[ck]) return sugCache[ck];
    var d = await tmdb('/search/multi', { query: q, language: 'uk-UA', include_adult: 'false', page: 1 });
    var res = Array.isArray(d.results) ? d.results : [];
    var items = res.filter(function (r) { return r && r.id > 0 && (r.media_type === 'movie' || r.media_type === 'tv') && clean(r.title || r.name); }).slice(0, 8).map(function (r) {
      var title = clean(r.title || r.name), orig = clean(r.original_title || r.original_name), v = Number(r.vote_average);
      return { tid: Math.floor(r.id), mt: r.media_type, title: title, orig: orig && orig !== title ? orig : '', year: yearOf(r.release_date || r.first_air_date), poster: imgPath(r.poster_path), vote: v > 0 ? round1(v) : null };
    });
    // актори й режисери: окремий список, щоб пошук за прізвищем вів на сторінку людини
    items.people = res.filter(function (r) { return r && r.id > 0 && r.media_type === 'person' && clean(r.name); }).slice(0, 3).map(function (r) {
      return { pid: Math.floor(r.id), name: clean(r.name).slice(0, 80), photo: imgPath(r.profile_path), dept: r.known_for_department === 'Directing' ? 'Режисер' : r.known_for_department === 'Acting' ? 'Актор' : '' };
    });
    items.peopleFirst = !!(res[0] && res[0].media_type === 'person');
    sugCache[ck] = items; sugKeys.push(ck); if (sugKeys.length > 60) delete sugCache[sugKeys.shift()];
    return items;
  }
  // Підбір за жанром, десятиліттям і рейтингом
  var TV_GENRE = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 27: 9648, 53: 9648, 10749: 18 };
  async function discover(mt, o, page) {
    mt = mt === 'tv' ? 'tv' : 'movie'; o = o || {}; page = Math.max(1, Math.min(10, Math.floor(Number(page)) || 1));
    var p = { language: 'uk-UA', sort_by: 'popularity.desc', include_adult: 'false', page: page };
    var g = Math.floor(Number(o.genre) || 0); if (g > 0) p.with_genres = mt === 'tv' && TV_GENRE[g] ? TV_GENRE[g] : g;
    if (o.anime) { p.with_genres = 16; p.with_original_language = 'ja'; }
    var skip = (g === 16 || o.anime) ? (mt === 'tv' ? [10764, 10767, 10763] : []) : EXCL[mt]; if (skip && skip.length) p.without_genres = skip.join('|');
    var dec = Math.floor(Number(o.decade) || 0), df = mt === 'tv' ? 'first_air_date' : 'primary_release_date';
    if (dec === 1) { p[df + '.lte'] = '1979-12-31'; } else if (dec >= 1980) { p[df + '.gte'] = dec + '-01-01'; p[df + '.lte'] = (dec + 9) + '-12-31'; }
    var mv = Number(o.minVote) || 0; if (mv > 0) { p['vote_average.gte'] = mv; p['vote_count.gte'] = 150; p.sort_by = 'vote_average.desc'; }
    var ck = 'd:' + mt + ':' + JSON.stringify(p), c = catCache[ck]; if (c && FB.now() - c.t < 3600000) return c.res;
    var d = await tmdb('/discover/' + mt, p);
    var res = { items: tmdbItems(d, mt, skip), more: page < Math.min(10, Number(d.total_pages) || 1) };
    catCache[ck] = { t: FB.now(), res: res }; return res;
  }
  // Сторінка актора
  function deptOf(d) { var k = clean(d && d.known_for_department); return k === 'Directing' ? 'dir' : k === 'Acting' ? 'act' : ''; }
  // Майбутні прем’єри людини: режисерські роботи завжди, ролі — якщо це не суто режисер
  function futureCredits(cc, dept) {
    var today = ymd(FB.now()), seen = {}, out = [];
    var take = function (c, job) {
      if (!c || !(c.id > 0) || (c.media_type !== 'movie' && c.media_type !== 'tv')) return;
      var date = String(c.release_date || c.first_air_date || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return;
      var title = clean(c.title || c.name); if (!title) return;
      var k = c.media_type + c.id; if (seen[k]) return; seen[k] = 1;
      out.push({ tid: Math.floor(c.id), mt: c.media_type, title: title.slice(0, 120), date: date, poster: imgPath(c.poster_path), job: job });
    };
    ((cc && cc.crew) || []).forEach(function (c) { if (c && c.job === 'Director') take(c, 'dir'); });
    if (dept !== 'dir') ((cc && cc.cast) || []).forEach(function (c) {
      if (!c || /\b(self|himself|herself)\b/i.test(String(c.character || ''))) return;
      if (Array.isArray(c.genre_ids) && c.genre_ids.some(function (g) { return g === 10767 || g === 10763 || g === 10764 || g === 99; })) return;
      take(c, 'act');
    });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).slice(0, 20);
  }
  async function person(pid) {
    pid = Math.floor(Number(pid)); if (!(pid > 0)) throw err('TMDB_HTTP');
    var d = await tmdb('/person/' + pid, { language: 'uk-UA', append_to_response: 'combined_credits' });
    var bio = clean(d.biography);
    if (!bio) { try { var en = await tmdb('/person/' + pid, { language: 'en-US' }); bio = clean(en.biography); } catch (e) { /* без біографії */ } }
    var cc = d.combined_credits || {}, dept = deptOf(d);
    var ok = function (c) { return c && c.id > 0 && (c.media_type === 'movie' || c.media_type === 'tv') && imgPath(c.poster_path) && clean(c.title || c.name); };
    var uniq = function () { var seen = {}; return function (c) { var k = c.media_type + c.id; if (seen[k]) return false; seen[k] = 1; return true; }; };
    var row = function (c, role) { var v = Number(c.vote_average); return { tid: Math.floor(c.id), mt: c.media_type, title: clean(c.title || c.name), year: yearOf(c.release_date || c.first_air_date), poster: c.poster_path, vote: v > 0 ? round1(v) : null, character: clean(role).slice(0, 80) }; };
    // Режисерські роботи: уся фільмографія від новіших до старіших (ще не випущені — нагорі)
    var when = function (c) { return String(c.release_date || c.first_air_date || '9999'); };
    var directed = (cc.crew || []).filter(function (c) { return ok(c) && c.job === 'Director'; }).filter(uniq()).sort(function (a, b) { var x = when(a), y = when(b); return x < y ? 1 : x > y ? -1 : 0; }).slice(0, 80).map(function (c) { return row(c, ''); });
    var known = (cc.cast || []).filter(ok);
    known.sort(function (a, b) { return (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0); });
    known = known.filter(uniq()).slice(0, 40).map(function (c) { return row(c, c.character); });
    return { id: pid, name: clean(d.name).slice(0, 80), photo: imgPath(d.profile_path), bio: bio.slice(0, 3000), born: /^\d{4}-\d{2}-\d{2}$/.test(String(d.birthday)) ? d.birthday : '', place: clean(d.place_of_birth).slice(0, 120), dept: dept, directed: directed, known: known, soon: futureCredits(cc, dept) };
  }
  // Людина за іменем (режисер із картки фільму): спершу точний збіг імені, серед них — режисери
  async function findPerson(name) {
    name = clean(name).slice(0, 80); if (name.length < 2) return null;
    var d = await tmdb('/search/person', { query: name, language: 'uk-UA', include_adult: 'false' }), rs = (Array.isArray(d.results) ? d.results : []).filter(function (r) { return r && r.id > 0; });
    var low = name.toLowerCase(), exact = rs.filter(function (r) { return clean(r.name).toLowerCase() === low || clean(r.original_name).toLowerCase() === low; }), pool = exact.length ? exact : rs;
    var hit = pool.filter(function (r) { return r.known_for_department === 'Directing'; })[0] || pool[0];
    return hit ? { id: Math.floor(hit.id), name: clean(hit.name) || name, photo: imgPath(hit.profile_path) } : null;
  }
  // ---------- Стежу: актори й режисери, чиї майбутні фільми показуємо в «Скоро» ----------
  // Список людей входить у копію даних і синхронізацію; їхні прем’єри — невеликий кеш у цьому браузері
  var folMem = null;
  function folLoad() { if (folMem) return folMem; try { folMem = JSON.parse(localStorage.getItem('kinoman_fol') || '{}'); } catch (e) { folMem = null; } if (!folMem || typeof folMem !== 'object' || Array.isArray(folMem)) folMem = {}; return folMem; }
  function folSave() { try { localStorage.setItem('kinoman_fol', JSON.stringify(folMem)); } catch (e) { /* лише на цей сеанс */ } }
  function mergeFol(f) { var ff = cleanFol(f); Object.keys(ff).forEach(function (k) { var x = ff[k], ex = S.fol[k]; if (!ex || x.upd > ex.upd) S.fol[k] = x; }); }
  function followed() { return Object.keys(S.fol || {}).map(function (k) { var p = S.fol[k]; return p.del ? null : { id: Number(k), name: p.name, photo: p.photo, dept: p.dept, at: p.at }; }).filter(Boolean).sort(function (a, b) { return b.at - a.at; }); }
  function isFollowed(pid) { var p = (S.fol || {})[String(Math.floor(Number(pid)))]; return !!(p && !p.del); }
  var FOL_MAX = 60;
  function setFollow(p, on, soon) {
    var k = String(Math.floor(Number(p && p.id))); if (!/^[1-9]\d{0,8}$/.test(k)) return false;
    if (!S.fol) S.fol = {};
    var ex = S.fol[k], t = stamp(ex && ex.upd);
    if (on) {
      if (!clean(p.name) || (followed().length >= FOL_MAX && !(ex && !ex.del))) return false;
      S.fol[k] = { name: clean(p.name).slice(0, 80), photo: imgPath(p.photo), dept: p.dept === 'dir' ? 'dir' : p.dept === 'act' ? 'act' : '', at: ex && !ex.del ? ex.at : t, upd: t, del: false };
      if (Array.isArray(soon)) { folLoad()[k] = { at: FB.now(), items: soon }; folSave(); }
    } else if (ex) { ex.del = true; ex.upd = t; delete folLoad()[k]; folSave(); }
    save(); return !!on;
  }
  // Раз на добу перевіряємо, чи не з’явилися нові анонси (по кілька людей за раз)
  async function refreshFollowed(max) {
    if (!tmdbKeyOf()) return 0;
    var mem = folLoad(), t = FB.now(), n = 0, todo = followed().filter(function (p) { var c = mem[p.id]; return !c || t - c.at > 86400000; }).slice(0, max || 8);
    for (var i = 0; i < todo.length; i++) {
      try { var cc = await tmdb('/person/' + todo[i].id + '/combined_credits', { language: 'uk-UA' }); mem[todo[i].id] = { at: FB.now(), items: futureCredits(cc, todo[i].dept) }; n++; } catch (e) { break; }
    }
    if (n) folSave();
    return n;
  }
  function folUpcoming() {
    var mem = folLoad(), today = ymd(FB.now()), out = [], seen = {};
    followed().forEach(function (p) {
      var c = mem[p.id]; if (!c || !Array.isArray(c.items)) return;
      c.items.forEach(function (x) {
        if (!x || !(x.tid > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.date)) || x.date < today || daysBetween(today, x.date) > 540) return;
        var mt = x.mt === 'tv' ? 'tv' : 'movie', k = mt + x.tid; if (seen[k] || tmdbStatus(mt, x.tid) || isNope(mt, x.tid)) return; seen[k] = 1;
        out.push({ fol: true, pid: p.id, who: p.name, date: x.date, label: (x.job === 'dir' ? 'Режисер: ' : 'У ролях: ') + p.name, r: { tid: Math.floor(x.tid), mt: mt, title: String(x.title || '').slice(0, 120), year: x.date.slice(0, 4), poster: imgPath(x.poster) } });
      });
    });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  async function testTmdb() { await tmdb('/configuration', {}); return true; }

  // ---------- Порада від Gemini ----------
  async function advise(mood) {
    mood = clean(mood).slice(0, 80);
    var all = Object.keys(S.items).map(function (k) { return S.items[k]; });
    var liked = all.filter(function (it) { return it.myRating; }).sort(function (a, b) { return b.myRating - a.myRating; });
    if (liked.length < 1 && !all.length) throw err('ADVICE_EMPTY');
    var line = function (it) { return '«' + it.title + '» (' + it.year + ')' + (it.myRating ? ' — ' + it.myRating + '/10' : ''); };
    var top = liked.slice(0, 15).map(line), low = liked.filter(function (it) { return it.myRating <= 5; }).slice(0, 6).map(line);
    var known = all.slice(0, 120).map(function (it) { return it.title; });
    var o = await geminiJson('Ти кінорадник для глядача з України. Його оцінки:\n' + (top.join('\n') || '(оцінок ще немає)') + (low.length ? '\nНе сподобалось:\n' + low.join('\n') : '') +
      (mood ? '\nПобажання на сьогодні: ' + mood + '. Підбирай саме під це, але зважай і на його смак.' : '') + '\nЩе в його списках (не радь їх): ' + known.join('; ') + '\nПорадь 6 фільмів або серіалів, яких немає в списках, різних за жанром і роком, що найімовірніше йому сподобаються. Для кожного: title (назва українською, як її знають в Україні), original_title (оригінальна назва), year, type (movie або tv), why (одне речення українською, чому саме йому, з посиланням на його оцінки).',
      { type: 'OBJECT', properties: { items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, original_title: { type: 'STRING' }, year: { type: 'STRING' }, type: { type: 'STRING' }, why: { type: 'STRING' } }, required: ['title', 'original_title', 'year', 'type', 'why'] } } }, required: ['items'] });
    return (Array.isArray(o.items) ? o.items : []).slice(0, 8).map(function (x) {
      return { title: clean(x.title).slice(0, 120), orig: clean(x.original_title).slice(0, 120), year: /^\d{4}/.test(String(x.year)) ? String(x.year).slice(0, 4) : '', mt: x.type === 'tv' ? 'tv' : 'movie', why: clean(x.why).slice(0, 300) };
    }).filter(function (x) { return x.title || x.orig; });
  }
  // Знайти фільм у TMDB за назвою й роком (для порад)
  async function findTmdb(x) {
    var tries = [x.orig, x.title].filter(Boolean);
    for (var i = 0; i < tries.length; i++) {
      var list = await suggest(tries[i]); var hit = null;
      for (var j = 0; j < list.length && !hit; j++) if (list[j].mt === x.mt && (!x.year || list[j].year === x.year)) hit = list[j];
      for (j = 0; j < list.length && !hit; j++) if (!x.year || list[j].year === x.year) hit = list[j];
      if (hit) return hit;
    }
    return null;
  }

  // ---------- Українські підписи без ШІ ----------
  var GENRES = { 'Action': 'Бойовик', 'Adventure': 'Пригоди', 'Animation': 'Анімація', 'Biography': 'Біографія', 'Comedy': 'Комедія', 'Crime': 'Кримінал', 'Documentary': 'Документальний', 'Drama': 'Драма', 'Family': 'Сімейний', 'Fantasy': 'Фентезі', 'Film-Noir': 'Нуар', 'History': 'Історичний', 'Horror': 'Жахи', 'Music': 'Музика', 'Musical': 'Мюзикл', 'Mystery': 'Детектив', 'Romance': 'Мелодрама', 'Sci-Fi': 'Фантастика', 'Short': 'Короткометражка', 'Sport': 'Спорт', 'Thriller': 'Трилер', 'War': 'Військовий', 'Western': 'Вестерн', 'Reality-TV': 'Реаліті', 'Talk-Show': 'Ток-шоу', 'News': 'Новини', 'Game-Show': 'Ігрове шоу' };
  var COUNTRIES = { 'United States': 'США', 'USA': 'США', 'United Kingdom': 'Велика Британія', 'UK': 'Велика Британія', 'France': 'Франція', 'Germany': 'Німеччина', 'West Germany': 'ФРН', 'Italy': 'Італія', 'Spain': 'Іспанія', 'Canada': 'Канада', 'Australia': 'Австралія', 'Japan': 'Японія', 'South Korea': 'Південна Корея', 'China': 'Китай', 'Hong Kong': 'Гонконг', 'India': 'Індія', 'Ukraine': 'Україна', 'Poland': 'Польща', 'Sweden': 'Швеція', 'Denmark': 'Данія', 'Norway': 'Норвегія', 'Finland': 'Фінляндія', 'Ireland': 'Ірландія', 'Mexico': 'Мексика', 'Brazil': 'Бразилія', 'Argentina': 'Аргентина', 'Russia': 'Росія', 'Soviet Union': 'СРСР', 'New Zealand': 'Нова Зеландія', 'Czech Republic': 'Чехія', 'Czechoslovakia': 'Чехословаччина', 'Netherlands': 'Нідерланди', 'Belgium': 'Бельгія', 'Austria': 'Австрія', 'Switzerland': 'Швейцарія', 'Turkey': 'Туреччина', 'Hungary': 'Угорщина', 'Iceland': 'Ісландія', 'Greece': 'Греція', 'Israel': 'Ізраїль', 'Thailand': 'Таїланд', 'South Africa': 'ПАР', 'Taiwan': 'Тайвань', 'Romania': 'Румунія', 'Georgia': 'Грузія' };
  var LANGS = { 'English': 'англійська', 'French': 'французька', 'German': 'німецька', 'Spanish': 'іспанська', 'Italian': 'італійська', 'Japanese': 'японська', 'Korean': 'корейська', 'Mandarin': 'мандаринська', 'Cantonese': 'кантонська', 'Russian': 'російська', 'Ukrainian': 'українська', 'Hindi': 'гінді', 'Portuguese': 'португальська', 'Swedish': 'шведська', 'Danish': 'данська', 'Norwegian': 'норвезька', 'Finnish': 'фінська', 'Polish': 'польська', 'Latin': 'латинська', 'Arabic': 'арабська', 'Turkish': 'турецька', 'Dutch': 'нідерландська', 'Czech': 'чеська', 'Hungarian': 'угорська', 'Greek': 'грецька', 'Hebrew': 'іврит', 'Thai': 'тайська', 'Icelandic': 'ісландська', 'None': 'без діалогів' };
  var MONTHS = { Jan: 'січня', Feb: 'лютого', Mar: 'березня', Apr: 'квітня', May: 'травня', Jun: 'червня', Jul: 'липня', Aug: 'серпня', Sep: 'вересня', Oct: 'жовтня', Nov: 'листопада', Dec: 'грудня' };
  function genreUk(g) { return GENRES[g] || g; }
  function mapList(str, map) { return String(str || '').split(',').map(function (x) { x = x.trim(); return map[x] || x; }).filter(Boolean).join(', '); }
  function countryUk(s) { return mapList(s, COUNTRIES); }
  function langUk(s) { return mapList(s, LANGS); }
  function dateUk(s) { var iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim()); if (iso) { var mk = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(iso[2]) - 1]; if (mk) return Number(iso[3]) + ' ' + MONTHS[mk] + ' ' + iso[1]; } var m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(String(s || '').trim()); return m && MONTHS[m[2]] ? m[1] + ' ' + MONTHS[m[2]] + ' ' + m[3] : String(s || ''); }

  // ---------- OMDb ----------
  function keyOf() { return (S.key || '').trim(); }
  function setKey(k) { S.key = String(k || '').trim().slice(0, 64); save(); }
  function err(code, msg, extra) { var e = new Error(msg || code); e.code = code; if (extra) e.detail = extra; return e; }
  function jsonpRequest(url) {
    return new Promise(function (resolve, reject) {
      var cb = 'kino_cb_' + Math.random().toString(36).slice(2), s = document.createElement('script'), done = false;
      function fin(fn, v) { if (done) return; done = true; try { delete window[cb]; } catch (e) { window[cb] = undefined; } if (s.parentNode) s.parentNode.removeChild(s); fn(v); }
      window[cb] = function (d) { fin(resolve, d); };
      s.onerror = function () { fin(reject, new Error('jsonp')); };
      setTimeout(function () { fin(reject, new Error('jsonp-timeout')); }, 10000);
      s.src = url + '&callback=' + cb; document.head.appendChild(s);
    });
  }
  // Лічильники запитів за сьогодні (для «Стану» в «Ще»)
  function bump(kind, flag) {
    if (!S.meta) S.meta = {}; var d = ymd(FB.now()), c = S.meta.cnt;
    if (!c || c.d !== d) c = S.meta.cnt = { d: d, omdb: 0, gem: 0, tmdb: 0, omLimit: false, gemLimit: false };
    if (flag) c[flag] = true; else c[kind] = (c[kind] || 0) + 1;
  }
  async function api(params) {
    var key = keyOf(); if (!key) throw err('NO_KEY');
    bump('omdb');
    var q = ['apikey=' + encodeURIComponent(key)];
    Object.keys(params).forEach(function (k) { if (params[k] !== '' && params[k] != null) q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k])); });
    var url = 'https://www.omdbapi.com/?' + q.join('&'); var data;
    try {
      var res = await FB.fetch(url);
      try { data = await res.json(); } catch (je) { throw err('NETWORK'); }
    } catch (e) {
      if (e && e.code) throw e;
      // Якщо браузер не пускає звичайний запит, пробуємо запасний спосіб (JSONP)
      try { data = await FB.jsonp(url); } catch (e2) { throw err('NETWORK'); }
    }
    if (data && data.Response === 'False') {
      var m = String(data.Error || '');
      if (/invalid api key|no api key/i.test(m)) throw err('INVALID_KEY', m, m);
      if (/limit/i.test(m)) { bump('omdb', 'omLimit'); save(true); throw err('LIMIT', m, m); }
      if (/not found|incorrect imdb/i.test(m)) throw err('NOT_FOUND', m, m);
      if (/too many/i.test(m)) throw err('TOO_MANY', m, m);
      throw err('API', m, m);
    }
    if (!data || typeof data !== 'object') throw err('NETWORK');
    return data;
  }
  function describeError(e) {
    var c = e && e.code;
    var g = describeGemError(e) || describeTmdbError(e) || describeSyncError(e) || describeTvError(e); if (g) return g;
    if (e && e.code === 'NO_IMDB') return 'Для цього тайтла в TMDB немає IMDb ID, тож відкрити його тут не вдасться.';
    if (c === 'NO_KEY') return 'Спершу додайте ключ OMDb у розділі «Ще».';
    if (c === 'INVALID_KEY') return 'OMDb не прийняв ключ. Перевірте, чи ви скопіювали його повністю і чи підтвердили його листом на пошті.';
    if (c === 'LIMIT') return 'На сьогодні ліміт безкоштовних запитів OMDb вичерпано. Спробуйте завтра. Те, що вже у ваших списках, відкривається без запитів.';
    if (c === 'NETWORK') return 'Немає зв’язку з OMDb. Перевірте інтернет і спробуйте ще раз.';
    if (c === 'TOO_MANY') return 'Забагато збігів. Додайте рік після назви (наприклад, «Dark 2017») або оберіть вище «Фільми» чи «Серіали».';
    if (c === 'NOT_FOUND') return 'Нічого не знайдено. Спробуйте назву англійською або ID з IMDb (наприклад, tt0133093).';
    return 'OMDb повернув помилку' + (e && e.detail ? ': ' + String(e.detail).slice(0, 120) : '') + '.';
  }
  function toItem(d) {
    var rt = null, meta = null;
    (Array.isArray(d.Ratings) ? d.Ratings : []).forEach(function (r) {
      var v = clean(r && r.Value);
      if (r && r.Source === 'Rotten Tomatoes') { var m = /(\d+)\s*%/.exec(v); if (m) rt = Number(m[1]); }
      if (r && r.Source === 'Metacritic') { var m2 = /(\d+)\s*\//.exec(v); if (m2) meta = Number(m2[1]); }
    });
    var ms = num(d.Metascore); if (meta == null && ms != null) meta = ms;
    return normalizeItem({
      id: clean(d.imdbID), title: clean(d.Title), year: clean(d.Year), type: d.Type, poster: d.Poster, rated: clean(d.Rated), released: clean(d.Released), runtime: minutesOf(d.Runtime),
      genre: listOf(d.Genre), director: clean(d.Director), writer: clean(d.Writer), actors: clean(d.Actors), plot: clean(d.Plot), language: clean(d.Language), country: clean(d.Country), awards: clean(d.Awards),
      ratings: { imdb: num(d.imdbRating), votes: clean(d.imdbVotes), rt: rt, meta: meta }, totalSeasons: parseInt(clean(d.totalSeasons), 10) || 0,
      status: 'want', addedAt: 0, seenAt: 0, updatedAt: 0, fetchedAt: FB.now()
    });
  }
  async function trySearch(q, type, page, year) {
    var p = { s: q, page: page || 1 }; if (type === 'movie' || type === 'series') p.type = type; if (year) p.y = year;
    try {
      var d = await api(p);
      var items = (Array.isArray(d.Search) ? d.Search : []).map(function (x) { return { id: clean(x.imdbID), title: clean(x.Title), year: clean(x.Year), type: typeOf(x.Type), poster: validPoster(x.Poster) }; }).filter(function (x) { return isId(x.id); });
      return { items: items, total: parseInt(d.totalResults, 10) || items.length };
    } catch (e) {
      if (e.code === 'NOT_FOUND') return { items: [], total: 0 };
      if (e.code === 'TOO_MANY' && (page || 1) === 1) {
        // Назва надто загальна: просимо в OMDb найточніший збіг за назвою
        var t = { t: q }; if (type === 'movie' || type === 'series') t.type = type; if (year) t.y = year;
        try { var one = toItem(await api(t)); if (one) return { items: [brief(one)], total: 1, exact: true }; } catch (e2) { /* лишаємо початкову помилку */ }
      }
      throw e;
    }
  }
  async function search(q, type, page) {
    q = String(q || '').trim(); if (!q) return { items: [], total: 0 };
    if (isId(q)) { var one = await details(q); return { items: [brief(one)], total: 1 }; }
    if (hasCyrillic(q)) {
      // Назва українською: Gemini підказує оригінальну назву, а далі звичайний пошук OMDb
      if (page && page > 1) return { items: [], total: 0 };
      if (!gemKeyOf()) { if (tmdbKeyOf()) { var tb = await tmdbFind(q, type, 'uk-UA'); if (tb) return tb; return { items: [], total: 0 }; } throw err('NEED_GEMINI'); }
      var tr = await translateQuery(q), items = [], seen = {}, firstErr = null;
      for (var i = 0; i < tr.titles.length; i++) {
        try {
          var r = await trySearch(tr.titles[i], type, 1, i === 0 ? tr.year : '');
          if (!r.items.length && i === 0 && tr.year) r = await trySearch(tr.titles[i], type, 1, '');
          r.items.forEach(function (x) { if (!seen[x.id]) { seen[x.id] = 1; items.push(x); } });
        } catch (e) { if (e.code === 'INVALID_KEY' || e.code === 'LIMIT' || e.code === 'NETWORK' || e.code === 'NO_KEY') throw e; firstErr = firstErr || e; }
        if (items.length >= 8) break;
      }
      if (!items.length && firstErr && firstErr.code !== 'NOT_FOUND' && firstErr.code !== 'TOO_MANY') throw firstErr;
      if (!items.length && tmdbKeyOf()) { var tb2 = await tmdbFind(q, type, 'uk-UA').catch(function () { return null; }); if (tb2) return tb2; }
      return { items: items, total: items.length, translatedAs: tr.titles[0] };
    }
    // Рік наприкінці назви («Dark 2017») уточнює пошук; якщо з роком нічого немає, шукаємо як є («Blade Runner 2049»)
    var m = /^(.*\S)\s+((?:19|20)\d{2})$/.exec(q);
    if (m) { var r0 = await trySearch(m[1], type, page, m[2]); if (r0.total) return r0; }
    var r1 = await trySearch(q, type, page, '');
    if (r1.total || (page && page > 1)) return r1;
    // Нічого не знайшли: можливо, одруківка («intersteller»). Спершу Gemini, потім TMDB.
    if (gemKeyOf()) {
      try {
        var tr2 = await translateQuery(q);
        for (var j = 0; j < tr2.titles.length; j++) {
          if (tr2.titles[j].toLowerCase() === q.toLowerCase()) continue;
          var r2 = await trySearch(tr2.titles[j], type, 1, ''); if (r2.items.length) return { items: r2.items, total: r2.items.length, corrected: tr2.titles[j] };
        }
      } catch (e3) { if (e3.code === 'INVALID_KEY' || e3.code === 'LIMIT' || e3.code === 'NO_KEY') throw e3; }
    }
    if (tmdbKeyOf()) { var tb3 = await tmdbFind(q, type, 'en-US').catch(function () { return null; }); if (tb3) return tb3; }
    return r1;
  }
  // Запасний пошук через TMDB: він терпиміший до написання й знає українські назви
  async function tmdbFind(q, type, lang) {
    var d = await tmdb('/search/multi', { query: q, language: lang || 'en-US', include_adult: 'false', page: 1 });
    var res = (Array.isArray(d.results) ? d.results : []).filter(function (r) { return r && r.id > 0 && (r.media_type === 'movie' || r.media_type === 'tv') && (!type || (type === 'series') === (r.media_type === 'tv')); }).slice(0, 6);
    var items = (await Promise.all(res.map(async function (r) {
      try { var id = await tmdbImdbId(r.media_type, r.id); return { id: id, title: clean(r.title || r.name), year: yearOf(r.release_date || r.first_air_date), type: r.media_type === 'tv' ? 'series' : 'movie', poster: imgPath(r.poster_path) ? tmdbImg(r.poster_path, 'w185') : '' }; } catch (e) { return null; }
    }))).filter(Boolean);
    if (!items.length) return null;
    return { items: items, total: items.length, corrected: items[0].title };
  }
  // Історія пошуку: останні 8 запитів, що дали результат
  function addQuery(q) { q = String(q || '').trim().slice(0, 80); if (!q) return; if (!S.qh) S.qh = []; S.qh = [q].concat(S.qh.filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); })).slice(0, 8); save(true); }
  function queries() { return (S.qh || []).slice(); }
  function clearQueries() { S.qh = []; save(true); }
  // «Стан»: усе, що варто знати одним поглядом
  function status() {
    var c = S.meta && S.meta.cnt && S.meta.cnt.d === ymd(FB.now()) ? S.meta.cnt : { omdb: 0, gem: 0, tmdb: 0 };
    var size = 0; try { size = (localStorage.getItem(KEY) || '').length; } catch (e) { size = 0; }
    return { omdbKey: !!keyOf(), tmdbKey: !!tmdbKeyOf(), gemKey: !!gemKeyOf(), omdb: c.omdb || 0, gem: c.gem || 0, tmdb: c.tmdb || 0, omLimit: !!c.omLimit, gemLimit: !!c.gemLimit,
      sync: !!(S.sync.url && S.sync.code), syncAt: S.sync.at || 0, bakAt: S.sync.bak || 0, fileAt: (S.meta && S.meta.lastBackup) || 0, items: Object.keys(S.items).length, kb: Math.round(size / 1024), saveFailed: !!saveFailed };
  }
  function brief(it) { return { id: it.id, title: it.title, year: it.year, type: it.type, poster: it.poster }; }
  async function details(id) {
    if (!isId(id)) throw err('NOT_FOUND');
    var it = toItem(await api({ i: id, plot: 'full' }));
    if (!it) throw err('API', 'bad response');
    rememberImdbRating(id, it.ratings && it.ratings.imdb);
    return it;
  }
  async function loadSeason(id, n) {
    var d = await api({ i: id, Season: n });
    var eps = (Array.isArray(d.Episodes) ? d.Episodes : []).map(function (e) { return { n: parseInt(e.Episode, 10) || 0, title: clean(e.Title), rating: num(e.imdbRating), released: clean(e.Released) }; }).filter(function (e) { return e.n > 0; });
    var it = S.items[id];
    if (it) {
      // Не затираємо повніший кеш неповною відповіддю OMDb
      var old = it.seasons[String(n)];
      if (old && old.length && eps.length < old.length) return old;
      it.seasons[String(n)] = eps; it.updatedAt = stamp(it.updatedAt); save();
    }
    return eps;
  }
  async function testKey() {
    var d = await api({ i: 'tt0133093' });
    return { ok: true, title: clean(d.Title) };
  }

  // ---------- Бібліотека ----------
  function stamp(prev) { return Math.max(FB.now(), (Number(prev) || 0) + 1); }
  function getItem(id) { return S.items[id] || null; }
  function addOrUpdate(fresh, status) {
    fresh = normalizeItem(fresh); if (!fresh) return null;
    var ex = S.items[fresh.id]; var t = FB.now();
    if (ex) {
      ['title', 'year', 'type', 'poster', 'rated', 'released', 'runtime', 'genre', 'director', 'writer', 'actors', 'plot', 'language', 'country', 'awards', 'ratings', 'totalSeasons', 'fetchedAt'].forEach(function (k) { ex[k] = fresh[k]; });
      ex.updatedAt = stamp(ex.updatedAt); save(); return ex;
    }
    fresh.status = status === 'seen' ? 'seen' : status === 'watching' ? 'watching' : 'want'; delete S.gone[fresh.id]; fresh.addedAt = t; fresh.seenAt = fresh.status === 'seen' ? t : 0; fresh.updatedAt = t;
    S.items[fresh.id] = fresh; save(); return fresh;
  }
  function setStatus(fresh, status) {
    if (status !== 'want' && status !== 'seen' && status !== 'watching') return null;
    var it = S.items[fresh.id] ? S.items[fresh.id] : addOrUpdate(fresh, status);
    if (it.status !== status) { it.arch = false; it.status = status; it.seenAt = status === 'seen' ? FB.now() : 0; if (status === 'seen' && it.type === 'series') it.doneS = airedSeason(it, 0); it.updatedAt = stamp(it.updatedAt); save(); }
    return it;
  }
  function setMyRating(id, n) {
    var it = S.items[id]; if (!it) return null; n = Number(n);
    it.myRating = n >= 1 && n <= 10 && it.myRating !== n ? Math.round(n) : null;
    it.updatedAt = stamp(it.updatedAt); save(); return it;
  }
  function setNote(id, text) { var it = S.items[id]; if (!it) return; it.note = String(text || '').slice(0, 1000); it.updatedAt = stamp(it.updatedAt); save(true); }
  function setPlan(id, date) {
    var it = S.items[id]; if (!it) return false; date = String(date || '').trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    it.planAt = date; it.updatedAt = stamp(it.updatedAt); save(); return true;
  }
  // Зв'язок запису з TMDB, щоб у каталозі було видно, що фільм уже у списках
  function setTmdbRef(id, mt, tid) { var it = S.items[id]; tid = Math.floor(Number(tid)); if (!it || !(tid > 0) || it.tmdbId) return; it.tmdbId = tid; it.mt = mt === 'tv' ? 'tv' : 'movie'; save(true); }
  function tmdbStatus(mt, tid) {
    tid = Math.floor(Number(tid)); mt = mt === 'tv' ? 'tv' : 'movie';
    for (var k in S.items) { var it = S.items[k]; if (it.tmdbId === tid && it.mt === mt) return it.status; }
    return '';
  }
  function tmdbItem(mt, tid) {
    tid = Math.floor(Number(tid)); mt = mt === 'tv' ? 'tv' : 'movie';
    for (var k in S.items) { var it = S.items[k]; if (it.tmdbId === tid && it.mt === mt) return it; }
    return null;
  }
  // Фоном підтягує TMDB-ідентифікатори для записів, у яких їх ще немає
  var filling = false;
  async function fillTmdbIds(max) {
    if (filling || !tmdbKeyOf()) return 0; filling = true; var n = 0;
    try {
      var due = Object.keys(S.items).map(function (k) { return S.items[k]; }).filter(function (it) { return !it.tmdbId && FB.now() - it.exAt > 21600000; }).slice(0, max || 8);
      for (var i = 0; i < due.length; i++) {
        try { var ex = await tmdbExtras(due[i]); if (ex && !ex.none && S.items[due[i].id]) { setExtras(due[i].id, ex); n++; } else if (S.items[due[i].id]) S.items[due[i].id].exAt = FB.now(); }
        catch (e) { if (e && (e.code === 'TMDB_NETWORK' || (e.code === 'TMDB_HTTP' && e.status === 401))) break; }
      }
      if (n) save(true);
    } finally { filling = false; }
    return n;
  }
  function removeItem(id) { var it = S.items[id]; if (!it) return null; delete S.items[id]; S.gone[id] = stamp(it.updatedAt); save(); return it; }
  function restoreItem(it) { var n = normalizeItem(it); if (n) { n.updatedAt = stamp(Math.max(n.updatedAt, S.gone[n.id] || 0)); delete S.gone[n.id]; S.items[n.id] = n; save(); } }
  async function refresh(id) { var fresh = await details(id); return addOrUpdate(fresh, 'want'); }
  function epKey(s, e) { return s + 'x' + e; }
  function toggleEpisode(id, s, e) {
    var it = S.items[id]; if (!it) return; var k = epKey(s, e);
    setW(it, k, !it.watched[k]);
    it.updatedAt = stamp(it.updatedAt); save(true);
  }
  function setSeasonWatched(id, s, on) {
    var it = S.items[id]; var eps = it && it.seasons[String(s)]; if (!eps) return;
    eps.forEach(function (e) { var k = epKey(s, e.n); if (!it.watched[k] !== !on) setW(it, k, on); });
    it.updatedAt = stamp(it.updatedAt); save(true);
  }
  function seasonProgress(it, s) {
    var eps = it.seasons[String(s)] || []; var w = eps.filter(function (e) { return it.watched[epKey(s, e.n)]; }).length;
    return { watched: w, total: eps.length };
  }
  function setW(it, k, on) { it.wt = it.wt || {}; it.wt[k] = stamp(it.wt[k]); if (on) it.watched[k] = 1; else delete it.watched[k]; }
  // Позначки серій з двох пристроїв: по кожній серії виграє новіша зміна; старі позначки без часу — об’єднуються
  function mergeWatched(a, b) {
    var w = {}, t = {}, aw = a.watched || {}, bw = b.watched || {}, at = a.wt || {}, bt = b.wt || {}, keys = {};
    [aw, bw, at, bt].forEach(function (o) { Object.keys(o).forEach(function (k) { keys[k] = 1; }); });
    Object.keys(keys).forEach(function (k) {
      var ta = at[k] || 0, tb = bt[k] || 0, on = ta > tb ? !!aw[k] : tb > ta ? !!bw[k] : !!(aw[k] || bw[k]);
      if (on) w[k] = 1; if (ta || tb) t[k] = Math.max(ta, tb);
    });
    return { watched: w, wt: t };
  }
  function sameKeys(x, y) { var a = Object.keys(x), b = Object.keys(y); return a.length === b.length && a.every(function (k) { return !!y[k]; }); }
  function watchedCount(it) { return Object.keys(it.watched).length; }

  var SORTS = { added: 'Нещодавно додані', old: 'Давно додані', seen: 'Нещодавно переглянуті', title: 'За назвою', year: 'За роком', imdb: 'За рейтингом IMDb', mine: 'За моєю оцінкою', short: 'Спершу коротші' };
  var SORTS_FOR = { want: ['added', 'old', 'imdb', 'short', 'title', 'year'], watching: ['added', 'old', 'imdb', 'title', 'year'], seen: ['seen', 'mine', 'imdb', 'short', 'title', 'year'] };
  function oldCount(status) { return list(status, { old: true }).length; }
  // Архів: прибрати зі списків, не видаляючи
  function setArch(id, on) { var it = S.items[id]; if (!it || it.arch === !!on) return; it.arch = !!on; it.updatedAt = stamp(it.updatedAt); save(); }
  function archived() { return Object.keys(S.items).map(function (k) { return S.items[k]; }).filter(function (it) { return it.arch; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; }); }
  function yearNum(it) { var m = /\d{4}/.exec(it.year); return m ? Number(m[0]) : 0; }
  // Вік глядача за віковим рейтингом США з OMDb (G, PG, PG-13, R, TV-14…); null, якщо рейтингу немає
  var AGES = { 'G': 0, 'TV-Y': 0, 'TV-G': 0, 'PG': 6, 'GP': 6, 'M/PG': 6, 'TV-Y7': 6, 'TV-Y7-FV': 6, 'TV-PG': 6, 'PG-13': 12, 'TV-14': 14, 'R': 16, 'M': 16, 'NC-17': 18, 'TV-MA': 18, 'X': 18 };
  function ageOf(it) { var r = clean(it && it.rated).toUpperCase().replace(/\s+/g, ''); return Object.prototype.hasOwnProperty.call(AGES, r) ? AGES[r] : null; }
  function isToon(it) { return Array.isArray(it.genre) && it.genre.indexOf('Animation') >= 0; }
  function list(status, o) {
    o = o || {};
    var arr = Object.keys(S.items).map(function (k) { return S.items[k]; }).filter(function (it) { return it.status === status && (o.arch === true || !it.arch); });
    if (o.old) { var yAgo = FB.now() - 365 * 86400000; arr = arr.filter(function (it) { return it.addedAt > 0 && it.addedAt < yAgo; }); }
    // «Мультики» — усе з жанром Animation; «Фільми» й «Серіали» тоді без мультиків, як у каталозі
    if (o.type === 'movie' || o.type === 'series') arr = arr.filter(function (it) { return it.type === o.type && !isToon(it); });
    if (o.type === 'toon') arr = arr.filter(isToon);
    if (o.two) arr = arr.filter(function (it) { return it.two; });
    if (o.fam) arr = arr.filter(function (it) { return it.fam; });
    if (o.col) arr = arr.filter(function (it) { return it.cols.indexOf(o.col) >= 0; });
    if (o.grp) arr = arr.filter(function (it) { return it.two || it.fam; });
    // o.hide («Тільки я»): без позначених «Для двох», «Сімейні» і без того, що лежить у будь-якій добірці
    // (лише у відображенні; статистика й сповіщення бачать усе)
    if (o.hide && !o.two && !o.fam && !o.grp && !o.col) {
      var liveCols = {}; Object.keys(S.cols).forEach(function (k) { if (!S.cols[k].del) liveCols[k] = 1; });
      arr = arr.filter(function (it) { return !it.two && !it.fam && !(it.cols || []).some(function (c) { return liveCols[c]; }); });
    }
    if (o.genre) arr = arr.filter(function (it) { return it.genre.indexOf(o.genre) >= 0; });
    if (o.time) arr = arr.filter(function (it) { var m = it.runtime; if (!m) return false; return o.time === '90' ? m <= 90 : o.time === '120' ? m > 90 && m <= 120 : m > 120; });
    // Вік: лише те, що підходить дитині такого віку (без вікової позначки не показуємо)
    if (o.age != null && o.age !== '') { var mxAge = Number(o.age); arr = arr.filter(function (it) { var a = ageOf(it); return a != null && a <= mxAge; }); }
    var cmp = {
      added: function (a, b) { return b.addedAt - a.addedAt; },
      old: function (a, b) { return a.addedAt - b.addedAt; },
      short: function (a, b) { return (a.runtime || 1e6) - (b.runtime || 1e6) || b.addedAt - a.addedAt; },
      seen: function (a, b) { return b.seenAt - a.seenAt || b.addedAt - a.addedAt; },
      title: function (a, b) { return a.title.localeCompare(b.title, 'uk'); },
      year: function (a, b) { return yearNum(b) - yearNum(a); },
      imdb: function (a, b) { return (b.ratings.imdb || 0) - (a.ratings.imdb || 0); },
      mine: function (a, b) { return (b.myRating || 0) - (a.myRating || 0); }
    }[o.sort] || function (a, b) { return b.addedAt - a.addedAt; };
    return arr.sort(cmp);
  }
  function genres(status, o) {
    var m = {}; list(status, o).forEach(function (it) { it.genre.forEach(function (g) { m[g] = (m[g] || 0) + 1; }); });
    return Object.keys(m).sort(function (a, b) { return m[b] - m[a] || a.localeCompare(b); }).map(function (g) { return { name: g, count: m[g] }; });
  }
  function randomPick(status, o) { var a = list(status, o); return a.length ? a[Math.floor(Math.random() * a.length)] : null; }
  function stats() {
    var seen = list('seen', { arch: true }), want = list('want'), watching = list('watching'); var rated = seen.filter(function (it) { return it.myRating; });
    var minutes = 0;
    seen.forEach(function (it) { if (it.type === 'series') minutes += watchedCount(it) * (it.runtime || 0); else minutes += it.runtime || 0; });
    var g = genres('seen').slice(0, 3);
    return { want: want.length, watching: watching.length, seen: seen.length, avgMine: rated.length ? round1(rated.reduce(function (t, it) { return t + it.myRating; }, 0) / rated.length) : null, minutes: minutes, topGenres: g };
  }
  function fmtMinutes(m) {
    m = Math.round(m || 0); if (m < 60) return m + ' хв';
    var d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return (d ? d + ' д ' : '') + h + ' год' + (!d && m % 60 ? ' ' + (m % 60) + ' хв' : '');
  }

  // ---------- Добірки ----------
  function colList() { return Object.keys(S.cols).filter(function (k) { return !S.cols[k].del; }).map(function (k) { return { id: k, name: S.cols[k].name, at: S.cols[k].at }; }).sort(function (a, b) { return a.at - b.at; }); }
  function addCol(name) { name = String(name || '').trim().slice(0, 40); if (!name || /^(для\s*двох|сімейні)$/i.test(name)) return null; var id = 'c' + FB.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); var t = FB.now(); S.cols[id] = { name: name, at: t, upd: t, del: false }; save(); return id; }
  function renameCol(id, name) { name = String(name || '').trim().slice(0, 40); var c = S.cols[id]; if (!c || !name) return; c.name = name; c.upd = stamp(c.upd); save(); }
  function removeCol(id) { var c = S.cols[id]; if (!c) return; c.del = true; c.upd = stamp(c.upd); Object.keys(S.items).forEach(function (k) { var it = S.items[k], i = it.cols.indexOf(id); if (i >= 0) { it.cols.splice(i, 1); it.updatedAt = stamp(it.updatedAt); } }); save(); }
  function toggleTwo(itemId) { var it = S.items[itemId]; if (!it) return false; it.two = !it.two; it.updatedAt = stamp(it.updatedAt); save(); return it.two; }
  var hideGrp = false; try { hideGrp = localStorage.getItem('kinoman_hidegrp') === '1'; } catch (e) { hideGrp = false; }
  function hideGrpOn() { return hideGrp; }
  function setHideGrp(v) { hideGrp = !!v; try { localStorage.setItem('kinoman_hidegrp', hideGrp ? '1' : '0'); } catch (e) { /* ne zberezheno */ } return hideGrp; }
  function toggleFam(itemId) { var it = S.items[itemId]; if (!it) return false; it.fam = !it.fam; it.updatedAt = stamp(it.updatedAt); save(); return it.fam; }
  // Коротка рецензія від Gemini без спойлерів. Кешується на цьому пристрої (не синхронізується).
  function reviewOf(id) { var r = S.rev && S.rev[id]; return r || null; }
  async function aiReview(it, force) {
    if (!S.rev) S.rev = {};
    var c = S.rev[it.id]; if (c && !force && (c.t || c.none)) return c;
    var kind = it.type === 'series' ? (isToon(it) ? 'мультсеріал' : 'серіал') : (isToon(it) ? 'мультфільм' : 'фільм');
    var facts = ['Жанри: ' + (it.genre || []).join(', '), it.director ? 'Режисер: ' + it.director : '', it.actors ? 'У ролях: ' + it.actors : '', it.plot ? 'Зав’язка (англійською): ' + it.plot : '',
      it.ratings && it.ratings.imdb != null ? 'IMDb: ' + it.ratings.imdb : ''].filter(Boolean).join('\n');
    var o = await geminiJson('Ти кінокритик українського додатка про кіно. Напиши коротку рецензію без спойлерів на ' + kind + ' «' + it.title + '» (' + it.year + ').\n' + facts +
      '\nПравила: 3–4 речення, до 450 знаків, українською, просто й по-людськи. Про атмосферу, тон, сильні й слабкі сторони і кому це сподобається. ' +
      'НЕ переказуй сюжет далі зав’язки. НЕ згадуй фінал, сюжетні повороти, смерті персонажів, розгадки таємниць, хто лиходій. Не вигадуй фактів. ' +
      'Якщо ти не знаєш цей твір достатньо, щоб чесно його оцінити, поверни known=false і порожній review. Поверни JSON: known (boolean), review (рядок).',
      { type: 'OBJECT', properties: { known: { type: 'BOOLEAN' }, review: { type: 'STRING' } }, required: ['known', 'review'] });
    var t = String(o && o.review || '').trim().slice(0, 900);
    var rec = o && o.known && t ? { t: t, none: false, at: FB.now() } : { t: '', none: true, at: FB.now() };
    var keys = Object.keys(S.rev); if (keys.length >= 300) delete S.rev[keys[0]];
    S.rev[it.id] = rec; save(true); return rec;
  }
  // «Нагадай, що було»: переказ сезону, який уже переглянуто (до певної серії, якщо сезон не завершено)
  function recapOptions(it) {
    if (!it || it.type !== 'series') return [];
    var out = [], best = null;
    Object.keys(it.watched || {}).forEach(function (k) { var m = /^(\d+)x(\d+)$/.exec(k); if (!m) return; var s1 = +m[1], e1 = +m[2]; if (!best || s1 > best.s || (s1 === best.s && e1 > best.e)) best = { s: s1, e: e1 }; });
    var total = it.totalSeasons || Object.keys(it.seasonEps || {}).length;
    if (best) {
      var n = epsIn(it, best.s), full = n && best.e >= n;
      var lastFull = full ? best.s : best.s - 1;
      for (var k = Math.max(1, lastFull - 2); k <= lastFull; k++) out.push({ s: k, e: 0 });
      if (!full && best.e > 0) out.push({ s: best.s, e: best.e });
    } else {
      var upto = it.status === 'seen' ? total : total - 1;
      for (var k2 = Math.max(1, upto - 2); k2 <= upto; k2++) out.push({ s: k2, e: 0 });
    }
    return out;
  }
  function recapKey(it, o) { return it.id + ':' + o.s + (o.e ? 'e' + o.e : ''); }
  function recapOf(it, o) { return S.recap && S.recap[recapKey(it, o)] || null; }
  async function aiRecap(it, o, force) {
    if (!S.recap) S.recap = {};
    var key = recapKey(it, o), c = S.recap[key]; if (c && !force && (c.t || c.none)) return c;
    var scope = o.e ? 'сезону ' + o.s + ' до серії ' + o.e + ' включно' : 'сезону ' + o.s;
    var res = await geminiJson('Ти допомагаєш глядачеві згадати серіал перед продовженням. Серіал «' + it.title + '» (' + it.year + '). Коротко перекажи українською події ' + scope + '.\n' +
      'Правила: 6–9 речень, з іменами головних героїв, головні сюжетні лінії й чим закінчився ' + (o.e ? 'цей відрізок' : 'сезон') + '. ' +
      'НЕ згадуй нічого, що відбувається пізніше' + (o.e ? ' серії ' + o.e + ' сезону ' + o.s : ' сезону ' + o.s) + ', і не натякай на наступні події. Не вигадуй. ' +
      'Якщо ти не пам’ятаєш цей сезон достатньо точно, поверни known=false і порожній recap. Поверни JSON: known (boolean), recap (рядок).',
      { type: 'OBJECT', properties: { known: { type: 'BOOLEAN' }, recap: { type: 'STRING' } }, required: ['known', 'recap'] });
    var t = String(res && res.recap || '').trim().slice(0, 2500);
    var rec = res && res.known && t ? { t: t, none: false, at: FB.now() } : { t: '', none: true, at: FB.now() };
    var ks = Object.keys(S.recap); if (ks.length >= 200) delete S.recap[ks[0]];
    S.recap[key] = rec; save(true); return rec;
  }
  function toggleCol(itemId, colId) { var it = S.items[itemId]; if (!it || !S.cols[colId] || S.cols[colId].del) return; var i = it.cols.indexOf(colId); if (i >= 0) it.cols.splice(i, 1); else it.cols.push(colId); it.updatedAt = stamp(it.updatedAt); save(); }
  function colItems(colId) { return Object.keys(S.items).map(function (k) { return S.items[k]; }).filter(function (it) { return it.cols.indexOf(colId) >= 0; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; }); }

  // ---------- Серіали: що далі ----------
  function epsIn(it, s) { return it.seasonEps[s] || (it.seasons[String(s)] ? it.seasons[String(s)].length : 0); }
  function nextForMe(it) {
    if (it.type !== 'series') return null;
    var best = null; Object.keys(it.watched).forEach(function (k) { var m = /^(\d+)x(\d+)$/.exec(k); if (!m) return; var s = +m[1], e = +m[2]; if (!best || s > best.s || (s === best.s && e > best.e)) best = { s: s, e: e }; });
    if (!best) return { s: 1, e: 1 };
    var n = epsIn(it, best.s);
    if (!n || best.e < n) return { s: best.s, e: best.e + 1 };
    var total = it.totalSeasons || Object.keys(it.seasonEps).length;
    if (best.s < total || it.seasonEps[best.s + 1]) return { s: best.s + 1, e: 1 };
    return null;
  }
  function epCode(x) { return 'S' + x.s + 'E' + x.e; }

  // ---------- Новинки й календар ----------
  function ymd(t) { var d = new Date(t); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function releasedIso(str) { var m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(String(str || '').trim()); if (!m || !MONTHS[m[2]]) return ''; var mi = Object.keys(MONTHS).indexOf(m[2]) + 1; return m[3] + '-' + ('0' + mi).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  // Вийшла серія, якої ви ще не відмічали (за останні 45 днів)
  function newEpisodes() {
    var today = ymd(FB.now()), out = [];
    list('watching').forEach(function (it) {
      var la = it.lastAir; if (it.type !== 'series' || !la || !la.s || !la.e || la.date > today || daysBetween(la.date, today) > 45) return;
      if (it.watched[epKey(la.s, la.e)]) return;
      out.push({ item: it, ep: la, days: daysBetween(la.date, today) });
    });
    return out.sort(function (a, b) { return a.days - b.days; });
  }
  // Останній сезон, що вже стартував на дату (за замовчуванням сьогодні)
  function airedSeason(it, at) {
    var ref = ymd(at || FB.now()), best = 0, sa = it.seasonAir || {};
    Object.keys(sa).forEach(function (k) { if (sa[k] <= ref && Number(k) > best) best = Number(k); });
    if (!best && it.lastAir && it.lastAir.s && it.lastAir.date <= ref) best = it.lastAir.s;
    return best;
  }
  // Новий сезон у переглянутому серіалі
  function newSeasons() {
    var today = ymd(FB.now()), out = [];
    list('seen').forEach(function (it) {
      if (it.type !== 'series' || !it.doneS) return;
      var s = airedSeason(it, 0); if (s <= it.doneS) return;
      var d = (it.seasonAir || {})[it.doneS + 1] || (it.lastAir && it.lastAir.date) || today;
      out.push({ item: it, s: s, date: d, days: daysBetween(d, today) });
    });
    return out.sort(function (a, b) { return a.days - b.days; });
  }
  function hasNewSeason(it) { return !!(it && it.status === 'seen' && it.type === 'series' && it.doneS && airedSeason(it, 0) > it.doneS); }
  function skipSeason(id, to) { var it = S.items[id]; if (!it) return; it.doneS = to != null ? Math.max(0, Math.floor(Number(to)) || 0) : Math.max(it.doneS, airedSeason(it, 0)); it.updatedAt = stamp(it.updatedAt); save(); }
  function markEpisodeSeen(id, s, e) { var it = S.items[id]; if (!it) return; setW(it, epKey(s, e), true); it.updatedAt = stamp(it.updatedAt); save(); }
  // Скоро: наступні серії й прем'єри фільмів з «Обраних»
  function upcoming() {
    var today = ymd(FB.now()), out = [];
    Object.keys(S.items).forEach(function (k) {
      var it = S.items[k]; if (it.arch) return;
      if (it.status === 'seen') { var nx = it.nextAir; if (it.type === 'series' && it.doneS && nx && nx.s > it.doneS && nx.date >= today && daysBetween(today, nx.date) <= 365) out.push({ item: it, date: nx.date, label: nx.e > 1 ? 'S' + nx.s + 'E' + nx.e : 'Сезон ' + nx.s }); return; }
      if (it.type === 'series') { var na = it.nextAir; if (na && na.date >= today && daysBetween(today, na.date) <= 180) out.push({ item: it, date: na.date, label: na.s ? 'S' + na.s + 'E' + na.e : 'Нова серія' }); }
      else if (it.status === 'want') { var r = releasedIso(it.released); if (r && r >= today && daysBetween(today, r) <= 365) out.push({ item: it, date: r, label: 'Прем’єра' }); }
    });
    Object.keys(S.items).forEach(function (k) { var it = S.items[k]; if (!it.arch && it.status !== 'seen' && it.planAt && it.planAt >= today) out.push({ item: it, date: it.planAt, label: it.planAt === today ? 'Заплановано на сьогодні' : 'Заплановано' }); });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).slice(0, 15);
  }
  var refreshing = false;
  // Фоном оновлює дані серіалів зі списків «Обрані» й «Дивлюсь» (не частіше за раз на 6 годин)
  async function refreshSeries(max) {
    if (refreshing || !tmdbKeyOf()) return 0; refreshing = true; var n = 0;
    try {
      var due = Object.keys(S.items).map(function (k) { return S.items[k]; }).filter(function (it) { if (it.type !== 'series' || it.arch) return false; if (it.status === 'seen') return !/^(Ended|Canceled)$/.test(it.tvStatus) && FB.now() - it.exAt > 86400000; return FB.now() - it.exAt > 21600000; }).sort(function (a, b) { return (a.status === 'seen') - (b.status === 'seen'); }).slice(0, max || 12);
      for (var i = 0; i < due.length; i++) {
        try { var ex = await tmdbExtras(due[i]); if (ex && !ex.none && S.items[due[i].id]) { setExtras(due[i].id, ex); n++; } else if (S.items[due[i].id]) S.items[due[i].id].exAt = FB.now(); }
        catch (e) { if (e && (e.code === 'TMDB_NETWORK' || (e.code === 'TMDB_HTTP' && e.status === 401))) break; }
      }
    } finally { refreshing = false; }
    return n;
  }

  // ---------- Вечір удвох ----------
  function duoPick(a, b, maxMin, type) {
    var out = [];
    list('want').forEach(function (it) {
      if (type === 'movie' || type === 'series') { if (it.type !== type) return; }
      if (maxMin && (!it.runtime || it.runtime > maxMin)) return;
      var ma = !a.length || it.genre.some(function (g) { return a.indexOf(g) >= 0; }), mb = !b.length || it.genre.some(function (g) { return b.indexOf(g) >= 0; });
      var score = ma && mb ? 3 : (a.length && b.length && (ma || mb)) ? 1 : 0; if (!score) return;
      out.push({ item: it, score: score, both: ma && mb });
    });
    return out.sort(function (x, y) { return y.score - x.score || (y.item.ratings.imdb || 0) - (x.item.ratings.imdb || 0); }).slice(0, 6);
  }

  // ---------- Рекорди ----------
  function records() {
    var seen = list('seen', { arch: true }), all = Object.keys(S.items).map(function (k) { return S.items[k]; }), r = [];
    var ser = all.filter(function (it) { return it.type === 'series' && watchedCount(it) > 0; }).sort(function (a, b) { return watchedCount(b) - watchedCount(a); })[0];
    if (ser) r.push({ k: 'Найдовший серіал', v: (ser.titleUk || ser.title), n: watchedCount(ser) + ' серій' });
    var mv = seen.filter(function (it) { return it.type !== 'series' && it.runtime; }).sort(function (a, b) { return b.runtime - a.runtime; })[0];
    if (mv) r.push({ k: 'Найдовший фільм', v: (mv.titleUk || mv.title), n: fmtMinutes(mv.runtime) });
    var rated = all.filter(function (it) { return it.myRating; }).sort(function (a, b) { return b.myRating - a.myRating || a.title.localeCompare(b.title); });
    if (rated.length) { r.push({ k: 'Найвища оцінка', v: rated[0].titleUk || rated[0].title, n: rated[0].myRating + ' з 10' }); var lo = rated[rated.length - 1]; if (rated.length > 1 && lo.myRating < rated[0].myRating) r.push({ k: 'Найнижча оцінка', v: lo.titleUk || lo.title, n: lo.myRating + ' з 10' }); }
    var gm = {}; rated.forEach(function (it) { it.genre.forEach(function (g) { (gm[g] = gm[g] || []).push(it.myRating); }); });
    var bg = Object.keys(gm).filter(function (g) { return gm[g].length >= 2; }).map(function (g) { return { g: g, avg: gm[g].reduce(function (t, x) { return t + x; }, 0) / gm[g].length, n: gm[g].length }; }).sort(function (a, b) { return b.avg - a.avg || b.n - a.n; })[0];
    if (bg) r.push({ k: 'Жанр з найвищими оцінками', v: genreUk(bg.g), n: 'у середньому ' + round1(bg.avg).toFixed(1) });
    var mo = {}; seen.forEach(function (it) { if (it.seenAt) { var k = ymd(it.seenAt).slice(0, 7); mo[k] = (mo[k] || 0) + 1; } });
    var bm = Object.keys(mo).sort(function (a, b) { return mo[b] - mo[a] || (a < b ? 1 : -1); })[0];
    if (bm && mo[bm] > 1) { var MN = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень']; r.push({ k: 'Найактивніший місяць', v: MN[Number(bm.slice(5)) - 1] + ' ' + bm.slice(0, 4), n: mo[bm] + ' переглянуто' }); }
    return r;
  }

  // ---------- Графіки статистики ----------
  function charts() {
    var seen = list('seen', { arch: true }).filter(function (it) { return it.seenAt; }), now = new Date(FB.now());
    var yr = {}; seen.forEach(function (it) { var y = new Date(it.seenAt).getFullYear(); yr[y] = (yr[y] || 0) + 1; });
    var years = Object.keys(yr).map(Number).sort(function (a, b) { return a - b; }).slice(-6).map(function (y) { return { k: String(y), n: yr[y] }; });
    var months = [], MS = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
    for (var i = 11; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1), from = d.getTime(), to = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
      months.push({ k: MS[d.getMonth()], n: seen.filter(function (it) { return it.seenAt >= from && it.seenAt < to; }).length });
    }
    var gm = {}; seen.forEach(function (it) { it.genre.forEach(function (g) { gm[g] = (gm[g] || 0) + 1; }); });
    var gs = Object.keys(gm).sort(function (a, b) { return gm[b] - gm[a] || a.localeCompare(b); }).slice(0, 6).map(function (g) { return { k: genreUk(g), n: gm[g] }; });
    var rt = []; for (var r = 1; r <= 10; r++) rt.push({ k: String(r), n: 0 });
    Object.keys(S.items).forEach(function (k) { var m = S.items[k].myRating; if (m >= 1 && m <= 10) rt[m - 1].n++; });
    return { years: years, months: months, genres: gs, ratings: rt, total: seen.length };
  }

  // ---------- Підсумок року ----------
  function yearStats(y) {
    var from = new Date(y, 0, 1).getTime(), to = new Date(y + 1, 0, 1).getTime();
    var seen = list('seen', { arch: true }).filter(function (it) { return it.seenAt >= from && it.seenAt < to; });
    var minutes = 0; seen.forEach(function (it) { minutes += it.type === 'series' ? watchedCount(it) * (it.runtime || 0) : (it.runtime || 0); });
    var gm = {}; seen.forEach(function (it) { it.genre.forEach(function (g) { gm[g] = (gm[g] || 0) + 1; }); });
    var genres = Object.keys(gm).sort(function (a, b) { return gm[b] - gm[a] || a.localeCompare(b); }).slice(0, 3);
    var rated = seen.filter(function (it) { return it.myRating; }).sort(function (a, b) { return b.myRating - a.myRating || (b.ratings.imdb || 0) - (a.ratings.imdb || 0); });
    return { year: y, count: seen.length, movies: seen.filter(function (it) { return it.type !== 'series'; }).length, series: seen.filter(function (it) { return it.type === 'series'; }).length, minutes: minutes, genres: genres, top: rated.slice(0, 5), avg: rated.length ? round1(rated.reduce(function (t, it) { return t + it.myRating; }, 0) / rated.length) : null };
  }

  // ---------- Синхронізація через ваш Google Apps Script ----------
  function syncOf() { return { url: S.sync.url, code: S.sync.code, at: S.sync.at, bak: S.sync.bak }; }
  // Резервні копії в Google Диску (через той самий скрипт)
  var BAK_EVERY = 7 * 86400000;
  async function backupNow() {
    if (!S.sync.url || !S.sync.code) throw err('NEED_SYNC');
    var o = await syncCall({ action: 'backup', code: S.sync.code, data: payload() });
    S.sync.bak = FB.now(); save(true); return { name: String(o.name || '') };
  }
  function backupDue() { return !!(S.sync.url && S.sync.code && FB.now() - S.sync.bak > BAK_EVERY); }
  async function autoBackup() { if (!backupDue()) return null; return backupNow(); }
  async function listBackups() {
    if (!S.sync.url || !S.sync.code) throw err('NEED_SYNC');
    var o = await syncCall({ action: 'backups', code: S.sync.code });
    return (Array.isArray(o.list) ? o.list : []).filter(function (x) { return x && /^kinoman-\d{4}-\d{2}-\d{2}\.json$/.test(String(x.name)); }).map(function (x) { return { name: String(x.name), date: String(x.name).slice(8, 18), at: Number(x.at) || 0, size: Number(x.size) || 0 }; }).slice(0, 20);
  }
  async function restoreBackup(name) {
    if (!/^kinoman-\d{4}-\d{2}-\d{2}\.json$/.test(String(name))) throw err('BAK_NOFILE');
    var o = await syncCall({ action: 'restore', code: S.sync.code, name: name });
    var r = importJSON(JSON.stringify(o.data || {})); if (r.error) throw err('SYNC_BAD'); return r;
  }
  function setSync(url, code) { var u = validSyncUrl(url); if (String(url || '').trim() && !u) return false; S.sync.url = u; S.sync.code = String(code || '').trim().slice(0, 100); save(); return true; }
  function payload() { return { app: 'kino', v: 2, exportedAt: FB.now(), items: S.items, cols: S.cols, gone: S.gone, mar: S.mar, fol: S.fol || {} }; }
  // Злиття: виграє новіше; видалення пам’ятаються, щоб не воскресали
  function mergeMar(m) { var mm = cleanMar(m); Object.keys(mm).forEach(function (k) { var x = mm[k], ex = S.mar[k]; if (!ex || x.upd > ex.upd) S.mar[k] = x; }); }
  // ---------- Кіномарафони ----------
  function partOf(r, mt) { return cleanPart({ tid: r.id, mt: mt, title: clean(r.title || r.name), year: yearOf(r.release_date || r.first_air_date), poster: r.poster_path }); }
  function collName(n) { return clean(n).replace(/\s*\((Колекція|Collection)\)\s*$/i, '').replace(/^Колекція\s+/i, '').replace(/\s+Collection$/i, '').slice(0, 80); }
  async function tmdbCollection(cid) {
    cid = Math.floor(Number(cid)); if (!(cid > 0)) throw err('TMDB_HTTP');
    var d = await tmdb('/collection/' + cid, { language: 'uk-UA' });
    var parts = (Array.isArray(d.parts) ? d.parts : []).slice().sort(function (a, b) { var x = a.release_date || '9999', y = b.release_date || '9999'; return x < y ? -1 : x > y ? 1 : 0; }).map(function (r) { return partOf(r, 'movie'); }).filter(Boolean);
    return { key: 'mt' + cid, name: collName(d.name) || 'Кіномарафон', src: 'tmdb', parts: parts };
  }
  async function searchMarathons(q) {
    q = clean(q).slice(0, 80); if (q.length < 2) return [];
    var d = await tmdb('/search/collection', { query: q, language: 'uk-UA', page: 1 });
    return (Array.isArray(d.results) ? d.results : []).filter(function (r) { return r && r.id > 0 && clean(r.name); }).slice(0, 6).map(function (r) { return { cid: Math.floor(r.id), name: collName(r.name) || clean(r.name).slice(0, 80), poster: imgPath(r.poster_path) }; });
  }
  // Готові кіносаги: колекцію TMDB знаходимо за точною назвою, результат зберігаємо в цьому браузері
  // companies: сага без колекції TMDB, збирається з фільмів студій (vc: мінімум голосів, щоб відсіяти дрібне)
  var SAGAS = [['Marvel', 'Marvel', 0, { companies: '420', vc: 300, from: '2008-01-01', cols: ['The Avengers'] }], ['DC', 'DC', 0, { companies: '429|9993|128064|184898', vc: 800 }], ['Гаррі Поттер', 'Harry Potter'], ['Володар перснів', 'The Lord of the Rings', 0, { films: [['The Lord of the Rings: The War of the Rohirrim', '2024']] }], ['Хоббіт', 'The Hobbit'], ['Зоряні війни', 'Star Wars', 0, { films: [['Star Wars: The Clone Wars', '2008'], ['Rogue One: A Star Wars Story', '2016'], ['Solo: A Star Wars Story', '2018'], ['The Mandalorian and Grogu', '2026']] }], ['Месники', 'The Avengers'], ['Пірати Карибського моря', 'Pirates of the Caribbean'],
    ['Сам удома', 'Home Alone'], ['Матриця', 'The Matrix'], ['Голодні ігри', 'The Hunger Games'], ['Індіана Джонс', 'Indiana Jones'], ['Назад у майбутнє', 'Back to the Future'],
    ['Джон Вік', 'John Wick', 0, { films: [['From the World of John Wick: Ballerina', '2025']] }], ['Місія нездійсненна', 'Mission: Impossible'], ['Джеймс Бонд', 'James Bond'], ['Дюна', 'Dune'], ['Аватар', 'Avatar'], ['Темний лицар', 'The Dark Knight'], ['Фантастичні звірі', 'Fantastic Beasts'],
    ['Форсаж', 'The Fast and the Furious', 0, { films: [['Fast & Furious Presents: Hobbs & Shaw', '2019']] }], ['Людина-павук', 'Spider-Man', 0, { cols: ['The Amazing Spider-Man', 'Spider-Man (MCU)', 'Spider-Man: Spider-Verse'] }], ['Сутінки', 'The Twilight Saga'], ['Хрещений батько', 'The Godfather'], ['Той, хто біжить по лезу', 'Blade Runner'],
    ['Термінатор', 'The Terminator'], ['Роккі', 'Rocky', 0, { cols: ['Creed'] }], ['Рембо', 'Rambo'], ['Міцний горішок', 'Die Hard'], ['Смертельна зброя', 'Lethal Weapon'], 
    ['Борн', 'The Bourne'], ['Одинадцять друзів Оушена', "Ocean's"], ['Люди в чорному', 'Men in Black'], ['Мисливці на привидів', 'Ghostbusters'], ['Трансформери', 'Transformers'], ['Люди Ікс', 'X-Men'], ['Дедпул', 'Deadpool'],
    ['Залізна людина', 'Iron Man'], ['Капітан Америка', 'Captain America'], ['Тор', 'Thor'], ['Вартові Галактики', 'Guardians of the Galaxy'], ['Шерлок Голмс', 'Sherlock Holmes'], ['Kingsman', 'Kingsman'], ['Ілюзія обману', 'Now You See Me'], 
    ['Погані хлопці', 'Bad Boys'], ['Година пік', 'Rush Hour'], ['Заручниця', 'Taken'], ['Нестримні', 'The Expendables'], ['Поліцейський з Беверлі-Хіллз', 'Beverly Hills Cop'], ['Джуманджі', 'Jumanji'], ['Ніч у музеї', 'Night at the Museum'],
    ['Знайомство з батьками', 'Meet the Parents'], ['Похмілля у Вегасі', 'The Hangover'], ['Дивергент', 'Divergent'], ['Крик', 'Scream'],
    ['Історія іграшок', 'Toy Story', 1], ['Шрек', 'Shrek', 1, { cols: ['Puss in Boots'] }], ['Як приборкати дракона', 'How to Train Your Dragon', 1], ['Крижане серце', 'Frozen', 1], ['Льодовиковий період', 'Ice Age', 1], ['Нікчемний я', 'Despicable Me', 1, { cols: ['Minions'] }], ['Кунг-фу Панда', 'Kung Fu Panda', 1], ['Тачки', 'Cars', 1], ['Мадагаскар', 'Madagascar', 1, { films: [['Penguins of Madagascar', '2014']] }], ['Суперсімейка', 'The Incredibles', 1],
    ['У пошуках Немо', 'Finding Nemo', 1], ['Корпорація монстрів', 'Monsters, Inc.', 1], ['Головоломка', 'Inside Out', 1], ['Зоотрополіс', 'Zootopia', 1], ['Ваяна', 'Moana', 1], ['Король Лев', 'The Lion King', 1], ['Ральф', 'Wreck-It Ralph', 1],
    ['Монстри на канікулах', 'Hotel Transylvania', 1], ['Секретне життя домашніх тварин', 'The Secret Life of Pets', 1], ['Співай', 'Sing', 1], ['Ріо', 'Rio', 1], ['Сімейка Крудсів', 'The Croods', 1], ['Тролі', 'Trolls', 1], ['Хмарно, можливі фрикадельки', 'Cloudy with a Chance of Meatballs', 1]];
  var sagaMem = null, sagaBusy = null;
  // Колекція TMDB за точною англійською назвою («X Collection»)
  async function collHit(q) {
    var d = await tmdb('/search/collection', { query: q, language: 'en-US', page: 1 }), rs = Array.isArray(d.results) ? d.results : [], want = q.toLowerCase() + ' collection';
    return rs.filter(function (r) { return r && r.id > 0 && String(r.name || '').toLowerCase() === want; })[0] || rs.filter(function (r) { return r && r.id > 0 && String(r.name || '').toLowerCase().indexOf(q.toLowerCase()) === 0; })[0] || null;
  }
  // Уся сага: основна колекція + споріднені колекції + окремі фільми всесвіту, за датою виходу
  async function sagaData(q) {
    var s = SAGAS.filter(function (x) { return x[1] === q; })[0], m = sagaLoad()[q]; if (!s || !m || !(m.cid > 0)) throw err('TMDB_HTTP');
    var ex = s[3] || {}, cids = ex.companies ? [] : [m.cid], raw = [], i;
    if (ex.companies) {
      var cp = { with_companies: ex.companies, 'vote_count.gte': ex.vc || 300, sort_by: 'primary_release_date.asc', language: 'uk-UA', include_adult: 'false' }; if (ex.from) cp['primary_release_date.gte'] = ex.from;
      var d0 = await tmdb('/discover/movie', ext(cp, { page: 1 })), pages = Math.min(4, Number(d0.total_pages) || 1), more = [];
      for (i = 2; i <= pages; i++) more.push(tmdb('/discover/movie', ext(cp, { page: i })));
      [d0].concat(await Promise.all(more)).forEach(function (d) { (Array.isArray(d.results) ? d.results : []).forEach(function (r) { raw.push(r); }); });
    }
    for (i = 0; i < (ex.cols || []).length; i++) { try { var h = await collHit(ex.cols[i]); if (h && cids.indexOf(Math.floor(h.id)) < 0) cids.push(Math.floor(h.id)); } catch (e) { /* без цієї гілки */ } }
    for (i = 0; i < cids.length; i++) {
      try { var d = await tmdb('/collection/' + cids[i], { language: 'uk-UA' }); (Array.isArray(d.parts) ? d.parts : []).forEach(function (r) { raw.push(r); }); }
      catch (e) { if (i === 0 && !ex.companies) throw e; }
    }
    for (i = 0; i < (ex.films || []).length; i++) {
      try {
        var f = ex.films[i], sd = await tmdb('/search/movie', { query: f[0], year: f[1], language: 'uk-UA', page: 1, include_adult: 'false' }), rs = Array.isArray(sd.results) ? sd.results : [];
        var hit = rs.filter(function (r) { return r && yearOf(r.release_date) === f[1] && String(r.original_title || '').toLowerCase() === f[0].toLowerCase(); })[0] || rs.filter(function (r) { return r && yearOf(r.release_date) === f[1]; })[0];
        if (hit) raw.push(hit);
      } catch (e) { /* без цього фільму */ }
    }
    if (!s[2]) raw = raw.filter(function (r) { return !(r && Array.isArray(r.genre_ids) && r.genre_ids.indexOf(16) >= 0); }); // у кіносагах без мультфільмів
    var seen = {}, parts = raw.sort(function (a, b) { var x = a.release_date || '9999', y = b.release_date || '9999'; return x < y ? -1 : x > y ? 1 : 0; }).map(function (r) { return partOf(r, 'movie'); }).filter(function (p) { if (!p || seen[p.tid]) return false; seen[p.tid] = 1; return true; }).slice(0, 60);
    return { key: 'ms' + m.cid, name: s[0], src: 'tmdb', parts: parts };
  }
  function sagaLoad() { if (!sagaMem) { try { sagaMem = JSON.parse(localStorage.getItem('kinoman_sagas') || '{}') || {}; } catch (e) { sagaMem = {}; } } return sagaMem; }
  function sagaList(toon) {
    var m = sagaLoad();
    return SAGAS.filter(function (s) { return !!s[2] === !!toon; }).map(function (s) { var r = m[s[1]]; return { name: s[0], q: s[1], cid: r && r.cid > 0 ? r.cid : 0, back: r ? imgPath(r.back) : '', poster: r ? imgPath(r.poster) : '', miss: !!(r && r.miss) }; }).filter(function (s) { return !s.miss; });
  }
  // Довантажує ще не знайдені саги; повертає true, якщо щось змінилось
  function sagasResolve() {
    if (sagaBusy) return sagaBusy;
    var m = sagaLoad(), todo = SAGAS.filter(function (s) { return !m[s[1]]; }); if (!todo.length || !tmdbKeyOf()) return Promise.resolve(false);
    sagaBusy = (async function () {
      var n = 0;
      for (var i = 0; i < todo.length; i++) {
        try {
          var q = todo[i][1], cx = todo[i][3] && todo[i][3].companies, hit;
          if (cx) {
            // обкладинка — найпопулярніший фільм студії; cid умовний, лише як ключ марафону
            var dp = await tmdb('/discover/movie', { with_companies: cx, sort_by: 'popularity.desc', 'vote_count.gte': 1000, page: 1 }), top = (Array.isArray(dp.results) ? dp.results : []).filter(function (r) { return r && imgPath(r.backdrop_path); })[0];
            hit = top ? { id: 990000000 + Math.floor(Number(cx.split('|')[0])), backdrop_path: top.backdrop_path, poster_path: top.poster_path } : null;
          } else hit = await collHit(q);
          m[q] = hit && hit.id > 0 ? { cid: Math.floor(hit.id), back: imgPath(hit.backdrop_path), poster: imgPath(hit.poster_path) } : { miss: 1 }; n++;
        } catch (e) { if (e && (e.code === 'TMDB_NETWORK' || e.status === 401 || e.status === 429)) break; }
      }
      if (n) { try { localStorage.setItem('kinoman_sagas', JSON.stringify(m)); } catch (e) { /* лише на цей сеанс */ } }
      return n > 0;
    })();
    sagaBusy.then(function () { sagaBusy = null; }, function () { sagaBusy = null; });
    return sagaBusy;
  }
  // ---------- IP-TV: ваш плейлист m3u ----------
  // Плейлист (з особистим ключем провайдера) лежить лише в цьому браузері: не синхронізується й не потрапляє в копію
  var TV_KEY = 'kinoman_tv', TV_FAV = 'kinoman_tv_fav', TV_MAX = 8000;
  function tvAttr(line, name) { var m = new RegExp(name + '="([^"]*)"', 'i').exec(line); return m ? m[1].trim() : ''; }
  function parseM3U(text) {
    text = String(text || '').replace(/^﻿/, ''); if (!/#EXTM3U|#EXTINF/i.test(text.slice(0, 4000))) throw err('TV_BAD');
    var lines = text.split(/\r?\n/), ch = [], cur = null, grp = '', head = /#EXTM3U([^\n]*)/i.exec(text), tvg = head ? (tvAttr(head[1], 'url-tvg') || tvAttr(head[1], 'x-tvg-url')).split(',')[0].trim() : '';
    for (var i = 0; i < lines.length && ch.length < TV_MAX; i++) {
      var l = lines[i].trim(); if (!l) continue;
      if (/^#EXTINF/i.test(l)) { var c = l.indexOf(',', l.lastIndexOf('"') + 1); cur = { n: clean(c >= 0 ? l.slice(c + 1) : '').slice(0, 120), g: tvAttr(l, 'group-title').slice(0, 60), l: tvAttr(l, 'tvg-logo'), id: tvAttr(l, 'tvg-id').slice(0, 80) }; continue; }
      if (/^#EXTGRP:/i.test(l)) { grp = l.slice(8).trim().slice(0, 60); continue; }
      if (l.charAt(0) === '#') continue;
      if (/^(https?|rtmp|rtsp|udp):\/\//i.test(l)) { var x = cur || { n: '', g: '', l: '', id: '' }; ch.push([x.n || 'Канал ' + (ch.length + 1), l, x.g || grp || '', /^https?:\/\//i.test(x.l) ? x.l.slice(0, 500) : '', x.id]); cur = null; grp = ''; }
    }
    if (!ch.length) throw err('TV_EMPTY');
    return { tvg: /^https?:\/\//i.test(tvg) ? tvg : '', ch: ch };
  }
  function tvGet() { try { var o = JSON.parse(localStorage.getItem(TV_KEY) || 'null'); return o && Array.isArray(o.ch) ? o : null; } catch (e) { return null; } }
  var tvMem = null;
  function tvPlaylist() { return tvMem || (tvMem = tvGet()); }
  function tvSet(o) { tvMem = o; try { if (o) localStorage.setItem(TV_KEY, JSON.stringify(o)); else localStorage.removeItem(TV_KEY); return true; } catch (e) { return false; } }
  async function tvFromUrl(url) {
    url = String(url || '').trim(); if (!/^https?:\/\/\S+$/i.test(url)) throw err('TV_URL');
    if (/^http:/i.test(url) && location.protocol === 'https:') throw err('TV_MIXED');
    var res; try { res = await FB.fetch(url, { cache: 'no-cache' }); } catch (e) { throw err('TV_FETCH'); }
    if (!res.ok) { var e1 = err('TV_FETCH'); e1.status = res.status; throw e1; }
    var p = parseM3U(await res.text()); p.src = 'url'; p.url = url; p.at = FB.now();
    return { saved: tvSet(p), count: p.ch.length };
  }
  function tvFromText(text, name) { var p = parseM3U(text); p.src = 'file'; p.name = clean(name).slice(0, 80); p.at = FB.now(); return { saved: tvSet(p), count: p.ch.length }; }
  function tvFavs() { try { return JSON.parse(localStorage.getItem(TV_FAV) || '{}') || {}; } catch (e) { return {}; } }
  function tvToggleFav(name) { var f = tvFavs(); if (f[name]) delete f[name]; else f[name] = FB.now(); try { localStorage.setItem(TV_FAV, JSON.stringify(f)); } catch (e) { /* лише на цей сеанс */ } return !!f[name]; }
  function describeTvError(e) {
    var c = e && e.code;
    if (c === 'TV_URL') return 'Це не схоже на посилання. Вставте адресу плейлиста, що починається з https://.';
    if (c === 'TV_MIXED') return 'Браузер не дозволяє завантажити плейлист за адресою http:// із захищеного сайту. Завантажте його файлом.';
    if (c === 'TV_FETCH') return 'Не вдалося завантажити плейлист' + (e.status ? ' (код ' + e.status + ')' : '') + '. Провайдер може не дозволяти завантаження з сайтів. Збережіть плейлист файлом і додайте його звідти.';
    if (c === 'TV_BAD') return 'Це не плейлист m3u.';
    if (c === 'TV_EMPTY') return 'У плейлисті не знайшлося жодного каналу.';
    return null;
  }
  // Усі прем’єри: фільми, що виходять у прокат в Україні, і нові серіали на days днів уперед
  async function premieres(days) {
    var now = FB.now(), from = ymd(now), to = ymd(now + days * 86400000), ck = 'prem:' + from + ':' + days, c = catCache[ck];
    if (c && now - c.t < 3 * 3600000) return c.res;
    var mp = { language: 'uk-UA', region: 'UA', 'release_date.gte': from, 'release_date.lte': to, with_release_type: '2|3', sort_by: 'popularity.desc', include_adult: 'false' };
    var tp = { language: 'uk-UA', 'first_air_date.gte': from, 'first_air_date.lte': to, sort_by: 'popularity.desc', include_adult: 'false', without_genres: '10764|10767|10763|10766' };
    var ds = await Promise.all([tmdb('/discover/movie', ext(mp, { page: 1 })), tmdb('/discover/movie', ext(mp, { page: 2 })).catch(function () { return {}; }), tmdb('/discover/tv', ext(tp, { page: 1 }))]);
    // без російських і азійських (китайських, японських, корейських) — крім «Гри в кальмара» (TMDB 93405)
    // а також індійських, австрійських, данських, угорських і хорватських (за мовою й країною походження)
    var ASIA_PREM = ['zh', 'cn', 'ja', 'ko', 'hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa', 'gu', 'or', 'as', 'ur', 'da', 'hu', 'hr'], NO_C = ['CN', 'TW', 'HK', 'JP', 'KR', 'IN', 'AT', 'DK', 'HU', 'HR'];
    var badC = function (cs) { return (Array.isArray(cs) ? cs : []).some(function (c) { return NO_C.indexOf(typeof c === 'string' ? c : c && c.iso_3166_1) >= 0; }); };
    var squid = function (r) { return r.id === 93405 || /squid game|오징어 게임|гра в кальмара/i.test(String(r.original_name || r.original_title || '') + ' ' + String(r.name || r.title || '')); };
    var ok = function (r) { return r && r.id > 0 && imgPath(r.poster_path) && clean(r.title || r.name) && r.original_language !== 'ru' && ((ASIA_PREM.indexOf(r.original_language) < 0 && !badC(r.origin_country)) || squid(r)); };
    var seen = {}, movies = ds[0].results && ds[1].results ? ds[0].results.concat(ds[1].results) : (ds[0].results || []);
    movies = movies.filter(function (r) { if (!ok(r) || seen[r.id]) return false; seen[r.id] = 1; return true; }).slice(0, 36);
    // дата саме українського прокату (у списку TMDB лише дата світової прем’єри)
    var dates = await Promise.all(movies.map(function (r) {
      return tmdb('/movie/' + Math.floor(r.id), { append_to_response: 'release_dates' }).then(function (d0) {
        if (badC(d0.origin_country) || badC(d0.production_countries && d0.production_countries.length === 1 ? d0.production_countries : [])) return 'x';
        var d = d0.release_dates || {}, ua = (Array.isArray(d.results) ? d.results : []).filter(function (x) { return x && x.iso_3166_1 === 'UA'; })[0], best = '';
        ((ua && ua.release_dates) || []).forEach(function (x) { var dt = String(x.release_date || '').slice(0, 10); if ((x.type === 3 || x.type === 2) && dt >= from && dt <= to && (!best || dt < best)) best = dt; });
        return best;
      }, function () { return ''; });
    }));
    var out = [];
    movies.forEach(function (r, i) { if (dates[i] === 'x') return; var dt = dates[i] || String(r.release_date || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || dt < from || dt > to) return; out.push({ r: { tid: Math.floor(r.id), mt: 'movie', title: clean(r.title), year: yearOf(dt), poster: r.poster_path }, date: dt, label: 'Прем’єра в кіно', kind: 'prem' }); });
    (ds[2].results || []).filter(ok).slice(0, 20).forEach(function (r) { var dt = String(r.first_air_date || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || dt < from || dt > to) return; out.push({ r: { tid: Math.floor(r.id), mt: 'tv', title: clean(r.name), year: yearOf(dt), poster: r.poster_path }, date: dt, label: 'Новий серіал', kind: 'ep' }); });
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    catCache[ck] = { t: now, res: out }; return out;
  }
  // Календар: усе з власних списків на days днів уперед (без обмеження кількості)
  function calendar(days) {
    var today = ymd(FB.now()), out = [];
    Object.keys(S.items).forEach(function (k) {
      var it = S.items[k]; if (it.arch) return;
      if (it.type === 'series') { var na = it.nextAir; if (na && na.date >= today && daysBetween(today, na.date) <= days && !(it.status === 'seen' && !(it.doneS && na.s > it.doneS))) out.push({ item: it, date: na.date, s: na.s || 0, e: na.e || 0, label: na.s ? 'S' + na.s + 'E' + na.e : 'Нова серія', kind: 'ep' }); }
      else if (it.status === 'want') { var r = releasedIso(it.released); if (r && r >= today && daysBetween(today, r) <= days) out.push({ item: it, date: r, label: 'Прем’єра', kind: 'prem' }); }
      if (it.status !== 'seen' && it.planAt && it.planAt >= today && daysBetween(today, it.planAt) <= days) out.push({ item: it, date: it.planAt, label: 'Запланований перегляд', kind: 'plan' });
    });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  // Дати всіх серій сезону (щоб показати в календарі не лише найближчу)
  var seasonMem = {};
  async function seasonDates(it, s) {
    s = Math.floor(Number(s)); if (!it || !(it.tmdbId > 0) || !(s > 0) || !tmdbKeyOf()) return [];
    var k = it.tmdbId + ':' + s, c = seasonMem[k]; if (c && FB.now() - c.t < 21600000) return c.eps;
    var d = await tmdb('/tv/' + it.tmdbId + '/season/' + s, { language: 'uk-UA' });
    var eps = (Array.isArray(d.episodes) ? d.episodes : []).filter(function (e) { return e && e.episode_number > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(e.air_date || '')); }).map(function (e) { return { e: Math.floor(e.episode_number), date: e.air_date, name: clean(e.name).slice(0, 80) }; });
    seasonMem[k] = { t: FB.now(), eps: eps }; return eps;
  }
  async function aiMarathon(q) {
    q = clean(q).slice(0, 120); if (q.length < 2) return null;
    var o = await geminiJson('Склади кіномарафон для глядача з України за запитом: «' + q + '». Перелічи фільми й серіали франшизи в найкращому порядку перегляду (якщо просять хронологічно — за подіями сюжету, інакше — за виходом). Лише реально існуючі назви, до 40 позицій, без анонсованих, що ще не вийшли. Дай коротку назву марафону українською.',
      { type: 'OBJECT', properties: { name: { type: 'STRING' }, items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, original_title: { type: 'STRING' }, year: { type: 'STRING' }, type: { type: 'STRING' } }, required: ['title', 'original_title', 'year', 'type'] } } }, required: ['name', 'items'] });
    var want = (Array.isArray(o.items) ? o.items : []).slice(0, 40).map(function (x) { return { title: clean(x.title).slice(0, 120), orig: clean(x.original_title).slice(0, 120), year: /^\d{4}/.test(String(x.year)) ? String(x.year).slice(0, 4) : '', mt: x.type === 'tv' ? 'tv' : 'movie' }; }).filter(function (x) { return x.title || x.orig; });
    var found = new Array(want.length), next = 0;
    async function worker() { while (next < want.length) { var i = next++; try { found[i] = await findTmdb(want[i]); } catch (e) { found[i] = null; } } }
    await Promise.all([worker(), worker(), worker()]);
    var seen = {}, parts = [];
    found.forEach(function (h) { if (!h || seen[h.mt + h.tid]) return; seen[h.mt + h.tid] = 1; var p = cleanPart({ tid: h.tid, mt: h.mt, title: h.title, year: h.year, poster: h.poster }); if (p) parts.push(p); });
    return { key: '', name: clean(o.name).slice(0, 80) || q, src: 'ai', parts: parts, missed: want.length - parts.length };
  }
  function saveMarathon(m) {
    if (!m || !m.parts || !m.parts.length) return null;
    var id = m.key && /^m[\w-]{1,30}$/.test(m.key) ? m.key : 'ma' + FB.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    var t = FB.now(), ex = S.mar[id];
    S.mar[id] = cleanMar((function () { var o = {}; o[id] = { name: m.name, src: m.src, parts: m.parts, at: ex && !ex.del ? ex.at : t, upd: stamp(ex && ex.upd), del: false }; return o; })())[id];
    save(); return id;
  }
  function removeMarathon(id) { var m = S.mar[id]; if (!m) return; m.del = true; m.upd = stamp(m.upd); save(); }
  function marathonOf(id) { var m = S.mar[id]; return m && !m.del ? progressOf(id, m) : null; }
  function progressOf(id, m) {
    var parts = m.parts.map(function (p, i) { return { tid: p.tid, mt: p.mt, title: p.title, year: p.year, poster: p.poster, rank: i + 1, st: tmdbStatus(p.mt, p.tid) }; });
    var done = parts.filter(function (p) { return p.st === 'seen'; }).length, nxt = null;
    for (var i = 0; i < parts.length && !nxt; i++) if (parts[i].st !== 'seen') nxt = parts[i];
    return { id: id, name: m.name, src: m.src, parts: parts, done: done, total: parts.length, next: nxt, upd: m.upd };
  }
  function marathons() {
    return Object.keys(S.mar).filter(function (k) { return !S.mar[k].del; }).map(function (k) { return progressOf(k, S.mar[k]); })
      .sort(function (a, b) { return (a.done === a.total) - (b.done === b.total) || b.upd - a.upd; });
  }
  function mergeIn(o) {
    var added = 0, updated = 0, removed = 0;
    var gone = cleanGone(o.gone); Object.keys(gone).forEach(function (k) { if (!(S.gone[k] >= gone[k])) S.gone[k] = gone[k]; });
    var cols = cleanCols(o.cols); Object.keys(cols).forEach(function (k) { var c = cols[k], ex = S.cols[k]; if (!ex || c.upd > ex.upd) S.cols[k] = c; });
    mergeMar(o.mar); mergeFol(o.fol);
    if (o.items && typeof o.items === 'object') Object.keys(o.items).slice(0, 5000).forEach(function (k) {
      var n = normalizeItem(o.items[k]); if (!n) return; var ex = S.items[n.id];
      if (S.gone[n.id] && S.gone[n.id] >= n.updatedAt) return;
      if (!ex) { S.items[n.id] = n; added++; return; }
      var mw = n.type === 'series' || ex.type === 'series' ? mergeWatched(ex, n) : null;
      if (n.updatedAt > ex.updatedAt) { S.items[n.id] = n; updated++; }
      else if (mw && !sameKeys(mw.watched, ex.watched)) updated++; // інша сторона має позначки, яких тут немає
      if (mw) { S.items[n.id].watched = mw.watched; S.items[n.id].wt = mw.wt; }
    });
    Object.keys(S.gone).forEach(function (k) { var ex = S.items[k]; if (ex && S.gone[k] >= ex.updatedAt) { delete S.items[k]; removed++; } });
    mergeTwoCol();
    return { added: added, updated: updated, removed: removed };
  }
  async function syncCall(body) {
    var res; try { res = await FB.fetch(S.sync.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' }); } catch (e) { throw err('SYNC_NETWORK'); }
    if (!res.ok) { var e1 = err('SYNC_HTTP'); e1.status = res.status; throw e1; }
    var o; try { o = await res.json(); } catch (e2) { throw err('SYNC_BAD'); }
    if (!o || o.ok !== true) { var e3 = err(o && o.error === 'code' ? 'SYNC_CODE' : o && o.error === 'action' ? 'SYNC_OLD' : o && o.error === 'nofile' ? 'BAK_NOFILE' : 'SYNC_BAD'); throw e3; }
    return o;
  }
  var syncFlight = null, pushedSeq = -1;
  // Одна синхронізація за раз: ручна й автоматична не перетинаються
  function syncNow() {
    if (!S.sync.url || !S.sync.code) return Promise.reject(err('NEED_SYNC'));
    if (syncFlight) return syncFlight;
    syncFlight = (async function () {
      var got = await syncCall({ action: 'get', code: S.sync.code });
      var r = { added: 0, updated: 0, removed: 0 };
      if (got.data && typeof got.data === 'object') { if (got.data.app !== 'kino') throw err('SYNC_BAD'); r = mergeIn(got.data); save(true); }
      // нічого не змінилося ні тут, ні там: зайвий запис у Google не потрібен
      if (pushedSeq !== saveSeq || r.added || r.updated || r.removed) { await syncCall({ action: 'put', code: S.sync.code, data: payload() }); }
      S.sync.at = FB.now(); save(true); pushedSeq = saveSeq; return r;
    })();
    var done = function () { syncFlight = null; };
    syncFlight.then(done, done);
    return syncFlight;
  }
  function describeSyncError(e) {
    var c = e && e.code;
    if (c === 'NEED_SYNC') return 'Вставте адресу скрипта й секретне слово.';
    if (c === 'SYNC_OLD') return 'Скрипт у Google ще старої версії, без резервних копій. Оновіть його за інструкцією нижче.';
    if (c === 'BAK_NOFILE') return 'Цієї копії вже немає в Google Диску.';
    if (c === 'SYNC_NETWORK') return 'Немає зв’язку зі скриптом Google. Перевірте інтернет і чи скрипт розгорнуто для «Усі».';
    if (c === 'SYNC_CODE') return 'Секретне слово не збігається з тим, що в скрипті.';
    if (c === 'SYNC_HTTP') return 'Google повернув помилку (код ' + e.status + '). Перевірте, що скрипт розгорнуто як вебзастосунок.';
    if (c === 'SYNC_BAD') return 'Скрипт відповів не так, як очікувалось. Перевірте, що вставлено код саме для Kinoman.';
    if (c === 'ADVICE_EMPTY') return 'Спершу оцініть кілька фільмів, щоб порада була точною.';
    return null;
  }

  // ---------- Копія даних ----------
  function exportJSON() {
    S.meta.lastBackup = FB.now(); save(true);
    return JSON.stringify(payload(), null, 2);
  }
  function importJSON(text) {
    var o; try { o = JSON.parse(text); } catch (e) { return { error: 'Це не файл копії: не вдалося прочитати.' }; }
    if (!o || o.app !== 'kino' || !o.items || typeof o.items !== 'object') return { error: 'Це не файл копії Kinoman.' };
    var added = 0, updated = 0;
    Object.keys(o.items).slice(0, 5000).forEach(function (k) {
      var n = normalizeItem(o.items[k]); if (!n) return; var ex = S.items[n.id];
      if (!ex) { S.items[n.id] = n; delete S.gone[n.id]; added++; } else if (n.updatedAt > ex.updatedAt) { S.items[n.id] = n; updated++; }
    });
    var cols = cleanCols(o.cols); Object.keys(cols).forEach(function (k) { var c = cols[k], ex = S.cols[k]; if (!ex || c.upd > ex.upd) S.cols[k] = c; });
    mergeMar(o.mar); mergeFol(o.fol);
    save(); return { added: added, updated: updated };
  }

  Object.assign(FB, {
    VERSION: VERSION, changeSeq: function () { return saveSeq; }, init: init, on: on, save: save, isSaveFailed: function () { return saveFailed; },
    newEpisodes: newEpisodes, newSeasons: newSeasons, hasNewSeason: hasNewSeason, skipSeason: skipSeason, markEpisodeSeen: markEpisodeSeen, upcoming: upcoming, refreshSeries: refreshSeries, duoPick: duoPick, records: records, ymd: ymd,
    discover: discover, person: person, findPerson: findPerson, ageOf: ageOf, followed: followed, isFollowed: isFollowed, setFollow: setFollow, refreshFollowed: refreshFollowed, folUpcoming: folUpcoming, advise: advise, findTmdb: findTmdb, colList: colList, addQuery: addQuery, queries: queries, clearQueries: clearQueries, status: status, recapOptions: recapOptions, recapOf: recapOf, aiRecap: aiRecap, imdbFor: imdbFor, isNope: isNope, setNope: setNope, nopeCount: nopeCount, clearNope: clearNope, toggleTwo: toggleTwo, toggleFam: toggleFam, hideGrpOn: hideGrpOn, setHideGrp: setHideGrp, aiReview: aiReview, reviewOf: reviewOf, addCol: addCol, renameCol: renameCol, removeCol: removeCol, toggleCol: toggleCol, colItems: colItems, nextForMe: nextForMe, epCode: epCode, yearStats: yearStats, syncOf: syncOf, setSync: setSync, syncNow: syncNow, mergeIn: mergeIn,
    collName: collName, tmdbCollection: tmdbCollection, searchMarathons: searchMarathons, aiMarathon: aiMarathon, saveMarathon: saveMarathon, removeMarathon: removeMarathon, marathons: marathons, marathonOf: marathonOf,
    setArch: setArch, archived: archived, oldCount: oldCount, SORTS_FOR: SORTS_FOR,
    backupNow: backupNow, backupDue: backupDue, autoBackup: autoBackup, listBackups: listBackups, restoreBackup: restoreBackup,
    keyOf: keyOf, setKey: setKey, tmdbKeyOf: tmdbKeyOf, setTmdbKey: setTmdbKey, tmdbExtras: tmdbExtras, setExtras: setExtras, tmdbImdbId: tmdbImdbId, charts: charts, setPlan: setPlan, setTmdbRef: setTmdbRef, tmdbStatus: tmdbStatus, isToon: isToon, tmdbItem: tmdbItem, toonWest: toonWest, setToonWest: setToonWest, studios: studios, studioDef: studioDef, fillTmdbIds: fillTmdbIds, collDefs: collDefs, collection: collection, parseM3U: parseM3U, tvPlaylist: tvPlaylist, tvSet: tvSet, tvFromUrl: tvFromUrl, tvFromText: tvFromText, tvFavs: tvFavs, tvToggleFav: tvToggleFav, premieres: premieres, COLL_GENRES: COLL_GENRES, COLL_AGES: COLL_AGES, CATS: CATS, suggest: suggest, testTmdb: testTmdb, tmdbImg: tmdbImg, gemKeyOf: gemKeyOf, setGemKey: setGemKey, foreignGemKey: foreignGemKey, useForeignGemKey: useForeignGemKey, translateItem: translateItem, setTranslation: setTranslation, testGemini: testGemini, genreUk: genreUk, countryUk: countryUk, langUk: langUk, dateUk: dateUk, hasCyrillic: hasCyrillic, search: search, details: details, loadSeason: loadSeason, testKey: testKey, describeError: describeError, toItem: toItem,
    getItem: getItem, setStatus: setStatus, setMyRating: setMyRating, setNote: setNote, removeItem: removeItem, restoreItem: restoreItem, refresh: refresh,
    toggleEpisode: toggleEpisode, setSeasonWatched: setSeasonWatched, seasonProgress: seasonProgress, watchedCount: watchedCount,
    list: list, genres: genres, randomPick: randomPick, stats: stats, fmtMinutes: fmtMinutes, SORTS: SORTS, brief: brief,
    backOf: backOf, backKnown: backKnown, setBack: setBack, fetchBack: fetchBack, sagaList: sagaList, sagasResolve: sagasResolve, sagaData: sagaData, calendar: calendar, seasonDates: seasonDates, today: function () { return ymd(FB.now()); },
    exportJSON: exportJSON, importJSON: importJSON, isId: isId, normalizeState: normalizeState, normalizeItem: normalizeItem, api: api, epKey: epKey
  });
  init();
})();
