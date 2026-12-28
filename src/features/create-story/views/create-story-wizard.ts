import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { StoryCreationService, CreateStoryPayload } from '../story-creation-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { composeViewFrame, isScrollKey, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';

export class CreateStoryWizard implements ViewInterface {
  public id = 'create-story' as const;
  private currentStep: 1 | 2 | 3 | 4 | 5 = 1;
  private scroll = new ScrollState();

  // Form fields
  private title = '';
  private description = '';
  private genre = 'Fantasía';
  private tagsStr = '';
  private coverPath = '';
  private rating: 'everyone' | 'mature' = 'everyone';
  private copyright = 'Todos los derechos reservados';

  private activeFieldIdx = 0; // For step 1 fields
  private statusMessage = '';
  private onFinished: () => void;
  private onCancel: () => void;

  private genresList = ['Fantasía', 'Romance', 'Ciencia ficción', 'Misterio', 'Terror', 'Aventura', 'Drama', 'Acción', 'Juvenil'];

  constructor(onFinished: () => void, onCancel: () => void) {
    this.onFinished = onFinished;
    this.onCancel = onCancel;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const user = SessionManager.getUsername();
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: user, height }),
      `  ${COLORS.BOLD}${COLORS.ORANGE}Asistente para Crear Historia — Paso ${this.currentStep} de 5${COLORS.RESET}`,
    ];
    const footer = FooterComponent.render(['Tab Siguiente paso', 'Esc Volver / Cancelar', 'Enter Confirmar'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    const content: string[] = [''];

    if (this.currentStep === 1) {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Paso 1: Información Principal${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Usa ↑↓ para cambiar de campo, escribe tu texto y presiona Enter al terminar.${COLORS.RESET}`);
      content.push('');

      const f0Pointer = this.activeFieldIdx === 0 ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      content.push(`  ${f0Pointer}${COLORS.TEXT_MUTED}Título:${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.title}${this.activeFieldIdx === 0 ? '_' : ''}${COLORS.RESET}`);

      const f1Pointer = this.activeFieldIdx === 1 ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      content.push(`  ${f1Pointer}${COLORS.TEXT_MUTED}Descripción:${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.description}${this.activeFieldIdx === 1 ? '_' : ''}${COLORS.RESET}`);

      const f2Pointer = this.activeFieldIdx === 2 ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      content.push(`  ${f2Pointer}${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${COLORS.ORANGE}◄ ${this.genre} ►${COLORS.RESET} ${COLORS.TEXT_DIM}(Usa ←→ para cambiar)${COLORS.RESET}`);

      const f3Pointer = this.activeFieldIdx === 3 ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      content.push(`  ${f3Pointer}${COLORS.TEXT_MUTED}Etiquetas:${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.tagsStr}${this.activeFieldIdx === 3 ? '_' : ''}${COLORS.RESET} ${COLORS.TEXT_DIM}(separadas por comas)${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}Presiona Tab para avanzar al Paso 2 cuando tengas el título listo.${COLORS.RESET}`);
    } else if (this.currentStep === 2) {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Paso 2: Portada de la Novela${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Selecciona una imagen local (.jpg, .png) o déjala en blanco para continuar.${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.ORANGE}❯ Ruta de imagen:${COLORS.RESET} ${this.coverPath}_`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Enter o Tab para continuar al Paso 3, Esc para volver]${COLORS.RESET}`);
    } else if (this.currentStep === 3) {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Paso 3: Detalles de Publicación${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Configura la clasificación de la obra (Usa ←→ para alternar):${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.ORANGE}❯ Clasificación de contenido:${COLORS.RESET} ${this.rating === 'everyone' ? `${COLORS.SUCCESS}Todo público (Para todas las edades)${COLORS.RESET}` : `${COLORS.WARNING}Contenido adulto (+18)${COLORS.RESET}`}`);
      content.push(`  ${COLORS.TEXT_MUTED}Derechos de autor:${COLORS.RESET} ${this.copyright}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Enter o Tab para avanzar a la Revisión, Esc para volver]${COLORS.RESET}`);
    } else if (this.currentStep === 4) {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Paso 4: Revisión del Manuscrito${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Comprueba los datos antes de guardar la nueva historia:${COLORS.RESET}`);
      content.push('');
      content.push(`    ${COLORS.TEXT_MUTED}Título:${COLORS.RESET}        ${COLORS.BOLD}${COLORS.TEXT_MAIN}${this.title}${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}Género:${COLORS.RESET}        ${this.genre}`);
      content.push(`    ${COLORS.TEXT_MUTED}Descripción:${COLORS.RESET}   ${this.description || '(Sin descripción)'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Etiquetas:${COLORS.RESET}     ${this.tagsStr || '(Ninguna)'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Clasificación:${COLORS.RESET} ${this.rating === 'everyone' ? 'Todo público' : 'Adultos (+18)'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Ubicación:${COLORS.RESET}     Directorio local (~/.wattpad/manuscripts/stories/)`);
      content.push('');
      content.push(`  ${COLORS.TEXT_MUTED}[Presiona Enter para Confirmar y Guardar, Esc para modificar]${COLORS.RESET}`);
    } else if (this.currentStep === 5) {
      content.push(`  ${COLORS.BOLD}${COLORS.SUCCESS}✓ ¡Historia Creada Exitosamente!${COLORS.RESET}`);
      content.push('');
      content.push(`  Tu historia "${this.title}" se ha guardado localmente en tu biblioteca de autor.`);
      content.push(`  Estado: ${COLORS.WARNING}MANUSCRITO LOCAL${COLORS.RESET} (No publicado en Wattpad aún).`);
      content.push(`  Puedes comenzar a escribir capítulos de inmediato desde "Mis historias".`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Presiona Enter para ir a Mis Historias]${COLORS.RESET}`);
    }

    if (this.statusMessage) {
      content.push(`  ${this.statusMessage}`);
      content.push('');
    }

    this.scroll.update(content.length, bodyRows);
    const body = content.slice(this.scroll.offset, this.scroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if ((event.key === 'wheel-up' || event.key === 'wheel-down' || event.key === 'pageup' || event.key === 'pagedown') && !(this.currentStep === 1 && (event.key === 'pageup' || event.key === 'pagedown'))) {
      this.scroll.handleKey(event.key);
      return;
    }
    if (this.currentStep === 1) {
      if (event.key === 'escape') {
        this.onCancel();
        return;
      }
      if (event.key === 'up') {
        this.activeFieldIdx = (this.activeFieldIdx - 1 + 4) % 4;
        return;
      }
      if (event.key === 'down' || event.key === 'enter') {
        if (this.activeFieldIdx === 3 && this.title.trim()) {
          this.currentStep = 2;
        } else {
          this.activeFieldIdx = (this.activeFieldIdx + 1) % 4;
        }
        return;
      }
      if (event.key === 'tab') {
        if (this.title.trim()) {
          this.currentStep = 2;
        } else {
          this.statusMessage = `${COLORS.ERROR}Por favor ingresa al menos un título para la historia.${COLORS.RESET}`;
        }
        return;
      }

      // Manejo de valores de campo
      if (this.activeFieldIdx === 0) {
        if (event.key === 'backspace') this.title = this.title.slice(0, -1);
        else if (event.key.length === 1 && !event.ctrl && !event.alt) this.title += event.key;
      } else if (this.activeFieldIdx === 1) {
        if (event.key === 'backspace') this.description = this.description.slice(0, -1);
        else if (event.key.length === 1 && !event.ctrl && !event.alt) this.description += event.key;
      } else if (this.activeFieldIdx === 2) {
        const curIdx = this.genresList.indexOf(this.genre);
        if (event.key === 'left') {
          this.genre = this.genresList[(curIdx - 1 + this.genresList.length) % this.genresList.length];
        } else if (event.key === 'right') {
          this.genre = this.genresList[(curIdx + 1) % this.genresList.length];
        }
      } else if (this.activeFieldIdx === 3) {
        if (event.key === 'backspace') this.tagsStr = this.tagsStr.slice(0, -1);
        else if (event.key.length === 1 && !event.ctrl && !event.alt) this.tagsStr += event.key;
      }
      return;
    }

    if (this.currentStep === 2) {
      if (event.key === 'escape') {
        this.currentStep = 1;
        return;
      }
      if (event.key === 'enter' || event.key === 'tab') {
        this.currentStep = 3;
        return;
      }
      if (event.key === 'backspace') {
        this.coverPath = this.coverPath.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        this.coverPath += event.key;
      }
      return;
    }

    if (this.currentStep === 3) {
      if (event.key === 'escape') {
        this.currentStep = 2;
        return;
      }
      if (event.key === 'left' || event.key === 'right') {
        this.rating = this.rating === 'everyone' ? 'mature' : 'everyone';
        return;
      }
      if (event.key === 'enter' || event.key === 'tab') {
        this.currentStep = 4;
        return;
      }
      return;
    }

    if (this.currentStep === 4) {
      if (event.key === 'escape') {
        this.currentStep = 3;
        return;
      }
      if (event.key === 'enter') {
        const tags = this.tagsStr
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean);

        const payload: CreateStoryPayload = {
          title: this.title,
          description: this.description,
          language: 'es',
          genre: this.genre,
          tags,
          coverPath: this.coverPath || undefined,
          rating: this.rating,
          copyright: this.copyright,
        };

        await StoryCreationService.createStory(payload);
        this.currentStep = 5;
        return;
      }
      return;
    }

    if (this.currentStep === 5) {
      if (event.key === 'enter' || event.key === 'escape') {
        this.onFinished();
      }
    }
  }
}
