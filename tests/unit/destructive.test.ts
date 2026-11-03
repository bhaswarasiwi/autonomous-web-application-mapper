import { describe, it, expect } from 'vitest';
import { classifyDestructive } from '../../src/extract/destructive.js';

describe('classifyDestructive', () => {
  it('detects English "delete"', () => {
    expect(classifyDestructive('Delete Account', null).isDestructive).toBe(true);
  });

  it('detects English "remove"', () => {
    expect(classifyDestructive('Remove User', null).isDestructive).toBe(true);
  });

  it('detects English "sign out"', () => {
    expect(classifyDestructive('Sign out', null).isDestructive).toBe(true);
  });

  it('detects English "log out"', () => {
    expect(classifyDestructive('Log Out', null).isDestructive).toBe(true);
  });

  it('detects Indonesian "hapus"', () => {
    expect(classifyDestructive('Hapus Data', null).isDestructive).toBe(true);
  });

  it('detects Indonesian "keluar"', () => {
    expect(classifyDestructive('Keluar', null).isDestructive).toBe(true);
  });

  it('detects Indonesian "batalkan"', () => {
    expect(classifyDestructive('Batalkan Akun', null).isDestructive).toBe(true);
  });

  it('detects match in aria-label', () => {
    const r = classifyDestructive('Click', 'Remove user from team');
    expect(r.isDestructive).toBe(true);
  });

  it('safe — "Submit Order" not destructive', () => {
    expect(classifyDestructive('Submit Order', null).isDestructive).toBe(false);
  });

  it('safe — "Save Changes" not destructive', () => {
    expect(classifyDestructive('Save Changes', null).isDestructive).toBe(false);
  });

  it('safe — "Next Step" not destructive', () => {
    expect(classifyDestructive('Next Step', null).isDestructive).toBe(false);
  });

  it('respects extra custom patterns', () => {
    const r = classifyDestructive('Archive Record', null, ['archive']);
    expect(r.isDestructive).toBe(true);
  });

  it('reason string is present when destructive', () => {
    const r = classifyDestructive('Delete', null);
    expect(r.reason).not.toBeNull();
    expect(typeof r.reason).toBe('string');
  });

  it('reason is null when not destructive', () => {
    const r = classifyDestructive('Save', null);
    expect(r.reason).toBeNull();
  });

  it('safe — "Display settings" not flagged by pay pattern', () => {
    expect(classifyDestructive('Display settings', null).isDestructive).toBe(false);
  });

  it('safe — "Payment history" not destructive', () => {
    expect(classifyDestructive('Payment history', null).isDestructive).toBe(false);
  });

  it('destructive — "Pay now" and "Bayar sekarang" flagged', () => {
    expect(classifyDestructive('Pay now', null).isDestructive).toBe(true);
    expect(classifyDestructive('Bayar sekarang', null).isDestructive).toBe(true);
  });

  it('dialog dismiss exemption — "Cancel" inside dialog is safe', () => {
    expect(classifyDestructive('Cancel', null, [], true).isDestructive).toBe(false);
    expect(classifyDestructive('Batal', null, [], true).isDestructive).toBe(false);
    expect(classifyDestructive('Close', null, [], true).isDestructive).toBe(false);
  });
});
