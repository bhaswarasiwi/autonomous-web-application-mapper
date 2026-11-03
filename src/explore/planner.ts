import type { ExtractedElement } from '../extract/elements.js';
import type { AppConfig } from '../config/schema.js';

export type PlanAction = 'click' | 'goto' | 'hover' | 'fill' | 'none';

export interface PlanResult {
  action: PlanAction;
  reason: string;
}

/**
 * Synthesize valid, realistic dummy values for form inputs based on semantic hints.
 */
export function synthesizeInputValue(el: {
  tag: string;
  inputType?: string | null | undefined;
  accessibleName?: string | null | undefined;
  logicalName?: string | null | undefined;
  text?: string | null | undefined;
  attributesJson?: string | null | undefined;
}): string {
  let attrs: Record<string, string> = {};
  try {
    attrs = JSON.parse(el.attributesJson || '{}');
  } catch {
    attrs = {};
  }

  const hint = [
    el.inputType,
    el.accessibleName,
    el.logicalName,
    el.text,
    attrs['name'],
    attrs['id'],
    attrs['placeholder'],
    attrs['form_id'],
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (el.inputType === 'number' || /qty|quantity|amount|count/i.test(hint)) {
    return '2';
  }
  if (/email/i.test(hint) || el.inputType === 'email') {
    return 'testuser@automation.local';
  }
  if (/password|pwd|pass/i.test(hint) || el.inputType === 'password') {
    return 'TestPass123!';
  }
  if (/phone|mobile|tel/i.test(hint) || el.inputType === 'tel') {
    return '08123456789';
  }
  if (/name|first_name|last_name|full_name/i.test(hint)) {
    return 'Automation Tester';
  }
  if (/zip|postal|postcode|pincode/i.test(hint)) {
    return '12345';
  }
  if (/city|state|address|street/i.test(hint)) {
    return 'Test Street No. 42';
  }
  if (/\b(search|query|q)\b/i.test(hint) || el.inputType === 'search') {
    return 'shirt';
  }
  if (/subject/i.test(hint)) {
    return 'General Customer Support';
  }
  if (el.tag === 'textarea' || /message|comment|body|review/i.test(hint)) {
    return 'This is an automated test message providing detailed feedback.';
  }
  return 'Automation Input';
}

/**
 * Element -> Action decision logic based on Spec §8.8.
 */
export function planAction(el: ExtractedElement, cfg: AppConfig): PlanResult {
  // 1. Destructive elements
  if (el.isDestructive) {
    if (cfg.safety.blocked_destructive === 1) {
      return { action: 'none', reason: `Blocked destructive element: ${el.destructiveReason}` };
    }
  }

  // 2. Links
  if (el.tag === 'a' || el.role === 'link') {
    if (el.hrefRaw && el.hrefRaw.startsWith('mailto:')) {
      return { action: 'none', reason: 'mailto: link' };
    }
    if (el.hrefRaw && el.hrefRaw.startsWith('tel:')) {
      return { action: 'none', reason: 'tel: link' };
    }
    if (el.hrefRaw && (el.hrefRaw.startsWith('#') || el.hrefRaw.startsWith('javascript:'))) {
       return { action: 'click', reason: 'anchor/javascript link' };
    }
    if (el.hrefNormalized) {
      // Goto is safer for full URLs to reset state cleanly, but click captures network better
      // Spec prefers click for natural transition tracking
      return { action: 'click', reason: 'navigable link' };
    }
  }

  // 3. Inputs & Textareas & Selects
  if (el.tag === 'select') {
    return { action: 'click', reason: 'select dropdown element' };
  }
  if (el.tag === 'input' || el.tag === 'textarea') {
    if (el.inputType === 'submit' || el.inputType === 'button') {
      return { action: 'click', reason: 'submit/button input' };
    }
    if (el.inputType === 'checkbox' || el.inputType === 'radio') {
      return { action: 'click', reason: 'checkbox/radio input' };
    }
    if (el.inputType === 'file') {
      return { action: 'fill', reason: 'attach sample file to input[type="file"]' };
    }
    return { action: 'fill', reason: 'fill input field with synthetic value' };
  }

  // 4. Buttons and custom roles
  const clickRoles = ['button', 'tab', 'menuitem', 'checkbox', 'radio', 'switch', 'combobox'];
  if (el.tag === 'button' || (el.role && clickRoles.includes(el.role))) {
    return { action: 'click', reason: `tag=${el.tag} role=${el.role}` };
  }

  // 5. Explicit onclick
  const attrs = JSON.parse(el.attributesJson || '{}');
  if (attrs['onclick']) {
    return { action: 'click', reason: 'has onclick attribute' };
  }

  // Fallback for tabindex elements
  return { action: 'click', reason: 'interactive fallback' };
}
