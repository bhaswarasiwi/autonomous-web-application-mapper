import { z } from 'zod';

const LoginSelectorsSchema = z.object({
  trigger: z.string().nullable().default(null),
  email: z.string().nullable().default(null),
  password: z.string().nullable().default(null),
  submit: z.string().nullable().default(null),
});

const SuccessSchema = z.object({
  url_not_matches: z.string().nullable().default(null),
  selector: z.string().nullable().default(null),
});

const RoleSchema = z.discriminatedUnion('auth', [
  z.object({
    name: z.string().min(1),
    auth: z.literal('none'),
    seed_urls: z.array(z.string()).default(['/']),
  }),
  z.object({
    name: z.string().min(1),
    auth: z.literal('form'),
    login_url: z.string().url(),
    credentials_env: z.object({ email: z.string(), password: z.string() }),
    login_selectors: LoginSelectorsSchema.default({}),
    success: SuccessSchema.default({}),
    seed_urls: z.array(z.string()).default(['/']),
  }),
]);

export const ConfigSchema = z.object({
  target: z.object({
    env_name: z.string().default('staging'),
    base_url: z.string().url(),
    allowed_origins: z.array(z.string()).min(1),
    passthrough_origins: z.array(z.string()).default([]),
    hash_routing: z.boolean().default(false),
    ignore_url_patterns: z
      .array(z.string())
      .default(["/logout", "\\.(pdf|zip|csv|xlsx|docx)(\\?|$)"]),
    path_param_patterns: z.array(z.string()).default([]),
    test_id_attribute: z.string().default('data-testid'),
  }),

  roles: z.array(RoleSchema).default([{ name: 'guest', auth: 'none', seed_urls: [] }]),

  limits: z.object({
    max_depth: z.number().int().positive().default(8),
    max_states: z.number().int().positive().default(2000),
    max_actions_per_state: z.number().int().positive().default(200),
    max_run_minutes: z.number().positive().default(120),
    max_redirect_hops: z.number().int().positive().default(10),
    repeated_group_sample: z.number().int().positive().default(1),
    hover_budget_per_state: z.number().int().positive().default(20),
  }).default({}),

  timing: z.object({
    action_timeout_ms: z.number().int().positive().default(10000),
    navigation_timeout_ms: z.number().int().positive().default(30000),
    settle_ms: z.number().int().positive().default(800),
    stable_max_wait_ms: z.number().int().positive().default(5000),
    observe_window_ms: z.number().int().positive().default(1500),
    delay_between_actions_ms: z.number().int().nonnegative().default(300),
  }).default({}),

  safety: z.object({
    blocked_destructive: z.union([z.literal(0), z.literal(1)]).default(1),
    destructive_patterns_extra: z.array(z.string()).default([]),
    probe_validation: z.boolean().default(false),
  }).default({}),

  observe: z.object({
    toast_selectors_extra: z.array(z.string()).default([]),
    overlay_selectors_extra: z.array(z.string()).default([]),
    tooltip_trigger_selectors_extra: z.array(z.string()).default([]),
  }).default({}),

  fingerprint: z.object({
    ignore_selectors: z.array(z.string()).default([]),
    extra_selectors: z.array(z.string()).default([]),
  }).default({}),

  access_probe: z.object({
    enabled: z.boolean().default(true),
    max_per_role: z.number().int().positive().default(300),
  }).default({}),

  browser: z.object({
    headless: z.boolean().default(true),
    viewport: z.object({ width: z.number().int(), height: z.number().int() }).default({ width: 1366, height: 900 }),
    locale: z.string().default('en-US'),
    slow_mo_ms: z.number().int().nonnegative().default(0),
    extra_http_headers: z.record(z.string()).default({}),
  }).default({}),

  output: z.object({
    dir: z.string().default('./.appmap'),
    save_html: z.boolean().default(true),
    save_aria: z.boolean().default(true),
    save_screenshots: z.boolean().default(true),
    module_rules: z
      .array(z.object({ name: z.string(), match: z.string() }))
      .default([]),
  }).default({}),
});

export type AppConfig = z.infer<typeof ConfigSchema>;
export type RoleConfig = AppConfig['roles'][number];
