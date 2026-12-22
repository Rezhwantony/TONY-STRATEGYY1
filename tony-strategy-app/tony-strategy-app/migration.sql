-- run ONCE on the existing database
ALTER TABLE vip_items ADD COLUMN code TEXT;
ALTER TABLE vip_items ADD COLUMN file TEXT;
CREATE TABLE IF NOT EXISTS online_ips(ip TEXT PRIMARY KEY, ts INTEGER);
