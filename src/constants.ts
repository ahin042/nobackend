/** Single place that defines the tool's name. Change it here to rename the CLI. */
export const TOOL_NAME = 'demo-mode';
export const CONFIG_FILE = `${TOOL_NAME}.config.json`;
export const MODE_ENV_VAR = 'DEMO_MODE';
export const DEMO_HEADER = 'X-Demo-Mode';
export const INSPECT_PATH = '/__demo';
export const DEFAULT_PORT = 4010;
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
