import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { InboxConversation, ConversationMessage } from '../../../shared/types/inbox.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { formatDate } from '../../../shared/utils/string-utils';
import { composeViewFrame, resolveViewport, ScrollState, isScrollKey } from '../../../platform/terminal/layout/viewport';

export class ConversationView implements ViewInterface {
  public id = 'conversation' as const;
  private conversation: InboxConversation;
  private messages: ConversationMessage[] = [];
  private scroll = new ScrollState();
  private onBack: () => void;

  constructor(conversation: InboxConversation, onBack: () => void) {
    this.conversation = conversation;
    this.onBack = onBack;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const header = [
      ...HeaderComponent.render({ width, height, connectedUser: SessionManager.getUsername() }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Conversación con @${this.conversation.withUsername}${COLORS.RESET} (${this.conversation.withDisplayName})`,
    ];
    const footer = FooterComponent.render(['↑↓ Scroll', 'PgUp/PgDn', 'Esc Volver al buzón'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - header.length - footer.length);
    const content: string[] = [''];

    if (this.messages.length === 0) {
      content.push(`  ${COLORS.TEXT_MUTED}La API disponible no permite cargar el historial de mensajes de esta conversación.${COLORS.RESET}`);
      content.push('');
    }

    this.messages.forEach((m) => {
      const senderStyle = m.isMine ? `${COLORS.BOLD}${COLORS.ORANGE}Tú${COLORS.RESET}` : `${COLORS.BOLD}${COLORS.INFO}@${m.senderUsername}${COLORS.RESET}`;
      content.push(`  ${senderStyle}  ${COLORS.TEXT_DIM}${formatDate(m.sentAt)}${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MAIN}${m.text}${COLORS.RESET}`);
      content.push('');
    });

    this.scroll.update(content.length, bodyRows);
    return composeViewFrame({ width, height, header, body: content.slice(this.scroll.offset, this.scroll.offset + bodyRows), footer, fill: true });
  }

  public handleKey(event: KeyPressEvent): void {
    if (isScrollKey(event.key)) {
      this.scroll.handleKey(event.key);
      return;
    }
    if (event.key === 'escape') {
      this.onBack();
    }
  }
}
