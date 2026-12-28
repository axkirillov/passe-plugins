import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { scope, tokens, type Client, type Fetch } from "./google.ts";

const loginWithin = 5 * 60_000;

export function loginPage(clientId: string, redirect: string, state: string, verifier: string): string {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: "code", scope, state,
    access_type: "offline", prompt: "consent",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  })}`;
}

function openInBrowser(url: string): void {
  const browser = spawn(process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [url], { stdio: "ignore", detached: true });
  browser.on("error", () => {});
  browser.unref();
}

export async function login(client: Client, io: Fetch = fetch, visit: (url: string) => void = openInBrowser): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const server = createServer();
  await new Promise<void>((ready, failed) => { server.once("error", failed); server.listen(0, "127.0.0.1", ready); });
  const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const code = await new Promise<string>((done, failed) => {
      timer = setTimeout(() => failed(new Error("nobody signed in within five minutes.")), loginWithin);
      server.on("request", (request, response) => {
        const asked = new URL(request.url ?? "/", redirect).searchParams;
        if (asked.get("state") !== state) { response.writeHead(404).end(); return; }
        const given = asked.get("code");
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" });
        response.end(given ? "Signed in. You can close this tab." : "Google did not grant access. You can close this tab.");
        if (given) done(given);
        else failed(new Error(`Google did not grant access: ${asked.get("error") ?? "no reason given"}.`));
      });
      visit(loginPage(client.clientId, redirect, state, verifier));
    });
    const granted = await tokens({
      grant_type: "authorization_code", client_id: client.clientId, client_secret: client.clientSecret,
      code, code_verifier: verifier, redirect_uri: redirect,
    }, io);
    if (typeof granted.refresh_token !== "string") throw new Error("Google returned no lasting login.");
    return granted.refresh_token;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}
