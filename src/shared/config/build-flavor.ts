/**
 * Modalidad de compilación y ejecución centralizada de Wattpad CLI.
 *
 * - `release` (predeterminada): distribución pública sin monitorización,
 *   métricas, estadísticas internas ni comandos de desarrollador.
 * - `developer`: entorno privado del desarrollador con observabilidad completa
 *   y almacenamiento aislado en `~/.wattpad/dev/metrics/`.
 *
 * En compilaciones generadas con `--define __WATTPAD_BUILD_FLAVOR__='"release"'`
 * la modalidad queda fijada en tiempo de compilación y no puede cambiarse con
 * variables de entorno ni preferencias de usuario.
 */

export type BuildFlavor = 'release' | 'developer';

declare const __WATTPAD_BUILD_FLAVOR__: string | undefined;

export function getCompiledBuildFlavor(): BuildFlavor | null {
  try {
    if (typeof __WATTPAD_BUILD_FLAVOR__ === 'string') {
      const normalized = __WATTPAD_BUILD_FLAVOR__.trim().toLowerCase();
      if (normalized === 'release' || normalized === 'developer') return normalized;
    }
  } catch {
    // No definida en ejecución directa sin --define.
  }
  return null;
}

export function resolveBuildFlavor(
  envValue: string | undefined = process.env.BUILD_FLAVOR,
  compiledFlavor: BuildFlavor | null = getCompiledBuildFlavor(),
): BuildFlavor {
  if (compiledFlavor === 'release') return 'release';
  if (compiledFlavor === 'developer') return 'developer';
  return envValue?.trim().toLowerCase() === 'developer' ? 'developer' : 'release';
}

export function getBuildFlavor(): BuildFlavor {
  return resolveBuildFlavor();
}

export function isDeveloperBuild(): boolean {
  return getBuildFlavor() === 'developer';
}

export function isReleaseBuild(): boolean {
  return getBuildFlavor() === 'release';
}

export const BUILD_FLAVOR: BuildFlavor = getBuildFlavor();
