const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags
} = require('discord.js');

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const HEADER_RE = /\(([^)]+)\)/;
const CURRENT_RE = /current:\s*(?::[^:\s]+:\s*)?(\d+(?:\.\d+)?)\s*hours\s*\|\s*(?::[^:\s]+:\s*)?(\d+(?:\.\d+)?)\s*total/i;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function extractUsername(line) {
  const headerMatch = line.match(HEADER_RE);
  if (!headerMatch) {
    return null;
  }

  // Preserve underscores exactly; only trim whitespace and unescape Discord-style \_.
  const username = headerMatch[1].replace(/\\_/g, '_').trim();
  return username || null;
}

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;

    const request = client.get(url, response => {
      if (response.statusCode !== 200) {
        reject(new Error(`Failed to fetch file: HTTP ${response.statusCode}`));
        return;
      }

      let size = 0;
      const chunks = [];

      response.on('data', chunk => {
        size += chunk.length;

        if (size > MAX_FILE_BYTES) {
          request.destroy();
          reject(new Error('Uploaded file is too large. Limit is 10MB.'));
          return;
        }

        chunks.push(chunk);
      });

      response.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });

    request.on('error', reject);
    request.setTimeout(15000, () => {
      request.destroy(new Error('Timed out downloading uploaded file.'));
    });
  });
}

function parseBlock(block) {
  const lines = block.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    return null;
  }

  const username = extractUsername(lines[0]);
  if (!username) {
    return null;
  }

  let categoryHours = null;
  let totalHours = null;

  for (const line of lines) {
    const currentMatch = line.match(CURRENT_RE);
    if (!currentMatch) {
      continue;
    }

    categoryHours = currentMatch[1];
    totalHours = currentMatch[2];
    break;
  }

  if (categoryHours === null || totalHours === null) {
    return null;
  }

  return { username, totalHours, categoryHours };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('importcsv')
    .setDescription('Import a raw coordinator file and return clean CSV output.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addAttachmentOption(option =>
      option
        .setName('file')
        .setDescription('Upload the raw coordinator activity file.')
        .setRequired(true)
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
      const attachment = interaction.options.getAttachment('file', true);

      if (!attachment.url) {
        await interaction.editReply({ content: 'Invalid attachment. Please upload a file.' });
        return;
      }

      const raw = await fetchText(attachment.url);
      const blocks = raw
        .split(/\r?\n\s*\r?\n/)
        .map(block => block.trim())
        .filter(Boolean);

      const rows = [];

      for (const block of blocks) {
        const parsed = parseBlock(block);
        if (!parsed) {
          continue;
        }

        rows.push(`${parsed.username}, ${parsed.totalHours}, ${parsed.categoryHours}`);
      }

      if (rows.length === 0) {
        await interaction.editReply({
          content: 'No valid users were found in the uploaded file.'
        });
        return;
      }

      const outputLines = ['username, totalHours, categoryHours', ...rows];
      const outputContent = outputLines.join('\n');
      const outputPath = path.join(__dirname, '..', '..', 'updatedhours_output.csv');

      await fsp.writeFile(outputPath, outputContent, 'utf8');

      if (!fs.existsSync(outputPath)) {
        throw new Error('Output file was not created.');
      }

      await interaction.editReply({
        content: `Processed ${rows.length} users`,
        files: [outputPath]
      });
    } catch (error) {
      console.error('importcsv command failed:', error);
      await interaction.editReply({
        content: 'An error occurred while processing the uploaded file.'
      });
    }
  }
};
