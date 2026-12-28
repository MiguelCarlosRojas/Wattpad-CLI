/**
 * Tipos de datos para el sistema de navegación universal y vistas
 */

import { ImagePlacement } from './image.types';

export type ScreenId =
  | 'welcome'
  | 'login'
  | 'register'
  | 'main-menu'
  | 'search'
  | 'story-detail'
  | 'story-reader'
  | 'inbox'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'updates'
  | 'monitoring'
  | 'logout'
  | 'conversation'
  | 'library'
  | 'create-story'
  | 'my-stories'
  | 'story-manage'
  | 'chapters'
  | 'chapter-editor'
  | 'image-preview';

export interface MouseEvent {
  type: 'wheel-up' | 'wheel-down' | 'press' | 'release';
  button: number;
  column: number;
  row: number;
}

export interface KeyPressEvent {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  raw: Buffer | string;
  mouse?: MouseEvent;
}

export interface MenuItem {
  id: string;
  label: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  disabled?: boolean;
}

export interface ViewInterface {
  id: ScreenId;
  init?(): Promise<void>;
  render(width: number, height: number): string[];
  handleKey(event: KeyPressEvent): Promise<boolean | void> | boolean | void;
  onEnter?(params?: any): Promise<void> | void;
  onLeave?(): Promise<void> | void;
  /** Imágenes que la vista desea dibujar tras el texto del último `render`. */
  getGraphics?(): ImagePlacement[];
}
