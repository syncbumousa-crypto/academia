-- ROADMAP-MCP2: مساحةُ الملخّص المبرمَجة — ملفّاتٌ بمفتاح محتواها، وإيداعاتٌ كـgit، ورأسٌ لكلّ مساهمة
CREATE TABLE IF NOT EXISTS space_blobs (
  h  text PRIMARY KEY,          -- sha256 المحتوى
  body text NOT NULL,           -- النصّ، أو 'b64:' ثمّ بِتاتٌ بـbase64
  n  integer NOT NULL,          -- الحجم بالبايت
  ts bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS space_commits (
  id text PRIMARY KEY,
  com text NOT NULL DEFAULT '',
  uid text NOT NULL,
  code text NOT NULL,
  parent text,
  tree text NOT NULL,           -- JSON {path: h}
  msg text NOT NULL DEFAULT '',
  author text NOT NULL DEFAULT '',
  ts bigint NOT NULL,
  n integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS space_commits_owner ON space_commits (com, uid, code, ts DESC);
CREATE INDEX IF NOT EXISTS space_commits_uid_ts ON space_commits (uid, ts);
CREATE TABLE IF NOT EXISTS space_heads (
  com text NOT NULL DEFAULT '',
  uid text NOT NULL,
  code text NOT NULL,
  head text,
  pub text,
  mode text NOT NULL DEFAULT 'org',
  ts bigint NOT NULL,
  PRIMARY KEY (com, uid, code)
);
ALTER TABLE space_blobs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_heads   ENABLE ROW LEVEL SECURITY;
