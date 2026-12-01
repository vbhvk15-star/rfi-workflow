BEGIN;

GRANT CONNECT ON DATABASE rodic TO rodic_app;
GRANT USAGE ON SCHEMA public TO rodic_app;
GRANT SELECT, INSERT, UPDATE ON users, packages, package_members, package_layers,
  layer_curing_rules, rfi_series, rfi_revisions, rfi_segments, monthly_plans TO rodic_app;
GRANT DELETE ON package_members, package_layers, layer_curing_rules, rfi_segments,
  monthly_plans TO rodic_app;
GRANT SELECT, INSERT ON audit_events TO rodic_app;

COMMIT;
