// @ts-check
'use strict';
/**
 * Motion download to the DRC-005T controller (HOVIS Lite / Eco Plus / Genie), the way DR-SIM 1.5
 * does it (CBootloader / CDownloadDlg):
 *
 *   1. send the DRC reboot packet FF FF 07 FD 1B cs1 cs2, reopen the port, send 'S' -> 'S' echo
 *   2. word-addressed flash, 128-word (256-byte) pages, one byte at a time:
 *        'A' lo hi  set address         'R' -> lo hi   read word, address + 1
 *        'T' lo hi  word to page buffer  'E' erase page  'W' write page buffer   'Q' leave
 *   3. motion table at word 0x8000: 128 entries of { start word, length in words } (0xFFFF = empty)
 *      motions follow from word 0x8100 up to the bootloader at 0xF800
 *   4. each motion is stored as the byte stream from motionImage(), ending in "ME"
 *
 * `link` is any byte pipe: { write(bytes): Promise<void>, read(count, timeoutMs): Promise<Buffer> }.
 * Nothing here knows about serial ports, so tests drive it with FakeDrc below.
 */

const TABLE = 0x8000;
const DATA_START = 0x8100;
const DATA_END = 0xf800; // first word of the bootloader
const SLOTS = 128;
const PAGE_WORDS = 128;

/**
 * DR-SIM's flash image of a motion (CBootloader.FlashWriteHmt).
 * @param {import('./dmt').Motion} m @param {string} name shown by DR-SIM's motion list (max 20 chars)
 */
function motionImage(m, name) {
  const file = Buffer.alloc(41);
  m.header.copy(file, 0, 0, 41);
  const nameBytes = Buffer.alloc(21);
  Buffer.from(name.slice(0, 20), 'latin1').copy(nameBytes);
  const parts = [Buffer.from('DMT1.0', 'latin1'), nameBytes,
    Buffer.from([file[27], m.frames.length & 0xff, m.frames.length >> 8, m.kind, file[39], m.axes])];
  for (const f of m.frames) {
    const b = Buffer.alloc(2 * m.axes + 9);
    for (let i = 0; i < m.axes; i += 1) b.writeUInt16LE(Math.max(0, Math.min(0xffff, Math.round(f.positions[i] ?? 512))), i * 2);
    b.writeUInt16LE(Math.max(0, Math.min(0xffff, Math.round(f.time))), 2 * m.axes);
    b.writeInt16LE(Math.max(-0x8000, Math.min(0x7fff, Math.round(f.delay))), 2 * m.axes + 2);
    // DR-SIM skips the first extra byte and copies the next five.
    (f.extra || Buffer.alloc(30)).copy(b, 2 * m.axes + 4, 1, 6);
    parts.push(b);
  }
  parts.push(Buffer.from('ME', 'latin1'));
  return Buffer.concat(parts);
}

/** Words a motion image occupies. @param {Buffer} image */
function wordsFor(image) {
  return Math.ceil(image.length / 2);
}

class BootError extends Error {
  /** @param {string} code @param {string} detail */
  constructor(code, detail) {
    super(detail);
    this.code = code;
  }
}

class Flash {
  /** @param {{ write(b: Buffer): Promise<void>, read(n: number, ms: number): Promise<Buffer> }} link */
  constructor(link, timeoutMs = 1000) {
    this.link = link;
    this.timeoutMs = timeoutMs;
    this.address = -1;
  }

  /** @param {number[]} bytes @param {number} replyLength */
  async exchange(bytes, replyLength) {
    await this.link.write(Buffer.from(bytes));
    const reply = await this.link.read(replyLength, this.timeoutMs);
    if (reply.length < replyLength) throw new BootError('no_reply', 'the controller stopped answering');
    return reply;
  }

  /** 'S' -> 'S' */
  async hello() {
    const r = await this.exchange([0x53], 1);
    if (r[0] !== 0x53) throw new BootError('not_bootloader', 'the controller did not enter download mode');
  }

