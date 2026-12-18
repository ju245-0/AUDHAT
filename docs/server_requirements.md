# 서버 호스팅 조사 (읽기 전용 조사 결과)

조사 방법: 저장소의 코드와 문서를 읽고, 폴더 크기를 재고, 이 컴퓨터의 시험용 DB에서 **기록 크기(바이트 수)만** 집계했어요(내용은 읽지 않았어요). 서버를 켜거나 외부에 요청을 보내지 않았어요. 환경변수는 **이름만** 적었어요.
표기: **확인함** = 코드·파일에서 직접 읽음, **추정** = 계산이나 일반 지식에서 나온 값, **확인 못 함** = 이번에 알아내지 못함.

## 0. 한 줄 요약

- 앱은 정적 파일(빌드 결과)이고, 서버는 Node 서버 한 개와 SQLite 파일 한 개예요. 서버 렌더링은 없어요.
- **음성 인식(STT)은 참가자 브라우저 안에서 로컬로 돌아요(가). 서버에서도 외부 회사에서도 돌지 않아요.** 원본 음성은 앱 코드가 받지 않고, 인식된 글자와 시각만 저장돼요.
- 앱이 실행 중에 부르는 외부 서비스(CDN·폰트·분석·TTS)는 코드에서 찾지 못했어요.
- 14일 한 사람의 기록은 약 2MB(추정), 10명이면 약 20MB예요. 큰 것은 정적 음원 약 60MB예요.
- 서버를 따로 둔다면 1 vCPU / 1GB 메모리 정도로 충분해 보여요(추정). 단, HTTPS와 같은 도메인에서 앱과 API를 함께 내보내야 해요.

## 1. 구조

### 1-1. 프런트엔드
- 순수 JavaScript(프레임워크 없음) + Vite 빌드. `package.json`: 개발 의존성은 vite, vitest, jsdom, playwright, fake-indexeddb뿐이에요(확인함).
- 빌드 결과(`dist/`): `index.html` 1개, `assets/` 안의 JS 1개와 CSS 1개, `audio/`(음원). **전부 정적 파일**이에요. 서버 렌더링 필요 없음(확인함). 크기: `dist` 전체 61MB(대부분 음원).
- 화면 글꼴은 `Gowun Dodum`을 먼저 적었지만 글꼴 파일을 불러오는 코드(`@font-face`, 외부 링크)는 없어서, 그 글꼴이 설치돼 있지 않으면 `Malgun Gothic` 등 기기 글꼴로 대신 나와요(확인함, `src/style.css:8`).

### 1-2. 백엔드
- 있어요(확인함). Node.js(`engines`: 22.13 이상, 배포 문서 권장 24) + Fastify 5 + 내장 `node:sqlite`(SQLite 파일 1개). 프런트 정적 파일도 같은 서버가 내보내요(`@fastify/static`).
- 실행: `npm run server:build` 뒤 `npm run server:start`(= `node dist-server/index.js`). 필요한 환경변수 이름: `AUDHAT_TOKEN_PEPPER`(필수, 32자 이상), `AUDHAT_DB_PATH`, `TRUST_PROXY`, `PORT`, `HOST`, `AUDHAT_ORIGIN`, `AUDHAT_HSTS`, `AUDHAT_STATIC_DIR`, `LOG_LEVEL`, `AUDHAT_BACKUP_DIR`, `NODE_ENV`. 자세한 설명은 `docs/deploy.md`.
- 서버 DB 표: 계정, 역할, 보호자 연결, 초대 코드, 세션, 전문가–내담자 연결, 설정 버전, **기록(`records`)**, 상담가 메모, 감사 기록, 프로필, 상담 기록, 개별 설계 표(`server/db.js`).
- 이 컴퓨터의 환경은 Node 26.13.1이에요(확인함). 배포 서버에서 어떤 버전을 쓸지는 확인 못 함.

