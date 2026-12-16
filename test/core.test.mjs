import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseRss, kstDate, classifyKind, matchInstitutions, matchRegions, matchDistricts,
  extractEventDate, extractPeriod, toItem, mergeItems, parseIssueBody, toReport, buildIcs,
  parseNaver, parseDcSearch, pickAlerts, clusterItems,
} from '../scripts/lib/core.mjs';

const config = JSON.parse(readFileSync(new URL('../data/institutions.json', import.meta.url), 'utf8'));

const RSS = `<?xml version="1.0" encoding="UTF-8"?><rss><channel><title>"달력" - Google 뉴스</title>
<item><title>은행권 신년달력 배포 시작…수요 증가에 웃돈 거래도 - 매일신문</title><link>https://news.google.com/rss/articles/AAA?oc=5</link><guid isPermaLink="false">AAA</guid><pubDate>Tue, 01 Dec 2026 08:00:00 GMT</pubDate><description>&lt;a href="x"&gt;요약&lt;/a&gt;</description><source url="https://www.imaeil.com">매일신문</source></item>
<item><title><![CDATA[부산은행 &amp; 우체국, "달력" 나눔 - 국제신문]]></title><link>https://news.google.com/rss/articles/BBB</link><pubDate>Sat, 05 Dec 2026 16:30:00 GMT</pubDate><source url="https://www.kookje.co.kr">국제신문</source></item>
</channel></rss>`;

test('parseRss: 제목에서 매체명을 떼고 링크와 날짜를 읽는다', () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '은행권 신년달력 배포 시작…수요 증가에 웃돈 거래도');
  assert.equal(items[0].source, '매일신문');
  assert.equal(items[0].url, 'https://news.google.com/rss/articles/AAA?oc=5');
  assert.equal(items[0].publishedAt, '2026-12-01T08:00:00.000Z');
  assert.equal(items[1].title, '부산은행 & 우체국, "달력" 나눔');
});

test('kstDate: UTC 16:30 은 한국 날짜로 다음 날이다', () => {
  assert.equal(kstDate('2026-12-05T16:30:00.000Z'), '2026-12-06');
  assert.equal(kstDate('2026-12-01T08:00:00.000Z'), '2026-12-01');
});

test('classifyKind: 배부 시작, 품귀, 일반 소식을 가른다', () => {
  assert.equal(classifyKind('은행권 신년달력 배포 시작…수요 증가에 웃돈 거래도'), 'start');
  assert.equal(classifyKind('농협은행, 돈을 부르는 새해 달력 증정 행사'), 'start');
  assert.equal(classifyKind('은행 달력 606만부 찍어도 품귀…쇼핑백 들고 달력 투어'), 'soldout');
  assert.equal(classifyKind('우리금융, 무형유산 가치 담은 2027년 달력 제작·배포'), 'start');
  assert.equal(classifyKind('은행 달력 디자인의 역사'), 'info');
});

test('matchInstitutions: 기관 이름이 없으면 공통으로 묶는다', () => {
  assert.deepEqual(matchInstitutions('부산은행 & 우체국, 달력 나눔', config.institutions), ['busan', 'post']);
  assert.deepEqual(matchInstitutions('은행 달력 품귀', config.institutions), ['common']);
  assert.deepEqual(matchInstitutions('NH농협은행 2027년 달력 증정', config.institutions), ['nh']);
});

test('matchRegions: "경기 침체"는 경기도가 아니다', () => {
  assert.deepEqual(matchRegions('경기 침체에 은행 달력 인기', config.regions), []);
  assert.deepEqual(matchRegions('부산은행 해운대지점 달력 소진', config.regions), ['부산']);
  assert.deepEqual(matchDistricts('부산은행 서면지점 달력 있어요', ['부산'], config.districts), ['부산진구']);
  assert.deepEqual(matchDistricts('서면 달력', ['서울'], config.districts), []);
});

test('extractEventDate: 글 속 날짜를 게시일 기준 연도로 맞춘다', () => {
  assert.equal(extractEventDate('12월 1일부터 영업점에서 달력 배부', '2026-11-25'), '2026-12-01');
  assert.equal(extractEventDate('새해 1월 2일부터 달력 배부', '2026-12-20'), '2027-01-02');
  assert.equal(extractEventDate('달력 12/3부터 배포', '2026-11-30'), '2026-12-03');
  assert.equal(extractEventDate('은행 달력 품귀', '2026-12-06'), null);
  assert.equal(extractEventDate('13월 40일부터 달력', '2026-12-06'), null);
  assert.equal(extractEventDate("영주시 '디저트 달력' 30일부터 무료 배부", '2026-11-29'), '2026-11-30');
  assert.equal(extractEventDate('달력 2일부터 배부', '2026-12-28'), '2027-01-02');
});

