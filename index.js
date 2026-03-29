require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  Collection
} = require('discord.js');

const { patchConsole } = require('./utils/consoleRelay');
const { startLeaderboardScheduler } = require('./scheduler/leaderboard');
const { startPromoPreviewScheduler } = require('./scheduler/promoPreview');
const { startChainOfCommandScheduler } = require('./scheduler/chainOfCommand');

const { TOKEN, CLIENT_ID, GUILD_ID } = process.env;

const missingEnv = ['TOKEN', 'CLIENT_ID', 'GUILD_ID'].filter(name => !process.env[name]);
if (missingEnv.length > 0) {
  console.error(`Missing required environment variables: ${missingEnv.join(', ')}`);
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

client.commands = new Collection();

const commands = [];
const commandsPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(commandsPath);

for (const folder of commandFolders) {
  const folderPath = path.join(commandsPath, folder);
  const commandFiles = fs
    .readdirSync(folderPath)
    .filter(file => file.endsWith('.js'));

  for (const file of commandFiles) {
    const filePath = path.join(folderPath, file);
    const command = require(filePath);

    if (command?.data && command?.execute) {
      client.commands.set(command.data.name, command);
      commands.push(command.data.toJSON());
    }
  }
}

const rest = new REST({ version: '10' }).setToken(TOKEN);

async function registerCommands() {
  try {
    console.log('Registering slash commands...');

    await rest.put(
      Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
      { body: commands }
    );

    console.log('Slash commands registered.');
  } catch (error) {
    console.error('Error registering commands:', error);
  }
}

client.once('clientReady', () => {
  patchConsole(client);
  startLeaderboardScheduler(client);
  startPromoPreviewScheduler(client);
  startChainOfCommandScheduler(client);
  console.log(`Logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async interaction => {
  if (interaction.isAutocomplete()) {
    const command = interaction.client.commands.get(interaction.commandName);
    if (!command?.autocomplete) {
      return;
    }

    try {
      await command.autocomplete(interaction);
    } catch (error) {
      if (error?.code === 10062) {
        return;
      }

      console.error(`Autocomplete failed for ${interaction.commandName}:`, error);
    }

    return;
  }

  if (!interaction.isChatInputCommand()) return;

  const command = interaction.client.commands.get(interaction.commandName);

  if (!command) {
    return;
  }

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(`Command execution failed for ${interaction.commandName}:`, error);

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({
        content: 'There was an error while executing this command.',
        ephemeral: true
      });
      return;
    }

    await interaction.reply({
      content: 'There was an error while executing this command.',
      ephemeral: true
    });
  }
});

(async () => {
  await registerCommands();
  await client.login(TOKEN);
})();