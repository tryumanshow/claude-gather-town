# 프로덕션 아키텍처 전환 계획

- 설계 문서: https://claude.ai/artifact/8B2gwJhYDPBm9QNTPbzWvr
- 작업 위치: worktree `~/claude-gather-town-prod`, 브랜치 `arch/production` (main 의 미커밋 변경은 건드리지 않음)

## 진행 방식 (핑퐁 루프)

- 단계마다 아래 순서를 반복한다.
  1. 설계 문서의 해당 원칙·섹션을 다시 읽는다.
  2. 코드를 구현한다.
  3. 검증한다 (typecheck, 테스트, 해당 원칙 위반 grep).
  4. 설계와 코드가 어긋나면 둘 중 틀린 쪽을 고친다. 문서를 고칠 때는 이유를 이 파일 Review 에 남긴다.
  5. 단계 단위로 커밋한다.

## 전략

- strangler 방식: 새 패키지(`core`, `desktop`)를 옆에 세우고, 기존 `server` 는 마지막 단계에서 제거한다.
- 재사용: `shared` 타입 일부, `EventMapper` 변환 로직, 클라이언트 Phaser 에셋 생성기, 페르소나 md.

## 단계

- [x] P0. 즉시 차단 (원칙 1 임시 조치)
  - [x] 서버 `127.0.0.1` 바인딩 + WebSocket Origin 허용 목록 (실행 토큰은 제외, Review 참고)
  - [x] FileHandler 경로 검사를 `path.relative` + realpath 기반으로 교체
  - [x] vitest 도입, CI 에 test 단계 추가 (P1 에서 앞당김)
  - 검증: 단위 테스트 9건, 실서버에서 바인딩·Origin 거부·LAN 접속 거부 확인
- [x] P1. 프로토콜
  - [x] vitest 도입, CI 에 test 단계 추가 (P0 에서 완료)
  - [x] `packages/protocol`: zod strict 스키마로 커맨드 5종·이벤트 11종 정의 (`runId`, `seq`, `schemaVersion`, `commandId`)
  - 검증: 계약 테스트 9건 (버전 불일치, 표현 필드 혼입, seq/시각 형식, 커맨드 검증)
- [x] P2. 코어 (hexagonal) + 이벤트 스토어 (원칙 4, 7, 8)
  - [x] `packages/core`: domain(권한 정책, 도구 요약), application(RunService, CommandHandler), ports
  - [x] `node:sqlite` append-only EventStore + migration + UPDATE/DELETE 차단 트리거
  - [x] fake `ReplayRuntime` (녹화 스크립트 재생, 실제 gate 통과)
  - [x] 권한 정책 엔진 (선언형 규칙 9개, 모든 판정을 `permission_decided` 로 기록)
  - [x] 예산·타임아웃·취소, 취소 시 열린 확인 요청 즉시 종료
  - [x] 의존 방향 lint (dependency-cruiser), CI 연결
  - 검증: 테스트 37건, lint 실제 트리 통과 + 주입한 위반 4건 모두 검출
- [x] P3. Claude Agent SDK 어댑터 + worktree 격리 (원칙 6, 11)
  - [x] `SdkEventMapper` 로 SDK 메시지 → 런타임 이벤트 변환, SDK 타입은 어댑터 밖으로 안 나감
  - [x] PreToolUse 훅 게이트 (읽기 도구 포함 모든 도구), `canUseTool` 은 보조 경로
  - [x] `GitWorkspaces`: worktree 생성, merge/discard, 충돌·pre-commit 거부 시 worktree 보존
  - [x] `resolveWorkspace` (merge_run), `recoverInterrupted` (비정상 종료 run 마감)
  - [x] 인증: API 키 / Bedrock / Vertex 만, 앱 전용 `CLAUDE_CONFIG_DIR`, env 허용 목록, `settingSources: []`
  - 검증: 테스트 74건 (실제 git 7건 포함). SDK smoke 는 API 키가 없어 skip
