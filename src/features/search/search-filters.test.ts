import { afterEach, describe, expect, it, mock } from 'bun:test';
import { SearchFiltersPanel } from './components/search-filters';
import { SearchService } from './search-service';
import { SearchView } from './views/search-view';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';
import { languageIdFor } from '../../shared/types/search.types';
import { KeyPressEvent } from '../../shared/types/navigation.types';

const originalFetch = globalThis.fetch;

function key(name: string): KeyPressEvent {
  return { key: name, ctrl: false, shift: false, alt: false, raw: name };
}

const sampleStories = [
  {
    id: 1,
    title: 'Reino de Magia',
    description: 'Una aventura fantástica con magia antigua',
    completed: true,
    readCount: 50000,
    voteCount: 2500,
    parts: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
    tags: ['fantasia', 'magia'],
    categories: ['Fantasía'],
    modifyDate: '2026-12-20T00:00:00Z',
    user: { name: 'Ana', username: 'ana' },
    language: { name: 'Español' },
  },
  {
    id: 2,
    title: 'Amor en la ciudad',
    description: 'Romance contemporáneo',
    completed: false,
    readCount: 500,
    voteCount: 25,
    parts: [{ id: 10 }, { id: 11 }],
    tags: ['romance', 'ciudad'],
    categories: ['Romance'],
    modifyDate: '2025-01-10T00:00:00Z',
    user: { name: 'Luis', username: 'luis' },
    language: { name: 'Español' },
  },
];

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('búsqueda avanzada: filtros del servidor y locales', () => {
  it('convierte códigos de idioma verificados a IDs numéricos del servidor', () => {
    expect(languageIdFor('es')).toBe(5);
    expect(languageIdFor('en')).toBe(1);
    expect(languageIdFor('fr')).toBe(2);
    expect(languageIdFor('pt')).toBe(6);
    expect(languageIdFor('all')).toBeNull();
    expect(languageIdFor('desconocido')).toBeNull();
  });

  it('envía idioma y contenido maduro al servidor, y aplica filtros locales de estado, género, etiquetas, umbrales, fecha y orden', async () => {
    let capturedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return Response.json({ stories: sampleStories, total: 40 });
    }) as unknown as typeof fetch;

    const all = await WattpadApiClient.searchStoriesResult({
      query: 'magia',
      genre: 'Todos',
      status: 'all',
      language: 'es',
      sort: 'relevance',
      mature: true,
    });
    expect(capturedUrl).toContain('language=5');
    expect(capturedUrl).toContain('mature=1');
    expect(all.success).toBe(true);
    if (all.success) {
      expect(all.data.length).toBe(2);
      expect(all.pagination?.hasMore).toBe(true);
    }

    const filtered = await WattpadApiClient.searchStoriesResult({
      query: 'magia',
      genre: 'Fantasía',
      status: 'completed',
      language: 'es',
      sort: 'popular',
      mature: false,
      tags: ['magia'],
      minReads: 10000,
      minVotes: 1000,
      minChapters: 5,
      updatedAfter: '2026-01-01',
    });
    expect(filtered.success).toBe(true);
    if (filtered.success) {
      expect(filtered.data.map((s) => s.id)).toEqual(['1']);
    }

    const recent = await WattpadApiClient.searchStoriesResult({
      query: 'historia',
      genre: 'Todos',
      status: 'all',
      language: 'all',
      sort: 'recent',
      mature: false,
    });
    expect(recent.success).toBe(true);
    if (recent.success) expect(recent.data[0]?.id).toBe('1');
  });

  it('cancela solicitudes obsoletas mediante AbortSignal', async () => {
    const controller = new AbortController();
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const promise = SearchService.search({
      query: 'test',
      genre: 'Todos',
      status: 'all',
      language: 'all',
      sort: 'relevance',
      mature: false,
    }, 0, { signal: controller.signal });
    controller.abort();
    const res = await promise;
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.toLowerCase()).toContain('cancelada');
  });
});

describe('SearchFiltersPanel: borrador, etiquetas, limpieza y alcance', () => {
  it('etiqueta alcance servidor/local, no dispara búsqueda al cambiar selectores y conserva filtros al cancelar', () => {
    const panel = new SearchFiltersPanel();
    panel.open();

    // Cambiar idioma (fila 0) y estado (fila 1) y género (fila 2)
    expect(panel.handleKey(key('right'))).toEqual({ handled: true, action: 'none' });
    panel.handleKey(key('down'));
    expect(panel.handleKey(key('right'))).toEqual({ handled: true, action: 'none' });
    panel.handleKey(key('down'));
    expect(panel.handleKey(key('right'))).toEqual({ handled: true, action: 'none' });

    // Cancelar antes de aplicar no cambia describeActive
    panel.cancel();
    expect(panel.describeActive()).toEqual([]);

    // Abrir, añadir una etiqueta y aplicar
    panel.open();
    panel.handleKey(key('right')); // Idioma: Inglés
    for (let i = 0; i < 5; i++) panel.handleKey(key('down')); // Fila 5: etiquetas
    panel.handleKey(key('enter'));
    expect(panel.isEditing()).toBe(true);
    for (const ch of 'magia') panel.handleKey(key(ch));
    panel.handleKey(key('enter'));
    panel.apply();

    const active = panel.describeActive();
    expect(active.some((s) => s.includes('servidor'))).toBe(true);
    expect(active.some((s) => s.includes('local') && s.includes('magia'))).toBe(true);

    // Limpiar borrador devuelve 'clear' sin borrar lo aplicado hasta aplicar
    panel.open();
    expect(panel.handleKey(key('c'))).toEqual({ handled: true, action: 'clear' });
    expect(panel.describeActive().length).toBeGreaterThan(0);
    panel.apply();
    expect(panel.describeActive()).toEqual([]);
  });

  it('SearchView distingue error HTTP de búsqueda sin resultados', async () => {
    globalThis.fetch = mock(async () => new Response('fail', { status: 500 })) as unknown as typeof fetch;
    const view = new SearchView(() => {}, () => {});
    await view.init();
    const text = view.render(100, 30).join('\n');
    expect(text).toContain('500');
    expect(text).not.toContain('No se encontraron resultados para');

    globalThis.fetch = mock(async () => Response.json({ stories: [] })) as unknown as typeof fetch;
    await view.handleKey(key('r'));
    const emptyText = view.render(100, 30).join('\n');
    expect(emptyText).toContain('No se encontraron resultados');
  });
});
