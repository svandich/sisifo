import { Injectable, Logger } from '@nestjs/common';
import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ISlashCommand } from '../bot/slash-command.interface';
import { ProgCompService } from './progcomp.service';

/**
 * `/vincular`: links the invoking Discord account to a ProgComp user. Discord tells us who ran the
 * command, so the account is proven; the reply (with a one-time link) is ephemeral because whoever
 * opens that link while signed in gets this Discord account linked to their ProgComp user.
 */
@Injectable()
export class VincularCommand implements ISlashCommand {
  private readonly logger = new Logger(VincularCommand.name);

  constructor(private readonly progcomp: ProgCompService) {}

  readonly data = new SlashCommandBuilder()
    .setName('vincular')
    .setDescription('Vincula tu cuenta de Discord con tu usuario de ProgComp');

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!this.progcomp.isEnabled()) {
      await interaction.reply({ content: 'La vinculación con ProgComp no está configurada en este bot.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const link = await this.progcomp.createDiscordLinkToken(interaction.user.id, interaction.user.username);
      const lines = [
        link.linkedNickname
          ? `Tu cuenta de Discord ya está vinculada a **${link.linkedNickname}** en ProgComp. Si quieres moverla a otro usuario, usa este enlace con ese usuario.`
          : 'Para vincular tu cuenta de Discord con ProgComp:',
        link.linkUrl
          ? `Abre este enlace con tu sesión de ProgComp iniciada: ${link.linkUrl}`
          : `Ingresa este código en tu perfil de ProgComp: \`${link.token}\``,
        `Vale por ${link.expiresInMinutes} minutos y sirve una sola vez. No lo compartas: quien lo use se queda con esta cuenta de Discord vinculada.`,
      ];
      await interaction.editReply(lines.join('\n'));
    } catch (err) {
      this.logger.error(`/vincular falló para ${interaction.user.id}: ${err.message}`);
      await interaction.editReply(`❌ ${err.message}`);
    }
  }
}
