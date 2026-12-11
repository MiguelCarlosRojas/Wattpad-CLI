import { LibraryItem } from '../../shared/types/library.types';
import { LocalStore } from '../../infrastructure/persistence/local-store';
import { SessionManager } from '../../auth/session/session-manager';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';
import { ApiResult } from '../../shared/types/api-result.types';

export class LibraryService {
  public static async getLibrary(offset = 0): Promise<ApiResult<LibraryItem[]>> {
    const session = SessionManager.getSession();
    if (!session) return { success: false, kind: 'unauthenticated', error: 'Inicia sesión para consultar la biblioteca de Wattpad.' };
    const result = await WattpadApiClient.getLibraryResult(session, offset);
    // La caché local se conserva solo como referencia; nunca sustituye a la
    // respuesta remota en esta vista.
    if (result.success && offset === 0) LocalStore.saveLibrary(result.data);
    return result;
  }

  public static removeFromLibrary(storyId: string): void {
    const lib = LocalStore.loadLibrary().filter((i) => i.storyId !== storyId);
    LocalStore.saveLibrary(lib);
  }
}
