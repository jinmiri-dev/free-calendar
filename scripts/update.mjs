#!/usr/bin/env node
// 소식 수집 → 제보 읽기 → 캘린더 구독 파일 만들기 → 알림 보내기.
// 사용: node scripts/update.mjs [--offline]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import {
  parseRss, parseNaver, parseDcSearch, toItem, mergeItems, clusterItems, toReport, buildIcs, pickAlerts, kstDate,
  pickReportAlerts,
} from './lib/core.mjs';
import { firestoreUrl, recentQuery, fromQueryResponse } from '../assets/reports.js';

const ROOT = new URL('..', import.meta.url);
const OFFLINE = process.argv.includes('--offline');
const UA = 'Mozilla/5.0 (compatible; free-calendar-collector)';
const KEEP_DAYS = 120;
const SEARCH_DAYS = 60;
const REPORT_LABEL = '제보';
const ALERT_LABEL = '알림';

const now = new Date().toISOString();
const today = kstDate(now);

async function readJson(rel, fallback) {
  try {
    return JSON.parse(await readFile(new URL(rel, ROOT), 'utf8'));
  } catch {
    return fallback;
  }
}
const writeJson = (rel, data) => writeFile(new URL(rel, ROOT), JSON.stringify(data, null, 1) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res;
}

async function collectGoogleNews(queries, config) {
  const out = [];
  for (const q of queries) {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${SEARCH_DAYS}d`)}&hl=ko&gl=KR&ceid=KR:ko`;
    try {
      const raws = parseRss(await (await get(url)).text());
      out.push(...raws.filter((r) => r.publishedAt).map((r) => toItem(r, config, 'google-news')));
    } catch (e) {
      console.warn(`구글 뉴스 실패 [${q}]: ${e.message}`);
      if (e.message.startsWith('429')) await sleep(8000);
    }
    await sleep(1500);
  }
  return out.filter(Boolean);
}

// 네이버 블로그·카페 글. 키(NAVER_CLIENT_ID, NAVER_CLIENT_SECRET)가 있을 때만 돈다.
async function collectNaver(queries, config) {
  const id = process.env.NAVER_CLIENT_ID;
  const secret = process.env.NAVER_CLIENT_SECRET;
  if (!id || !secret) return null;
  const out = [];
  for (const kind of ['blog', 'cafearticle']) {
    for (const q of queries) {
      const url = `https://openapi.naver.com/v1/search/${kind}.json?query=${encodeURIComponent(q)}&display=30&sort=date`;
      try {
        const json = await (await get(url, { 'X-Naver-Client-Id': id, 'X-Naver-Client-Secret': secret })).json();
        const raws = parseNaver(json, kind).map((r) => ({ ...r, publishedAt: r.publishedAt || now }));
        out.push(...raws.map((r) => toItem(r, config, `naver-${kind === 'blog' ? 'blog' : 'cafe'}`)));
      } catch (e) {
        console.warn(`네이버 ${kind} 실패 [${q}]: ${e.message}`);
      }
      await sleep(120);
    }
  }
  return out.filter(Boolean);
}

// 디시인사이드 통합검색. 글 본문은 받지 않고 검색 결과의 제목과 링크만 쓴다.
async function collectDc(config) {
  const out = [];
  for (const q of config.communityQueries) {
    const encoded = encodeURIComponent(q).replace(/%/g, '.');
    try {
      const html = await (await get(`https://search.dcinside.com/post/p/1/sort/latest/q/${encoded}`)).text();
      out.push(...parseDcSearch(html).map((r) => toItem(r, config, 'dcinside')));
    } catch (e) {
      console.warn(`디시 검색 실패 [${q}]: ${e.message}`);
    }
    await sleep(1500);
  }
  return out.filter(Boolean);
}

const githubHeaders = () => ({
  accept: 'application/vnd.github+json',
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
});

async function github(path, method = 'GET', body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { 'user-agent': UA, ...githubHeaders(), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status}`);
  return res.json();
}

async function collectReports(repo, config) {
  const issues = await github(`/repos/${repo}/issues?labels=${encodeURIComponent(REPORT_LABEL)}&state=open&per_page=100`);
  const cutoff = new Date(Date.parse(now) - 30 * 86400 * 1000).toISOString();
  return issues
    .filter((i) => !i.pull_request && i.created_at >= cutoff)
    .map((i) => toReport(i, config))
    .filter(Boolean);
}

const instOf = (config, id) => config.institutions.find((i) => i.id === id);
const siteUrl = (repo) => {
  const [owner, name] = repo.split('/');
  return `https://${owner}.github.io/${name}/`;
};

