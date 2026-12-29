# 0074: AI Assistant

Status: Accepted

## Context

People want to ask an AI about what they are making, and let it do some of the
work, without copying files into a website. An AI that can use files is also a
risk: it reads text that others wrote, which can hold instructions meant for
it, and it can be wrong. And everybody has another AI: a key, a model on their
own computer, or a program such as Claude Code with its own sign-in.

## Decision

**Module** `modules/assistant`, only on computers, and **off by default**.
When it is on, nothing is sent until the person set up a connection and asks
something. No toolbar button: a panel, commands and an item in the status bar.

**Three kinds of connection** (`providers.ts`), as templates to choose from:

- With a key: OpenAI, Anthropic, Gemini, Mistral, OpenRouter. Two forms of
  request cover them all (`wire.ts`): that of OpenAI and that of Anthropic.
- With an address, or only a port: Ollama, LM Studio, llama.cpp, or another.
- With a program: Claude Code, Codex, Gemini CLI. The program is the person's
  own, unchanged, with its own sign-in. CreaCore never sees that sign-in. Its
  own tools are turned off and it runs in an empty folder, so it reaches the
  project only through ours.

No library: the native side sends the requests (`src-tauri/src/assistant`) and
the page reads the answers.

**Keys** are in the credential store of the computer. Only the native side
reads them, there is no command that gives one to the page, and a key goes
only to the origin it was entered for. No redirects are followed. Without
https a key goes only to this computer.

**Tools, not access** (`tools/`). The AI gets a list of things it can do:
list, read, search and change files, boards, tables, video edits, look at and
convert pictures, ask what is in front, look up how CreaCore works, and run a
command. All use of files goes through `tools/access.ts`:

- Only the open folder. No links, no hidden files, no folders of others that
  are open through Live Share or Sync.
- Not the files on a list in the settings (`.env`, keys, `credentials*.json`
  and more), the same list Live Share uses. They are left out of lists and
  searches too.
- A change is shown first: a comparison for text, sentences for a board or a
  video. After the yes, all is checked again: same folder, still no link, text
  not changed in between. Local History gets a copy of what was.
- "Accept changes without asking" is a setting, off by default, and can be
  chosen for one chat. Even then CreaCore asks before deleting, before writing
  a file that can run something, and before each command.
- A command is shown exactly as it runs. Invisible characters are refused.

**What an AI writes is not trusted.** Answers are Markdown, cleaned by an own
filter that leaves out pictures and everything that loads something: an
address can carry away what the AI read. A link shows its whole address before
it opens. The AI has no tool for the internet.

**A server for programs outside** (`mcp.ts`, `assistant/mcp.rs`): the Model
Context Protocol, so that an AI program in a terminal can use the same tools.
Off by default. It listens on 127.0.0.1 only, asks for a secret token, and
refuses requests that come from a web page. Programs outside never get the
tool for commands, and the setting to accept changes does not count for them;
they can be trusted one session at a time. The same server, with a token and a
port of its own for each answer, is how the programs in the chat get the tools.

**The conversation** (`assistant.svelte.ts`) only grows, and instructions and
tools stay the same during it: services keep what they read before, which
makes the next question cheaper and quicker. Reasoning that a service gives
back is returned to it unchanged, or left out when something before it is
different. What is in front of the person goes along with a question, not in
the instructions. After 50 steps (a setting) it asks whether to go on.

Chats are kept on the computer, the last 50, without pictures; a setting turns
that off.

## Not done

- No AI of our own, no account and no key that comes with CreaCore.
- Not in the web version: a key in a browser page is not safe enough, and most
  services refuse requests from pages.
- Not on phones.
- Anthropic lets an app run the unchanged Claude Code of the user, under its
  Commercial Terms. The name is only used in plain text to say what is run.

## Testing

`*.test.ts` in the module have a folder in memory and a pretend model: what
needs a yes, what stays hidden, stopping, and changes in between. The native
tests cover keys, addresses, the server and stopping commands. With real
services and programs it has to be tried by hand.
