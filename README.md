<div align="center">

<a href="#readme">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="DOMit — point at it, just DOM it" src=".github/assets/banner-light.svg" width="100%">
  </picture>
</a>

<p>
  <strong>Point at it. Just DOM it.</strong><br>
  Stop describing “the third div from the left, no, the other one.” Pick anything in your running app, tell Claude what you want, and watch hot reload do the victory lap.
</p>

<p>
  <img alt="Version 1.2.0" src="https://img.shields.io/badge/version-1.2.0-8A3FFC?style=flat-square">
  <img alt="Chrome 116+" src="https://img.shields.io/badge/Chrome-116%2B-2E6BFF?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-2E6BFF?style=flat-square">
  <img alt="Node 18+" src="https://img.shields.io/badge/Node-18%2B-1F8A5B?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Powered by Claude Code" src="https://img.shields.io/badge/powered%20by-Claude%20Code-D97757?style=flat-square&logo=anthropic&logoColor=white">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/bridge-zero%20dependencies-1A1C24?style=flat-square">
  <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-5B6072?style=flat-square">
</p>

<p>
  <a href="#-quick-start"><b>Quick start</b></a> ·
  <a href="#-features"><b>Features</b></a> ·
  <a href="#-how-it-works"><b>How it works</b></a> ·
  <a href="#chatting-with-claude"><b>Chat</b></a> ·
  <a href="#salesforce-lightning-experience-and-experience-cloud"><b>Salesforce</b></a> ·
  <a href="#safety"><b>Safety</b></a>
</p>

<br>

<img alt="Two elements picked on a localhost page, with the DOMit side panel showing the request, Claude's reply and the diff" src=".github/assets/hero.svg" width="100%">

</div>

<br>

**DOMit** (say it like “DOM it”) is a Chromium browser extentsion plus a tiny local bridge. Click an element, a word or a text range in your dev app (or a humble `.html` file opened from disk), say what you want, and Claude Code goes and finds the source and edits it, right in your repo, with your own sign-in. You get streaming replies, per-file diffs with **Revert**, one-click **Undo** for when you change your mind (you will), and a cost dashboard so “just one more tweak” doesn't turn into a surprise.

It doesn't care what you built your app with. React, Vue, Svelte, Angular, Astro, Rails, Phoenix and Lightning Web Components hand it exact `file:line` hints. Everything else still gets the text, classes, selector, matching CSS rules and markup, which is plenty for Claude to go detective on your codebase.

### Why I built this

I spent an embarrassing amount of my life typing things like *“the button under the hero, the green one, not that green one”* into AI chats, then copy-pasting class names out of DevTools, then grepping for a component that turned out to live three folders away. The browser already knows exactly which element I mean. My editor already knows where it lives. I just needed something to introduce them to each other.

So now I click the thing, say “make it less sad,” and get back to the fun part. I hope it saves you as many sighs as it saved me.

## ✨ Features

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🎯 Pick anything</h4>
      Elements, single words, text ranges, even closed shadow roots and SVG. Numbered badges let you say “make <code>[2]</code> match <code>[1]</code>” like a civilized person.
    </td>
    <td width="33%" valign="top">
      <h4>🧭 Finds the source</h4>
      Framework debug info, build-plugin attributes, template comments and decoded CSS Modules point Claude straight at the file. No more grep roulette.
    </td>
    <td width="33%" valign="top">
      <h4>💬 A real chat</h4>
      Ask follow-ups, argue about padding, drop in a mockup. <code>/</code> commands, <code>@</code> file mentions, and every Claude Code session in the repo, all in one place.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>📝 Plan first</h4>
      Want to see the plan before anyone touches your code? Plan mode lays it out, and nothing changes until you hit <b>Approve &amp; run</b>.
    </td>
    <td valign="top">
      <h4>↩️ Diffs and Undo</h4>
      Every edit gets a git snapshot that leaves your staging area alone. Regret is a single click, even after a restart.
    </td>
    <td valign="top">
      <h4>🔐 You stay in control</h4>
      Reading and editing files? Go for it. Shell commands, web fetches and anything spicier ask for <b>Allow</b> / <b>Deny</b> first.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>🗂️ Zero-config projects</h4>
      One bridge, every repo. It works out which project serves the page by itself, monorepos included. Your config file can stay empty.
    </td>
    <td valign="top">
      <h4>🧑‍💻 VS Code handoff</h4>
      Started in the browser, want to finish in your editor? <b>Open in VS Code</b> picks up the same conversation. Cursor and Windsurf welcome too.
    </td>
    <td valign="top">
      <h4>📊 Usage dashboard</h4>
      Cost, tokens, cache hits and files changed, by project, day, model and conversation. Know exactly what that button color cost you.
    </td>
  </tr>
