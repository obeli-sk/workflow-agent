-- One row per session; `id` is the session workflow's execution ID, so a
-- child session's ID extends its parent's. `name` is the slug it was created
-- with or last renamed to.
CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    name TEXT,
    created_at TEXT NOT NULL
) STRICT;

CREATE INDEX sessions_created_at ON sessions (created_at);

-- Everything a session publishes, in order: the transcript the UI and peer
-- sessions read. `payload` is one obelisk-agent:db/sessions session-event as
-- JSON, e.g. {"user_message": {"id": "...", "text": "...", "turn_index": 0}}.
CREATE TABLE events (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (session_id, seq)
) STRICT, WITHOUT ROWID;

-- The accepted LLM calls of a session, in order: what each sent since the
-- previous one and the assistant reply, both JSON arrays of messages/blocks.
CREATE TABLE llm_history (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    delta_json TEXT NOT NULL,
    content_json TEXT NOT NULL,
    PRIMARY KEY (session_id, idx)
) STRICT, WITHOUT ROWID;
