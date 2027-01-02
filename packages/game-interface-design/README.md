# game-interface-design

**모바일 웹게임을 기획하고, 필요하면 Figma UI를 만들고, 기획을 실제로 돌아가는 Three.js 프로토타입으로 옮기는 스킬 패키지.**

게임 경험과 규칙 → 플레이 여정 → 와이어프레임 → 시각 방향·손맛 → 최소 Three.js 구현 → FSD·ECS 경계 → 검증 증거까지 한 패키지 안에서 이어진다.
`frontend-interface-design`의 구조와 검증 계약을 분기했고, 다른 플러그인을 설치하지 않아도 동작한다.

## 웹 UI 디자인은 Figma 없이 코드로

웹 HUD·메뉴 구현에는 **레퍼런스 확인 → 기존 토큰·컴포넌트 재사용 → 대표 화면 구현 → 브라우저 캡처·비평 → 상위 문제 수정**을 기본 적용한다.
`reference-driven-figma-design`의 디자인 절차를 [코드용 가이드](skills/threejs-game-wireframe/references/code-visual-design.md)로 연결했다. 해당 Figma 스킬이나 다른 플러그인 설치는 필요 없다.
게임 규칙과 기존 프레임워크는 유지한다. 명시적인 그레이박스·배치·메커닉 전용 요청은 확장 디자인을 생략하지만 가독성과 접근성은 유지한다.

```text
$game-interface-design
기존 게임의 웹 HUD와 시작·결과 화면을 레퍼런스 기반으로 세련되게 개선해줘.
Figma 없이 현재 코드에 적용하고, 게임 규칙은 유지해.
TARGET_DIR: ./my-game
```

완료 시 모바일·데스크톱과 주요 상태의 실제 화면 검토를 기능 테스트와 별도로 보고한다. 브라우저를 확인하지 못했다면 시각 검증 완료로 표시하지 않는다.

## 레벨 설계와 판단 근거

핵심 규칙 다음에 필요한 경우만 레벨·진행 계약을 만든다. 스테이지형은 학습 목표·도전의 조합·공간/수치·통과 전략·검증을, 무한형은 보드 점유율·가능한 선택·복구 여지에 따른 판단 압력을 정의한다. 단순 프로토타입이나 UI 수정에는 생략 사유를 남긴다.
[레벨·진행 가이드](skills/reference-driven-game-design/references/level-progression.md)는 The Level Design Book의 실제 참고 페이지와 게임별 응용의 차이를 설명한다. 자동 난이도 생성기나 검증된 학습 곡선은 아니다.

사용자는 주요 단계마다 **결정 → 확인한 레퍼런스와 관찰 → 이 게임에 적용한 방식 → 대안/트레이드오프 → 검증 결과 또는 미검증 가정**을 받는다. 근거 없는 수치는 제안으로 표시하고, 출처를 못 읽었다면 확인한 것처럼 쓰지 않는다. 기록은 기존 Reference Log나 코드 블루프린트에 유지한다.

## 스킬 열한 개

