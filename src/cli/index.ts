/**
 * Copyright (c) 2022 Google LLC
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import { Command } from "commander";
import * as fs from "node:fs";
import * as path from "node:path";

import server from "../server";
import { isPlainObject } from "../utils/objectutils";

interface ServeOptions {
  config?: string | string[];
  port?: string;
  hostname?: string;
  compression?: boolean;
  gzip?: boolean;
  debug?: boolean;
}

/**
 * Optional dependency overrides for constructing the CLI command.
 */
export interface CreateCliOptions {
  serverFactory?: typeof server;
  cwd?: string;
  env?: Record<string, string>;
}

const PORT = "3474";
const HOSTNAME = "localhost";
const CONFIG_FILENAME = ["superstatic.json", "firebase.json"];
const ENV_FILENAME = ".env.json";

const rawPkg: unknown = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"),
);
const pkgVersion =
  isPlainObject(rawPkg) && typeof rawPkg.version === "string"
    ? rawPkg.version
    : "0.0.0";

function loadEnv(cwd?: string): Record<string, string> | undefined {
  try {
    const envPath = cwd
      ? path.resolve(cwd, ENV_FILENAME)
      : path.resolve(ENV_FILENAME);
    const parsedEnv: unknown = JSON.parse(fs.readFileSync(envPath, "utf8"));
    if (isPlainObject(parsedEnv)) {
      const stringEnv: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsedEnv)) {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          stringEnv[key] = String(value);
        }
      }
      return stringEnv;
    }
  } catch {
    // do nothing
  }
  return undefined;
}

/**
 * Creates a configured Superstatic CLI Commander instance.
 * @param cliOptions optional overrides for testing.
 * @returns configured Commander program.
 */
export function createCli(cliOptions: CreateCliOptions = {}): Command {
  const serverFactory = cliOptions.serverFactory ?? server;
  const env = "env" in cliOptions ? cliOptions.env : loadEnv(cliOptions.cwd);

  const program = new Command();

  program.name("superstatic").version(pkgVersion, "-v, --version");

  program
    .command("serve", { isDefault: true })
    .argument("[folder]")
    .option("-p, --port <port>", "Port", PORT)
    .option("--host, --hostname <hostname>", "Hostname", HOSTNAME)
    .option("-c, --config <config>", "Filename of config", CONFIG_FILENAME)
    .option("--debug")
    .option("--gzip")
    .option("--compression")
    .description("start server")
    .action((folder: string | undefined, options: ServeOptions) => {
      return new Promise<void>((resolve) => {
        const trimmedPort = options.port?.trim();
        const parsedPort =
          trimmedPort !== undefined && trimmedPort !== ""
            ? Number(trimmedPort)
            : undefined;
        const isValidPort =
          parsedPort !== undefined &&
          Number.isInteger(parsedPort) &&
          parsedPort >= 0 &&
          parsedPort <= 65535;
        const port = isValidPort ? parsedPort : Number(PORT);
        const baseCwd = cliOptions.cwd ?? process.cwd();
        const app = serverFactory({
          cwd: path.join(baseCwd, folder ?? ""),
          config: options.config,
          port,
          hostname: options.hostname,
          compression: options.compression,
          gzip: options.gzip,
          debug: options.debug,
          env: env,
        });
        let httpServer: ReturnType<typeof app.listen> | undefined = undefined;
        httpServer = app.listen(() => {
          const address =
            typeof httpServer?.address === "function"
              ? httpServer.address()
              : null;
          const actualPort =
            address && typeof address === "object" ? address.port : port;
          console.log(
            `Superstatic started.\nVisit http://${options.hostname ?? HOSTNAME}:${actualPort} to view your app.`,
          );
          resolve();
        });
      });
    });

  return program;
}

const cli = createCli();

export default cli;
