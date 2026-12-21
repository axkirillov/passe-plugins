import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { tasksDir } from "./paths.js";
import { taskDir } from "./task.js";
function file(task) {
    return join(taskDir(task), "priority");
}
export function marked(task) {
    try {
        statSync(file(task));
        return true;
    }
    catch {
        return false;
    }
}
export async function markedLater(task) {
    try {
        await stat(file(task));
        return true;
    }
    catch {
        return false;
    }
}
export function mark(task, on) {
    const path = file(task);
    if (!on) {
        try {
            rmSync(path);
        }
        catch {
        }
        return false;
    }
    const dir = taskDir(task);
    mkdirSync(dir, { recursive: true });
    try {
        writeFileSync(join(dir, "task"), task + "\n");
    }
    catch { }
    writeFileSync(path, "");
    return true;
}
export function flip(task) {
    return mark(task, !marked(task));
}
export function all() {
    let names;
    try {
        names = readdirSync(tasksDir());
    }
    catch {
        return [];
    }
    const out = [];
    for (const name of names) {
        const dir = join(tasksDir(), name);
        try {
            statSync(join(dir, "priority"));
            out.push(readFileSync(join(dir, "task"), "utf8").trim());
        }
        catch {
        }
    }
    return out.filter(Boolean).sort();
}
