import { statSync, utimesSync } from "node:fs";
import { stat } from "node:fs/promises";
export const staleMs = 10_000;
export const beatMs = 2_000;
let awakeSince = Date.now();
let lastSeen = Date.now();
export function keepingTime(now = Date.now()) {
    if (now - lastSeen >= staleMs)
        awakeSince = now;
    lastSeen = now;
    return awakeSince;
}
const watch = setInterval(() => keepingTime(), beatMs);
watch.unref();
export function fresh(mtimeMs, now = Date.now(), awake = keepingTime(now)) {
    if (now - mtimeMs < staleMs)
        return true;
    return now - awake < staleMs;
}
function running(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err) {
        return err.code === "EPERM";
    }
}
export function alive(file, pid) {
    if (pid === process.pid)
        return true;
    if (!running(pid))
        return false;
    try {
        return fresh(statSync(file).mtimeMs);
    }
    catch {
        return false;
    }
}
export async function aliveLater(file, pid) {
    if (pid === process.pid)
        return true;
    if (!running(pid))
        return false;
    try {
        return fresh((await stat(file)).mtimeMs);
    }
    catch {
        return false;
    }
}
export function heartbeat(file) {
    const beat = setInterval(() => touch(file), beatMs);
    beat.unref();
    return () => clearInterval(beat);
}
export function touch(file) {
    const now = new Date();
    try {
        utimesSync(file, now, now);
    }
    catch { }
}
