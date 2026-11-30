'use strict';
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const state = {articles: [], words: [], stats: {}, route: '', article: null, lookup: null, query: '', level: 'all', wordFilter: 'all', wordQuery: '', reviewQueue: [], reviewTotal: 0, reviewBusy: false, calendarOffset: 0};
let toastTimer, lookupVersion = 0, pendingConfirm, activeSeconds = 0, lastTick = performance.now(), pendingProgress = 0, saving = false;
let fontSize = 20, lineHeight = 1.9;
try { fontSize = Math.min(28, Math.max(16, Number(localStorage.getItem('readscope.font')) || 20)); lineHeight = Math.min(2.4, Math.max(1.5, Number(localStorage.getItem('readscope.line')) || 1.9)); } catch {}

async function api(path, method = 'GET', data) {
  const response = await fetch('/api' + path, {method, headers: {'Content-Type': 'application/json'}, ...(data === undefined ? {} : {body: JSON.stringify(data)})});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败，请重试');
  return result;
}
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 4200); }
function handleError(error) { console.error(error); toast(error.message || '操作失败，请确认服务正在运行'); }
async function refresh() { [state.articles, state.words, state.stats] = await Promise.all([api('/articles'), api('/words'), api('/stats')]); $('#nav-words').textContent = state.words.length; }
function levelBadge(level) { return `<span class="badge level-${esc(level)}">${esc(level)}</span>`; }
function empty(title, description) { return `<div class="empty"><span class="empty-mark">▤</span><h3>${esc(title)}</h3><p>${esc(description)}</p></div>`; }
function download(filename, text, mime) { const url = URL.createObjectURL(new Blob([text], {type: mime})); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function confirmAction(message, callback) { $('#confirm-text').textContent = message; pendingConfirm = callback; $('#confirm-dialog').showModal(); }
function stopSpeech() { if ('speechSynthesis' in window) speechSynthesis.cancel(); const button = $('#speak-article'); if (button) button.textContent = '▷ 朗读全文'; }
function speak(text, button) {
  if (!('speechSynthesis' in window)) return toast('当前浏览器不支持朗读，请使用 Chrome 或 Edge');
  if (speechSynthesis.speaking) { stopSpeech(); return; }
  const chunks = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  if (button) button.textContent = '■ 停止朗读';
  let index = 0;
  const next = () => {
    if (index >= chunks.length) { if (button) button.textContent = '▷ 朗读全文'; return; }
    const utterance = new SpeechSynthesisUtterance(chunks[index++]); utterance.lang = 'en-GB'; utterance.rate = 0.9;
    utterance.onend = next; utterance.onerror = e => { if (e.error !== 'interrupted' && e.error !== 'canceled') toast('朗读不可用，请检查系统英语语音包'); if (button) button.textContent = '▷ 朗读全文'; };
    speechSynthesis.speak(utterance);
  }; next();
}

function library() {
  const s = state.stats;
  const continuing = state.articles.filter(a => a.progress > 0 && a.progress < 100).sort((a,b) => (b.last_read || '').localeCompare(a.last_read || ''))[0];
  return `<section class="page-heading"><div><span class="eyebrow">YOUR DAILY READING, REIMAGINED</span><h1>让每一次阅读，都有收获<span class="accent">。</span></h1><p>在流畅阅读中理解世界，在日常积累中看见成长。</p></div><button class="btn primary" id="open-import">＋ 导入文章</button></section>
    <section class="hero"><div class="hero-copy"><span class="hero-kicker">A WINDOW TO THE WORLD</span><h2>把好奇心，<br>变成你的阅读习惯。</h2><p>一篇文章，一点新知。<br>让陌生的单词，成为熟悉的表达。</p><a class="btn light" href="#read/${continuing?.id || state.articles[0]?.id || ''}">${continuing ? '继续上次阅读' : '开始今日阅读'}</a></div><div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><span class="spark spark-one">✧</span><span class="spark spark-two">✦</span><div class="paper paper-back"></div><div class="paper paper-front"><span class="paper-small">THE DAILY READ</span><span class="paper-title">Stay curious.<br>Read further.</span><div class="paper-landscape"><i></i><b></b></div><div class="paper-lines"></div><span class="paper-caption">A new perspective, every day.</span></div><span class="floating-word">curiosity <small>/ˌkjʊəriˈɒsəti/</small><strong>n. 好奇心；求知欲</strong></span></div></section>
    <section class="stat-strip" aria-label="学习概览"><div><span class="stat-symbol">▤</span><p><strong>${s.completed}</strong><span>已读文章</span></p></div><div><span class="stat-symbol">Aa</span><p><strong>${s.words}</strong><span>收藏生词</span></p></div><div><span class="stat-symbol">◷</span><p><strong>${Math.floor(s.reading_seconds / 60)}<small> 分钟</small></strong><span>累计阅读</span></p></div><div><span class="stat-symbol">♧</span><p><strong>${s.streak}<small> 天</small></strong><span>连续打卡</span></p></div></section>
    <div class="library-layout"><section><div class="section-heading"><div><h2>你的阅读书架 <span class="count">${state.articles.length}</span></h2><p>从感兴趣的主题，开启一段阅读。</p></div></div><div class="filters"><div class="segmented" aria-label="难度筛选">${['all','B1','B2','C1'].map(l => `<button data-level="${l}" class="${state.level === l ? 'active' : ''}" aria-pressed="${state.level === l}">${l === 'all' ? '全部' : l}</button>`).join('')}</div><input type="search" id="article-search" aria-label="搜索文章" placeholder="搜索标题、主题…" value="${esc(state.query)}"></div><div id="article-grid" class="article-grid">${articleCards()}</div></section>
    <aside class="daily-panel"><span class="eyebrow">SMALL STEPS, REAL PROGRESS</span><h3>今日学习计划</h3><div class="daily-item"><span>01</span><div><strong>读一篇，认识世界</strong><p>保留好奇，按自己的节奏阅读</p></div></div><div class="daily-item"><span>02</span><div><strong>温故，让生词留下来</strong><p>${s.due ? `${s.due} 个单词等待今天复习` : '从阅读中收藏你的第一个生词'}</p></div></div><button class="btn secondary full" id="start-review">复习生词 <span>${s.due}</span></button><div class="daily-rule"></div><button class="btn ${s.checked_today ? 'secondary' : 'primary'} full" id="checkin">${s.checked_today ? '✓ 今日已打卡' : '完成今日打卡'}</button><p class="field-hint centered">阅读 30 秒或复习一个词即可打卡</p><div class="tip"><span>阅读小贴士</span><p>不必查清每一个词。先理解文章的主线，再回头整理值得记住的表达。</p></div></aside></div>`;
}
function articleCards() {
  const list = state.articles.filter(a => (state.level === 'all' || a.level === state.level) && (a.title + a.subtitle + a.category).toLowerCase().includes(state.query.toLowerCase()));
  return list.length ? list.map(a => `<article class="article-card"><div class="card-top"><span class="category">${esc(a.category)}</span>${levelBadge(a.level)}</div><a href="#read/${a.id}" class="article-title">${esc(a.title)}</a><p class="article-subtitle">${esc(a.subtitle)}</p><p class="article-excerpt">${esc(a.body.slice(0, 128))}…</p><div class="card-meta"><span>${a.word_count} 词 · 约 ${Math.max(1, Math.ceil(a.word_count / 150))} 分钟</span><span>${a.progress === 100 ? '✓ 已读完' : a.progress ? `已读 ${a.progress}%` : '未开始'}</span></div><div class="progress-track"><div style="width:${a.progress}%"></div></div><div class="card-bottom"><span>${a.source.startsWith('ReadScope 原创') ? '原创教学短文' : '个人导入'}</span><a href="#read/${a.id}">${a.progress ? '继续阅读' : '开始阅读'}</a></div></article>`).join('') : empty('暂时没有匹配的文章', '换个关键词，或导入一篇你想读的文章。');
}

function reader(article) {
  return `<div class="reader-top"><a href="#library" class="text-link">返回书架</a><div><button class="btn secondary compact" id="speak-article">▷ 朗读全文</button><button class="icon-btn delete-article" title="删除文章" aria-label="删除文章">×</button></div></div><div class="reader-layout"><article class="reader-paper"><div class="reader-meta"><span class="category">${esc(article.category)}</span>${levelBadge(article.level)}<span>${article.word_count} WORDS</span></div><h1 class="reader-title">${esc(article.title)}</h1><p class="reader-subtitle">${esc(article.subtitle)}</p><p class="source-line">${esc(article.source)}</p><div class="reading-toolbar"><label>字号 <input type="range" id="font-size" min="16" max="28" value="${fontSize}" aria-label="正文字号"><output id="font-output">${fontSize}</output></label><label>行距 <select id="line-height"><option value="1.5" ${lineHeight === 1.5 ? 'selected' : ''}>紧凑</option><option value="1.9" ${lineHeight === 1.9 ? 'selected' : ''}>舒适</option><option value="2.4" ${lineHeight === 2.4 ? 'selected' : ''}>宽松</option></select></label><span>划词，或双击单词查释义</span></div><div id="article-body" class="article-body" style="font-size:${fontSize}px;line-height:${lineHeight}">${article.body.split(/\n\s*\n/).map(p => `<p>${esc(p)}</p>`).join('')}</div><div class="reading-end"><span class="eyebrow">A LITTLE MORE UNDERSTOOD</span><h3>又多认识了世界一点。</h3><p>把值得记住的词留下，让这次阅读继续生长。</p><button class="btn primary" id="complete-article">${article.progress === 100 ? '✓ 已完成阅读' : '标记读完并保存'}</button></div></article><aside class="reader-aside"><section class="dictionary-panel"><div class="section-heading"><h3>阅读伴侣</h3><span class="tiny-tag">随读随查</span></div><form id="lookup-form" class="lookup-form"><input id="lookup-input" aria-label="查找英文单词" placeholder="输入英文单词…" maxlength="60" required><button class="btn primary compact">查词</button></form><div id="dictionary-result"><div class="dictionary-empty"><span>Aa</span><h3>让理解，紧挨着阅读。</h3><p>在左侧选中一个单词，<br>释义与原句会出现在这里。</p></div><div class="word-suggestions">试试 ${['urban','curiosity','sustainable'].map(w => `<button data-lookup="${w}">${w}</button>`).join('')}</div></div><p class="field-hint dictionary-disclaimer">内置教学词表 · 非权威词典<br>未收录的词可手动填写释义。</p></section><section class="reading-status"><div><span>本篇阅读进度</span><strong id="reading-percent">${article.progress}%</strong></div><div class="progress-track"><div id="reading-bar" style="width:${article.progress}%"></div></div><p>自动保存进度 · 回来时继续阅读</p><button class="btn secondary full" id="checkin">${state.stats.checked_today ? '✓ 今日已打卡' : '完成今日打卡'}</button></section></aside></div>`;
}
async function lookupWord(word, context = '') {
  const version = ++lookupVersion;
  $('#dictionary-result').innerHTML = '<p class="muted">正在查词…</p>';
  try {
    const result = await api('/lookup?word=' + encodeURIComponent(word));
    if (version !== lookupVersion || !state.article || !$('#dictionary-result')) return;
    state.lookup = {...result, context, article_title: state.article.title};
    $('#lookup-input').value = result.word;
    $('#dictionary-result').innerHTML = `<div class="word-result"><div class="word-result-head"><h2>${esc(result.word)}</h2><button class="icon-btn" id="speak-word" aria-label="朗读单词">▷</button></div><span class="phonetic">${esc(result.phonetic)}</span>${result.lemma && result.lemma !== result.word ? `<p class="field-hint">词形参考：${esc(result.lemma)}</p>` : ''}<label class="meaning-label">${result.found ? '基础释义（可修订）' : '未收录，请补充释义'}<textarea id="word-meaning" rows="3" maxlength="1000" placeholder="输入经过查证的中文释义">${esc(result.meaning)}</textarea></label>${context ? `<div class="context-block"><span>你正在读的原句</span><p>${esc(context)}</p></div>` : ''}${result.example ? `<p class="dictionary-example">${esc(result.example)}</p>` : ''}<button class="btn primary full" id="save-word">${state.words.some(w => w.word === result.word) ? '更新已收藏生词' : '＋ 加入生词本'}</button></div>`;
  } catch (error) { if (version === lookupVersion && $('#dictionary-result')) $('#dictionary-result').innerHTML = `<p class="error-text">${esc(error.message)}</p>`; }
}
function selectionLookup() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !$('#article-body')?.contains(selection.anchorNode) || !$('#article-body').contains(selection.focusNode)) return;
  const selected = selection.toString().trim().replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '');
  if (!/^[a-zA-Z][a-zA-Z'’ -]{0,59}$/.test(selected)) return;
  const parent = selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement;
  const paragraph = parent.closest('p')?.textContent || '';
  const sentences = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [paragraph];
  const sentence = sentences.find(s => s.toLowerCase().includes(selected.toLowerCase())) || paragraph;
  lookupWord(selected, sentence.trim().slice(0, 2000));
}

function vocabulary() {
  return `<section class="page-heading"><div><span class="eyebrow">WORDS THAT STAY WITH YOU</span><h1>今天遇见，明天记得。</h1><p>把散落在文章中的词，慢慢变成自己的表达。</p></div><div class="heading-actions"><button class="btn secondary" id="export-csv">导出生词</button><button class="btn primary" id="start-review">开始复习 · ${state.stats.due}</button></div></section><div class="vocab-summary"><div><strong>${state.words.length}</strong><span>收藏词汇</span></div><div><strong>${state.stats.due}</strong><span>今日待复习</span></div><div><strong>${state.stats.mastered}</strong><span>已掌握</span></div><p>保留原句，连同语境一起记住。<br><span>复习间隔随你的反馈调整。</span></p></div><div class="filters"><div class="segmented">${[['all','全部'],['new','新单词'],['learning','学习中'],['mastered','已掌握'],['due','今日待复习']].map(([key,label]) => `<button data-word-filter="${key}" class="${state.wordFilter === key ? 'active' : ''}" aria-pressed="${state.wordFilter === key}">${label}</button>`).join('')}</div><input type="search" id="word-search" aria-label="搜索生词" placeholder="搜索单词或释义…" value="${esc(state.wordQuery)}"></div><div id="word-list">${wordRows()}</div>`;
}
function wordRows() {
  const list = state.words.filter(w => (state.wordFilter === 'all' || state.wordFilter === w.mastery || (state.wordFilter === 'due' && w.due_date <= state.stats.today)) && (w.word + w.meaning).toLowerCase().includes(state.wordQuery.toLowerCase()));
  if (!list.length) return empty('这里还没有单词', '打开一篇文章，选中英文单词，将它和原句一起收藏。');
  return list.map(w => `<article class="word-row"><div class="word-main"><h3>${esc(w.word)} <span>${esc(w.phonetic)}</span></h3><p>${esc(w.meaning)}</p>${w.context ? `<blockquote>${esc(w.context)}</blockquote>` : ''}<span class="field-hint">${esc(w.article_title || '手动收藏')} · 下次复习 ${esc(w.due_date)} · 已复习 ${w.repetitions} 次</span></div><div class="word-actions"><select data-mastery="${w.id}" aria-label="${esc(w.word)} 掌握度">${[['new','新单词'],['learning','学习中'],['mastered','已掌握']].map(([key,label]) => `<option value="${key}" ${w.mastery === key ? 'selected' : ''}>${label}</option>`).join('')}</select><button class="icon-btn" data-delete-word="${w.id}" aria-label="删除 ${esc(w.word)}">×</button></div></article>`).join('');
}
async function startReview() {
  await refresh();
  state.reviewQueue = state.words.filter(w => w.due_date <= state.stats.today);
  state.reviewTotal = state.reviewQueue.length;
  renderReview(); $('#review-dialog').showModal();
}
function renderReview() {
  const w = state.reviewQueue[0];
  $('#review-content').innerHTML = w ? `<div class="review-meta">${state.reviewTotal - state.reviewQueue.length + 1} / ${state.reviewTotal}<span>先回想，再翻看释义</span></div><div class="flashcard"><h2>${esc(w.word)}</h2><p class="phonetic">${esc(w.phonetic)}</p><p class="review-context">${esc(w.context || '试着回忆这个词的含义，或用它造一个句子。')}</p><div id="review-answer" hidden><p class="review-meaning">${esc(w.meaning)}</p></div></div><button class="btn primary full" id="reveal-answer">查看释义</button><div id="review-ratings" class="rating-buttons" hidden><button class="btn secondary" data-rating="again">还不熟<small>1 天后</small></button><button class="btn secondary" data-rating="good">记住了<small>${Math.min(180, Math.max(2, w.interval_days * 2))} 天后</small></button><button class="btn primary" data-rating="easy">很轻松<small>${Math.min(180, Math.max(4, w.interval_days * 3))} 天后</small></button></div>` : `<div class="review-done"><span>✓</span><h2>${state.reviewTotal ? '今天的复习，完成了。' : '暂时没有到期的生词。'}</h2><p>${state.reviewTotal ? `已复习 ${state.reviewTotal} 个词，下次见面也安排好了。` : '去读一篇文章，或在下次到期时回来。'}</p><button class="btn primary" data-close="review-dialog">回到学习空间</button></div>`;
}
async function rateWord(rating) {
  if (state.reviewBusy || !state.reviewQueue.length) return;
  state.reviewBusy = true;
  try { await api(`/words/${state.reviewQueue[0].id}/review`, 'POST', {rating}); state.reviewQueue.shift(); renderReview(); await refresh(); }
  finally { state.reviewBusy = false; }
}

function insights() {
  const s = state.stats;
  const current = new Date(s.today + 'T12:00:00');
  const view = new Date(current.getFullYear(), current.getMonth() + state.calendarOffset, 1);
  const year = view.getFullYear(), month = view.getMonth();
  const days = new Date(year, month + 1, 0).getDate(), start = (view.getDay() + 6) % 7;
  const cells = Array.from({length: start}, () => '<div class="calendar-blank"></div>');
  for (let day = 1; day <= days; day++) {
    const date = `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const record = s.activity.find(a => a.day === date);
    cells.push(`<div class="calendar-day ${date === s.today ? 'today' : ''} ${record?.checked ? 'checked' : ''}" aria-label="${date}${record?.checked ? ' 已打卡' : ''}"><span>${day}</span>${record?.checked ? '<strong>✓ 已打卡</strong>' : ''}${record && (record.seconds || record.reviews) ? `<small>${Math.floor(record.seconds / 60)} 分钟 · ${record.reviews} 次复习</small>` : ''}</div>`);
  }
  return `<section class="page-heading"><div><span class="eyebrow">YOUR LEARNING JOURNEY</span><h1>每一天，都算数。</h1><p>不追赶进度，只记录真实发生的积累。</p></div><button class="btn ${s.checked_today ? 'secondary' : 'primary'}" id="checkin">${s.checked_today ? '✓ 今日已打卡' : '完成今日打卡'}</button></section><div class="insight-stats"><div><span>连续打卡</span><strong>${s.streak}<small>天</small></strong></div><div><span>累计打卡</span><strong>${s.checkin_days}<small>天</small></strong></div><div><span>阅读总时长</span><strong>${Math.floor(s.reading_seconds / 60)}<small>分钟</small></strong></div><div><span>复习总次数</span><strong>${s.reviews}<small>次</small></strong></div></div><section class="calendar-panel"><div class="section-heading"><div><h2>${year} 年 ${month + 1} 月</h2><p>阅读 30 秒或完成一次复习，即可手动打卡。</p></div><div class="calendar-controls"><button class="btn secondary compact" id="previous-month">上月</button><button class="btn secondary compact" id="current-month">本月</button><button class="btn secondary compact" id="next-month">下月</button></div></div><div class="calendar-week">${['一','二','三','四','五','六','日'].map(d => `<span>周${d}</span>`).join('')}</div><div class="calendar-grid">${cells.join('')}</div><p class="field-hint">当前本地日期 ${s.today} · 阅读时长仅记录页面可见且最近有操作的时段；打卡不代表已理解文章。</p></section>`;
}
function about() {
  return `<section class="page-heading"><div><span class="eyebrow">LESS FRICTION, DEEPER LEARNING</span><h1>让阅读与积累，自然连接。</h1><p>阅界 ReadScope · 外刊学习助手 · 课程设计版 1.0</p></div></section><div class="guide-grid"><section class="guide-card"><h2>从一篇开始</h2><ol><li>从书架打开短文，或导入有权使用的英文正文。</li><li>调整字号、行距，双击或选中单词查看释义。</li><li>将单词和原句加入生词本，回来按计划复习。</li><li>阅读 30 秒或复习一个词后，在日历留下打卡。</li></ol></section><section class="guide-card"><h2>这些边界，值得了解</h2><p>示例文章是 AI 辅助编写的原创教学材料，不是真实外刊转载。内置教学词表范围有限，未收录的词需要手动查证补充。</p><p>难度是参考标记，自动估算只考虑句长与长词比例。间隔复习采用可解释的简化规则，不是完整 SM-2。应用未接入生成式 AI 接口。</p></section><section class="guide-card"><h2>你的数据，留在本机</h2><p>文章、生词、复习和打卡记录保存于本机 SQLite 数据库。字号、行距保存在浏览器中。不需要登录或 API 密钥。</p><p>这是单用户本地应用，不提供多设备同步。朗读使用浏览器或系统语音，具体语音和联网需求由设备决定。</p><button class="btn secondary" id="export-json">导出全部学习数据（JSON）</button><p class="field-hint">此导出用于查看和迁移；当前界面不支持重新导入备份。</p></section><section class="guide-card"><h2>保持透明，也保持好奇</h2><p>本项目由 OpenAI Codex 协助设计和实现代码、教学内容、文档及测试。参赛者应审阅实现，完成必要的设计决策与实质性修改，并如实说明贡献。</p><p>没有伪造阅读数据、学习效果或人工参与记录。首次打开时，所有学习统计均从零开始。</p></section></div>`;
}

async function route() {
  await flushReading(); stopSpeech(); lookupVersion++;
  state.article = null; activeSeconds = 0; pendingProgress = 0; lastTick = performance.now();
  await refresh();
  state.route = location.hash.slice(1) || 'library';
  const [view, id] = state.route.split('/');
  const titles = {library:'文章书架', read:'专注阅读', words:'我的生词本', insights:'学习足迹', about:'使用指南'};
  $('#breadcrumb').innerHTML = `学习空间 <span>/</span> ${titles[view] || '文章书架'}`;
  $$('[data-nav]').forEach(el => { const active = el.dataset.nav === (view === 'read' ? 'library' : view); el.classList.toggle('active', active); active ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'); });
  if (view === 'read') {
    state.article = state.articles.find(a => a.id === Number(id));
    $('#main').innerHTML = state.article ? reader(state.article) : empty('没有找到这篇文章', '请返回文章书架，选择其他文章。');
    pendingProgress = state.article?.progress || 0;
  } else $('#main').innerHTML = view === 'words' ? vocabulary() : view === 'insights' ? insights() : view === 'about' ? about() : library();
  window.scrollTo(0,0);
  if (state.article && state.article.progress > 5 && state.article.progress < 100) {
    requestAnimationFrame(() => { const body = $('#article-body'); const top = body.getBoundingClientRect().top + scrollY; const range = Math.max(0, body.offsetHeight - innerHeight * 0.6); window.scrollTo(0, top + range * state.article.progress / 100 - innerHeight * 0.2); });
  }
}
async function flushReading() {
  while (saving) await new Promise(resolve => setTimeout(resolve, 30));
  if (!state.article) return;
  const article = state.article, seconds = Math.min(120, Math.floor(activeSeconds)), progress = Math.max(article.progress, pendingProgress);
  if (!seconds && progress === article.progress) return;
  saving = true; activeSeconds -= seconds;
  try { await api(`/articles/${article.id}/progress`, 'POST', {progress, seconds}); article.progress = progress; }
  catch (error) { if (state.article?.id === article.id) activeSeconds += seconds; throw error; }
  finally { saving = false; }
}
let lastActivity = performance.now();
['pointerdown','keydown','scroll'].forEach(event => window.addEventListener(event, () => { lastActivity = performance.now(); }, {passive:true}));
setInterval(() => {
  const tick = performance.now(), delta = Math.min(2, (tick - lastTick) / 1000); lastTick = tick;
  if (state.article && document.visibilityState === 'visible' && tick - lastActivity < 60000) activeSeconds += delta;
  if (activeSeconds >= 10) flushReading().catch(handleError);
}, 1000);
window.addEventListener('scroll', () => {
  const body = $('#article-body'); if (!body || !state.article) return;
  const rect = body.getBoundingClientRect();
  const progress = Math.max(0, Math.min(99, Math.round((innerHeight * 0.65 - rect.top) / Math.max(1, rect.height) * 100)));
  pendingProgress = Math.max(pendingProgress, progress);
  $('#reading-percent').textContent = `${pendingProgress}%`; $('#reading-bar').style.width = pendingProgress + '%';
}, {passive:true});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushReading().catch(handleError); });
window.addEventListener('pagehide', () => {
  if (!state.article || saving) return;
  fetch(`/api/articles/${state.article.id}/progress`, {method:'POST', headers:{'Content-Type':'application/json'}, keepalive:true, body:JSON.stringify({progress:Math.max(state.article.progress,pendingProgress), seconds:Math.min(120,Math.floor(activeSeconds))})}).catch(() => {});
  activeSeconds = 0;
});

document.addEventListener('click', async event => {
  const target = event.target.closest('button, [data-lookup]'); if (!target) return;
  try {
    if (target.dataset.close) { $('#' + target.dataset.close).close(); return; }
    if (target.id === 'open-import') $('#import-dialog').showModal();
    if (target.dataset.level) { state.level = target.dataset.level; $('#article-grid').innerHTML = articleCards(); $$('[data-level]').forEach(b => { b.classList.toggle('active', b === target); b.setAttribute('aria-pressed', String(b === target)); }); }
    if (target.dataset.wordFilter) { state.wordFilter = target.dataset.wordFilter; $('#word-list').innerHTML = wordRows(); $$('[data-word-filter]').forEach(b => { b.classList.toggle('active', b === target); b.setAttribute('aria-pressed', String(b === target)); }); }
    if (target.dataset.lookup) await lookupWord(target.dataset.lookup);
    if (target.id === 'save-word' && state.lookup) {
      const meaning = $('#word-meaning').value.trim(); if (!meaning) throw new Error('请先填写单词释义');
      await api('/words', 'POST', {...state.lookup, meaning}); await refresh(); target.textContent = '✓ 已加入生词本'; toast('已保存单词和语境，可前往生词本复习');
    }
    if (target.id === 'speak-word') speak(state.lookup.word);
    if (target.id === 'speak-article') speak(state.article.body, target);
    if (target.id === 'complete-article') { pendingProgress = 100; await flushReading(); target.textContent = '✓ 已完成阅读'; $('#reading-percent').textContent = '100%'; $('#reading-bar').style.width = '100%'; toast('阅读进度已保存'); }
    if (target.id === 'checkin') { await flushReading(); state.stats = await api('/checkin', 'POST', {}); target.textContent = '✓ 今日已打卡'; toast('今日打卡成功，明天继续！'); if (state.route === 'insights' || state.route === 'library') await route(); }
    if (target.classList.contains('delete-article')) { const id = state.article.id; confirmAction('删除本篇文章及其阅读进度。已收藏的生词和原句仍会保留。', async () => { await api('/articles/' + id, 'DELETE'); state.article = null; location.hash = '#library'; }); }
    if (target.dataset.deleteWord) confirmAction('删除该生词。过去的复习次数仍保留在学习足迹中。', async () => { await api('/words/' + target.dataset.deleteWord, 'DELETE'); await route(); toast('生词已删除'); });
    if (target.id === 'confirm-yes' && pendingConfirm) { const callback = pendingConfirm; pendingConfirm = null; $('#confirm-dialog').close(); await callback(); }
    if (target.id === 'start-review') await startReview();
    if (target.id === 'reveal-answer') { $('#review-answer').hidden = false; $('#review-ratings').hidden = false; target.hidden = true; }
    if (target.dataset.rating) await rateWord(target.dataset.rating);
    if (target.id === 'export-json') download('readscope-' + state.stats.today + '.json', JSON.stringify(await api('/export'), null, 2), 'application/json');
    if (target.id === 'export-csv') {
      const cell = value => '"' + String(value ?? '').replace(/^[=+@\-\t\r]/, c => "'" + c).replace(/"/g, '""') + '"';
      const rows = [['单词','释义','原句','来源','掌握度','复习日期'], ...state.words.map(w => [w.word,w.meaning,w.context,w.article_title,w.mastery,w.due_date])];
      download('readscope-vocabulary.csv', '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    }
    if (['previous-month','current-month','next-month'].includes(target.id)) { state.calendarOffset = target.id === 'current-month' ? 0 : state.calendarOffset + (target.id === 'previous-month' ? -1 : 1); $('#main').innerHTML = insights(); }
  } catch (error) { handleError(error); }
});
document.addEventListener('input', event => {
  const t = event.target;
  if (t.id === 'article-search') { state.query = t.value; $('#article-grid').innerHTML = articleCards(); }
  if (t.id === 'word-search') { state.wordQuery = t.value; $('#word-list').innerHTML = wordRows(); }
  if (t.id === 'font-size') { fontSize = Number(t.value); $('#article-body').style.fontSize = fontSize + 'px'; $('#font-output').textContent = fontSize; try { localStorage.setItem('readscope.font', fontSize); } catch {} }
});
document.addEventListener('change', async event => {
  const t = event.target;
  try {
    if (t.id === 'line-height') { lineHeight = Number(t.value); $('#article-body').style.lineHeight = lineHeight; try { localStorage.setItem('readscope.line', lineHeight); } catch {} }
    if (t.dataset.mastery) { await api('/words/' + t.dataset.mastery, 'PATCH', {mastery:t.value}); await refresh(); $('#main').innerHTML = vocabulary(); toast('掌握度与复习日期已更新'); }
    if (t.id === 'text-file' && t.files[0]) { const file = t.files[0]; if (file.size > 400000) throw new Error('请选择 400 KB 以内的文本文件'); $('#import-form [name="body"]').value = await file.text(); if (!$('#import-form [name="title"]').value) $('#import-form [name="title"]').value = file.name.replace(/\.txt$/i, ''); }
  } catch (error) { handleError(error); }
});
document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  try {
    if (form.id === 'lookup-form') await lookupWord($('#lookup-input').value);
    if (form.id === 'import-form') {
      const submit = $('[type="submit"]', form); submit.disabled = true;
      try { const data = Object.fromEntries(new FormData(form)); if (!data.source.trim()) delete data.source; const article = await api('/articles', 'POST', data); $('#import-dialog').close(); form.reset(); location.hash = '#read/' + article.id; toast('文章已加入书架'); } finally { submit.disabled = false; }
    }
  } catch (error) { handleError(error); }
});
document.addEventListener('pointerup', event => { if (event.target.closest('#article-body')) setTimeout(selectionLookup, 30); });
document.addEventListener('keyup', event => { if (event.key === 'Shift') selectionLookup(); });
$('#review-dialog').addEventListener('close', () => { if (state.route === 'words' || state.route === 'library' || state.route === 'insights') route().catch(handleError); });
window.addEventListener('hashchange', () => route().catch(handleError));
$('#today-label').textContent = new Intl.DateTimeFormat('zh-CN', {month:'long',day:'numeric',weekday:'long'}).format(new Date());
route().catch(error => { $('#main').innerHTML = empty('暂时无法连接学习空间', '请确认 Python 服务正在运行，然后刷新页面重试。'); handleError(error); });
