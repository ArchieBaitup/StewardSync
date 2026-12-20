import "reflect-metadata";
import { createApp } from "./bootstrap";
import { loadConfig } from "./config";

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.PORT, "0.0.0.0");
}

void main();
