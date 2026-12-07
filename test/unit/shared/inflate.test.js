import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { gunzip } from "../../../src/shared/inflate.js";

test("gunzip matches zlib for stored, fixed, and dynamic blocks", () => {
    for (const level of [0, 1, 6, 9]) {
        for (const size of [0, 1, 100, 70_000, 300_000]) {
            const half = Math.floor(size / 2);
            const input = Buffer.concat([randomBytes(half), Buffer.alloc(size - half, "abcabcab")]);
            assert.deepEqual(Buffer.from(gunzip(gzipSync(input, { level }))), input, `level ${level}, ${size} bytes`);
        }
    }
});

test("gunzip skips the optional header fields", () => {
    const body = gzipSync(Buffer.from("hello"));
    // Set FNAME and splice a name in after the fixed 10-byte header.
    const withName = Buffer.concat([body.subarray(0, 10), Buffer.from("x.txt\0"), body.subarray(10)]);
    withName[3] |= 8;
    assert.equal(Buffer.from(gunzip(withName)).toString(), "hello");
});

test("gunzip rejects garbage and truncation", () => {
    assert.throws(() => gunzip(Buffer.from("not gzip at all, not gzip at all")), /not a gzip stream/);
    const body = gzipSync(randomBytes(5000));
    assert.throws(() => gunzip(body.subarray(0, 100)));
});