### 1-3. 지금 어디에서 실행되는가
- 이 컴퓨터(로컬)에서 개발용·시험용으로 실행해요. 시험용 DB 파일이 저장소 밖의 로컬 폴더에 있어요(확인함, 경로는 공개 문서라 적지 않음).
- **외부 호스팅에 배포된 흔적은 저장소에서 찾지 못했어요**(배포 설정 파일, CI 파일 등 확인 못 함). 운영 서버 위치: 확인 못 함.
- 서버 응답에 `Strict-Transport-Security`를 `AUDHAT_HSTS=1`일 때 보내고, 쿠키는 개발 모드가 아니면 항상 `Secure`예요. 그래서 운영은 HTTPS가 전제예요(확인함).

## 2. 음성 처리 경로 (가장 중요)

### 2-1. 경로 (파일·함수 단위)
1. 음성을 쓰는 활동은 3개예요: 받아 말하기, 기억하고 답변하기, 소음 속 듣기. 나머지 5개는 키 입력이에요(`src/config/inputMethod.json`의 설명).
2. 활동은 `src/activities/answerCapture.js:58`의 `speech.createRecognizer(mode, …)`로 인식기를 받고, 끝에 `recognizer.finish()`(같은 파일 89행)로 **글자 결과**를 받아요.
3. 인식기는 `src/speech/webSpeech.js`의 `createWebSpeechRecognizer`예요. 브라우저의 **Web Speech API**(`SpeechRecognition` / `webkitSpeechRecognition`)를 부르고, 반드시 `rec.processLocally = true`로 시작해요(같은 파일 `start()` 안). 언어는 `ko-KR`.
4. 어떤 방식으로 답할지는 `src/speech/index.js`의 `chooseInput()`이 정해요. 이 브라우저에서 기기 안 인식을 못 쓰면 **키보드로 바꾸고, 클라우드 인식으로 넘어가지 않아요**(`checkOnDeviceAvailability()`가 `SpeechRecognition.available({langs, processLocally:true})`로 확인; 이 함수가 없는 브라우저는 "확인 불가 = 키보드").
5. 앱 코드는 마이크를 직접 열지 않아요. `getUserMedia`, `MediaRecorder`, Web Audio의 마이크 입력(`createMediaStreamSource` 등)은 `src/` 어디에도 쓰이지 않아요(확인함: 검색 결과 `src/` 안에 호출 없음). 마이크는 브라우저의 음성 인식 기능이 스스로 열어요.

### 2-2. STT가 도는 곳
- **(가) 브라우저 안에서 로컬.** 확인함. (나) 우리 서버: 아니에요. 서버 코드(`server/`)에는 음성·STT 코드가 없어요. (다) 외부 회사 API: 아니에요. 코드에서 STT 회사 호출, 키 이름을 찾지 못했어요.
- 브라우저 내장 Web Speech API를 **쓰지만 `processLocally = true`(기기 안 처리)만** 써요. 언어 팩이 없으면 설치 버튼을 보여 주고(`installLanguagePack`), 쓸 수 없으면 키보드예요.
- 한계: 기기 안 처리(`processLocally`)가 브라우저 안에서 실제로 외부로 안 나가는지는 **브라우저 구현에 달려 있어요.** 브라우저가 이 값을 지켜 주는지 앱이 확인할 수는 없어요(확인 못 함). 어떤 브라우저·버전에서 `available()`이 `available`로 나오는지도 확인 못 함(실제 브라우저에서 시험하지 않음).
- `legacy_python/`(웹으로 옮기기 전 앱)은 `QWEN_API_KEY`라는 키 이름으로 외부 STT 서비스를 불렀어요(확인함: `legacy_python/core/runtime_env.py`). **웹 앱(`src/`, `server/`, `tools/`)에는 이 이름이 없어요.**

