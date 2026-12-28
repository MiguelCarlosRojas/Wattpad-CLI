import { describe, expect, it } from 'bun:test';
import {
  composeViewFrame,
  resolveViewport,
  ScrollState,
  selectionWindow,
  isScrollKey,
  scrollPanelKey,
} from './viewport';
import { stripAnsi, visibleLength } from '../../../shared/utils/ansi';
import { KeyPressEvent } from '../../../shared/types/navigation.types';
import { MainMenuView } from '../../../app/main-menu-view';
import { WelcomeView } from '../../../auth/login/welcome-view';
import { LoginView } from '../../../auth/login/login-view';
import { RegisterView } from '../../../auth/register/register-view';
import { SearchView } from '../../../features/search/views/search-view';
import { StoryDetailView } from '../../../features/search/views/story-detail-view';
import { StoryReaderView } from '../../../features/search/views/story-reader-view';
import { StoryManageView } from '../../../features/my-stories/views/story-manage-view';
import { ChapterListView } from '../../../features/chapters/views/chapter-list-view';
import { ChapterEditor } from '../../../features/chapters/editor/chapter-editor';
import { CreateStoryWizard } from '../../../features/create-story/views/create-story-wizard';
import { InboxView } from '../../../features/inbox/views/inbox-view';
import { NotificationsView } from '../../../features/inbox/views/notifications-view';
import { ConversationView } from '../../../features/inbox/views/conversation-view';
import { MonitoringView } from '../../../features/monitoring/views/monitoring-view';
import { ImagePreviewView } from '../../../features/images/image-preview-view';
import { StoryMetadata } from '../../../shared/types/story.types';
import { SearchResultItem } from '../../../shared/types/search.types';

const SIZES: Array<[number, number]> = [
  [40, 12],
  [60, 18],
  [80, 24],
  [100, 30],
  [140, 40],
  [180, 50],
];

function key(name: string): KeyPressEvent {
  return { key: name, ctrl: false, shift: false, alt: false, raw: name };
}

const story: StoryMetadata = {
  id: 'story-1',
  title: 'Una historia de prueba con título razonablemente largo',
  description: 'Descripción de la historia para pruebas de renderizado adaptativo en terminales pequeñas.',
  language: 'es',
  genre: 'Fantasía',
  tags: ['fantasia'],
  status: 'local',
  totalChapters: 4,
  totalWords: 12000,
  reads: 0,
  votes: 0,
  comments: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
  localOnly: true,
};

const result: SearchResultItem = {
  id: '9001',
  title: 'Historia de búsqueda con un título bastante largo para probar recortes',
  authorUsername: 'autora',
  authorName: 'Autora de Prueba',
  description: 'Resumen largo que debe recortarse correctamente sin desbordar el ancho de la terminal.',
  genre: 'Romance',
  status: 'ongoing',
  statusLabel: 'En curso',
  chaptersCount: 12,
  reads: 50000,
  votes: 1200,
  tags: ['fantasia', 'romance'],
  lastUpdated: '2026-05-01T00:00:00.000Z',
  wattpadUrl: 'https://www.wattpad.com/story/9001',
};

describe('viewport y fotogramas adaptativos', () => {
  it('resuelve límites seguros y compactación para terminales pequeñas', () => {
    expect(resolveViewport(0, 0)).toEqual({ width: 40, height: 12, frameRows: 11, compact: true });
    expect(resolveViewport(Number.NaN, Number.NaN)).toMatchObject({ width: 80, height: 24, frameRows: 23 });
    expect(resolveViewport(40, 12)).toMatchObject({ frameRows: 11, compact: true });
    expect(resolveViewport(60, 18)).toMatchObject({ frameRows: 17, compact: true });
    expect(resolveViewport(80, 24)).toMatchObject({ frameRows: 23, compact: false });
    expect(resolveViewport(100, 30)).toMatchObject({ frameRows: 29, compact: false });
    expect(resolveViewport(140, 40)).toMatchObject({ frameRows: 39, compact: false });
    expect(resolveViewport(180, 50)).toMatchObject({ frameRows: 49, compact: false });
    expect(resolveViewport(9999, 9999)).toMatchObject({ width: 400, height: 200 });
  });

  it('compone exactamente height-1 filas y recorta el cuerpo', () => {
    for (const [width, height] of SIZES) {
      const frame = composeViewFrame({
        width,
        height,
        header: ['cabecera 1', 'cabecera 2'],
        body: Array.from({ length: 200 }, (_, i) => `línea ${i}`),
        footer: ['pie'],
      });
      expect(frame.length).toBe(height - 1);
      expect(frame[0]).toBe('cabecera 1');
      expect(frame[frame.length - 1]).toBe('pie');
      expect(frame.every((line) => visibleLength(line) <= width)).toBe(true);
    }
  });

  it('sin cuerpo ni cabecera nunca devuelve más filas que frameRows', () => {
    const frame = composeViewFrame({ width: 40, height: 12, footer: ['a', 'b', 'c'] });
    expect(frame.length).toBe(11);
  });
});

