import { DatabaseSync } from 'node:sqlite';
import type { DomainEvent, EventEnvelope } from '@theater/protocol';
import { EVENT_SCHEMA_VERSION, EventEnvelope as EventEnvelopeSchema } from '@theater/protocol';
import type { EventStore } from '../ports.js';

/** Ordered schema migrations; index + 1 is the resulting `user_version`. Append only. */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE events (
     run_id TEXT NOT NULL,
     seq INTEGER NOT NULL,
     at TEXT NOT NULL,
     schema_version INTEGER NOT NULL,
     kind TEXT NOT NULL,
     body TEXT NOT NULL,
     PRIMARY KEY (run_id, seq)
   ) STRICT;
   CREATE TRIGGER events_no_update BEFORE UPDATE ON events
     BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
   CREATE TRIGGER events_no_delete BEFORE DELETE ON events
     BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;`,
];

interface EventRow {
  run_id: string;
  seq: number;
  at: string;
  schema_version: number;
  body: string;
}

/** Append-only event log on Node's built-in SQLite. Pass ':memory:' for tests. */
export class SqliteEventStore implements EventStore {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    const { user_version: current } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  append(runId: string, event: DomainEvent, at: Date): EventEnvelope {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const { next } = this.db
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM events WHERE run_id = ?')
        .get(runId) as { next: number };
      const envelope = EventEnvelopeSchema.parse({
        schemaVersion: EVENT_SCHEMA_VERSION,
        runId,
        seq: next,
        at: at.toISOString(),
        event,
      });
      this.db
        .prepare('INSERT INTO events (run_id, seq, at, schema_version, kind, body) VALUES (?, ?, ?, ?, ?, ?)')
        .run(runId, next, envelope.at, envelope.schemaVersion, event.kind, JSON.stringify(envelope.event));
      this.db.exec('COMMIT');
      return envelope;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  read(runId: string, afterSeq: number): EventEnvelope[] {
    const rows = this.db
      .prepare('SELECT run_id, seq, at, schema_version, body FROM events WHERE run_id = ? AND seq > ? ORDER BY seq')
      .all(runId, afterSeq) as unknown as EventRow[];
    return rows.map((row) =>
      EventEnvelopeSchema.parse({
        schemaVersion: row.schema_version,
        runId: row.run_id,
        seq: row.seq,
        at: row.at,
        event: JSON.parse(row.body),
      }),
    );
  }

  /** Run ids in the order their first event was recorded (rowid grows with each append). */
  runIds(): string[] {
    const rows = this.db.prepare('SELECT run_id FROM events GROUP BY run_id ORDER BY MIN(rowid)').all() as Array<{ run_id: string }>;
    return rows.map((r) => r.run_id);
  }

  close(): void {
    this.db.close();
  }
}
