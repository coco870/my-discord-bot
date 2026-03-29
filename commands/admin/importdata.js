const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');

const https = require('node:https');
const http = require('node:http');

const onboardingDb = require('../onboarding/store');
const { normalizeJob } = require('../onboarding/store');
const { logHoursUpdate } = require('../../utils/logHours');
const { postLeaderboard } = require('../../scheduler/leaderboard');

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    client.get(url, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to fetch file: HTTP ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

// Matches the header line: @! DisplayName (username) - Militia
const HEADER_RE = /\(([^)]+)\)(?:\s*-\s*(.+))?$/;

// Matches the Current line — strips Discord emoji tokens like :no~6: or :yes~6:
// Format: Current: <emoji> X hours | <emoji> Y total
const CURRENT_RE =
  /current:\s*(?::[^:\s]+:\s*)?(\d+(?:\.\d+)?)\s*hours\s*\|\s*(?::[^:\s]+:\s*)?(\d+(?:\.\d+)?)\s*total/i;

const CSV_RE = /^([^,]+)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)$/i;

function parseCsvLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Skip header rows like: discordUsername, totalHours, categoryHours
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('discordusername') &&
    lower.includes('totalhours') &&
    lower.includes('categoryhours')
  ) {
    return null;
  }

  const csvMatch = trimmed.match(CSV_RE);
  if (!csvMatch) return null;

  const identifier = csvMatch[1].trim().toLowerCase();
  const totalHours = parseFloat(csvMatch[2]);
  const categoryHours = parseFloat(csvMatch[3]);

  if (!identifier || Number.isNaN(totalHours) || Number.isNaN(categoryHours)) {
    return null;
  }

  return { identifier, categoryHours, totalHours };
}

function parseBlock(block) {
  const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;

  const headerMatch = lines[0].match(HEADER_RE);
  if (!headerMatch) return null;

  const identifier = headerMatch[1].trim().toLowerCase();
  const job = headerMatch[2] ? normalizeJob(headerMatch[2]) : null;

  let categoryHours = null;
  let totalHours = null;

  for (const line of lines) {
    const currentMatch = line.match(CURRENT_RE);
    if (currentMatch) {
      categoryHours = parseFloat(currentMatch[1]);
      totalHours = parseFloat(currentMatch[2]);
      break;
    }
  }

  if (categoryHours === null || totalHours === null) return null;

  return { identifier, categoryHours, totalHours, job };
}

async function buildGuildLookups(guild, db) {
  const usernameToId = new Map();
  const nicknameToId = new Map();

  if (!guild) {
    return { usernameToId, nicknameToId };
  }

  for (const [userId] of Object.entries(db)) {
    const member = guild.members.cache.get(userId);

    if (!member) {
      continue;
    }

    usernameToId.set(member.user.username.toLowerCase(), userId);
    nicknameToId.set(member.displayName.toLowerCase(), userId);

    if (member.nickname) {
      nicknameToId.set(member.nickname.toLowerCase(), userId);
    }
  }

  return { usernameToId, nicknameToId };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('importdata')
    .setDescription('Bulk import coordinator hours from formatted text.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addAttachmentOption(option =>
      option
        .setName('data')
        .setDescription('Upload a .txt file containing the formatted coordinator hours data.')
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName('match_by')
        .setDescription('How names in the file should be matched to Discord members.')
        .addChoices(
          { name: 'Auto (Username then Nickname)', value: 'auto' },
          { name: 'Discord Username', value: 'username' },
          { name: 'Server Nickname', value: 'nickname' }
        )
    ),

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
      const attachment = interaction.options.getAttachment('data', true);
      const matchBy = interaction.options.getString('match_by') || 'auto';

      if (!attachment.contentType?.startsWith('text/') && !attachment.name?.endsWith('.txt')) {
        await interaction.editReply({ content: 'Please upload a plain text (.txt) file.' });
        return;
      }

      const raw = await fetchText(attachment.url);

      const db = onboardingDb.loadDB();

      // Build lowercase lookup maps from DB and guild members.
      const dbUsernameToId = new Map();
      const guild = interaction.guild;

      for (const [userId, record] of Object.entries(db)) {
        if (!record || typeof record !== 'object') {
          continue;
        }

        if (typeof record.discordUsername === 'string' && record.discordUsername.trim()) {
          dbUsernameToId.set(record.discordUsername.toLowerCase(), userId);
        }
      }

      const { usernameToId, nicknameToId } = await buildGuildLookups(guild, db);

      const resolveUserId = identifier => {
        if (matchBy === 'username') {
          return dbUsernameToId.get(identifier) || usernameToId.get(identifier);
        }

        if (matchBy === 'nickname') {
          return nicknameToId.get(identifier);
        }

        return (
          dbUsernameToId.get(identifier) ||
          usernameToId.get(identifier) ||
          nicknameToId.get(identifier)
        );
      };

      const updated = [];
      const skipped = [];
      let leaderboardRefreshed = false;

      // Try CSV first; if no valid CSV lines are found, fallback to raw block parsing.
      const csvLines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const csvParsedRows = csvLines.map(parseCsvLine).filter(Boolean);
      const parsedEntries = csvParsedRows.length > 0
        ? csvParsedRows
        : raw.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(parseBlock).filter(Boolean);

      for (const parsed of parsedEntries) {

        if (!parsed) {
          continue;
        }

        const { identifier, categoryHours, totalHours, job } = parsed;
        const userId = resolveUserId(identifier);

        if (!userId || !db[userId]) {
          skipped.push(identifier);
          continue;
        }

        const currentRecord = db[userId] || onboardingDb.get(userId);
        const oldData = {
          totalHours: currentRecord?.totalHours,
          categoryHours: currentRecord?.categoryHours
        };

        const nextRecord = {
          ...currentRecord,
          job: job || currentRecord?.job,
          categoryHours,
          totalHours
        };

        db[userId] = nextRecord;
        onboardingDb.set(userId, nextRecord);

        await logHoursUpdate(interaction.client, interaction, userId, oldData, nextRecord);
        updated.push(identifier);
      }

      if (updated.length > 0) {
        onboardingDb.saveDB(db);

        try {
          await postLeaderboard(interaction.client);
          leaderboardRefreshed = true;
        } catch (leaderboardError) {
          console.error('importdata leaderboard refresh failed:', leaderboardError);
        }
      }

      const skippedValue = skipped.length > 0
        ? skipped.map(u => `\`${u}\``).join(', ')
        : 'None';

      const embed = new EmbedBuilder()
        .setTitle('Import Complete')
        .setColor(updated.length > 0 ? 0x2b9e44 : 0xb43434)
        .addFields(
          { name: '✅ Updated Users', value: String(updated.length), inline: true },
          { name: '❌ Skipped Users', value: skippedValue, inline: false },
          { name: 'Match Mode', value: matchBy, inline: true },
          { name: 'Leaderboard Refreshed', value: leaderboardRefreshed ? 'Yes' : 'No', inline: true }
        )
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('importdata command failed:', error);
      await interaction.editReply({
        content: 'An error occurred while importing data.'
      });
    }
  }
};
