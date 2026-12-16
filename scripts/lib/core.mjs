// 수집·분류에 쓰는 순수 함수 모음. 네트워크와 파일은 update.mjs 가 맡는다.
import { createHash } from 'node:crypto';
import { isShowable } from '../../assets/reports.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function cleanText(s) {
  if (!s) return '';
  const unwrapped = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeEntities(unwrapped).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

const tag = (xml, name) => (xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) || [])[1] || '';

export function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, body]) => {
    const source = cleanText(tag(body, 'source'));
    let title = cleanText(tag(body, 'title'));
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const time = Date.parse(cleanText(tag(body, 'pubDate')));
    return {
      title,
      source,
      url: cleanText(tag(body, 'link')),
      publishedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
    };
  }).filter((i) => i.title && i.url);
}

// 네이버 검색 API 응답(blog, cafearticle, news)을 RSS 와 같은 모양으로 바꾼다.
export function parseNaver(json, kind) {
  return (json.items || []).map((i) => {
    let publishedAt = null;
    if (kind === 'blog' && /^\d{8}$/.test(i.postdate || '')) {
      publishedAt = `${i.postdate.slice(0, 4)}-${i.postdate.slice(4, 6)}-${i.postdate.slice(6)}T03:00:00.000Z`;
    } else if (i.pubDate && Number.isFinite(Date.parse(i.pubDate))) {
      publishedAt = new Date(Date.parse(i.pubDate)).toISOString();
    }
    return {
      title: cleanText(i.title),
      snippet: cleanText(i.description),
      source: cleanText(i.bloggername || i.cafename || ''),
      url: i.originallink || i.link,
      publishedAt,
    };
  }).filter((i) => i.title && i.url);
}

