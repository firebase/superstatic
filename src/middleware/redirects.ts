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
import { Configuration, Redirect as RedirectConfig } from "../config";
import { MiddlewareOptions } from "../options";
import {
  createPathCompiler,
  createPathMatcher,
  PathCompiler,
  PathMatcher,
} from "../utils/path-pattern";
import { slasher } from "../utils/pathutils";
import * as patterns from "../utils/patterns";

type Responder = import("../responder");

interface RedirectResult {
  readonly type: number;
  readonly destination: string;
  readonly isExternalTemplate: boolean;
}

function isExternalTemplateDestination(dest: string): boolean {
  return /^https?:\/\//i.test(dest) || dest.startsWith("//");
}

function formatExternalUrl(u: string): string {
  const cleaned = u
    .replace("/http:/", "http://")
    .replace("/https:/", "https://");

  return isUrl(cleaned) ? cleaned : u;
}

function formatDestination(
  dest: string,
  qs: string,
  isExternalTemplate: boolean,
): string {
  const qIndex = dest.indexOf("?");
  let rawDestPath = qIndex >= 0 ? dest.slice(0, qIndex) : dest;
  const destQuery = qIndex >= 0 ? dest.slice(qIndex + 1) : "";
  if (
    !isExternalTemplate &&
    (rawDestPath.startsWith("//") || /^https?:\/\//i.test(rawDestPath))
  ) {
    rawDestPath = `/${rawDestPath.replace(/^(?:https?:\/)?\/+/i, "")}`;
  }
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

class Redirect {
  private readonly type: number;
  private readonly glob?: string;
  private readonly regex?: string;
  private readonly destination: string;
  private readonly matchGlob?: PathMatcher;
  private readonly captureRegex?: RegExp;
  private readonly compileDestination?: PathCompiler;

  constructor(redir: RedirectConfig) {
    this.type = redir.type ?? 301;
    const rawGlob: unknown = slasher(redir.glob ?? redir.source);
    this.glob = typeof rawGlob === "string" ? rawGlob : undefined;
    this.regex = redir.regex;
    this.destination = redir.destination;

    if (/(?:^|\/):/.test(this.destination)) {
      if (this.regex) {
        this.captureRegex = patterns.createRaw(this.regex);
      } else if (this.glob) {
        this.matchGlob = createPathMatcher(this.glob);
      }
      this.compileDestination = createPathCompiler(this.destination);
    }
  }

  test(pathname: string, qs = ""): RedirectResult | undefined {
    const isExternalTemplate = isExternalTemplateDestination(this.destination);
    const params = this.extractParams(pathname);
    if (params && this.compileDestination) {
      try {
        const dest = this.compileDestination(params);
        return {
          type: this.type,
          destination: formatDestination(dest, qs, isExternalTemplate),
          isExternalTemplate,
        };
      } catch {
        return undefined;
      }
    } else if (this.matchesPattern(pathname)) {
      return {
        type: this.type,
        destination: formatDestination(
          this.destination,
          qs,
          isExternalTemplate,
        ),
        isExternalTemplate,
      };
    }
    return undefined;
  }

  private extractParams(
    pathname: string,
  ): Record<string, string | undefined> | undefined {
    if (this.captureRegex) {
      const match = this.captureRegex.exec(pathname);
      if (!match) {
        return undefined;
      }
      const params = Object.create(null) as Record<string, string | undefined>;
      for (let j = 0; j < match.length; j++) {
        params[j.toString()] = match[j];
      }
      if (match.groups) {
        Object.assign(params, match.groups);
      }
      return params;
    }
    if (this.matchGlob) {
      return this.matchGlob(pathname);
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

    // Only promote to an external URL when the configured destination template
    // itself is an external http(s) URL.
    const redirectUrl = match.isExternalTemplate
      ? formatExternalUrl(match.destination)
      : match.destination;

    void res.superstatic.handle({
      redirect: redirectUrl,
      status: match.type,
    });
  };
}

export = redirects;
