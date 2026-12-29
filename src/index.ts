import { existsSync } from 'node:fs';
import path from 'node:path';
import { GameServer } from './server.js';

if (existsSync(path.resolve(process.cwd(), '.env'))) {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
}

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const server = new GameServer();

await server.listen(port, host);
console.log(`Loup-Garou prêt sur le Mac : http://localhost:${server.portNumber}/host`);
console.log(`Téléphones : ${server.lanUrl}/?room=${server.state.roomCode}`);
console.log('La clé Mistral se règle dans la console Mac /host. Aucun tunnel public n’est créé.');

async function shutdown() {
  await server.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