// 디시인사이드 통합검색 결과 페이지에서 글 제목, 갤러리 이름, 시각을 읽는다.
export function parseDcSearch(html) {
  const rows = html.matchAll(/<li>\s*<a href="([^"]+)"[^>]*class="tit_txt"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)<\/li>/g);
  return [...rows].map(([, url, title, rest]) => {
    const when = (rest.match(/date_time">\s*(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2})/) || []).slice(1);
    const gallery = cleanText((rest.match(/sub_txt"[^>]*>([^<]+)/) || [])[1] || '');
    return {
      title: cleanText(title),
      source: gallery ? `디시 ${gallery}` : '디시인사이드',
      url: cleanText(url),
      publishedAt: when.length === 5
        ? new Date(Date.parse(`${when[0]}-${when[1]}-${when[2]}T${when[3]}:${when[4]}:00+09:00`)).toISOString()
        : null,
    };
  }).filter((i) => i.title && i.publishedAt && /^https:\/\/gall\.dcinside\.com\//.test(i.url));
}

export function kstDate(iso) {
  return new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const STRONG_START = /(배부|배포|증정|나눔)\s*(를|을)?\s*(시작|개시|행사|이벤트)|부터\s*.{0,12}(배부|배포|증정|나눠)|(제작|발행)\s*[·,및]?\s*(배부|배포)/;
const SOLDOUT = /품귀|소진|품절|동났|동나|대란|웃돈|중고|구하기\s*(힘|어려)|마감/;
const FREE = /무료|증정|배부|배포|나눔|나눠|선착순/;
const WEAK_START = /무료|증정|배부|배포|나눔|나눠|받는\s*(법|방법)/;
const PAID = /판매|펀딩|구매|출시|굿즈|가격|할인/;
const NOT_A_CALENDAR = /공모주|청약|분양|배경화면|(경제|증시|축제|공연|입시|일정)\s*달력|달력(만|을)?\s*넘[기긴겨]/;

// 블로그·카페·커뮤니티 글에서만 보는 말투.
const GOT = /받았|받음|나눔\s?받|받은\s?(후기|인증)|받아\s?왔|받아옴|받고\s?왔|수령|겟또|겟함|득템|얻었|챙겼|주더라|주네|주심|수확|인심\s?좋|놔[뒀둿]|가져가라/;
// "벌써 나왔나봐", "지금 배포중"처럼 나눠 주기 시작했다는 말.
const OUT_NOW = /나왔|나왓|나옴|풀렸|(배포|배부)\s?중/;
const MISSED = /없대|없다|없음|없더라|없네|안\s?주|안\s?줌|못\s?받|다\s?나갔|떨어졌|끝났/;
const RUDE = /시발|씨발|ㅅㅂ|ㅆㅂ|좆|ㅈㄴ|존나|병신|ㅄ|새끼|지랄|틀딱|한남|한녀|미친/;
const QUESTION = /\?|냐\s*$|나요|인가요|할까|있나\s*$|어디서/;
export const COMMUNITY =['naver-blog', 'naver-cafe', 'dcinside'];

export function classifyKind(text, community = false) {
  if (community) {
    if (MISSED.test(text) || SOLDOUT.test(text)) return 'soldout';
    if (GOT.test(text)) return 'got';
    if (OUT_NOW.test(text)) return 'start';
  }
  if (STRONG_START.test(text)) return 'start';
  if (SOLDOUT.test(text)) return 'soldout';
  if (WEAK_START.test(text)) return 'start';
  return 'info';
}

export function matchInstitutions(text, institutions) {
  const named = institutions.filter((i) => !i.bucket && i.keywords.some((k) => text.includes(k)));
  if (named.length) return named.map((i) => i.id);
  const bucket = institutions.find((i) => i.bucket
    && (i.keywords.some((k) => text.includes(k)) || (i.pattern && new RegExp(i.pattern).test(text))));
  return [bucket ? bucket.id : 'event'];
}

export function matchRegions(text, regions) {
  return regions.filter((r) => r.keywords.some((k) => text.includes(k))).map((r) => r.name);
}

export function matchDistricts(text, regionNames, districts) {
  const found = [];
  for (const region of regionNames) {
    for (const d of districts[region] || []) {
      if (d.keywords.some((k) => text.includes(k))) found.push(d.name);
    }
  }
  return found;
}

function resolveDate(month, day, baseDate) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const baseYear = Number(baseDate.slice(0, 4));
  const baseMonth = Number(baseDate.slice(5, 7));
  let year = baseYear;
  if (month < baseMonth - 6) year += 1;
  else if (month > baseMonth + 6) year -= 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// 글에 적힌 첫 날짜. 연도는 게시일에 가까운 쪽으로 맞춘다.
export function extractEventDate(text, baseDate) {
  const m = text.match(/(\d{1,2})월\s*(\d{1,2})일/) || text.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/);
  if (m) return resolveDate(Number(m[1]), Number(m[2]), baseDate);
  // "30일부터"처럼 달이 빠진 날짜는 게시일이 속한 달로 보고, 이미 한참 지난 날이면 다음 달로 넘긴다.
  const dayOnly = text.match(/(?<![\d월] ?)(\d{1,2})일부터/);
  if (!dayOnly) return null;
  const day = Number(dayOnly[1]);
  let month = Number(baseDate.slice(5, 7));
  let year = Number(baseDate.slice(0, 4));
  if (day < Number(baseDate.slice(8, 10)) - 15) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return resolveDate(month, day, `${year}-${String(month).padStart(2, '0')}-01`);
}

export function extractPeriod(text, baseDate) {
  const range = text.match(/(\d{1,2})월\s*(\d{1,2})일\s*(?:부터|~|∼|-|–)\s*(?:(\d{1,2})월\s*)?(\d{1,2})일/);
  if (range) {
    const start = resolveDate(Number(range[1]), Number(range[2]), baseDate);
    const end = start && resolveDate(Number(range[3] || range[1]), Number(range[4]), start);
    if (start && end && end >= start) return { start, end };
  }
  const until = text.match(/(\d{1,2})월\s*(\d{1,2})일\s*까지/);
  if (until) {
    const end = resolveDate(Number(until[1]), Number(until[2]), baseDate);
    if (end) return { start: null, end };
  }
  return null;
}

const normTitle = (title) => title.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

export function toItem(raw, config, via) {
  const text = `${raw.title} ${raw.snippet || ''}`;
  // 주소는 화면 링크, 알림 글, 캘린더 파일에 그대로 들어가므로 형식이 어긋나면 받지 않는다.
  if (!/^https?:\/\/\S+$/.test(raw.url || '')) return null;
  if (!/달력|캘린더/.test(text) || NOT_A_CALENDAR.test(text)) return null;
  const free = FREE.test(text);
  if (PAID.test(text) && !free && !SOLDOUT.test(text)) return null;
  const institutions = matchInstitutions(text, config.institutions);
  const isOpenBucket = institutions[0] === 'event' || institutions[0] === 'public';
  if (isOpenBucket && !free && !COMMUNITY.includes(via)) return null;

  const community = COMMUNITY.includes(via);
  const kind = classifyKind(text, community);
  // 커뮤니티 글은 잡담이 많아서 받았다, 못 받았다, 나눠 준다는 글만 남긴다.
  if (community && (kind === 'info' || RUDE.test(text) || QUESTION.test(raw.title))) return null;
  // 어디 달력인지 모르는 "달력 나왔네"는 굿즈나 교회 달력 얘기일 때가 많아 받지 않는다.
  if (community && kind === 'start' && institutions[0] === 'event' && !free) return null;

  const date = kstDate(raw.publishedAt);
  const regions = matchRegions(text, config.regions);
  return {
    id: createHash('sha1').update(normTitle(raw.title)).digest('hex').slice(0, 12),
    title: raw.title.slice(0, 200),
    source: (raw.source || '').slice(0, 60),
    url: raw.url,
    publishedAt: raw.publishedAt,
    date,
    eventDate: kind === 'start' ? extractEventDate(text, date) : null,
    period: extractPeriod(text, date),
    kind,
    institutions,
    regions,
    districts: matchDistricts(text, regions, config.districts),
    via,
  };
}

// 구글 뉴스는 날짜만 같고 시각이 똑같은 글이 많다. 순서가 실행마다 바뀌지 않게 id 로 한 번 더 가른다.
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const newestFirst = (a, b) => (a.publishedAt === b.publishedAt ? byId(a, b) : a.publishedAt < b.publishedAt ? 1 : -1);
const oldestFirst = (a, b) => (a.publishedAt === b.publishedAt ? byId(a, b) : a.publishedAt < b.publishedAt ? -1 : 1);

export function mergeItems(oldItems, freshItems, nowIso, keepDays) {
  const cutoff = new Date(Date.parse(nowIso) - keepDays * 86400 * 1000).toISOString();
  const byId = new Map(oldItems.map((i) => [i.id, i]));
  const added = [];
  for (const item of freshItems) {
    if (!item || byId.has(item.id) || item.publishedAt < cutoff) continue;
    const withSeen = { ...item, firstSeen: nowIso };
    byId.set(item.id, withSeen);
    added.push(withSeen);
  }
  const items = [...byId.values()]
    .filter((i) => i.publishedAt >= cutoff)
    .sort(newestFirst);
  return { items, added };
}

const STOPWORDS = /달력|캘린더|2027년|새해|신년|무료|배포|배부|증정|나눔|은행|이벤트|행사/g;
function bigrams(title) {
  const s = normTitle(title.replace(STOPWORDS, ' '));
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

// 같은 소식을 여러 매체가 받아쓴 글을 한 묶음으로 본다. 묶음 이름은 가장 먼저 나온 글의 id.
export function clusterItems(items) {
  const sorted = [...items].sort(oldestFirst);
  const heads = [];
  const clusterOf = new Map();
  for (const item of sorted) {
    const grams = bigrams(item.title);
    const time = Date.parse(item.publishedAt);
    const head = heads.find((h) => {
      if (h.bucket !== item.institutions[0] || time - h.time > 3 * 86400 * 1000) return false;
      let shared = 0;
      for (const g of grams) if (h.grams.has(g)) shared += 1;
      return shared / Math.max(1, Math.min(grams.size, h.grams.size)) >= 0.3;
    });
    if (head) clusterOf.set(item.id, head.id);
    else {
      heads.push({ id: item.id, bucket: item.institutions[0], time, grams });
      clusterOf.set(item.id, item.id);
    }
  }
  return items.map((i) => ({ ...i, cluster: clusterOf.get(i.id) }));
}

// 새로 들어온 글 가운데 알림을 보낼 것만 고른다.
export function pickAlerts(added, alerts) {
  return added.filter((i) => {
    if (i.kind === 'info') return false;
    if (i.institutions.some((id) => alerts.watch.includes(id))) return true;
    if (i.regions.some((r) => alerts.regions.includes(r))) return true;
    return i.kind === 'start' && i.institutions.some((id) => alerts.watchStartOnly.includes(id));
  });
}

// 사이트에 올라온 제보 가운데, 지난번 확인(cursor) 뒤에 올라온 내 지역 것만 고른다.
export function pickReportAlerts(reports, alerts, cursor) {
  return reports.filter((r) => r.createdAt > cursor && r.status !== 'notyet' && alerts.regions.includes(r.sido));
}

export function parseIssueBody(body) {
  const fields = {};
  const parts = (body || '').split(/^###\s+(.+)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const value = (parts[i + 1] || '').trim();
    fields[parts[i].trim()] = value === '_No response_' ? '' : value;
  }
  return fields;
}

const STATUS = { '달력 있음': 'have', '소진(없음)': 'out', '아직 배부 전': 'notyet', '조건부 배부': 'cond' };
const plain = (s, max) => (s || '').replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

export function toReport(issue, config) {
  const f = parseIssueBody(issue.body);
  const inst = config.institutions.find((i) => i.name === f['기관']);
  const status = STATUS[f['상태']];
  if (!inst || !status) return null;
  const sido = config.regions.some((r) => r.name === f['시·도']) ? f['시·도'] : '';
  const given = f['확인한 날짜'] || '';
  const posted = kstDate(issue.created_at);
  const oldest = new Date(Date.parse(`${posted}T00:00:00Z`) - 8 * 86400 * 1000).toISOString().slice(0, 10);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(given) && Number.isFinite(Date.parse(given)) && given <= posted && given >= oldest;
  const report = {
    id: issue.number,
    institution: inst.id,
    sido,
    district: plain(f['구·군'], 20),
    branch: plain(f['지점 이름'], 40),
    status,
    date: valid ? given : posted,
    note: plain(f['메모'], 200),
    createdAt: issue.created_at,
    url: issue.html_url,
  };
  // 사이트 안 제보와 같은 기준으로 링크, 전화번호, 욕설이 든 글은 싣지 않는다.
  return isShowable(report) ? report : null;
}

const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
const icsDate = (d) => d.replace(/-/g, '');
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400 * 1000).toISOString().slice(0, 10);

// 한 줄 75바이트 제한에 맞춰 접는다.
function fold(line) {
  const out = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (bytes + size > 73) {
      out.push(current);
      current = ' ';
      bytes = 1;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n');
}

export function buildIcs(name, events, nowIso) {
  const stamp = nowIso.replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//free-calendar//KO', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${icsText(name)}`, 'X-WR-TIMEZONE:Asia/Seoul', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT', `UID:${e.uid}@free-calendar`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${icsDate(nextDay(e.end || e.date))}`,
      `SUMMARY:${icsText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.summary)}`, 'TRIGGER;VALUE=DURATION:PT9H', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
