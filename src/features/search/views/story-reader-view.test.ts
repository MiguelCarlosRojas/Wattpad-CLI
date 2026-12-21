import { afterEach, describe, expect, it, mock } from 'bun:test';
import { StoryReaderView, parseChapterBlocks } from './story-reader-view';
import { StoryDetailsService } from '../story-details-service';
import { KeyPressEvent } from '../../../shared/types/navigation.types';
import { ApiResult } from '../../../shared/types/api-result.types';
import { stripAnsi } from '../../../shared/utils/ansi';

function key(name: string): KeyPressEvent {
  return { key: name, ctrl: false, shift: false, alt: false, raw: name };
}

const IMG_1 = 'https://img.wattpad.com/e21eb88840d76626be681785c538a3413e83f2b7/68747470733a2f2f73332e616d617a6f6e6177732e636f6d2f77617474706164';
const IMG_2 = 'https://img.wattpad.com/04f122e4df1f21f70c2e051585eb4c0a964bbad0/68747470733a2f2f73332e616d617a6f6e6177732e636f6d2f7761747470616432';

const originalGetDetails = StoryDetailsService.getDetails;
const originalGetChapterText = StoryDetailsService.getChapterText;

afterEach(() => {
  StoryDetailsService.getDetails = originalGetDetails;
  StoryDetailsService.getChapterText = originalGetChapterText;
});

describe('parseo seguro de capítulos con imágenes', () => {
  it('mantiene texto e imágenes de Wattpad en orden original', () => {
    const html = [
      '<p>Inicio del capítulo</p>',
      `<img src="${IMG_1}" data-original-width="1920" data-original-height="1080" alt="Escena 1">`,
      `<img src="${IMG_1}">`, // duplicada consecutiva: debe ignorarse
      '<p>Texto intermedio</p>',
      `<img src="${IMG_2}" data-original-width="1200" data-original-height="1200">`,
      '<img src="https://evil.example/tracker.png">',
      '<script>alert(1)</script>',
      '<p>Final</p>',
    ].join('');

    const blocks = parseChapterBlocks(html);
    expect(blocks).toHaveLength(5);
    expect(blocks[0]).toEqual({ type: 'text', text: 'Inicio del capítulo' });
    expect(blocks[1]).toEqual({ type: 'image', url: IMG_1, width: 1920, height: 1080, alt: 'Escena 1' });
    expect(blocks[2]).toEqual({ type: 'text', text: 'Texto intermedio' });
    expect(blocks[3]).toEqual({ type: 'image', url: IMG_2, width: 1200, height: 1200, alt: undefined });
    expect(blocks[4]).toEqual({ type: 'text', text: 'Final' });
  });
});