- [x] P4. Electron 셸 (원칙 1, 3, 10)
  - [x] `packages/desktop`: main / preload(contextBridge) / 샌드박스 renderer, 네트워크 포트 없음
  - [x] Agent host (run 1개당 utilityProcess 1개), PTY host (node-pty) 를 utilityProcess 로 분리
  - [x] userData 에 SQLite 이벤트 저장소·worktree·앱 전용 Claude config, 재시작 시 `recoverInterrupted`
  - [x] safeStorage 자격 증명 저장 (키체인 없으면 거부, renderer 엔 종류만)
  - [x] IPC 발신 프레임 검증, CSP, 내비게이션·새 창·webview·권한 요청 차단
  - [x] Playwright Electron E2E 8건 (replay 런타임) + 포트 0개 검증은 Playwright 없이 직접 실행
  - 남은 것: renderer 는 아직 placeholder. 게임 클라이언트 이전은 P5
- [x] P5. 클라이언트 투영 (원칙 2, 4)
  - [x] `world/worldState.ts`: 이벤트 → WorldState 순수 reducer (중복·재생 무시, seq 기반)
  - [x] `world/sceneModel.ts`: WorldState → 캐릭터 배치·상태·말풍선 순수 함수, 스냅샷 테스트
  - [x] `world/store.ts`: 구독 먼저 → `list_runs` 로 과거 run 복원, seq 빈칸이면 `sync_events`
  - [x] 캐릭터 = 실제 에이전트 1:1 (lead + 서브에이전트). 페르소나는 외형·자리 데이터
  - [x] WorldScene 은 모델과의 차이만 애니메이션. meeting/roster/envelope/가짜 task·질문·속도 UI 삭제
  - [x] UIScene, ws-client, three.js, monaco, CDN 폰트, 인라인 스크립트 삭제 (CSP 통과)
  - [x] `start_run` 도 사용자가 고른 워크스페이스만 허용 (main 에서 검사)
  - [x] 계약 타입(`GatherApi`, `CommandResult`, `ModelAuth`, `AuthStatus`)을 protocol 로 이동
  - 남은 것: 서버 쪽 Brain·대사 풀·calcWalkDelay 는 앱이 더 이상 실행하지 않음. 파일 삭제는 P6 (서버 통째로)
- [x] P6. 옛 코드 삭제 + 배포
  - [x] `packages/server`, `packages/shared`, `test-tc.ts`, `TEST_CASES.md`, 배경 이미지 삭제. 클라이언트가 쓰던 맵·페르소나 데이터는 client 로 이동
  - [x] 서버를 거쳐 끌어 쓰던 의존성(`@types/node`, `vitest`, `esbuild`)을 각 패키지에 직접 선언, 죽은 `rebuild-native` 스크립트 삭제
  - [x] Claude Code CLI 를 앱 자신의 Electron 바이너리로 실행 (사용자 Node 불필요), 패키징 시 asar 밖 cli.js 사용
  - [x] electron-builder: asarUnpack, fuse, Electron 버전 고정, ad-hoc 재서명
  - [x] CI: 4패키지 tsc, `npm audit --omit=dev`, OS 3개 패키징 + 패키징된 바이너리로 CLI 실행
  - [x] README / ARCHITECTURE 재작성 (규칙마다 지키는 테스트 표시)
  - [ ] 보류: 코드 서명·공증·자동 업데이트 (인증서 필요), 크래시 리포트 (엔드포인트·opt-in 결정 필요)

### P0

- 결과
  - `lsof`: `TCP 127.0.0.1:3001 (LISTEN)` 하나만 존재
  - Origin `http://localhost:5173` → 연결, `https://evil.example` → 401, Origin 없음 → 연결
  - LAN IP:3001 → connection refused
  - 경로 가드: 접두사가 같은 형제 디렉토리, `..` 우회, 밖을 가리키는 심링크 모두 거부
- 계획 변경: 실행 토큰 제외
  - LAN 은 바인딩으로, 브라우저 하이재킹은 Origin 검사로 막힘
  - 같은 PC 의 로컬 프로세스는 이미 사용자 권한이라 토큰이 지키는 것이 없음
  - 포트 자체는 P4 에서 제거
- 남은 구멍 (P4 에서 해소): 허용된 Origin 의 페이지는 여전히 `terminal:spawn` 으로 셸을 얻는다. P0 은 외부 공격 경로만 막는다.

