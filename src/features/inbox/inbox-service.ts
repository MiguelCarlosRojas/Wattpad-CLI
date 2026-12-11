/**
 * Wattpad retiró los mensajes privados entre usuarios el 6 de mayo de 2024.
 * Este servicio no intenta restaurarlos ni consulta rutas retiradas.
 *
 * La actividad pública se consulta en "Comentarios y actividad", que usa los
 * recuentos reales incluidos en las respuestas verificadas de historias y
 * capítulos y abre la página oficial para leer los comentarios.
 */
export class InboxService {
  public static getMessagingAvailability(): { available: false; reason: string } {
    return {
      available: false,
      reason: 'Wattpad retiró los mensajes privados el 6 de mayo de 2024. La CLI no recupera DMs.',
    };
  }

  public static getNotificationsAvailability(): { cli: false; officialUrl: string } {
    return { cli: false, officialUrl: 'https://www.wattpad.com/notifications' };
  }
}
