export interface ImplementationFingerprint {
  algorithm: string;
  sourceHash: string;
  lockfileHash: string;
  configHash: string;
  buildHash: string;
  buildId: string | null;
  fingerprint: string;
  fileCount: number;
  includes: {
    source: string;
    lockfile: string;
    config: string[];
    buildArtifacts: string[];
  };
}

export function computeImplementationFingerprint(root?: string): ImplementationFingerprint;
export function latestMtime(root: string, dir: string): string | null;
