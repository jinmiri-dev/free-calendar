// 무료달력 화면. data/*.json 을 읽어 달력, 고른 날의 소식, 기관별 현황을 그린다.

import { validateReport, newId, firestoreUrl, commitBody, recentQuery, fromQueryResponse } from './reports.js';

const KIND_LABEL = {
  period: '기간 이벤트', deadline: '응모 마감', schedule: '배부 시작', start: '배부 소식', soldout: '품귀·소진', got: '받았다는 글', info: '소식',
  have: '있음 제보', out: '소진 제보', notyet: '배부 전 제보', cond: '조건부 제보',
};
// 달력 칸은 좁아서 짧은 말로 쓴다.
const CELL_LABEL = {
  period: '이벤트', deadline: '마감', schedule: '배부 시작', start: '배부', soldout: '품귀', got: '받음', info: '소식',
  have: '있음 제보', out: '소진 제보', notyet: '배부 전', cond: '조건부',
};
const KIND_ORDER = ['schedule', 'period', 'deadline', 'have', 'out', 'cond', 'notyet', 'got', 'start', 'soldout', 'info'];
const GOOD = new Set(['schedule', 'period', 'have', 'got']);
const BAD = new Set(['soldout', 'out', 'deadline']);
const VIA_LABEL = { 'google-news': '뉴스', 'naver-blog': '블로그', 'naver-cafe': '카페', dcinside: '커뮤니티' };
const COMMUNITY = new Set(['naver-blog', 'naver-cafe', 'dcinside']);
const TYPES = [['all', '전체'], ['bank', '은행·금융'], ['public', '공공기관'], ['event', '이벤트']];
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

const $ = (sel) => document.querySelector(sel);
const safeUrl = (u) => (/^(https?|webcal):\/\//.test(u || '') ? u : '#');

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'href') el.setAttribute('href', safeUrl(v));
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const link = (url, text, attrs = {}) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...attrs }, text);

// 날짜는 모두 한국 시간 기준의 'YYYY-MM-DD' 문자열로 다룬다.
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10);
const TODAY = kst(new Date().toISOString());
const toMs = (d) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d, n) => new Date(toMs(d) + n * 86400000).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((toMs(a) - toMs(b)) / 86400000);
const md = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const mdw = (d) => `${md(d)} (${DOW[new Date(toMs(d)).getUTCDay()]})`;

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`freecal.${key}`);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`freecal.${key}`, JSON.stringify(value));
    } catch { /* 저장이 막힌 브라우저에서는 고른 값을 기억하지 못할 뿐이다 */ }
  },
};

