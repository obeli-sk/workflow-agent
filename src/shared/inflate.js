// gzip decompression (RFC 1951 DEFLATE inside an RFC 1952 gzip wrapper).
// The Obelisk JS runtimes have no DecompressionStream, so the example-repo
// mounts (activity/example-mounts.js) unpack their tarballs with this.
// A straightforward canonical-Huffman decoder after zlib's contrib/puff:
// small and slow, which is fine for archives of a few hundred KB.

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289,
    16385, 24577,
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// Order the code-length code lengths are stored in a dynamic block header.
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;

// Decompress a whole gzip member. Throws a string on malformed input.
export function gunzip(data) {
    if (!(data instanceof Uint8Array)) data = new Uint8Array(data);
    if (data.length < 18 || data[0] !== 0x1f || data[1] !== 0x8b) throw "not a gzip stream";
    if (data[2] !== 8) throw "gzip: unsupported compression method";
    const flags = data[3];
    let pos = 10;
    if (flags & 4) pos += 2 + (data[pos] | (data[pos + 1] << 8)); // FEXTRA
    if (flags & 8) pos = skipZeroTerminated(data, pos); // FNAME
    if (flags & 16) pos = skipZeroTerminated(data, pos); // FCOMMENT
    if (flags & 2) pos += 2; // FHCRC
    if (pos >= data.length) throw "gzip: truncated header";
    const end = data.length;
    // ISIZE: the uncompressed length mod 2^32, used only as the initial buffer size.
    const isize = (data[end - 4] | (data[end - 3] << 8) | (data[end - 2] << 16) | (data[end - 1] << 24)) >>> 0;
    return inflateRaw(data.subarray(pos, end - 8), isize);
}

function skipZeroTerminated(data, pos) {
    while (pos < data.length && data[pos] !== 0) pos++;
    return pos + 1;
}

// Decompress raw DEFLATE data. `sizeHint` presizes the output buffer.
export function inflateRaw(data, sizeHint = 0) {
    const state = {
        data,
        pos: 0,
        bitBuf: 0,
        bitCount: 0,
        out: new Uint8Array(Math.max(sizeHint, 1024)),
        outLen: 0,
    };
    let last;
    do {
        last = bits(state, 1);
        const type = bits(state, 2);
        if (type === 0) stored(state);
        else if (type === 1) codes(state, FIXED.lit, FIXED.dist);
        else if (type === 2) dynamic(state);
        else throw "deflate: invalid block type";
    } while (!last);
    return state.out.subarray(0, state.outLen);
}

function bits(s, n) {
    while (s.bitCount < n) {
        if (s.pos >= s.data.length) throw "deflate: unexpected end of data";
        s.bitBuf |= s.data[s.pos++] << s.bitCount;
        s.bitCount += 8;
    }
    const value = s.bitBuf & ((1 << n) - 1);
    s.bitBuf >>>= n;
    s.bitCount -= n;
    return value;
}

function ensure(s, extra) {
    const need = s.outLen + extra;
    if (need <= s.out.length) return;
    let size = s.out.length * 2;
    while (size < need) size *= 2;
    const grown = new Uint8Array(size);
    grown.set(s.out.subarray(0, s.outLen));
    s.out = grown;
}

function stored(s) {
    // `bits` never keeps a whole byte buffered, so dropping the partial byte realigns to `pos`.
    s.bitBuf = 0;
    s.bitCount = 0;
    if (s.pos + 4 > s.data.length) throw "deflate: unexpected end of data";
    const len = s.data[s.pos] | (s.data[s.pos + 1] << 8);
    const nlen = s.data[s.pos + 2] | (s.data[s.pos + 3] << 8);
    s.pos += 4;
    if (len !== (~nlen & 0xffff)) throw "deflate: stored block length mismatch";
    if (s.pos + len > s.data.length) throw "deflate: unexpected end of data";
    ensure(s, len);
    s.out.set(s.data.subarray(s.pos, s.pos + len), s.outLen);
    s.outLen += len;
    s.pos += len;
}

// Canonical Huffman table: `counts[len]` codes of each length and the symbols in code order.
function huffman(lengths) {
    const counts = new Uint16Array(MAX_BITS + 1);
    for (const len of lengths) counts[len]++;
    counts[0] = 0;
    const offsets = new Uint16Array(MAX_BITS + 2);
    for (let len = 1; len <= MAX_BITS; len++) offsets[len + 1] = offsets[len] + counts[len];
    const symbols = new Uint16Array(lengths.length);
    for (let symbol = 0; symbol < lengths.length; symbol++) {
        if (lengths[symbol]) symbols[offsets[lengths[symbol]]++] = symbol;
    }
    return { counts, symbols };
}

function decode(s, h) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= MAX_BITS; len++) {
        code |= bits(s, 1);
        const count = h.counts[len];
        if (code - count < first) return h.symbols[index + (code - first)];
        index += count;
        first = (first + count) << 1;
        code <<= 1;
    }
    throw "deflate: invalid Huffman code";
}

const FIXED = (() => {
    const lit = new Array(288);
    lit.fill(8, 0, 144);
    lit.fill(9, 144, 256);
    lit.fill(7, 256, 280);
    lit.fill(8, 280, 288);
    return { lit: huffman(lit), dist: huffman(new Array(30).fill(5)) };
})();

function dynamic(s) {
    const nlen = bits(s, 5) + 257;
    const ndist = bits(s, 5) + 1;
    const ncode = bits(s, 4) + 4;
    if (nlen > 286 || ndist > 30) throw "deflate: bad dynamic block counts";
    const codeLengths = new Array(19).fill(0);
    for (let i = 0; i < ncode; i++) codeLengths[CODE_LENGTH_ORDER[i]] = bits(s, 3);
    const lengthCode = huffman(codeLengths);
    const lengths = new Array(nlen + ndist).fill(0);
    let i = 0;
    while (i < nlen + ndist) {
        const symbol = decode(s, lengthCode);
        if (symbol < 16) {
            lengths[i++] = symbol;
            continue;
        }
        let value = 0;
        let repeat;
        if (symbol === 16) {
            if (i === 0) throw "deflate: repeat with no previous length";
            value = lengths[i - 1];
            repeat = 3 + bits(s, 2);
        } else if (symbol === 17) repeat = 3 + bits(s, 3);
        else repeat = 11 + bits(s, 7);
        if (i + repeat > nlen + ndist) throw "deflate: too many code lengths";
        while (repeat--) lengths[i++] = value;
    }
    if (lengths[256] === 0) throw "deflate: no end-of-block code";
    codes(s, huffman(lengths.slice(0, nlen)), huffman(lengths.slice(nlen)));
}

function codes(s, lit, dist) {
    for (;;) {
        const symbol = decode(s, lit);
        if (symbol < 256) {
            ensure(s, 1);
            s.out[s.outLen++] = symbol;
            continue;
        }
        if (symbol === 256) return;
        const lenIndex = symbol - 257;
        if (lenIndex >= 29) throw "deflate: invalid length symbol";
        const length = LEN_BASE[lenIndex] + bits(s, LEN_EXTRA[lenIndex]);
        const distIndex = decode(s, dist);
        if (distIndex >= 30) throw "deflate: invalid distance symbol";
        const distance = DIST_BASE[distIndex] + bits(s, DIST_EXTRA[distIndex]);
        if (distance > s.outLen) throw "deflate: distance too far back";
        ensure(s, length);
        // Byte by byte: a match may overlap the bytes it is producing.
        for (let k = 0; k < length; k++) {
            s.out[s.outLen] = s.out[s.outLen - distance];
            s.outLen++;
        }
    }
}
