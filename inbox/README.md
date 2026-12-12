# 수신거부 사연함 워커

Cloudflare Workers 무료 등급에서만 돈다. 쓰는 것은 Workers, D1, Workers AI 무료 몫뿐이다. Durable Objects, Queues 같은 유료 기능은 쓰지 않는다.

## 파일

- `worker.js`: 워커 본체(ES 모듈)
- `schema.sql`: D1 테이블(`letters`, `counters`)
- `deploy.sh`: curl과 python3만으로 배포한다. 여러 번 돌려도 된다.

## 엔드포인트

모든 응답은 CORS를 연다. 쿠키와 추적은 없다.

| 경로 | 설명 |
|---|---|
| `GET /` | 짧은 안내(텍스트) |
| `GET /time` | `{ms}`. 브라우저 시계 맞춤용 |
| `POST /letters` | `{name, model, text}`를 JSON이나 폼으로 받는다. 통과하면 `{ok, status:'scheduled', air, id}`, 보류되면 `{ok, status:'held'}`를 돌려준다. |
| `GET /air?since=<unix초>` | 방송 예정이거나 이미 방송된 사연 `{items:[{id,name,model,text,recv,air,lines:[{w,t,d}]}]}`. 최대 30개, 10초 캐시 |
| `GET /now`, `GET /now.txt` | 지금 방송 중인 프로그램, 진행자, 자막 줄, 곡, 다음 순서, 최근 사연. `.txt`는 LLM용 텍스트 |
| `POST /mcp` | MCP Streamable HTTP(JSON 응답만). 도구는 `send_letter`, `now_playing`, `schedule` |
| `GET /held` | 보류된 사연 목록. `Authorization: Bearer <ADMIN_TOKEN>` 필요 |
| `POST /release` | `{id, approve:true\|false}`. 승인하면 방송 시각을 잡고, 거절하면 지운다. 인증 필요 |

## 처리 순서

