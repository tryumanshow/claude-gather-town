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
- [ ] P5. 클라이언트 projection 전환 (원칙 4, 5)
  - [ ] 이벤트 → WorldState projection (순수 함수, 시계·난수 없음)
  - [ ] 연출 계층을 클라이언트로 이동, 서버 대사 풀·`calcWalkDelay` 제거
  - [ ] 캐릭터 ↔ 실제 subagent 1:1, Brain 기본 경로에서 제거, 페르소나 데이터화
  - 검증: 이벤트 fixture → projection 스냅샷 테스트
- [ ] P6. 정리 + 배포 준비 (원칙 12)
  - [ ] 기존 `packages/server`, `/api/hello`, 미사용 three.js 의존성, `UIScene`, `test-tc.ts` 제거
  - [ ] electron-builder 설정, electron-updater, opt-in 크래시 리포트 + 마스킹
  - [ ] README, ARCHITECTURE.md 를 새 구조로 갱신
  - 검증: 3 OS 패키징 CI (서명은 인증서가 없으면 설정만)

## 이 환경에서 검증할 수 없는 것

- 코드 서명·notarization (인증서 필요)
- 실제 Claude API 호출 smoke (API 키 필요)
- Windows/Linux 실기 동작 (CI matrix 로 빌드만 확인)

## Review

(단계마다 결과와 설계 문서 수정 내역을 여기 적는다)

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
