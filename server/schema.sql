CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);

CREATE TABLE IF NOT EXISTS zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  zone_group TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS lost_reports (
  id TEXT PRIMARY KEY,
  ref_code TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  brand TEXT,
  color TEXT,
  zone_id TEXT NOT NULL,
  lost_at TEXT NOT NULL,
  private_details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lost_owner ON lost_reports(owner_id);
CREATE INDEX IF NOT EXISTS idx_lost_status ON lost_reports(status);
CREATE INDEX IF NOT EXISTS idx_lost_category ON lost_reports(category);
CREATE INDEX IF NOT EXISTS idx_lost_zone ON lost_reports(zone_id);
CREATE INDEX IF NOT EXISTS idx_lost_lost_at ON lost_reports(lost_at);

CREATE TABLE IF NOT EXISTS found_items (
  id TEXT PRIMARY KEY,
  ref_code TEXT NOT NULL UNIQUE,
  logged_by TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  brand TEXT,
  color TEXT,
  zone_id TEXT NOT NULL,
  found_at TEXT NOT NULL,
  storage_location TEXT,
  photo_data TEXT,
  photo_type TEXT,
  photo_hash TEXT,
  ai_suggested INTEGER NOT NULL DEFAULT 0,
  quick_log INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_storage',
  created_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_found_logged_by ON found_items(logged_by);
CREATE INDEX IF NOT EXISTS idx_found_status ON found_items(status);
CREATE INDEX IF NOT EXISTS idx_found_category ON found_items(category);
CREATE INDEX IF NOT EXISTS idx_found_zone ON found_items(zone_id);
CREATE INDEX IF NOT EXISTS idx_found_found_at ON found_items(found_at);

CREATE TABLE IF NOT EXISTS found_private_notes (
  found_item_id TEXT PRIMARY KEY,
  notes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  lost_report_id TEXT NOT NULL,
  found_item_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  reasons TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'candidate',
  reviewed_by TEXT,
  reviewed_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (lost_report_id, found_item_id)
);
CREATE INDEX IF NOT EXISTS idx_matches_lost ON matches(lost_report_id);
CREATE INDEX IF NOT EXISTS idx_matches_found ON matches(found_item_id);
CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
CREATE INDEX IF NOT EXISTS idx_matches_queue ON matches(status, score DESC);

CREATE TABLE IF NOT EXISTS handovers (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL UNIQUE,
  handed_by TEXT NOT NULL,
  handed_to_name TEXT NOT NULL,
  id_checked INTEGER NOT NULL DEFAULT 0,
  handed_at TEXT NOT NULL,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_handovers_handed_at ON handovers(handed_at);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  match_id TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, match_id, type)
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
