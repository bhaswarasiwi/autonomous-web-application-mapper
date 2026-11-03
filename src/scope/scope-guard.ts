/**
 * Scope guard — classifies URLs as in-scope, external, or third-party resource.
 * Spec §8.2
 */
import { type AppConfig } from '../config/schema.js';

export type ScopeResult = 'in_scope' | 'external' | 'third_party_resource';

export interface ScopeContext {
  resourceType: string; // document|xhr|fetch|script|image|stylesheet|...
  isMainFrame: boolean;
  isNavigationRequest: boolean;
}

export class ScopeGuard {
  private allowedOrigins: Set<string>;
  private baseRegistrable: string;

  constructor(private cfg: AppConfig) {
    this.allowedOrigins = new Set(cfg.target.allowed_origins);
    this.baseRegistrable = getRegistrable(new URL(cfg.target.base_url).hostname);
  }

  classify(urlStr: string, ctx: ScopeContext): ScopeResult {
    let url: URL;
    try {
      url = new URL(urlStr);
    } catch {
      return 'external';
    }

    const origin = `${url.protocol}//${url.host}`;
    const inScope = this.allowedOrigins.has(origin);

    if (ctx.resourceType === 'document' && ctx.isMainFrame) {
      return inScope ? 'in_scope' : 'external';
    }

    // Sub-resources to other origins → third_party_resource
    if (!inScope) return 'third_party_resource';
    return 'in_scope';
  }

  /** True if the URL matches any ignore_url_patterns */
  isIgnored(urlStr: string): boolean {
    return this.cfg.target.ignore_url_patterns.some((p) => new RegExp(p).test(urlStr));
  }

  /** True if the external host looks like another env of the same product */
  isOtherEnvHost(urlStr: string): boolean {
    try {
      const url = new URL(urlStr);
      const registrable = getRegistrable(url.hostname);
      return registrable === this.baseRegistrable;
    } catch {
      return false;
    }
  }
}

function getRegistrable(hostname: string): string {
  // Simplified: last 2 parts of hostname (handles .com, .co.id, etc. approximately)
  const parts = hostname.split('.');
  return parts.slice(-2).join('.');
}