test('matchInstitutions: 이름 없는 글은 공공기관, 은행권, 이벤트 순으로 묶는다', () => {
  assert.deepEqual(matchInstitutions('해운대구청, 새해 달력 무료 배부', config.institutions), ['public']);
  assert.deepEqual(matchInstitutions('서점에서 탁상달력 무료 증정 이벤트', config.institutions), ['event']);
  assert.deepEqual(matchInstitutions("영주시, 지역 농특산물 '디저트 달력' 무료 배부", config.institutions), ['public']);
});

test('extractPeriod: 기간이 적힌 글에서 시작일과 끝나는 날을 읽는다', () => {
  assert.deepEqual(extractPeriod('12월 1일부터 15일까지 달력 무료 증정', '2026-11-28'), { start: '2026-12-01', end: '2026-12-15' });
  assert.deepEqual(extractPeriod('12월 20일~1월 5일 달력 나눔', '2026-12-10'), { start: '2026-12-20', end: '2027-01-05' });
  assert.deepEqual(extractPeriod('달력 이벤트 12월 31일까지', '2026-12-10'), { start: null, end: '2026-12-31' });
  assert.equal(extractPeriod('달력 무료 증정', '2026-12-10'), null);
});

test('toItem: 달력 이야기가 아닌 글은 버린다', () => {
  const raw = { title: '인터넷 우체국 해킹 사고 악용 피싱 주의', source: '정책브리핑', url: 'https://a', publishedAt: '2026-12-01T08:00:00.000Z' };
  assert.equal(toItem(raw, config, 'google-news'), null);
});

test('toItem: 무료가 아닌 달력(판매·굿즈)과 일정표 뜻의 달력은 버린다', () => {
  const mk = (title) => toItem({ title, source: 's', url: 'https://a', publishedAt: '2026-12-01T08:00:00.000Z' }, config, 'google-news');
  assert.equal(mk('인기 캐릭터 2027 달력 예약 판매 시작'), null);
  assert.equal(mk('이번 주 공모주 달력'), null);
  assert.equal(mk('새해 달력 고르는 법'), null, '어디서 주는지 없는 글은 이벤트로 치지 않는다');
  assert.equal(mk('서점에서 탁상달력 무료 증정 이벤트').institutions[0], 'event');
  assert.equal(mk('은행 달력 품귀…중고 판매 글까지').institutions[0], 'common');
});

test('pickAlerts: 지켜보는 기관과 지역의 새 소식만 알린다', () => {
  const mk = (title) => toItem({ title, source: 's', url: 'https://a', publishedAt: '2026-12-01T08:00:00.000Z' }, config, 'google-news');
  const added = [
    mk('부산은행 2027년 달력 배부 시작'),
    mk('은행 달력 606만부 찍어도 품귀'),
    mk('은행권 신년달력 배포 시작'),
    mk('신한은행 달력 품귀'),
    mk('해운대구청, 새해 달력 무료 배부'),
    mk('우체국 달력 디자인 공개'),
  ];
  const titles = pickAlerts(added, config.alerts).map((i) => i.title);
  assert.deepEqual(titles, ['부산은행 2027년 달력 배부 시작', '은행권 신년달력 배포 시작', '해운대구청, 새해 달력 무료 배부']);
});

test('toItem: 분류 결과를 한 건으로 만든다', () => {
  const raw = { title: '부산은행, 12월 1일부터 2027년 달력 배부', source: '국제신문', url: 'https://a', publishedAt: '2026-11-28T01:00:00.000Z' };
  const item = toItem(raw, config, 'google-news');
  assert.equal(item.kind, 'start');
  assert.deepEqual(item.institutions, ['busan']);
  assert.deepEqual(item.regions, ['부산']);
  assert.equal(item.date, '2026-11-28');
  assert.equal(item.eventDate, '2026-12-01');
  assert.equal(item.via, 'google-news');
  assert.match(item.id, /^[0-9a-f]{12}$/);
});