| 스킬                           | 하는 일                                                                                                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `game-interface-design`        | 진입점. 요청을 `PLAN_ONLY` · `FIGMA` · `THREEJS_WIREFRAME` · `PIXEL_SPRITE` · `CAT_MOTION` · `PIXEL_DIORAMA` · `PAINTERLY_3D` · `SPRITE_STACK` · `VOXEL_CHARACTER` · `PRODUCTION` · `SOUND_SEARCH` 중 하나로 보낸다. |
| `reference-driven-game-design` | 핵심 규칙, 초보자/숙련자 판단, 첫 플레이, 실패·재시작, HUD 와이어프레임, 손맛, 수익화 가설, 구현 인계.                                                                                                               |
| `threejs-game-wireframe`       | 기획을 받아 로컬 Three.js 프로토타입을 만든다. 규칙은 FSD 페이지 슬라이스 안의 헤드리스 ECS가 계산한다.                                                                                                              |
| `pixel-sprite-animation`       | 기준 프레임 + diff로 도트 스프라이트 애니메이션을 만들고, 타이밍·스미어·타격감 린트와 컨택트 시트로 검사한다.                                                                                                        |
| `lifelike-cat-motion`          | 실제 고양이 사진·영상을 근거로 몸짓·대기 동작·쓰다듬기·장난감·놀람 반응을 만들고, 행동 기록(trace)을 검사한다.                                                                                                       |
| `pixel-art-diorama`            | 방향 시트·블록아웃으로 그릴 것을 정하고, three.js 장면을 저해상도·외곽선·팔레트로 도트처럼 그려 드로 콜·스크린숏을 검사한다.                                                                                         |
| `painterly-pixel-3d`           | 지형·수풀·날씨·밤 조명이 있는 3D 배경을 손으로 그린 듯한 도트로 만든다. 레퍼런스를 수치로 재고, 여덟 단계를 기준값으로 넘기며, 완성된 장면이 든 three.js 스타터에서 시작한다.                                        |
| `sprite-stacking`              | 4면도를 슬라이스로 깎아 회전하는 도트 물체를 만든다. 레퍼런스·도면으로 사실감을 잡고, 층이 보이면 방향별 스프라이트로 굽는다. 파츠 조합 포함.                                                                        |
| `voxel-character`              | 복셀 몸에 그린 머리를 얹은 3D 픽셀 캐릭터. 얼굴·모자·옷 색·도구를 바꿔 끼우는 조립 페이지를 굽고, 가까운 몸이 머리를 가리고 도구가 얼굴을 뚫지 않게 한다.                                                            |
| `game-production`              | 이미 돌아가는 게임의 기능·밸런스·화면·소리 요청을 끝까지 맡는다. 규칙과 실제 화면 플로우를 한 번에 내고, 승인 한 번 뒤 구현하고, 머지 뒤 캔버스를 고친다.                                                            |
| `pixabay-sound-search`         | Aside 브라우저로 픽사베이에서 효과음·음악을 찾아 후보 링크를 최대 다섯 개 낸다. 사용자가 듣고 고른 것만 받아 앞뒤 무음을 자르고, 음량을 맞추고, 출처를 적는다.                                                       |

`game-production`은 화면이 바뀌면 시안을 달라는 말이 없어도 플랜과 함께 플로우를 낸다. 계획 파일은 `screen-plan` 플러그인의 형식을 그대로 쓰고, `node skills/game-production/scripts/flow-board.mjs <plan.json> <out.html>`이
플레이어가 만나는 순서대로 실제 화면을 펼친다. 화면에 안 나온 규칙, 규칙에 없는 숫자, 거절이나 손실이 하나도 없는 시안은 그리지 않는다. 그림이 문장과 맞는지는 사람이 본다.
칸은 번호 줄 하나에 매달리고, 칸마다 누르는 것 하나에 빨간 테두리를 친 뒤 이름, 한 줄, "누르면 → 되는 일"만 적는다. 모양의 기준은 `skills/game-production/examples/lighthouse/board.jpg`다.
제품마다 다른 캔버스 주소, 캡처 명령, 결정은 그 게임 저장소의 프로필 파일에 둔다.

`pixel-sprite-animation`의 하네스는 스킬 폴더(`skills/pixel-sprite-animation/`)에서 `node scripts/pixel-sprite.mjs build <spec.json>`으로 돈다.
사용자가 파일을 주면 `attach`로 스펙에 베이스·프레임·파트로 합치고(팔레트 맞춤, 출처 기록, `.bak` 보관) diff로 이어서 작업한다.
베이스 스프라이트는 `candidates`로 무료 에셋 후보를 라이선스 등급과 함께 보드로 비교한 뒤 사용자가 고른다.
린트 통과는 예쁜 그림이나 좋은 타격감의 증거가 아니다. 컨택트 시트 검토는 판단으로, 게임 안 손맛과 기기 검증은 `NOT_RUN`으로 보고한다.