</table>

## 🚀 Quick start

Three steps, about two minutes, zero `npm install`. You'll need **Chrome 116+** (or Edge, Arc, Brave), **Node 18+**, **git**, and **[Claude Code](https://docs.anthropic.com/en/docs/claude-code)** installed and signed in (run `claude` once).

```bash
# 1. Start the bridge. Once. It handles every project, so you never have to think about it again.
node bridge/server.mjs
```

> [!TIP]
> The bridge prints a token and saves it in `~/.domit/token`. It survives restarts, so you only paste it once.
>
> **Coming from Visual Edit?** DOMit is the same tool with a better name. On first start the bridge moves `~/.visual-edit` to `~/.domit`, so your token, projects, undo history and usage come along. Old `VE_*` environment variables still work (`DOMIT_*` wins if both are set).

**2. Load the extension.** Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the [`extension`](extension) folder. Pin it, click its icon to open the side panel, and paste the token into **Settings**.

**3. Pick and ask.** Open your app on `localhost`, `127.0.0.1`, `*.localhost` or `*.test`, press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>, click something, and type what you want changed. That's it. Go make something less sad.

The top of the panel shows which repo the page belongs to and how that was found. For any other host (a LAN IP, a tunnel), the panel offers **Allow on this site**. To use it on HTML files opened from disk (`file:///…`), open the extension's **Details** in `chrome://extensions` and turn on **Allow access to file URLs**; the panel links there if it's off.

<details>
<summary><b>Bridge options</b></summary>
<br>

| Flag | Default | Purpose |
|---|---|---|
| `--roots <a,b>` | your home folder | Folders that automatic detection may pick projects from |
| `--project <dir>` | the start folder, if it's a project | Used when a page's project can't be detected |
| `--port <n>` | 7777 | Port for the bridge itself |
| `--editor <name>` | `vscode` | Editor for **Open in VS Code**: `vscode`, `insiders`, `cursor` or `windsurf` |
| `--agent <cmd>` | `claude` | Path to the Claude Code CLI |
| `--tools <list>` | `Read,Edit,MultiEdit,Write,Glob,Grep` | Tools the agent may use without asking. Others ask in the panel. Add `Bash(npx prettier:*)` and similar to skip the prompt |
| `--model <name>` | Claude Code's default | Model used when the panel's Model is set to Account default |
| `--extension-id <id>` | any extension | Only accept requests from this extension |

</details>

## 🧩 How it works

<p align="center">
  <img alt="Browser tab to side panel to local bridge to Claude Code to dev server, then the page updates" src=".github/assets/architecture.svg" width="100%">
</p>

<details>
<summary><b>The same flow in detail</b></summary>

```
Browser tab (your dev app, or file:///…/index.html)
  picker.js   pick elements, single words, text ranges, shadow DOM; capture context
  probe.js    read framework internals (React, Vue, Svelte, Angular, Preact, web components)
        │
Side panel    Chat · History · Usage. Project, selection, composer, diffs, permission and plan cards
        │  POST /edit { origin, prompt, … } (token, extension origin only), NDJSON stream back
Bridge        one process for all your projects
        │  origin → projects.json, the process serving that port, or the file's own folder → repo
        │  claude -p --output-format stream-json --include-partial-messages …  (run inside that repo)
        │  permission-mcp.mjs: tools that need approval ask the panel
Claude Code   finds the source and edits it
        │
Dev server    hot reload, or the panel reloads the page (always for file:// pages)
```

