# Skills and session goals

In a new conversation or follow-up, type `/` (or use the `/` button) to find a
workflow or skill, or `@` to find a project file or folder. Selections appear as
removable pills above the draft and remain visible in the sent conversation.
Choosing a workflow applies its settings for a new task; a follow-up uses its
instructions without changing the session's settings. The agent receives the
workflow instructions, the selected skill's `SKILL.md` path, and the selected
project paths. Use the arrow keys and Enter or Tab to choose, and Escape to
dismiss. References identify paths for the agent to inspect; they do not copy
file contents. Skill and file suggestions use the local-only host tools and are
unavailable from a remote device.

Each project has a **Skills** tab beside Conversations, Files and Workflows. It lists every
[Agent Skills](https://agentskills.io/home) folder an agent here can load: the ones FSF keeps
itself, and the ones it only found elsewhere. FSF's own live in `.fsf/skills/` inside the project
and `~/.fsf/skills/` for the whole machine, so nothing depends on `.agents/`, `.claude/` or any
other client's folder. Skills found there are shown read-only alongside their origin; editing always happens
in FSF's own copy. **Move or copy** sends a skill between the two folders — into `~/.fsf/skills/` to
use it in every project, or into `.fsf/skills/` to keep it with the repository and share it with the
team. Moving removes the original; a skill FSF only found can be copied but never moved, because FSF
will not delete another client's files.

A skill can be nothing but a name and a description, or a folder carrying `references/`,
`scripts/`, `assets/` and more. Both are first-class here: every bundled file is listed by kind and
can be opened — text files in an editor, markdown with a source/document switch, images previewed.
Name and description are checked against the format while you type (lowercase and hyphens, a
description that says when to use the skill), and any other frontmatter a skill already carries —
a licence, a compatibility note, another client's keys — survives an edit untouched.

Import takes a `.skill` package, a `.zip` holding several skills, or a **GitHub repository**. The
format defines what is inside a skill, not where it sits in a repo, so GitHub import reads the
repository tree and finds every folder with a `SKILL.md` — at the root, in `skills/`, in
`.claude/skills/`, or nested in a monorepo like `plugins/x/skills/y/`. It accepts a repository link,
a `tree`/`blob` link to one folder, or plain `owner/repo`. Each candidate is checked before you
choose: a valid name and description, a folder that matches, and a count of what it bundles. Only
the ones you tick are downloaded, and they land in FSF's own folder with all their files. Public
repositories work out of the box; set `FSF_GITHUB_TOKEN` to a personal access token for a higher
rate limit or to read private repositories.

## Session goals

From the new-task composer, enter `/goal <condition>` to start a goal directly,
or send it in an idle project conversation. For example:
`/goal The checkout regression test passes`.
`/goal` shows the current goal. Use `/goal pause`, `/goal resume`, or
`/goal clear` to manage it. The goal and its status are saved with the
conversation. The original request and acceptance criteria have their own fields.

FSF uses the selected agent and its session permissions. It schedules up to five
goal turns per start or resume, within a 30-minute scheduling window. After each
successful turn, FSF reads the agent's structured result and reported evidence.
It continues only when the agent reports new progress. The goal pauses on a
failure, permission request, blocker, missing or repeated evidence, follow-up,
or FSF restart. A pause or clear prevents further automatic turns. Use **Stop**
to interrupt an agent turn already running. **Agent reports goal met** shows
the agent's evidence for you to review.