test('mergeItems: 같은 제목은 한 번만, 처음 본 시각은 유지, 오래된 글은 버린다', () => {
  const now = '2026-12-07T00:00:00.000Z';
  const mk = (title, publishedAt) => toItem({ title, source: 's', url: 'https://a', publishedAt }, config, 'google-news');
  const old = [{ ...mk('하나은행 달력 배부 시작', '2026-12-01T00:00:00.000Z'), firstSeen: '2026-12-01T03:00:00.000Z' }];
  const fresh = [
    mk('하나은행 달력 배부 시작', '2026-12-01T00:00:00.000Z'),
    mk('하나은행  달력 배부 시작!', '2026-12-02T00:00:00.000Z'),
    mk('신한은행 달력 품귀', '2026-12-05T00:00:00.000Z'),
    mk('우리은행 달력 배부', '2025-12-05T00:00:00.000Z'),
  ];
  const { items, added } = mergeItems(old, fresh, now, 120);
  assert.equal(items.length, 2);
  assert.equal(items.find((i) => i.institutions[0] === 'hana').firstSeen, '2026-12-01T03:00:00.000Z');
  assert.equal(added.length, 1);
  assert.equal(added[0].institutions[0], 'shinhan');
  assert.equal(items[0].institutions[0], 'shinhan', '최신 글이 먼저');
});

const ISSUE_BODY = `### 기관

BNK부산은행

### 시·도

부산

### 구·군

부산진구

### 지점 이름

서면지점 <script>alert(1)</script>

### 상태

달력 있음

### 확인한 날짜

2026-12-05

### 메모

_No response_`;

test('parseIssueBody / toReport: 제보 양식을 읽어 한 건으로 만든다', () => {
  const fields = parseIssueBody(ISSUE_BODY);
  assert.equal(fields['기관'], 'BNK부산은행');
  assert.equal(fields['메모'], '');
  const report = toReport({ number: 7, body: ISSUE_BODY, created_at: '2026-12-05T02:00:00Z', html_url: 'https://github.com/o/r/issues/7', user: { login: 'someone' } }, config);
  assert.equal(report.institution, 'busan');
  assert.equal(report.sido, '부산');
  assert.equal(report.district, '부산진구');
  assert.equal(report.status, 'have');
  assert.equal(report.date, '2026-12-05');
  assert.equal(report.url, 'https://github.com/o/r/issues/7');
  assert.equal('user' in report, false, '제보자 계정은 저장하지 않는다');
});

test('toReport: 기관이나 상태를 못 읽으면 버리고, 날짜가 이상하면 등록일을 쓴다', () => {
  assert.equal(toReport({ number: 1, body: '아무 말', created_at: '2026-12-05T02:00:00Z', html_url: 'u' }, config), null);
  const body = ISSUE_BODY.replace('2026-12-05', '어제');
  assert.equal(toReport({ number: 2, body, created_at: '2026-12-05T20:00:00Z', html_url: 'u' }, config).date, '2026-12-06');
});

test('toReport: 앞날이나 오래된 날짜는 등록일로 바꾸고, 링크·전화번호·욕설이 든 제보는 버린다', () => {
  const at = { created_at: '2026-12-05T02:00:00Z', html_url: 'u' };
  assert.equal(toReport({ number: 3, body: ISSUE_BODY.replace('2026-12-05', '2027-03-01'), ...at }, config).date, '2026-12-05');
  assert.equal(toReport({ number: 4, body: ISSUE_BODY.replace('2026-12-05', '2026-10-01'), ...at }, config).date, '2026-12-05');
  assert.equal(toReport({ number: 5, body: ISSUE_BODY.replace('_No response_', '문의 010-1234-5678'), ...at }, config), null);
  assert.equal(toReport({ number: 6, body: ISSUE_BODY.replace('_No response_', '싸게 팝니다 www.spam.kr'), ...at }, config), null);
});

test('toItem: 주소가 http(s) 가 아니거나 공백이 섞인 글은 버린다', () => {
  const mk = (url) => toItem({ title: '부산은행 달력 무료 배부 시작', source: 's', url, publishedAt: '2026-12-01T08:00:00.000Z' }, config, 'google-news');
  assert.ok(mk('https://example.com/a'));
  assert.equal(mk('javascript:alert(1)'), null);
  assert.equal(mk('https://example.com/a\nBEGIN:VALARM'), null);
  assert.equal(mk(undefined), null);
});

