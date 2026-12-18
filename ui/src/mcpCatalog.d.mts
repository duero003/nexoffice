export interface McpPresetField {
  id: string;
  label: string;
  kind: "secret" | "text";
  required: boolean;
  help: string;
  placeholder?: string;
  target: "token" | "env" | "header" | "arg" | "argFlag" | "query";
  env?: string[];
  header?: string;
  flag?: string;
  query?: string;
}

export interface McpPreset {
  id: string;
  name: string;
  category: string;
  publisher: "Resmi" | "Komunitas";
  description: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  remoteUrl?: string;
  fields: McpPresetField[];
  oauthOnly?: boolean;
  note: string;
}

export const MCP_CATALOG: McpPreset[];
export const MCP_CATEGORIES: string[];
export function mcpPresetById(id: string): McpPreset | null;
export function filterMcpCatalog(query?: string, category?: string): McpPreset[];
export function buildMcpPresetServer(
  preset: McpPreset,
  values?: Record<string, string>,
): {
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  token: string;
  headers: Record<string, string>;
};
export function mcpPresetAddress(preset: McpPreset): string;