  async quit() {
    const r = await this.exchange([0x51], 1);
    if (r[0] !== 0x51) throw new BootError('bad_reply', 'unexpected reply to quit');
  }

  /** @param {number} word */
  async setAddress(word) {
    if ((await this.exchange([0x41], 1))[0] !== 0x41) throw new BootError('bad_reply', 'address command refused');
    await this.exchange([word & 0xff], 1);
    await this.exchange([(word >> 8) & 0xff], 1);
    this.address = word;
  }

  /** @returns {Promise<number>} */
  async readWord() {
    const r = await this.exchange([0x52], 3);
    if (r[0] !== 0x52) throw new BootError('bad_reply', 'read command refused');
    this.address += 1;
    return r[1] | (r[2] << 8);
  }

  /** @param {number} word @param {number} count */
  async readWords(word, count) {
    await this.setAddress(word);
    const out = [];
    for (let i = 0; i < count; i += 1) out.push(await this.readWord());
    return out;
  }

  /** Replaces one whole page. @param {number} page first word of the page @param {number[]} words 128 words */
  async writePage(page, words) {
    await this.setAddress(page);
    for (const w of words) {
      if ((await this.exchange([0x54], 1))[0] !== 0x54) throw new BootError('bad_reply', 'buffer command refused');
      await this.exchange([w & 0xff], 1);
      await this.exchange([(w >> 8) & 0xff], 1);
    }
    await this.setAddress(page);
    await this.exchange([0x45], 1);
    await this.exchange([0x57], 1);
  }

  /**
   * Writes bytes at a word address, read-modify-writing every page it touches.
   * @param {number} word @param {Buffer} bytes @param {(done: number, total: number) => void} [progress]
   */
  async writeBytes(word, bytes, progress) {
    const first = Math.floor(word / PAGE_WORDS) * PAGE_WORDS;
    const last = Math.floor((word + Math.ceil(bytes.length / 2) - 1) / PAGE_WORDS) * PAGE_WORDS;
    const pages = (last - first) / PAGE_WORDS + 1;
    for (let page = first, n = 0; page <= last; page += PAGE_WORDS, n += 1) {
      const words = await this.readWords(page, PAGE_WORDS);
      const pageBytes = Buffer.alloc(PAGE_WORDS * 2);
      words.forEach((w, i) => pageBytes.writeUInt16LE(w, i * 2));
      const from = Math.max(0, (page - word) * 2);
      const to = Math.min(bytes.length, (page + PAGE_WORDS - word) * 2);
      bytes.copy(pageBytes, Math.max(0, (word - page) * 2), from, to);
      const out = [];
      for (let i = 0; i < PAGE_WORDS; i += 1) out.push(pageBytes.readUInt16LE(i * 2));
      await this.writePage(page, out);
      progress?.(n + 1, pages);
    }
  }
}

/** @param {number[]} words 256 table words @returns {{ start: number, length: number }[]} */
function decodeTable(words) {
  const out = [];
  for (let i = 0; i < SLOTS; i += 1) out.push({ start: words[i * 2], length: words[i * 2 + 1] });
  return out;
}

/**
 * Reads the motion table and the name of each stored motion.
 * @param {Flash} flash
 */
async function listMotions(flash) {
  const table = decodeTable(await flash.readWords(TABLE, SLOTS * 2));
  const motions = [];
  for (let i = 0; i < SLOTS; i += 1) {
    const { start, length } = table[i];
    if (start === 0xffff || length === 0xffff || length < 4 || start < DATA_START || start + length > DATA_END) continue;
    const head = await flash.readWords(start, 14);
    const bytes = Buffer.alloc(28);
    head.forEach((w, k) => bytes.writeUInt16LE(w, k * 2));
    const end = bytes.indexOf(0, 6);
    motions.push({ slot: i, start, length, name: bytes.subarray(6, end < 0 || end > 27 ? 27 : end).toString('latin1') });
  }
  return motions;
}

