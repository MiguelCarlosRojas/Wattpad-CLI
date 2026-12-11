import fs from 'fs';
import path from 'path';
import { StoryMetadata } from '../../shared/types/story.types';
import { LocalStore } from '../../infrastructure/persistence/local-store';
import { FileManager } from '../../infrastructure/filesystem/file-manager';
import { SessionManager } from '../../auth/session/session-manager';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';
import { ApiResult } from '../../shared/types/api-result.types';

export class StoryService {
  public static async getMyStories(offset = 0, limit = 50): Promise<ApiResult<StoryMetadata[]>> {
    const local = LocalStore.loadMyStories();
    const session = SessionManager.getSession();
    if (!session) return { success: false, kind: 'unauthenticated', error: 'Inicia sesión para consultar tus publicaciones. Los manuscritos locales se conservan.' };
    const result = await WattpadApiClient.getPublishedStoriesResult(session, offset, limit);
    if (!result.success) return result;
    const remote = result.data;
    const localByWattpadId = new Map(local.filter((s) => s.wattpadId).map((s) => [s.wattpadId!, s]));
    const merged = remote.map((story) => {
      const manuscript = localByWattpadId.get(story.wattpadId!);
      if (!manuscript) return story;
      // Los datos remotos (métricas, fechas y capítulos) siguen siendo la fuente
      // de verdad; solo se superponen campos editoriales editados localmente.
      return {
        ...story,
        title: manuscript.title || story.title,
        description: manuscript.description || story.description,
        genre: manuscript.genre || story.genre,
        tags: manuscript.tags.length ? manuscript.tags : story.tags,
        coverPath: manuscript.coverPath,
        rating: manuscript.rating,
        status: manuscript.status === 'modified' ? 'modified' as const : 'published' as const,
        localOnly: false,
      };
    });
    if (offset === 0) {
      const remoteIds = new Set(remote.map((story) => story.wattpadId));
      merged.push(...local.filter((story) => !story.wattpadId || !remoteIds.has(story.wattpadId)));
    }
    return { success: true, data: merged, fetchedAt: result.fetchedAt, status: result.status, pagination: result.pagination };
  }

  public static getLocalStories(): StoryMetadata[] {
    return LocalStore.loadMyStories();
  }

  public static getStory(storyIdOrTitle: string): StoryMetadata | null {
    const list = LocalStore.loadMyStories();
    return list.find((s) => s.id === storyIdOrTitle || s.title === storyIdOrTitle) || null;
  }

  public static updateStory(story: StoryMetadata): void {
    LocalStore.saveStory(story);
  }

  public static deleteStory(storyIdOrTitle: string): boolean {
    return LocalStore.deleteStory(storyIdOrTitle);
  }

  public static exportStory(story: StoryMetadata, exportDir?: string): string {
    const targetDir = exportDir || path.join(FileManager.getRoot(), 'exports');
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const safeTitle = (story.title.replace(/[^\w\s-]/g, '').trim() || story.id).replace(/\s+/g, '-');
    const exportFile = path.join(targetDir, `${safeTitle}.md`);

    const chapters = LocalStore.loadChapters(story.title || story.id);

    let md = `# ${story.title}\n\n`;
    md += `**Autor:** ${story.authorDisplayName || story.authorUsername || 'sin dato'}${story.authorUsername ? ` (@${story.authorUsername})` : ''}\n`;
    md += `**Género:** ${story.genre}\n`;
    md += `**Estado:** ${story.status}\n\n`;
    md += `## Sinopsis\n\n${story.description}\n\n---\n\n`;

    chapters.forEach((ch) => {
      md += `## Capítulo ${ch.number}: ${ch.title}\n\n`;
      const chContent = FileManager.readText(ch.filePath);
      md += `${chContent}\n\n---\n\n`;
    });

    FileManager.writeText(exportFile, md);
    return exportFile;
  }
}