### P1

- 결과: 이벤트 11종, 커맨드 5종. 루트 `npm test` 가 전 워크스페이스 테스트를 돌린다.
- 설계 문서 수정
  - 이벤트 목록: `file_edited` 를 `tool_used.filePath` 로 흡수, `agent_message`·`tool_result`·`usage_updated` 추가. 같은 사실을 두 이벤트로 기록하면 projection 의 기준이 모호해짐.
  - 커맨드: `SelectWorkspace` 제거 (`start_run` 이 workspacePath 를 싣는다), 재동기화용 `sync_events` 추가.
  - 스키마 strict: 표현용 필드가 이벤트에 섞이면 조용히 버리지 않고 거부한다.
- 아직 기존 `shared` 프로토콜과 공존한다. 교체는 P4~P5.

### P2

- 결과: 코어 테스트 37건 (정책 15, RunService 12, 어댑터 6, CommandHandler 4). 전체 55건.
- 구현 중 발견한 결함
  - 확인 요청 대기 중 취소하면 교착: 런타임이 gate 에서 기다리느라 abort 를 못 봄 → 실패 처리 시 열린 요청을 즉시 거부(`run_ended`)
  - 테스트 fake 의 경로 판정이 `..` 를 통과시킴 → `path.resolve` 로 교체
  - depcruise 가 실제로는 크래시했는데 파이프 때문에 exit 0 으로 보였음 → 형제 패키지 미추적 설정, 위반 주입으로 검출 확인
  - `npx depcruise` 가 미설치 상태에서 레지스트리의 동명 placeholder 패키지를 받아 실행함 → 앞으로 `npx --no-install` 만 사용
- 설계 문서 수정
  - 권한 표를 실제 규칙 9개(순서, id, 판정)로 교체. worktree 밖 읽기를 '확인'으로 강화 (비밀 파일 유출 방지)
  - 데이터 섹션: `node:sqlite` 선택 이유, 트리거로 append-only 강제, 저장 전 재검증
  - `permission_decided.decidedBy` 에 `run_ended` 추가
- 남은 것: `fsPath.ts` 와 서버의 `pathGuard.ts` 중복. 서버는 P6 에서 제거되므로 그때 해소.

### P3

- 결과: 코어 56건 + skip 1건(smoke), 전체 74건. 의존 방향 lint 통과.
- SDK 를 읽고 바꾼 설계
  - `canUseTool` 은 Claude Code 가 자동 허용하는 읽기 도구에서 호출되지 않음 → 게이트를 PreToolUse 훅으로 옮김 (원칙 7)
  - SDK 는 기본적으로 `~/.claude` 설정·로그인을 읽음 → `settingSources: []` + 앱 전용 config dir + env 허용 목록 (원칙 11)
  - 예산 이중화: SDK `maxBudgetUsd`/`maxTurns` → `RuntimeLimitError` → `run_failed(budget)`
- 구현 중 발견
  - worktree 는 원본 레포의 hooks 를 공유 → pre-commit 이 에이전트 변경을 거부하면 merge 가 예외로 터졌음 → `conflict` 로 처리하고 worktree 보존
  - "고아 worktree 정리" 는 잘못된 요구였음: 재시작 후에도 사용자가 그 작업을 merge 하고 싶을 수 있음 → worktree 는 남기고 run 만 `run_failed` 로 마감
- 설계 문서 수정: worktree 절차 5단계, 비용 상한 이중화, PreToolUse 게이트, 런타임 격리 절, 이벤트 12종(`workspace_resolved`)
- 미검증 가정 (smoke 로 확인 필요): 훅 입력의 `agent_id` 가 SDK `task_started.task_id` 와 같다. 다르면 서브에이전트의 권한 요청이 lead 로 귀속된다(판정 자체는 정상).

### P4

