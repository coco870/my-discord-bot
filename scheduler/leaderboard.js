const cron = require('node-cron');
const { EmbedBuilder } = require('discord.js');

const onboardingDb = require('../commands/onboarding/store');

const LEADERBOARD_CHANNEL_ID = '1487569246891413534';
const LEADERBOARD_TITLE = 'Coordinator Leaderboard';
const HOURLY_CRON = '0 * * * *';
const MEDALS = ['🥇', '🥈', '🥉'];
const EMBED_DESCRIPTION_MAX = 4096;

function toSafeNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function formatLeaderboardRows(users, metricKey, label) {
  if (users.length === 0) {
    return 'No data';
  }

  return users
    .map((user, index) => {
      const userId = user.discordId;
      const rank = user.rank || 'Unknown Rank';
      const medal = MEDALS[index] ? `${MEDALS[index]} ` : '';
      const metricValue = toSafeNumber(user[metricKey]);

      if (!userId) {
        return `${medal}${index + 1}. ( Unknown User ) - ( ${rank} ) — ${metricValue} ${label}`;
      }

      return `${medal}${index + 1}. ( <@${userId}> ) - ( ${rank} ) — ${metricValue} ${label}`;
    })
    .join('\n');
}

function fitDescription(content) {
  if (content.length <= EMBED_DESCRIPTION_MAX) {
    return content;
  }

  const lines = content.split('\n');
  const kept = [];

  for (const line of lines) {
    const current = kept.join('\n');
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > EMBED_DESCRIPTION_MAX - 32) {
      break;
    }
    kept.push(line);
  }

  return `${kept.join('\n')}\n... (truncated)`;
}

function buildRankedUsers(users, metricKey) {
  return [...users]
    .sort((a, b) => toSafeNumber(b[metricKey]) - toSafeNumber(a[metricKey]));
}

async function deletePreviousLeaderboardMessage(channel, botUserId) {
  const recentMessages = await channel.messages.fetch({ limit: 10 });

  const previousLeaderboard = recentMessages.find(message => {
    if (message.author?.id !== botUserId) {
      return false;
    }

    const firstEmbed = message.embeds?.[0];
    return firstEmbed?.title === LEADERBOARD_TITLE;
  });

  if (previousLeaderboard) {
    await previousLeaderboard.delete();
  }
}

async function postLeaderboard(client) {
  const channel = await client.channels.fetch(LEADERBOARD_CHANNEL_ID).catch(() => null);

  if (!channel || !channel.isTextBased()) {
    console.warn(`Leaderboard scheduler skipped: channel ${LEADERBOARD_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  const db = typeof onboardingDb.loadDB === 'function' ? onboardingDb.loadDB() : {};
  const users = Object.values(db).filter(user => user && typeof user === 'object');

  const rankedHours = buildRankedUsers(users, 'totalHours');
  const rankedTickets = buildRankedUsers(users, 'tickets');

  await deletePreviousLeaderboardMessage(channel, client.user.id);

  const hoursEmbed = new EmbedBuilder()
    .setTitle(LEADERBOARD_TITLE)
    .setColor(0x1f8b4c)
    .setDescription(
      fitDescription(`🏆 Top Hours\n\n${formatLeaderboardRows(rankedHours, 'totalHours', 'hours')}`)
    )
    .setTimestamp();

  const ticketsEmbed = new EmbedBuilder()
    .setTitle(LEADERBOARD_TITLE)
    .setColor(0x136f9c)
    .setDescription(
      fitDescription(`🎫 Top Tickets\n\n${formatLeaderboardRows(rankedTickets, 'tickets', 'tickets')}`)
    )
    .setTimestamp();

  await channel.send({ embeds: [hoursEmbed, ticketsEmbed] });
}

function startLeaderboardScheduler(client) {
  const runOnceOnStartup = async () => {
    try {
      await postLeaderboard(client);
      console.log('Coordinator leaderboard posted on startup.');
    } catch (error) {
      console.error('Coordinator leaderboard startup post failed:', error);
    }
  };

  runOnceOnStartup();

  const task = cron.schedule(HOURLY_CRON, async () => {
    try {
      await postLeaderboard(client);
      console.log('Coordinator leaderboard updated.');
    } catch (error) {
      console.error('Coordinator leaderboard scheduler run failed:', error);
    }
  });

  console.log('Coordinator leaderboard scheduler started (hourly).');
  return task;
}

module.exports = {
  startLeaderboardScheduler,
  postLeaderboard
};
