const actions = new Map([
  ["passe_relay", "Waiting for your Relay reply"],
  ["passe_background", "Starting a background job"],
  ["passe_action", "Updating the Passe task"],
  ["passe_route", "Routing a task"],
]);

export function activity(item: { type: string; tool?: string; commandActions?: { type: string }[] }) {
  switch (item.type) {
    case "commandExecution":
      switch (item.commandActions?.[0]?.type) {
        case "read": return "Reading a file";
        case "listFiles": return "Listing files";
        case "search": return "Searching files";
        default: return "Running a command";
      }
    case "dynamicToolCall": return actions.get(item.tool ?? "") ?? "Calling a tool";
    case "fileChange": return "Editing files";
    case "mcpToolCall": return "Calling an MCP tool";
    case "webSearch": return "Searching the web";
    case "contextCompaction": return "Compacting context";
    default: return undefined;
  }
}
