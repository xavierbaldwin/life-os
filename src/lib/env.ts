// Centralised environment access. Fails loudly when a required value is missing.

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const env = {
  get databaseUrl() { return req('DATABASE_URL'); },
  get appUrl() { return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''); },
  get appPassword() { return req('APP_PASSWORD'); },
  get sessionSecret() { return req('SESSION_SECRET'); },
  get ingestToken() { return req('INGEST_TOKEN'); },
  get mcpSecret() { return req('MCP_SECRET'); },
  get whoopClientId() { return process.env.WHOOP_CLIENT_ID || ''; },
  get whoopClientSecret() { return process.env.WHOOP_CLIENT_SECRET || ''; },
  get tz() { return process.env.TZ_LOCAL || 'America/Toronto'; },
};