async function load(name) {
  try {
    const res = await fetch(`data/${name}.json`, { cache: 'no-cache' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const [config, itemsJson, reportsJson, manualJson, statusJson] = await Promise.all(
  ['institutions', 'items', 'reports', 'manual', 'status'].map(load),
);
if (!config) {
  $('#grid').append(h('p', { style: 'padding:16px' }, '데이터를 불러오지 못했습니다. 잠시 뒤 새로 고쳐 주세요.'));
  throw new Error('config load failed');
}

const INST = new Map(config.institutions.map((i) => [i.id, i]));
const schedules = (manualJson?.schedules || []).filter((s) => INST.has(s.institution));
const lastVisit = store.get('lastVisit', null);

// 달력에 올릴 한 줄 한 줄.
let entries = [];
for (const s of schedules) {
  const base = { type: 'schedule', inst: s.institution, title: s.title || `${INST.get(s.institution).short} 달력 배부 시작`, note: s.note, source: s.sourceName, url: s.sourceUrl, regions: s.region ? [s.region] : [], districts: [], end: s.endDate, cluster: `sch-${s.id}` };
  if (s.startDate) entries.push({ ...base, key: `sch-${s.id}`, kind: s.event ? 'period' : 'schedule', date: s.startDate });
  if (s.endDate) entries.push({ ...base, key: `sch-${s.id}-end`, kind: 'deadline', date: s.endDate, start: s.startDate });
}
for (const item of itemsJson?.items || []) {
  for (const id of item.institutions) {
    if (!INST.has(id)) continue;
    const fromText = item.kind === 'start' && item.eventDate;
    entries.push({
      type: 'item', key: `${item.id}-${id}`, kind: item.kind, inst: id, date: fromText || item.date, fromText: Boolean(fromText),
      posted: item.date, title: item.title, source: item.source, url: item.url, via: item.via, period: item.period,
      regions: item.regions || [], districts: item.districts || [], cluster: item.cluster || item.id,
      isNew: Boolean(lastVisit && item.firstSeen > lastVisit),
    });
  }
}
for (const r of reportsJson?.reports || []) {
  if (!INST.has(r.institution)) continue;
  entries.push({
    type: 'report', key: `rep-${r.id}`, kind: r.status, inst: r.institution, date: r.date,
    title: [r.sido, r.district, r.branch].filter(Boolean).join(' ') || '지점 미기재', note: r.note, url: r.url,
    sido: r.sido, district: r.district, regions: [], districts: [], cluster: `rep-${r.id}`, createdAt: r.createdAt,
    isNew: Boolean(lastVisit && r.createdAt > lastVisit),
  });
}

// 사이트에서 바로 올린 제보(Firestore). 설정이 없으면 GitHub 이슈 제보로 넘긴다.
const FB = config.firebase?.projectId ? config.firebase : null;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const REPORT_INSTS = config.institutions.filter((i) => i.id !== 'common');
const REPORT_INST_IDS = REPORT_INSTS.map((i) => i.id);
const baseEntries = entries;
let liveKey = '';
let liveFailed = false;

const liveEntry = (r) => ({
  type: 'report', key: `live-${r.id}`, kind: r.status, inst: r.institution, date: r.date,
  title: [r.sido, r.district, r.branch].filter(Boolean).join(' '), note: r.note, url: null,
  sido: r.sido, district: r.district, regions: [], districts: [], cluster: `live-${r.id}`, createdAt: r.createdAt,
  isNew: Boolean(lastVisit && r.createdAt > lastVisit),
});

// 새 제보가 있으면 true 를 돌려준다.
async function refreshLive() {
  if (!FB) return false;
  try {
    const since = new Date(Date.now() - 14 * 86400000).toISOString();
    const res = await fetch(firestoreUrl(FB, ':runQuery', LOCAL), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(recentQuery(since)),
    });
    if (!res.ok) throw new Error(String(res.status));
    const reports = fromQueryResponse(await res.json(), REPORT_INST_IDS, config.regions.map((r) => r.name));
    const key = reports.map((r) => r.id).join(',');
    if (key === liveKey && !liveFailed) return false;
    liveKey = key;
    liveFailed = false;
    entries = [...baseEntries, ...reports.map(liveEntry)];
  } catch {
    if (liveFailed) return false;
    liveFailed = true;
  }
  return true;
}

function ago(iso) {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  if (min < 60 * 24) return `${Math.round(min / 60)}시간 전`;
  return `${Math.round(min / 1440)}일 전`;
}

const state = {
  sido: store.get('sido', ''),
  district: store.get('district', ''),
  type: store.get('type', 'all'),
  selected: new Set(store.get('selected', []).filter((id) => INST.has(id))),
  month: TODAY.slice(0, 7),
  day: TODAY,
};

const labelOf = (e) => (e.kind === 'soldout' && COMMUNITY.has(e.via) ? '못 받았다는 글' : KIND_LABEL[e.kind]);

function instInRegion(inst) {
  return !state.sido || !inst.regions.length || inst.regions.includes(state.sido);
}
function instVisible(inst) {
  return instInRegion(inst) && (state.type === 'all' || inst.type === state.type);
}
function regionOk(e) {
  if (!state.sido) return true;
  if (e.type === 'report') {
    if (e.sido && e.sido !== state.sido) return false;
    return !state.district || !e.district || e.district === state.district;
  }
  // 지자체 글인데 어느 지역인지 못 읽었다면 다른 지역 소식일 가능성이 높다.
  if (e.inst === 'public' && e.type === 'item' && !e.regions.length) return false;
  if (e.regions.length && !e.regions.includes(state.sido)) return false;
  return !state.district || !e.districts.length || e.districts.includes(state.district);
}
function visible(e) {
  const inst = INST.get(e.inst);
  if (!instVisible(inst)) return false;
  if (state.selected.size && !state.selected.has(e.inst)) return false;
  return regionOk(e);
}

function reportUrl(inst) {
  const params = new URLSearchParams({ template: 'report.yml', institution: inst?.name || '', sido: state.sido, district: state.district });
  return `https://github.com/${config.repo}/issues/new?${params}`;
}
const feedUrl = (id, scheme = 'https') => new URL(`feeds/${id}.ics`, location.href).href.replace(/^https?/, scheme);

/* ---------- 고르기 ---------- */

function renderFilters() {
  const sido = $('#sido');
  sido.replaceChildren(h('option', { value: '' }, '전국'), ...config.regions.map((r) => h('option', { value: r.name, selected: r.name === state.sido }, r.name)));
  const list = config.districts[state.sido];
  $('#district-field').hidden = !list;
  if (list) {
    $('#district').replaceChildren(h('option', { value: '' }, '전체'), ...list.map((d) => h('option', { value: d.name, selected: d.name === state.district }, d.name)));
  }

  $('#types').replaceChildren(...TYPES.map(([id, label]) => h('button', {
    type: 'button', 'aria-pressed': String(state.type === id),
    onclick: () => { state.type = id; store.set('type', id); render(); },
  }, label)));

  const counts = new Map();
  for (const e of entries) {
    if (e.type === 'schedule' || !regionOk(e)) continue;
    counts.set(e.inst, (counts.get(e.inst) || 0) + 1);
  }
  const chips = config.institutions.filter(instVisible).map((inst) => h('button', {
    type: 'button', class: `chip${counts.get(inst.id) ? '' : ' quiet'}`, 'aria-pressed': String(state.selected.has(inst.id)),
    onclick: () => {
      if (state.selected.has(inst.id)) state.selected.delete(inst.id);
      else state.selected.add(inst.id);
      store.set('selected', [...state.selected]);
      render();
    },
  }, h('span', { class: 'dot', style: `--c:${inst.color}` }), inst.short, h('span', { class: 'n' }, String(counts.get(inst.id) || 0))));
  $('#chips').replaceChildren(h('button', {
    type: 'button', class: 'chip all', 'aria-pressed': String(state.selected.size === 0),
    onclick: () => { state.selected.clear(); store.set('selected', []); render(); },
  }, '전체 보기'), ...chips);
}

/* ---------- 달력 ---------- */

function groupForCell(dayEntries) {
  const groups = new Map();
  for (const e of dayEntries) {
    const label = labelOf(e);
    const key = `${e.inst}|${label}`;
    if (!groups.has(key)) groups.set(key, { inst: INST.get(e.inst), kind: e.kind, label: e.kind === 'soldout' && COMMUNITY.has(e.via) ? '못 받음' : CELL_LABEL[e.kind], clusters: new Set() });
    groups.get(key).clusters.add(e.cluster);
  }
  return [...groups.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.clusters.size - a.clusters.size);
}

function renderCalendar(shown) {
  const [year, month] = state.month.split('-').map(Number);
  $('#cal-title').replaceChildren(`${month}월`, h('small', {}, `${year}년`));
  const first = `${state.month}-01`;
  const lead = new Date(toMs(first)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const byDate = new Map();
  for (const e of shown) {
    if (!e.date.startsWith(state.month)) continue;
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(h('div', { class: 'cell blank' }));
  for (let d = 1; d <= days; d += 1) {
    const date = `${state.month}-${String(d).padStart(2, '0')}`;
    const groups = groupForCell(byDate.get(date) || []);
    const total = groups.reduce((n, g) => n + g.clusters.size, 0);
    const lines = groups.slice(0, 3).map((g) => h('span', { class: `line${g.kind === 'schedule' || g.kind === 'period' ? ' fixed' : ''}`, style: `--c:${g.inst.color}` },
      h('span', { class: 'dot' }),
      h('span', { class: 'txt' }, `${g.inst.short} ${g.label}${g.clusters.size > 1 ? ` ${g.clusters.size}` : ''}`)));
    const dow = (lead + d - 1) % 7;
    cells.push(h('button', {
      type: 'button',
      class: `cell${dow === 0 ? ' sun' : ''}${date === TODAY ? ' is-today' : ''}`,
      'aria-pressed': String(date === state.day),
      'aria-label': `${mdw(date)}${date === TODAY ? ', 오늘' : ''}, 소식 ${total}건`,
      onclick: () => { state.day = date; render(); if (window.matchMedia('(max-width: 960px)').matches) $('#day').scrollIntoView({ behavior: 'smooth', block: 'start' }); },
    }, h('span', { class: 'num' }, String(d)), h('span', { class: 'lines' }, lines),
    groups.length > 3 && h('span', { class: 'more' }, `외 ${groups.length - 3}가지`)));
  }
  while (cells.length % 7) cells.push(h('div', { class: 'cell blank' }));
  $('#grid').replaceChildren(...cells);
}

/* ---------- 고른 날 ---------- */

function entryNode(e) {
  const tone = GOOD.has(e.kind) ? ' good' : BAD.has(e.kind) ? ' bad' : '';
  const meta = [];
  if (e.type === 'item') {
    meta.push(`${e.source || '출처 미상'} · ${VIA_LABEL[e.via] || '글'}`);
    if (e.fromText) meta.push(`제목에 적힌 날짜 기준 (게시 ${md(e.posted)})`);
  } else if (e.type === 'schedule') {
    if (e.kind === 'deadline' && e.start) meta.push(`${md(e.start)}부터`);
    else if (e.end && e.kind !== 'deadline') meta.push(`${md(e.end)}까지`);
    if (e.source) meta.push(`출처 ${e.source}`);
  } else {
    meta.push(e.createdAt ? `방문자 제보 · ${ago(e.createdAt)}` : '방문자 제보');
  }
  return h('div', { class: 'entry' },
    h('span', { class: 'title' },
      h('span', { class: `tag${tone}` }, labelOf(e)),
      e.isNew && h('span', { class: 'tag new' }, '새 글'),
      e.url ? link(e.url, e.title) : e.title),
    e.note && h('span', { class: 'meta' }, e.note),
    h('span', { class: 'meta' }, meta.join(' · ')));
}

function clusterNodes(list) {
  const clusters = new Map();
  for (const e of list) {
    if (!clusters.has(e.cluster)) clusters.set(e.cluster, []);
    clusters.get(e.cluster).push(e);
  }
  return [...clusters.values()]
    .sort((a, b) => KIND_ORDER.indexOf(a[0].kind) - KIND_ORDER.indexOf(b[0].kind))
    .map((group) => {
      const [head, ...rest] = group;
      const node = entryNode(head);
      if (rest.length) {
        node.append(h('details', { class: 'same' },
          h('summary', {}, `같은 소식을 다룬 글 ${rest.length}건`),
          h('ul', {}, rest.map((e) => h('li', {}, link(e.url, e.title), ` · ${e.source}`)))));
      }
      return node;
    });
}

function renderDay(shown) {
  const list = shown.filter((e) => e.date === state.day);
  const byInst = new Map();
  for (const e of list) {
    if (!byInst.has(e.inst)) byInst.set(e.inst, []);
    byInst.get(e.inst).push(e);
  }
  const groups = [...byInst].map(([id, group]) => {
    const inst = INST.get(id);
    return h('div', { class: 'inst-group' }, h('h3', {}, h('span', { class: 'dot', style: `--c:${inst.color}` }), inst.name), clusterNodes(group));
  });
  $('#day').replaceChildren(
    h('h2', {}, `${mdw(state.day)}${state.day === TODAY ? ' 오늘' : ''}`),
    ...(groups.length ? groups : [h('p', { class: 'empty' }, '이날 올라온 소식이 없습니다. 달력에서 점이 찍힌 날을 눌러 보세요.')]),
  );
}

/* ---------- 지금 진행 중 ---------- */

function renderNow() {
  const rows = [];
  for (const s of schedules) {
    const inst = INST.get(s.institution);
    if (!s.endDate || s.endDate < TODAY || (s.startDate && s.startDate > TODAY) || !instVisible(inst)) continue;
    if (state.selected.size && !state.selected.has(inst.id)) continue;
    const left = diffDays(s.endDate, TODAY);
    rows.push({ end: s.endDate, node: h('li', {},
      h('span', { class: 'period' }, `${s.startDate ? `${md(s.startDate)}~` : ''}${md(s.endDate)}까지 · ${left === 0 ? '오늘 마감' : `${left}일 남음`}`),
      link(s.sourceUrl, s.title || inst.name), h('span', { class: 'meta' }, ` ${s.sourceName || ''}`)) });
  }
  const seen = new Set();
  for (const e of entries) {
    if (e.type !== 'item' || e.kind !== 'start' || !visible(e) || seen.has(e.cluster)) continue;
    const open = INST.get(e.inst).type !== 'bank';
    const withPeriod = e.period?.end && e.period.end >= TODAY && (e.period.start || e.posted) <= TODAY;
    const recent = open && diffDays(TODAY, e.posted) <= 7;
    if (!withPeriod && !recent) continue;
    seen.add(e.cluster);
    rows.push({ end: withPeriod ? e.period.end : '9999', node: h('li', {},
      h('span', { class: 'period' }, withPeriod ? `${md(e.period.end)}까지` : `${md(e.posted)} 소식 · 끝나는 날 미확인`),
      link(e.url, e.title), h('span', { class: 'meta' }, ` ${e.source}`)) });
  }
  rows.sort((a, b) => (a.end < b.end ? -1 : 1));
  $('#now').hidden = rows.length === 0;
  $('#now-list').replaceChildren(...rows.slice(0, 6).map((r) => r.node));
}

/* ---------- 기관별 현황 ---------- */

function statusOf(inst, mine) {
  const within = (e, days) => diffDays(TODAY, e.date) >= 0 && diffDays(TODAY, e.date) <= days;
  const reports = mine.filter((e) => e.type === 'report' && within(e, 3));
  const have = reports.filter((e) => e.kind === 'have').length;
  const out = reports.filter((e) => e.kind === 'out').length;
  if (have > out) return ['good', `있음 제보 ${have}건`];
  if (out) return ['bad', `소진 제보 ${out}건`];
  const fixed = mine.filter((e) => e.kind === 'schedule').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (fixed) return fixed.date > TODAY ? ['good', `배부까지 ${diffDays(fixed.date, TODAY)}일`] : ['good', `${md(fixed.date)}부터 배부`];
  const talk = mine.filter((e) => COMMUNITY.has(e.via) && within(e, 3));
  if (talk.some((e) => e.kind === 'got')) return ['good', '받았다는 글 있음'];
  if (talk.some((e) => e.kind === 'soldout')) return ['bad', '못 받았다는 글 있음'];
  if (mine.some((e) => e.kind === 'soldout' && within(e, 7))) return ['bad', '품귀 소식'];
  if (mine.some((e) => (e.kind === 'start' || e.kind === 'period') && within(e, 30))) return ['good', '배부 소식 있음'];
  return ['none', '아직 소식 없음'];
}

function renderStatus() {
  const rows = config.institutions
    .filter((inst) => instVisible(inst) && (!state.selected.size || state.selected.has(inst.id)))
    .map((inst) => {
      const mine = entries.filter((e) => e.inst === inst.id && regionOk(e));
      const facts = schedules.filter((s) => s.institution === inst.id);
      let [tone, text] = statusOf(inst, mine);
      // 새 소식은 없어도 확인해 둔 내용이 있으면 "소식 없음"이라고 하지 않는다.
      if (tone === 'none' && facts.length) text = '참고할 내용 있음';
      const latest = mine.filter((e) => e.type === 'item').sort((a, b) => (a.posted < b.posted ? 1 : -1))[0];
      const detail = h('div', { class: 's-detail' });
      for (const s of facts) detail.append(h('p', {}, h('strong', {}, s.note), ' ', link(s.sourceUrl, `출처 ${s.sourceName}`)));
      if (latest) detail.append(h('p', {}, `최근 글 ${md(latest.posted)} `, link(latest.url, latest.title)));
      if (!facts.length && !latest) detail.append(h('p', {}, '모인 글이 없습니다. 다녀오셨다면 제보해 주세요.'));
      return { score: (tone === 'none' ? 0 : 2) + (facts.length ? 1 : 0), node: h('li', {},
        h('div', { class: 's-name' }, h('span', { class: 'dot', style: `--c:${inst.color}` }), inst.name),
        h('div', { class: `s-badge ${tone}` }, text),
        detail,
        h('div', { class: 's-actions' },
          h('button', { type: 'button', class: 'btn', 'aria-label': `${inst.name} 제보하기`, onclick: () => openReport(inst) }, '제보'),
          h('a', { class: 'btn', href: feedUrl(inst.id, 'webcal'), 'aria-label': `${inst.name} 캘린더 구독` }, '구독'))) };
    });
  rows.sort((a, b) => b.score - a.score);
  $('#status-list').replaceChildren(...rows.map((r) => r.node));
}

/* ---------- 알림, 안내 ---------- */

function renderAlarm() {
  const watch = config.alerts.watch.map((id) => INST.get(id)?.short).filter(Boolean).join(', ');
  const copy = h('button', { type: 'button', class: 'btn', onclick: async () => {
    try {
      await navigator.clipboard.writeText(feedUrl('all'));
      copy.textContent = '주소를 복사했습니다';
    } catch {
      copy.textContent = feedUrl('all');
    }
  } }, '구독 주소 복사');
  $('#alarm').replaceChildren(
    h('div', { class: 'card' },
      h('h3', {}, '휴대폰 캘린더에 구독하기'),
      h('p', {}, '한 번 구독해 두면 배부 날짜가 확인될 때마다 내 캘린더에 일정이 생깁니다. 해마다 11월 15일에는 달력 시즌이 시작됐다는 일정이 뜹니다.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: feedUrl('all', 'webcal') }, '전체 일정 구독'), copy)),
    h('div', { class: 'card' },
      h('h3', {}, '메일과 앱 알림'),
      h('p', {}, `${watch}, 그리고 ${config.alerts.regions.join('·')} 지역의 새 배부 소식이 잡히면 GitHub 저장소에 알림 글이 올라갑니다. 저장소를 Watch 로 지켜보면 메일과 GitHub 앱 푸시로 받습니다.`),
      h('div', { class: 'row' }, link(`https://github.com/${config.repo}/issues?q=label%3A%EC%95%8C%EB%A6%BC`, '알림 글 보기', { class: 'btn' }))),
    h('div', { class: 'card' },
      h('h3', {}, '다녀온 곳 알리기'),
      h('p', {}, FB
        ? '어느 지점에 달력이 있었는지, 다 떨어졌는지 알려 주세요. 로그인 없이 올리고, 달력과 기관별 현황에 바로 반영됩니다.'
        : '어느 지점에 달력이 있었는지, 다 떨어졌는지 알려 주시면 달력과 기관별 현황에 반영됩니다. 지금은 GitHub 계정이 필요합니다.'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => openReport(null) }, '제보 쓰기'))),
  );
}

function renderMeta() {
  if (statusJson?.updatedAt) {
    const t = new Date(Date.parse(statusJson.updatedAt) + 9 * 3600 * 1000).toISOString();
    $('#updated').textContent = `마지막 수집 ${md(t.slice(0, 10))} ${t.slice(11, 16)} · 글 ${statusJson.items}건`;
  }
  const fresh = new Set(entries.filter((e) => e.isNew && visible(e)).map((e) => e.cluster)).size;
  $('#newbar').hidden = !fresh;
  $('#newbar').textContent = fresh ? `지난번 방문 뒤로 새 소식이 ${fresh}건 들어왔습니다. 목록에서 "새 글" 표시를 찾아보세요.` : '';
  const sources = ['구글 뉴스 검색', '디시인사이드 통합검색', statusJson?.naver && '네이버 블로그·카페 검색', '방문자 제보'].filter(Boolean).join(', ');
  $('#foot').replaceChildren(
    h('p', {}, `모으는 곳: ${sources}. 두 시간마다 자동으로 다시 모읍니다. 글 제목과 원문 링크만 싣습니다.`),
    h('p', {}, '"배부 소식", "품귀·소진" 같은 분류는 제목의 낱말을 보고 기계가 붙인 것입니다. 지점마다 배부 날짜와 조건(거래 고객 한정, 1인 1부 등)이 다릅니다.'),
    h('p', {}, link(`https://github.com/${config.repo}`, '저장소와 수집 코드 보기')),
  );
}

/* ---------- 방문자 제보 ---------- */

function renderRecent() {
  const list = entries.filter((e) => e.type === 'report' && visible(e))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 8);
  const rows = list.map((e) => h('li', {},
    h('span', { class: `tag${GOOD.has(e.kind) ? ' good' : BAD.has(e.kind) ? ' bad' : ''}` }, KIND_LABEL[e.kind].replace(' 제보', '')),
    h('strong', {}, INST.get(e.inst).short), ` ${e.title}`,
    h('span', { class: 'meta' }, [e.note, `${md(e.date)} 다녀옴`, e.createdAt && ago(e.createdAt)].filter(Boolean).join(' · '))));
  const empty = liveFailed
    ? '제보를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'
    : '아직 올라온 제보가 없습니다. 다녀오신 곳이 있다면 첫 제보를 남겨 주세요.';
  $('#recent-list').replaceChildren(...(rows.length ? rows : [h('li', { class: 'empty' }, empty)]));
}

const dialog = $('#report-dialog');
const form = $('#report-form');
const formError = $('#report-error');

// 무엇이 틀렸는지 보여 주고, 고칠 칸으로 데려간다.
function showFormError(text, field) {
  formError.textContent = text;
  formError.hidden = !text;
  if (!text) return;
  formError.scrollIntoView({ block: 'nearest' });
  const target = field && form.elements[field];
  (target instanceof RadioNodeList ? target[0] : target)?.focus();
}

function fillDistricts() {
  const list = config.districts[form.elements.sido.value] || [];
  $('#district-list').replaceChildren(...list.map((d) => h('option', { value: d.name })));
}

function openReport(inst, date) {
  if (!FB) {
    window.open(reportUrl(inst), '_blank', 'noopener');
    return;
  }
  const el = form.elements;
  if (!el.institution.options.length) {
    el.institution.replaceChildren(h('option', { value: '' }, '고르세요'), ...REPORT_INSTS.map((i) => h('option', { value: i.id }, i.name)));
    el.sido.replaceChildren(h('option', { value: '' }, '고르세요'), ...config.regions.map((r) => h('option', { value: r.name }, r.name)));
    el.date.min = addDays(TODAY, -7);
    el.date.max = TODAY;
  }
  const onlyPick = state.selected.size === 1 ? [...state.selected][0] : '';
  const pick = inst?.id || onlyPick;
  // 쓰다 만 내용이 있으면 덮어쓰지 않는다.
  if (pick && REPORT_INST_IDS.includes(pick) && (inst || !el.institution.value)) el.institution.value = pick;
  if (state.sido && !el.sido.value) {
    el.sido.value = state.sido;
    if (state.district && !el.district.value) el.district.value = state.district;
  }
  el.date.value = date && date <= TODAY && date >= addDays(TODAY, -7) ? date : TODAY;
  fillDistricts();
  showFormError('');
  dialog.showModal();
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 5000);
}

form.elements.sido.addEventListener('change', fillDistricts);
$('#report-cancel').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); });
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const checked = validateReport(Object.fromEntries(new FormData(form)), REPORT_INST_IDS, config.regions.map((r) => r.name), TODAY);
  if (!checked.ok) return showFormError(checked.error, checked.field);
  if (Date.now() - store.get('lastPost', 0) < 20000) return showFormError('방금 올리셨습니다. 20초 뒤에 다시 올려 주세요.');
  const send = $('#report-send');
  send.disabled = true;
  send.textContent = '올리는 중';
  showFormError('');
  try {
    const res = await fetch(firestoreUrl(FB, ':commit', LOCAL), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(commitBody(FB.projectId, newId(), checked.report)),
    });
    if (!res.ok) throw new Error(String(res.status));
    store.set('lastPost', Date.now());
    dialog.close();
    form.elements.branch.value = '';
    form.elements.note.value = '';
    for (const radio of form.querySelectorAll('[name="status"]')) radio.checked = false;
    state.day = checked.report.date;
    state.month = state.day.slice(0, 7);
    toast('올렸습니다. 알려 주셔서 고맙습니다.');
    await refreshLive();
    render();
  } catch {
    showFormError('올리지 못했습니다. 적은 내용은 그대로 있으니 인터넷 연결을 확인하고 다시 눌러 주세요.');
  } finally {
    send.disabled = false;
    send.textContent = '올리기';
  }
  return undefined;
});
$('#report-open').addEventListener('click', () => openReport(null, state.day));

function render() {
  const shown = entries.filter(visible);
  renderFilters();
  renderNow();
  renderCalendar(shown);
  renderDay(shown);
  renderRecent();
  renderStatus();
  renderMeta();
}

$('#sido').addEventListener('change', (ev) => {
  state.sido = ev.target.value;
  state.district = '';
  store.set('sido', state.sido);
  store.set('district', '');
  render();
});
$('#district').addEventListener('change', (ev) => {
  state.district = ev.target.value;
  store.set('district', state.district);
  render();
});
function moveMonth(step) {
  const [y, m] = state.month.split('-').map(Number);
  state.month = new Date(Date.UTC(y, m - 1 + step, 1)).toISOString().slice(0, 7);
  render();
}
$('#prev').addEventListener('click', () => moveMonth(-1));
$('#next').addEventListener('click', () => moveMonth(1));
$('#today').addEventListener('click', () => { state.month = TODAY.slice(0, 7); state.day = TODAY; render(); });

render();
renderAlarm();
const pullLive = async () => { if (!document.hidden && await refreshLive()) render(); };
pullLive();
setInterval(pullLive, 60000);
document.addEventListener('visibilitychange', pullLive);
store.set('lastVisit', new Date().toISOString());