- 결과: 단위 79건(+smoke skip 1), E2E 8건, tsc 통과. CI 를 Node 24 로 맞추고 macOS E2E job 추가.
- 구현 중 발견
  - Playwright 가 Electron 에 `--inspect=0 --remote-debugging-port=0` 을 넣어서 처음 포트 검사가 실패함 → 직접 spawn 한 앱으로 포트 0 확인, Playwright 쪽은 utility host 만 검사
  - Playwright 는 기본으로 `--no-sandbox` 도 넣음 → 그대로였다면 샌드박스 없는 renderer 를 테스트하고 있었음. `chromiumSandbox: true` 로 고침
  - node-pty 1.1.0 tarball 의 `spawn-helper` 에 실행 권한이 없음 (이 머신은 install script 도 막혀 있음) → build 가 chmod
  - Agent SDK 를 esbuild 번들에 넣으면 CLI 경로를 못 찾음 → external
  - 기존 CI 는 Node 20/22 였는데 `node:sqlite` 와 실제 런타임(Electron 45 = Node 24) 에 안 맞음
- 설계 문서 수정: "IPC 경계", "검증 방법의 함정" 절 추가
- 미검증: Windows/Linux 실기기, 코드 서명. 실제 SDK 경로는 여전히 API 키가 없어 smoke 미실행

### P5

- 결과: client 15, core 58(+skip 1), desktop 5, E2E 11 전부 통과. E2E 에 UI 클릭 흐름(자격 증명 → 워크스페이스 → write run → 권한 다이얼로그 → merge) 추가
- 구현 중 발견
  - `start_run` 이 renderer 가 준 아무 경로나 받았음 → 터미널과 같은 "고른 폴더만" 규칙을 main 에 추가
  - `runIds()` 가 `run_id` 정렬이라 UUID 에선 순서가 무작위였음 → rowid(기록 순서)로
  - 서브에이전트 `completed` 를 화면 상태 `done` 으로 안 바꿔 ✅ 가 안 나왔음 (테스트 기대값도 틀려서 통과했었음, tsc 가 잡음)
  - Chromium 156 의 `scrollIntoView` 가 Promise 를 반환 → 한 줄 effect 가 화면 전체를 무너뜨림
  - 캐릭터가 렌더되는데 안 보였음: 카메라 2배 확대 + 플레이어 추적이라 구역 구석 자리는 시야 밖 → 구역 중앙부터 배치. 스크린샷으로만 발견
- 설계 문서 수정: "화면 투영" 절, "검증 방법의 함정" 에 2건 추가
- 열린 결정: 카메라가 플레이어를 따라가서 일하는 에이전트가 시야 밖일 수 있음. 전체 보기/에이전트 따라가기 토글은 제품 결정이라 보류
- 기능 축소: IDE 파일 뷰어(Monaco)와 배경 이미지 업로드는 뺐음. 파일 읽기 IPC 가 없고(원칙상 renderer 는 파일 접근 없음), 배경은 이 단계 범위 밖

### P6

- 결과: 4패키지 tsc, 단위 테스트 전부, E2E 11, depcruise, `npm audit --omit=dev` 0건 통과
- 패키징 검증 (macOS arm64, 서명 없음): `.app` 생성, fuse 상태 확인, 패키징된 바이너리로 CLI `2.1.71` 실행, CDP 로 붙어서 asar 안 renderer 로드, 설정 화면, `window.gather`, page error 0 확인
- 구현 중 발견
  - 서버를 지우자 `@types/node`/`vitest`/`esbuild` 가 사라짐 (선언 안 하고 서버 경유로 쓰던 것)
  - fuse 를 바꾸면 arm64 에서 ad-hoc 서명이 깨져 SIGKILL(137) → `resetAdHocDarwinSignature`
  - electron-builder 는 Electron 버전 범위를 못 받음 → 고정
- 받아들인 위험: `runAsNode` fuse 를 켜 둠 (CLI 실행에 필요). 별도 서명된 Node 바이너리를 같이 배포하면 끌 수 있음
- 검증 안 됨: Windows/Linux 실제 실행 (CI 패키징만), 실제 API 키로 SDK run

### 실제 API 검증 (P6 이후)

