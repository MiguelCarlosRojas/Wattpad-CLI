import { COLORS } from './colors.constants';

/**
 * Estados de datos visibles en la interfaz. Permiten distinguir información
 * actualizada, local, vacía, no disponible, no compatible y acciones que
 * requieren continuar en la página oficial de Wattpad.
 */
export type DataState = 'fresh' | 'partial' | 'local' | 'empty' | 'unavailable' | 'unsupported' | 'browser';

interface DataStateDefinition {
  icon: string;
  color: string;
  label: string;
}

export const DATA_STATES: Record<DataState, DataStateDefinition> = {
  fresh: { icon: '●', color: COLORS.SUCCESS, label: 'Información actualizada' },
  partial: { icon: '◐', color: COLORS.WARNING, label: 'Información parcial' },
  local: { icon: '◆', color: COLORS.INFO, label: 'Información local' },
  empty: { icon: '○', color: COLORS.TEXT_MUTED, label: 'Sin resultados' },
  unavailable: { icon: '!', color: COLORS.ERROR, label: 'Servicio no disponible' },
  unsupported: { icon: '×', color: COLORS.WARNING, label: 'Función no compatible' },
  browser: { icon: '↗', color: COLORS.INFO, label: 'Requiere abrir Wattpad' },
};

export function dataStateLabel(state: DataState): string {
  const definition = DATA_STATES[state];
  return `${definition.color}${definition.icon} ${definition.label}${COLORS.RESET}`;
}

export function dataStateLine(state: DataState, detail = '', indent = 2): string {
  const definition = DATA_STATES[state];
  const suffix = detail ? ` ${COLORS.TEXT_DIM}· ${detail}${COLORS.RESET}` : '';
  return `${' '.repeat(indent)}${definition.color}${definition.icon} ${definition.label}${COLORS.RESET}${suffix}`;
}
