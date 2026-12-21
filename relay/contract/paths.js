import { homedir } from "node:os";
import { dirname, join } from "node:path";
export function relayHome() {
    const q = process.env.RELAY_QUEUE_DIR;
    return q ? dirname(q) : join(homedir(), ".relay");
}
export function rehearsing() {
    return Boolean(process.env.RELAY_QUEUE_DIR);
}
export function queueDir() {
    return process.env.RELAY_QUEUE_DIR || join(relayHome(), "queue");
}
export function windowFile() {
    return join(relayHome(), "window.json");
}
export function closedFile() {
    return join(relayHome(), "closed");
}
export function tasksDir() {
    return join(relayHome(), "tasks");
}
export function filledFile() {
    return join(relayHome(), "tasks.filled");
}