- 결과: core smoke 2개, 앱 live E2E 1개가 실제 Claude API 로 통과. 키 없으면 건너뜀 (CI 포함)
- 실제로 돌려서 처음 나온 버그 (리플레이 픽스처로는 못 잡음)
  - Agent 도구 자체가 기본 `ask` 에 걸려 서브에이전트마다 권한창 → `delegate` 규칙으로 허용
  - Claude Code 2.1 은 도구를 쓰기 전에 `ToolSearch` 로 스키마를 불러옴. 이것도 `ask` 라 거부됨 → `bookkeeping` 규칙
  - 서브에이전트 호출이 입력 검증 에러나 거부로 실패해도 `subagent_spawned` 만 남아 유령 캐릭터 → 호출 결과가 오면 `subagent_completed` (정확히 한 번)
  - 앱이 받아줄 UI 가 없는 도구(`AskUserQuestion`, plan mode, `Skill`)와 우리 worktree 를 벗어나게 하는 `EnterWorktree` → `disallowedTools` 로 숨김
- 확인됨: 훅의 `agent_id` 를 `task_started` 의 `task_id` 로 이어 서브에이전트에 붙이는 방식이 실제로 맞음
- 확인됨: 개발 앱에서 Electron 바이너리(`ELECTRON_RUN_AS_NODE`)로 CLI 를 돌리는 경로가 실제 run 에서 동작
- 검증 안 됨: 패키징된 앱에서의 실제 run (fuse 가 Playwright 연결을 막음. CLI `--version` 만 확인)

### 결정 반영 (카메라, runAsNode, CI 실제 API, 서명 준비)

- 카메라: 맵 전체를 한 화면에 고정(창 크기 바뀌면 다시 맞춤). run 중 마지막으로 행동한 에이전트 머리 위에 ▼ 표시. 포커스 계산은 순수 함수(`sceneModel` 의 `focused`)이고 테스트로 고정
  - 처음엔 "마지막 에이전트를 따라가는 2배 확대 카메라"로 했다가, 맵이 한눈에 안 들어온다는 피드백으로 전체 보기로 바꿈. 원래 앱이 전체로 보였던 건 기본 배경 일러스트(P5 에서 삭제)를 화면에 맞춰 띄웠기 때문
- runAsNode: 감수하는 위험으로 ARCHITECTURE 에 기록, 서명 이후 재검토
- CI `live` job: main 에 push 될 때만, `ANTHROPIC_API_KEY` secret 으로 실제 API 테스트. secret 이 없으면 테스트가 스스로 건너뜀
- 서명 준비: `release.yml` (태그 `v*` → OS 3개 설치 파일 → draft GitHub release). secret 이 생기면 서명·공증이 자동으로 켜지고, 없으면 서명 없이 빌드. electron-builder `publish: github`
- 아직: 인증서 자체, 자동 업데이트(서명 필요), 크래시 리포트

## 2.5D 맵 + Fable 5.2 검증

- [x] 맵을 아이소메트릭 2.5D 로 다시 그림 (`IsoWorldScene`). SceneModel 은 그대로라 이벤트·권한 쪽 변경 없음. 맵 전체가 한 화면에 들어오고 글자는 맵 축소와 별개로 읽히는 크기
- [x] Fable 5.2 실제 API 검증에서 나온 문제
  - SDK 0.2.71 의 Claude Code 2.1.71 이 Fable 5.2 를 지원하지 않음 (2.1.290 이상 필요) → SDK 0.3.337 (Claude Code 2.1.337) 로 올림
  - 새 SDK 는 Claude Code 를 플랫폼별 네이티브 바이너리로 줌 → Electron 을 Node 로 돌릴 필요가 없어져서 `runAsNode` fuse 를 끔. 대신 앱 크기가 약 680 MB
  - API 오류(지원 안 되는 모델 등)가 `run_completed` 로 기록되던 버그 → `run_failed` 로
  - 새 Claude Code 가 cron·monitor·세션 간 메시지 같은 도구를 늘렸고, 네이티브 빌드는 Grep/Glob 을 기본으로 빼서 읽기 run 이 Bash 로 검색하려 함 → 도구를 허용 목록(`RUN_TOOLS`)으로 바꿈
- [x] 검증: 단위 테스트 전부, e2e 11개, 실제 API smoke (Fable 5.2 와 기본 모델 둘 다), 실제 앱 run (Fable 5.2), 패키징된 앱의 Claude Code 바이너리 실행과 fuse 확인

