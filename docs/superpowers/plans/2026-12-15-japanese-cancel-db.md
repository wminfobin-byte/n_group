# 일본어 취소율 — DB수·계약률 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 일본어 취소율 탭 모든 표에 `DB수 | 계약수 | 계약률 | 유지 계약률`을 붙이고 `분배 기준 | 발생 기준` 토글을 둔다.

**Architecture:** 핵심 아이디어 = "단위(unit) 목록". 기존 계산 함수(cdInfSegments·Windows·Monthly·Periods·Around)는 `c.day`로 묶고 `cdInfStat`으로 센다. 여기에 DB 행을 `{k:'d', day:분배일}` 단위로 섞어 넣고, 계약 단위는 `day`(묶는 날짜) / `aday`(신청일, N일 안·예상 계산용)를 나눈다. 분배 기준이면 계약의 `day` = 붙은 DB의 분배일, 발생 기준이면 신청일. 그래서 묶는 함수들은 그대로 두고 `cdInfStat`·`cdInfEstimate`만 단위를 구분한다.

**Tech Stack:** 단일 `wm_dash/index.html`(바닐라 JS, SheetJS, Chart.js), 테스트 `node --test tests/cd_inf.test.mjs`(vm으로 `CD-INF-CORE` 블록 실행).

**Spec:** `wm_dash/docs/superpowers/specs/2026-12-15-japanese-cancel-db-design.md`

## Global Constraints

- CMS에서 과거 DB를 새로 받지 않는다. 과거 DB = 공용폴더 `일본어 변곡점 취소율 비교/과거 분배 (월별 합본)/`의 xlsx(1-2 고객관리 열 위치) + 2025-11~ 공용 원본 db(`srcFilesByType('db')`).
- 과거 합본은 **고객키·분배일·제품 3열, 신규 DB 행만** 저장·동기화. 고객명·전화 열은 저장하지 않는다(싱크 레포 공개).
- 신규 DB = 고객키 dedup, DB정보(P=15)에 `재콜` 제외, 매체(T=19) 빈값·`callback`·`tv_b` 제외, OB(H=7) 빈값·`군자`·`관리자` 포함 제외. 제품 = `cdClassifyProduct(매체,'')`.
- 같은 분배일이 양쪽에 있으면 공용 원본이 이긴다 = 과거 합본은 공용 원본 첫 분배일보다 앞 행만 쓴다. 고객키 중복은 공용 원본이 이긴다.
- 분배 기준(기본): 계약 = 기간 안 분배 DB에 고객키로 붙은 계약(신청일 무관), 취소 지표도 그 계약으로. 기간 끝 > (DB 마지막 분배일 − 14일)이면 계약률에 `*`.
- 발생 기준: 계약 = 기존과 같음(신청일), DB수 = 같은 기간 분배 DB.
- 계약률 = 계약수 ÷ DB수, 유지 계약률 = (계약수 − 배송전 − 배송후) ÷ DB수. DB수 0이면 둘 다 `-`.
- 폴더·파일 이름에 sp 스캔 키워드(신청자관리·일마감·누적·고객관리·명단·DB·그룹 등)를 새로 넣지 않는다.
- 푸시는 사용자 승인 후에만.

## Review Focus

- DB가 없는 달(2024-07 이전, 합본이 빠진 달)의 계약률 → `-`(0%·Infinity 금지). Task 1 테스트 `stat db=0`.
- 분배 기준에서 DB에 안 붙는 계약(IN·재콜·군자·DB 이전 기간) → 조용히 사라지지 않고 경고에 건수. Task 1 `orphan` 테스트.
- 2025-10-31/11-01 경계에서 같은 고객키가 양쪽에 → 한 번만 셈. Task 1 dedupe 테스트.
- 폴더에 1-2 고객관리가 아닌 파일 → 읽지 않고 건너뜀(머리글 G에 `고객키`, I에 `분배` 확인). Task 1 테스트.
- 공용 원본이 없는 계정/PC(srcFiles 비어 있음) → 2025-11~ DB가 비었다고 경고. Task 3 수동 확인.

---

### Task 1: 순수 계산 (CD-INF-CORE)