test('buildIcs: 종일 일정으로 내보낸다', () => {
  const ics = buildIcs('은행 달력 알리미', [
    { uid: 'a1', date: '2026-12-01', summary: '하나은행 달력 배부 시작', description: '출처, 매일신문', url: 'https://a' },
  ], '2026-12-07T00:00:00.000Z');
  assert.match(ics, /BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261201\r\n/);
  assert.match(ics, /DTEND;VALUE=DATE:20261202\r\n/);
  assert.match(ics, /SUMMARY:하나은행 달력 배부 시작\r\n/);
  assert.match(ics, /DESCRIPTION:출처\\, 매일신문\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test('parseNaver: 블로그 검색 응답을 같은 모양으로 바꾼다', () => {
  const json = { items: [{ title: '<b>부산은행</b> 달력 받았어요', link: 'https://blog.naver.com/x/1', description: '서면지점에서 <b>달력</b> 받음', bloggername: '블로거', postdate: '20261203' }] };
  const [raw] = parseNaver(json, 'blog');
  assert.equal(raw.title, '부산은행 달력 받았어요');
  assert.equal(raw.snippet, '서면지점에서 달력 받음');
  assert.equal(raw.source, '블로거');
  assert.equal(raw.publishedAt, '2026-12-03T03:00:00.000Z');
});

const DC_HTML = `<ul class="sch_result_list">
<li>
<a href="https://gall.dcinside.com/board/view/?id=iu_new&amp;no=8670912" class="tit_txt" target="_blank">우리<b>은행</b> <b>달력</b> 겟또</a>
<p class="link_dsc_txt">내용</p>
<p class="link_dsc_txt dsc_sub"><a href="https://gall.dcinside.com/board/lists/?id=iu_new" class="sub_txt" target="_blank">아이유 갤러리</a><span class="date_time">2026.12.06 20:55</span></p>
</li>
<li>
<a href="https://gall.dcinside.com/board/view/?id=a&amp;no=1" class="tit_txt">은행 달력이 왜 필요한가요</a>
<p class="link_dsc_txt dsc_sub"><a class="sub_txt">해외야구 갤러리</a><span class="date_time">2026.12.07 09:30</span></p>
</li>
</ul>`;

test('parseDcSearch: 디시 검색 결과에서 제목, 갤러리, 한국 시각을 읽는다', () => {
  const rows = parseDcSearch(DC_HTML);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, '우리은행 달력 겟또');
  assert.equal(rows[0].source, '디시 아이유 갤러리');
  assert.equal(rows[0].url, 'https://gall.dcinside.com/board/view/?id=iu_new&no=8670912');
  assert.equal(rows[0].publishedAt, '2026-12-06T11:55:00.000Z');
});

test('toItem: 커뮤니티 글은 받았다·못 받았다는 글만 남기고 잡담과 욕설은 버린다', () => {
  const mk = (title, via = 'dcinside') => toItem({ title, source: 's', url: 'https://a', publishedAt: '2026-12-06T11:55:00.000Z' }, config, via);
  assert.equal(mk('우리은행 달력 겟또').kind, 'got');
  assert.equal(mk('은행달력 왜 안주니').kind, 'soldout');
  assert.equal(mk('부산은행 서면지점 달력 받았어요', 'naver-blog').kind, 'got');
  // "나눔받은 후기"는 나눠 준다는 소식이 아니라 받았다는 글이다.
  assert.equal(classifyKind('코나 달력 나눔받은 후기', true), 'got');
  assert.deepEqual(mk('부산은행 서면지점 달력 받았어요', 'naver-blog').districts, ['부산진구']);
  assert.equal(mk('은행 달력이 왜 필요한가요'), null);
  assert.equal(mk('은행 달력 받았는데 존나 큼'), null);
  assert.equal(mk('혹시 우체국 농협 은행에서 달력 배포 시작했냐?'), null);
  assert.equal(toItem({ title: '우리은행 달력 겟또', source: 's', url: 'https://a', publishedAt: '2026-12-06T11:55:00.000Z' }, config, 'google-news').kind, 'info');
});

test('toItem: 커뮤니티 글의 "놔뒀더라, 인심 좋네, 나왔나봐" 같은 말투도 소식으로 읽는다', () => {
  const mk = (title) => toItem({ title, source: 's', url: 'https://a', publishedAt: '2026-12-01T11:55:00.000Z' }, config, 'dcinside');
  assert.equal(mk('하나은행은 달력 걍 가져가라고 놔둿더라').kind, 'got');
  assert.deepEqual(mk('하나은행은 달력 걍 가져가라고 놔둿더라').institutions, ['hana']);
  assert.equal(mk('새마을금고 달력 인심좋네').kind, 'got');
  assert.equal(mk('달력 3개 수확완료 ㅠ').kind, 'got');
  assert.equal(mk('은행달력 벌써 나왔나봐').kind, 'start');
  assert.equal(mk('신한은행 달력 지금 배포중').kind, 'start');
  // 여전히 버리는 글
  assert.equal(mk('농협 달력 나왓어?'), null);
  assert.equal(mk('우체국 달력 나올시기구나'), null);
  assert.equal(mk('우리은행 2027년 달력 모델 안바뀐거 보면'), null);
  assert.equal(mk('2027년 달력이 나왔네요'), null);
});

test('toItem: 달력이 날짜 넘긴다는 비유로만 쓰인 기사는 버린다', () => {
  const raw = { title: "세 번째 '처분예정일'… 1107억 상상인저축은행 매각, 달력만 넘긴다", source: 's', url: 'https://a', publishedAt: '2026-10-12T01:00:00.000Z' };
  assert.equal(toItem(raw, config, 'google-news'), null);
});

test('clusterItems: 받아쓴 기사는 먼저 나온 글로 묶고, 다른 소식은 따로 둔다', () => {
  const mk = (title, publishedAt) => toItem({ title, source: 's', url: 'https://a', publishedAt }, config, 'google-news');
  const a = mk('한화, 2027년 점자달력 4만부 무료 배포', '2026-10-19T01:00:00.000Z');
  const b = mk('한화그룹, 시각장애인 위한 점자달력 4만부 제작…27년째 나눔 이어간다', '2026-10-19T05:00:00.000Z');
  const c = mk('카카오, 인기 이모티콘 손 끝으로 만난다…2027년 점자달력 배포', '2026-10-20T01:00:00.000Z');
  const d = mk('한화, 점자달력 4만부 무료 배포 마무리', '2026-11-20T01:00:00.000Z');
  const out = clusterItems([d, c, b, a]);
  const cluster = (x) => out.find((i) => i.id === x.id).cluster;
  assert.equal(cluster(a), a.id);
  assert.equal(cluster(b), a.id);
  assert.equal(cluster(c), c.id);
  assert.equal(cluster(d), d.id, '한 달 뒤 글은 새 묶음');
});

test('mergeItems, clusterItems: 시각이 같은 글이 섞여 들어와도 결과가 같다', () => {
  const at = '2026-12-06T08:00:00.000Z';
  const mk = (title) => toItem({ title, source: 's', url: 'https://a', publishedAt: at }, config, 'google-news');
  const a = [mk('은행 달력 606만부 찍어도 품귀'), mk('606만부 찍고도 품귀, 은행 달력 대란'), mk('우리은행 달력 배부 시작'), mk('하나은행 달력 증정 행사')];
  const b = [a[3], a[1], a[0], a[2]];
  const run = (list) => clusterItems(mergeItems([], list, '2026-12-07T00:00:00.000Z', 120).items);
  assert.deepEqual(run(a), run(b));
});

test('공유 미리보기: 카카오톡 등에 붙였을 때 쓸 제목, 설명, 그림이 있다', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const og = (name) => html.match(new RegExp(`<meta property="og:${name}" content="([^"]+)"`))?.[1];
  assert.ok(og('title'));
  assert.ok(og('description'));
  assert.equal(og('url'), 'https://jinmiri-dev.github.io/free-calendar/');
  const image = og('image');
  assert.ok(image.startsWith(og('url')), '그림 주소는 사이트 주소로 시작하는 전체 주소여야 한다');
  const png = readFileSync(new URL(`../${image.slice(og('url').length)}`, import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('검색 등록: 구글 소유 확인 파일과 사이트맵이 배포 묶음에 들어간다', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(read('google5c0761e465d54be4.html').trim(), 'google-site-verification: google5c0761e465d54be4.html');
  assert.match(read('sitemap.xml'), /<loc>https:\/\/jinmiri-dev\.github\.io\/free-calendar\/<\/loc>/);
  const workflow = read('.github/workflows/update.yml');
  assert.match(workflow, /cp -r [^\n]*google5c0761e465d54be4\.html/);
  assert.match(workflow, /cp -r [^\n]*sitemap\.xml/);
});