describe('ScrollState independiente y resistente a límites', () => {
  it('nunca produce offsets negativos ni supera maxOffset', () => {
    const scroll = new ScrollState();
    scroll.update(100, 10);
    expect(scroll.maxOffset).toBe(90);
    expect(scroll.pageSize).toBe(9);
    expect(scroll.isScrollable).toBe(true);

    expect(scroll.handleKey('up', 100, 10)).toEqual({ handled: true, changed: false });
    expect(scroll.offset).toBe(0);

    scroll.handleKey('down', 100, 10);
    expect(scroll.offset).toBe(1);
    scroll.handleKey('end', 100, 10);
    expect(scroll.offset).toBe(90);
    scroll.handleKey('down', 100, 10);
    expect(scroll.offset).toBe(90);
    scroll.handleKey('home', 100, 10);
    expect(scroll.offset).toBe(0);
    scroll.handleKey('pagedown', 100, 10);
    expect(scroll.offset).toBe(9);
    scroll.handleKey('pageup', 100, 10);
    expect(scroll.offset).toBe(0);
    scroll.handleKey('wheel-down', 100, 10);
    expect(scroll.offset).toBe(3);
    scroll.handleKey('wheel-up', 100, 10);
    expect(scroll.offset).toBe(0);
    expect(scroll.handleKey('x', 100, 10)).toEqual({ handled: false, changed: false });
  });

  it('mantiene offsets independientes entre paneles y se adapta al reducir el viewport', () => {
    const a = new ScrollState();
    const b = new ScrollState();
    a.update(60, 10);
    b.update(60, 10);
    a.scrollBy(25);
    b.scrollBy(4);
    expect(a.offset).toBe(25);
    expect(b.offset).toBe(4);
    a.update(60, 40);
    expect(a.offset).toBe(20);
    a.update(60, 80);
    expect(a.offset).toBe(0);
    expect(b.offset).toBe(4);
  });

  it('expone scrollPanelKey y acepta todas las teclas obligatorias', () => {
    const scroll = new ScrollState();
    scroll.update(50, 5);
    for (const k of ['up', 'down', 'pageup', 'pagedown', 'home', 'end']) expect(isScrollKey(k)).toBe(true);
    expect(isScrollKey('wheel-up')).toBe(true);
    expect(isScrollKey('wheel-down')).toBe(true);
    expect(scrollPanelKey(scroll, 'pagedown', 50, 5)).toBe(true);
    expect(scroll.offset).toBe(4);
    expect(scrollPanelKey(scroll, 'a', 50, 5)).toBe(false);
  });

  it('selectionWindow mantiene visible la selección en cualquier tamaño', () => {
    expect(selectionWindow(0, 0, 5)).toEqual({ start: 0, end: 0 });
    expect(selectionWindow(3, 10, 5)).toEqual({ start: 0, end: 3 });
    expect(selectionWindow(100, 0, 5)).toEqual({ start: 0, end: 5 });
    expect(selectionWindow(100, 50, 5)).toEqual({ start: 48, end: 53 });
    expect(selectionWindow(100, 99, 5)).toEqual({ start: 95, end: 100 });
    expect(selectionWindow(100, 50, 0)).toEqual({ start: 50, end: 51 });
  });

  it('cuenta eventos de scroll y fallos de desplazamiento en el sistema central', () => {
    const prev = process.env.BUILD_FLAVOR;
    process.env.BUILD_FLAVOR = 'developer';
    try {
      const scroll = new ScrollState();
      scroll.update(5, 10); // no desplazable
      const before = metricsSnapshot();
      scroll.handleKey('down');
      scroll.handleKey('pagedown');
      scroll.handleKey('home');
      const after = metricsSnapshot();
      expect(after.events).toBeGreaterThanOrEqual(before.events + 3);
      expect(after.failures).toBeGreaterThanOrEqual(before.failures + 2);
    } finally {
      if (prev === undefined) delete process.env.BUILD_FLAVOR;
      else process.env.BUILD_FLAVOR = prev;
    }
  });
});

import { metrics } from '../../../infrastructure/observability/metrics-service';
function metricsSnapshot(): { events: number; failures: number } {
  const counters = metrics.getOverview().ux.counters;
  return { events: counters.scrollEvents, failures: counters.scrollFailures };
}

function checkFrame(view: { render(width: number, height: number): string[] }, label: string): void {
  for (const [width, height] of SIZES) {
    const lines = view.render(width, height);
    expect(lines.length, `${label} ${width}x${height} filas`).toBe(height - 1);
    for (const line of lines) {
      expect(visibleLength(line), `${label} ${width}x${height} ancho: ${stripAnsi(line).slice(0, 80)}`).toBeLessThanOrEqual(width);
    }
  }
}

