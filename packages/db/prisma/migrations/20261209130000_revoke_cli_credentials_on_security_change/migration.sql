CREATE OR REPLACE FUNCTION revoke_cli_credentials_on_security_event()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  row_data JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;

  UPDATE "ApiToken"
  SET "status" = 'revoked', "revokedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "userId" = row_data ->> TG_ARGV[0] AND "status" = 'active';

  UPDATE "DeviceAuthorization"
  SET "status" = 'denied'
  WHERE "userId" = row_data ->> TG_ARGV[0] AND "status" = 'approved';

  RETURN NULL;
END;
$$;

CREATE TRIGGER user_revokes_cli_credentials
AFTER UPDATE OF "email", "disabled" ON "User"
FOR EACH ROW
WHEN (OLD."email" IS DISTINCT FROM NEW."email" OR (NEW."disabled" AND NOT OLD."disabled"))
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('id');

CREATE TRIGGER account_password_revokes_cli_credentials
AFTER UPDATE OF "password" ON "Account"
FOR EACH ROW
WHEN (OLD."password" IS NOT NULL AND OLD."password" IS DISTINCT FROM NEW."password")
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('userId');

CREATE TRIGGER two_factor_reset_revokes_cli_credentials
AFTER UPDATE OF "secret" ON "TwoFactor"
FOR EACH ROW
WHEN (OLD."secret" IS DISTINCT FROM NEW."secret")
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('userId');

CREATE TRIGGER two_factor_removal_revokes_cli_credentials
AFTER DELETE ON "TwoFactor"
FOR EACH ROW
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('userId');

CREATE TRIGGER passkey_removal_revokes_cli_credentials
AFTER DELETE ON "Passkey"
FOR EACH ROW
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('userId');

CREATE TRIGGER account_removal_revokes_cli_credentials
AFTER DELETE ON "Account"
FOR EACH ROW
EXECUTE FUNCTION revoke_cli_credentials_on_security_event('userId');