`lifelike-cat-motion`은 행동마다 실제 고양이 사진 두 장과 영상 하나를 먼저 모으고, 기분 → 상태 → 채널 → 움직임 순서로 쌓는다.
스킬 폴더(`skills/lifelike-cat-motion/`)의 `node scripts/check-trace.mjs <trace.json>`이 경고 없는 냥펀치, 웅크림 없는 덮치기,
귀보다 먼저 도는 고개, 뒤섞인 발 순서 같은 순서·타이밍 위반을 잡는다. 검사 통과는 고양이답다는 증거가 아니다. 포즈와 참고 사진을 나란히 놓고 보는 것은 사람의 판단으로 남긴다.
다리를 움직일 때는 뼈대부터 만든다. `references/limb-rig-and-gait.md`는 마디 네 개짜리 다리, 관절 각도, 걷기에서 트롯으로 섞이는 걸음 해석기와 발이 미끄러지지 않는 몸 속도를 정의한다.
`references/raster-view-rigging.md`는 승인된 래스터 스틸을 다시 그리지 않고 잘라 둔 레이어로 움직이는 방법을 다룬다. 정지 자세는 스틸과 같아야 하고, 뒷다리는 고정된 접합부 아래만 기울고 접히며, 몸 윤곽의 한 덩어리인 앞발은 장(場) 변환으로 곡선째 움직인다.

`painterly-pixel-3d`는 렌더러와 소품·식물·사람을 스타터에 담았다. 새 장면은 설정, 바닥 그림, 배치를 적은 파일 하나다.
`skills/painterly-pixel-3d/starter/`를 복사해 `npm ci`를 실행하고, `node scripts/catalogue.mjs`가 이름을 붙여 그려 주는 재질·소품·포즈 그림에서 쓸 것을 고른다.
사람의 동작은 스타터가 만든다. 장면 파일에는 경로와 속도, 또는 포즈 이름만 적는다. 걷는 사람은 디딘 발이 미끄러지지 않고, 되돌아올 때는 멈춰서 둘러본 뒤 제자리에서 돈다. 서 있거나 앉은 사람은 체중을 옮기고 시선과 팔 자세를 바꾸며, `stage.talk`로 묶은 사람들은 번갈아 말한다.
`node scripts/check.mjs <장면>` 하나가 사람이 벽·수풀·다른 사람을 뚫거나 그 안에 서 있는지, 인물이 배경에서 분리되는지, 어둠·잡티·색 수가 기준 안인지, 같은 장면이 같은 그림으로 나오는지 판정하고 눈으로 볼 그림 두 장을 만든다.
`node scripts/palette.mjs <장면>`은 장면에 맞는 팔레트를 뽑아 파일로 쓴다.
수치가 기준에 맞아도 예쁘다는 증거는 아니므로 그 두 장을 눈으로 본다.
새 세션 셋이 이 스킬만 읽고 처음 보는 장면을 하나씩 만들었다. 새벽 항구 43분, 지하철 승강장 85분, 한낮의 주유소 20분이 걸렸고 세 장면 모두 이 검사를 통과했다.
휴대폰 실기기, Firefox·Safari, 30분 넘는 재생, Unity·Unreal·Godot 대응은 확인하지 않았다.

## 요청 예시

기획만:

```text
$game-interface-design
세로형 한 손 합치기 게임을 기획해줘. 코드는 아직 필요 없어.
```

Figma:

```text
$game-interface-design
확정한 기획으로 플레이·정지·결과 화면을 제작해줘.
DELIVERY_MODE: FIGMA
FIGMA_TARGET: 편집 권한을 준 파일 URL
```

구현:

```text
$game-interface-design
game-design.md 기준으로 플레이 가능한 Three.js 프로토타입을 만들어줘.
PLAN_SOURCE: ./design/game-design.md
TARGET_DIR: ./stack-proto
PROTOTYPE_LEVEL: PLAYABLE_GREYBOX
REVIEW_WAIT: false
```

돌아가는 게임에 기능 더하기:

```text
$game-production
스테이지 사이에 상점을 넣고 싶어. 물건 세 개 중 하나를 사고, 돈이 모자라면 못 사게.
```

구현 요청이면 기획 인터뷰를 처음부터 반복하지 않는다. 비어 있는 부분만 기본값으로 채우고 설계서(`wireframe-blueprint.md`)에 표시한다.
Figma는 구현의 선행 조건이 아니다.

