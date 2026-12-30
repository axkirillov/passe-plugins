import type { MergeQueue, QueuedMerge } from "./queue.ts";

type PanelApi = {
  count(n: number): void;
  hide(hidden: boolean): void;
  style(css: string): void;
  send(message: unknown): Promise<unknown>;
  onMessage(handler: (message: unknown) => void): () => void;
  openUrl(url: string): void;
};

const css = `
.merge-queue { padding-top: 10px; }
.merge-queue-repos { padding: 0 var(--gutter) 6px; }
.merge-queue-repos button { overflow-wrap: anywhere; }
.merge-queue-repos .n { margin-left: 4px; font-weight: 400; }
.merge-queue .trouble { margin: 0 var(--gutter) 8px; }
.merge-queue .what { display: block; width: 100%; padding: 0; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; white-space: normal; overflow-wrap: anywhere; }
.merge-queue-about { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 11px; }
.merge-queue-about .ref { padding: 0; border: 0; background: none; font: inherit; }
`;

export function ageOf(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function byRepo(merges: QueuedMerge[]): [string, QueuedMerge[]][] {
  const groups = new Map<string, QueuedMerge[]>();
  for (const merge of [...merges].sort((a, b) => a.at - b.at)) groups.set(merge.repo, [...groups.get(merge.repo) ?? [], merge]);
  return [...groups];
}

export function pickRepo(picked: ReadonlySet<string>, repo: string, add: boolean): Set<string> {
  if (!add) return picked.size === 1 && picked.has(repo) ? new Set() : new Set([repo]);
  const next = new Set(picked);
  if (!next.delete(repo)) next.add(repo);
  return next;
}

export function stillWaiting(picked: ReadonlySet<string>, merges: QueuedMerge[]): Set<string> {
  return new Set(merges.map(merge => merge.repo).filter(repo => picked.has(repo)));
}

export const shownMerges = (merges: QueuedMerge[], picked: ReadonlySet<string>) => picked.size ? merges.filter(merge => picked.has(merge.repo)) : merges;

export const hidesTab = (queue: MergeQueue) => !queue.merges.length;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function mount(element: HTMLElement, api: PanelApi): () => void {
  api.style(css);
  api.hide(true);
  element.classList.add("merge-queue");
  const trouble = make("div", "trouble");
  trouble.setAttribute("role", "alert");
  trouble.toggleAttribute("data-hidden", true);
  const list = make("div", "merge-queue-list");
  const repos = make("div", "merge-queue-repos tabs");
  repos.setAttribute("role", "group");
  repos.setAttribute("aria-label", "Repositories");
  element.replaceChildren(repos, trouble, list);
  let picked = new Set<string>();
  let queue: MergeQueue = { merges: [] };

  function say(why: string) {
    trouble.textContent = why;
    trouble.toggleAttribute("data-hidden", !why);
  }

  async function ask(message: unknown, failed: string) {
    say("");
    try {
      const answer = await api.send(message) as { ok: boolean; why?: string };
      if (!answer.ok) say(answer.why ?? `${failed}.`);
    } catch (error) {
      say(`${failed}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function reference(text: string, url?: string): HTMLElement {
    if (!url) return make("span", "ref", text);
    const link = make("button", "ref link", text);
    link.type = "button";
    link.addEventListener("click", () => api.openUrl(url));
    return link;
  }

  function rowOf(merge: QueuedMerge): HTMLElement {
    const row = make("div", "row");
    const title = make("button", "what", merge.title);
    title.type = "button";
    title.addEventListener("click", () => void ask({ open: merge.file }, "The card could not be opened"));
    const about = make("div", "merge-queue-about");
    about.append(
      ...merge.prs.map(pr => reference(`#${pr.number}`, pr.url)),
      ...(merge.ticket ? [reference(merge.ticket.key, merge.ticket.url)] : []),
      ...(merge.after?.length ? [make("span", "warning", "after"), ...merge.after.map(dep => reference(dep.name, dep.url))] : []),
      make("span", "age", ageOf(Date.now() - merge.at)),
    );
    row.append(title, about);
    return row;
  }

  function repoButton(name: string, count: number, pressed: boolean, choose: (add: boolean) => Set<string>): HTMLElement {
    const button = make("button", "", name);
    button.type = "button";
    button.dataset.repo = name;
    button.setAttribute("aria-pressed", String(pressed));
    button.append(make("span", "n", String(count)));
    button.addEventListener("click", event => {
      picked = choose(event.shiftKey);
      draw();
    });
    return button;
  }

  function drawRepos() {
    const groups = byRepo(queue.merges).sort(([a], [b]) => a.localeCompare(b));
    const focused = repos.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.repo : undefined;
    repos.toggleAttribute("data-hidden", groups.length < 2);
    repos.replaceChildren(
      repoButton("all", queue.merges.length, !picked.size, () => new Set()),
      ...groups.map(([repo, merges]) => repoButton(repo, merges.length, picked.has(repo), add => pickRepo(picked, repo, add))),
    );
    if (focused !== undefined) [...repos.querySelectorAll("button")].find(button => button.dataset.repo === focused)?.focus();
  }

  function draw() {
    picked = stillWaiting(picked, queue.merges);
    drawRepos();
    api.count(queue.merges.length);
    api.hide(hidesTab(queue));
    list.replaceChildren(...byRepo(shownMerges(queue.merges, picked)).flatMap(([repo, merges]) => {
      const heading = make("div", "group", repo);
      heading.append(make("span", "n", String(merges.length)));
      return [heading, ...merges.map(rowOf)];
    }));
  }

  function take(next: unknown) {
    queue = next as MergeQueue;
    draw();
  }

  const stop = api.onMessage(take);
  void api.send("queue").then(take).catch(error => say(`The merge queue could not be read: ${String(error)}`));
  const aging = setInterval(draw, 60_000);
  return () => {
    stop();
    clearInterval(aging);
  };
}
