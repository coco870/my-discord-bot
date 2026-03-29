const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags,
  PermissionsBitField
} = require('discord.js');

const fs = require('node:fs/promises');
const path = require('node:path');

const onboardingDb = require('../onboarding/store');

const EVAL_CHANNEL_ID = '1487555419835732099';
const REMOVAL_CHANNEL_ID = '1487671402164256798';
const PROMO_PREVIEW_CHANNEL_ID = '1487571800702456010';
const LEADERBOARD_CHANNEL_ID = '1487569246891413534';
const CHAIN_OF_COMMAND_CHANNEL_ID = '1487646027258400951';
const LOGS_CHANNEL_ID = '1487555492820553738';
const TEMP_FILE_PATH = path.join(__dirname, '..', '..', 'test_output.txt');
const DB_FILE_PATH = path.join(__dirname, '..', '..', 'data', 'coordinator-db.json');

const CHANNELS = [
  { label: 'Eval Channel', id: EVAL_CHANNEL_ID },
  { label: 'Removal Channel', id: REMOVAL_CHANNEL_ID },
  { label: 'Promo Preview Channel', id: PROMO_PREVIEW_CHANNEL_ID },
  { label: 'Leaderboard Channel', id: LEADERBOARD_CHANNEL_ID },
  { label: 'Chain of Command', id: CHAIN_OF_COMMAND_CHANNEL_ID },
  { label: 'Logs Channel', id: LOGS_CHANNEL_ID }
];

function formatStatus(ok) {
  return ok ? '✅ Working' : '❌ Failed';
}

function formatPermission(ok) {
  return ok ? '✅' : '❌';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function checkDatabase() {
  try {
    const raw = await fs.readFile(DB_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const loaded = onboardingDb.loadDB();

    return {
      ok: true,
      usersLoaded: Object.keys(loaded).length,
      parsedType: Array.isArray(parsed) ? 'array' : typeof parsed
    };
  } catch (error) {
    return {
      ok: false,
      usersLoaded: 0,
      error
    };
  }
}

async function checkChannels(client) {
  const results = [];

  for (const channelInfo of CHANNELS) {
    try {
      const channel = await client.channels.fetch(channelInfo.id);
      const ok = Boolean(channel && channel.isTextBased());
      results.push({ ...channelInfo, ok, channel: ok ? channel : null });
    } catch {
      results.push({ ...channelInfo, ok: false, channel: null });
    }
  }

  return results;
}

async function runFileWriteTest() {
  try {
    await fs.writeFile(TEMP_FILE_PATH, 'Test output - system check', 'utf8');
    await fs.unlink(TEMP_FILE_PATH);
    return { ok: true };
  } catch (error) {
    await fs.unlink(TEMP_FILE_PATH).catch(() => null);
    return { ok: false, error };
  }
}

async function runChannelWriteTest(evalChannel) {
  if (!evalChannel || !evalChannel.isTextBased()) {
    return { ok: false, reason: 'Eval channel unavailable' };
  }

  let message = null;

  try {
    message = await evalChannel.send({ content: 'Test message - system check' });
    await sleep(3000);
    await message.delete().catch(() => null);
    return { ok: true };
  } catch (error) {
    if (message) {
      await message.delete().catch(() => null);
    }
    return { ok: false, error };
  }
}

function buildChannelSection(channelResults) {
  return channelResults
    .map(result => `${result.label}: ${result.ok ? '✅' : '❌'}`)
    .join('\n');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('test')
    .setDescription('Perform a full system check of the bot.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: 'You need the Administrator permission to use this command.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const botPing = interaction.client.ws.ping;
      const databaseCheck = await checkDatabase();
      const databaseUsers = databaseCheck.usersLoaded;
      const databaseStatus = databaseCheck.ok ? 'OK' : 'ERROR';

      const channelResults = await checkChannels(interaction.client);
      const evalChannelResult = channelResults.find(result => result.id === EVAL_CHANNEL_ID);
      const evalChannel = evalChannelResult?.channel ?? null;

      const guild = interaction.guild;
      const botMember = guild ? await guild.members.fetchMe().catch(() => guild.members.me ?? null) : null;
      const permissionSource = evalChannel && botMember
        ? botMember.permissionsIn(evalChannel)
        : botMember?.permissions ?? new PermissionsBitField();

      const sendMessages = permissionSource.has(PermissionsBitField.Flags.SendMessages);
      const embedLinks = permissionSource.has(PermissionsBitField.Flags.EmbedLinks);
      const readMessages = permissionSource.has(PermissionsBitField.Flags.ViewChannel);

      const writeTest = await runChannelWriteTest(evalChannel);
      const fileWriteTest = await runFileWriteTest();

      const everythingOk =
        databaseCheck.ok &&
        channelResults.every(result => result.ok) &&
        sendMessages &&
        embedLinks &&
        readMessages &&
        writeTest.ok &&
        fileWriteTest.ok;

      const embed = new EmbedBuilder()
        .setTitle('System Check')
        .setColor(everythingOk ? 0x2b9e44 : 0xe6a817)
        .addFields(
          {
            name: '🤖 Bot Status',
            value: [
              'Online: ✅',
              `Ping: ${botPing} ms`,
              `Write Test: ${writeTest.ok ? '✅' : '❌'}`
            ].join('\n'),
            inline: false
          },
          {
            name: '📁 Database',
            value: [
              `Users Loaded: ${databaseUsers}`,
              `Status: ${databaseStatus}`,
              `File Write Test: ${fileWriteTest.ok ? 'OK' : 'ERROR'}`
            ].join('\n'),
            inline: false
          },
          {
            name: '📡 Channels',
            value: buildChannelSection(channelResults),
            inline: false
          },
          {
            name: '🔐 Permissions',
            value: [
              `Send Messages: ${formatPermission(sendMessages)}`,
              `Embed Links: ${formatPermission(embedLinks)}`,
              `Read Messages: ${formatPermission(readMessages)}`
            ].join('\n'),
            inline: false
          },
          {
            name: '⚙️ Commands',
            value: `Loaded Commands: ${interaction.client.commands.size}`,
            inline: false
          },
          {
            name: 'Final Status',
            value: everythingOk ? '✅ System Fully Operational' : '⚠️ Issues Detected',
            inline: false
          }
        )
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('test command failed:', error);
      await interaction.editReply({
        content: 'An error occurred while running the system check.'
      });
    }
  }
};
