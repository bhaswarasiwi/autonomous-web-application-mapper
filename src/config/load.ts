import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ConfigError } from '../util/index.js';
import { ConfigSchema, type AppConfig } from './schema.js';

export function loadConfig(configPath: string): AppConfig {
  const absPath = resolve(configPath);
  let raw: unknown;
  try {
    const text = readFileSync(absPath, 'utf-8');
    raw = parseYaml(text);
  } catch (err) {
    throw new ConfigError(`Cannot read config at ${absPath}: ${String(err)}`);
  }

  const result = ConfigSchema.safeParse(raw);
  if (!result.success) {
    const msg = result.error.errors.map((e) => `  ${e.path.join('.')}: ${e.message}`).join('\n');
    throw new ConfigError(`Config validation failed:\n${msg}`);
  }

  const cfg = result.data;

  // Validate: base_url origin must appear in allowed_origins
  const baseOrigin = new URL(cfg.target.base_url).origin;
  if (!cfg.target.allowed_origins.includes(baseOrigin)) {
    throw new ConfigError(
      `target.base_url origin "${baseOrigin}" must appear in target.allowed_origins`,
    );
  }

  // Validate: role names unique
  const names = cfg.roles.map((r) => r.name);
  const dupNames = names.filter((n, i) => names.indexOf(n) !== i);
  if (dupNames.length > 0) {
    throw new ConfigError(`Duplicate role names: ${dupNames.join(', ')}`);
  }

  // Add guest role if absent
  if (!cfg.roles.find((r) => r.name === 'guest')) {
    cfg.roles.unshift({ name: 'guest', auth: 'none', seed_urls: [] });
  }

  // Validate: credentials_env variables must exist for form-auth roles
  for (const role of cfg.roles) {
    if (role.auth === 'form') {
      const emailVar = role.credentials_env.email;
      const passVar = role.credentials_env.password;
      if (!process.env[emailVar] || !process.env[passVar]) {
        throw new ConfigError(
          `Role "${role.name}" requires env vars ${emailVar} and ${passVar} to be set.`,
        );
      }
    }
  }

  return cfg;
}

export function configWithoutSecrets(cfg: AppConfig): unknown {
  return JSON.parse(
    JSON.stringify(cfg, (key, val) => {
      if (key === 'credentials_env') return '[REDACTED]';
      return val;
    }),
  );
}
