# Third-party notices

## React Grab

`src/local/browser-react-grab.bundle.js` contains the `getElementContext` primitive from
React Grab 0.1.32 (https://github.com/aidenybai/react-grab), bundled with esbuild 0.28.2.
Copyright (c) 2025 Aiden Bai. MIT License:

```text
MIT License

Copyright (c) 2025 Aiden Bai

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## T3 Code

ADE includes code adapted from T3 Code (https://github.com/pingdotgg/t3code), copyright (c) 2026 T3 Tools Inc., released under the MIT License. The adapted files start with a header naming the T3 source path. The agent browser ports T3's server-streamed browser, its session control, the mini player layout and the agent cursor logic, and also T3's pinned headless-shell installer, its browser contexts and launch flags, its host launch diagnostics and its `browser setup` command. The resizable panes (`src/components/ade/resize/`) adapt its pointer-capture resize drag. Harness parity (`docs/harness-parity.md`) used T3's adapters as a behavioral reference for spawn, JSONL framing, reasoning events, heartbeats, error surfacing, and mid-turn steer vs interrupt-and-resend vs host-owned queue (`CommandPolicy`); ADE's CLI/ACP adapters were written against each CLI's own protocol (Pi RPC, Codex `turn/steer`, ACP `_session/steering`) and were not copied from T3's Effect RPC providers.

Custom ACP harnesses in ADE settings follow T3 Code's **Local ACP command** behaviour (display name, executable, literal argv, optional env, no shell, refuse `.cmd`/`.bat`, PATH or absolute path) as documented in T3's `docs/user/providers-acp.md` and implemented in `packages/provider-acp-registry`. ADE did not copy T3 source for this feature; the protocol itself is the Agent Client Protocol (https://agentclientprotocol.com).

Files containing adapted code (each file's header names the T3 source path it was taken from):

- `scripts/browser-setup.mjs`
- `src/components/ade/browser/AgentCursor.tsx`
- `src/components/ade/browser/BrowserChromeRow.tsx`
- `src/components/ade/browser/BrowserFileNotShown.tsx`
- `src/components/ade/browser/BrowserMiniPlayer.tsx`
- `src/components/ade/browser/BrowserSurface.tsx`
- `src/components/ade/browser/BrowserUnreachable.tsx`
- `src/components/ade/browser/BrowserViewportHandles.tsx`
- `src/components/ade/browser/useBrowserShortcuts.ts`
- `src/components/ade/browser/useBrowserCapture.ts`
- `src/lib/ade/browser/agentCursorLogic.d.mts`
- `src/lib/ade/browser/agentCursorLogic.mjs`
- `src/lib/ade/browser/agentCursorLogic.test.mjs`
- `src/lib/ade/browser/browserStream.ts`
- `src/lib/ade/browser/miniPlayerLayout.d.mts`
- `src/lib/ade/browser/miniPlayerLayout.mjs`
- `src/lib/ade/browser/miniPlayerLayout.test.mjs`
- `src/lib/ade/browser/streamInput.d.mts`
- `src/lib/ade/browser/streamInput.mjs`
- `src/lib/ade/browser/streamInput.test.mjs`
- `src/local/browser-contexts.mjs`
- `src/local/browser-control.mjs`
- `src/local/browser-control.test.mjs`
- `src/local/browser-downloads.mjs`
- `src/local/browser-favicon.mjs`
- `src/local/browser-host.mjs`
- `src/local/browser-import-chromium.mjs`
- `src/local/browser-import-firefox.mjs`
- `src/local/browser-import-safari.mjs`
- `src/local/browser-install.mjs`
- `src/local/browser-inspection.mjs`
- `src/local/browser-secret-linux.py`
- `src/local/browser-local-servers.mjs`
- `src/local/browser-local-servers.test.mjs`
- `src/local/browser-page.mjs`
- `src/local/browser-profiles.mjs`
- `src/local/browser-recording-input.mjs`
- `src/local/browser-stream-server.mjs`
- `src/local/browser-stream-server.test.mjs`
- `src/shared/browser-address.mjs`

The full license text, copied from the T3 Code repository:

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## beUI

ADE's Activity pane uses the Agent Activity component from beUI (https://beui.dev), copyright (c) 2026 Saurabh Chauhan, released under the MIT License. The files were copied as published, and each starts with a header naming the source. Where a file differs from the original, the change is marked `// ADE:`. The license text is also in `src/components/agents/BEUI-LICENSE`.

Files copied from beUI:

- `src/components/agents/agent-activity/activity-row.tsx`
- `src/components/agents/agent-activity/index.tsx`
- `src/components/agents/agent-activity/types.ts`
- `src/components/agents/agent-disclosure.tsx`
- `src/components/agents/loading-states/thinking-shimmer.tsx`
- `src/lib/ease.ts`

The full license text, copied from the beUI repository:

```text
MIT License

Copyright (c) 2026 Saurabh Chauhan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Chromium DevTools

The developer tools frontend is distributed by the `@chrome-devtools/devtools-app` package. It includes Chromium DevTools, copyright 2014 The Chromium Authors:

```text
// Copyright 2014 The Chromium Authors
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//    * Redistributions of source code must retain the above copyright
// notice, this list of conditions and the following disclaimer.
//    * Redistributions in binary form must reproduce the above
// copyright notice, this list of conditions and the following disclaimer
// in the documentation and/or other materials provided with the
// distribution.
//    * Neither the name of Google Inc. nor the names of its
// contributors may be used to endorse or promote products derived from
// this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

```

<!-- BEGIN GENERATED RUNTIME NOTICES -->

## Runtime dependencies

### @chrome-devtools/devtools-app 1.20261101.0

- Declared license: `MIT`
- Copyright (C) 2023 Ilya Medvedev (package); Copyright 2014 The Chromium Authors (bundled Chromium DevTools).
- Package: [@chrome-devtools/devtools-app on npm](https://www.npmjs.com/package/@chrome-devtools/devtools-app/v/1.20261101.0)
- License files: [Package LICENSE](https://github.com/iam-medvedev/chrome-devtools/blob/00e46a4a9f8df4dd688580510434e2673172e68c/LICENSE), [Chromium DevTools notice](#chromium-devtools)

### @codemirror/commands 6.11.1

- Declared license: `MIT`
- Copyright (C) 2018-2021 by Marijn Haverbeke and others
- Package: [@codemirror/commands on npm](https://www.npmjs.com/package/@codemirror/commands/v/6.11.1)
- License files: [LICENSE](https://unpkg.com/@codemirror/commands@6.11.1/LICENSE)

### @codemirror/language 6.12.4

- Declared license: `MIT`
- Copyright (C) 2018-2021 by Marijn Haverbeke and others
- Package: [@codemirror/language on npm](https://www.npmjs.com/package/@codemirror/language/v/6.12.4)
- License files: [LICENSE](https://unpkg.com/@codemirror/language@6.12.4/LICENSE)

### @codemirror/language-data 6.5.2

- Declared license: `MIT`
- Copyright (C) 2018-2021 by Marijn Haverbeke and others
- Package: [@codemirror/language-data on npm](https://www.npmjs.com/package/@codemirror/language-data/v/6.5.2)
- License files: [LICENSE](https://unpkg.com/@codemirror/language-data@6.5.2/LICENSE)

### @codemirror/state 6.7.6

- Declared license: `MIT`
- Copyright (C) 2018-2021 by Marijn Haverbeke and others
- Package: [@codemirror/state on npm](https://www.npmjs.com/package/@codemirror/state/v/6.7.6)
- License files: [LICENSE](https://unpkg.com/@codemirror/state@6.7.6/LICENSE)

### @codemirror/view 6.43.13

- Declared license: `MIT`
- Copyright (C) 2018-2021 by Marijn Haverbeke and others
- Package: [@codemirror/view on npm](https://www.npmjs.com/package/@codemirror/view/v/6.43.13)
- License files: [LICENSE](https://unpkg.com/@codemirror/view@6.43.13/LICENSE)

### @homebridge/ciao 1.4.1

- Declared license: `MIT`
- Copyright (c) 2020 Andreas Bauer
- Package: [@homebridge/ciao on npm](https://www.npmjs.com/package/@homebridge/ciao/v/1.4.1)
- License files: [LICENSE](https://unpkg.com/@homebridge/ciao@1.4.1/LICENSE)

### @lezer/highlight 1.2.5

- Declared license: `MIT`
- Copyright (C) 2018 by Marijn Haverbeke and others
- Package: [@lezer/highlight on npm](https://www.npmjs.com/package/@lezer/highlight/v/1.2.5)
- License files: [LICENSE](https://unpkg.com/@lezer/highlight@1.2.5/LICENSE)

### @peculiar/x509 3.1.0

- Declared license: `MIT`
- Copyright (c) Peculiar Ventures. All rights reserved.
- Package: [@peculiar/x509 on npm](https://www.npmjs.com/package/@peculiar/x509/v/3.1.0)
- License files: [LICENSE](https://unpkg.com/@peculiar/x509@3.1.0/LICENSE)

### @radix-ui/react-alert-dialog 1.1.23

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-alert-dialog on npm](https://www.npmjs.com/package/@radix-ui/react-alert-dialog/v/1.1.23)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-alert-dialog@1.1.23/LICENSE)

### @radix-ui/react-collapsible 1.1.20

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-collapsible on npm](https://www.npmjs.com/package/@radix-ui/react-collapsible/v/1.1.20)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-collapsible@1.1.20/LICENSE)

### @radix-ui/react-dialog 1.1.23

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-dialog on npm](https://www.npmjs.com/package/@radix-ui/react-dialog/v/1.1.23)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-dialog@1.1.23/LICENSE)

### @radix-ui/react-dropdown-menu 2.1.24

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-dropdown-menu on npm](https://www.npmjs.com/package/@radix-ui/react-dropdown-menu/v/2.1.24)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-dropdown-menu@2.1.24/LICENSE)

### @radix-ui/react-slot 1.3.3

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-slot on npm](https://www.npmjs.com/package/@radix-ui/react-slot/v/1.3.3)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-slot@1.3.3/LICENSE)

### @radix-ui/react-tabs 1.1.21

- Declared license: `MIT`
- Copyright (c) 2022 WorkOS
- Package: [@radix-ui/react-tabs on npm](https://www.npmjs.com/package/@radix-ui/react-tabs/v/1.1.21)
- License files: [LICENSE](https://unpkg.com/@radix-ui/react-tabs@1.1.21/LICENSE)

### @serenity-kit/opaque 1.1.0

- Declared license: `MIT`
- Copyright (c) 2023 Naisho GmbH
- Package: [@serenity-kit/opaque on npm](https://www.npmjs.com/package/@serenity-kit/opaque/v/1.1.0)
- License files: [LICENSE](https://unpkg.com/@serenity-kit/opaque@1.1.0/LICENSE)

### @tanstack/react-query 5.101.4

- Declared license: `MIT`
- Copyright (c) 2021-present Tanner Linsley
- Package: [@tanstack/react-query on npm](https://www.npmjs.com/package/@tanstack/react-query/v/5.101.4)
- License files: [LICENSE](https://unpkg.com/@tanstack/react-query@5.101.4/LICENSE)

### @tanstack/react-router 1.170.18

- Declared license: `MIT`
- Copyright (c) 2021-present Tanner Linsley
- Package: [@tanstack/react-router on npm](https://www.npmjs.com/package/@tanstack/react-router/v/1.170.18)
- License files: [LICENSE](https://unpkg.com/@tanstack/react-router@1.170.18/LICENSE)

### @tanstack/react-start 1.168.32

- Declared license: `MIT`
- Copyright (c) 2021-present Tanner Linsley
- Package: [@tanstack/react-start on npm](https://www.npmjs.com/package/@tanstack/react-start/v/1.168.32)
- License files: [LICENSE](https://unpkg.com/@tanstack/react-start@1.168.32/LICENSE)

### @xterm/addon-fit 0.11.0

- Declared license: `MIT`
- Copyright (c) 2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
- Package: [@xterm/addon-fit on npm](https://www.npmjs.com/package/@xterm/addon-fit/v/0.11.0)
- License files: [LICENSE](https://unpkg.com/@xterm/addon-fit@0.11.0/LICENSE)

### @xterm/xterm 5.5.0

- Declared license: `MIT`
- Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
- Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
- Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)
- Package: [@xterm/xterm on npm](https://www.npmjs.com/package/@xterm/xterm/v/5.5.0)
- License files: [LICENSE](https://unpkg.com/@xterm/xterm@5.5.0/LICENSE)

### class-variance-authority 0.7.1

- Declared license: `Apache-2.0`
- Copyright 2022 Joe Bell
- Package: [class-variance-authority on npm](https://www.npmjs.com/package/class-variance-authority/v/0.7.1)
- License files: [LICENSE](https://unpkg.com/class-variance-authority@0.7.1/LICENSE)

### clsx 2.1.1

- Declared license: `MIT`
- Copyright (c) Luke Edwards (lukeed.com)
- Package: [clsx on npm](https://www.npmjs.com/package/clsx/v/2.1.1)
- License files: [license](https://unpkg.com/clsx@2.1.1/license)

### cross-spawn 7.1.2

- Declared license: `MIT`
- Copyright (c) 2018 Made With MOXY Lda
- Package: [cross-spawn on npm](https://www.npmjs.com/package/cross-spawn/v/7.1.2)
- License files: [LICENSE](https://unpkg.com/cross-spawn@7.1.2/LICENSE)

### date-fns 4.4.0

- Declared license: `MIT`
- Copyright (c) 2021 Sasha Koss and Lesha Koss https://kossnocorp.mit-license.org
- Package: [date-fns on npm](https://www.npmjs.com/package/date-fns/v/4.4.0)
- License files: [LICENSE.md](https://unpkg.com/date-fns@4.4.0/LICENSE.md)

### lucide-react 0.575.0

- Declared license: `ISC`
- Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.
- Copyright (c) 2013-2026 Cole Bemis
- Package: [lucide-react on npm](https://www.npmjs.com/package/lucide-react/v/0.575.0)
- License files: [LICENSE](https://unpkg.com/lucide-react@0.575.0/LICENSE)

### motion 13.5.0

- Declared license: `MIT`
- Copyright (c) 2024 [Motion](https://motion.dev) B.V.
- Package: [motion on npm](https://www.npmjs.com/package/motion/v/13.5.0)
- License files: [LICENSE.md](https://unpkg.com/motion@13.5.0/LICENSE.md)

### playwright-core 1.63.0

- Declared license: `Apache-2.0`
- Copyright (c) Microsoft Corporation
- Package: [playwright-core on npm](https://www.npmjs.com/package/playwright-core/v/1.63.0)
- License files: [LICENSE](https://unpkg.com/playwright-core@1.63.0/LICENSE), [NOTICE](https://unpkg.com/playwright-core@1.63.0/NOTICE)

### react 19.2.8

- Declared license: `MIT`
- Copyright (c) Meta Platforms, Inc. and affiliates.
- Package: [react on npm](https://www.npmjs.com/package/react/v/19.2.8)
- License files: [LICENSE](https://unpkg.com/react@19.2.8/LICENSE)

### react-dom 19.2.8

- Declared license: `MIT`
- Copyright (c) Meta Platforms, Inc. and affiliates.
- Package: [react-dom on npm](https://www.npmjs.com/package/react-dom/v/19.2.8)
- License files: [LICENSE](https://unpkg.com/react-dom@19.2.8/LICENSE)

### react-markdown 10.1.0

- Declared license: `MIT`
- Copyright (c) Espen Hovlandsdal
- Package: [react-markdown on npm](https://www.npmjs.com/package/react-markdown/v/10.1.0)
- License files: [license](https://unpkg.com/react-markdown@10.1.0/license)

### react-xtermjs 1.0.12

- Declared license: `ISC`
- No package copyright holder stated in the installed files.
- Package: [react-xtermjs on npm](https://www.npmjs.com/package/react-xtermjs/v/1.0.12)
- License files: [LICENSE](https://unpkg.com/react-xtermjs@1.0.12/LICENSE)

license metadata conflict, under review

### reflect-metadata 0.2.2

- Declared license: `Apache-2.0`
- Copyright (c) Microsoft Corporation. All rights reserved.
- Package: [reflect-metadata on npm](https://www.npmjs.com/package/reflect-metadata/v/0.2.2)
- License files: [CopyrightNotice.txt](https://unpkg.com/reflect-metadata@0.2.2/CopyrightNotice.txt), [LICENSE](https://unpkg.com/reflect-metadata@0.2.2/LICENSE)

### remark-gfm 4.0.1

- Declared license: `MIT`
- Copyright (c) Titus Wormer
- Package: [remark-gfm on npm](https://www.npmjs.com/package/remark-gfm/v/4.0.1)
- License files: [license](https://unpkg.com/remark-gfm@4.0.1/license)

### tailwind-merge 3.6.0

- Declared license: `MIT`
- Copyright (c) 2021 Dany Castillo
- Package: [tailwind-merge on npm](https://www.npmjs.com/package/tailwind-merge/v/3.6.0)
- License files: [LICENSE.md](https://unpkg.com/tailwind-merge@3.6.0/LICENSE.md)

### tailwindcss 4.3.3

- Declared license: `MIT`
- Copyright (c) Tailwind Labs, Inc.
- Package: [tailwindcss on npm](https://www.npmjs.com/package/tailwindcss/v/4.3.3)
- License files: [LICENSE](https://unpkg.com/tailwindcss@4.3.3/LICENSE)

### ws 8.23.2

- Declared license: `MIT`
- Copyright (c) 2011 Einar Otto Stangvik
- Copyright (c) 2013 Arnout Kazemier and contributors
- Copyright (c) 2016 Luigi Pinca and contributors
- Package: [ws on npm](https://www.npmjs.com/package/ws/v/8.23.2)
- License files: [LICENSE](https://unpkg.com/ws@8.23.2/LICENSE)

### yauzl 3.4.0

- Declared license: `MIT`
- Copyright (c) 2014 Josh Wolfe
- Package: [yauzl on npm](https://www.npmjs.com/package/yauzl/v/3.4.0)
- License files: [LICENSE](https://unpkg.com/yauzl@3.4.0/LICENSE)

### zod 3.25.76

- Declared license: `MIT`
- Copyright (c) 2025 Colin McDonnell
- Package: [zod on npm](https://www.npmjs.com/package/zod/v/3.25.76)
- License files: [LICENSE](https://unpkg.com/zod@3.25.76/LICENSE)

<!-- END GENERATED RUNTIME NOTICES -->

## Brand logos

The following logos are trademarks of their respective owners. ADE uses them only to identify the corresponding integration. No endorsement is implied.

- Exa (`public/connectors/exa.svg`)
- Firecrawl (`public/connectors/firecrawl.svg`)
- Parallel (`public/connectors/parallel.png`)
