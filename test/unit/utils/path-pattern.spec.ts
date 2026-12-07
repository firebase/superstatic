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

import {
  createPathCompiler,
  createPathMatcher,
} from "../../../src/utils/path-pattern";

describe("path-pattern", () => {
  describe("createPathMatcher", () => {
    it("matches basic named parameters and preserves original value case", () => {
      const match = createPathMatcher("/Old/:value/Path/:loc");

      expect(match("/old/Redirect/path/There")).to.deep.equal({
        value: "Redirect",
        loc: "There",
      });
      expect(match("/old/Redirect/path/There/")).to.deep.equal({
        value: "Redirect",
        loc: "There",
      });
      expect(match("/old/Redirect/path/There//")).to.equal(undefined);
      expect(match("/other/Redirect/path/There")).to.equal(undefined);
    });

    it("handles trailing slashes consistently in non-strict mode", () => {
      const rootMatch = createPathMatcher("/");
      expect(rootMatch("/")).to.deep.equal({});
      expect(rootMatch("//")).to.equal(undefined);

      const dirMatch = createPathMatcher("/old/");
      expect(dirMatch("/old")).to.deep.equal({});
      expect(dirMatch("/old/")).to.deep.equal({});
      expect(dirMatch("/old//")).to.equal(undefined);

      const paramSlashMatch = createPathMatcher("/old/:value/");
      expect(paramSlashMatch("/old/foo")).to.deep.equal({ value: "foo" });
      expect(paramSlashMatch("/old/foo/")).to.deep.equal({ value: "foo" });
      expect(paramSlashMatch("/old/foo//")).to.equal(undefined);
    });

    it("matches optional segments including mid-path, partial, and dot-prefixed", () => {
      const trailingOpt = createPathMatcher("/old/:value?");
      expect(trailingOpt("/old")).to.deep.equal({ value: undefined });
      expect(trailingOpt("/old/")).to.deep.equal({ value: undefined });
      expect(trailingOpt("/old/derp")).to.deep.equal({ value: "derp" });
      expect(trailingOpt("/old/derp/")).to.deep.equal({ value: "derp" });
      expect(trailingOpt("/old//")).to.equal(undefined);

      const midOpt = createPathMatcher("/:lang?/about");
      expect(midOpt("/about")).to.deep.equal({ lang: undefined });
      expect(midOpt("/en/about")).to.deep.equal({ lang: "en" });

      const partialOpt = createPathMatcher("/:lang?-about");
      expect(partialOpt("/-about")).to.deep.equal({ lang: undefined });
      expect(partialOpt("/en-about")).to.deep.equal({ lang: "en" });

      const dotOpt = createPathMatcher("/files/:name.:ext?");
      expect(dotOpt("/files/foo")).to.deep.equal({
        name: "foo",
        ext: undefined,
      });
      expect(dotOpt("/files/foo.html")).to.deep.equal({
        name: "foo",
        ext: "html",
      });
      expect(dotOpt("/files/foo.bar.html")).to.deep.equal({
        name: "foo.bar",
        ext: "html",
      });
    });

    it("matches zero-or-more splats (:post*) and one-or-more repeats (:post+)", () => {
      const splat = createPathMatcher("/blog/:post*");
      expect(splat("/blog")).to.deep.equal({ post: undefined });
      expect(splat("/blog/")).to.deep.equal({ post: undefined });
      expect(splat("/blog/hello")).to.deep.equal({ post: "hello" });
      expect(splat("/blog/this/old/post")).to.deep.equal({
        post: "this/old/post",
      });
      expect(splat("/blog/this/old/post/")).to.deep.equal({
        post: "this/old/post",
      });
      expect(splat("/blog/a//b")).to.equal(undefined);
      expect(splat("/blogger")).to.equal(undefined);

      const midSplat = createPathMatcher("/:prefix*/end");
      expect(midSplat("/end")).to.deep.equal({ prefix: undefined });
      expect(midSplat("/a/b/c/end")).to.deep.equal({ prefix: "a/b/c" });

      const plus = createPathMatcher("/blog/:post+");
      expect(plus("/blog")).to.equal(undefined);
      expect(plus("/blog/")).to.equal(undefined);
      expect(plus("/blog/a")).to.deep.equal({ post: "a" });
      expect(plus("/blog/a/b/c")).to.deep.equal({ post: "a/b/c" });
    });

    it("matches multi-parameter segments and bare wildcards", () => {
      const dotPair = createPathMatcher("/:file.:ext");
      expect(dotPair("/foo.json.html")).to.deep.equal({
        file: "foo.json",
        ext: "html",
      });

      const dashPair = createPathMatcher("/:a-:b");
      expect(dashPair("/foo-bar-baz")).to.deep.equal({
        a: "foo",
        b: "bar-baz",
      });

      const adjacent = createPathMatcher("/:a:b");
      expect(adjacent("/xy")).to.deep.equal({ a: "x", b: "y" });

      const bareWildcard = createPathMatcher("/old/*/item/:id");
      expect(bareWildcard("/old/a/b/item/42")).to.deep.equal({
        0: "a/b",
        id: "42",
      });

      const trailingWildcard = createPathMatcher("/old/*");
      expect(trailingWildcard("/old")).to.equal(undefined);
      expect(trailingWildcard("/old/")).to.deep.equal({ 0: "" });
      expect(trailingWildcard("/old/a/b/")).to.deep.equal({ 0: "a/b/" });

      const unprefixedWildcard = createPathMatcher("/old*");
      expect(unprefixedWildcard("/old/anything")).to.deep.equal({
        0: "/anything",
      });
    });

    it("handles escaped characters, trailing backslashes, Unicode, and literal parens", () => {
      const escaped = createPathMatcher("/literal/\\:id/:val");
      expect(escaped("/literal/:id/42")).to.deep.equal({ val: "42" });

      const trailingBackslash = createPathMatcher("/a/:val\\");
      expect(trailingBackslash("/a/foo\\")).to.deep.equal({ val: "foo" });

      const unicode = createPathMatcher("/äöü/:slug");
      expect(unicode("/äöü/🚀-post")).to.deep.equal({ slug: "🚀-post" });

      const literalParens = createPathMatcher("/users/(v1)/:id");
      expect(literalParens("/users/(v1)/123")).to.deep.equal({ id: "123" });
      expect(literalParens("/users/v1/123")).to.equal(undefined);
    });

    it("avoids catastrophic backtracking on ReDoS-prone patterns", () => {
      // Multi-param segment (CVE-2026-4867 class)
      const multiParam = createPathMatcher("/:a-:b-:c-:d-:e-:f/end");
      const start1 = performance.now();
      expect(multiParam(`/${"-".repeat(10000)}!`)).to.equal(undefined);
      expect(performance.now() - start1).to.be.lessThan(500);

      // Multiple repeating splats (CVE-2026-4923 class)
      const multiSplat = createPathMatcher("/:a*/:b*/:c*/end");
      const start2 = performance.now();
      expect(multiSplat(`/${"x/".repeat(5000)}nope`)).to.equal(undefined);
      expect(performance.now() - start2).to.be.lessThan(500);

      // Sequential optional groups (CVE-2026-4926 class)
      const seqOpt = createPathMatcher(
        "/:a1?/:a2?/:a3?/:a4?/:a5?/:a6?/:a7?/:a8?/:a9?/:a10?/:a11?/:a12?/:a13?/:a14?/:a15?/:a16?/:a17?/:a18?/:a19?/:a20?/end",
      );
      const start3 = performance.now();
      expect(seqOpt(`${"/x".repeat(20)}/nope`)).to.equal(undefined);
      expect(performance.now() - start3).to.be.lessThan(500);

      // Multiple bare wildcards
      const multiWild = createPathMatcher("/*/*/*/end");
      const start4 = performance.now();
      expect(multiWild(`/${"a/".repeat(5000)}nope`)).to.equal(undefined);
      expect(performance.now() - start4).to.be.lessThan(500);
    });
  });

  describe("createPathCompiler", () => {
    it("interpolates named, numbered, optional, partial, and repeating parameters", () => {
      expect(
        createPathCompiler("/new/:value/path/:loc")({
          value: "a",
          loc: "b",
        }),
      ).to.equal("/new/a/path/b");

      expect(
        createPathCompiler("/new/:1/path/:2")({ 1: "first", 2: "second" }),
      ).to.equal("/new/first/path/second");

      const opt = createPathCompiler("/new/:value?");
      expect(opt({})).to.equal("/new");
      expect(opt({ value: undefined })).to.equal("/new");
      expect(opt({ value: "derp" })).to.equal("/new/derp");

      const partialOpt = createPathCompiler("/:lang?-about");
      expect(partialOpt({})).to.equal("/-about");
      expect(partialOpt({ lang: "en" })).to.equal("/en-about");

      const dotOpt = createPathCompiler("/files/:name.:ext?");
      expect(dotOpt({ name: "foo" })).to.equal("/files/foo");
      expect(dotOpt({ name: "foo", ext: "html" })).to.equal("/files/foo.html");

      const splat = createPathCompiler("/new/:post*");
      expect(splat({})).to.equal("/new");
      expect(splat({ post: [] })).to.equal("/new");
      expect(splat({ post: "this/old/post" })).to.equal("/new/this/old/post");
      expect(splat({ post: ["this", "old", "post"] })).to.equal(
        "/new/this/old/post",
      );

      const partialSplat = createPathCompiler("/:post*-tail");
      expect(partialSplat({ post: [] })).to.equal("/-tail");

      const plus = createPathCompiler("/new/:post+");
      expect(plus({ post: ["a", "b"] })).to.equal("/new/a/b");
    });

    it("preserves external URLs, numeric ports, query strings, and escaped colons", () => {
      expect(
        createPathCompiler("https://blog.myapp.com/:post")({
          post: "this/old/post",
        }),
      ).to.equal("https://blog.myapp.com/this/old/post");

      expect(
        createPathCompiler("https://example.com:8080/:post")({
          post: "article",
        }),
      ).to.equal("https://example.com:8080/article");

      expect(
        createPathCompiler("https://:sub.example.com:8080/:post")({
          sub: "docs",
          post: "intro",
        }),
      ).to.equal("https://docs.example.com:8080/intro");

      expect(
        createPathCompiler("https://example.com.:8080/:post")({
          post: "intro",
        }),
      ).to.equal("https://example.com.:8080/intro");

      expect(
        createPathCompiler("/new/:foo/bar?filter=a%26b&discount=50%")({
          foo: "wat",
        }),
      ).to.equal("/new/wat/bar?filter=a%26b&discount=50%");

      expect(
        createPathCompiler("/new/\\:literal/:val")({ val: "42" }),
      ).to.equal("/new/:literal/42");
    });

    it("ignores Object.prototype properties and rejects invalid parameter values", () => {
      const protoTemplate = createPathCompiler("/new/:toString");
      expect(() => protoTemplate({})).to.throw(
        TypeError,
        'Expected "toString" to be defined',
      );
      expect(() => protoTemplate()).to.throw(
        TypeError,
        'Expected "toString" to be defined',
      );

      const required = createPathCompiler("/new/:id");
      expect(() => required({ id: "" })).to.throw(
        TypeError,
        'Expected "id" to be non-empty',
      );
      expect(() => required({ id: ["a", "b"] })).to.throw(
        TypeError,
        'Expected "id" to not repeat',
      );

      const plus = createPathCompiler("/new/:post+");
      expect(() => plus({ post: [] })).to.throw(
        TypeError,
        'Expected "post" to not be empty',
      );
      expect(() => plus({ post: ["a", ""] })).to.throw(TypeError);
      expect(() => plus({ post: ["a/b"] })).to.throw(TypeError);

      const dotParam = createPathCompiler("/files/:name.:ext");
      expect(() => dotParam({ name: "foo", ext: "tar.gz" })).to.throw(
        TypeError,
        'Expected "ext" to exclude "."',
      );
    });
  });
});
