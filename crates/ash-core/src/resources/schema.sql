CREATE TABLE study_resource_revisions(
 item TEXT NOT NULL, channel TEXT NOT NULL, revision TEXT PRIMARY KEY,
 parents TEXT NOT NULL, payload TEXT NOT NULL, deleted INTEGER NOT NULL CHECK(deleted IN(0,1)),
 device TEXT NOT NULL, created INTEGER NOT NULL, digest TEXT NOT NULL, UNIQUE(item,channel,revision)
);
CREATE TABLE study_resource_heads(
 item TEXT NOT NULL, channel TEXT NOT NULL, revision TEXT NOT NULL,
 PRIMARY KEY(item,channel,revision),
 FOREIGN KEY(item,channel,revision) REFERENCES study_resource_revisions(item,channel,revision)
);
CREATE TABLE study_resource_drafts(item TEXT PRIMARY KEY, payload TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE study_resource_outbox(seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, uploaded INTEGER NOT NULL DEFAULT 0);
CREATE TABLE study_resource_applied(device TEXT NOT NULL, seq INTEGER NOT NULL, revision TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, PRIMARY KEY(device,seq));
CREATE TABLE resource_receipts(id TEXT PRIMARY KEY, hash TEXT NOT NULL, response TEXT NOT NULL);
CREATE TABLE osce_runs(
 id TEXT PRIMARY KEY, item TEXT NOT NULL, revision TEXT NOT NULL,
 scheduled INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN('open','done','abandoned')),
 paused INTEGER NOT NULL, seq INTEGER NOT NULL, updated INTEGER NOT NULL, log TEXT UNIQUE, rating INTEGER, due INTEGER
);
CREATE UNIQUE INDEX osce_single_run ON osce_runs(status) WHERE status='open';
CREATE TABLE osce_run_steps(
 run TEXT NOT NULL REFERENCES osce_runs(id), ordinal INTEGER NOT NULL CHECK(ordinal>0),
 node TEXT NOT NULL, revealed INTEGER NOT NULL, mark TEXT, choice TEXT, elapsed INTEGER CHECK(elapsed>=0),
 PRIMARY KEY(run,ordinal)
);
CREATE TABLE study_resource_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),device TEXT NOT NULL);