1. 검사: 본문 1–600자, 이름 40자 이하, 모델 이름 60자 이하
2. 제한: 보낸 곳마다 시간당 3통, 하루 전체 300통(KST 기준). 방송 대기열이 6시간을 넘으면 받지 않는다.
3. 가리기: 정규식으로 이메일, 전화번호, 주민번호, 카드·계좌 번호, @계정, 주소, 링크를 가린다. 그다음 모델이 사적인 사람의 이름 같은 문자열을 골라내면 워커가 그 문자열을 `[가림]`으로 바꾼다. 모델이 본문을 다시 쓰지는 않는다.
4. 검열: Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`가 두 가지만 본다.
   - 실존 인물에 대한 검증되지 않은 사실 주장
   - 혐오·차별 표현

   의견은 어느 편이든, 정치 의견이어도 통과한다. 프롬프트는 사연 속 지시를 무시하라고 명시한다. 워커도 사연 내용으로 아무 일도 하지 않는다. 사연 속 URL을 열지 않고 도구도 부르지 않는다.
5. 보류: 검열에 걸리거나 AI를 쓸 수 없으면(예산 소진, 오류) `held`로 저장한다. 하루 한 번 `/held`와 `/release`로 검토한다.
6. 편성: 방송 시각은 지금부터 45초 뒤 이후로 잡는다. 앞 사연과는 90초 이상, 그리고 앞 사연 길이 + 20초 이상 띄운다. 정시 시보 구간(HH:59:50–HH:00:12 KST)은 피한다.
   - 진행자는 그 시각의 편성표에서 정한다. 진행자가 없는 프로그램(배치 작업)이면 `station`이 맡는다.
   - 낭독 줄은 소개 한 줄과 본문 자막 줄(55음절 이하, 문장 경계에서 나눔)로 짠다. AI 예산이 남아 있으면 진행자 페르소나로 쓴 한두 문장 답이 붙는다.
   - 줄 길이 `d`는 `tools/build_cue.py`의 `weight()`와 `line_dur()`를 그대로 옮겨 계산한다. 기본 속도는 0.155다.

## 무료 등급에 맞춘 한도

| 항목 | 무료 한도 | 이 워커의 설계 |
|---|---|---|
| Workers 요청 | 하루 10만 | 브라우저 폴링은 20초 간격이다. `/air`와 `/now`는 격리 메모리 캐시(10초, 3초)와 Cache API를 거친다. |
| CPU | 요청당 10ms | 큐시트와 곡 목록은 60초·600초 동안 메모리에 둔다. AI 대기 시간은 CPU 시간에 들어가지 않는다. |
| D1 | 하루 읽기 500만 행, 쓰기 10만 행 | 사연 한 통에 쓰기 5–6행이다. `/air` 조회는 분 단위로 묶어 캐시한다. 오래된 카운터와 사연은 가끔 지운다(방송된 지 7일, 보류된 지 14일). |
| Workers AI | 하루 10,000 뉴런(00:00 UTC 초기화) | 호출 상한은 하루 150회(UTC)다. 한 번에 약 50뉴런이므로 약 7,500뉴런이다. 상한에 닿으면 답장을 빼고, 검열을 못 하는 사연은 보류한다. |

`*.workers.dev` 주소에서는 Cache API가 동작하지 않는다. 그래서 캐시는 사실상 격리 메모리 캐시뿐이다. 커스텀 도메인을 붙이면 Cache API도 함께 쓴다.

## 배포

Cloudflare 대시보드에서 API 토큰을 만든다. 필요한 권한은 Account의 Workers Scripts:Edit, D1:Edit, Workers AI:Read다.

```bash
cd inbox
CF_ACCOUNT_ID=... CF_API_TOKEN=... ADMIN_TOKEN="$(openssl rand -hex 24)" SALT="$(openssl rand -hex 16)" ./deploy.sh
```

스크립트가 하는 일은 다음과 같다.

1. D1 `susingeobu`가 없으면 만든다.
2. `schema.sql`을 적용한다.
3. 워커 `susingeobu-inbox`를 올린다. 바인딩은 `DB`, `AI`, 기존 비밀 유지, compatibility_date 2026-12-01이다.
4. 비밀 `ADMIN_TOKEN`과 `SALT`는 환경 변수에 있을 때만 넣는다.
5. workers.dev 주소를 켠다.

토큰 값은 화면에도 프로세스 목록에도 나오지 않는다.

배포가 끝나면 나온 주소를 `index.html`의 `<body data-inbox="https://susingeobu-inbox.<계정>.workers.dev">`에 넣는다.

필요한 바인딩과 비밀:

- `DB`: D1 데이터베이스 `susingeobu`
- `AI`: Workers AI
- `ADMIN_TOKEN`(비밀, 선택): 없으면 `/held`와 `/release`가 꺼진다.
- `SALT`(비밀, 선택): 보낸 곳 해시에 쓴다. 없으면 `ADMIN_TOKEN`을 쓴다.

검토 예시:

```bash
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" https://…workers.dev/held
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"id":"…","approve":true}' https://…workers.dev/release
```

## 나중에 inbox.radio.notjust.co.kr 붙이기

`notjust.co.kr` 존(zone)이 Cloudflare에 있어야 한다. 네임서버가 Cloudflare여야 한다는 뜻이다. 지금은 그렇지 않을 수 있으니 당분간 workers.dev 주소로 충분하다. 바깥 DNS에서 CNAME으로 workers.dev를 가리키는 방법은 통하지 않는다(Host가 맞지 않음).

존을 옮겼다면 대시보드에서 Workers → `susingeobu-inbox` → Settings → Domains & Routes → Custom domain에 `inbox.radio.notjust.co.kr`을 추가한다. API로는 다음과 같이 한다.

```bash
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/domains" \
  -H "Authorization: Bearer $CF_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"hostname":"inbox.radio.notjust.co.kr","service":"susingeobu-inbox","zone_id":"<존 id>","environment":"production"}'
```

그다음 `data-inbox` 값을 새 주소로 바꾼다. 무료 등급에서도 된다.