async function writeFeeds(config, items, schedules) {
  const events = [];
  for (const s of schedules) {
    if (!s.startDate) continue;
    const inst = instOf(config, s.institution);
    events.push({
      inst: s.institution,
      uid: `sch-${s.id}`,
      date: s.startDate,
      end: s.endDate || null,
      summary: s.title || `${inst.short} 달력 배부 시작`,
      description: [s.note, s.sourceName && `출처 ${s.sourceName}`].filter(Boolean).join(' / '),
      url: s.sourceUrl,
    });
  }
  const seen = new Set(events.map((e) => `${e.inst}|${e.date}`));
  for (const item of items) {
    if (item.kind !== 'start' || !item.eventDate) continue;
    for (const id of item.institutions) {
      const key = `${id}|${item.eventDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push({
        inst: id,
        uid: `item-${item.id}-${id}`,
        date: item.eventDate,
        end: item.period?.end && item.period.end >= item.eventDate ? item.period.end : null,
        summary: `${instOf(config, id).short} 달력 배부 소식`,
        description: `${item.title} / 출처 ${item.source} (제목에서 자동으로 읽은 날짜)`,
        url: item.url,
      });
    }
  }
  const season = {
    uid: 'season',
    date: `${today.slice(0, 4)}-${config.alerts.seasonStart}`,
    summary: '무료달력 시즌 시작, 배부 소식 확인하기',
    description: '은행·우체국·공공기관이 새해 달력을 나눠 주기 시작하는 때입니다.',
    url: siteUrl(config.repo),
    rrule: 'FREQ=YEARLY',
  };
  await mkdir(new URL('feeds/', ROOT), { recursive: true });
  await writeFile(new URL('feeds/all.ics', ROOT), buildIcs('무료달력', [...events, season], now));
  for (const inst of config.institutions) {
    const mine = events.filter((e) => e.inst === inst.id);
    await writeFile(new URL(`feeds/${inst.id}.ics`, ROOT), buildIcs(`무료달력 ${inst.short}`, [...mine, season], now));
  }
  return events.length;
}

const KIND_LABEL = { start: '배부 소식', soldout: '품귀 소식', got: '받았다는 글', info: '소식' };
const REPORT_LABEL_TEXT = { have: '달력 있음', out: '소진', cond: '조건부 배부', notyet: '배부 전' };

// 사이트에서 올린 제보(Firestore)를 읽는다. 설정이 없으면 빈 목록.
async function collectLiveReports(config) {
  if (!config.firebase?.projectId) return [];
  const since = new Date(Date.parse(now) - 3 * 86400 * 1000).toISOString();
  const res = await fetch(firestoreUrl(config.firebase, ':runQuery'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': UA },
    body: JSON.stringify(recentQuery(since)),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Firestore ${res.status}`);
  const ids = config.institutions.filter((i) => i.id !== 'common').map((i) => i.id);
  return fromQueryResponse(await res.json(), ids, config.regions.map((r) => r.name));
}
const mdSafe = (s) => s.replace(/[@`\[\]<>]/g, ' ').replace(/\s+/g, ' ').trim();

// 저장소에 "알림" 이슈를 하루 한 건 만든다. GitHub 가 저장소 주인에게 메일과 앱 푸시를 보낸다.
async function sendAlerts(repo, config, picked, liveAlerts, isSeasonStart) {
  const open = await github(`/repos/${repo}/issues?labels=${encodeURIComponent(ALERT_LABEL)}&state=open&per_page=50`);
  const weekAgo = new Date(Date.parse(now) - 7 * 86400 * 1000).toISOString();
  for (const issue of open.filter((i) => i.created_at < weekAgo)) {
    await github(`/repos/${repo}/issues/${issue.number}`, 'PATCH', { state: 'closed' });
  }
  const title = `[알림] ${today} 무료달력 새 소식`;
  const todays = open.find((i) => i.title === title);
  const lines = [
    ...liveAlerts.slice(0, 15).map((r) => {
      const where = mdSafe([r.sido, r.district, r.branch].filter(Boolean).join(' '));
      return `- **${instOf(config, r.institution).short} ${REPORT_LABEL_TEXT[r.status]}** ${where}${r.note ? ` (${mdSafe(r.note)})` : ''} · 방문자 제보`;
    }),
    ...picked.slice(0, 15).map((i) => {
      const names = i.institutions.map((id) => instOf(config, id).short).join('·');
      return `- **${names} ${KIND_LABEL[i.kind]}** [${mdSafe(i.title)}](${i.url}) (${mdSafe(i.source)})`;
    }),
  ];
  if (isSeasonStart && !todays) lines.unshift('- **달력 시즌이 시작됐습니다.** 은행과 우체국이 새해 달력을 나눠 주기 시작하는 때입니다.');
  if (!lines.length) return 0;
  const body = `${lines.join('\n')}\n\n달력으로 보기: ${siteUrl(repo)}`;
  if (todays) {
    await github(`/repos/${repo}/issues/${todays.number}/comments`, 'POST', { body });
  } else {
    const owner = repo.split('/')[0];
    await github(`/repos/${repo}/issues`, 'POST', { title, body: `@${owner} 지켜보는 기관·지역의 새 소식입니다.\n\n${body}`, labels: [ALERT_LABEL] });
  }
  return lines.length;
}

const config = await readJson('data/institutions.json');
const repo = process.env.GITHUB_REPOSITORY || config.repo;
const previous = (await readJson('data/items.json', { items: [] })).items;
const schedules = (await readJson('data/manual.json', { schedules: [] })).schedules;
let reports = (await readJson('data/reports.json', { reports: [] })).reports;

let items = previous;
let added = [];
let naverOn = false;
if (!OFFLINE) {
  const named = config.institutions.filter((i) => !i.bucket).map((i) => `${i.keywords[0]} 달력`);
  const queries = [...named, ...config.generalQueries];
  const fresh = await collectGoogleNews(queries, config);
  const naver = await collectNaver(queries, config);
  naverOn = naver !== null;
  const dc = await collectDc(config);
  const all = [...fresh, ...(naver || []), ...dc];
  console.log(`수집: 구글 뉴스 ${fresh.length}건, 디시 ${dc.length}건, 네이버 ${naver ? `${naver.length}건` : '꺼짐(키 없음)'}`);
  if (all.length) {
    const searchCutoff = new Date(Date.parse(now) - SEARCH_DAYS * 86400 * 1000).toISOString();
    ({ items, added } = mergeItems(previous, all.filter((i) => i.publishedAt >= searchCutoff), now, KEEP_DAYS));
    items = clusterItems(items);
  } else {
    console.warn('새로 받은 글이 없어 기존 목록을 그대로 둡니다.');
  }
  try {
    reports = await collectReports(repo, config);
  } catch (e) {
    console.warn(`제보 읽기 실패, 기존 제보를 유지합니다: ${e.message}`);
  }
}

if (JSON.stringify(items) !== JSON.stringify(previous)) await writeJson('data/items.json', { items });
await writeJson('data/reports.json', { reports });
const feedEvents = await writeFeeds(config, items, schedules);
await writeJson('data/status.json', { updatedAt: now, items: items.length, reports: reports.length, naver: naverOn });
console.log(`전체 ${items.length}건 (새로 ${added.length}건), 제보 ${reports.length}건, 캘린더 일정 ${feedEvents}건`);

if (process.env.ALERTS === '1' && process.env.GITHUB_TOKEN && !OFFLINE) {
  // 첫 수집 때는 쌓인 글이 한꺼번에 들어오므로 알리지 않는다.
  const picked = previous.length ? pickAlerts(added, config.alerts) : [];
  const isSeasonStart = today.slice(5) === config.alerts.seasonStart;
  try {
    // 지난번에 어디까지 알렸는지 적어 두고, 그 뒤에 올라온 제보만 알린다.
    const state = await readJson('data/state.json', { reportCursor: now });
    const live = await collectLiveReports(config);
    const liveAlerts = pickReportAlerts(live, config.alerts, state.reportCursor);
    const newest = live.reduce((max, r) => (r.createdAt > max ? r.createdAt : max), state.reportCursor);
    await writeJson('data/state.json', { reportCursor: newest });
    const sent = await sendAlerts(repo, config, picked, liveAlerts, isSeasonStart);
    console.log(`알림 ${sent}건`);
  } catch (e) {
    console.warn(`알림 실패: ${e.message}`);
  }
}
