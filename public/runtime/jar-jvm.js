// Ultra-lightweight Browser-Side Java 1.1 JAR Loader & On-the-Fly Bytecode JIT
// Unzips unmodified .jar files in memory via native DecompressionStream('deflate-raw')
// and compiles Java 1.1 .class bytecode directly to native JS classes in memory.

const OPCODES = {
  0x00: ['nop', ''], 0x01: ['aconst_null', ''], 0x02: ['iconst_m1', ''], 0x03: ['iconst_0', ''],
  0x04: ['iconst_1', ''], 0x05: ['iconst_2', ''], 0x06: ['iconst_3', ''], 0x07: ['iconst_4', ''],
  0x08: ['iconst_5', ''], 0x09: ['lconst_0', ''], 0x0a: ['lconst_1', ''], 0x0b: ['fconst_0', ''],
  0x0c: ['fconst_1', ''], 0x0d: ['fconst_2', ''], 0x0e: ['dconst_0', ''], 0x0f: ['dconst_1', ''],
  0x10: ['bipush', 'b'], 0x11: ['sipush', 'h'], 0x12: ['ldc', 'C1'], 0x13: ['ldc_w', 'C2'],
  0x14: ['ldc2_w', 'C2'], 0x15: ['iload', 'B'], 0x16: ['lload', 'B'], 0x17: ['fload', 'B'],
  0x18: ['dload', 'B'], 0x19: ['aload', 'B'], 0x1a: ['iload_0', ''], 0x1b: ['iload_1', ''],
  0x1c: ['iload_2', ''], 0x1d: ['iload_3', ''], 0x1e: ['lload_0', ''], 0x1f: ['lload_1', ''],
  0x20: ['lload_2', ''], 0x21: ['lload_3', ''], 0x22: ['fload_0', ''], 0x23: ['fload_1', ''],
  0x24: ['fload_2', ''], 0x25: ['fload_3', ''], 0x26: ['dload_0', ''], 0x27: ['dload_1', ''],
  0x28: ['dload_2', ''], 0x29: ['dload_3', ''], 0x2a: ['aload_0', ''], 0x2b: ['aload_1', ''],
  0x2c: ['aload_2', ''], 0x2d: ['aload_3', ''], 0x2e: ['iaload', ''], 0x2f: ['laload', ''],
  0x30: ['faload', ''], 0x31: ['daload', ''], 0x32: ['aaload', ''], 0x33: ['baload', ''],
  0x34: ['caload', ''], 0x35: ['saload', ''], 0x36: ['istore', 'B'], 0x37: ['lstore', 'B'],
  0x38: ['fstore', 'B'], 0x39: ['dstore', 'B'], 0x3a: ['astore', 'B'], 0x3b: ['istore_0', ''],
  0x3c: ['istore_1', ''], 0x3d: ['istore_2', ''], 0x3e: ['istore_3', ''], 0x3f: ['lstore_0', ''],
  0x40: ['lstore_1', ''], 0x41: ['lstore_2', ''], 0x42: ['lstore_3', ''], 0x43: ['fstore_0', ''],
  0x44: ['fstore_1', ''], 0x45: ['fstore_2', ''], 0x46: ['fstore_3', ''], 0x47: ['dstore_0', ''],
  0x48: ['dstore_1', ''], 0x49: ['dstore_2', ''], 0x4a: ['dstore_3', ''], 0x4b: ['astore_0', ''],
  0x4c: ['astore_1', ''], 0x4d: ['astore_2', ''], 0x4e: ['astore_3', ''], 0x4f: ['iastore', ''],
  0x50: ['lastore', ''], 0x51: ['fastore', ''], 0x52: ['dastore', ''], 0x53: ['aastore', ''],
  0x54: ['bastore', ''], 0x55: ['castore', ''], 0x56: ['sastore', ''], 0x57: ['pop', ''],
  0x58: ['pop2', ''], 0x59: ['dup', ''], 0x5a: ['dup_x1', ''], 0x5b: ['dup_x2', ''],
  0x5c: ['dup2', ''], 0x5d: ['dup2_x1', ''], 0x5e: ['dup2_x2', ''], 0x5f: ['swap', ''],
  0x60: ['iadd', ''], 0x61: ['ladd', ''], 0x62: ['fadd', ''], 0x63: ['dadd', ''],
  0x64: ['isub', ''], 0x65: ['lsub', ''], 0x66: ['fsub', ''], 0x67: ['dsub', ''],
  0x68: ['imul', ''], 0x69: ['lmul', ''], 0x6a: ['fmul', ''], 0x6b: ['dmul', ''],
  0x6c: ['idiv', ''], 0x6d: ['ldiv', ''], 0x6e: ['fdiv', ''], 0x6f: ['ddiv', ''],
  0x70: ['irem', ''], 0x71: ['lrem', ''], 0x72: ['frem', ''], 0x73: ['drem', ''],
  0x74: ['ineg', ''], 0x75: ['lneg', ''], 0x76: ['fneg', ''], 0x77: ['dneg', ''],
  0x78: ['ishl', ''], 0x79: ['lshl', ''], 0x7a: ['ishr', ''], 0x7b: ['lshr', ''],
  0x7c: ['iushr', ''], 0x7d: ['lushr', ''], 0x7e: ['iand', ''], 0x7f: ['land', ''],
  0x80: ['ior', ''], 0x81: ['lor', ''], 0x82: ['ixor', ''], 0x83: ['lxor', ''],
  0x84: ['iinc', 'Bb'], 0x85: ['i2l', ''], 0x86: ['i2f', ''], 0x87: ['i2d', ''],
  0x88: ['l2i', ''], 0x89: ['l2f', ''], 0x8a: ['l2d', ''], 0x8b: ['f2i', ''],
  0x8c: ['f2l', ''], 0x8d: ['f2d', ''], 0x8e: ['d2i', ''], 0x8f: ['d2l', ''],
  0x90: ['d2f', ''], 0x91: ['i2b', ''], 0x92: ['i2c', ''], 0x93: ['i2s', ''],
  0x94: ['lcmp', ''], 0x95: ['fcmpl', ''], 0x96: ['fcmpg', ''], 0x97: ['dcmpl', ''],
  0x98: ['dcmpg', ''], 0x99: ['ifeq', 'J2'], 0x9a: ['ifne', 'J2'], 0x9b: ['iflt', 'J2'],
  0x9c: ['ifge', 'J2'], 0x9d: ['ifgt', 'J2'], 0x9e: ['ifle', 'J2'], 0x9f: ['if_icmpeq', 'J2'],
  0xa0: ['if_icmpne', 'J2'], 0xa1: ['if_icmplt', 'J2'], 0xa2: ['if_icmpge', 'J2'],
  0xa3: ['if_icmpgt', 'J2'], 0xa4: ['if_icmple', 'J2'], 0xa5: ['if_acmpeq', 'J2'],
  0xa6: ['if_acmpne', 'J2'], 0xa7: ['goto', 'J2'], 0xa8: ['jsr', 'J2'], 0xa9: ['ret', 'B'],
  0xaa: ['tableswitch', 'TS'], 0xab: ['lookupswitch', 'LS'], 0xac: ['ireturn', ''],
  0xad: ['lreturn', ''], 0xae: ['freturn', ''], 0xaf: ['dreturn', ''], 0xb0: ['areturn', ''],
  0xb1: ['return', ''], 0xb2: ['getstatic', 'C2'], 0xb3: ['putstatic', 'C2'],
  0xb4: ['getfield', 'C2'], 0xb5: ['putfield', 'C2'], 0xb6: ['invokevirtual', 'C2'],
  0xb7: ['invokespecial', 'C2'], 0xb8: ['invokestatic', 'C2'], 0xb9: ['invokeinterface', 'IF'],
  0xbb: ['new', 'C2'], 0xbc: ['newarray', 'AT'], 0xbd: ['anewarray', 'C2'],
  0xbe: ['arraylength', ''], 0xbf: ['athrow', ''], 0xc0: ['checkcast', 'C2'],
  0xc1: ['instanceof', 'C2'], 0xc2: ['monitorenter', ''], 0xc3: ['monitorexit', ''],
  0xc4: ['wide', 'W'], 0xc5: ['multianewarray', 'MA'], 0xc6: ['ifnull', 'J2'],
  0xc7: ['ifnonnull', 'J2'], 0xc8: ['goto_w', 'J4'], 0xc9: ['jsr_w', 'J4'],
};

