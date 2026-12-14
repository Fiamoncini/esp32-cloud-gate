// User-facing text (Brazilian Portuguese). The rest of the code speaks in
// structured events; this is the only place that turns them into sentences.

const RESET_TEXT = {
  power: 'ligou (faltou energia ou foi religada)',
  brownout: 'reiniciou por queda de tensão na alimentação',
  watchdog: 'travou e o watchdog reiniciou',
  panic: 'deu erro no programa e reiniciou',
  server_silence: 'reiniciou sozinha depois de 5 min sem falar com o servidor',
  update: 'reiniciou pra entrar na versão nova',
  button: 'reiniciou pelo botão',
  software: 'reiniciou pelo programa',
  other: 'reiniciou',
};

export const resetText = (reason) => RESET_TEXT[reason] ?? RESET_TEXT.other;

const VIA_TEXT = {
  app: 'acionou',
  voice: 'acionou pela Siri',
  schedule: 'acionou',
  auto_close: 'abre e fecha: 2º pulso',
};

/**
 * @typedef {{ text: string, actor?: string, pulse?: boolean,
 *             notify?: { kind: 'pulse' | 'connection' | 'schedule', author?: string, body: string } }} Rendered
 */

/** @returns {Rendered | null} */
export function render(event) {
  switch (event.type) {
    case 'pulse.delivered': {
      const { actor, via, closeAfterMin, scheduleTime } = event;
      if (via === 'schedule') {
        return { text: `acionou (${scheduleTime})`, actor: 'Agenda', pulse: true,
                 notify: { kind: 'schedule', body: `A agenda das ${scheduleTime} acionou o portão` } };
      }
      const text = closeAfterMin ? `acionou (abre e fecha, ${closeAfterMin} min)` : VIA_TEXT[via];
      const body = via === 'auto_close' ? `2º pulso do abre e fecha de ${actor}`
        : via === 'voice' ? `${actor} acionou o portão pela Siri` : `${actor} acionou o portão`;
      return { text, actor, pulse: true, notify: { kind: 'pulse', author: actor, body } };
    }
    case 'pulse.expired':
      return { text: 'tentou acionar, o portão não respondeu', actor: event.actor, pulse: true };
    case 'auto_close.cancelled':
      return { actor: event.actor, text: event.actor === event.owner
        ? 'cancelou o próprio abre e fecha' : `cancelou o abre e fecha de ${event.owner}` };
    case 'auto_close.skipped_offline':
      return { actor: event.owner, text: 'abre e fecha: portão sem internet, 2º pulso não enviado' };
    case 'schedule.created':
      return { actor: event.actor, text: `criou um horário na agenda: ${event.time}` };
    case 'schedule.deleted':
      return { actor: event.actor, text: `tirou da agenda o horário ${event.time}` };
    case 'schedule.skipped':
      return { actor: 'Agenda', text: event.reason === 'offline'
        ? `${event.time}: portão sem internet, não acionou` : `${event.time}: portão em movimento, pulado` };
    case 'device.offline': {
      const signal = event.rssi != null ? ` (último sinal: ${event.rssi} dBm)` : '';
      return { text: `Portão sem internet${signal}`,
               notify: { kind: 'connection', body: 'O portão ficou sem internet, o app não aciona até voltar' } };
    }
    case 'device.online':
      return { text: 'Portão voltou a ficar online', notify: { kind: 'connection', body: 'O portão voltou a ficar online' } };
    case 'device.rebooted': {
      const before = event.rssiBefore != null ? ` (sinal antes: ${event.rssiBefore} dBm)` : '';
      return { text: `A placa ${resetText(event.reason)}${before}` };
    }
    case 'firmware.staged':
      return { actor: event.actor, text: `enviou a versão ${event.version} da placa (${event.kb} KB)` };
    case 'firmware.cancelled':
      return { actor: event.actor, text: `cancelou a atualização para ${event.version}` };
    case 'firmware.offered':
      return { text: `Enviando a versão ${event.version} pra placa (tentativa ${event.attempt})` };
    case 'firmware.installed':
      return { text: `Placa atualizada para a versão ${event.version}` };
    case 'firmware.rolled_back':
      return { text: `Atualização desfeita: a versão nova não respondeu e a placa voltou pra ${event.version} (tentativa ${event.attempt})` };
    case 'firmware.not_applied':
      return { text: `Atualização não pegou, a placa voltou pra versão ${event.version} (tentativa ${event.attempt})` };
    case 'firmware.failed':
      return { text: `Atualização falhou na placa (erro ${event.code}, tentativa ${event.attempt})` };
    case 'firmware.gave_up':
      return { text: `Atualização para ${event.version} cancelada depois de ${event.attempts} tentativas` };
    case 'push.subscribed':
      return { actor: event.actor, text: 'ligou os avisos num celular' };
    case 'push.unsubscribed':
      return { actor: event.actor, text: 'desligou os avisos num celular' };
    default:
      return null;
  }
}

export const voice = {
  offline: 'O portão está sem internet, não dá pra acionar agora.',
  moving: 'O portão está em movimento.',
  busy: 'O portão ainda está em movimento, aguarde.',
  idle: 'O portão está parado.',
  idleSince: (actor, time) => `O portão está parado. Último acionamento: ${actor}, às ${time}.`,
  sent: 'Pulso enviado ao portão.',
  invalid: 'Ação inválida.',
};
