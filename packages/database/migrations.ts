import type { DatabaseSync } from 'node:sqlite'
export const migrations = [
  `CREATE TABLE events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
 key TEXT NOT NULL, name TEXT NOT NULL, zone TEXT, source TEXT NOT NULL, quality TEXT NOT NULL,
 value TEXT NOT NULL, previous TEXT, uid TEXT UNIQUE, correlation TEXT, flowId TEXT,
 bookmarked INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX time_idx ON events(at DESC, seq DESC);
 CREATE INDEX series_idx ON events(id,key,at);
 CREATE INDEX kind_idx ON events(kind,at);
 CREATE INDEX resource_idx ON events(id,at);
 CREATE TABLE versions(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL,label TEXT NOT NULL, data TEXT NOT NULL);
 CREATE TABLE states(at INTEGER PRIMARY KEY, version INTEGER NOT NULL REFERENCES versions(seq), data TEXT NOT NULL);
 CREATE TABLE preferences(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
 CREATE TABLE incidents(seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,note TEXT NOT NULL);
 CREATE TABLE audit(at INTEGER NOT NULL, action TEXT NOT NULL);`,
  `CREATE INDEX incident_window ON incidents(start,end);
 CREATE INDEX version_time ON versions(at);`,
  `ALTER TABLE states ADD COLUMN synced_at INTEGER;
 ALTER TABLE states ADD COLUMN event_seq INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE states ADD COLUMN valid_until INTEGER;
 UPDATE states SET synced_at=at, event_seq=COALESCE((SELECT max(seq) FROM events WHERE events.at=states.at),0);
 CREATE INDEX audit_time ON audit(at);`,
  `CREATE INDEX coverage_idx ON states(at,synced_at,valid_until);`,
]
export function migrate(db: DatabaseSync) {
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  if (version > migrations.length) throw Error('Upgrade Homey Lab to read this database')
  for (let i = version; i < migrations.length; i++) {
    try {
      db.exec('BEGIN IMMEDIATE;' + migrations[i] + 'PRAGMA user_version=' + (i + 1) + ';COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}