**Files:**
- Modify: `wm_dash/index.html` — `// ==CD-INF-CORE-BEGIN==` ~ `END` 블록(현재 7131~7258)
- Test: `wm_dash/tests/cd_inf.test.mjs` (harness export에 새 함수 추가)

**Interfaces:**
- Produces:
  - `cdInfHistDbSlim(aoa) -> Array|null` — 1-2 고객관리 AOA → `[['ck','day','prod'], [ck, 'YYYY-MM-DD', prod], …]`(신규 DB만). 머리글 G(6)에 `고객키`, I(8)에 `분배`가 없으면 `null`. 날짜는 `cdInfIso(parseDate(v))`.
  - `cdInfDbRows(histFiles, srcRows) -> [{ck, day:Date, prod}]` — `histFiles` = `{data}` 배열(위 형식), `srcRows` = `[{ck, day:'YYYY-MM-DD', prod}]`. 과거 행은 srcRows 최소 day 미만만, ck 중복은 src 우선.
  - `cdInfUnits(dbRows, contracts, prod, basis) -> {units, orphan, dbMax}` — `basis` ∈ `'dist'|'occ'`. DB 단위 `{k:'d', day}`. 계약 단위 = 계약 복사본 + `aday:c.day`, `day` = dist면 붙은 DB의 분배일(안 붙으면 버리고 `orphan++`), occ면 `c.day`. dist의 계약 제품 = DB 제품(`prod`인 DB에 붙은 계약), occ = `c.productType===prod`. `dbMax` = 그 제품 DB 마지막 분배일 ISO('' 가능).
  - `cdInfStat` 반환에 `db` 추가(DB 단위 수). DB 단위는 n·px·cx·N에 안 들어간다. 나이는 `c.aday||c.day`.
  - `cdInfEstimate`는 `k==='d'` 단위를 건너뛰고 나이는 `aday||day`.

- [ ] **Step 1: 실패하는 테스트 작성** (`cd_inf.test.mjs`, harness export에 `cdInfHistDbSlim,cdInfDbRows,cdInfUnits` 추가)

```js
const dbr = (k, ob, d, di, mc) => { const r = []; r[6] = k; r[7] = ob; r[8] = d; r[9] = d; r[15] = di; r[19] = mc; return r; };
const HDR = (() => { const h = []; h[6] = '고객키'; h[8] = '분배일자'; return h; })();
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
  assert.deepEqual(out.slice(1), [['A', '2024-08-01', '일본어'], ['G', '2024-08-02', '더위크']]);
  assert.equal(C.cdInfHistDbSlim([['x'], ['y']]), null);
});
test('DB 합치기: 과거는 공용 원본 첫 분배일 전만, 고객키 중복은 공용 원본', () => {
  const hist = [{ data: [['ck','day','prod'], ['A','2025-10-31','일본어'], ['B','2025-11-01','일본어'], ['C','2025-11-02','일본어']] }];
  const rows = C.cdInfDbRows(hist, [{ ck: 'A', day: '2025-11-01', prod: '일본어' }, { ck: 'D', day: '2025-11-01', prod: '일본어' }]);
  assert.deepEqual(rows.map(r => r.ck + C.cdInfIso(r.day)).sort(), ['A2025-11-01', 'D2025-11-01']);
});
test('분배 기준: 계약은 DB 분배일로 묶이고 나이는 신청일 / 발생 기준: 신청일', () => {
  const db = [{ ck: 'A', day: D('2025-01-05'), prod: '일본어' }, { ck: 'B', day: D('2025-01-06'), prod: '일본어' }];
  const ct = [{ ck: 'A', day: D('2025-02-01'), status: '유지', productType: '일본어' }, { ck: 'Z', day: D('2025-01-07'), status: '유지', productType: '일본어' }];
  const d = C.cdInfUnits(db, ct, '일본어', 'dist');
  assert.equal(d.orphan, 1);
  const ca = d.units.find(u => u.ck === 'A' && u.k !== 'd');
  assert.equal(C.cdInfIso(ca.day), '2025-01-05'); assert.equal(C.cdInfIso(ca.aday), '2025-02-01');
  const s = C.cdInfStat(d.units, D('2025-02-10'));
  assert.equal(s.db, 2); assert.equal(s.n, 1); assert.equal(s.N[7].m, 1); assert.equal(s.N[14].m, 0);
  const o = C.cdInfUnits(db, ct, '일본어', 'occ');
  assert.equal(o.orphan, 0); assert.equal(C.cdInfStat(o.units, D('2025-02-10')).n, 2);
  assert.equal(C.cdInfMonthly(o.units, D('2025-02-10')).find(m => m.ym === '2025-02').stat.db, 0);
});
test('stat db=0 / 예상 취소는 DB 단위를 건너뜀', () => {
  assert.equal(C.cdInfStat([], D('2025-01-01')).db, 0);
  const u = [{ k: 'd', day: D('2024-01-01') }];
  C.cdInfEstimate(u, D('2025-01-01')); assert.equal(C.cdInfStat(u, D('2025-01-01')).est, 0);
});
```

