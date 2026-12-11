import { SessionManager } from '../../auth/session/session-manager';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';

export class StoryDetailsService {
  public static getDetails(storyId: string) {
    return WattpadApiClient.getStoryDetailsResult(storyId, SessionManager.getSession());
  }

  public static getChapterText(partId: string, page = 0) {
    return WattpadApiClient.getChapterTextResult(partId, page, SessionManager.getSession());
  }
}
