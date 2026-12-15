// node --test tests/cd_inf.test.mjs — WM 취소율 「변곡점 비교」 순수 계산 (==CD-INF-CORE== 블록)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function grab(sig) {
  const a = html.indexOf(sig); assert.ok(a >= 0, sig + ' 없음');
  let i = html.indexOf('{', a), depth = 0;
  for (; i < html.length; i++) { const c = html[i]; if (c === '{') depth++; else if (c === '}' && --depth === 0) break; }
  return html.slice(a, i + 1);
}
const a = html.indexOf('// ==CD-INF-CORE-BEGIN=='), b = html.indexOf('// ==CD-INF-CORE-END==');
assert.ok(a > 0 && b > a, 'CD-INF-CORE 블록 없음');
export const code = ['const CD_APP=' + grab('const CD_APP=').slice('const CD_APP='.length) + ';',
  grab('function str('), grab('function parseDate('), grab('function cdClassifyProduct('), html.slice(a, b)].join('\n');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(code + ';this.C={cdInfContracts,cdInfStat,cdInfSegments,cdInfWindows,cdInfMonthly,cdInfPeriods,cdInfAround,cdInfEstimate,cdClassifyProduct,cdInfDay,cdInfIso,cdInfHistDbSlim,cdInfDbRows,cdInfUnits,cdInfPackDb,cdInfHistRows};', ctx);
const { C } = ctx;
const row = (k, app, cls, rt) => { const r = []; r[3] = k; r[13] = '코디'; r[15] = app; r[16] = cls || 'japer24'; r[22] = ''; r[42] = rt || ''; return r; };
const file = (rows, t, name) => ({ uploadTime: t || 1, fileName: name || 'f', data: [[], ...rows] });
const D = s => C.cdInfDay(new Date(s + 'T00:00:00'));

test('일본어 매체코드 안에 tw가 섞여도 일본어', () => {
  assert.equal(C.cdClassifyProduct('rental_M_navergfa_sfv_Japer24_jitwo_V15-01', ''), '일본어');
  assert.equal(C.cdClassifyProduct('rental_M_Twallet_popup_Japer24_twpj1_V15-01', ''), '일본어');
  assert.equal(C.cdClassifyProduct('rental_O_jasoseol_main_TW25_MB1_V136-01', ''), '더위크');
  assert.equal(C.cdClassifyProduct('rental_O_gunja_gunja25', ''), '결합');
});

test('판정 = 취소율 탭: 일마감 반품 제외 / 전체기간에 없음 = 배송전취소 / 반품일 = 취소', () => {
  const daily = [file([row('A', '2025-01-10'), row('B', '2025-01-10'), row('C', '2025-01-10 18:00:00'), row('D', '2025-01-10', '', '2025-01-11')])];
  const full = [file([row('A', '2025-01-10'), row('C', '2025-01-10 18:00:00', '', '2025-01-25 00:00:00'), row('D', '2025-01-10')])];
  const L = C.cdInfContracts([daily, []], [full, []]);
  const by = Object.fromEntries(L.map(c => [c.ck, c]));
  assert.equal(L.length, 3);                 // D = 일마감 반품 → 제외
  assert.equal(by.A.status, '유지');
  assert.equal(by.B.status, '배송전취소');
  assert.equal(by.C.status, '취소'); assert.equal(by.C.cancelDays, 15);
});

test('과거 묶음과 지금 묶음을 합친다 — 과거 일마감 계약은 과거 전체기간으로 판정', () => {
  const L = C.cdInfContracts([[file([row('P', '2024-12-01')])], [file([row('N', '2026-02-01')])]],
    [[file([row('P', '2024-12-01', '', '2024-12-20')])], [file([row('N', '2026-02-01')])]]);
  const by = Object.fromEntries(L.map(c => [c.ck, c.status]));
  assert.deepEqual(by, { P: '취소', N: '유지' });
});

test('N일 안 취소율: 신청 후 N일 지난 계약만 모수, 배송전취소는 포함', () => {
  const today = D('2025-03-01');
  const L = [
    { day: D('2025-01-01'), status: '취소', cancelDays: 10 },
    { day: D('2025-01-01'), status: '취소', cancelDays: 40 },
    { day: D('2025-01-01'), status: '배송전취소', cancelDays: null },
    { day: D('2025-01-01'), status: '유지', cancelDays: null },
    { day: D('2025-02-20'), status: '유지', cancelDays: null },   // 9일 — 14일 모수 밖
  ];
  const s = C.cdInfStat(L, today);
  assert.equal(s.n, 5); assert.equal(s.px, 1); assert.equal(s.cx, 2);
  assert.deepEqual({ ...s.N[7] }, { m: 5, x: 1 });    // 2/20 계약도 7일 지남, 10일 취소는 밖 → 배송전만
  assert.deepEqual({ ...s.N[14] }, { m: 4, x: 2 });
  assert.deepEqual({ ...s.N[30] }, { m: 4, x: 2 });
  assert.deepEqual({ ...s.N[60] }, { m: 0, x: 0 });   // 1/1 → 3/1 = 59일
});

