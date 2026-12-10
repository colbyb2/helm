/**
 * The core service layer: every read and write in Helm goes through these
 * functions, whether it comes from the web UI's API or an agent over MCP.
 * Adapters only parse input, call one of these, and shape the output.
 */
export * from './context.ts';
export * from './activity.ts';
export * from './projects.ts';
export * from './epics.ts';
export * from './tickets.ts';
export * from './comments.ts';
export * from './relations.ts';
export * from './trash.ts';
export * from './attachments.ts';
export * from './documents.ts';
export * from './views.ts';
export * from './tokens.ts';
export * from './work.ts';
export { indexTicket, toFtsQuery } from './search.ts';
