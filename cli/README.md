# SpriteDesk Agent CLI

Rust 2024로 작성한 로컬 보관함 클라이언트입니다. 명시적으로 지정한 파일과 색상을 처리합니다. 이 버전에는 자연어 해석·이미지 생성 모델이 연결되어 있지 않습니다.

## 실행

보관함을 사용할 때는 프로젝트 루트에서 웹 앱을 먼저 실행합니다. 다른 터미널에서 다음과 같이 준비합니다.

```sh
cd cli
cargo build --locked
./target/debug/sprite --help
```

기본 주소는 `http://127.0.0.1:3000`입니다. 포트를 바꾸려면 `SPRITEDESK_URL=http://127.0.0.1:3001`처럼 설정합니다. 로컬 HTTP 주소만 허용하고 프록시와 리다이렉트는 사용하지 않습니다. `recolor`는 서버 없이 동작합니다.

## 승인본을 찾아 색상 변형 후보 만들기

`assist`는 검색, 원본 검증, 색상 교체, 파생 후보 등록을 순서대로 수행하는 규칙 기반 명령입니다. 우선 웹에서 승인한 횃불이 하나 있다고 가정합니다.

```sh
./target/debug/sprite assist "횃불" --from ff8628 --to 4583ff --name "얼음 횃불"
```

기본 동작은 **계획 확인**입니다. 목록에서 원본과 최신 승인 버전을 찾고 실행 옵션을 출력합니다. 이때 PNG를 내려받거나 업로드하지 않습니다. 동명 결과가 여러 개이면 `sprite find` 결과의 `asset=` 값을 검색어 자리에 넣어 대상을 지정합니다.

계획에 표시된 `--submit --expect-id … --request-id …`를 같은 명령 끝에 붙이면 실행합니다. 아래 UUID 두 개는 예시입니다.

```sh
./target/debug/sprite assist "횃불" --from ff8628 --to 4583ff --name "얼음 횃불" \
  --submit --expect-id 56954ba3-86bf-4a6b-bff7-3e35439e2768 \
  --request-id 4dbf298d-e737-483f-b5f3-759a3d5f9293
```

- `--expect-id`는 검색 시 최신 승인 버전과 대조합니다. 생략하면 실행 시점의 최신 승인본을 선택합니다. 통신 오류로 재시도할 때는 같은 버전과 요청 ID, 인자, 마스크를 유지합니다.
- 원본과 같은 색상이 다른 영역에도 있으면 `--mask ./flame-mask.png`를 계획과 실행 양쪽에 추가합니다. 마스크를 생략하면 시트 전체를 대상으로 합니다.
- 해시가 다르거나 변경할 픽셀이 없으면 제출하지 않습니다. 검증에 성공하면 새 후보가 원본 버전을 참조하고 출처·사용 조건·태그·프레임 규격·재생 속도를 이어받습니다. 작성자는 기본적으로 원본 작성자이고 `--author`로 지정할 수 있습니다. 승인과 반려는 웹에서 진행합니다.

## 등록과 검색

```sh
./target/debug/sprite push ./torch.png --name "횃불" --author "작가" \
  --source "직접 제작" --license "프로젝트 내부용" \
  --tags "횃불,소품" --frame-width 32 --frame-height 32 --fps 8
```

- 실제 작성자·출처·사용 조건을 입력합니다. 단일 이미지는 프레임 크기를 생략할 수 있습니다.
- 한 파일은 8 MiB 이하, 각 변은 4096px 이하, 시트는 최대 256프레임입니다.
- 전송 오류가 생기면 표시된 `--request-id`와 같은 파일·메타데이터로 재시도합니다. 요청 ID를 바꾸면 새 후보로 제출됩니다.
- 웹에서 승인한 뒤 아래 명령으로 확인합니다. 보관함에서는 최신 승인본의 이름·태그·시트 크기(예: `128x32`)를 검색합니다. `--folder`를 지정하면 해당 폴더 바로 아래의 PNG 파일명도 검색합니다. 하위 폴더와 심볼릭 링크는 제외합니다.

```sh
./target/debug/sprite find
./target/debug/sprite find "횃불" --folder ./art
```

## 내려받기와 색상 교체

검색 결과의 `asset=` 값은 리소스 ID, `id=` 값은 그 버전의 ID입니다. 아래의 예시 UUID를 실제 값으로 바꿉니다.

```sh
./target/debug/sprite pull 1176a0ab-5930-4677-bca3-19df668eda3b \
  --version 1 --out ./torch-v1.png
./target/debug/sprite recolor ./torch-v1.png --from ffbb00 --to 2266ee \
  --mask ./flame-mask.png --out ./ice.png
```

- `--version`을 생략하면 최신 승인본을 선택합니다. SHA-256 검증을 마친 파일만 저장합니다. 내려받기와 편집 모두 기존 파일을 덮어쓰지 않습니다.
- 마스크는 원본과 크기가 같고 알파 채널이 있는 PNG입니다. 마스크의 알파가 0보다 큰 영역 중 원본 RGB가 지정한 색과 정확히 일치하는 픽셀만 교체합니다. 원본 알파와 완전 투명한 픽셀은 유지합니다. `--mask`를 생략하면 시트 전체가 대상입니다.
- 색상 편집은 채널당 최대 8비트인 단일 PNG·시트를 읽고 RGBA8로 다시 저장합니다. 별도 색상 프로필과 텍스트 메타데이터를 복사하지 않습니다. APNG는 지원하지 않습니다.

파생 리소스를 등록할 때는 검색 결과의 원본 버전 ID를 지정합니다. 같은 항목의 새 버전을 제안하려면 `--derived-from` 대신 `--base-id`에 현재 승인 버전 ID를 지정합니다.

```sh
./target/debug/sprite push ./ice.png --name "얼음 횃불" --author "작가" \
  --source "횃불 색상 변형" --license "프로젝트 내부용" \
  --derived-from 56954ba3-86bf-4a6b-bff7-3e35439e2768 \
  --frame-width 32 --frame-height 32 --fps 8
```

## 검증

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
```

테스트에서는 임시 폴더와 임의 포트의 루프백 서버를 사용합니다. 실제 보관함에는 접근하지 않습니다.
