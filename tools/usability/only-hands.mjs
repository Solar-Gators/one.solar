/**
 * Stands before every tool of a tester (.claude/agents/first-time-user.md, "hooks"): only the hands, and only their own pictures and
 * prompt, go through. Reads what Claude Code sends (JSON) and stops the rest with the reason (exit 2).
 */
import { onlyHands } from './results.mjs';

let text = '';
for await (const part of process.stdin) text += part;
const { tool_name: tool, tool_input: input = {} } = JSON.parse(text || '{}');
const file = String(input.file_path || '').replaceAll('\\', '/');
const ok = tool === 'Bash' || tool === 'PowerShell' ? onlyHands(input.command)
  : tool === 'Read' ? /\/testers\/[\w-]+\/(\d{3}\.jpg|prompt\.md)$/.test(file) && !file.includes('/../') : tool === 'SubagentHandback';
if (!ok) {
  console.error('You only have your hands (the command in your instructions, one at a time, nothing before or after it) and the pictures it names.');
  process.exit(2);
}