describe('navegación de partes y scroll en StoryReaderView', () => {
  const sampleParts = [
    { id: '101', title: 'Parte 1: Inicio' },
    { id: '102', title: 'Parte 2: El bosque' },
    { id: '103', title: 'Parte 3: Desenlace' },
  ];

  function setupMockStory(partBodies: Record<string, string>) {
    const requestedIds: string[] = [];
    StoryDetailsService.getDetails = mock(async () => ({
      success: true as const,
      status: 200,
      fetchedAt: new Date().toISOString(),
      data: {
        id: '999',
        title: 'Mi Historia',
        description: 'Demo',
        authorUsername: 'autor',
        authorDisplayName: 'Autor',
        categories: [],
        tags: [],
        parts: sampleParts,
        wattpadUrl: 'https://www.wattpad.com/story/999',
      },
    }));
    StoryDetailsService.getChapterText = mock(async (partId: string): Promise<ApiResult<string>> => {
      requestedIds.push(partId);
      return {
        success: true,
        status: 200,
        fetchedAt: new Date().toISOString(),
        data: partBodies[partId] || '',
      };
    });
    return requestedIds;
  }

  it('avanza parte 1 -> 2 -> 3 y retrocede 3 -> 2 usando los IDs reales', async () => {
    const requested = setupMockStory({
      '101': '<p>Contenido único de la primera parte</p>',
      '102': '<p>Contenido único de la segunda parte</p>',
      '103': '<p>Contenido único de la tercera parte</p>',
    });

    const reader = new StoryReaderView('999', 'Mi Historia', () => {});
    await reader.init();
    await reader.handleKey(key('enter'));
    expect(reader.getState().currentPartId).toBe('101');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('primera parte');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('Parte 1 de 3');

    await reader.handleKey(key('right'));
    expect(reader.getState().currentPartId).toBe('102');
    expect(reader.getState().currentPartTitle).toBe('Parte 2: El bosque');
    const page2 = stripAnsi(reader.render(80, 24).join('\n'));
    expect(page2).toContain('segunda parte');
    expect(page2).not.toContain('primera parte');
    expect(page2).toContain('Parte 2 de 3');

    await reader.handleKey(key('right'));
    expect(reader.getState().currentPartId).toBe('103');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('tercera parte');

    // Límite superior: no avanza más allá de la última parte
    await reader.handleKey(key('right'));
    expect(reader.getState().currentPartId).toBe('103');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('última parte');

    // Retroceder: regresa a la parte 2
    await reader.handleKey(key('left'));
    expect(reader.getState().currentPartId).toBe('102');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('segunda parte');

    expect(requested).toEqual(['101', '102', '103', '102']);
  });

  it('descarta respuestas asíncronas obsoletas al cambiar de parte rápidamente', async () => {
    let resolvePart2!: (value: ApiResult<string>) => void;
    let resolvePart3!: (value: ApiResult<string>) => void;

    StoryDetailsService.getDetails = mock(async () => ({
      success: true as const,
      status: 200,
      fetchedAt: new Date().toISOString(),
      data: {
        id: '999',
        title: 'Mi Historia',
        description: '',
        authorUsername: 'autor',
        authorDisplayName: 'Autor',
        categories: [],
        tags: [],
        parts: sampleParts,
        wattpadUrl: 'https://www.wattpad.com/story/999',
      },
    }));
    StoryDetailsService.getChapterText = mock((partId: string): Promise<ApiResult<string>> => {
      if (partId === '101') return Promise.resolve({ success: true, status: 200, fetchedAt: new Date().toISOString(), data: '<p>Uno</p>' });
      if (partId === '102') return new Promise<ApiResult<string>>((resolve) => { resolvePart2 = resolve; });
      return new Promise<ApiResult<string>>((resolve) => { resolvePart3 = resolve; });
    });

    const reader = new StoryReaderView('999', 'Mi Historia', () => {});
    await reader.init();
    await reader.loadPartByIndex(0);
    const p2 = reader.loadPartByIndex(1);
    const p3 = reader.loadPartByIndex(2);

    resolvePart3({ success: true, status: 200, fetchedAt: new Date().toISOString(), data: '<p>Tres final</p>' });
    await p3;
    resolvePart2({ success: true, status: 200, fetchedAt: new Date().toISOString(), data: '<p>Dos viejo</p>' });
    await p2;

    expect(reader.getState().currentPartId).toBe('103');
    expect(reader.getState().currentPartTitle).toBe('Parte 3: Desenlace');
    expect(stripAnsi(reader.render(80, 24).join('\n'))).toContain('Tres final');
  });

  it('desplaza con rueda del mouse y respeta límites superior e inferior', async () => {
    const longBody = Array.from({ length: 40 }, (_, i) => `<p>Párrafo número ${i + 1}</p>`).join('');
    setupMockStory({ '101': longBody });

    const reader = new StoryReaderView('999', 'Mi Historia', () => {});
    await reader.init();
    await reader.loadPartByIndex(0);
    reader.render(80, 20);
    expect(reader.getState().scrollOffset).toBe(0);

    // Subir desde arriba no produce valores negativos
    await reader.handleKey(key('wheel-up'));
    expect(reader.getState().scrollOffset).toBe(0);

    // Bajar con rueda del mouse desplaza el contenido
    await reader.handleKey(key('wheel-down'));
    expect(reader.getState().scrollOffset).toBe(3);

    // Ir al final con End y bajar no excede el máximo
    await reader.handleKey(key('end'));
    const maxOffset = reader.getState().scrollOffset;
    expect(maxOffset).toBeGreaterThan(0);
    await reader.handleKey(key('wheel-down'));
    expect(reader.getState().scrollOffset).toBe(maxOffset);

    // Volver al inicio
    await reader.handleKey(key('home'));
    expect(reader.getState().scrollOffset).toBe(0);
  });
});
