import { deploymentSecretProblems } from './deployment-secrets';

describe('deploymentSecretProblems', () => {
  const strong = 'a3f1c9e07b2d4e6f8a1b3c5d7e9f0a2b';
  it('accepts real values', () => {
    expect(
      deploymentSecretProblems({
        NODE_ENV: 'production',
        INTEGRATION_SECRET_KEY: strong,
        DATABASE_URL: `postgresql://nodedr:${strong}@postgres:5432/db`,
      }),
    ).toEqual({ fatal: [], warnings: [] });
  });
  it('refuses the .env.example integration key and short keys', () => {
    for (const k of ['change-me-to-another-long-random-string', 'short']) {
      expect(
        deploymentSecretProblems({ INTEGRATION_SECRET_KEY: k }).fatal,
      ).toHaveLength(1);
    }
    expect(deploymentSecretProblems({}).fatal).toEqual([]);
  });
  it('warns about a default database password in production only', () => {
    const url = 'postgresql://nodedr:nodedr_dev_pw@postgres:5432/db';
    expect(
      deploymentSecretProblems({ NODE_ENV: 'production', DATABASE_URL: url })
        .warnings,
    ).toHaveLength(1);
    expect(
      deploymentSecretProblems({ NODE_ENV: 'development', DATABASE_URL: url })
        .warnings,
    ).toEqual([]);
  });
  it('never echoes the secret', () => {
    const r = deploymentSecretProblems({
      NODE_ENV: 'production',
      INTEGRATION_SECRET_KEY: 'changeme-xyz-123456',
      DATABASE_URL: 'postgresql://nodedr:changeme-db-pw@postgres:5432/db',
    });
    expect(JSON.stringify(r)).not.toMatch(/changeme-xyz|changeme-db/);
  });
});