## 개선

- [x] 도구 요약의 경로를 작업 폴더 기준으로 표시 (`/private/var/.../src/a.ts` → `src/a.ts`). 정책은 절대 경로 그대로
- [x] run 마다 모델 선택 (Fable 5.2 기본, Opus 5.5, Sonnet 5.5, Haiku 5.5). 목록은 protocol enum 이라 그 밖의 값은 main 이 거절. 마지막 선택은 기억. 헤더에 run 의 모델 표시. 네 모델 전부 실제 API smoke 통과
- [-] 서브에이전트 진행 이벤트(`task_progress`): 요약 옵션 없이는 이미 받는 도구 정보와 겹치고, 요약 옵션을 켜면 요약마다 모델 호출 비용이 들어서 하지 않음

## 빈 화면 채우기

- [x] 맵 바깥: 밤 정원(잔디 격자, 사무실을 두르는 보도, 동쪽 도로, 가로등, 나무). 전부 코드로 그린 장식이고 시드 고정이라 매번 같은 모습. run 데이터와 무관
- [x] 오른쪽 패널: 팀 카드(에이전트마다 이름·역할·지금 하는 일·최근 도구나 말), 로그, 예산 막대(턴·비용)와 건드린 파일 목록(M 변경 / R 읽기). 파일 목록은 `reduce` 가 `tool_used` 에서 run 별로 모으고 테스트로 고정
- [ ] 빈 상태 화면(run 전): 최근 run, 예시 프롬프트, 안내

## 배치 정리 + "나" 복구

- [x] 맵 28×20 으로 축소. 에이전트가 실제로 가는 방(Research Lab, Code Workshop, Tool Forge, Planning Room)과 팀 책상, 내 책상(= Message Center, 허락을 기다리는 에이전트가 오는 곳)만 남김. 아무도 안 가던 Review Room, Lobby, Task Board 삭제
- [x] 대기 중 팀원은 책상에 흐리게, 이름 없이 앉아 있음. 에이전트가 그 페르소나를 쓰면 그 캐릭터로 바뀜 (사용자 결정. 이전의 "캐릭터 = 실제 에이전트만" 원칙을 장식 한정으로 완화)
- [x] 방마다 가구를 피한 서 있는 자리(spots)
- [x] "You" 캐릭터와 키보드(`/`·Enter 로 입력창, Esc 로 나가기) 복구. 2.5D 전환 때 실수로 빠졌던 것
- [x] 이름표는 가구 위에 그려서 가려지지 않게
- [x] 권한 창의 "30초 후 자동 거부" → 실제 값(5분)

## 원래 기능 전부 복구 (계획, 사용자 확인 대기)

원칙: 원래 앱이 사용자에게 주던 기능은 전부 제공한다. 가짜 연출로 돌던 것은 실제 이벤트로 다시 만든다. 기능마다 다시 빠지면 깨지는 테스트를 붙인다.

### R1 입력과 기본 조작
- [x] 한글 IME 조합 중 Enter 로 전송되지 않게
- [x] 여러 줄 입력 (Shift+Enter), 입력창 자동 높이
- [x] ↑/↓ 이전 프롬프트 불러오기 (이벤트 로그의 과거 prompt)
- [x] ⚙️ 키 다시 설정 (설정 화면 다시 열기), 저장된 키를 못 읽으면 이유 안내
- [x] 도움말 창 (H / ?), 현재 기능 기준으로 새로 작성
- [x] 창 제목에 진행 상태 "(3) running"
- [x] 로그: 위로 스크롤 중엔 자동 스크롤 멈춤, 개수 표시
- [x] 패널: 맵/패널 경계 드래그, 패널 접기, 터미널 높이 드래그, 새 터미널 버튼. 크기는 기억

