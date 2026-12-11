import { describe, expect, it } from 'bun:test';
import crypto from 'node:crypto';
import os from 'node:os';
import { CryptoVault } from './crypto-vault';
import { env } from '../../shared/config/env.config';

describe('CryptoVault', () => {
  it('uses authenticated encryption and detects tampering', () => {
    const secret = 'synthetic-auth-test-value';
    const encrypted = CryptoVault.encrypt(secret);
    expect(encrypted.startsWith('v2:')).toBe(true);
    expect(encrypted.includes(secret)).toBe(false);
    expect(CryptoVault.decrypt(encrypted)).toBe(secret);

    const parts = encrypted.split(':');
    parts[2] = '00'.repeat(16);
    expect(CryptoVault.decrypt(parts.join(':'))).toBe('');
  });

  it('can still read the legacy session ciphertext for migration', () => {
    const secret = 'legacy-auth-test-value';
    const machine = `${os.hostname()}-${os.platform()}-${os.userInfo().username}-wattpad-cli`;
    const key = crypto.scryptSync(machine, env.WATTPAD_VAULT_SALT || 'wattpad-sovereign-salt', 32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    expect(CryptoVault.decrypt(`${iv.toString('hex')}:${encrypted.toString('hex')}`)).toBe(secret);
  });
});