- [ ] **Step 2:** `node --test tests/cd_inf.test.mjs` → 새 테스트 4개 FAIL(함수 없음/`db` undefined), 기존 8개 PASS.
- [ ] **Step 3:** 위 Interfaces대로 구현. 기존 `cdInfStat`·`cdInfEstimate`만 수정, 나머지 묶는 함수는 손대지 않는다.
- [ ] **Step 4:** `node --test tests/cd_inf.test.mjs` → 12개 PASS.
- [ ] **Step 5:** 커밋 `feat(cancel): 일본어 취소율 DB 단위 계산 — 분배/발생 기준, DB수` (push 안 함).

### Task 2: 데이터 읽기·저장·동기화

**Files:** Modify `wm_dash/index.html` — `cdAutoScan` 5단계(약 6099~6120), cd 동기화 수집(약 4078), `cdRenderFileHistory` types(약 6141), `cdInfAll`(약 7423).

**Interfaces:**
- Consumes: `cdInfHistDbSlim`, `cdInfDbRows`.
- Produces:
  - 상수 `CD_HIST_DB_DIR='과거 분배 (월별 합본)'`. cd 파일 타입 `hist-db`(data = 슬림 AOA, cols 없음).
  - `cdInfSrcDbRows() -> [{ck, day:'YYYY-MM-DD', prod}]` — `srcFilesByType('db')` 열에서 `rcl==0`, `fl==0`, OB 사전값이 빈값·군자·관리자가 아닌 행. 제품은 `mc` 사전 코드마다 한 번 `cdClassifyProduct`. 결과는 srcFiles 서명(`type|fileName|uploadTime|n`)으로 캐시.
  - `cdInfDbAll() -> [{ck, day:Date, prod}]` = `cdInfDbRows(hist-db 파일들, cdInfSrcDbRows())`, hist-db·src 서명으로 캐시.

- [ ] **Step 1:** `cdAutoScan` 5단계 walk: 부모 폴더 이름이 `CD_HIST_DB_DIR`인 xlsx는 `{type:'hist-db',h}`로 `histTodo`에. 읽기 = `XLSX.read(...,{type:'array',cellDates:true})` → `spReadAOA` → `cdInfHistDbSlim`; `null`이면 건너뛰고 `console.warn` + 상태 메시지에 「과거 분배 형식 아님 N개」. 같은 이름·수정시각 규칙은 기존 그대로. 화면 메시지 `변곡점 과거 파일 읽는 중`에 그대로 포함.
- [ ] **Step 2:** 동기화 수집 필터에 `hist-db` 추가, `attend`처럼 data 그대로(cols 없음). `cdRenderFileHistory`에 `{key:'hist-db',label:'과거 분배 (변곡점 비교)',cls:'db',policy:'파일명 기준'}`.
- [ ] **Step 3:** `cdInfSrcDbRows`·`cdInfDbAll` 구현(위치: `cdInfAll` 옆).
- [ ] **Step 4:** 검증 — 로컬 http-server + playwright: 가짜 `hist-db` 파일·가짜 src db를 넣고 콘솔에서 `cdInfDbAll().length`가 기대값. 동기화 수집 함수 결과에 hist-db가 3열로 들어가는지 콘솔 확인.
- [ ] **Step 5:** 커밋 `feat(cancel): 일본어 취소율 과거 분배(월별 합본) 읽기·동기화`.

