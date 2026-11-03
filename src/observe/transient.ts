import type { Page } from 'playwright';
import type { Db } from '../store/db.js';
import type { AppConfig } from '../config/schema.js';
import { normalizeText } from '../util/index.js';

export interface TransientMutation {
  tag: string;
  role: string | null;
  id: string | null;
  className: string;
  text: string;
  timestamp: number;
}

export type TransientKind = 'toast' | 'tooltip' | 'hint' | 'banner' | 'inline_message' | null;
export type TransientSeverity = 'info' | 'success' | 'warning' | 'error' | 'unknown';

export interface TransientObservation {
  kind: NonNullable<TransientKind>;
  severity: TransientSeverity;
  textNormalized: string;
  textRaw: string;
  roleAttr: string | null;
}

const TOAST_CLASSES = /toast|snackbar|notify|alert-box/i;
const TOOLTIP_CLASSES = /tooltip|popover|hint/i;
const BANNER_CLASSES = /banner|announcement/i;

const ERROR_WORDS = /error|fail|invalid|wrong|required|bad|timeout/i;
const SUCCESS_WORDS = /success|saved|created|updated|deleted|ok/i;
const WARNING_WORDS = /warning|warn|caution|careful/i;

export function classifyMutation(m: TransientMutation, cfg: AppConfig): TransientObservation | null {
  if (!m.text) return null; // Ignore empty text additions

  let kind: TransientKind = null;

  // 1. Roles
  if (m.role === 'alert' || m.role === 'status') kind = 'toast';
  else if (m.role === 'tooltip') kind = 'tooltip';
  else if (m.role === 'banner') kind = 'banner';

  // 2. Classes
  if (!kind) {
    if (TOAST_CLASSES.test(m.className)) kind = 'toast';
    else if (TOOLTIP_CLASSES.test(m.className)) kind = 'tooltip';
    else if (BANNER_CLASSES.test(m.className)) kind = 'banner';
  }

  // 3. Extra Config Selectors
  if (!kind) {
    const extraToasts = cfg.observe.toast_selectors_extra;
    const isExtraToast = extraToasts.some(sel => {
      // Very basic class matching for extra selectors in this context
      const selClass = sel.replace('.', ''); 
      return m.className.includes(selClass);
    });
    if (isExtraToast) kind = 'toast';
  }

  if (!kind) return null;

  let severity: TransientSeverity = 'unknown';
  const textLower = m.text.toLowerCase();
  if (ERROR_WORDS.test(textLower)) severity = 'error';
  else if (SUCCESS_WORDS.test(textLower)) severity = 'success';
  else if (WARNING_WORDS.test(textLower)) severity = 'warning';
  else severity = 'info';

  return {
    kind,
    severity,
    textNormalized: normalizeText(m.text, 200),
    textRaw: m.text,
    roleAttr: m.role,
  };
}

export async function drainAndRecordTransient(
  page: Page,
  db: Db,
  runId: number,
  stateId: number,
  transitionId: number | null,
  cfg: AppConfig
): Promise<void> {
  const mutations = await page.evaluate(() => {
    const m = window.__appmap_mutations || [];
    window.__appmap_mutations = []; // drain
    return m;
  }).catch(() => [] as TransientMutation[]);

  const seen = new Set<string>();

  for (const m of mutations) {
    const obs = classifyMutation(m, cfg);
    if (!obs) continue;
    
    // Deduplicate same observation in one drain
    const key = `${obs.kind}:${obs.textNormalized}`;
    if (seen.has(key)) continue;
    seen.add(key);

    db.prepare(`
      INSERT INTO ui_observations (run_id, transition_id, state_id, kind, severity, text_normalized, text_raw, role_attr, observed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(runId, transitionId, stateId, obs.kind, obs.severity, obs.textNormalized, obs.textRaw, obs.roleAttr);
  }
}

declare global {
  interface Window {
    __appmap_mutations?: TransientMutation[];
  }
}