## 구현 충실도

| 단계               | 실제                                    | 가짜/없음                           | ECS  |
| ------------------ | --------------------------------------- | ----------------------------------- | ---- |
| `LAYOUT_ONLY`      | Three.js 장면, 카메라, HUD 배치         | 규칙 전부                           | N/A  |
| `FLOW_PROTOTYPE`   | 화면 전환, 입력 흐름                    | 타이머·점수·결과 (`simulated` 표시) | 선택 |
| `PLAYABLE_GREYBOX` | 핵심 규칙, 점수, 실패, 재시작, 일시정지 | 아트, 사운드, 메타, 저장            | 필수 |

## 스타터

`skills/threejs-game-wireframe/starter/`는 Vite + TypeScript + Three.js + DOM HUD로 만든 Stack 그레이박스다.

- `src/pages/play/` 한 슬라이스. 규칙은 `model/ecs`, 렌더·HUD·입력은 `ui`, 수치는 `config`.
- 코어는 DOM·Three.js·시간·난수를 모른다. `tsconfig.core.json`이 DOM 없이 컴파일하고 경계 테스트가 import와 전역을 막는다.
- 고정 스텝, 일시정지 사유 집합, runId로 늦은 입력 차단, 같은 값이면 같은 참조인 HUD 스냅샷, 멱등 dispose.
- Steiger는 허용·위반 fixture로 실제로 잡는지까지 확인한다.

```bash
node scripts/create-wireframe.mjs ../my-game   # 비어 있지 않은 폴더면 거부
cd ../my-game && npm ci && npm run verify
```

`npm run verify` = typecheck → headless → Steiger → build → Playwright(모바일 Chromium).
의존성은 설치할 때 받는다. 폰트·아트·사운드는 들어 있지 않다.

## GLB 런타임 지연 로딩

GLB를 사용하는 구현에는 [자산 로딩 계약](skills/threejs-game-wireframe/references/asset-loading.md)을 적용한다.
이는 스킬 문서를 나중에 읽는 방식이 아니라 **현재 화면·씬·선택에 필요한 GLB만 다운로드하고 파싱하는 규칙**이다.
2D 홈은 GLB 0개, 플레이는 선택 캐릭터와 현재 맵, 스킨 상세는 표시 중인 스킨만 요청한다.
전체 preload 후 숨기기나 코드 dynamic import만으로는 충족되지 않는다. 기본 도형 starter에는 로더를 추가하지 않는다.

구현 전에 Blueprint의 화면별 자산 표를 채우고, 기존 호스트 캐시·진행 중 요청을 재사용한다.
필수 자산 준비 전 플레이 차단, 오류·재시도·안전한 이탈, 늦은 결과 차단, 활성 소비자를 보호하는 유한 캐시와
최종 소유자의 자원 정리까지 검증한다. ECS·session API·보고서 schema는 그대로 유지한다.

[검증 지침](skills/threejs-game-wireframe/references/verification.md)은 cold-cache 요청, 실제 parse 횟수,
production 번들 인라인 여부, 화면 전환·재사용·실패·정리 검사를 구분한다.
별도 [자체 생성 GLB fixture](scripts/fixtures/asset-loading/README.md)는 starter 밖에서 실행하며,
문서 계약 통과나 fixture 성공을 실제 사용자 게임/R3F/Next.js 검증으로 보고하지 않는다.

## 패키지 검사

Node 22.18 이상. 모노레포 안에서는 루트 `pnpm install`, 압축을 푼 단독 복사본에서는 패키지 루트에서 `npm install`.

```bash
npm test                   # 계약·검증기·라우팅·스타터 헤드리스 테스트 (node --test)
npm run check              # 매니페스트, 진입점, 링크, 스키마, 예제, 원본 해시, 금지 파일
npm run validate:example   # 기획 예제 delivery.json
node scripts/validate-wireframe.mjs skills/threejs-game-wireframe/examples/stack-greybox/wireframe-report.json
npm run pack:zip           # 커밋된 상태만 dist/game-interface-design-<version>.zip 으로
```

