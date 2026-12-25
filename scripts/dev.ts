/** npm run dev [-- --couple=<id> --edition=madame|monsieur] */
import { join } from 'node:path';
import { createServer } from 'vite';
import { BuildError, loadConfig, parseArgs, ROOT, stageEdition } from './lib/stage.ts';

async function main() {
  const config = loadConfig();
  const staged = await stageEdition(parseArgs(process.argv.slice(2), config), config);
  process.env.CB_STAGE = staged.stageDir;
  process.env.CB_OUT = staged.outDir;
  const server = await createServer({ configFile: join(ROOT, 'vite.config.ts') });
  await server.listen();
  server.printUrls();
}

main().catch((e) => {
  console.error(e instanceof BuildError ? `ÉCHEC : ${e.message}` : e);
  process.exit(1);
});
