import { env } from '../config/env.config';

/**
 * Constantes generales de Wattpad CLI
 */
export const APP_CONSTANTS = {
  NAME: 'WATTPAD CLI',
  VERSION: '0.0.2',
  TAGLINE: 'Terminal de escritura',
  DESCRIPTION: 'Tu espacio para crear historias',
  DEFAULT_WIDTH: 80,
  MIN_WIDTH: 70,
  MIN_HEIGHT: 20,
  WATTPAD_BASE_URL: env.WATTPAD_BASE_URL,
  WATTPAD_API_BASE_URL: env.WATTPAD_API_BASE_URL,
  REPOSITORY_URL: `https://github.com/${env.GITHUB_REPOSITORY}`,
  RENDER_BASE_URL: env.RENDER_BASE_URL,
  USER_DATA_DIR_NAME: '.wattpad',
  DIVIDER_CHAR: '─',
};

export const ASCII_LOGO = [
  '██╗    ██╗',
  '██║ █╗ ██║',
  '╚███╔███╔╝',
];
