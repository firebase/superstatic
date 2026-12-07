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

import {
  IncomingMessage as ConnectIncomingMessage,
  NextFunction,
} from "connect";
import isUrl from "is-url";
import { ServerResponse } from "node:http";
import pathToRegexp from "path-to-regexp";

import { Configuration, Redirect as RedirectConfig } from "../config";
import { MiddlewareOptions } from "../options";
import { slasher } from "../utils/pathutils";
import * as patterns from "../utils/patterns";

type Responder = import("../responder");

interface RedirectResult {
  readonly type: number;
  readonly destination: string;
}

function formatExternalUrl(u: string): string {
  const cleaned = u
    .replace("/http:/", "http://")
    .replace("/https:/", "https://");

  return isUrl(cleaned) ? cleaned : u;
}

function formatDestination(dest: string, qs: string): string {
  const qIndex = dest.indexOf("?");
  const rawDestPath = qIndex >= 0 ? dest.slice(0, qIndex) : dest;
  const destQuery = qIndex >= 0 ? dest.slice(qIndex + 1) : "";
  const encodedPath = encodeURI(rawDestPath);

  const queryParts: string[] = [];
  if (destQuery.length > 0) {
    queryParts.push(destQuery);
  }
  if (qs.length > 0) {
    queryParts.push(qs);
  }

  return queryParts.length > 0
    ? `${encodedPath}?${queryParts.join("&")}`
    : encodedPath;
}

/**
 * Returns the parameter names a redirect source can capture: glob segment
 * names, or regex group indexes and named groups.
 * @param glob glob source of the redirect, if any.
 * @param regex regex source of the redirect, if any.
 * @returns the capture names usable in the destination.
 */
function captureNames(glob?: string, regex?: string): Set<string> {
  const names = new Set<string>();
  if (regex) {
    try {
      // The empty alternative always matches, exposing every group.
      const match = patterns.createRaw(`(?:${regex})|`).exec("");
      for (let i = 0; match && i < match.length; i++) {
        names.add(i.toString());
      }
      for (const name of Object.keys(match?.groups ?? {})) {
        names.add(name);
      }
    } catch {
      // An invalid regex captures nothing.
    }
  } else if (glob) {
    const keys: pathToRegexp.Key[] = [];
    try {
      pathToRegexp(glob, keys);
    } catch {
      // An invalid glob captures nothing.
    }
    for (const key of keys) {
      names.add(String(key.name));
    }
  }
  return names;
}

class Redirect {
  private readonly type: number;
  private readonly glob?: string;
  private readonly regex?: string;
  private readonly destination: string;
  private readonly captureKeys: pathToRegexp.Key[] = [];
  private readonly engine?: "glob" | "pattern";
  private readonly capture?: RegExp;
  private readonly compileDestination?: pathToRegexp.PathFunction;
  // Query-value parameters, compiled under alias names: [alias, capture].
  private readonly queryParams: [string, string][] = [];

  constructor(redir: RedirectConfig) {
    this.type = redir.type ?? 301;
    const rawGlob: unknown = slasher(redir.glob ?? redir.source);
    this.glob = typeof rawGlob === "string" ? rawGlob : undefined;
    this.regex = redir.regex;
    this.destination = redir.destination;

    // Compile the destination when a capture is referenced at the start of a
    // path segment ("/:1") or as a query value ("?u=:1"). In the query, only
    // names that the source actually captures are treated as parameters;
    // other ":name" values (e.g. "?port=:8080") are kept as literal text.
    let destination = this.destination;
    let shouldCompile = /(?:^|\/):/.test(destination);
    const qIndex = destination.indexOf("?");
    if (qIndex >= 0 && /=:\w/.test(destination.slice(qIndex))) {
      const names = captureNames(this.glob, this.regex);
      const query = destination
        .slice(qIndex)
        .replace(/=:(\w+)/g, (_param: string, name: string) => {
          if (names.has(name)) {
            shouldCompile = true;
            // An alias lets a capture be serialized as a single value here
            // even if the path uses the same name as a repeated segment.
            const alias = `superstaticQuery${this.queryParams.length}`;
            this.queryParams.push([alias, name]);
            return `=:${alias}`;
          }
          return `=\\:${name}`;
        });
      destination = destination.slice(0, qIndex) + query;
    }

    if (shouldCompile) {
      if (this.glob) {
        this.engine = "glob";
        this.capture = pathToRegexp(this.glob, this.captureKeys);
      }
      if (this.regex) {
        this.engine = "pattern";
        this.capture = patterns.createRaw(this.regex);
      }
      this.compileDestination = pathToRegexp.compile(destination);
    }
  }

