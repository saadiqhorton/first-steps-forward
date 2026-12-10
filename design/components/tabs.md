# Tabs

## 1. Metadata
- **Name:** Tabs
- **Category:** UI / navigation
- **Status:** active
- **Source:** `src/components/ui/tabs.tsx` (Radix Tabs), `src/components/ade/SectionTabs.tsx`, `src/components/ade/RightPaneTabs.tsx`

## 2. Overview
- Three jobs, three primitives (do not mix):
  - **SectionTabs**: project route nav (Conversations / Files / Workflows / Skills / Processes). Horizontal scroll + fade on narrow viewports.
  - **RightPaneTabs**: peer panes in the right rail (activity, computer, terminal, processes). ADE-specific, not Radix.
  - **Radix `ui/tabs`**: generic in-page tab lists. Rare in product UI.
  - **SegmentedControl**: in-pane exclusive filters, not peer panes.
- When not to use Radix Tabs: compact filters (SegmentedControl); browser page tabs (BrowserChromeRow).

## 3. Anatomy
- `Tabs` (Root)
- `TabsList` (pill track)
- `TabsTrigger` (per tab)
- `TabsContent` (panel)

## 4. Tokens used
- List: `bg-muted`, `text-muted-foreground`, `rounded-lg`
- Active trigger: `bg-background` / `--background`, `text-foreground` / `--foreground`, shadow
- Focus: `--focus-ring` is `--accent` (visible). Prefer `focus-visible:outline-2 focus-visible:outline-primary` on ADE tabs.
- Disabled opacity `--opacity-disabled`

## 5. Props/API
- All exports forward Radix Tabs props + `className` via `cn`
- Root: `value` / `defaultValue` / `onValueChange` / `orientation` (Radix)
- Trigger: `value` required; Content: `value` required

## 6. States
- active (`data-state=active` on trigger), inactive
- focus-visible uses `--focus-ring` / outline-primary; disabled (`pointer-events-none`, opacity)
- hover: N/A beyond cursor; error: N/A

## 7. Code example
```tsx
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

<Tabs defaultValue="diff">
  <TabsList>
    <TabsTrigger value="diff">Diff</TabsTrigger>
    <TabsTrigger value="activity">Activity</TabsTrigger>
  </TabsList>
  <TabsContent value="diff">…</TabsContent>
  <TabsContent value="activity">…</TabsContent>
</Tabs>
```

## 8. Cross-references
- Related: SegmentedControl, RightPaneTabs (ADE-specific), Dialog
