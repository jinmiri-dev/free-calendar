// 방문자 제보를 Firestore(REST)와 주고받는 순수 함수. 브라우저 화면과 수집기가 함께 쓴다.

export const STATUSES = ['have', 'out', 'notyet', 'cond'];
const FIELDS = ['institution', 'sido', 'district', 'branch', 'status', 'date', 'note'];
// 링크, 전화번호, 메일 주소, 욕설이 든 글은 받지도 보여 주지도 않는다.
const BLOCKED = /https?:|www\.|\.(com|net|kr|io|me)\b|@|\d{2,4}[-\s.]\d{3,4}[-\s.]\d{4}|\d{10,}|시발|씨발|ㅅㅂ|ㅆㅂ|좆|ㅈㄴ|존나|병신|ㅄ|새끼|지랄|틀딱|한남|한녀/i;
const LIMITS = { district: 20, branch: 40, note: 100 };

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function isShowable(report) {
  return !BLOCKED.test(`${report.sido ?? ''} ${report.district} ${report.branch} ${report.note}`);
}

// 올리기 전에 확인한다. 통과하면 { ok: true, report }, 아니면 { ok: false, error }.
export function validateReport(input, institutionIds, regionNames, today) {
  const report = {
    institution: tidy(input.institution),
    sido: tidy(input.sido),
    district: tidy(input.district),
    branch: tidy(input.branch),
    status: tidy(input.status),
    date: tidy(input.date),
    note: tidy(input.note),
  };
  const fail = (error, field) => ({ ok: false, error, field });
  if (!institutionIds.includes(report.institution)) return fail('기관을 골라 주세요.', 'institution');
  if (!regionNames.includes(report.sido)) return fail('시·도를 골라 주세요.', 'sido');
  if (!report.branch) return fail('지점이나 장소 이름을 적어 주세요.', 'branch');
  if (!STATUSES.includes(report.status)) return fail('달력이 있었는지 골라 주세요.', 'status');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date) || Number.isNaN(Date.parse(report.date))) return fail('확인한 날짜를 골라 주세요.', 'date');
  if (report.date > today) return fail('아직 오지 않은 날짜는 올릴 수 없습니다.', 'date');
  if (report.date < addDays(today, -7)) return fail('일주일 안에 다녀온 곳만 올릴 수 있습니다.', 'date');
  for (const [key, max] of Object.entries(LIMITS)) {
    if (report[key].length > max) return fail(`${key === 'note' ? '메모' : key === 'branch' ? '지점 이름' : '구·군'}은 ${max}자까지 적을 수 있습니다.`, key);
  }
  if (!isShowable(report)) return fail('링크, 전화번호, 욕설이 들어간 글은 올릴 수 없습니다.', 'note');
  return { ok: true, report };
}

export function newId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return [...bytes].map((b) => chars[b % chars.length]).join('');
}

// firebase 설정에서 REST 주소를 만든다. 내 컴퓨터에서는 에뮬레이터 주소를 쓸 수 있다.
export function firestoreUrl(firebase, path, local = false) {
  const host = local && firebase.emulatorHost ? `http://${firebase.emulatorHost}` : 'https://firestore.googleapis.com';
  const key = firebase.apiKey ? `?key=${encodeURIComponent(firebase.apiKey)}` : '';
  return `${host}/v1/projects/${firebase.projectId}/databases/(default)/documents${path}${key}`;
}

// 새 제보 한 건을 쓰는 요청. 올린 시각은 서버 시계로 찍는다.
export function commitBody(projectId, id, report) {
  const fields = {};
  for (const key of FIELDS) fields[key] = { stringValue: report[key] };
  return {
    writes: [{
      update: { name: `projects/${projectId}/databases/(default)/documents/reports/${id}`, fields },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    }],
  };
}

export function recentQuery(sinceIso, limit = 300) {
  return {
    structuredQuery: {
      from: [{ collectionId: 'reports' }],
      where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: sinceIso } } },
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
      limit,
    },
  };
}

// runQuery 응답에서 쓸 수 있는 제보만 꺼낸다. 규칙을 비켜 간 이상한 글은 여기서 한 번 더 거른다.
// 화면을 거치지 않고 직접 보낸 글은 날짜와 시·도가 엉터리일 수 있어 올린 시각과 지역 목록에 맞춰 본다.
export function fromQueryResponse(rows, institutionIds, regionNames) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const doc = row.document;
    if (!doc?.fields) continue;
    const report = { id: doc.name.split('/').pop(), createdAt: doc.fields.createdAt?.timestampValue || doc.createTime };
    for (const key of FIELDS) report[key] = tidy(doc.fields[key]?.stringValue);
    if (!institutionIds.includes(report.institution) || !STATUSES.includes(report.status)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date) || !report.branch || !report.createdAt) continue;
    const postedMs = Date.parse(report.createdAt);
    if (Number.isNaN(postedMs) || Number.isNaN(Date.parse(report.date))) continue;
    const postedDay = new Date(postedMs + 9 * 3600000).toISOString().slice(0, 10);
    if (report.date > postedDay || report.date < addDays(postedDay, -8)) continue;
    if (regionNames && !regionNames.includes(report.sido)) continue;
    if (report.branch.length > LIMITS.branch || report.note.length > LIMITS.note || report.district.length > LIMITS.district) continue;
    if (!isShowable(report)) continue;
    out.push(report);
  }
  return out;
}
