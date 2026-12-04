/**
 * Copyright (c) 2026 Google LLC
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

import { expect } from "chai";
import { CommanderError } from "commander";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import * as sinon from "sinon";

import cli, { createCli } from "../../src/cli";
import { ServerOptions } from "../../src/options";
import server from "../../src/server";

const pkg = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"),
) as { version: string };

describe("cli", () => {
  let logStub: sinon.SinonStub;

  beforeEach(() => {
    logStub = sinon.stub(console, "log");
  });

  afterEach(() => {
    sinon.restore();
  });

  function createStubServerFactory() {
    const calls: ServerOptions[] = [];
    const listenStub = sinon.stub().callsFake((done?: () => void) => {
      done?.();
      return {} as http.Server;
    });
    const serverFactory: typeof server = (spec = {}) => {
      calls.push(spec);
      return { listen: listenStub } as unknown as server.SuperstaticServer;
    };
    return { calls, listenStub, serverFactory };
  }

  describe("default export", () => {
    it("loads commander and configures program metadata", () => {
      expect(cli.name()).to.equal("superstatic");
      expect(cli.version()).to.equal(pkg.version);
      expect(cli.commands.map((cmd) => cmd.name())).to.deep.equal(["serve"]);
    });
  });

  describe("option and argument parsing", () => {
    it("starts the default serve command with default options", async () => {
      const { calls, listenStub, serverFactory } = createStubServerFactory();
      const cwd = "/tmp/superstatic-cli-default";
      const program = createCli({ serverFactory, cwd, env: undefined });

      await program.parseAsync(["node", "superstatic"]);

      expect(listenStub.calledOnce).to.equal(true);
      expect(calls).to.have.lengthOf(1);
      expect(calls[0]).to.deep.equal({
        cwd: path.join(cwd, ""),
        config: ["superstatic.json", "firebase.json"],
        port: 3474,
        hostname: "localhost",
        compression: undefined,
        gzip: undefined,
        debug: undefined,
        env: undefined,
      });
      expect(
        logStub.calledWith(
          "Superstatic started.\nVisit http://localhost:3474 to view your app.",
        ),
      ).to.equal(true);
    });

    it("parses positional folder and all CLI flags", async () => {
      const { calls, serverFactory } = createStubServerFactory();
      const cwd = "/tmp/superstatic-cli-flags";
      const program = createCli({ serverFactory, cwd, env: { FOO: "bar" } });

      await program.parseAsync([
        "node",
        "superstatic",
        "serve",
        "public",
        "-p",
        "8080",
        "--hostname",
        "127.0.0.1",
        "-c",
        "custom.json",
        "--debug",
        "--gzip",
        "--compression",
      ]);

      expect(calls).to.have.lengthOf(1);
      expect(calls[0]).to.deep.equal({
        cwd: path.join(cwd, "public"),
        config: "custom.json",
        port: 8080,
        hostname: "127.0.0.1",
        compression: true,
        gzip: true,
        debug: true,
        env: { FOO: "bar" },
      });
      expect(
        logStub.calledWith(
          "Superstatic started.\nVisit http://127.0.0.1:8080 to view your app.",
        ),
      ).to.equal(true);
    });

    it("supports the --host alias for --hostname", async () => {
      const { calls, serverFactory } = createStubServerFactory();
      const program = createCli({
        serverFactory,
        cwd: "/tmp/superstatic-cli-host",
        env: undefined,
      });

      await program.parseAsync([
        "node",
        "superstatic",
        "--host",
        "0.0.0.0",
        "dist",
      ]);

      expect(calls).to.have.lengthOf(1);
      expect(calls[0].hostname).to.equal("0.0.0.0");
      expect(calls[0].cwd).to.equal(
        path.join("/tmp/superstatic-cli-host", "dist"),
      );
    });

    it("falls back to default port for invalid --port values", async () => {
      for (const invalidPort of ["not-a-port", "-1", "70000", "3.14", ""]) {
        logStub.resetHistory();
        const { calls, serverFactory } = createStubServerFactory();
        const program = createCli({
          serverFactory,
          cwd: "/tmp/superstatic-cli-port",
          env: undefined,
        });

        await program.parseAsync([
          "node",
          "superstatic",
          "--port",
          invalidPort,
        ]);

        expect(calls).to.have.lengthOf(1);
        expect(calls[0].port, `port "${invalidPort}"`).to.equal(3474);
        expect(
          logStub.calledWith(
            "Superstatic started.\nVisit http://localhost:3474 to view your app.",
          ),
        ).to.equal(true);
      }
    });

    it("logs startup message only after the server begins listening", async () => {
      let listenCallback: (() => void) | undefined;
      const serverFactory: typeof server = () => {
        return {
          listen: (done?: () => void) => {
            listenCallback = done;
            return {
              address: () => ({
                port: 4321,
                address: "127.0.0.1",
                family: "IPv4",
              }),
            } as unknown as http.Server;
          },
        } as unknown as server.SuperstaticServer;
      };
      const program = createCli({
        serverFactory,
        cwd: "/tmp/superstatic-cli-listen",
        env: undefined,
      });

      const parsePromise = program.parseAsync([
        "node",
        "superstatic",
        "-p",
        "0",
      ]);
      expect(logStub.called).to.equal(false);
      expect(listenCallback).to.be.a("function");

      listenCallback!();
      await parsePromise;

      expect(
        logStub.calledWith(
          "Superstatic started.\nVisit http://localhost:4321 to view your app.",
        ),
      ).to.equal(true);
    });

    it("outputs package version with --version", () => {
      let stdout = "";
      const program = createCli({ env: undefined });
      program.exitOverride().configureOutput({
        writeOut: (str) => {
          stdout += str;
        },
      });

      let caught: unknown;
      try {
        program.parse(["node", "superstatic", "--version"]);
      } catch (err) {
        caught = err;
      }

      expect(caught).to.be.instanceOf(CommanderError);
      expect((caught as CommanderError).code).to.equal("commander.version");
      expect(stdout.trim()).to.equal(pkg.version);
    });

    it("rejects excess positional arguments", () => {
      let stderr = "";
      const program = createCli({ env: undefined });
      for (const cmd of [program, ...program.commands]) {
        cmd.exitOverride().configureOutput({
          writeErr: (str) => {
            stderr += str;
          },
        });
      }

      let caught: unknown;
      try {
        program.parse(["node", "superstatic", "dir1", "extra"]);
      } catch (err) {
        caught = err;
      }

      expect(caught).to.be.instanceOf(CommanderError);
      expect((caught as CommanderError).code).to.equal(
        "commander.excessArguments",
      );
      expect(stderr).to.include("too many arguments");
    });

    it("loads primitive values from .env.json in cwd", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "superstatic-cli-"));
      try {
        fs.writeFileSync(
          path.join(tmpDir, ".env.json"),
          JSON.stringify({
            STR: "hello",
            NUM: 42,
            BOOL: true,
            NESTED: { ignored: true },
            ARR: [1, 2],
            NIL: null,
          }),
        );

        const { calls, serverFactory } = createStubServerFactory();
        const program = createCli({ serverFactory, cwd: tmpDir });
        await program.parseAsync(["node", "superstatic"]);

        expect(calls).to.have.lengthOf(1);
        expect(calls[0].env).to.deep.equal({
          STR: "hello",
          NUM: "42",
          BOOL: "true",
        });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("smoke test", () => {
    it("starts and serves a file via the real server", async () => {
      let httpServer: http.Server | undefined;
      const wrappedServer: typeof server = (spec) => {
        const app = server(spec);
        const origListen = app.listen.bind(app);
        app.listen = (done?: () => void) => {
          httpServer = origListen(done);
          return httpServer;
        };
        return app;
      };

      const program = createCli({
        serverFactory: wrappedServer,
        cwd: path.resolve(__dirname, "../fixtures"),
        env: undefined,
      });

      try {
        await program.parseAsync([
          "node",
          "superstatic",
          "a",
          "-p",
          "0",
          "--host",
          "127.0.0.1",
        ]);

        expect(httpServer).to.not.equal(undefined);
        const address = httpServer!.address();
        expect(address).to.be.an("object");
        const port = (address as { port: number }).port;
        expect(port).to.be.greaterThan(0);
        expect(
          logStub.calledWith(
            `Superstatic started.\nVisit http://127.0.0.1:${port} to view your app.`,
          ),
        ).to.equal(true);

        const body = await new Promise<string>((resolve, reject) => {
          http
            .get(`http://127.0.0.1:${port}/`, { agent: false }, (res) => {
              let data = "";
              res.setEncoding("utf8");
              res.on("data", (chunk: string) => {
                data += chunk;
              });
              res.on("end", () => resolve(data));
            })
            .on("error", reject);
        });

        expect(body).to.include("A");
      } finally {
        if (httpServer) {
          const serverToClose = httpServer;
          await new Promise<void>((resolve, reject) => {
            serverToClose.close((err) => (err ? reject(err) : resolve()));
            serverToClose.closeAllConnections();
          });
        }
      }
    });
  });
});