### 2-3. 원본 음성이 남는 경로
- 앱 코드에는 없어요. `tools/checkPrivacy.mjs`가 소스를 검사해서 `MediaRecorder`, 마이크 입력 연결, `src/speech` 안의 `Blob/File` 생성과 네트워크 호출, `processLocally`가 `true`가 아닌 경우를 찾으면 실패시켜요(확인함).
- 저장되는 것: 인식된 **글자**(후보 여러 개와 신뢰도), 이벤트 시각(approximate), 인식기 정보(`engine: web-speech-api`, `onDevice: true`, `lang`)뿐이에요(`webSpeech.js`의 `result()`).
- 브라우저 자체가 인식 중에 음성을 임시로 메모리에 두는 것은 앱이 볼 수 없어요(확인 못 함).

## 3. 외부 통신 목록

### 3-1. 앱이 실행 중에 보내는 요청

| 서비스 | 보내는 데이터 | 회사 | 호출 위치 |
|---|---|---|---|
| 자체 서버 API(`/auth`, `/me`, `/records`, `/my/…`, `/settings/…` 등) | 로그인, 기록(최종 기록), 설정, 계정 관리 | 자체 | 브라우저 → 같은 출처의 서버. `src/storage/serverApi.js`의 `fetch` 한 곳(확인함: CLAUDE.md 규칙과 `tests/storage/boundary.test.js`) |
| 정적 음원·`manifest.web.json` | 없음(파일 요청) | 자체 | `src/audio/loader.js`: 같은 출처 경로만 허용, 다른 사이트 주소는 거부(확인함) |
| 음성 인식(Web Speech API, `processLocally`) | 앱이 보내는 것 없음 | 브라우저 제공 회사 | 브라우저 내부(앱은 요청을 만들지 않음) |

- 폰트·분석 도구·CDN·추적 스크립트: `index.html`에는 `<script type="module" src="/src/main.js">` 하나뿐이고 외부 링크 없음(확인함). 소스 검색에서 외부 `http(s)://` 주소는 SVG 이름공간(`http://www.w3.org/2000/svg`, 요청 아님)뿐이었어요.
- 서버가 내보내는 `Content-Security-Policy`가 `default-src 'self'`, `connect-src 'self'`, `script-src 'self'`라서 같은 출처 밖으로의 요청은 브라우저가 막아요(확인함, `server/app.js:15`).
- 서버가 밖으로 보내는 요청: 서버 코드(`server/`)에서 `fetch`·외부 `http` 호출을 찾지 못했어요(확인함, 검색 결과 없음). 이메일 발송 등도 없어요.

### 3-2. 개발 때만 쓰는 외부 호출(실행 중 아님)
| 서비스 | 보내는 데이터 | 회사 | 위치 |
|---|---|---|---|
| edge-tts(음원 생성) | 고정 안내·자극 문장(`tools/audio/ttsTexts.json`), 참가자 데이터 없음 | 이름은 코드에 "edge-tts"만 있고 운영 회사는 확인 못 함 | `tools/audio/generate_tts.py`(개발자가 손으로 실행) |

### 3-3. 자극 음성(TTS 결과)
- **미리 만들어 둔 정적 파일**이에요(확인함). 실행 중에 생성하지 않아요. `public/audio/<활동>/` 아래 mp3 451개·wav 153개와 `manifest.web.json` 9개. 앱은 파일 크기와 sha256을 manifest와 대조한 뒤 재생해요(`loader.js`).

## 4. 데이터

### 4-1. 세션 한 번의 기록 구조 (예시, 값은 모두 가짜)
기록 하나는 JSON이고, 서버 `records` 표에는 `raw` 열에 통째로 들어가요. 키 이름은 코드와 시험용 DB에서 확인했고 값은 지어 낸 것이에요.

