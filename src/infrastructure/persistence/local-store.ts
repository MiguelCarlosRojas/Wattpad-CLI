import path from 'path';
import fs from 'fs';
import { FileManager } from '../filesystem/file-manager';
import { CryptoVault } from '../security/crypto-vault';
import { UserSession } from '../../shared/types/auth.types';
import { StoryMetadata } from '../../shared/types/story.types';
import { ChapterMetadata } from '../../shared/types/chapter.types';
import { LibraryItem } from '../../shared/types/library.types';

export type ImageQualitySetting = 'high' | 'balanced' | 'fast';
export type ImageProtocolSetting = 'auto' | 'sixel' | 'kitty' | 'iterm2' | 'unicode' | 'none';
export type MetricsLogLevelSetting = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'FATAL';

export interface CliSettings {
  theme: 'dark' | 'zen';
  autoSaveIntervalSeconds: number;
  documentsDir: string;
  defaultLanguage: string;
  // Terminal
  imageProtocol: ImageProtocolSetting;
  // Imágenes
  imageQuality: ImageQualitySetting;
  imageCacheTtlDays: number;
  // Actualizaciones
  autoUpdates: boolean;
  updateChannel: 'stable' | 'beta';
  updateCheckIntervalHours: number;
  // Monitorización
  metricsEnabled: boolean;
  metricsLogLevel: MetricsLogLevelSetting;
  metricsRetentionDays: number;
  // Datos
  autoSaveEnabled: boolean;
}

export function getDefaultSettings(): CliSettings {
  return {
    theme: 'dark',
    autoSaveIntervalSeconds: 30,
    documentsDir: path.join(FileManager.getRoot(), 'manuscripts', 'stories'),
    defaultLanguage: 'es',
    imageProtocol: 'auto',
    imageQuality: 'high',
    imageCacheTtlDays: 14,
    autoUpdates: true,
    updateChannel: 'stable',
    updateCheckIntervalHours: 12,
    metricsEnabled: true,
    metricsLogLevel: 'WARNING',
    metricsRetentionDays: 14,
    autoSaveEnabled: true,
  };
}

function sanitizeSettings(raw: Partial<CliSettings> | null | undefined): CliSettings {
  const defaults = getDefaultSettings();
  const input = raw && typeof raw === 'object' ? raw : {};
  const theme = input.theme === 'zen' ? 'zen' : 'dark';
  const autoSaveIntervalSeconds = Number.isFinite(input.autoSaveIntervalSeconds)
    ? Math.max(5, Math.min(300, Math.round(Number(input.autoSaveIntervalSeconds))))
    : defaults.autoSaveIntervalSeconds;
  const allowedLanguages = ['es', 'en', 'pt'];
  const defaultLanguage = typeof input.defaultLanguage === 'string' && allowedLanguages.includes(input.defaultLanguage)
    ? input.defaultLanguage
    : defaults.defaultLanguage;
  const allowedProtocols: ImageProtocolSetting[] = ['auto', 'sixel', 'kitty', 'iterm2', 'unicode', 'none'];
  const imageProtocol = allowedProtocols.includes(input.imageProtocol as ImageProtocolSetting)
    ? input.imageProtocol as ImageProtocolSetting
    : defaults.imageProtocol;
  const allowedQualities: ImageQualitySetting[] = ['high', 'balanced', 'fast'];
  const imageQuality = allowedQualities.includes(input.imageQuality as ImageQualitySetting)
    ? input.imageQuality as ImageQualitySetting
    : defaults.imageQuality;
  const imageCacheTtlDays = Number.isFinite(input.imageCacheTtlDays)
    ? Math.max(1, Math.min(90, Math.round(Number(input.imageCacheTtlDays))))
    : defaults.imageCacheTtlDays;
  const updateChannel = input.updateChannel === 'beta' ? 'beta' : 'stable';
  const updateCheckIntervalHours = Number.isFinite(input.updateCheckIntervalHours)
    ? Math.max(1, Math.min(168, Math.round(Number(input.updateCheckIntervalHours))))
    : defaults.updateCheckIntervalHours;
  const allowedLevels: MetricsLogLevelSetting[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'FATAL'];
  const metricsLogLevel = allowedLevels.includes(input.metricsLogLevel as MetricsLogLevelSetting)
    ? input.metricsLogLevel as MetricsLogLevelSetting
    : defaults.metricsLogLevel;
  const metricsRetentionDays = Number.isFinite(input.metricsRetentionDays)
    ? Math.max(1, Math.min(365, Math.round(Number(input.metricsRetentionDays))))
    : defaults.metricsRetentionDays;
  return {
    ...defaults,
    ...input,
    theme,
    autoSaveIntervalSeconds,
    defaultLanguage,
    documentsDir: typeof input.documentsDir === 'string' && input.documentsDir.trim()
      ? input.documentsDir
      : defaults.documentsDir,
    imageProtocol,
    imageQuality,
    imageCacheTtlDays,
    autoUpdates: typeof input.autoUpdates === 'boolean' ? input.autoUpdates : defaults.autoUpdates,
    updateChannel,
    updateCheckIntervalHours,
    metricsEnabled: typeof input.metricsEnabled === 'boolean' ? input.metricsEnabled : defaults.metricsEnabled,
    metricsLogLevel,
    metricsRetentionDays,
    autoSaveEnabled: typeof input.autoSaveEnabled === 'boolean' ? input.autoSaveEnabled : defaults.autoSaveEnabled,
  };
}

