const { EmbedBuilder } = require('discord.js');

const HOURS_LOG_CHANNEL_ID = '1487555492820553738';

function toSafeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function round2(value) {
  return Math.round(toSafeNumber(value) * 100) / 100;
}

function formatDelta(delta) {
  const rounded = round2(delta);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}`;
}

async function logHoursUpdate(client, interaction, userId, oldData, newData) {
  const oldTotal = round2(oldData?.totalHours);
  const newTotal = round2(newData?.totalHours);
  const oldCategory = round2(oldData?.categoryHours);
  const newCategory = round2(newData?.categoryHours);

  const totalChanged = oldTotal !== newTotal;
  const categoryChanged = oldCategory !== newCategory;

  if (!totalChanged && !categoryChanged) {
    return false;
  }

  try {
    const channel = await client.channels.fetch(HOURS_LOG_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      return false;
    }

    const actor = interaction?.user ? `<@${interaction.user.id}>` : 'Unknown';
    const nowUnix = Math.floor(Date.now() / 1000);

    const embed = new EmbedBuilder()
      .setTitle('Hours Updated')
      .setColor(0x2f5aa8)
      .addFields(
        { name: 'User', value: `<@${userId}>`, inline: true },
        { name: 'Updated By', value: actor, inline: true },
        { name: 'When', value: `<t:${nowUnix}:R>`, inline: true },
        {
          name: 'Previous Total Hours',
          value: `${oldTotal}`,
          inline: true
        },
        {
          name: 'New Total Hours',
          value: `${newTotal} (${formatDelta(newTotal - oldTotal)})`,
          inline: true
        },
        {
          name: 'Previous Category Hours',
          value: `${oldCategory}`,
          inline: true
        },
        {
          name: 'New Category Hours',
          value: `${newCategory} (${formatDelta(newCategory - oldCategory)})`,
          inline: true
        }
      )
      .setTimestamp();

    await channel.send({ embeds: [embed] });
    return true;
  } catch (error) {
    console.error('Failed to log hours update:', error);
    return false;
  }
}

module.exports = {
  HOURS_LOG_CHANNEL_ID,
  logHoursUpdate
};
