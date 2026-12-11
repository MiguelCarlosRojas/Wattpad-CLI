import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { env } from '../../shared/config/env.config';
import { FileManager } from '../filesystem/file-manager';

/** Authenticated local encryption for saved Wattpad session credentials. */
export class CryptoVault {
  private static getKeyFile(): string {
    return path.join(FileManager.getAuthDir(), 'vault.key');
  }

  private static getKey(): Buffer {
    FileManager.ensureStructure();
    this.secureAuthDirectory();
    const keyFile = this.getKeyFile();
    try {
      const existing = fs.readFileSync(keyFile);
      if (existing.length !== 32) throw new Error('La clave local de la bóveda no es válida.');
      return existing;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    const key = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyFile, key, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const concurrentKey = fs.readFileSync(keyFile);
      if (concurrentKey.length !== 32) throw new Error('La clave concurrente de la bóveda no es válida.');
      return concurrentKey;
    }
    this.secureFile(keyFile);
    return key;
  }

  public static secureAuthDirectory(): void {
    const directory = FileManager.getAuthDir();
    if (process.platform !== 'win32') {
      fs.chmodSync(directory, 0o700);
      return;
    }
    const account = process.env.USERDOMAIN && process.env.USERNAME
      ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
      : process.env.USERNAME;
    if (!account) throw new Error('No se pudo determinar el usuario de Windows para proteger la sesión.');
    const result = Bun.spawnSync(['icacls.exe', directory, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`, 'SYSTEM:(OI)(CI)F'], { stdout: 'ignore', stderr: 'ignore' });
    if (result.exitCode !== 0) throw new Error('Windows no pudo restringir los permisos del directorio de autenticación.');
  }

  public static secureFile(filePath: string): void {
    if (process.platform !== 'win32') {
      fs.chmodSync(filePath, 0o600);
      return;
    }
    const account = process.env.USERDOMAIN && process.env.USERNAME
      ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
      : process.env.USERNAME;
    if (!account) throw new Error('No se pudo determinar el usuario de Windows para proteger la sesión.');
    const result = Bun.spawnSync(['icacls.exe', filePath, '/inheritance:r', '/grant:r', `${account}:F`, 'SYSTEM:F'], { stdout: 'ignore', stderr: 'ignore' });
    if (result.exitCode !== 0) throw new Error('Windows no pudo restringir los permisos del archivo de sesión.');
  }

  private static getLegacyKey(): Buffer {
    const machine = `${os.hostname()}-${os.platform()}-${os.userInfo().username}-wattpad-cli`;
    return crypto.scryptSync(machine, env.WATTPAD_VAULT_SALT || 'wattpad-sovereign-salt', 32);
  }

  public static encrypt(text: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.getKey(), iv);
    const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return `v2:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
  }

  public static decrypt(value: string): string {
    try {
      if (value.startsWith('v2:')) {
        const [, ivHex, tagHex, encryptedHex] = value.split(':');
        if (!ivHex || !tagHex || encryptedHex === undefined) return '';
        const decipher = crypto.createDecipheriv('aes-256-gcm', this.getKey(), Buffer.from(ivHex, 'hex'));
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        return Buffer.concat([
          decipher.update(Buffer.from(encryptedHex, 'hex')),
          decipher.final(),
        ]).toString('utf8');
      }

      // Backward compatibility for sessions encrypted by releases before v0.0.4.
      if (!value.includes(':')) return Buffer.from(value, 'base64').toString('utf8');
      const [ivHex, encryptedHex] = value.split(':');
      if (!ivHex || !encryptedHex) return '';
      const decipher = crypto.createDecipheriv('aes-256-cbc', this.getLegacyKey(), Buffer.from(ivHex, 'hex'));
      return Buffer.concat([
        decipher.update(Buffer.from(encryptedHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return '';
    }
  }
}