```json
{
  "id": "rec-S-EXAMPLE-1",
  "userId": "x",
  "activityId": "instruction_key",
  "sessionId": "S-EXAMPLE-1",
  "kind": "session",
  "mode": "regular",
  "recordedAt": "2026-01-01T10:00:00.000Z",
  "completedTrials": 12,
  "data": {
    "status": "completed",
    "sessionSeed": 123456,
    "raw": [
      { "type": "trial", "trialId": "b1t0", "practice": false, "dsl": "예시", "clipId": "cb_F1_F1", "clauseEndMs": [1200], "endMs": 7000 },
      { "type": "press", "trialId": "b1t0", "key": "t", "timeStamp": 2500.5 }
    ],
    "presented": [ { "trialId": "b1t0", "role": "instruction", "clipId": "cb_F1_F1", "sha256": "…", "scheduledMs": 1000, "onsetPerfMs": 1002.3 } ],
    "units": [ { "id": "b1t0:k0", "tags": ["COR"], "measures": { "rt_ms": 430 }, "attrs": { "trialId": "b1t0" } } ],
    "settings": { },
    "eventLog": "v1",
    "flow": { "dailySessionId": "D-EXAMPLE", "order": 1 }
  }
}
```
- 하루 흐름 기록(`kind: "flow"`, `activityId: "daily_flow"`)은 따로 있어요(날짜, 오늘 계획, 완료 상태; 약 1.2KB).
- 진행 중 기록(`status: in_progress`)은 이 기기에만 있고 서버로 올리지 않아요(확인함, CLAUDE.md §6).
- 이름·로그인 아이디는 기록에 넣지 않아요(불변 계정 코드만).

### 4-2. 크기 (추정)
- **측정값**: 이 컴퓨터의 시험용 DB에서 기록 크기를 쟀어요. 표본이 활동당 1개뿐이라 대표값이라고 할 수 없어요.
  - 목소리 반응하기 약 32KB, 지시키 누르기 약 30KB, 청기백기 약 52KB, 하루 흐름 기록 약 1.2KB(3개 평균).
  - 나머지 5개 활동의 크기: 확인 못 함(표본 없음).
- **세션 1개**: 약 30~50KB(위 표본 범위), 평균 약 40KB로 가정.
- **14일 한 사람**(추정): 내장 기본 일정이 1일차 = 활동 전부(8개), 이후 날은 일정이 덮지 않으면 임시 목록 3개(`src/config/defaultDaySchedule.json`, `dailyActivities.json`). 설계자 설정이 있으면 달라질 수 있어요.
  - 1일차 8개 × 40KB ≈ 320KB, 2~14일 13일 × 3개 × 40KB ≈ 1.56MB, 하루 흐름 기록 14 × 1.2KB ≈ 17KB → **약 1.9MB**(약 2MB).
  - 활동이 하루 8개로 늘면 14일 약 4.5MB로 위쪽 한계가 돼요.
- **10명 × 14일**: 약 20MB(위쪽 한계 약 45MB). SQLite 오버헤드와 계정·설정·감사 기록은 이보다 훨씬 작아요(확인 못 함, 시험용 DB 전체가 약 245KB이고 기록 6개).

### 4-3. 로그인·계정·개인화 배정이 있는 곳
- **로그인·계정: 서버**(`server/app.js`, `services.js`, `security.js`). 비밀번호는 scrypt 해시, 세션은 쿠키. 계정은 불변 코드(A-/E-/C-/CG-), 로그인 아이디는 기록에 넣지 않아요. 로그인 시도는 IP당 10분에 30회로 제한(`ipLimit`)(확인함).
- **개인화 배정 계산: 프런트엔드(브라우저)**(`src/designer/allocation.js` 순수 계산, `src/modes/personalization.js`, `src/main.js`에서 연결). 서버는 설정 문서와 개별 설계(`GET /my/plan`)만 내려 주고 계산하지 않아요. 결과 스냅샷은 하루 기록(`data.allocation`)에 들어가 서버로 올라가요.
- **점수 계산**: 저장하지 않고 원자료에서 브라우저가 그때그때 계산해요(CLAUDE.md §5). 서버에도 계산 코드(`server/services.js`의 `recordsOf`/`resultsOf`)가 있지만 앱이 그 경로(`GET /subjects/:code/records`)를 부르지는 않아요(이전 조사 결과, 이번에 다시 확인하지는 않음).
- 기록은 먼저 이 기기(IndexedDB)에 저장하고, 최종 기록만 서버로 올려요(local-first). 서버가 잠시 없어도 활동은 가능하지만 로그인은 서버가 필요해요.

