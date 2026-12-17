// RestroFlow (phase 7): catch placeholder secrets copied from .env.example.
// Never includes a secret value in a message.

const PLACEHOLDER =
  /^(change-?me|changeme|nodedr_dev_pw|password|secret|your-)/i;

export function deploymentSecretProblems(env: NodeJS.ProcessEnv): {
  fatal: string[];
  warnings: string[];
} {
  const fatal: string[] = [];
  const warnings: string[] = [];

  const key = (env.INTEGRATION_SECRET_KEY ?? '').trim();
  if (key && (PLACEHOLDER.test(key) || key.length < 16)) {
    fatal.push(
      'INTEGRATION_SECRET_KEY is a placeholder or shorter than 16 characters. Set a random value (openssl rand -hex 32).',
    );
  }

  if (env.NODE_ENV === 'production' && env.DATABASE_URL) {
    let password = '';
    try {
      password = decodeURIComponent(new URL(env.DATABASE_URL).password);
    } catch {
      // Not a URL Prisma would accept either; Prisma reports it.
    }
    if (!password || PLACEHOLDER.test(password) || password.length < 16) {
      warnings.push(
        'The database password is a default/placeholder or shorter than 16 characters. Rotate it: scripts/restroflow/rotate-secrets.sh db',
      );
    }
  }
  return { fatal, warnings };
}