/**
 * Almacén de persistencia local soberana basada en JSON
 */
export class LocalStore {
  /**
   * Guarda la sesión del usuario de forma cifrada
   */
  public static saveSession(session: UserSession): void {
    FileManager.ensureStructure();
    CryptoVault.secureAuthDirectory();
    const sessionFile = path.join(FileManager.getAuthDir(), 'session.json');
    const safeData = {
      ...session,
      token: session.token ? CryptoVault.encrypt(session.token) : undefined,
      cookies: undefined,
      encryptedCookies: session.cookies ? CryptoVault.encrypt(JSON.stringify(session.cookies)) : undefined,
    };
    FileManager.writeJson(sessionFile, safeData);
    CryptoVault.secureFile(sessionFile);
  }

  /**
   * Carga la sesión del usuario descifrando el token
   */
  public static loadSession(): UserSession | null {
    FileManager.ensureStructure();
    const sessionFile = path.join(FileManager.getAuthDir(), 'session.json');
    const data = FileManager.readJson<UserSession>(sessionFile);
    if (!data || (!data.token && !(data as any).encryptedCookies)) return null;

    try {
      const decryptedToken = data.token ? CryptoVault.decrypt(data.token) : undefined;
      if (data.token && !decryptedToken) return null;
      const encryptedCookies = (data as any).encryptedCookies;
      let cookies = data.cookies;
      if (encryptedCookies) {
        const decryptedCookies = CryptoVault.decrypt(encryptedCookies);
        if (!decryptedCookies) return null;
        cookies = JSON.parse(decryptedCookies);
      }
      return {
        ...data,
        token: decryptedToken,
        cookies,
      };
    } catch {
      return null;
    }
  }

  /**
   * Elimina la sesión activa
   */
  public static clearSession(): void {
    const sessionFile = path.join(FileManager.getAuthDir(), 'session.json');
    if (fs.existsSync(sessionFile)) {
      try {
        fs.unlinkSync(sessionFile);
      } catch {}
    }
  }

  /**
   * Carga la configuración del CLI
   */
  public static loadSettings(): CliSettings {
    FileManager.ensureStructure();
    const file = path.join(FileManager.getConfigDir(), 'settings.json');
    const loaded = FileManager.readJson<Partial<CliSettings>>(file);
    return sanitizeSettings(loaded);
  }

  /**
   * Guarda la configuración del CLI preservando claves desconocidas que
   * pudieran existir de versiones anteriores o integraciones locales.
   */
  public static saveSettings(settings: CliSettings): void {
    FileManager.ensureStructure();
    const file = path.join(FileManager.getConfigDir(), 'settings.json');
    const existing = FileManager.readJson<Record<string, unknown>>(file);
    const safe = sanitizeSettings(settings);
    const merged: Record<string, unknown> = {
      ...(existing && typeof existing === 'object' ? existing : {}),
      ...safe,
    };
    FileManager.writeJson(file, merged);
  }

  /**
   * Carga la biblioteca local
   */
  public static loadLibrary(): LibraryItem[] {
    FileManager.ensureStructure();
    const file = path.join(FileManager.getDataDir(), 'library.json');
    return FileManager.readJson<LibraryItem[]>(file) || [];
  }

  /**
   * Guarda la biblioteca local
   */
  public static saveLibrary(items: LibraryItem[]): void {
    FileManager.ensureStructure();
    const file = path.join(FileManager.getDataDir(), 'library.json');
    FileManager.writeJson(file, items);
  }

