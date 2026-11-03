import { z } from 'zod';

// ─── Synthetic Action & Step Schema ──────────────────────────────────────────

export const SyntheticStepActionSchema = z.enum([
  'click',
  'fill',
  'navigate',
  'hover',
  'wait',
  'assert',
]);

export type SyntheticStepAction = z.infer<typeof SyntheticStepActionSchema>;

export const SyntheticStepSchema = z.object({
  action: SyntheticStepActionSchema,
  target: z.string().min(1, 'Target locator, element name, or route must not be empty'),
  value: z.string().optional(),
  expected_outcome: z.string().optional(),
  security_flag: z.boolean().optional(),
  wait_ms: z.number().int().nonnegative().optional(),
});

export type SyntheticStep = z.infer<typeof SyntheticStepSchema>;

// ─── Synthetic Scenario Schema ───────────────────────────────────────────────

export const SyntheticScenarioPrioritySchema = z.enum(['critical', 'high', 'medium', 'low']);
export type SyntheticScenarioPriority = z.infer<typeof SyntheticScenarioPrioritySchema>;

export const SyntheticScenarioSchema = z.object({
  name: z.string().min(1, 'Scenario name is required'),
  description: z.string().optional(),
  priority: SyntheticScenarioPrioritySchema.default('medium'),
  tags: z.array(z.string()).default([]),
  start_route: z.string().optional(),
  start_state_id: z.number().int().positive().optional(),
  steps: z.array(SyntheticStepSchema).min(1, 'At least one step is required'),
});

export type SyntheticScenario = z.infer<typeof SyntheticScenarioSchema>;

export const SyntheticScenariosObjectSchema = z.object({
  scenarios: z.array(SyntheticScenarioSchema).min(1, 'Scenarios array cannot be empty'),
});

export const SyntheticScenariosListSchema = z
  .array(SyntheticScenarioSchema)
  .min(1, 'Scenarios list cannot be empty');

export const SyntheticScenariosFileSchema = z
  .union([SyntheticScenariosObjectSchema, SyntheticScenariosListSchema])
  .transform((val) => (Array.isArray(val) ? { scenarios: val } : val));

export type SyntheticScenariosFile = z.infer<typeof SyntheticScenariosFileSchema>;

// ─── AI Prompt Export Manifest Schema ────────────────────────────────────────

export const AiPromptChunkMetaSchema = z.object({
  filename: z.string().min(1),
  tokenCount: z.number().int().nonnegative(),
  targetRoutes: z.array(z.string()),
  stateCount: z.number().int().nonnegative(),
});

export type AiPromptChunkMeta = z.infer<typeof AiPromptChunkMetaSchema>;

export const AiPromptManifestSchema = z.object({
  runId: z.number().int().positive(),
  generatedAt: z.string(),
  totalTokens: z.number().int().nonnegative(),
  chunkCount: z.number().int().nonnegative(),
  chunks: z.array(AiPromptChunkMetaSchema),
});

export type AiPromptManifest = z.infer<typeof AiPromptManifestSchema>;

// ─── Validation Helpers ──────────────────────────────────────────────────────

export interface ValidationResult {
  success: boolean;
  data?: SyntheticScenario[];
  errors?: string[];
}

/**
 * Validate synthetic scenario JSON file content against the schema.
 * Returns formatted human-friendly errors if invalid.
 */
export function validateSyntheticScenarios(input: unknown): ValidationResult {
  if (input === null || typeof input !== 'object') {
    return {
      success: false,
      errors: ['Input must be a JSON object or array of scenarios'],
    };
  }

  const parser = Array.isArray(input)
    ? SyntheticScenariosListSchema
    : SyntheticScenariosObjectSchema;

  const parsed = parser.safeParse(input);
  if (parsed.success) {
    const scenarios = Array.isArray(parsed.data) ? parsed.data : parsed.data.scenarios;
    return {
      success: true,
      data: scenarios,
    };
  }

  const errors = parsed.error.issues.map((issue) => {
    const pathStr = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `[${pathStr}] ${issue.message}`;
  });

  return {
    success: false,
    errors,
  };
}