const ATYPE_DESC = { 4: 'Z', 5: 'C', 6: 'F', 7: 'D', 8: 'B', 9: 'S', 10: 'I', 11: 'J' };

// --- 1. In-memory ZIP / JAR reader using native DecompressionStream ---
async function inflateRaw(compressed) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([compressed]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function unzipJar(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  const len = bytes.length;

  // Locate End of Central Directory (0x06054b50)
  let eocd = -1;
  const minPos = Math.max(0, len - 65557);
  for (let i = len - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid JAR/ZIP: EOCD not found');

  const totalEntries = dv.getUint16(eocd + 10, true);
  let cdPos = dv.getUint32(eocd + 16, true);
  const td = new TextDecoder('utf-8');
  const specs = [];

  for (let i = 0; i < totalEntries; i++) {
    if (dv.getUint32(cdPos, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory entry');
    }
    const method = dv.getUint16(cdPos + 10, true);
    const compSize = dv.getUint32(cdPos + 20, true);
    const nameLen = dv.getUint16(cdPos + 28, true);
    const extraLen = dv.getUint16(cdPos + 30, true);
    const commentLen = dv.getUint16(cdPos + 32, true);
    const localHeaderOff = dv.getUint32(cdPos + 42, true);
    const filename = td.decode(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (!filename.endsWith('/')) {
      specs.push({ filename, method, compSize, localHeaderOff });
    }
  }

  const entries = new Map();
  await Promise.all(specs.map(async (s) => {
    const lh = s.localHeaderOff;
    if (dv.getUint32(lh, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for ${s.filename}`);
    }
    const lNameLen = dv.getUint16(lh + 26, true);
    const lExtraLen = dv.getUint16(lh + 28, true);
    const dataStart = lh + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + s.compSize);
    if (s.method === 0) {
      entries.set(s.filename, raw.slice());
    } else if (s.method === 8) {
      entries.set(s.filename, await inflateRaw(raw));
    } else {
      throw new Error(`Unsupported ZIP compression method ${s.method} in ${s.filename}`);
    }
  }));

  return entries;
}

// --- 2. Java 1.1 .class parser ---
function decodeMutf8(raw) {
  let out = '';
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const b = raw[i];
    if (b < 0x80) {
      out += String.fromCharCode(b);
      i += 1;
    } else if ((b & 0xe0) === 0xc0 && i + 1 < n) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (raw[i + 1] & 0x3f));
      i += 2;
    } else if ((b & 0xf0) === 0xe0 && i + 2 < n) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((raw[i + 1] & 0x3f) << 6) | (raw[i + 2] & 0x3f));
      i += 3;
    } else {
      out += '?';
      i += 1;
    }
  }
  return out;
}

class ClassFile {
  constructor(bytes) {
    this.bytes = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
    if (this.u4() !== 0xcafebabe) throw new Error('Invalid .class magic');
    this.minor = this.u2();
    this.major = this.u2();
    const cpCount = this.u2();
    this.cp = new Array(cpCount).fill(null);

    for (let i = 1; i < cpCount; i++) {
      const tag = this.u1();
      if (tag === 1) {
        const len = this.u2();
        this.cp[i] = ['Utf8', decodeMutf8(this.slice(len))];
      } else if (tag === 3) {
        this.cp[i] = ['Integer', this.i4()];
      } else if (tag === 4) {
        this.cp[i] = ['Float', this.f4()];
      } else if (tag === 5) {
        this.cp[i] = ['Long', this.i8()];
        i++;
      } else if (tag === 6) {
        this.cp[i] = ['Double', this.f8()];
        i++;
      } else if (tag === 7) {
        this.cp[i] = ['Class', this.u2()];
      } else if (tag === 8) {
        this.cp[i] = ['String', this.u2()];
      } else if (tag === 9) {
        this.cp[i] = ['Fieldref', this.u2(), this.u2()];
      } else if (tag === 10) {
        this.cp[i] = ['Methodref', this.u2(), this.u2()];
      } else if (tag === 11) {
        this.cp[i] = ['InterfaceMethodref', this.u2(), this.u2()];
      } else if (tag === 12) {
        this.cp[i] = ['NameAndType', this.u2(), this.u2()];
      } else {
        throw new Error(`Unknown CP tag ${tag}`);
      }
    }

    this.access = this.u2();
    this.name = this.cpClass(this.u2());
    const sup = this.u2();
    this.superName = sup ? this.cpClass(sup) : null;
    const ifCnt = this.u2();
    this.interfaces = [];
    for (let i = 0; i < ifCnt; i++) this.interfaces.push(this.cpClass(this.u2()));

    const fCnt = this.u2();
    this.fields = [];
    for (let i = 0; i < fCnt; i++) this.fields.push(this.readMember());

    const mCnt = this.u2();
    this.methods = [];
    for (let i = 0; i < mCnt; i++) this.methods.push(this.readMember());

    this.attrs = this.readAttrs();
  }

  u1() { return this.bytes[this.pos++]; }
  u2() { const v = this.dv.getUint16(this.pos, false); this.pos += 2; return v; }
  u4() { const v = this.dv.getUint32(this.pos, false); this.pos += 4; return v; }
  i4() { const v = this.dv.getInt32(this.pos, false); this.pos += 4; return v; }
  f4() { const v = this.dv.getFloat32(this.pos, false); this.pos += 4; return v; }
  f8() { const v = this.dv.getFloat64(this.pos, false); this.pos += 8; return v; }
  i8() { const v = Number(this.dv.getBigInt64(this.pos, false)); this.pos += 8; return v; }
  slice(n) { const s = this.bytes.subarray(this.pos, this.pos + n); this.pos += n; return s; }

  readAttrs() {
    const cnt = this.u2();
    const attrs = {};
    for (let i = 0; i < cnt; i++) {
      const name = this.cp[this.u2()][1];
      const len = this.u4();
      attrs[name] = this.slice(len);
    }
    return attrs;
  }

  readMember() {
    const acc = this.u2();
    const name = this.cp[this.u2()][1];
    const desc = this.cp[this.u2()][1];
    const attrs = this.readAttrs();
    return { acc, name, desc, attrs };
  }

  cpClass(idx) {
    return this.cp[this.cp[idx][1]][1];
  }

  cpRef(idx) {
    const [, cidx, ntidx] = this.cp[idx];
    const cls = this.cpClass(cidx);
    const [, nidx, tidx] = this.cp[ntidx];
    return [cls, this.cp[nidx][1], this.cp[tidx][1]];
  }

  parseCode(codeAttr) {
    const dv = new DataView(codeAttr.buffer, codeAttr.byteOffset, codeAttr.byteLength);
    const maxLocals = dv.getUint16(2, false);
    const codeLen = dv.getUint32(4, false);
    const codeOff = 8;
    const excOff = 8 + codeLen;
    const excLen = dv.getUint16(excOff, false);
    const excs = [];
    for (let i = 0; i < excLen; i++) {
      const p = excOff + 2 + i * 8;
      const s = dv.getUint16(p, false);
      const e = dv.getUint16(p + 2, false);
      const h = dv.getUint16(p + 4, false);
      const c = dv.getUint16(p + 6, false);
      excs.push([s, e, h, c ? this.cpClass(c) : null]);
    }

    const insns = [];
    let pc = 0;
    while (pc < codeLen) {
      const start = pc;
      const opCode = codeAttr[codeOff + pc++];
      const entry = OPCODES[opCode];
      if (!entry) throw new Error(`Unknown opcode 0x${opCode.toString(16)}`);
      const [name, fmt] = entry;
      let arg = null;
      if (fmt === 'b') {
        arg = dv.getInt8(codeOff + pc); pc += 1;
      } else if (fmt === 'B') {
        arg = codeAttr[codeOff + pc]; pc += 1;
      } else if (fmt === 'h') {
        arg = dv.getInt16(codeOff + pc, false); pc += 2;
      } else if (fmt === 'C1') {
        arg = codeAttr[codeOff + pc]; pc += 1;
      } else if (fmt === 'C2') {
        arg = dv.getUint16(codeOff + pc, false); pc += 2;
      } else if (fmt === 'J2') {
        arg = start + dv.getInt16(codeOff + pc, false); pc += 2;
      } else if (fmt === 'J4') {
        arg = start + dv.getInt32(codeOff + pc, false); pc += 4;
      } else if (fmt === 'Bb') {
        arg = [codeAttr[codeOff + pc], dv.getInt8(codeOff + pc + 1)]; pc += 2;
      } else if (fmt === 'IF') {
        arg = dv.getUint16(codeOff + pc, false); pc += 4;
      } else if (fmt === 'AT') {
        arg = ATYPE_DESC[codeAttr[codeOff + pc]]; pc += 1;
      } else if (fmt === 'MA') {
        arg = [dv.getUint16(codeOff + pc, false), codeAttr[codeOff + pc + 2]]; pc += 3;
      } else if (fmt === 'TS') {
        pc += (4 - (pc % 4)) % 4;
        const def = dv.getInt32(codeOff + pc, false); pc += 4;
        const low = dv.getInt32(codeOff + pc, false); pc += 4;
        const high = dv.getInt32(codeOff + pc, false); pc += 4;
        const cases = [];
        for (let k = low; k <= high; k++) {
          const off = dv.getInt32(codeOff + pc, false); pc += 4;
          cases.push([k, start + off]);
        }
        arg = [start + def, cases];
      } else if (fmt === 'LS') {
        pc += (4 - (pc % 4)) % 4;
        const def = dv.getInt32(codeOff + pc, false); pc += 4;
        const npairs = dv.getInt32(codeOff + pc, false); pc += 4;
        const cases = [];
        for (let i = 0; i < npairs; i++) {
          const k = dv.getInt32(codeOff + pc, false); pc += 4;
          const off = dv.getInt32(codeOff + pc, false); pc += 4;
          cases.push([k, start + off]);
        }
        arg = [start + def, cases];
      } else if (fmt !== '') {
        throw new Error(`Unsupported opcode format ${name} ${fmt}`);
      }
      insns.push([start, name, arg]);
    }
    return { maxLocals, insns, excs };
  }
}

// --- 3. On-the-fly JS JIT Compiler ---
function parseMethodDesc(desc) {
  let idx = 1;
  const args = [];
  while (desc[idx] !== ')') {
    const start = idx;
    while (desc[idx] === '[') idx++;
    if (desc[idx] === 'L') {
      const end = desc.indexOf(';', idx);
      args.push(desc.slice(start, end + 1));
      idx = end + 1;
    } else {
      args.push(desc.slice(start, idx + 1));
      idx += 1;
    }
  }
  return [args, desc.slice(idx + 1)];
}

function isCat2(t) {
  return t === 'J' || t === 'D';
}

function mangleMethod(name, desc) {
  const clean = desc.replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  if (name === '<init>') return `init__${clean}`;
  if (name === '<clinit>') return '$clinit';
  return `m_${name}__${clean}`;
}

function defaultJsVal(desc) {
  return (desc.startsWith('L') || desc.startsWith('[')) ? 'null' : '0';
}

const JDK_NEW_MAP = {
  'java/awt/Color': 'new rt.Color()',
  'java/awt/Font': 'new rt.Font()',
  'java/awt/Point': 'new rt.Point()',
  'java/awt/Polygon': 'new rt.Polygon()',
  'java/awt/MediaTracker': 'new rt.MediaTracker()',
  'java/net/URL': 'new rt.URL()',
  'java/io/BufferedInputStream': 'new rt.LineStream()',
  'java/io/DataInputStream': 'new rt.LineStream()',
  'java/lang/StringBuffer': 'new rt.StringBuffer()',
  'java/lang/Thread': 'new rt.Thread(rt)',
  'java/util/Random': 'new rt.Random()',
  'java/util/Date': 'new rt.Date()',
  'java/lang/String': '{$strPending:true}',
};

const JDK_INIT_CLASSES = new Set([
  'java/awt/Color', 'java/awt/Font', 'java/awt/Point', 'java/awt/Polygon',
  'java/awt/MediaTracker', 'java/net/URL', 'java/io/BufferedInputStream',
  'java/io/DataInputStream', 'java/lang/StringBuffer', 'java/lang/Thread',
  'java/util/Random', 'java/util/Date',
]);

const JDK_DIRECT_INSTANCE = {
  'java/applet/Applet.resize:(II)V': 'resize',
  'java/applet/Applet.getDocumentBase:()Ljava/net/URL;': 'getDocumentBase',
  'java/applet/Applet.getCodeBase:()Ljava/net/URL;': 'getCodeBase',
  'java/applet/Applet.getImage:(Ljava/net/URL;Ljava/lang/String;)Ljava/awt/Image;': 'getImage',
  'java/applet/Applet.getAudioClip:(Ljava/net/URL;Ljava/lang/String;)Ljava/applet/AudioClip;': 'getAudioClip',
  'java/applet/Applet.getAppletContext:()Ljava/applet/AppletContext;': 'getAppletContext',
  'java/applet/Applet.getParameter:(Ljava/lang/String;)Ljava/lang/String;': 'getParameter',
  'java/applet/AppletContext.showDocument:(Ljava/net/URL;)V': 'showDocument',
  'java/applet/AudioClip.play:()V': 'play',
  'java/applet/AudioClip.loop:()V': 'loop',
  'java/applet/AudioClip.stop:()V': 'stop',
  'java/awt/Component.getGraphics:()Ljava/awt/Graphics;': 'getGraphics',
  'java/awt/Component.createImage:(II)Ljava/awt/Image;': 'createImage',
  'java/awt/Component.getFontMetrics:(Ljava/awt/Font;)Ljava/awt/FontMetrics;': 'getFontMetrics',
  'java/awt/Component.repaint:()V': 'repaint',
  'java/awt/Component.handleEvent:(Ljava/awt/Event;)Z': 'handleEvent',
  'java/awt/Color.brighter:()Ljava/awt/Color;': 'brighter',
  'java/awt/Color.darker:()Ljava/awt/Color;': 'darker',
  'java/awt/FontMetrics.stringWidth:(Ljava/lang/String;)I': 'stringWidth',
  'java/awt/Image.getGraphics:()Ljava/awt/Graphics;': 'getGraphics',
  'java/awt/MediaTracker.addImage:(Ljava/awt/Image;I)V': 'addImage',
  'java/awt/MediaTracker.waitForID:(I)V': 'waitForID',
  'java/awt/Point.move:(II)V': 'move',
  'java/awt/Point.translate:(II)V': 'translate',
  'java/awt/Polygon.addPoint:(II)V': 'addPoint',
  'java/awt/Polygon.inside:(II)Z': 'inside',
  'java/awt/Graphics.setColor:(Ljava/awt/Color;)V': 'setColor',
  'java/awt/Graphics.setFont:(Ljava/awt/Font;)V': 'setFont',
  'java/awt/Graphics.clipRect:(IIII)V': 'clipRect',
  'java/awt/Graphics.copyArea:(IIIIII)V': 'copyArea',
  'java/awt/Graphics.create:()Ljava/awt/Graphics;': 'create',
  'java/awt/Graphics.dispose:()V': 'dispose',
  'java/awt/Graphics.drawImage:(Ljava/awt/Image;IILjava/awt/image/ImageObserver;)Z': 'drawImage',
  'java/awt/Graphics.drawImage:(Ljava/awt/Image;IIIILjava/awt/image/ImageObserver;)Z': 'drawImage',
  'java/awt/Graphics.drawLine:(IIII)V': 'drawLine',
  'java/awt/Graphics.drawOval:(IIII)V': 'drawOval',
  'java/awt/Graphics.fillOval:(IIII)V': 'fillOval',
  'java/awt/Graphics.fillArc:(IIIIII)V': 'fillArc',
  'java/awt/Graphics.drawRect:(IIII)V': 'drawRect',
  'java/awt/Graphics.fillRect:(IIII)V': 'fillRect',
  'java/awt/Graphics.drawRoundRect:(IIIIII)V': 'drawRoundRect',
  'java/awt/Graphics.fillRoundRect:(IIIIII)V': 'fillRoundRect',
  'java/awt/Graphics.drawPolygon:(Ljava/awt/Polygon;)V': 'drawPolygon',
  'java/awt/Graphics.drawPolygon:([I[II)V': 'drawPolygon',
  'java/awt/Graphics.fillPolygon:(Ljava/awt/Polygon;)V': 'fillPolygon',
  'java/awt/Graphics.fillPolygon:([I[II)V': 'fillPolygon',
  'java/awt/Graphics.drawString:(Ljava/lang/String;II)V': 'drawString',
  'java/io/DataInputStream.readLine:()Ljava/lang/String;': 'readLine',
  'java/io/FilterInputStream.close:()V': 'close',
  'java/io/PrintStream.println:(Ljava/lang/String;)V': 'println',
  'java/lang/Integer.intValue:()I': 'intValue',
  'java/lang/StringBuffer.append:(I)Ljava/lang/StringBuffer;': 'append',
  'java/lang/StringBuffer.append:(Ljava/lang/String;)Ljava/lang/StringBuffer;': 'append',
  'java/lang/StringBuffer.toString:()Ljava/lang/String;': 'toString',
  'java/lang/Thread.start:()V': 'start',
  'java/lang/Thread.stop:()V': 'stop',
  'java/net/URL.toString:()Ljava/lang/String;': 'toString',
  'java/net/URLConnection.getInputStream:()Ljava/io/InputStream;': 'getInputStream',
  'java/util/Date.getTime:()J': 'getTime',
  'java/util/Random.nextFloat:()F': 'nextFloat',
};

function emitJdkCall(op, cls, name, desc, recv, args) {
  const [, ret] = parseMethodDesc(desc);
  const key = `${cls}.${name}:${desc}`;

  if (key === 'java/lang/Object.<init>:()V' || key === 'java/applet/Applet.<init>:()V') {
    return ['', 'V'];
  }
  if (key === 'java/lang/String.<init>:(Ljava/lang/String;)V') {
    return [`(() => { const _s = String(${args[0]}); for (let _i = 0; _i < S.length; _i++) if (S[_i] === ${recv}) S[_i] = _s; })()`, 'V'];
  }
  if (key === 'java/lang/String.<init>:([C)V') {
    return [`(() => { const _s = rt.strFromChars(${args[0]}); for (let _i = 0; _i < S.length; _i++) if (S[_i] === ${recv}) S[_i] = _s; })()`, 'V'];
  }
  if (name === '<init>') {
    if (JDK_INIT_CLASSES.has(cls)) {
      return [`${recv}._init(${args.join(', ')})`, 'V'];
    }
    throw new Error(`Unmapped JDK <init>: ${key}`);
  }
  if (JDK_DIRECT_INSTANCE[key]) {
    if (op === 'invokespecial' && key === 'java/awt/Component.handleEvent:(Ljava/awt/Event;)Z') {
      return [`(rt.Applet.prototype.handleEvent.call(${recv}, ${args.join(', ')}) ? 1 : 0)`, 'Z'];
    }
    const call = `${recv}.${JDK_DIRECT_INSTANCE[key]}(${args.join(', ')})`;
    return ret === 'Z' ? [`(${call} ? 1 : 0)`, 'Z'] : [call, ret];
  }
  if (key === 'java/net/URL.openConnection:()Ljava/net/URLConnection;') return [`rt.openConnection(${recv})`, ret];
  if (key === 'java/lang/Thread.sleep:(J)V') return [`await rt.sleep(${args[0]})`, 'V'];
  if (key === 'java/lang/System.currentTimeMillis:()J') return ['Date.now()', 'J'];
  if (key === 'java/lang/System.exit:(I)V') return [`rt.systemExit(${args[0]})`, 'V'];
  if (key === 'java/lang/Integer.valueOf:(Ljava/lang/String;)Ljava/lang/Integer;') return [`rt.intValueOf(${args[0]})`, ret];
  if (key === 'java/lang/String.concat:(Ljava/lang/String;)Ljava/lang/String;') return [`rt.strConcat(${recv}, ${args[0]})`, ret];
  if (key === 'java/lang/String.equals:(Ljava/lang/Object;)Z') return [`(rt.strEquals(${recv}, ${args[0]}) ? 1 : 0)`, 'Z'];
  if (key === 'java/lang/String.indexOf:(Ljava/lang/String;)I') return [`rt.strIndexOf(${recv}, ${args[0]})`, 'I'];
  if (key === 'java/lang/String.length:()I') return [`rt.strLength(${recv})`, 'I'];
  if (key === 'java/lang/String.substring:(II)Ljava/lang/String;') return [`rt.strSubstring(${recv}, ${args[0]}, ${args[1]})`, ret];
  if (key === 'java/lang/String.toCharArray:()[C') return [`rt.strToCharArray(${recv})`, ret];
  if (key === 'java/lang/String.valueOf:(C)Ljava/lang/String;') return [`String.fromCharCode(${args[0]})`, ret];
  if (key === 'java/lang/String.valueOf:(I)Ljava/lang/String;') return [`String(${args[0]})`, ret];
  if (key === 'java/lang/String.valueOf:(Ljava/lang/Object;)Ljava/lang/String;') return [`rt.strValueOfObj(${args[0]})`, ret];
  if (key === 'java/lang/Math.abs:(I)I') return [`(Math.abs(${args[0]}) | 0)`, 'I'];
  if (key === 'java/lang/Math.abs:(D)D') return [`Math.abs(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.atan:(D)D') return [`Math.atan(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.cos:(D)D') return [`Math.cos(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.sin:(D)D') return [`Math.sin(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.sqrt:(D)D') return [`Math.sqrt(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.floor:(D)D') return [`Math.floor(${args[0]})`, 'D'];
  if (key === 'java/lang/Math.pow:(DD)D') return [`Math.pow(${args[0]}, ${args[1]})`, 'D'];

  throw new Error(`Unmapped JDK method: ${key}`);
}

function computeAsyncMethods(classes) {
  const callers = new Map();
  const asyncSet = new Set();
  const parsedMap = new Map();

  for (const [cname, cf] of classes) {
    for (const m of cf.methods) {
      if (!m.attrs.Code) continue;
      const mid = `${cname}|${m.name}|${m.desc}`;
      const parsed = cf.parseCode(m.attrs.Code);
      parsedMap.set(mid, parsed);
      for (const [, op, arg] of parsed.insns) {
        if (op === 'invokevirtual' || op === 'invokespecial' || op === 'invokestatic' || op === 'invokeinterface') {
          const [ocls, oname, odesc] = cf.cpRef(arg);
          if (ocls === 'java/lang/Thread' && oname === 'sleep') {
            asyncSet.add(mid);
          } else if (classes.has(ocls)) {
            const target = `${ocls}|${oname}|${odesc}`;
            if (!callers.has(target)) callers.set(target, new Set());
            callers.get(target).add(mid);
          }
        }
      }
    }
  }

  const queue = Array.from(asyncSet);
  while (queue.length > 0) {
    const cur = queue.pop();
    const cs = callers.get(cur);
    if (!cs) continue;
    for (const caller of cs) {
      if (!asyncSet.has(caller)) {
        asyncSet.add(caller);
        queue.push(caller);
      }
    }
  }
  return { asyncSet, parsedMap };
}

function compileMethod(cf, m, userClasses, asyncSet, parsed) {
  const isStatic = Boolean(m.acc & 0x0008);
  const mname = mangleMethod(m.name, m.desc);
  const [argTypes] = parseMethodDesc(m.desc);
  const mid = `${cf.name}|${m.name}|${m.desc}`;
  const isAsync = asyncSet.has(mid);

  const paramNames = [];
  const localInit = [];
  let slot = 0;
  if (!isStatic) {
    localInit.push('let l0=this;');
    slot = 1;
  }
  for (let i = 0; i < argTypes.length; i++) {
    const p = `p${i}`;
    paramNames.push(p);
    localInit.push(`let l${slot}=${p};`);
    slot += isCat2(argTypes[i]) ? 2 : 1;
  }
  for (let s = slot; s < parsed.maxLocals; s++) {
    localInit.push(`let l${s}=0;`);
  }

  const targets = new Set([0]);
  for (const [, , h] of parsed.excs) targets.add(h);
  for (const [, op, arg] of parsed.insns) {
    if (op.startsWith('if') || op === 'goto' || op === 'goto_w') {
      targets.add(arg);
    } else if (op === 'tableswitch' || op === 'lookupswitch') {
      targets.add(arg[0]);
      for (const [, t] of arg[1]) targets.add(t);
    }
  }

  const hasExcs = parsed.excs.length > 0;
  const hasJumps = targets.size > 1;
  const out = [];
  out.push(`${isStatic ? 'static ' : ''}${isAsync ? 'async ' : ''}${mname}(${paramNames.join(',')}){`);
  out.push(localInit.join(''));
  out.push('const S=[];let a,b,c,d,v;');
  if (hasJumps || hasExcs) {
    out.push('let pc=0;loop:while(true){');
    if (hasExcs) out.push('try{');
    out.push('switch(pc){');
  }

  for (const [pc, op, arg] of parsed.insns) {
    if ((hasJumps || hasExcs) && targets.has(pc)) {
      out.push(`case ${pc}:`);
    }
    if (hasExcs && (op.startsWith('invoke') || op === 'idiv' || op === 'irem')) {
      out.push(`pc=${pc};`);
    }

    switch (op) {
      case 'nop': break;
      case 'aconst_null': out.push('S.push(null);'); break;
      case 'iconst_m1': out.push('S.push(-1);'); break;
      case 'iconst_0': case 'iconst_1': case 'iconst_2': case 'iconst_3': case 'iconst_4': case 'iconst_5':
        out.push(`S.push(${op[7]});`); break;
      case 'lconst_0': case 'dconst_0': out.push('S.push(0,0);'); break;
      case 'lconst_1': case 'dconst_1': out.push('S.push(1,0);'); break;
      case 'fconst_0': out.push('S.push(0);'); break;
      case 'fconst_1': out.push('S.push(1);'); break;
      case 'fconst_2': out.push('S.push(2);'); break;
      case 'bipush': case 'sipush': out.push(`S.push(${arg});`); break;
      case 'ldc': case 'ldc_w': {
        const [tag, val] = cf.cp[arg];
        if (tag === 'Integer' || tag === 'Float') out.push(`S.push(${val});`);
        else if (tag === 'String') out.push(`S.push(${JSON.stringify(cf.cp[val][1])});`);
        else throw new Error(`Unsupported ldc tag ${tag}`);
        break;
      }
      case 'ldc2_w': {
        const [, val] = cf.cp[arg];
        out.push(`S.push(${val},0);`);
        break;
      }
      case 'iload': case 'fload': case 'aload': out.push(`S.push(l${arg});`); break;
      case 'lload': case 'dload': out.push(`S.push(l${arg},0);`); break;
      case 'iload_0': case 'iload_1': case 'iload_2': case 'iload_3':
      case 'fload_0': case 'fload_1': case 'fload_2': case 'fload_3':
      case 'aload_0': case 'aload_1': case 'aload_2': case 'aload_3':
        out.push(`S.push(l${op[6]});`); break;
      case 'lload_0': case 'lload_1': case 'lload_2': case 'lload_3':
      case 'dload_0': case 'dload_1': case 'dload_2': case 'dload_3':
        out.push(`S.push(l${op[6]},0);`); break;
      case 'iaload': case 'faload': case 'aaload': case 'caload': case 'saload':
        out.push('b=S.pop();a=S.pop();S.push(a[b]);'); break;
      case 'baload':
        out.push("b=S.pop();a=S.pop();v=a[b];S.push(typeof v==='boolean'?(v?1:0):v);"); break;
      case 'laload': case 'daload':
        out.push('b=S.pop();a=S.pop();S.push(a[b],0);'); break;
      case 'istore': case 'fstore': case 'astore': out.push(`l${arg}=S.pop();`); break;
      case 'lstore': case 'dstore': out.push(`S.pop();l${arg}=S.pop();`); break;
      case 'istore_0': case 'istore_1': case 'istore_2': case 'istore_3':
      case 'fstore_0': case 'fstore_1': case 'fstore_2': case 'fstore_3':
      case 'astore_0': case 'astore_1': case 'astore_2': case 'astore_3':
        out.push(`l${op[7]}=S.pop();`); break;
      case 'lstore_0': case 'lstore_1': case 'lstore_2': case 'lstore_3':
      case 'dstore_0': case 'dstore_1': case 'dstore_2': case 'dstore_3':
        out.push(`S.pop();l${op[7]}=S.pop();`); break;
      case 'iastore': case 'fastore': case 'aastore': case 'bastore': case 'castore': case 'sastore':
        out.push('c=S.pop();b=S.pop();a=S.pop();a[b]=c;'); break;
      case 'lastore': case 'dastore':
        out.push('S.pop();c=S.pop();b=S.pop();a=S.pop();a[b]=c;'); break;
      case 'pop': out.push('S.pop();'); break;
      case 'pop2': out.push('S.pop();S.pop();'); break;
      case 'dup': out.push('S.push(S[S.length-1]);'); break;
      case 'dup_x1': out.push('a=S.pop();b=S.pop();S.push(a,b,a);'); break;
      case 'dup_x2': out.push('a=S.pop();b=S.pop();c=S.pop();S.push(a,c,b,a);'); break;
      case 'dup2': out.push('a=S[S.length-1];b=S[S.length-2];S.push(b,a);'); break;
      case 'dup2_x1': out.push('a=S.pop();b=S.pop();c=S.pop();S.push(b,a,c,b,a);'); break;
      case 'dup2_x2': out.push('a=S.pop();b=S.pop();c=S.pop();d=S.pop();S.push(b,a,d,c,b,a);'); break;
      case 'swap': out.push('a=S.pop();b=S.pop();S.push(a,b);'); break;
      case 'iadd': out.push('b=S.pop();a=S.pop();S.push((a+b)|0);'); break;
      case 'isub': out.push('b=S.pop();a=S.pop();S.push((a-b)|0);'); break;
      case 'imul': out.push('b=S.pop();a=S.pop();S.push(Math.imul(a,b));'); break;
      case 'idiv': out.push('b=S.pop();a=S.pop();S.push(rt.idiv(a,b));'); break;
      case 'irem': out.push('b=S.pop();a=S.pop();S.push(rt.irem(a,b));'); break;
      case 'ineg': out.push('S.push((-S.pop())|0);'); break;
      case 'ishl': out.push('b=S.pop();a=S.pop();S.push(a<<(b&31));'); break;
      case 'ishr': out.push('b=S.pop();a=S.pop();S.push(a>>(b&31));'); break;
      case 'iushr': out.push('b=S.pop();a=S.pop();S.push((a>>>(b&31))|0);'); break;
      case 'iand': out.push('b=S.pop();a=S.pop();S.push(a&b);'); break;
      case 'ior': out.push('b=S.pop();a=S.pop();S.push(a|b);'); break;
      case 'ixor': out.push('b=S.pop();a=S.pop();S.push(a^b);'); break;
      case 'iinc': out.push(`l${arg[0]}=(l${arg[0]}+${arg[1]})|0;`); break;
      case 'fadd': out.push('b=S.pop();a=S.pop();S.push(Math.fround(a+b));'); break;
      case 'fsub': out.push('b=S.pop();a=S.pop();S.push(Math.fround(a-b));'); break;
      case 'fmul': out.push('b=S.pop();a=S.pop();S.push(Math.fround(a*b));'); break;
      case 'fdiv': out.push('b=S.pop();a=S.pop();S.push(Math.fround(a/b));'); break;
      case 'frem': out.push('b=S.pop();a=S.pop();S.push(Math.fround(a%b));'); break;
      case 'fneg': out.push('S.push(-S.pop());'); break;
      case 'dadd': case 'ladd': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a+b,0);'); break;
      case 'dsub': case 'lsub': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a-b,0);'); break;
      case 'dmul': case 'lmul': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a*b,0);'); break;
      case 'ddiv': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a/b,0);'); break;
      case 'ldiv': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(Math.trunc(a/b),0);'); break;
      case 'drem': case 'lrem': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a%b,0);'); break;
      case 'dneg': case 'lneg': out.push('S.pop();S.push(-S.pop(),0);'); break;
      case 'i2l': case 'i2d': case 'f2d': out.push('S.push(S.pop(),0);'); break;
      case 'f2l': out.push('S.push(Math.trunc(S.pop()),0);'); break;
      case 'i2f': out.push('S.push(Math.fround(S.pop()));'); break;
      case 'l2i': case 'd2i': out.push('S.pop();S.push(rt.toInt(S.pop()));'); break;
      case 'f2i': out.push('S.push(rt.toInt(S.pop()));'); break;
      case 'l2f': case 'd2f': out.push('S.pop();S.push(Math.fround(S.pop()));'); break;
      case 'l2d': break;
      case 'd2l': out.push('S.pop();S.push(Math.trunc(S.pop()),0);'); break;
      case 'i2b': out.push('S.push((S.pop()<<24)>>24);'); break;
      case 'i2c': out.push('S.push(S.pop()&0xFFFF);'); break;
      case 'i2s': out.push('S.push((S.pop()<<16)>>16);'); break;
      case 'lcmp': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a>b?1:a<b?-1:0);'); break;
      case 'fcmpl': out.push('b=S.pop();a=S.pop();S.push(a>b?1:a<b?-1:a===b?0:-1);'); break;
      case 'fcmpg': out.push('b=S.pop();a=S.pop();S.push(a>b?1:a<b?-1:a===b?0:1);'); break;
      case 'dcmpl': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a>b?1:a<b?-1:a===b?0:-1);'); break;
      case 'dcmpg': out.push('S.pop();b=S.pop();S.pop();a=S.pop();S.push(a>b?1:a<b?-1:a===b?0:1);'); break;
      case 'ifeq': out.push(`if((S.pop()|0)===0){pc=${arg};continue loop;}`); break;
      case 'ifne': out.push(`if((S.pop()|0)!==0){pc=${arg};continue loop;}`); break;
      case 'iflt': out.push(`if((S.pop()|0)<0){pc=${arg};continue loop;}`); break;
      case 'ifge': out.push(`if((S.pop()|0)>=0){pc=${arg};continue loop;}`); break;
      case 'ifgt': out.push(`if((S.pop()|0)>0){pc=${arg};continue loop;}`); break;
      case 'ifle': out.push(`if((S.pop()|0)<=0){pc=${arg};continue loop;}`); break;
      case 'if_icmpeq': out.push(`b=S.pop();a=S.pop();if((a|0)===(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_icmpne': out.push(`b=S.pop();a=S.pop();if((a|0)!==(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_icmplt': out.push(`b=S.pop();a=S.pop();if((a|0)<(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_icmpge': out.push(`b=S.pop();a=S.pop();if((a|0)>=(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_icmpgt': out.push(`b=S.pop();a=S.pop();if((a|0)>(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_icmple': out.push(`b=S.pop();a=S.pop();if((a|0)<=(b|0)){pc=${arg};continue loop;}`); break;
      case 'if_acmpeq': out.push(`b=S.pop();a=S.pop();if(a===b){pc=${arg};continue loop;}`); break;
      case 'if_acmpne': out.push(`b=S.pop();a=S.pop();if(a!==b){pc=${arg};continue loop;}`); break;
      case 'ifnull': out.push(`if(S.pop()==null){pc=${arg};continue loop;}`); break;
      case 'ifnonnull': out.push(`if(S.pop()!=null){pc=${arg};continue loop;}`); break;
      case 'goto': case 'goto_w': out.push(`pc=${arg};continue loop;`); break;
      case 'tableswitch': case 'lookupswitch': {
        out.push('switch(S.pop()|0){');
        for (const [k, t] of arg[1]) out.push(`case ${k}:pc=${t};continue loop;`);
        out.push(`default:pc=${arg[0]};continue loop;}`);
        break;
      }
      case 'return': out.push('return;'); break;
      case 'ireturn': case 'freturn': case 'areturn': out.push('return S.pop();'); break;
      case 'lreturn': case 'dreturn': out.push('S.pop();return S.pop();'); break;
      case 'getstatic': {
        const [ocls, oname, odesc] = cf.cpRef(arg);
        let expr;
        if (userClasses.has(ocls)) expr = `Cls_${ocls}.f_${oname}`;
        else if (ocls === 'java/awt/Color') expr = `rt.Color.${oname}`;
        else if (ocls === 'java/lang/System' && oname === 'out') expr = 'rt';
        else throw new Error(`Unmapped JDK getstatic: ${ocls}.${oname}`);
        out.push(isCat2(odesc) ? `S.push(${expr},0);` : `S.push(${expr});`);
        break;
      }
      case 'putstatic': {
        const [ocls, oname, odesc] = cf.cpRef(arg);
        out.push(isCat2(odesc) ? `S.pop();Cls_${ocls}.f_${oname}=S.pop();` : `Cls_${ocls}.f_${oname}=S.pop();`);
        break;
      }
      case 'getfield': {
        const [ocls, oname, odesc] = cf.cpRef(arg);
        const fname = userClasses.has(ocls) ? `f_${oname}` : oname;
        out.push(isCat2(odesc) ? `S.push(S.pop().${fname},0);` : `S.push(S.pop().${fname});`);
        break;
      }
      case 'putfield': {
        const [ocls, oname, odesc] = cf.cpRef(arg);
        const fname = userClasses.has(ocls) ? `f_${oname}` : oname;
        out.push(isCat2(odesc) ? `S.pop();b=S.pop();a=S.pop();a.${fname}=b;` : `b=S.pop();a=S.pop();a.${fname}=b;`);
        break;
      }
      case 'invokevirtual': case 'invokespecial': case 'invokestatic': case 'invokeinterface': {
        const [ocls, oname, odesc] = cf.cpRef(arg);
        const [aTypes, rType] = parseMethodDesc(odesc);
        const argVars = [];
        const popLines = [];
        for (let ai = aTypes.length - 1; ai >= 0; ai--) {
          const av = `_a${ai}`;
          argVars.unshift(av);
          popLines.push(isCat2(aTypes[ai]) ? `S.pop();const ${av}=S.pop();` : `const ${av}=S.pop();`);
        }
        let recvExpr = null;
        if (op !== 'invokestatic') {
          popLines.push('const _obj=S.pop();');
          recvExpr = '_obj';
        }
        if (userClasses.has(ocls)) {
          const targetM = mangleMethod(oname, odesc);
          const aw = asyncSet.has(`${ocls}|${oname}|${odesc}`) ? 'await ' : '';
          const call = op === 'invokestatic'
            ? `${aw}Cls_${ocls}.${targetM}(${argVars.join(',')})`
            : `${aw}${recvExpr}.${targetM}(${argVars.join(',')})`;
          if (rType === 'V') out.push(`{${popLines.join('')}${call};}`);
          else if (isCat2(rType)) out.push(`{${popLines.join('')}S.push(${call},0);}`);
          else out.push(`{${popLines.join('')}S.push(${call});}`);
        } else {
          const [call, rtRet] = emitJdkCall(op, ocls, oname, odesc, recvExpr, argVars);
          if (rtRet === 'V') out.push(`{${popLines.join('')}${call ? call + ';' : ''}}`);
          else if (isCat2(rtRet)) out.push(`{${popLines.join('')}S.push(${call},0);}`);
          else out.push(`{${popLines.join('')}S.push(${call});}`);
        }
        break;
      }
      case 'new': {
        const tcls = cf.cpClass(arg);
        if (userClasses.has(tcls)) {
          out.push(`S.push(new Cls_${tcls}(rt));`);
        } else if (JDK_NEW_MAP[tcls]) {
          out.push(`S.push(${JDK_NEW_MAP[tcls]});`);
        } else {
          throw new Error(`Unmapped JDK new: ${tcls}`);
        }
        break;
      }
      case 'newarray': out.push('S.push(new Array(S.pop()|0).fill(0));'); break;
      case 'anewarray': out.push('S.push(new Array(S.pop()|0).fill(null));'); break;
      case 'multianewarray': {
        const [cidx, dims] = arg;
        const elem = cf.cpClass(cidx).replace(/^\[+/, '');
        out.push(`{const _d=new Array(${dims});for(let _i=${dims - 1};_i>=0;_i--)_d[_i]=S.pop()|0;S.push(rt.multiArray(_d,${JSON.stringify(elem)}));}`);
        break;
      }
      case 'arraylength': out.push('S.push(S.pop().length);'); break;
      default:
        throw new Error(`Unsupported opcode: ${op} at ${cf.name}.${m.name}:${pc}`);
    }
  }

  if (hasJumps || hasExcs) {
    out.push('}');
    if (hasExcs) {
      out.push('}catch(_e){if(_e instanceof rt.AppletStopError)throw _e;');
      for (const [s, e, h] of parsed.excs) {
        out.push(`if(pc>=${s}&&pc<${e}){S.length=0;S.push(_e);pc=${h};continue loop;}`);
      }
      out.push('throw _e;}');
    }
    out.push('break;}');
  }
  out.push('}');
  return out.join('\n');
}

function compileJarClasses(classes) {
  const userClasses = new Set(classes.keys());
  const { asyncSet, parsedMap } = computeAsyncMethods(classes);
  const lines = [];
  const clinitCalls = [];

  for (const cname of Array.from(classes.keys()).sort()) {
    const cf = classes.get(cname);
    const isApplet = cf.superName === 'java/applet/Applet';
    lines.push(`class Cls_${cname}${isApplet ? ' extends rt.Applet' : ''} {`);
    lines.push('constructor(rtArg){');
    if (isApplet) lines.push('super(rtArg||rt);');
    for (const f of cf.fields) {
      if (!(f.acc & 0x0008)) {
        let val = defaultJsVal(f.desc);
        if (f.attrs.ConstantValue) {
          const dv = new DataView(f.attrs.ConstantValue.buffer, f.attrs.ConstantValue.byteOffset, 2);
          const [tag, cval] = cf.cp[dv.getUint16(0, false)];
          val = tag === 'String' ? JSON.stringify(cf.cp[cval][1]) : String(cval);
        }
        lines.push(`this.f_${f.name}=${val};`);
      }
    }
    lines.push('}');

    for (const m of cf.methods) {
      if (!m.attrs.Code) continue;
      const mid = `${cname}|${m.name}|${m.desc}`;
      lines.push(compileMethod(cf, m, userClasses, asyncSet, parsedMap.get(mid)));
      if (m.name === '<clinit>') clinitCalls.push(`Cls_${cname}.$clinit();`);
    }

    if (cname === 'BASE') {
      const aliases = [
        ['$init', 'init', '()V'],
        ['$start', 'start', '()V'],
        ['$stop', 'stop', '()V'],
        ['$update', 'update', '(Ljava/awt/Graphics;)V'],
        ['$handleEvent', 'handleEvent', '(Ljava/awt/Event;)Z'],
        ['$keyDown', 'keyDown', '(Ljava/awt/Event;I)Z'],
        ['$keyUp', 'keyUp', '(Ljava/awt/Event;I)Z'],
        ['$run', 'run', '()V'],
      ];
      for (const [alias, jname, jdesc] of aliases) {
        lines.push(`${alias}(...a){return this.${mangleMethod(jname, jdesc)}(...a);}`);
      }
    }
    lines.push('}');

    for (const f of cf.fields) {
      if (f.acc & 0x0008) {
        let val = defaultJsVal(f.desc);
        if (f.attrs.ConstantValue) {
          const dv = new DataView(f.attrs.ConstantValue.buffer, f.attrs.ConstantValue.byteOffset, 2);
          const [tag, cval] = cf.cp[dv.getUint16(0, false)];
          val = tag === 'String' ? JSON.stringify(cf.cp[cval][1]) : String(cval);
        }
        lines.push(`Cls_${cname}.f_${f.name}=${val};`);
      }
    }
  }

  lines.push(...clinitCalls);
  lines.push('return { BASE: Cls_BASE, createApplet(){ const app = new Cls_BASE(rt); app.init__V(); return app; } };');

  const source = lines.join('\n');
  return new Function('rt', source);
}

// --- 4. Public Entry Point: fetch unmodified .jar and JIT compile in memory ---
export async function loadJarApplet(jarUrl, onStage) {
  const t0 = performance.now();
  if (onStage) onStage('JAR ファイルをダウンロード中...', 20);
  const resp = await fetch(jarUrl);
  if (!resp.ok) throw new Error(`Failed to fetch JAR: ${jarUrl} (HTTP ${resp.status})`);
  const ab = await resp.arrayBuffer();

  if (onStage) onStage('JAR をメモリ上で展開中...', 50);
  const entries = await unzipJar(ab);

  const classes = new Map();
  const images = new Map(); // filename -> Uint8Array
  const sounds = new Map(); // filename (.au) -> Uint8Array

  for (const [path, data] of entries) {
    const lower = path.toLowerCase();
    const base = path.split('/').pop();
    if (lower.endsWith('.class')) {
      const cf = new ClassFile(data);
      classes.set(cf.name, cf);
    } else if (lower.endsWith('.gif') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) {
      images.set(base, data);
    } else if (lower.endsWith('.au')) {
      sounds.set(base, data);
    }
  }

  if (onStage) onStage('バイトコードをメモリ上でコンパイル中...', 75);
  const createGame = compileJarClasses(classes);
  const elapsedMs = Math.round(performance.now() - t0);

  return {
    createGame,
    images,
    sounds,
    stats: {
      jarBytes: ab.byteLength,
      classCount: classes.size,
      imageCount: images.size,
      soundCount: sounds.size,
      loadMs: elapsedMs,
    },
  };
}
