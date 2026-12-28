import type { CliSettings } from './local-store';
import { metrics } from '../observability/metrics-service';
import { resetTerminalGraphicsCache } from '../../platform/terminal/graphics/terminal-capabilities';
import { ImageService } from '../images/image-service';
import { isDeveloperBuild } from '../../shared/config/build-flavor';

let appliedProtocol: string | null = null;

/**
 * Aplica de forma real las preferencias que afectan al runtime actual:
 * protocolo de imágenes, calidad de renderizado, caché y monitorización.
 */
export function applyRuntimeSettings(settings: CliSettings): void {
  const protocol = settings.imageProtocol;
  if (protocol === 'auto') {
    if (appliedProtocol && process.env.WATTPAD_IMAGE_PROTOCOL === appliedProtocol) {
      delete process.env.WATTPAD_IMAGE_PROTOCOL;
    }
    appliedProtocol = null;
  } else {
    process.env.WATTPAD_IMAGE_PROTOCOL = protocol;
    appliedProtocol = protocol;
  }
  resetTerminalGraphicsCache();

  if (isDeveloperBuild()) {
    metrics.configure({
      enabled: settings.metricsEnabled,
      logLevel: settings.metricsLogLevel,
      retentionDays: settings.metricsRetentionDays,
    });
  }
  ImageService.configureRuntime({
    quality: settings.imageQuality,
    cacheTtlDays: settings.imageCacheTtlDays,
  });
}
