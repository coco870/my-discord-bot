const cron = require('node-cron');

const onboardingDb = require('../commands/onboarding/store');

const CHAIN_OF_COMMAND_CHANNEL_ID = '1487646027258400951';
const HOURLY_CRON = '0 * * * *';
const MESSAGE_TITLE = '# Chain of Command';

const RANK_ORDER = [
  'Lead Gang Coordinator',
  'Senior Gang Coordinator',
  'Gang Coordinator',
  'Trial Gang Coordinator'
];

function buildGroups() {
  return {
    'Lead Gang Coordinator': [],
    'Senior Gang Coordinator': [],
    'Gang Coordinator': [],
    'Trial Gang Coordinator': []
  };
}

function buildMessageContent(groups) {
  const lines = [MESSAGE_TITLE, ''];

  for (const rank of RANK_ORDER) {
    lines.push(`**${rank}**`);

    if (groups[rank].length === 0) {
      lines.push('None');
    } else {
      lines.push(...groups[rank]);
    }

    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

async function deletePreviousChainOfCommandMessage(channel, botUserId) {
  const recentMessages = await channel.messages.fetch({ limit: 10 });

  const previousMessage = recentMessages.find(message => {
    if (message.author?.id !== botUserId) {
      return false;
    }

    return message.content?.startsWith(MESSAGE_TITLE);
  });

  if (previousMessage) {
    await previousMessage.delete();
  }
}

async function postChainOfCommand(client) {
  const channel = await client.channels.fetch(CHAIN_OF_COMMAND_CHANNEL_ID).catch(() => null);

  if (!channel || !channel.isTextBased()) {
    console.warn(`Chain of Command scheduler skipped: channel ${CHAIN_OF_COMMAND_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  const db = typeof onboardingDb.loadDB === 'function' ? onboardingDb.loadDB() : {};
  const groups = buildGroups();

  for (const user of Object.values(db)) {
    if (!user || typeof user !== 'object') {
      continue;
    }

    if (!user.discordId || !groups[user.rank]) {
      continue;
    }

    groups[user.rank].push(`<@${user.discordId}> — ${user.job || 'Unassigned'}`);
  }

  await deletePreviousChainOfCommandMessage(channel, client.user.id);

  const content = buildMessageContent(groups);
  await channel.send({ content });
}

function startChainOfCommandScheduler(client) {
  const runOnceOnStartup = async () => {
    try {
      await postChainOfCommand(client);
      console.log('Chain of Command posted on startup.');
    } catch (error) {
      console.error('Chain of Command startup post failed:', error);
    }
  };

  runOnceOnStartup();

  const task = cron.schedule(HOURLY_CRON, async () => {
    try {
      await postChainOfCommand(client);
      console.log('Chain of Command updated.');
    } catch (error) {
      console.error('Chain of Command scheduler run failed:', error);
    }
  });

  console.log('Chain of Command scheduler started (hourly).');
  return task;
}

module.exports = {
  startChainOfCommandScheduler,
  postChainOfCommand,
  CHAIN_OF_COMMAND_CHANNEL_ID
};
