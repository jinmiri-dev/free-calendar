import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateReport, isShowable, commitBody, recentQuery, fromQueryResponse, firestoreUrl, newId,
} from '../assets/reports.js';
import { pickReportAlerts } from '../scripts/lib/core.mjs';

const config = JSON.parse(readFileSync(new URL('../data/institutions.json', import.meta.url), 'utf8'));
const ids = config.institutions.filter((i) => i.id !== 'common').map((i) => i.id);
const regions = config.regions.map((r) => r.name);
const TODAY = '2026-12-07';
const good = { institution: 'busan', sido: '부산', district: '부산진구', branch: '  서면지점 ', status: 'have', date: '2026-12-06', note: '1인 1부' };
const check = (patch) => validateReport({ ...good, ...patch }, ids, regions, TODAY);

test('validateReport: 제대로 쓴 제보는 다듬어서 통과시킨다', () => {
  const result = check({});
  assert.equal(result.ok, true);
  assert.equal(result.report.branch, '서면지점');
});

test('validateReport: 빠진 칸과 틀린 값은 무엇을 고칠지 알려 준다', () => {
  assert.match(check({ institution: 'nope' }).error, /기관/);
  assert.match(check({ institution: 'common' }).error, /기관/);
  assert.match(check({ sido: '' }).error, /시·도/);
  assert.match(check({ branch: '   ' }).error, /지점/);
  assert.match(check({ status: 'maybe' }).error, /있었는지/);
  assert.match(check({ date: '2026-12-08' }).error, /아직 오지 않은/);
  assert.match(check({ date: '2026-11-20' }).error, /일주일/);
  assert.match(check({ note: '가'.repeat(101) }).error, /100자/);
});

test('validateReport: 링크, 전화번호, 욕설은 받지 않는다', () => {
  assert.match(check({ note: '여기 보세요 http://a.b' }).error, /링크/);
  assert.match(check({ note: '문의 010-1234-5678' }).error, /링크/);
  assert.match(check({ branch: '서면지점 ㅅㅂ' }).error, /링크/);
  assert.equal(isShowable({ district: '', branch: '센텀지점', note: '오전 10시쯤 20부 남음' }), true);
});

test('commitBody: 문서 이름과 서버 시각 지정을 담는다', () => {
  const body = commitBody('demo', 'abc', check({}).report);
  const [write] = body.writes;
  assert.equal(write.update.name, 'projects/demo/databases/(default)/documents/reports/abc');
  assert.deepEqual(write.update.fields.status, { stringValue: 'have' });
  assert.deepEqual(Object.keys(write.update.fields).sort(), ['branch', 'date', 'district', 'institution', 'note', 'sido', 'status']);
  assert.deepEqual(write.currentDocument, { exists: false });
  assert.deepEqual(write.updateTransforms, [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }]);
});

test('recentQuery, firestoreUrl, newId', () => {
  const q = recentQuery('2026-12-01T00:00:00.000Z').structuredQuery;
  assert.equal(q.from[0].collectionId, 'reports');
  assert.equal(q.where.fieldFilter.value.timestampValue, '2026-12-01T00:00:00.000Z');
  assert.equal(firestoreUrl({ projectId: 'demo' }, ':runQuery'), 'https://firestore.googleapis.com/v1/projects/demo/databases/(default)/documents:runQuery');
  assert.equal(firestoreUrl({ projectId: 'demo', apiKey: 'k', emulatorHost: 'localhost:8085' }, ':commit', true), 'http://localhost:8085/v1/projects/demo/databases/(default)/documents:commit?key=k');
  assert.match(newId(), /^[A-Za-z0-9]{20}$/);
  assert.notEqual(newId(), newId());
});

const doc = (id, fields, createdAt = '2026-12-06T03:00:00Z') => ({
  document: {
    name: `projects/demo/databases/(default)/documents/reports/${id}`,
    fields: { ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])), createdAt: { timestampValue: createdAt } },
  },
});

test('fromQueryResponse: 쓸 수 있는 제보만 꺼내고, 규칙을 비켜 간 글은 버린다', () => {
  const rows = [
    doc('a', good),
    doc('b', { ...good, note: '광고 www.spam.kr' }),
    doc('c', { ...good, institution: 'hacker' }),
    doc('d', { ...good, branch: '가'.repeat(41) }),
    { readTime: '2026-12-06T03:00:00Z' },
  ];
  const out = fromQueryResponse(rows, ids);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: 'a', createdAt: '2026-12-06T03:00:00Z', ...good, branch: '서면지점' });
  assert.deepEqual(fromQueryResponse({ error: {} }, ids), []);
});

test('fromQueryResponse: 화면을 거치지 않고 직접 보낸 이상한 글도 버린다', () => {
  const rows = [
    doc('ok', good),
    doc('future', { ...good, date: '2027-01-15' }),
    doc('stale', { ...good, date: '2026-11-01' }),
    doc('nodate', { ...good, date: '2026-13-45' }),
    doc('rude-sido', { ...good, sido: '씨발' }),
    doc('fake-sido', { ...good, sido: 'ㅋㅋㅋ' }),
  ];
  assert.deepEqual(fromQueryResponse(rows, ids, regions).map((r) => r.id), ['ok']);
  // 한국 시간으로 자정을 막 넘긴 글은 그날 날짜로 올릴 수 있다.
  const midnight = doc('kst', { ...good, date: '2026-12-07' }, '2026-12-06T15:30:00Z');
  assert.equal(fromQueryResponse([midnight], ids, regions).length, 1);
  assert.equal(isShowable({ sido: '좆', district: '', branch: '서면지점', note: '' }), false);
});

test('pickReportAlerts: 지난번 확인 뒤에 올라온 내 지역 제보만 알린다', () => {
  const mk = (id, patch, createdAt) => ({ id, ...good, ...patch, createdAt });
  const reports = [
    mk('old', {}, '2026-12-06T01:00:00Z'),
    mk('new', {}, '2026-12-06T05:00:00Z'),
    mk('seoul', { sido: '서울' }, '2026-12-06T05:00:00Z'),
    mk('notyet', { status: 'notyet' }, '2026-12-06T05:00:00Z'),
    mk('out', { status: 'out', institution: 'post' }, '2026-12-06T06:00:00Z'),
  ];
  const picked = pickReportAlerts(reports, config.alerts, '2026-12-06T02:00:00Z');
  assert.deepEqual(picked.map((r) => r.id), ['new', 'out']);
});