  /**
   * Carga todas las historias locales creadas por el usuario
   */
  public static loadMyStories(): StoryMetadata[] {
    FileManager.ensureStructure();
    const rootStories = FileManager.getManuscriptsDir();
    if (!fs.existsSync(rootStories)) return [];

    const dirs = fs.readdirSync(rootStories);
    const stories: StoryMetadata[] = [];

    for (const d of dirs) {
      const fullPath = path.join(rootStories, d);
      if (fs.statSync(fullPath).isDirectory()) {
        const metaPath = path.join(fullPath, 'story.json');
        const meta = FileManager.readJson<StoryMetadata>(metaPath);
        if (meta) {
          // Re-calcular conteo de capítulos leyendo la carpeta chapters/
          const chapDir = path.join(fullPath, 'chapters');
          if (fs.existsSync(chapDir)) {
            const files = fs.readdirSync(chapDir).filter((f) => f.endsWith('.md'));
            meta.totalChapters = files.length;
          }
          stories.push(meta);
        }
      }
    }

    return stories.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  /**
   * Guarda o actualiza una historia local
   */
  public static saveStory(story: StoryMetadata): void {
    const storyDir = FileManager.getStoryDir(story.title || story.id);
    const metaPath = path.join(storyDir, 'story.json');
    story.updatedAt = new Date().toISOString();
    FileManager.writeJson(metaPath, story);
  }

  /**
   * Elimina una historia local
   */
  public static deleteStory(storyIdOrTitle: string): boolean {
    const storyDir = FileManager.getStoryDir(storyIdOrTitle);
    if (fs.existsSync(storyDir)) {
      try {
        fs.rmSync(storyDir, { recursive: true, force: true });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Carga los capítulos de una historia
   */
  public static loadChapters(storyTitleOrId: string): ChapterMetadata[] {
    const storyDir = FileManager.getStoryDir(storyTitleOrId);
    const chapDir = path.join(storyDir, 'chapters');
    if (!fs.existsSync(chapDir)) return [];

    const metaFile = path.join(storyDir, 'chapters.json');
    let chapterMetas = FileManager.readJson<ChapterMetadata[]>(metaFile) || [];

    // Validar con archivos reales .md
    const files = fs.readdirSync(chapDir).filter((f) => f.endsWith('.md')).sort();
    const result: ChapterMetadata[] = [];

    files.forEach((file, index) => {
      const num = index + 1;
      const existing = chapterMetas.find((c) => c.filePath.endsWith(file) || c.number === num);
      const filePath = path.join(chapDir, file);
      const content = FileManager.readText(filePath);
      const words = content.trim().split(/\s+/).filter(Boolean).length;

      if (existing) {
        existing.wordsCount = words;
        existing.filePath = filePath;
        result.push(existing);
      } else {
        const titleWithoutExt = path.basename(file, '.md').replace(/^\d+[\s_-]*/, '');
        result.push({
          id: `CAP-${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
          storyId: storyTitleOrId,
          number: num,
          title: titleWithoutExt || `Capítulo ${num}`,
          status: 'draft',
          wordsCount: words,
          charsCount: content.length,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          filePath,
        });
      }
    });

    FileManager.writeJson(metaFile, result);
    return result;
  }

  /**
   * Guarda o actualiza un capítulo
   */
  public static saveChapter(storyTitleOrId: string, chapter: ChapterMetadata, content: string): void {
    const storyDir = FileManager.getStoryDir(storyTitleOrId);
    const chapDir = path.join(storyDir, 'chapters');
    const safeTitle = chapter.title.replace(/[^\w\s-]/g, '').trim() || `Capitulo-${chapter.number}`;
    const filename = `${String(chapter.number).padStart(3, '0')}-${safeTitle}.md`;
    const filePath = path.join(chapDir, filename);

    // Si el contenido no cambió, no se reescribe ni se crea otro respaldo.
    if (fs.existsSync(filePath)) {
      const previous = fs.readFileSync(filePath, 'utf8');
      if (previous === content) {
        chapter.filePath = filePath;
        chapter.wordsCount = content.trim().split(/\s+/).filter(Boolean).length;
        chapter.charsCount = content.length;
        const unchangedMetaFile = path.join(storyDir, 'chapters.json');
        const unchangedMetas = FileManager.readJson<ChapterMetadata[]>(unchangedMetaFile) || [];
        const unchangedIdx = unchangedMetas.findIndex((c) => c.id === chapter.id || c.number === chapter.number);
        if (unchangedIdx >= 0) unchangedMetas[unchangedIdx] = chapter;
        else unchangedMetas.push(chapter);
        FileManager.writeJson(unchangedMetaFile, unchangedMetas);
        return;
      }
      FileManager.createBackup(filePath, path.join(storyDir, 'backups'));
    }

    FileManager.writeText(filePath, content);
    chapter.filePath = filePath;
    chapter.wordsCount = content.trim().split(/\s+/).filter(Boolean).length;
    chapter.charsCount = content.length;
    chapter.updatedAt = new Date().toISOString();

    const metaFile = path.join(storyDir, 'chapters.json');
    let chapterMetas = FileManager.readJson<ChapterMetadata[]>(metaFile) || [];
    const idx = chapterMetas.findIndex((c) => c.id === chapter.id || c.number === chapter.number);
    if (idx >= 0) {
      chapterMetas[idx] = chapter;
    } else {
      chapterMetas.push(chapter);
    }
    FileManager.writeJson(metaFile, chapterMetas);
  }
}
