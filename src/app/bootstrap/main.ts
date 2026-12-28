import { AppShell } from '../app-shell';
import { LifecycleManager } from './lifecycle';
import { APP_CONSTANTS } from '../../shared/constants/app.constants';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { COLORS } from '../../shared/constants/colors.constants';
import { runUpdateCommand } from '../../infrastructure/update/update-service';
import { runDoctor } from '../../infrastructure/diagnostics/doctor';
import { runTerminalCommand } from '../../platform/terminal/terminal-commands';
import { applyTerminalPreferences } from '../../platform/terminal/terminal-config';
import { isDeveloperBuild } from '../../shared/config/build-flavor';

export async function bootstrap(): Promise<void> {
  const args = process.argv.slice(2);

  // Verificación de argumentos de línea de comandos simples
  if (args.includes('--version') || args.includes('-v') || args.includes('version') || args.includes('/version')) {
    console.log(`\n  ${COLORS.BOLD}${COLORS.ORANGE}${APP_CONSTANTS.NAME}${COLORS.RESET}  [v${APP_CONSTANTS.VERSION}]`);
    console.log(`  ────────────────────────────────────────────────────────────────────────────`);
    console.log(`    ${APP_CONSTANTS.TAGLINE} — ${APP_CONSTANTS.DESCRIPTION}`);
    console.log(`    Versión:      v${APP_CONSTANTS.VERSION}`);
    console.log(`    Runtime:      Bun ${Bun.version}`);
    console.log(`    Plataforma:   ${process.platform} (${process.arch})`);
    console.log(`    Repositorio:  ${APP_CONSTANTS.REPOSITORY_URL}\n`);
    process.exit(0);
  }

  if (args[0]?.toLowerCase() === '/update' || args[0]?.toLowerCase() === '--update') {
    await runUpdateCommand(args.slice(1));
    return;
  }

  if (args[0]?.toLowerCase() === 'doctor') {
    await runDoctor();
    return;
  }

  if (args[0]?.toLowerCase() === 'terminal') {
    await runTerminalCommand(args.slice(1));
    return;
  }

  if (isDeveloperBuild() && args[0]?.toLowerCase() === 'dev') {
    const { runDevCommand } = await import('../../infrastructure/observability/metrics-cli');
    runDevCommand(args.slice(1));
    return;
  }

  if (args.includes('--help') || args.includes('-h') || args.includes('help')) {
    const lines = HeaderComponent.render({ width: 80 });
    console.log(lines.join('\n'));
    console.log(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Flujo Principal de Wattpad CLI:${COLORS.RESET}`);
    console.log(`    1. Pantalla inicial de bienvenida (Iniciar sesión / Crear cuenta)`);
    console.log(`    2. Menú principal interactivo:`);
    console.log(`       1. Buscar novelas (búsqueda y paginación en Wattpad)`);
    console.log(`       2. Comentarios y actividad (recuentos públicos y enlaces oficiales)`);
    console.log(`       3. Notificaciones (se consultan en Wattpad; no se leen desde la CLI)`);
    console.log(`       4. Biblioteca (novelas guardadas en Wattpad)`);
    console.log(`       5. Mis historias (publicaciones remotas y manuscritos locales)`);
    console.log(`       6. Crear historia (manuscrito local sin conexión)`);
    console.log(`       7. Mi perfil (datos reales de la cuenta)`);
    console.log(`       8. Configuración (preferencias locales)`);
    console.log(`       9. Actualizaciones (GitHub Releases)`);
    console.log(`      10. Cerrar sesión`);
    console.log('');
    console.log(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Comandos:${COLORS.RESET}`);
    console.log(`    wattpad doctor   : Diagnóstico con estados OK/PARTIAL/UNAVAILABLE/UNSUPPORTED/NOT_CHECKED`);
    console.log(`    wattpad terminal : Terminal, protocolos gráficos y configuración reversible`);
    console.log(`    wattpad /update  : Comprobar e instalar actualizaciones verificadas`);
    if (isDeveloperBuild()) {
      console.log(`    wattpad dev      : Herramientas internas de desarrollo (métricas y errores)`);
    }
    console.log('');
    console.log(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Navegación universal:${COLORS.RESET}`);
    console.log(`    ↑ / ↓   : Moverse entre elementos`);
    console.log(`    ← / →   : Cambiar valores de filtros o mover cursor`);
    console.log(`    Enter   : Seleccionar / Abrir / Confirmar`);
    console.log(`    Esc     : Volver / Salir`);
    console.log(`    Tab     : Cambiar sección o filtros`);
    console.log(`    Ctrl+P  : Abrir paleta rápida de comandos`);
    console.log(`    Ctrl+C  : Salir de forma segura\n`);
    process.exit(0);
  }

  // Cualquier comando posicional no registrado (incluidos `metrics` o `dev` en release)
  // devuelve el error genérico sin revelar herramientas internas.
  if (args.length > 0 && !args[0]!.startsWith('-')) {
    console.error(`\n  Comando desconocido: ${args[0]}. Usa \`wattpad --help\` para ver los comandos disponibles.\n`);
    process.exit(1);
  }

  // Iniciar la TUI interactiva
  applyTerminalPreferences();
  const shell = new AppShell();
  LifecycleManager.setup(() => shell.shutdown());
  await shell.start();
}