### Task 3: 화면 — 토글·표·그래프·경고

**Files:** Modify `wm_dash/index.html` — `cdRenderInflect`, `cdInfRenderPeriods`, `cdInfRenderPdAround`, `cdInfHead`, `cdInfCells`, `cdInfRenderChart`, `cdInfRenderPdChart`, `cdInfPdFromEvents`.

**Interfaces:**
- Consumes: `cdInfUnits`, `cdInfDbAll`, `stat.db`.
- Produces: 전역 `cdInfBasis`('dist' 기본, localStorage `cd_inf_basis`), `cdInfSetBasis(v)`.

- [ ] **Step 1:** 조작줄 제품 옆 `계약 기준 [분배 기준 | 발생 기준]`(cd-quick-btn 두 개, active 표시). `cdRenderInflect`·`cdInfPdFromEvents`의 `list`를 `cdInfUnits(cdInfDbAll(), 제품 계약, 제품, cdInfBasis).units`로. 안내문(cd-bk-cap)에 지금 기준 설명 한 줄.
- [ ] **Step 2:** `cdInfHead`: `최초 계약수` 자리 → `DB수 | 계약수 | 계약률 | 유지 계약률`(모두 rowspan 2). `cdInfCells(s, immature)`: DB수(0이면 `-`), 계약수, 계약률·유지 계약률(`cdInfRate`, null이면 `-`, immature면 뒤에 회색 `*`). 열 수가 3 늘어나므로 `7+CD_INF_NS.length*2` 쓰는 곳(colspan, `W`)을 `10+…`로, 증감 행·증감 표에 DB수 증감·계약률 %p·유지 계약률 %p 추가.
- [ ] **Step 3:** immature 판정: `cdInfBasis==='dist' && 기간 끝 ISO > dbMax−14일`. 구간·전후·월별·기간 표에 적용, 표 아래 설명 한 줄.
- [ ] **Step 4:** 경고(`cdInfWarn`): ① 분배 기준 `orphan>0` → 「DB에 안 붙은 계약 N건(IN·재콜·DB 없는 기간)은 분배 기준에서 빠집니다」 ② 계약은 있는데 DB가 0인 달 목록 ③ `srcFilesByType('db')`가 비었으면 「2025-11 이후 DB(공용 원본)가 없습니다」 ④ `hist-db` 0개면 「과거 분배 파일이 없습니다」. 조작줄 `과거 파일:`에 `분배 N개` 추가.
- [ ] **Step 5:** 그래프: 월별 = `계약률` 선(왼쪽 % 축, 보라 `#7c3aed`) 추가·막대 라벨 `최초 계약수`→`계약수`; 기간 = `계약률` 선 추가(왼쪽 % 축), `최초 계약수` 선 라벨 → `계약수`.
- [ ] **Step 6:** 검증 — 로컬 playwright로 두 기준 각각 스크린샷(변곡점·기간 서브탭), DB 0인 달 `-`, 캡쳐 버튼·엑셀 한 번씩.
- [ ] **Step 7:** 커밋 `feat(cancel): 일본어 취소율 DB수·계약률·유지 계약률 + 분배/발생 기준 토글`.

### Task 4: 실데이터 대조·문서

- [ ] **Step 1:** 사용자가 넣은 `과거 분배 (월별 합본)` 파일을 파이썬(openpyxl, `reset_dimensions`)으로 같은 규칙으로 세어 월별 일본어 신규 DB수 표를 만든다. 공용 원본 2025-11·12도 같은 방식.
- [ ] **Step 2:** 실제 사이트 데이터로(로컬 서버, 이 PC 프로필) 월별 표 DB수와 Step 1 대조 — 전 달 일치.
- [ ] **Step 3:** `wm_dash/CLAUDE.md` 「일본어 취소율 탭」 절에 데이터·기준·열 설명 추가.
- [ ] **Step 4:** 커밋, 사용자에게 push 승인 요청.