test('구간: 변곡점 당일은 후 구간, 데이터 범위 밖 변곡점은 건너뜀', () => {
  const today = D('2025-12-31');
  const L = ['2025-01-01', '2025-01-31', '2025-02-01', '2025-03-15'].map(d => ({ day: D(d), status: '유지', cancelDays: null }));
  const segs = C.cdInfSegments(L, [{ d: '2025-02-01', t: 'x' }, { d: '2024-01-01', t: 'old' }], today);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].s, '2025-01-01'); assert.equal(segs[0].e, '2025-01-31'); assert.equal(segs[0].stat.n, 2);
  assert.equal(segs[1].s, '2025-02-01'); assert.equal(segs[1].e, '2025-03-15'); assert.equal(segs[1].stat.n, 2);
  assert.equal(segs[1].ev, 1);   // 정렬된 변곡점 목록에서 2번째(2024 것이 먼저)
});

test('전후 같은 기간: 직전 W일 vs 당일부터 W일', () => {
  const today = D('2025-12-31');
  const L = ['2025-01-02', '2025-01-31', '2025-02-01', '2025-03-02', '2025-03-03'].map(d => ({ day: D(d), status: '유지', cancelDays: null }));
  const [w] = C.cdInfWindows(L, [{ d: '2025-02-01', t: '' }], 30, today);
  assert.equal(w.bS, '2025-01-02'); assert.equal(w.bE, '2025-01-31'); assert.equal(w.before.n, 2);
  assert.equal(w.aS, '2025-02-01'); assert.equal(w.aE, '2025-03-02'); assert.equal(w.after.n, 2);
});

test('직접 정한 기간: 양끝 포함, 겹쳐도 각자, 잘못된 날짜·데이터 끝 넘김 표시', () => {
  const today = D('2025-06-01');
  const L = [
    { day: D('2025-01-01'), status: '유지', cancelDays: null },
    { day: D('2025-01-31'), status: '취소', cancelDays: 5 },
    { day: D('2025-02-01'), status: '배송전취소', cancelDays: null },
    { day: D('2025-03-10'), status: '유지', cancelDays: null },
  ];
  const R = C.cdInfPeriods(L, [
    { s: '2025-01-01', e: '2025-01-31', t: '1월' },
    { s: '2025-01-15', e: '2025-02-15', t: '겹침' },
    { s: '2025-03-01', e: '2025-03-31', t: '끝 넘김' },
    { s: '2025-02-10', e: '2025-02-01', t: '거꾸로' },
    { s: '', e: '2025-02-01', t: '빈칸' },
  ], today);
  assert.deepEqual(R.map(r => r.bad ? 'bad' : r.stat.n), [2, 2, 1, 'bad', 'bad']);
  assert.equal(R[0].stat.cx, 1); assert.equal(R[1].stat.px, 1);
  assert.equal(R[0].days, 31); assert.equal(R[0].cut, false);
  assert.equal(R[2].cut, true); assert.equal(R[2].days, 10);   // 3/1~3/10(데이터 마지막 신청일)
});

test('기간 전후 같은 기간: 기간 길이만큼 바로 앞·뒤, 뒤는 데이터 끝에서 자름', () => {
  const today = D('2025-06-01');
  const L = ['2025-01-05', '2025-01-12', '2025-01-15', '2025-01-20', '2025-01-28', '2025-02-01']
    .map(d => ({ day: D(d), status: '유지', cancelDays: null }));
  const [r] = C.cdInfAround(L, [{ s: '2025-01-11', e: '2025-01-20', t: '' }], today);   // 10일
  assert.equal(r.L, 10);
  assert.deepEqual([r.bS, r.bE, r.aS, r.aE], ['2025-01-01', '2025-01-10', '2025-01-21', '2025-01-30']);
  assert.deepEqual([r.before.n, r.cur.n, r.after.n], [1, 3, 1]);
  assert.equal(r.cut, false);
  const [q] = C.cdInfAround(L, [{ s: '2025-01-21', e: '2025-01-30', t: '' }], today);
  assert.equal(q.cut, true); assert.equal(q.aE, '2025-02-01'); assert.equal(q.after.n, 1);
  assert.equal(C.cdInfAround(L, [{ s: '2025-02-02', e: '2025-02-05' }], today)[0].after, null);
});

