-- Repeatable: least-privilege grants for the runtime application role. Re-applied after every migration run.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'audit_app') THEN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO audit_app', current_database());
    GRANT USAGE ON SCHEMA public TO audit_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO audit_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO audit_app;
    -- Append-only stores: the application role may only read and append.
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM audit_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON status_history FROM audit_app;
    -- Migration bookkeeping is invisible to the application.
    REVOKE ALL ON schema_migrations FROM audit_app;
    -- The application never needs DDL.
    REVOKE CREATE ON SCHEMA public FROM audit_app;
  END IF;
END $$;
