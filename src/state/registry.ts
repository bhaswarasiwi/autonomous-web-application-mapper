/**
 * In-process cache of known fingerprints for the current run to avoid DB lookups
 * on every single state.
 */
export class StateRegistry {
  private knownFingerprints = new Set<string>();

  add(fingerprint: string): void {
    this.knownFingerprints.add(fingerprint);
  }

  has(fingerprint: string): boolean {
    return this.knownFingerprints.has(fingerprint);
  }

  size(): number {
    return this.knownFingerprints.size;
  }

  clear(): void {
    this.knownFingerprints.clear();
  }
}
