import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { alive, heartbeat, touch } from "./live.js";
import { closedFile, windowFile } from "./paths.js";
export function holdScreen() {
    const file = windowFile();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: process.pid, since: Date.now() }) + "\n");
    const stop = heartbeat(file);
    let released = false;
    return () => {
        if (released)
            return;
        released = true;
        stop();
        try {
            rmSync(file);
        }
        catch { }
    };
}
export function stillHere() {
    touch(windowFile());
}
export function screenHeld() {
    const file = windowFile();
    let pid;
    try {
        pid = JSON.parse(readFileSync(file, "utf8")).pid;
    }
    catch {
        return false;
    }
    return typeof pid === "number" && alive(file, pid);
}
export function noteClosed(url) {
    const file = closedFile();
    try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ at: Date.now(), url: url ?? undefined }) + "\n");
    }
    catch { }
}
export function lastClose() {
    try {
        const { at, url } = JSON.parse(readFileSync(closedFile(), "utf8"));
        if (typeof at !== "number")
            return { at: 0 };
        return typeof url === "string" ? { at, url } : { at };
    }
    catch {
        return { at: 0 };
    }
}