/**
 * Erases the table and writes `items` into slots 0..n-1, packed from DATA_START.
 * @param {Flash} flash
 * @param {{ motion: import('./dmt').Motion, name: string }[]} items
 * @param {(step: string, done: number, total: number) => void} [progress]
 */
async function downloadAll(flash, items, progress) {
  if (items.length > SLOTS) throw new BootError('too_many', `at most ${SLOTS} motions`);
  const images = items.map((it) => motionImage(it.motion, it.name));
  const total = images.reduce((s, im) => s + wordsFor(im), 0);
  if (DATA_START + total > DATA_END) throw new BootError('no_room', `motions need ${total} words, only ${DATA_END - DATA_START} fit`);
  const table = Buffer.alloc(SLOTS * 4, 0xff);
  let at = DATA_START;
  for (let i = 0; i < images.length; i += 1) {
    progress?.('motion', i, images.length);
    await flash.writeBytes(at, images[i]);
    table.writeUInt16LE(at, i * 4);
    table.writeUInt16LE(wordsFor(images[i]), i * 4 + 2);
    at += wordsFor(images[i]);
  }
  progress?.('table', 0, 1);
  await flash.writeBytes(TABLE, table);
  // Same check as DR-SIM: every motion must end in "ME".
  for (let i = 0; i < images.length; i += 1) {
    const start = table.readUInt16LE(i * 4);
    const length = table.readUInt16LE(i * 4 + 2);
    const tail = await flash.readWords(start + length - 1, 1);
    const ok = (images[i].length % 2 === 0)
      ? tail[0] === (0x4d | (0x45 << 8))
      : (tail[0] & 0xff) === 0x45;
    if (!ok) throw new BootError('verify_failed', `motion ${i} did not verify`);
  }
  progress?.('done', images.length, images.length);
}

/** In-memory DRC bootloader for tests and the virtual robot. */
class FakeDrc {
  constructor() {
    this.flash = new Uint16Array(0x10000).fill(0xffff);
    this.buffer = new Uint16Array(PAGE_WORDS).fill(0xffff);
    this.address = 0;
    this.out = [];
    this.state = 'idle';
    this.pending = [];
    this.active = false;
  }

  /** @param {Buffer} bytes */
  async write(bytes) {
    for (const b of bytes) this.feed(b);
  }

  /** @param {number} n */
  async read(n) {
    return Buffer.from(this.out.splice(0, n));
  }

  /** @param {number} b */
  feed(b) {
    const reply = (x) => this.out.push(x & 0xff);
    if (this.state === 'A' || this.state === 'T') {
      this.pending.push(b);
      reply(b);
      if (this.pending.length === 2) {
        const word = this.pending[0] | (this.pending[1] << 8);
        if (this.state === 'A') this.address = word;
        else {
          this.buffer[this.address % PAGE_WORDS] = word;
          this.address = (this.address + 1) & 0xffff;
        }
        this.pending = [];
        this.state = 'idle';
      }
      return;
    }
    switch (b) {
      case 0x53: this.active = true; reply(b); break;
      case 0x51: this.active = false; reply(b); break;
      case 0x41: case 0x54: this.state = String.fromCharCode(b); reply(b); break;
      case 0x52: {
        const w = this.flash[this.address];
        reply(b); reply(w & 0xff); reply(w >> 8);
        this.address = (this.address + 1) & 0xffff;
        break;
      }
      case 0x45: {
        const page = this.address - (this.address % PAGE_WORDS);
        if (page < DATA_END) this.flash.fill(0xffff, page, page + PAGE_WORDS);
        reply(b);
        break;
      }
      case 0x57: {
        const page = this.address - (this.address % PAGE_WORDS);
        if (page < DATA_END) for (let i = 0; i < PAGE_WORDS; i += 1) this.flash[page + i] &= this.buffer[i];
        reply(b);
        break;
      }
      default: reply(0x3f);
    }
  }
}

module.exports = {
  Flash, FakeDrc, BootError, motionImage, wordsFor, listMotions, downloadAll, decodeTable,
  TABLE, DATA_START, DATA_END, SLOTS, PAGE_WORDS,
};
