-- The tables a data export of 2.9 wrote, as that release made them.
CREATE TABLE ssh_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  connection_type TEXT NOT NULL DEFAULT 'ssh',
  name TEXT,
  ip TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  folder TEXT,
  tags TEXT,
  pin INTEGER NOT NULL DEFAULT 0,
  auth_type TEXT NOT NULL,
  force_keyboard_interactive TEXT,
  password TEXT,
  key TEXT,
  key_password TEXT,
  key_type TEXT,
  sudo_password TEXT,
  credential_id INTEGER,
  override_credential_username INTEGER,
  jump_hosts TEXT,
  status_check_enabled INTEGER NOT NULL DEFAULT 1,
  status_check_interval INTEGER,
  terminal_config TEXT,
  ssh_options TEXT,
  quick_actions TEXT,
  notes TEXT,
  use_socks5 INTEGER,
  socks5_host TEXT,
  socks5_port INTEGER,
  socks5_username TEXT,
  socks5_password TEXT,
  socks5_proxy_chain TEXT,
  port_knock_sequence TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE plugin_settings (
  plugin_id TEXT NOT NULL,
  host_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT
);

CREATE TABLE host_protocol_auth (
  host_id INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  auth_type TEXT NOT NULL,
  credential_id INTEGER,
  username TEXT,
  password TEXT,
  fields TEXT
);

CREATE TABLE ssh_credentials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  folder TEXT,
  tags TEXT,
  auth_type TEXT NOT NULL,
  username TEXT,
  password TEXT,
  key TEXT,
  private_key TEXT,
  public_key TEXT,
  key_password TEXT,
  key_type TEXT,
  detected_key_type TEXT,
  usage_count INTEGER NOT NULL DEFAULT 0,
  last_used TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
