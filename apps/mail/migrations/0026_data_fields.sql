-- Migration number: 0026 	 2026-12-24
-- PRD 37, phase 1: a list field can be of type 'data', any JSON a shop or app keeps about someone (their orders,
-- products picked for them), written through the API and used by campaign logic. Values stay where they are, in
-- subscribers.fields; only the list of allowed types changes, which in SQLite means making the table again.
-- Nothing references list_fields, so its rows move over as they are.

PRAGMA defer_foreign_keys = on;

CREATE TABLE list_fields_new (
  list_id  TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  key      TEXT NOT NULL,                      -- the variable's name: {{company}}
  label    TEXT NOT NULL,
  type     TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'number', 'date', 'data')),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (list_id, key)
);

INSERT INTO list_fields_new (list_id, key, label, type, position) SELECT list_id, key, label, type, position FROM list_fields;
DROP TABLE list_fields;
ALTER TABLE list_fields_new RENAME TO list_fields;