### 4-4. 정적 음원 용량 (확인함)
- `public/audio` 합계 **약 60MB**(파일 613개: mp3 451, wav 153, json 9). `dist/audio`도 같은 내용이라 `dist` 전체 61MB.
- 큰 폴더: `cheonggi_baekgi`(지시키 누르기) 약 46MB(wav 153개, 파일당 약 350KB), `demo` 약 7MB, `flow` 약 2.4MB, `voice_reaction` 약 1.8MB, `listening_in_noise` 약 1.7MB, 나머지 각 1MB 안팎 이하.
- 서버는 `/assets/` 밖의 모든 응답에 `Cache-Control: no-store`를 붙여요(`server/app.js:36`, 확인함). 그래서 음원도 브라우저가 캐시하지 않을 수 있어요. 실제 응답 헤더는 서버를 켜 보지 않아 확인 못 함. 활동마다 필요한 클립만 요청하는지, 한꺼번에 받는지도 확인 못 함.

## 5. 서버 요구사항 초안 (참가자 10명, 14일)

### 5-1. 요청 수·저장·동시 접속 (추정)
- **요청 수**: 하루에 한 사람이 보내는 API 요청은 로그인·설정·기록 읽기 몇 번과 최종 기록 업로드(활동 수 + 하루 흐름 1)예요. 1일차 약 10~15개, 이후 약 5~8개 → 14일 한 사람 약 100~130개, 10명 약 1,000~1,300개. 하루 평균 100개 안팎이라 부하는 거의 없어요.
- **음원 요청**: 활동 시작 때 클립 파일을 요청해요. 한 번에 받으면 최대 약 60MB, 캐시가 없으면 접속할 때마다 반복돼요. 10명이 14일 동안 하루 한 번씩 받는 최악의 경우 약 8.4GB(= 60MB × 10 × 14)이고, 캐시가 되면 훨씬 줄어요. **트래픽(전송량)이 서버 사양보다 비용에 더 큰 영향**을 줘요.
- **저장 용량**: 데이터베이스 약 20~50MB, 음원과 앱 파일 약 61MB, 백업 몇 개와 로그를 합쳐 디스크 2GB면 넉넉해요.
- **동시 접속**: 최대 10명(대개 한두 명). Node 한 프로세스와 SQLite 한 파일로 충분해요. SQLite는 한 서버에서만 쓰는 구조예요(여러 서버 대수로 늘리기는 어려워요).
- **최소 사양(추정)**: 1 vCPU, 메모리 1GB(512MB도 가능해 보이나 확인 못 함), 디스크 SSD 2GB 이상.

