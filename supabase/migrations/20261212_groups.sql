-- مجموعاتُ المادّة: محادثاتٌ لكلّ مادّةٍ في كلّ مجتمع (عامّةٌ أو خاصّة)
CREATE TABLE IF NOT EXISTS cgroups (
  id text PRIMARY KEY,
  com text NOT NULL DEFAULT '',
  code text NOT NULL,
  name text NOT NULL,
  descr text NOT NULL DEFAULT '',
  vis text NOT NULL DEFAULT 'pub',      -- pub | priv
  owner text NOT NULL,
  pin text,                              -- معرّفُ الرسالة المثبّتة
  ts bigint NOT NULL,
  last_ts bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS cgroups_course ON cgroups (com, code, last_ts DESC);

CREATE TABLE IF NOT EXISTS cgroup_members (
  gid text NOT NULL REFERENCES cgroups(id) ON DELETE CASCADE,
  uid text NOT NULL,
  role text NOT NULL DEFAULT 'member',  -- owner | member | pending
  joined bigint NOT NULL,
  last_read bigint NOT NULL DEFAULT 0,
  seen bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (gid, uid)
);
CREATE INDEX IF NOT EXISTS cgroup_members_uid ON cgroup_members (uid);

CREATE TABLE IF NOT EXISTS cgroup_msgs (
  id text PRIMARY KEY,
  gid text NOT NULL REFERENCES cgroups(id) ON DELETE CASCADE,
  uid text NOT NULL,
  txt text NOT NULL,
  reply text,
  ts bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS cgroup_msgs_gid_ts ON cgroup_msgs (gid, ts);

ALTER TABLE cgroups        ENABLE ROW LEVEL SECURITY;
ALTER TABLE cgroup_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE cgroup_msgs    ENABLE ROW LEVEL SECURITY;
