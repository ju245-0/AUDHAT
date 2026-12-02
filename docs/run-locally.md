# 내 컴퓨터에서 서버와 함께 앱 실행하기 (연습용 계정)

PowerShell에서 프로젝트 폴더(`AUDHAT_web`)로 이동한 뒤 아래를 **순서대로** 실행해요. 한 번만 하면 되는 단계는 표시했어요.

## 처음 한 번 (또는 코드를 고친 뒤)

```powershell
npm.cmd install                  # 처음 한 번만
npm.cmd run build                # 화면(클라이언트)을 dist/ 에 만들어요
npm.cmd run server:build         # 서버를 dist-server/ 에 만들어요
npm.cmd run server:seed-dev      # 연습용 데이터베이스와 계정을 만들어요 (처음 한 번)
```

`server:seed-dev`가 끝나면 화면에 계정 목록이 나와요. 아래 표와 같아요.

## 서버 켜기

```powershell
npm.cmd run server:start-dev
```

브라우저에서 **http://localhost:3000/** 을 열어요. 서버가 `dist/`(만들어 둔 화면)를 직접 내려 주기 때문에 `npm.cmd run dev`는 켤 필요가 없어요.
(`npm.cmd run dev`의 5173 주소는 서버와 연결되지 않아서 로그인이 안 돼요. 서버와 함께 쓸 때는 항상 3000번을 쓰세요.)
멈추려면 PowerShell에서 `Ctrl+C`.

화면 코드(`src/`)를 고쳤다면 `npm.cmd run build`를 다시 하고 서버를 껐다 켜세요.

## 연습용 계정 (이 컴퓨터에서만 쓰는 값이에요)

| 역할 | 코드 | 아이디 | 비밀번호 |
|---|---|---|---|
| 관리자 | A-0001 | dev.admin | local-dev-pw-admin-2026 |
| 설계자 | D-0001 | dev.designer | local-dev-pw-designer-2026 |
| 상담가 | C-0001 | dev.counselor | local-dev-pw-counselor-2026 |
| 참가자 1 (합성 기록 있음) | S-0001 | dev.kid1 | local-dev-pw-kid1-2026 |
| 참가자 2 (기록 없음) | S-0002 | dev.kid2 | local-dev-pw-kid2-2026 |

- 참가자 1에게는 **지어낸(합성) 기록**이 4일치(하루 3개 활동) + 옛 기록 2개 들어 있어요. 결과 탭, 상담가 화면, 리포트에 내용이 보여요. 실제 참가자 자료가 아니에요.
- 참가자 2는 기록이 없어서 "기록 없음" 같은 빈 화면을 볼 수 있어요.
- 상담가는 두 참가자 모두에 연결되어 있어요.
- 가중치(점수 계산값)는 일부러 넣지 않았어요. 설계자로 로그인해서 직접 입력하기 전까지 점수 칸은 "가중치 미설정"으로 보이고, 반응 시간과 횟수 같은 원자료는 보여요.

## 다른 역할로 동시에 로그인하기

같은 브라우저 창에서는 한 번에 한 사람만 로그인돼요(쿠키 공유). 다른 역할을 함께 보려면:

- **시크릿(비공개) 창**을 열어요: Chrome/Edge는 `Ctrl+Shift+N`. 그 창에서 http://localhost:3000/ 으로 다른 계정에 로그인해요.
- 또는 다른 브라우저(예: Chrome과 Edge)를 써요.
- 같은 창에서 바꾸려면 오른쪽 아래(또는 화면 끝)의 "로그아웃"을 누르고 다시 로그인해요.

## 처음부터 다시 만들기 (초기화)

```powershell
npm.cmd run server:seed-dev -- --reset
```

`server/data/dev.sqlite` 파일만 지우고 새로 만들어요(다른 경로의 파일은 건드리지 않아요). 서버가 켜져 있으면 먼저 `Ctrl+C`로 끄세요. `server/data/`는 git에 올라가지 않아요.
`--reset` 없이 두 번째로 실행하면 "이미 계정이 있어요"라고 알려 주고 아무것도 바꾸지 않아요.

## 자주 만나는 문제

| 증상 | 해결 |
|---|---|
| `개발용 데이터베이스가 없어요` | `npm.cmd run server:seed-dev`를 먼저 실행해요. |
| `먼저 빌드하세요` | `npm.cmd run build`, `npm.cmd run server:build` 실행. |
| `EADDRINUSE` / 포트 3000 사용 중 | 이미 켜진 서버가 있어요. 그 창에서 `Ctrl+C` 하거나, 다른 포트로: `$env:PORT=3001; npm.cmd run server:start-dev` (그러면 주소도 3001). |
| 화면이 예전 그대로예요 | `npm.cmd run build` 후 서버를 다시 켜고 브라우저를 `Ctrl+F5`로 새로고침. |
| 로그인이 계속 안 돼요 | 5번 틀리면 15분 잠겨요. 기다리거나 `--reset`으로 초기화해요. 아이디는 소문자예요. |
| `Cannot find module 'node:sqlite'` 등 | Node 버전이 낮아요. Node 22.13 이상을 쓰세요(`node -v`로 확인). |
| 5173 주소에서 로그인이 안 돼요 | 정상이에요. 서버와 쓸 때는 http://localhost:3000/ 을 열어요. |

## 로컬에서 안 되거나 다른 점

- **마이크(음성 인식)**: 브라우저는 `localhost`에서는 마이크를 허용하지만, 같은 네트워크의 다른 기기에서 `http://내컴퓨터IP:3000`으로 열면 `https`가 아니어서 마이크가 막혀요. 음성 활동은 이 컴퓨터의 `localhost`에서만 시험하세요. 음성 인식은 브라우저 지원(보통 Chrome/Edge)이 필요해요.
- 서버는 `127.0.0.1`에만 열려서 같은 네트워크의 다른 기기에서는 접속되지 않아요(의도한 동작).
- 로컬에서는 쿠키의 `secure` 표시가 꺼져 있어서 `http`에서도 로그인돼요(운영에서는 `https`와 `NODE_ENV=production`).
- 이 연습용 명령(`server:seed-dev`, `server:start-dev`)과 고정 비밀번호는 운영용 서버 빌드(`dist-server/`)에 들어가지 않아요. `NODE_ENV=production`에서는 실행을 거부해요.