</details>

---

## How it finds your project

The page only tells the bridge its address, for example `http://localhost:5173`. The bridge works out the repo in this order:

1. **`~/.domit/projects.json`**, if it has an entry for the address. This always wins.
   ```json
   {
     "localhost:5173": "~/code/rgc-prototype",
     "localhost:8080": "~/code/legacy-portal",
     "myapp.test": "~/code/myapp"
   }
   ```
   Keys can be `host:port`, a bare host, or a full origin. The file is re-read on every request, so edits apply immediately.
2. **Detection.** The bridge finds the process listening on the page's port and reads its working folder, then its command line, then walks up to the nearest project marker (`.git`, `package.json`, `Gemfile`, `manage.py`, `pyproject.toml`, `composer.json`, `mix.exs`, `go.mod`, `Cargo.toml`, `*.csproj` and similar). Dev servers run from their project, so this works for Vite, Next, webpack, Rails, Django, Phoenix, Laravel's `artisan serve`, Hugo and the rest without setup. In a monorepo it finds the app folder, such as `apps/web`, and Undo still covers the whole repo.
   - macOS: uses `lsof` (built in).
   - Linux: uses `lsof` if present, otherwise reads `/proc` directly.
   - Windows: uses `netstat` and the process command line (the working folder isn't readable there, so the command line has to point into the project).
3. **The default project**, if you started the bridge with `--project` or from inside a project. The panel says when it falls back to this.

**HTML files opened from disk** need no server. The bridge reads the file's path from the `file://` address and walks up to the nearest project marker; with no marker it uses the file's own folder. It still only picks folders under `--roots` on its own. A `projects.json` entry for a file page is keyed by its folder (`"file:/Users/you/site": "~/code/site"`) and covers every file below that folder. Pages opened from disk always reload after an edit, and your selection is picked again after the reload.

**Choosing the folder yourself.** When the bridge can't tell (Docker, VMs, nginx or another proxy in front of the port, a file outside your roots), the panel shows **No project for …** with a **Choose folder…** button. It opens your system's folder dialog (Finder on macOS, zenity or kdialog on Linux, the folder browser on Windows), and the choice is saved in `projects.json`. Recent folders are listed under the button, and **Or paste a path** is there as a fallback. **Wrong folder?** lets you override a detected project the same way, and **Go back to automatic** removes the entry.

### Running a command after each edit

A `projects.json` entry can also be an object with a command to run after every edit and after Undo, for example to deploy, rebuild or format:

```json
{
  "localhost:8000": {
    "folder": "~/code/legacy-php-site",
    "afterEdit": "npm run build:css",
    "reload": true
  }
}
```

`{files}` and `{dirs}` expand to the changed files or their folders, quoted and relative to the project. `{files:--flag}` repeats a flag before each one. `reload` reloads the page once the command succeeds. `afterUndo` sets a different command for Undo. Commands only come from your own `projects.json`, never from files inside a repo.

The panel sends the repo it showed you along with each request. If the page has started resolving to a different repo since (say you restarted a different app on that port), the bridge refuses the edit instead of changing the wrong project.

## Chatting with Claude

The **Chat** tab is a normal conversation. Each message continues the current conversation (`claude --resume`), so you can ask follow-ups ("why did you put it there?", "now do the same for the footer"), or ask questions without changing anything. The pencil icon (or `/new`) starts a new conversation. Replies stream in as Markdown; tool use is shown as compact rows such as "Read 2 files · Edited 1 file" that you can expand.

- **Selection.** Picked elements and text ranges go with your next message as `[1]`, `[2]`…, with all the source hints below. They stay selected until you clear them.
- **Attachments.** Paste, drop, or use the paperclip to attach images (PNG, JPEG, WebP, GIF up to 5 MB, such as a mockup or a screenshot of a bug) and text or code files (up to 256 KB). Claude reads them as files. **Screenshots** also attaches a crop of each picked item.
- **`@` mentions.** Type `@` to search the project's files (git's list, or a folder walk without git) and add them as context.
- **`/` commands.** `/new`, `/plan [request]`, `/model <name>`, `/effort <level>`, `/undo`, `/diff`, `/history`, `/usage`, `/cost`, `/pick`, `/copy <request>`, `/vscode <request>`, `/help`. Enter sends, Shift+Enter adds a line.
- **Plan first.** Turn on **Plan** (or use `/plan …`) and Claude runs in plan mode: it reads the code and presents a plan card, and file edits and commands are refused until you choose **Approve & run**. **Keep planning** sends your feedback and asks for a revised plan.
- **Permission prompts.** Claude can read, search and edit files on its own (`--tools`). Anything else, such as a shell command that changes something or a web fetch, appears as a card with **Allow**, **Always allow** (for that tool, or that command prefix such as `npm test`, in this conversation) and **Deny**. Unanswered prompts are denied after 10 minutes. Turn off "Ask me before other tools run" in Settings to refuse them without asking.
- **Changed files and diffs.** After an edit, the turn lists each changed file. Expand one to see its diff; **Revert** restores just that file, **Revert all** or **Undo** restores the whole edit. Undo history survives bridge restarts (it's kept in `~/.domit/history/`, and the snapshots are pinned under `refs/domit/` in your repo so `git gc` keeps them; the last 50 are kept).
- **History.** The **History** tab lists Claude Code's own conversations for this repo, including ones started in the terminal or VS Code, grouped by date and searchable. Open one to continue it here, rename it, or remove it from the list (the conversation file is kept).
- **Usage.** The **Usage** tab shows cost, tokens in and out, cache hit rate and files changed for this project or all projects, today, 7 or 30 days, or all time, with a per-day chart and breakdowns by model and conversation. The line under the message box shows the current conversation's context size and cost so far. Usage is recorded for requests sent from the panel, in `~/.domit/usage.jsonl`.

## Models and context

**Choosing a model.** Under the request box:

- **Model**: Fable, Opus, Sonnet or Haiku, your account's default, or any other model ID Claude Code accepts.
- **Version**: **Latest** follows Claude Code's alias for that family (`opus`, `sonnet`…), so it moves to new releases on its own. Picking a version, such as Opus 5.5 (`claude-opus-5-5`), pins it.
- **Effort**: how much the model reasons before acting. **Default** shows the model's own default.

The bridge checks your Claude Code version (`claude --version`) and marks versions it's too old to run, with a reminder to run `claude update`. After each request the activity log shows the exact model that ran, for example `Ran on Opus 5.5 (claude-opus-5-5)`. If Claude Code switched models (it can move a request flagged by safety classifiers to another model), the panel says so.

Fable can bill to usage credits on some plans, and in this non-interactive mode Claude Code doesn't ask first. The panel notes this when you pick Fable.

**What Claude reads on each request.** Claude never loads the whole repository. Each request starts with Claude Code's own instructions, your `CLAUDE.md`, a short git status and the request built from your selection. Claude then searches and opens only the files it needs, usually one to three, because the source hints point straight at them. The activity log lists the files read and the searches made, plus tokens sent, how many came from the prompt cache, and the cost.

**Conversations and cost.** Messages build on one conversation, so Claude remembers earlier changes and the files it already read. Every request resends the whole conversation (mostly from cache, which is cheaper), so it grows over time; the line under the message box shows its size. Start a new chat when you move on to something else: a fresh conversation is small and focused, and Claude re-reads the few files it needs, which is cheap. A new model choice applies to the next message even in a continued conversation. Claude Code can run plan mode on a different model than the one you picked; the panel tells you when the model that ran differs.

**Other settings:**

- **Spending cap per request**: Claude Code stops a request once it has spent this much (`--max-budget-usd`).
- **Load my MCP servers**: off by default. Each MCP server adds its tool definitions to every request. When on, their tools go through the same permission prompts.
- **Ask me before other tools run**: on by default. See permission prompts above.

## Working with VS Code

Edits from the browser are ordinary Claude Code sessions on your machine, signed in with your own Claude Code account. The extension and the bridge never see your credentials. The VS Code extension shares its conversation history with the CLI, so these sessions appear in its **Session history** for the repo.

- **Where sessions land.** The bridge runs Claude at the repository root (the git root), the folder you normally open in VS Code, so sessions are listed in that window. A monorepo app is still targeted: Claude is told which subfolder serves the page. If you open a different folder in VS Code, set `"workspace": "~/path/you/open"` on the project's entry in `projects.json`.
- **Open in VS Code.** After each edit, the panel offers **Open in VS Code**. The bridge focuses (or opens) the repo's VS Code window, then opens `vscode://anthropic.claude-code/open?session=<id>`, which resumes that conversation in the Claude Code panel. Continue there with VS Code's diff review, checkpoints and @-mentions. **Copy terminal command** gives you `claude --resume <id>` instead.
- **Send to VS Code.** Instead of running the edit from the browser, this opens the request, with all the picked context, pre-filled in VS Code's Claude Code panel. Nothing runs until you press Enter there. Use it when you want to review each change in VS Code's diff view. Links have a length limit, so long requests drop styling detail, and screenshots stay behind.
- **One conversation, one place.** Using a conversation in VS Code and the browser at the same time can mix up its messages. Once you open a conversation in VS Code, **Continue last conversation** in the panel starts a new one instead of reusing it.
- **Other editors.** Start the bridge with `--editor cursor`, `--editor windsurf` or `--editor insiders`, or set `"editor"` on a project's entry. The Claude Code extension must be installed in that editor.

On macOS the bridge uses the `code` command if it's installed, and otherwise opens the folder with the app. If neither works, the link goes to whichever editor window is focused, and the panel tells you to open the repo there first.

## Salesforce (Lightning Experience and Experience Cloud)

Org pages are served by Salesforce, not by your machine, so two things work differently: finding the project, and getting a local edit into the page.

**1. Allow the org's domain.** Open the org, then choose **Allow on this site** in the panel. This is asked once per domain.

**2. Connect the project. There are two ways.**

*With Local Dev (recommended).* Run Salesforce's Local Dev from your project folder:

```bash
sf plugins install @salesforce/plugin-lightning-dev   # once
sf lightning dev app --target-org rgc-dev
```

Local Dev must be enabled in the org first; see Salesforce's LWC Developer Guide. The bridge finds the running Local Dev process and uses its folder, and the panel shows "Found from Local Dev". Edits to LWC templates, JS and CSS hot-reload into the org page with no deploy. Some changes, such as new `@api` properties or metadata, still need a deploy.

*With a deploy after each edit.* Map the org to your project and give it a deploy command:

```json
{
  "*.sandbox.lightning.force.com": {
    "folder": "~/code/rgc",
    "afterEdit": "sf project deploy start {files:--source-dir} --target-org rgc-dev",
    "reload": true
  }
}
```

Use exact hostnames instead of a wildcard if different sandboxes deploy to different org aliases. The deploy output streams into the panel, and the page reloads when it succeeds. Undo restores the files and deploys them again.

If a page is mapped without a deploy command and Local Dev isn't running, the panel reminds you that the change is saved locally but not yet in the org.

**3. Turn off component caching in the sandbox.** Lightning caches components in the browser, so a reload can keep showing the old version. In Setup, open Session Settings and turn off "Enable secure and persistent browser caching to improve performance", or turn on debug mode for your user.

**What the picker understands on Lightning pages**

- Closed shadow roots are pickable. The extension can reach into them even though page scripts can't.
- LWC tags map to folders by naming convention: `<c-request-list>` is `lwc/requestList/`. The panel shows that folder for each pick, with the chain of parent components.
- Aura components are found by their CSS class: `cLegacyPanel` is `aura/legacyPanel/`.
- Base components such as `lightning-button` are flagged as not editable. The request is steered to their attributes in your template, or to SLDS styling hooks (`--slds-c-*`).
- LWC scoping attributes and Aura render ids are dropped from the context, since they're noise.

## Picking

Your mouse is now a very precise pointing stick.

| Action | Result |
|---|---|
| Click | Select one element |
| Shift-click (or ⌘/Ctrl-click) | Add or remove an element |
| Alt-click (Option on Mac) | Select a single word |
| `T`, then drag | Select any text range; press `T` again for elements |
| `↑` `↓` | Move to the parent or first child |
| `←` `→` | Move to the previous or next sibling |
| `Enter` / `Shift+Enter` | Select / add the highlighted element |
| `Esc` | Stop picking. Your selection stays |
| `Alt+Shift+E` | Start or stop picking from anywhere |

The deepest element under the cursor is highlighted, including inside open shadow roots and SVG. The hover shows padding (blue) and margin (orange). Selected items get numbered badges that match the panel, so you can write requests like "make [2] match the spacing of [1]".

While picking, clicks don't reach the page, so links and buttons won't fire. Stop picking to use the app normally.

## How it finds the source

Every selected item is sent with:

- **Source hints**, strongest first:
  - React 16 to 18: exact `file:line` from `_debugSource` in development builds. React 19: the nearest JSX call site from the debug stack (approximate). Component chain in both.
  - Vue 2 and 3: component name and `.vue` file.
  - Svelte: `file:line` from `__svelte_meta` in dev.
  - Angular in dev mode: component class names and selectors.
  - Astro: `data-astro-source-file` and `data-astro-source-loc`, which Astro adds in dev.
  - Build plugins that stamp attributes, such as `react-dev-inspector`, `vite-plugin-vue-inspector`, or any `data-source="path/file.ext:line"`.
  - Server templates that annotate output with comments. Rails: `config.action_view.annotate_rendered_view_with_filenames = true`. Phoenix: `config :phoenix_live_view, debug_heex_annotations: true`. Any comment that names a template file is picked up.
  - Custom elements (Lit, Stencil, vanilla): class name and tag.
- **Searchable facts**: visible text, authored classes, id, `data-testid`, `aria-label` and other attributes, a stable selector, and the ancestor trail.
- **Decoded generated classes**: CSS Modules (`Card_root__a1B2c` means class `root` in `Card.module.css`), Emotion labels, styled-components, Svelte and Vue scoped styles. Hashed names are marked so the agent doesn't grep for them.
- **Styling**: key computed styles, `::before`/`::after` content, and the CSS rules that match the element, with their source file where the browser knows it (stylesheet URLs, Vite's `data-vite-dev-id`).
- **Markup**: the rendered HTML, three levels deep.
- **Screenshots** (optional): a crop of each selected item, which Claude reads as an image. Turning this on asks for permission to capture tabs.

For the most precise results with no framework support, add any dev-only step that stamps `data-source="src/file.ext:line"` on elements. The picker reads it automatically.

## Safety

An AI that edits your code should have good manners. Here's how this one stays on its best behaviour:

- The bridge listens on `127.0.0.1` only, rejects requests from web pages (only extension origins are accepted), checks the Host header, and requires the token.
- Automatic detection only picks folders under `--roots` (your home folder by default) and never your home folder itself or `/`. Folders you set explicitly in `projects.json` or with `--project` aren't limited by roots.
- After-edit commands (such as deploys) only come from your own `~/.domit/projects.json`. A cloned repo can't make the bridge run anything.
- Runs, undo history and conversation history are kept per project, so two projects can be edited at the same time without mixing up.
- Before each edit the bridge writes a git tree snapshot using a temporary index. Your staged changes, stash and commits are untouched.
- **Undo** restores only the files the last edit changed and deletes files it created. If you edited one of those files by hand afterwards, it asks before overwriting.
- The agent's default tools can read, search and edit files. Anything else needs your **Allow** in the panel each time, or a tool you add with `--tools`. "Always allow" choices are remembered per conversation in `~/.domit/allow.json`.
- Permission requests reach the bridge through a small MCP server it starts for each request (`permission-mcp.mjs`). It talks to `/internal/permission` on 127.0.0.1 with a random per-request secret; web pages can't call it, and the panel answers through the normal token-protected `/permission` route.
- The **Choose folder…** dialog runs on your machine only when the panel asks for it, and only the path you pick is returned.
- Undo needs git. Without git, edits still work, the panel lists the files Claude edited, and it says Undo is off.

## Other agents

**Copy prompt** puts the full request, with all the context above, on your clipboard. Paste it into Cursor, Copilot, Windsurf, or a terminal agent. The bridge itself drives Claude Code.

## Limits

Nobody's perfect. Here's where DOMit still trips over its shoelaces:

- Same-origin stylesheets only; rules from cross-origin CSS aren't listed (the agent can still find them).
- Iframes aren't pickable, which includes Visualforce pages inside Lightning.
- The native folder dialog needs a desktop session on the machine running the bridge (and zenity or kdialog on Linux).
- On Salesforce, Undo deletes files the edit created only locally. Removing them from an org needs a destructive deploy.
- After a full page reload the selection is cleared. After hot reload the panel re-finds selected elements by selector; ones it can't find are dimmed.
- Chromium browsers only for now.

## Files

```
bridge/server.mjs          zero-dependency bridge: routes, running Claude Code, undo/revert, diffs
bridge/resolve.mjs         page address (http or file://) → project folder
bridge/folder-picker.mjs   native folder dialog (macOS, Linux, Windows)
bridge/sessions.mjs        reads Claude Code's conversation files for History
bridge/permission-mcp.mjs  stdio MCP server Claude Code asks for permission prompts
bridge/files.mjs           project file list and fuzzy search for @ mentions
bridge/usage.mjs           token and cost log for the Usage tab
bridge/test/               node --test suite (cd bridge && npm test)
extension/manifest.json
extension/background.js    opens the panel, keyboard shortcut
extension/content/picker.js
extension/content/probe.js
extension/panel/           side panel: panel.js (boot), project.js, page.js, composer.js,
                           run.js, chat.js, diff.js, history.js, usage.js, models.js, prompt.js
extension/vendor/          marked 12.0.2 and DOMPurify 3.1.6 (MV3 can't load remote code)
```

### Bridge routes

All routes need the token and an extension origin, except `/internal/permission` (local only, per-request secret).

| Route | Purpose |
|---|---|
| `GET /health`, `GET /models` | Status, feature list, model catalog |
| `GET /resolve?origin=` · `POST /map` | Which project a page belongs to · set or clear it |
| `POST /pick-folder` · `GET /recent-projects` | Native folder dialog · recently used folders |
| `POST /edit` | Run a message; streams NDJSON events (`delta`, `tool`, `permission`, `plan`, `done`, …) |
| `POST /cancel` · `POST /permission` | Stop the run · answer a permission prompt |
| `GET /diff?runId=` · `POST /revert` · `POST /undo` | Diff of an edit · revert some or all of its files · revert the last edit |
| `GET /sessions` · `GET /sessions/:id` · `POST /sessions/:id/title` · `POST /sessions/:id/hide` | History |
| `GET /files?q=` · `GET /usage` | `@` file search · usage totals |
| `POST /open-in-editor` | Open a conversation or a pre-filled request in VS Code, Cursor or Windsurf |

## Development

```bash
cd bridge && npm test     # node --test suite, no install needed
```

No dependencies, no bundler, no build step. Yes, really. After changing extension code, click **Reload** on its card in `chrome://extensions`; after changing the bridge, restart it.

## License

[MIT](https://opensource.org/license/mit)

<br>

<div align="center">
  <img src=".github/assets/logo.svg" width="48" alt="DOMit">
  <br>
  <sub>Made with too much coffee and an unreasonable hatred of “the div inside the div inside the div.”<br>If DOMit saved you a sigh, a ⭐ makes my day.</sub>
</div>