  test(pathname: string, qs = ""): RedirectResult | undefined {
    const match = this.capture?.exec(pathname);
    if (match && this.compileDestination) {
      const params: Record<string, string | string[] | undefined> = {};
      if (this.engine === "glob") {
        for (let i = 0; i < this.captureKeys.length; i++) {
          const rawMatch = match[i + 1];
          params[this.captureKeys[i].name] = rawMatch?.includes("/")
            ? rawMatch.split("/")
            : rawMatch;
        }
      } else {
        for (let j = 0; j < match.length; j++) {
          params[j.toString()] = match[j];
        }
        if (match.groups) {
          Object.assign(params, match.groups);
        }
      }

      for (const [alias, name] of this.queryParams) {
        const value = params[name];
        params[alias] = Array.isArray(value) ? value.join("/") : value;
      }

      try {
        const compiled = this.compileDestination(params);
        // Captures are percent-encoded by compile(). Decode only the path
        // (formatDestination re-encodes it); keep the query encoded so a
        // captured "&" or "=" cannot add query parameters.
        const qIndex = compiled.indexOf("?");
        const dest =
          qIndex >= 0
            ? decodeURIComponent(compiled.slice(0, qIndex)) +
              compiled.slice(qIndex)
            : decodeURIComponent(compiled);
        return {
          type: this.type,
          destination: formatDestination(dest, qs),
        };
      } catch {
        return undefined;
      }
    } else if (this.matchesPattern(pathname)) {
      return {
        type: this.type,
        destination: formatDestination(this.destination, qs),
      };
    }
    return undefined;
  }

  private matchesPattern(url: string): boolean {
    if (this.glob) {
      return patterns.configMatcher(url, { glob: this.glob });
    }
    if (this.regex) {
      return patterns.configMatcher(url, { regex: this.regex });
    }
    return false;
  }
}

/**
 * Looks for possible redirects for the given req.url.
 * @param spec superstatic options.
 * @returns middleware for handling redirects.
 */
function redirects(
  spec?: MiddlewareOptions,
): (
  req: ConnectIncomingMessage & { superstatic?: Configuration },
  res: ServerResponse & { superstatic?: Responder },
  next: NextFunction,
) => void {
  void spec;
  const cache = new WeakMap<RedirectConfig[], Redirect[]>();

  return function (
    req: ConnectIncomingMessage & { superstatic?: Configuration },
    res: ServerResponse & { superstatic?: Responder },
    next: NextFunction,
  ): void {
    const config: Configuration["redirects"] = req.superstatic?.redirects;
    if (!config) {
      return next();
    }
    if (!Array.isArray(config)) {
      return next(new Error("redirects provided in an unrecognized format"));
    }
    if (!req.url) {
      return next();
    }

    let compiledRedirects = cache.get(config);
    if (!compiledRedirects) {
      compiledRedirects = config.map((redir) => new Redirect(redir));
      cache.set(config, compiledRedirects);
    }

    const qIndex = req.url.indexOf("?");
    const rawPath = qIndex >= 0 ? req.url.slice(0, qIndex) : req.url;
    const rawQuery = qIndex >= 0 ? req.url.slice(qIndex + 1) : "";

    let decodedPath: string;
    try {
      decodedPath = decodeURI(rawPath);
    } catch {
      return next();
    }

    let match: RedirectResult | undefined;
    for (const redirect of compiledRedirects) {
      const result = redirect.test(decodedPath, rawQuery);
      if (result) {
        match = result;
        break;
      }
    }

    if (!match) {
      return next();
    }

    if (!res.superstatic) {
      return next(new Error("Responder middleware is not initialized"));
    }

    // Remove leading slash of a url
    const redirectUrl = formatExternalUrl(match.destination);

    void res.superstatic.handle({
      redirect: redirectUrl,
      status: match.type,
    });
  };
}

export = redirects;