### 5-2. 도메인·인증서
- 마이크(Web Speech)는 **HTTPS에서만** 동작해요(`docs/deploy.md`에 적힘, 브라우저 규칙). 개발 때의 `localhost`는 예외로 허용되지만 운영은 도메인 + 유효한 인증서가 필요해요.
- 필요한 것: 도메인 1개(하위 도메인 가능), 신뢰되는 인증서(예: Let's Encrypt 같은 무료 인증서 가능), 80→443 이동, 인증서 자동 갱신. 인증서는 서버 앞의 프록시(nginx 등)나 호스팅이 끝내고 Node는 HTTP로 뒤에 두는 구성을 문서가 권장해요(`TRUST_PROXY=1`, `AUDHAT_HSTS=1`).
- **앱과 API는 같은 도메인(같은 출처)이어야 해요**: 쿠키 `SameSite=Strict`, CORS 없음, Origin 검사 때문이에요. 정적 파일만 다른 도메인 호스팅(예: 정적 페이지 서비스)에 따로 올리면 로그인과 업로드가 동작하지 않아요(확인함, `docs/deploy.md` §5).
- 도메인 주소를 정하면 `AUDHAT_ORIGIN`은 같은 출처면 비워 둬도 돼요(확인함).

### 5-3. STT를 서버에서 돌려야 할 경우 (현재는 필요 없음, 아래는 일반 지식에 따른 추정)
- 지금 구조(브라우저 로컬 인식)에서는 서버 STT가 필요 없어요. 브라우저가 기기 안 한국어 인식을 못 쓰면 키보드로 대체돼요.
- 만약 서버 STT(예: 공개 모델 Whisper 계열)로 바꾼다면 **음성을 서버로 올려야 하므로** 지금의 "음성을 저장·전송하지 않는다"는 원칙(`CLAUDE.md` §1, `tools/checkPrivacy.mjs`)과 충돌해요. 코드와 규칙, 동의 절차를 바꿔야 해요. 이 부분은 설계자 결정이 필요해요.
- 기술적으로만 추정하면(최대 20초 짜리 짧은 답변, 동시 최대 몇 명):
  - CPU만: 4 vCPU, 메모리 8GB 이상에서 작은(small) 모델이 답변 1개당 수 초~수십 초(요청 처리 대기 허용 시).
  - GPU: 8~16GB 메모리 GPU 1개면 중간·큰 모델도 실시간에 가깝게 처리(동시 10명 이내).
  - 이 수치는 이 프로젝트에서 측정한 값이 아니라 일반적인 추정이에요.

### 5-4. 어느 클라우드로 옮겨도 코드를 크게 바꾸지 않으려면
서버를 Node 22.13 이상이 돌아가는 일반 리눅스 가상 머신 한 대, 또는 같은 이미지를 컨테이너 하나로 만들어서 `npm ci` → `npm run build` → `npm run server:build` → `npm run server:start`만 하게 두면 어느 클라우드(국내외 VPS, 클라우드 VM, 컨테이너 서비스)로 옮겨도 코드는 그대로예요. 설정은 전부 환경변수(`AUDHAT_TOKEN_PEPPER`, `AUDHAT_DB_PATH`, `PORT`, `HOST`, `TRUST_PROXY`, `AUDHAT_HSTS`, `AUDHAT_STATIC_DIR`)로만 주고, 비밀 값은 그 클라우드의 비밀 저장소에 두세요(펩퍼는 바꾸면 모든 세션과 업로드 해시가 깨지므로 한 번 정해 보관, `docs/deploy.md` §3). SQLite 파일은 **지속되는 디스크**(컨테이너면 볼륨)에 두고 `npm run server:backup`을 주기적으로 돌려 다른 곳에 사본을 두세요. 앞단에 HTTPS를 끝내는 프록시나 로드밸런서를 두고 모든 경로를 그대로 Node로 넘기면 앱과 API가 같은 출처로 유지돼요. 서버를 여러 대로 늘리거나 서버리스(요청마다 새로 뜨는 방식)로 올리는 것은 SQLite 파일 한 개 구조와 맞지 않아서 지금 코드로는 권장하지 않아요(여러 대가 필요해지면 DB를 바꾸는 작업이 따로 필요해요).

## 6. 확인 못 한 것 (정리)
- 운영 서버가 지금 어디에 있는지, 배포 설정·CI 파일 유무.
- 브라우저 어떤 버전에서 기기 안 한국어 인식이 실제로 켜지는지(실제 브라우저로 시험하지 않음), 브라우저 내부가 인식 중 음성을 어떻게 다루는지.
- 음원이 활동별 필요한 것만 요청되는지, 실제 응답 캐시 헤더(서버를 켜 보지 않음).
- 나머지 5개 활동의 기록 1개당 크기(표본 없음), 음성 활동의 실제 기록 크기.
- 위 5장의 요청 수·트래픽·사양은 계산과 일반 지식에 따른 추정이고 부하 시험은 하지 않았어요.
- edge-tts 서비스의 운영 회사 이름.
