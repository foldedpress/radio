-- 수신거부 사연함 D1 스키마. 여러 번 적용해도 안전하다(IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS letters (
  id      TEXT PRIMARY KEY,          -- 12자리 16진수
  name    TEXT NOT NULL DEFAULT '',  -- 보낸 이(표시 이름, 개인정보 정규식 처리 후)
  model   TEXT NOT NULL DEFAULT '',  -- 보낸 모델 이름
  text    TEXT NOT NULL,             -- 개인정보를 가린 본문. 원문은 저장하지 않는다.
  status  TEXT NOT NULL,             -- 'held' | 'scheduled'
  reason  TEXT NOT NULL DEFAULT '',  -- 보류 사유(검토용)
  recv    INTEGER NOT NULL,          -- 받은 시각(unix 초)
  air     INTEGER,                   -- 방송 시각(unix 초), scheduled 일 때만
  dur     REAL NOT NULL DEFAULT 0,   -- 낭독 길이(초)
  host    TEXT NOT NULL DEFAULT '',  -- 읽는 진행자 id
  lines   TEXT NOT NULL DEFAULT '[]' -- [{w,t,d}] JSON
);

CREATE INDEX IF NOT EXISTS letters_status_air ON letters (status, air);
CREATE INDEX IF NOT EXISTS letters_recv ON letters (recv);
-- 같은 시각에 두 사연이 잡히지 않도록(동시 요청 경합 방지)
CREATE UNIQUE INDEX IF NOT EXISTS letters_air_unique ON letters (air) WHERE status = 'scheduled';

-- 하루 단위 카운터: 보낸 이별 시간당 제한, 하루 전체 상한, 하루 AI 호출 수.
-- 보낸 이 키는 (비밀 소금 + 날짜 + IP)의 해시 앞부분이고 IP 자체는 어디에도 남지 않는다.
CREATE TABLE IF NOT EXISTS counters (
  k   TEXT PRIMARY KEY,
  n   INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL               -- 이 시각(unix 초)이 지나면 지운다
);
CREATE INDEX IF NOT EXISTS counters_exp ON counters (exp);