### R2 맵 연출 (전부 실제 이벤트 기반)
- [x] 등장 반짝임과 링, 상태 바뀔 때 색 링, 완료 축하, 사라질 때 효과
- [x] 상태 아이콘 애니메이션, 대기 중 숨쉬기
- [x] 도구 이모지 큐 (📖 Read, 💻 Bash 등)
- [x] 말풍선: 긴 글 그대로, 길이에 맞춘 표시 시간, 화면 밖으로 안 나가게
- [x] 사무실 조명 애니메이션 (모니터, 서버 LED, 먼지, 조명), 구역 배너, 색감 효과
- [x] "You": 내 프롬프트 말풍선, 걸을 때 먼지, 가까이 가면 이름표 강조
- [x] 회의: Lead 가 실제로 서브에이전트를 만들 때 Planning Room 에 모였다 흩어짐
- [x] 편지: 일 맡길 때(spawn)와 결과 돌려줄 때(Task 결과) 두 에이전트 사이로 날아감
- [x] 끝난 서브에이전트는 원래처럼 잠시 후 퇴장 (Lead 는 남음)

### R3 작업 흐름
- [x] 이어서 대화: 다음 프롬프트가 이전 run 의 세션을 이어받음 (SDK resume, 다른 폴더(worktree)에서도 이어짐을 실제로 확인), "새 세션" 버튼
- [x] run 중에도 Lead 에게 말 걸기 (SDK 스트리밍 입력), 답하면 Lead 가 내 책상으로 와서 말함
  - 같이 고친 버그: 백그라운드 서브에이전트(Haiku 가 자주 씀)를 쓰면 Lead 의 첫 결과에서 run 이 끝나버리고 캐릭터도 먼저 사라짐. 서브에이전트 task 알림이 올 때까지 run 과 캐릭터를 유지
- [x] 작업 방식: Single / Subagent(N) / Team 선택과 /single /subagent /team 명령, 빠른 실행 칩. 실제 SDK 설정(서브에이전트 허용, agents 정의, 지시문)으로 구현
- [x] 페르소나를 실제 서브에이전트 정의(agents)로 등록해 subagent_type 으로 페르소나가 맞춰지게 (실제 API 로 Riley 호출 확인)
- [x] Lead 질문 창: AskUserQuestion 을 다시 열고 앱에서 답함 (실제 API 로 확인)
  - 같이 고친 버그: 권한 요청과 질문이 기록(알림)된 뒤에야 열려서, 알림을 보자마자 답하면 답이 버려지고 시간 초과로 처리됨
- [x] 작업 보드 (할 일 / 진행 / 완료): 에이전트의 실제 작업 목록으로. 네이티브 Claude Code 에는 TodoWrite 가 없고 TaskCreate/TaskUpdate 가 있어서 그걸로 (실제 API 로 확인)
- [x] 지난 run 보기, 그리고 지난 run 을 속도 조절(0.5~3배)해서 다시 재생 (원래의 속도 버튼 자리). 이벤트 로그를 재생 위치까지만 투영해서 맵과 패널을 다시 그림. 긴 대기는 2초로 줄임

### R4 파일과 작업 폴더
- [x] IDE 보기: 사무실/IDE 전환, 파일 트리, 읽기 전용 에디터와 탭, 에이전트가 건드린 파일 자동으로 열기. 고른 폴더와 run worktree 안만 읽음. 에디터는 Monaco 대신 highlight.js (읽기 전용이라 충분하고 훨씬 가벼움)
- [x] 최근 레포 10개 (main 이 OS 창으로 고른 폴더를 기억)
- [x] 빈 폴더에서 시작 (OS 창에서 새 폴더 고르면 git init + 첫 커밋)
- [x] 맵 배경 이미지 올리기: 올린 그림이 사무실 바깥(밤 정원 자리)을 채우고 사무실은 그 위. 2048px 로 줄여 IndexedDB 에 저장, 재시작해도 유지, 리셋 가능
  - 원래의 "AI 자리 인식"(그림 속 책상을 찾아 캐릭터 배치)은 사무실이 코드로 그려진 2.5D 라 적용 대상이 없음

### 제공하지 않는 것 (이유)
- claude.ai 구독 로그인: Anthropic 이 외부 앱의 구독 로그인 사용을 허용하지 않음. API 키, Bedrock, Vertex 만
- WebSocket 연결 표시: 서버가 없어져서 해당 없음
- 경로 직접 입력: 보안 규칙(OS 창으로 고른 폴더만). 대신 최근 레포 목록으로 대체
