-- 정원·중복·오픈 시각의 최종 판정은 모두 여기 제약과 쿼리가 한다.
CREATE TABLE events (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  held_at TIMESTAMPTZ,
  capacity INT NOT NULL,
  remaining INT NOT NULL CHECK (remaining >= 0),
  opens_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  wait_limit INT NOT NULL DEFAULT 0,
  issued INT NOT NULL DEFAULT 0
);

CREATE TABLE registrations (
  id BIGSERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES events(id),
  student_id TEXT NOT NULL,
  pin_hash TEXT,
  ticket_no INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, student_id)
);
CREATE INDEX registrations_student ON registrations (student_id);

CREATE TABLE waitlist (
  id BIGSERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES events(id),
  student_id TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, student_id)
);
CREATE INDEX waitlist_order ON waitlist (event_id, id);
CREATE INDEX waitlist_student ON waitlist (student_id);

CREATE TABLE pin_attempts (
  student_id TEXT PRIMARY KEY,
  fails INT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL
);