검사기는 선언의 일관성만 본다. 명령이 실제로 실행됐는지, 재미·사용성·사업성은 확인하지 않는다.
실행한 검사와 실행하지 않은 범위는 `VALIDATION.md`, 원본과의 관계는 `FORK_NOTES.md`, 권리 정보는 `NOTICE.md`에 있다.

## 구성

```text
game-interface-design/
  .claude-plugin/plugin.json  .codex-plugin/plugin.json  package.json
  skills/
    game-interface-design/SKILL.md          라우터
    reference-driven-game-design/           기획 (references, schemas, templates, examples, evals)
    threejs-game-wireframe/
      SKILL.md
      references/                           fidelity, FSD, ECS·세션, 시간·수명, 렌더·입력, 검증
      templates/wireframe-blueprint.md
      schemas/wireframe-report.schema.json
      examples/stack-greybox/               실제 검증 결과로 채운 보고서
      evals/boundary-cases.json             라우팅 기대값 (미실행 루브릭)
      starter/                              Stack 그레이박스
    pixel-sprite-animation/
      SKILL.md
      references/                           원리, 타이밍·손맛, 스펙 형식, 린트 규칙, 파이프라인
      scripts/pixel-sprite.mjs              하네스 CLI (build, lint, show, import, colors, attach, candidates, blender)
      scripts/lib/                          PNG 코덱·GIF 인코더, 합성, 린트, 후보 보드, Blender 렌더
      examples/knight-slash/sprite.json     기준 프레임 + diff 예제 (린트 통과)
      evals/behavior-cases.json             행동 기대값 (미실행 루브릭)
    lifelike-cat-motion/
      SKILL.md
      references/                           행동 목록, 몸짓 채널, 상호작용 모델, 동작·타이밍, trace 형식
      scripts/check-trace.mjs               행동 trace 순서·타이밍 검사 (규칙 8개)
      evals/behavior-cases.json             행동 기대값 (미실행 루브릭)
    pixel-art-diorama/
      SKILL.md
      references/                           아트 디렉션·구도·색과 빛·도트 공예·월드 드레싱 (코드 없음), 렌더 파이프라인, 카메라, 장면, 시뮬레이션, 드로 콜, 검증, 함정 (원본 코드 그대로 인용)
      agents/openai.yaml
      evals/behavior-cases.json             행동 기대값 (미실행 루브릭)
    painterly-pixel-3d/
      SKILL.md
      references/                           아트 바이블, 에셋 제작, 라이팅·그레이딩, 렌더링 파이프라인, 장면 쓰는 법, QA
      starter/                              렌더러, 비 오는 골목 장면, 뷰어 (자체 package.json)
      starter/scripts/                      check.mjs(전체 검사), palette.mjs(팔레트), shot.mjs(캡처), measure.py(프레임 수치) 등
      agents/openai.yaml
      evals/behavior-cases.json             행동 기대값 (미실행 루브릭)
    sprite-stacking/
      SKILL.md
      references/                           레퍼런스·도면, 복셀 조형, 굽기, 엔진 연결
      scripts/                              views_to_slices.py(깎기·검사 시트), bake_sprites.py(방향 시트), viewer.html
    voxel-character/
      SKILL.md
      references/                           머리 시트 프롬프트·가져오기, 몸·동작·깊이·충돌
      scripts/                              heads.py(레이아웃·가져오기), bake.py(조립 페이지), check.py, vchar/(리그·렌더 엔진), example/character.json
    game-production/
      SKILL.md
      references/                           기획, 플로우 시안, 그림, 효과음, 음악, 캔버스, 프로필
      scripts/                              flow-board.mjs(플로우 보드), canvas-merge.mjs·canvas-changed.mjs(함께 쓰는 캔버스), loudness.mjs, command.mjs(명령의 공통 틀)
      examples/lighthouse/                  가상의 등대 게임 계획 파일과 화면
    pixabay-sound-search/
      SKILL.md                              검색어, 결과 읽기, 후보, 다운로드, 후처리, 출처 기록
  scripts/                                  검사기, 스캐폴드, 테스트
```