// ── DB 붙이기 (2026-12-15) ──
const dbr = (k, ob, d, di, mc) => { const r = []; r[6] = k; r[7] = ob; r[8] = d; r[9] = d; r[15] = di; r[19] = mc; return r; };
const HDR = (() => { const h = []; h[6] = '고객키'; h[7] = 'OB명'; h[8] = '분배일'; h[15] = 'DB정보'; h[19] = '매체코드'; return h; })();
test('과거 합본 슬림: 신규 DB만, 제품 붙임, 다른 파일은 null', () => {
  const out = C.cdInfHistDbSlim([HDR,
    dbr('A', '(R_강동)김', '2024-08-01', '', 'rental_M_x_Japer24'),
    dbr('B', '(R_강동)김', '2024-08-01', '(통화재콜)', 'rental_M_x_Japer24'),
    dbr('C', '(R_강동)김', '2024-08-01', '', ''),
    dbr('D', '(R_강동)김', '2024-08-01', '', 'callback'),
    dbr('E', '(R_군자)이', '2024-08-01', '', 'rental_M_x_Japer24'),
    dbr('F', '', '2024-08-01', '', 'rental_M_x_Japer24'),
    dbr('G', '(R_강동)김', '2024-08-02', '', 'rental_O_x_TW25'),
    dbr('A', '(R_강동)김', '2024-08-03', '', 'rental_M_x_Japer24')]);
  assert.deepEqual(JSON.parse(JSON.stringify(C.cdInfHistRows(out))), [['A', '2024-08-01', '일본어'], ['G', '2024-08-02', '더위크']]);
  assert.equal(C.cdInfHistDbSlim([['x'], ['y']]), null);
  // 저장 형식 = 행 배열이 아니라 열 3개(고객키·일련번호·제품 번호) — 메모리
  assert.ok(!Array.isArray(out) && Array.isArray(out.ck) && typeof out.d[0] === 'number' && typeof out.p[0] === 'number');
});
test('DB 합치기: 과거는 공용 원본 첫 분배일 전만, 고객키 중복은 공용 원본', () => {
  const hist = [{ fileName: 'h', data: C.cdInfPackDb([['A', '2025-10-31', '일본어'], ['B', '2025-11-01', '일본어'], ['C', '2025-11-02', '일본어'], ['E', '2025-10-30', '더위크']]) }];
  const src = { ck: ['A', 'D', 'F'], day: ['2025-11-01', '2025-11-01', '2025-11-02'], prod: ['일본어', '일본어', '더위크'] };
  const rows = C.cdInfDbRows(hist, src, '일본어');
  assert.deepEqual([...rows.map(r => r.ck + C.cdInfIso(r.day))].sort(), ['A2025-11-01', 'D2025-11-01']);
  assert.equal(C.cdInfDbRows(hist, { ck: [], day: [], prod: [] }, '일본어').length, 3);   // 공용 원본이 없으면 과거 전부
  assert.deepEqual([...C.cdInfDbRows(hist, src, '더위크').map(r => r.ck)].sort(), ['E', 'F']);   // 그 제품만
});
test('분배 기준: 계약은 DB 분배일로 묶이고 나이는 신청일 / 발생 기준: 신청일', () => {
  const db = [{ ck: 'A', day: D('2025-01-05'), prod: '일본어' }, { ck: 'B', day: D('2025-01-06'), prod: '일본어' }];
  const ct = [{ ck: 'A', day: D('2025-02-01'), status: '유지', productType: '일본어' }, { ck: 'Z', day: D('2025-01-07'), status: '유지', productType: '일본어' }];
  const d = C.cdInfUnits(db, ct, '일본어', 'dist');
  assert.equal(d.orphan, 1); assert.equal(d.dbMax, '2025-01-06');
  const ca = d.units.find(u => u.ck === 'A' && u.k !== 'd');
  assert.equal(C.cdInfIso(ca.day), '2025-01-05'); assert.equal(C.cdInfIso(ca.aday), '2025-02-01');
  const s = C.cdInfStat(d.units, D('2025-02-10'));
  assert.equal(s.db, 2); assert.equal(s.n, 1); assert.equal(s.N[7].m, 1); assert.equal(s.N[14].m, 0);
  const o = C.cdInfUnits(db, ct, '일본어', 'occ');
  assert.equal(o.orphan, 0); assert.equal(C.cdInfStat(o.units, D('2025-02-10')).n, 2);
  assert.equal(C.cdInfMonthly(o.units, D('2025-02-10')).find(m => m.ym === '2025-02').stat.db, 0);
  assert.equal(ct[0].day.getDate(), 1);   // 원본 계약은 안 바뀐다
});
test('stat db=0 / 예상 취소는 DB 단위를 건너뜀', () => {
  assert.equal(C.cdInfStat([], D('2025-01-01')).db, 0);
  const u = [{ k: 'd', day: D('2024-01-01') }];
  C.cdInfEstimate(u, D('2025-01-01')); assert.equal(C.cdInfStat(u, D('2025-01-01')).est, 0);
});
test('과거 합본 슬림: 연령대 열이 없는 옛 형식(DB정보 14·매체코드 18)도 머리글로 찾는다', () => {
  const h = []; h[6] = '고객키'; h[7] = 'OB명'; h[8] = '분배일'; h[14] = 'DB 정보'; h[18] = '매체코드';
  const r = (k, di, mc) => { const x = []; x[6] = k; x[7] = '(R_강동)김'; x[8] = '2024-07-01 15:00:00'; x[14] = di; x[18] = mc; x[19] = ''; return x; };
  const out = C.cdInfHistDbSlim([h, r('A', '', 'rental_M_x_Japer24'), r('B', '(부재재콜)', 'rental_M_x_Japer24'), r('C', '렌탈_IN', '')]);
  assert.deepEqual(JSON.parse(JSON.stringify(C.cdInfHistRows(out))), [['A', '2024-07-01', '일본어']]);
});
