import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";

const limit = 64 * 1024 * 1024;

function frame(opcode: number, data: Buffer) {
  const size = data.length;
  if (size > limit) throw new Error("Codex terminal message too large.");
  const header = Buffer.alloc(size < 126 ? 2 : size <= 65535 ? 4 : 10);
  header[0] = 128 | opcode;
  header[1] = size < 126 ? size : size <= 65535 ? 126 : 127;
  if (header.length === 4) header.writeUInt16BE(size, 2);
  if (header.length === 10) header.writeBigUInt64BE(BigInt(size), 2);
  return Buffer.concat([header, data]);
}

async function receive(socket: Duplex, onMessage: (request: any) => void) {
  const stream = socket.iterator({ destroyOnReturn: false });
  let buffer = Buffer.alloc(0);
  async function take(size: number) {
    if (buffer.length >= size) {
      const result = buffer.subarray(0, size);
      buffer = buffer.subarray(size);
      return result;
    }
    const result = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      if (!buffer.length) {
        const chunk = await stream.next();
        if (chunk.done) throw new Error("Disconnected");
        buffer = chunk.value;
      }
      const n = buffer.copy(result, offset);
      buffer = buffer.subarray(n);
      offset += n;
    }
    return result;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: Buffer[] = [];
  let length = 0;
  while (!socket.destroyed) {
    const header = await take(2);
    const opcode = header[0]! & 15;
    const final = !!(header[0]! & 128);
    if ((header[0]! & 112) || !(header[1]! & 128)) break;
    let size = header[1]! & 127;
    if (size === 126) size = (await take(2)).readUInt16BE();
    else if (size === 127) size = Number((await take(8)).readBigUInt64BE());
    if (size > limit || (opcode >= 8 && (!final || size > 125))) break;
    const mask = await take(4);
    const data = await take(size);
    for (let i = 0; i < size; i++) data[i] ^= mask[i % 4]!;
    if (opcode === 8) { socket.end(frame(8, data)); return; }
    if (opcode === 9) { socket.write(frame(10, data)); continue; }
    if (opcode === 10) continue;
    if (opcode !== (parts.length ? 0 : 1) || (length += size) > limit || parts.length >= 4096) break;
    parts.push(data);
    if (final) {
      onMessage(JSON.parse(decoder.decode(Buffer.concat(parts, length))));
      parts.length = length = 0;
    }
  }
  throw new Error("Invalid terminal frame");
}

export async function terminalSocket(onMessage: (request: any) => void, disconnected: () => void) {
  const dir = mkdtempSync("/tmp/passe-codex-");
  const path = join(dir, "ui");
  const listener = createServer((_, response) => response.writeHead(400).end());
  let peer: Duplex | undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    peer?.destroy();
    if (listener.listening) listener.close();
    listener.closeAllConnections();
    try { rmdirSync(dir); } catch {}
  }
  function send(value: unknown) {
    if (closed || !peer) return;
    if (peer.writableLength > limit) return peer.destroy();
    peer.write(frame(1, Buffer.from(JSON.stringify(value))));
  }
  listener.on("upgrade", (request, socket, head) => {
    const key = request.headers["sec-websocket-key"];
    if (peer || closed || !key || request.headers.upgrade?.toLowerCase() !== "websocket" ||
        request.headers["sec-websocket-version"] !== "13") return socket.destroy();
    peer = socket;
    listener.close();
    socket.on("error", () => socket.destroy());
    socket.once("close", () => { if (!closed) disconnected(); });
    const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
    if (head.length) socket.unshift(head);
    void receive(socket, onMessage).catch(() => socket.destroy());
  });
  try {
    listener.listen(path);
    await once(listener, "listening");
    return { address: "unix://" + path, send, close };
  } catch (error) {
    close();
    throw error;
  }
}
