#!/usr/bin/env bash
# 수신거부 사연함 배포. curl과 python3만 쓴다. 여러 번 돌려도 같은 결과(멱등).
#
#   CF_ACCOUNT_ID=... CF_API_TOKEN=... [ADMIN_TOKEN=...] [SALT=...] ./deploy.sh
#
# 토큰 권한: Account > Workers Scripts:Edit, Account > D1:Edit, Account > Workers AI:Read(바인딩용)
# 토큰 값은 화면이나 프로세스 목록(argv)에 나오지 않게 임시 헤더 파일과 stdin으로만 넘긴다.
set -euo pipefail

: "${CF_ACCOUNT_ID:?CF_ACCOUNT_ID 가 필요합니다}"
: "${CF_API_TOKEN:?CF_API_TOKEN 이 필요합니다}"
command -v curl >/dev/null || { echo "curl 없음" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 없음" >&2; exit 1; }

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_NAME="susingeobu-inbox"
DB_NAME="susingeobu"
COMPAT_DATE="2026-12-01"
API="https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}"

TMP="$(mktemp -d)"; chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT
umask 077
printf 'Authorization: Bearer %s\n' "$CF_API_TOKEN" > "$TMP/auth"

# api METHOD PATH [curl args...] → 응답 JSON을 stdout으로. success가 false면 오류 메시지만 보이고 멈춘다.
api() {
  local method="$1" path="$2"; shift 2
  curl -sS -X "$method" "${API}${path}" -H @"$TMP/auth" "$@" > "$TMP/resp" || { echo "요청 실패: $method $path" >&2; exit 1; }
  python3 - "$TMP/resp" "$method $path" <<'PY' || exit 1
import json, sys
raw = open(sys.argv[1], encoding='utf-8').read()
try:
    j = json.loads(raw)
except Exception:
    sys.stderr.write('JSON 아님: %s\n%s\n' % (sys.argv[2], raw[:300])); sys.exit(1)
if not j.get('success', False):
    sys.stderr.write('API 오류: %s %s\n' % (sys.argv[2], json.dumps(j.get('errors'), ensure_ascii=False))); sys.exit(1)
PY
  cat "$TMP/resp"
}
jget() { python3 -c "import json,sys; j=json.load(sys.stdin); print(eval(sys.argv[1], {'j': j}) or '')" "$1"; }

# 1) D1 데이터베이스: 있으면 쓰고 없으면 만든다
echo "· D1 '${DB_NAME}' 확인"
DB_ID="$(api GET "/d1/database?name=${DB_NAME}" | python3 -c "
import json,sys
j=json.load(sys.stdin)
print(next((d['uuid'] for d in j.get('result') or [] if d.get('name')=='${DB_NAME}'), ''))")"
if [ -z "$DB_ID" ]; then
  echo "· D1 '${DB_NAME}' 만드는 중"
  DB_ID="$(api POST "/d1/database" -H 'Content-Type: application/json' --data "{\"name\":\"${DB_NAME}\"}" | jget "j['result']['uuid']")"
fi
[ -n "$DB_ID" ] || { echo "D1 id를 얻지 못했습니다" >&2; exit 1; }
echo "  D1 id: ${DB_ID}"

# 2) 스키마 적용(IF NOT EXISTS라 다시 돌려도 안전)
echo "· 스키마 적용"
python3 -c "import json,sys; print(json.dumps({'sql': open(sys.argv[1], encoding='utf-8').read()}))" "$DIR/schema.sql" > "$TMP/schema.json"
api POST "/d1/database/${DB_ID}/query" -H 'Content-Type: application/json' --data-binary @"$TMP/schema.json" > /dev/null

# 3) 워커 올리기(모듈). 비밀 바인딩은 secrets API로 따로 넣고 여기서는 keep_bindings로 유지한다.
echo "· 워커 '${SCRIPT_NAME}' 올리는 중"
python3 - "$DB_ID" "$COMPAT_DATE" > "$TMP/metadata.json" <<'PY'
import json, sys
print(json.dumps({
    "main_module": "worker.js",
    "compatibility_date": sys.argv[2],
    "bindings": [
        {"type": "d1", "name": "DB", "id": sys.argv[1]},
        {"type": "ai", "name": "AI"},
    ],
    "keep_bindings": ["secret_text"],
}))
PY
api PUT "/workers/scripts/${SCRIPT_NAME}" \
  -F "metadata=@${TMP}/metadata.json;type=application/json" \
  -F "worker.js=@${DIR}/worker.js;type=application/javascript+module" > /dev/null

# 3-1) 10분마다 사연 더미를 편성한다(크론). 무료 등급 범위.
echo "· 크론 설정(10분마다 편성, 매일 09:10 KST 몰트북 소식)"
api PUT "/workers/scripts/${SCRIPT_NAME}/schedules" -H 'Content-Type: application/json' --data '[{"cron":"*/10 * * * *"},{"cron":"10 0 * * *"}]' > /dev/null

# 4) 비밀(환경 변수에 있을 때만). 값은 stdin으로 넘긴다.
put_secret() {
  local name="$1" value="$2"
  SECRET_NAME="$name" SECRET_VALUE="$value" python3 -c "import json,os; print(json.dumps({'name': os.environ['SECRET_NAME'], 'text': os.environ['SECRET_VALUE'], 'type': 'secret_text'}))" \
    | api PUT "/workers/scripts/${SCRIPT_NAME}/secrets" -H 'Content-Type: application/json' --data-binary @- > /dev/null
  echo "  비밀 ${name} 설정됨"
}
if [ -n "${ADMIN_TOKEN:-}" ]; then put_secret ADMIN_TOKEN "$ADMIN_TOKEN"; else echo "  ADMIN_TOKEN 없음: 기존 값 유지(처음이면 /held, /release 비활성)"; fi
if [ -n "${SALT:-}" ]; then put_secret SALT "$SALT"; fi

# 5) workers.dev 주소 켜기
echo "· workers.dev 켜기"
api POST "/workers/scripts/${SCRIPT_NAME}/subdomain" -H 'Content-Type: application/json' --data '{"enabled":true}' > /dev/null
SUB="$(api GET "/workers/subdomain" | jget "j['result']['subdomain']" || true)"
if [ -n "$SUB" ]; then
  URL="https://${SCRIPT_NAME}.${SUB}.workers.dev"
  echo "완료: ${URL}"
  echo "확인: curl -s ${URL}/time"
  echo "index.html 의 <body data-inbox=\"${URL}\"> 로 연결합니다."
else
  echo "완료. 계정의 workers.dev 하위 도메인이 아직 없으면 대시보드 Workers 첫 화면에서 한 번 정해 주세요."
fi
