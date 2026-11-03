import type { BrowserContext, Page } from 'playwright';
import type { RoleConfig } from '../config/schema.js';

export interface AuthStrategy {
  login(page: Page, context: BrowserContext): Promise<boolean>;
  isSessionValid(page: Page): Promise<boolean>;
}

export function isGuestRole(
  role: RoleConfig,
): role is Extract<RoleConfig, { auth: 'none' }> {
  return role.auth === 'none';
}

export function isFormRole(
  role: RoleConfig,
): role is Extract<RoleConfig, { auth: 'form' }> {
  return role.auth === 'form';
}