describe('matriz de vistas adaptadas 40×12 … 180×50', () => {
  it('todas las vistas principales caben en las seis dimensiones', () => {
    const views: Array<{ label: string; view: { render(w: number, h: number): string[] } }> = [
      { label: 'MainMenuView', view: new MainMenuView(() => {}, true) },
      { label: 'WelcomeView', view: new WelcomeView(() => {}) },
      { label: 'LoginView', view: new LoginView(() => {}, () => {}) },
      { label: 'RegisterView', view: new RegisterView(() => {}, () => {}) },
      { label: 'SearchView', view: new SearchView(() => {}, () => {}) },
      { label: 'StoryDetailView', view: new StoryDetailView(result, () => {}, () => {}) },
      { label: 'StoryReaderView', view: new StoryReaderView('1', story.title, () => {}) },
      { label: 'StoryManageView', view: new StoryManageView(story, () => {}, () => {}, () => {}, () => {}) },
      { label: 'ChapterListView', view: new ChapterListView(story, () => {}, () => {}, () => {}) },
      {
        label: 'ChapterEditor',
        view: new ChapterEditor('Historia', {
          id: 'c1', storyId: 'story-1', number: 1, title: 'Capítulo 1', status: 'draft', wordsCount: 0, charsCount: 0,
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', filePath: '',
        }, Array.from({ length: 60 }, (_, i) => `Párrafo ${i} con texto suficiente para el editor.`).join('\n'), () => {}),
      },
      { label: 'CreateStoryWizard', view: new CreateStoryWizard(() => {}, () => {}) },
      { label: 'InboxView', view: new InboxView(() => {}) },
      { label: 'NotificationsView', view: new NotificationsView(() => {}) },
      { label: 'ConversationView', view: new ConversationView({ id: '1', kind: 'comment', title: 'Conversación', preview: 'prev', updatedAt: '2026-01-01T00:00:00.000Z' } as any, () => {}) },
      { label: 'MonitoringView', view: new MonitoringView(() => {}) },
      { label: 'ImagePreviewView', view: new ImagePreviewView({ title: result.title, subtitle: 'Prueba' }, () => {}) },
    ];
    for (const { label, view } of views) checkFrame(view, label);
  });

  it('el menú principal conserva selección y responde a teclado/rueda en varias sesiones', () => {
    for (let session = 0; session < 3; session++) {
      const menu = new MainMenuView(() => {}, true);
      for (const [width, height] of SIZES) {
        const initial = menu.render(width, height);
        expect(initial.length).toBe(height - 1);
        menu.handleKey(key('end'));
        const endFrame = stripAnsi(menu.render(width, height).join('\n'));
        expect(endFrame).toContain('Salir');
        menu.handleKey(key('home'));
        menu.handleKey(key('wheel-down'));
        menu.handleKey(key('down'));
        const frame = menu.render(width, height);
        expect(frame.length).toBe(height - 1);
        expect(frame.every((line) => visibleLength(line) <= width)).toBe(true);
        // La ayuda con scroll también respeta el fotograma exacto.
        menu.handleKey(key('?'));
        const help = menu.render(width, height);
        expect(help.length).toBe(height - 1);
        expect(help.every((line) => visibleLength(line) <= width)).toBe(true);
        menu.handleKey(key('pagedown'));
        menu.handleKey(key('escape'));
      }
    }
  });

  it('el lector responde a scroll en terminales pequeñas y tras redimensionar', async () => {
    const reader = new StoryReaderView('1', story.title, () => {});
    (reader as any).loading = false;
    const parts = [{ id: 'p1', title: 'Parte 1' }];
    (reader as any).details = { id: '1', title: story.title, parts };
    (reader as any).currentPart = parts[0];
    (reader as any).currentPartIndex = 0;
    (reader as any).chapterBlocks = Array.from({ length: 40 }, (_, i) => ({ type: 'text', text: `Línea de contenido ${i}` }));
    const small = reader.render(40, 12);
    expect(small.length).toBe(11);
    const initialOffset = (reader as any).scroll.offset;
    await reader.handleKey(key('pagedown'));
    const afterPage = (reader as any).scroll.offset;
    expect(afterPage).toBeGreaterThan(initialOffset);
    const big = reader.render(140, 40);
    expect(big.length).toBe(39);
    await reader.handleKey(key('end'));
    const atEnd = (reader as any).scroll.offset;
    await reader.handleKey(key('home'));
    expect((reader as any).scroll.offset).toBe(0);
    expect(atEnd).toBeGreaterThan(0);
  });

  it('la vista de búsqueda y la monitorización mantienen el fotograma al mostrar filtros y pestañas', async () => {
    const search = new SearchView(() => {}, () => {});
    for (const [width, height] of SIZES) {
      await search.handleKey(key('tab'));
      await search.handleKey(key('tab'));
      const filterFrame = search.render(width, height);
      expect(filterFrame.length).toBe(height - 1);
      expect(filterFrame.every((line) => visibleLength(line) <= width)).toBe(true);
      await search.handleKey(key('escape'));
      const resultsFrame = search.render(width, height);
      expect(resultsFrame.length).toBe(height - 1);
    }

    const monitor = new MonitoringView(() => {});
    for (const [width, height] of SIZES) {
      for (let tab = 0; tab < 5; tab++) {
        const frame = monitor.render(width, height);
        expect(frame.length).toBe(height - 1);
        expect(frame.every((line) => visibleLength(line) <= width)).toBe(true);
        void monitor.handleKey(key('down'));
        void monitor.handleKey(key('pagedown'));
        if (tab < 4) void monitor.handleKey(key('tab'));
      }
    }
  });
});
