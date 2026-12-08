<div align="center">

<a href="#readme">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="DOMit — point at it, just DOM it" src=".github/assets/banner-light.svg" width="100%">
  </picture>
</a>

<p>
  <strong>Point at it. Just DOM it.</strong><br>
  Stop describing “the third div from the left, no, the other one.” Click the thing, say what you want, and watch it change.
</p>

<p>
  <img alt="Version 1.2.0" src="https://img.shields.io/badge/version-1.2.0-8A3FFC?style=flat-square">
  <img alt="Chrome 116+" src="https://img.shields.io/badge/Chrome-116%2B-2E6BFF?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Node 18+" src="https://img.shields.io/badge/Node-18%2B-1F8A5B?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Powered by Claude Code" src="https://img.shields.io/badge/powered%20by-Claude%20Code-D97757?style=flat-square&logo=anthropic&logoColor=white">
  <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-5B6072?style=flat-square">
</p>

<img alt="Two elements picked on a page, with the DOMit side panel showing the request, Claude's reply and the change" src=".github/assets/hero.svg" width="100%">

</div>

<br>

## What is this?

**DOMit** (say it like “DOM it”) lets you change a web page by pointing at it. Click a button, a heading, a word, anything. Type “make this bigger” or “make it less sad.” Claude finds the right file and makes the change for you. Didn't like it? Hit **Undo**. Nobody has to know.

I built it because I was tired of typing *“the button under the banner, the green one, no, the OTHER green one”* into AI chats. The browser already knows which thing I mean. Now it just tells Claude.

## 🧰 What you need

Get these once, before anything else:

- **Chrome** (or Edge, Arc, Brave)
- **[Node.js](https://nodejs.org)** — download the “LTS” version and click through the installer
- **[Claude Code](https://docs.anthropic.com/en/docs/claude-code)** — install it, then open a Terminal, type `claude`, and sign in

> [!NOTE]
> “Terminal” is the app where you type commands. On a Mac press <kbd>⌘</kbd>+<kbd>Space</kbd> and type *Terminal*. On Windows, search for *PowerShell*. Don't worry, you'll only type a couple of things.

## 🚀 Set it up (about 2 minutes)

**1. Start the helper.** Open Terminal, go into the DOMit folder, and run:

```bash
node bridge/server.mjs
```

It prints a **token** (a long string of gibberish). Copy it. Leave this window open: closing it turns DOMit off.

**2. Add the extension to Chrome.**

1. Type `chrome://extensions` in the address bar
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and pick the `extension` folder inside DOMit
4. Click the puzzle piece 🧩 in the toolbar and pin DOMit

**3. Paste the token.** Click the DOMit icon, open **Settings**, paste the token. You only do this once, it's remembered.

## 🎯 Use it

1. Open the site you're working on
2. Press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> (or click **Pick** in the panel)
3. Click the thing you want to change
4. Type what you want, in plain words, and press **Enter**
5. Watch it happen ✨

**Handy tricks**

- **Pick more than one:** hold <kbd>Shift</kbd> and click. Each gets a number, so you can say “make [2] look like [1].”
- **Pick just a word:** hold <kbd>Alt</kbd> (<kbd>Option</kbd> on Mac) and click it.
- **Stop picking:** press <kbd>Esc</kbd>. Your picks stay put.
- **Show, don't tell:** paste or drop a screenshot or mockup into the chat.
- **Pick how much it asks.** Press <kbd>Shift</kbd>+<kbd>Tab</kbd> in the message box (or click the mode chip) to switch between **Ask** (asks before every edit), **Accept edits** (the default), **Plan** (Claude explains first and changes nothing until you click **Approve & run**) and **Auto** (Claude Code's safety check approves routine stuff by itself).
- **Tired of clicking Allow?** Type `/permissions` to say what's always allowed, always asked, or never allowed in this project.
- **Changed your mind?** **Undo** puts everything back exactly as it was.
- **On google.com?** DOMit edits code on *your* machine, not someone else's live site. It'll tease you a little and wait until you choose the project folder for that page.

## 🔐 Is it safe?

Yes, it has good manners.

- Everything runs **on your own computer**, with your own Claude sign-in.
- Claude can read and edit your project's files. Anything bigger, like running a command, **asks you first** with **Allow** / **Deny**, unless you allowed it in `/permissions` or turned on **Auto**. Your **Deny** rules hold even in Auto.
- Every change can be undone, even after a restart.
- The **Usage** tab shows what each request cost, so “just one more tweak” doesn't become a surprise bill.

## 😵 Something's off?

| What you see | What to do |
|---|---|
| Panel says it can't reach the bridge | The Terminal window from step 1 was closed. Run `node bridge/server.mjs` again. |
| **No project for …** | Click **Choose folder…** and pick the folder your site's code lives in. |
| **Allow on this site** shows up | Click it. DOMit only works on sites you say yes to. |
| Nothing changed on the page | Refresh the page. Some sites need a nudge. |
| Using a `.html` file from your computer | In `chrome://extensions`, open DOMit's **Details** and turn on **Allow access to file URLs**. |

## 🤓 For the curious

Frameworks, Salesforce, VS Code handoff, models, bridge options and every other knob live in **[docs/ADVANCED.md](docs/ADVANCED.md)**. Proceed with caffeine.

## License

[MIT](LICENSE)

<br>

<div align="center">
  <img src=".github/assets/logo.svg" width="48" alt="DOMit">
  <br>
  <sub>Made with too much coffee and an unreasonable hatred of “the div inside the div inside the div.”<br>If DOMit saved you a sigh, a ⭐ makes my day.</sub>
</div>
