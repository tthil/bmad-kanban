import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findProjectRoot, loadBmadConfig } from '../src/bmad/config.js';

const fx = (n: string) => path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', n);

describe('loadBmadConfig', () => {
  it('reads v6 toml + manifest version', () => {
    const r = fx('v6-sprint');
    const c = loadBmadConfig(r);
    expect(c.root).toBe(r);
    expect(c.outputFolder).toBe(path.join(r, '_bmad-output'));
    expect(c.implementationArtifacts).toBe(path.join(r, '_bmad-output', 'implementation-artifacts'));
    expect(c.version).toBe('6.12.4');
    expect(c.activeInitiative).toBeNull();
  });
  it('falls back to yaml configs with defaults', () => {
    const r = fx('v6-yaml');
    const c = loadBmadConfig(r);
    expect(c.outputFolder).toBe(path.join(r, 'out'));
    expect(c.implementationArtifacts).toBe(path.join(r, 'out', 'impl'));
    expect(c.planningArtifacts).toBe(path.join(r, 'out', 'planning-artifacts'));
    expect(c.version).toBeNull();
  });
  it('merges custom toml over base', () => {
    const r = fx('v7');
    const c = loadBmadConfig(r);
    expect(c.outputFolder).toBe(path.join(r, 'store'));
    expect(c.activeInitiative).toBe('initiative-checkout');
  });
});

describe('version', () => {
  it('prefers the v7 bmod.toml over a stale v6 manifest', () => {
    expect(loadBmadConfig(fx('v7-2')).version).toBe('7.2.1');
  });

  it('walks the skill folders in order, skips an unreadable bmod.toml, then falls back to the manifest', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    };
    try {
      put('_bmad/_config/manifest.yaml', 'installation:\n  version: 6.12.4\n');
      expect(loadBmadConfig(tmp).version).toBe('6.12.4');
      put('.agents/skills/bmod-method/bmod.toml', '[bmod\nversion = ');
      expect(loadBmadConfig(tmp).version).toBe('6.12.4');
      put('skills/bmod-method/bmod.toml', '[bmod]\nversion = "7.0.0"\n');
      expect(loadBmadConfig(tmp).version).toBe('7.0.0');
      put('.claude/skills/bmod-core-tools/bmod.toml', '[bmod]\nversion = "7.1.0"\n');
      expect(loadBmadConfig(tmp).version).toBe('7.1.0');
      put('.agents/skills/bmod-core-tools/bmod.toml', '[bmod]\nversion = "7.2.1"\n');
      expect(loadBmadConfig(tmp).version).toBe('7.2.1');
    } finally {
      fs.rmSync(tmp, { recursive: true });
    }
  });
});

describe('findProjectRoot', () => {
  it('finds nearest ancestor with _bmad', () => {
    const r = fx('v6-sprint');
    expect(findProjectRoot(path.join(r, '_bmad-output', 'x'))).toBe(r);
    expect(findProjectRoot(r)).toBe(r);
  });
  it('returns null when none', () => {
    expect(findProjectRoot(path.parse(process.cwd()).root)).toBeNull();
  });
});
