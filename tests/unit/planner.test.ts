import { describe, it, expect } from 'vitest';
import { planAction, synthesizeInputValue } from '../../src/explore/planner.js';
import type { ExtractedElement } from '../../src/extract/elements.js';
import type { AppConfig } from '../../src/config/schema.js';

describe('planAction', () => {
  const cfg = { safety: { blocked_destructive: 1 } } as AppConfig;

  function makeEl(overrides: Partial<ExtractedElement>): ExtractedElement {
    return {
      elementKey: 'test',
      tag: 'button',
      role: null,
      accessibleName: null,
      text: null,
      inputType: null,
      hrefRaw: null,
      hrefNormalized: null,
      isDestructive: false,
      destructiveReason: null,
      isMutatingSubmit: false,
      groupKey: null,
      groupSize: null,
      attributesJson: '{}',
      locator: {} as any,
      locatorCandidates: [],
      ...overrides,
    };
  }

  it('blocks destructive elements when configured', () => {
    const el = makeEl({ isDestructive: true, destructiveReason: 'Delete matched' });
    const res = planAction(el, cfg);
    expect(res.action).toBe('none');
    expect(res.reason).toContain('Blocked');
  });

  it('clicks standard buttons', () => {
    const el = makeEl({ tag: 'button' });
    expect(planAction(el, cfg).action).toBe('click');
  });

  it('clicks submit inputs', () => {
    const el = makeEl({ tag: 'input', inputType: 'submit' });
    expect(planAction(el, cfg).action).toBe('click');
  });

  it('clicks navigable links', () => {
    const el = makeEl({ tag: 'a', hrefRaw: '/home', hrefNormalized: 'http://test/home' });
    expect(planAction(el, cfg).action).toBe('click');
  });

  it('ignores mailto links', () => {
    const el = makeEl({ tag: 'a', hrefRaw: 'mailto:test@test.com' });
    expect(planAction(el, cfg).action).toBe('none');
  });

  it('plans fill action for text inputs', () => {
    const el = makeEl({ tag: 'input', inputType: 'text', accessibleName: 'Username' });
    expect(planAction(el, cfg).action).toBe('fill');
  });

  it('plans fill action for textareas', () => {
    const el = makeEl({ tag: 'textarea', accessibleName: 'Comments' });
    expect(planAction(el, cfg).action).toBe('fill');
  });

  it('plans fill action for file inputs to attach sample fixture', () => {
    const el = makeEl({ tag: 'input', inputType: 'file', accessibleName: 'Upload File' });
    expect(planAction(el, cfg).action).toBe('fill');
    expect(planAction(el, cfg).reason).toContain('file');
  });
});

describe('synthesizeInputValue', () => {
  it('synthesizes email value for email inputs', () => {
    const val = synthesizeInputValue({ tag: 'input', inputType: 'email' });
    expect(val).toContain('@');
  });

  it('synthesizes password for password fields', () => {
    const val = synthesizeInputValue({ tag: 'input', inputType: 'password' });
    expect(val).toBe('TestPass123!');
  });

  it('synthesizes phone number for tel inputs', () => {
    const val = synthesizeInputValue({ tag: 'input', inputType: 'tel' });
    expect(val).toMatch(/^\d+$/);
  });

  it('synthesizes search query when name or placeholder hints search', () => {
    const val = synthesizeInputValue({
      tag: 'input',
      inputType: 'text',
      attributesJson: JSON.stringify({ placeholder: 'Search products...' }),
    });
    expect(val).toBe('shirt');
  });

  it('synthesizes numeric value for quantity input and avoids string collision', () => {
    const val = synthesizeInputValue({
      tag: 'input',
      inputType: 'number',
      attributesJson: JSON.stringify({ id: 'quantity', name: 'quantity' }),
    });
    expect(val).toBe('2');
    expect(val).not.toBe('shirt');
  });

  it('synthesizes sensible fallback for generic text input', () => {
    const val = synthesizeInputValue({ tag: 'input', inputType: 'text' });
    expect(val).toBe('Automation Input');
  });
});
