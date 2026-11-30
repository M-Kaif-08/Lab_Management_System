import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env.js';

export class StorageService {
  private static baseDir = path.resolve(env.STORAGE_PATH);

  static init() {
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  static getFilePath(storageKey: string): string {
    const resolved = path.resolve(this.baseDir, storageKey);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error('Invalid storage key path');
    }
    return resolved;
  }

  static sha256(data: Buffer): string {
    return crypto.createHash('sha256').update(data).digest('hex');
  }

  static async saveFile(storageKey: string, data: Buffer): Promise<{ filePath: string; byteSize: number; sha256: string }> {
    this.init();
    const filePath = this.getFilePath(storageKey);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, data);
    return {
      filePath,
      byteSize: data.byteLength,
      sha256: this.sha256(data)
    };
  }

  static async readFileVerified(storageKey: string, expectedSha256: string): Promise<Buffer> {
    const filePath = this.getFilePath(storageKey);
    const data = await fs.promises.readFile(filePath);
    const actualSha = this.sha256(data);
    if (actualSha !== expectedSha256) {
      throw new Error('Stored file integrity checksum mismatch');
    }
    return data;
  }
}
